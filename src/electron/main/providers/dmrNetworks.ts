/**
 * @file src/electron/main/providers/dmrNetworks.ts — BrandMeister API v2 & TGIF Static Talkgroups API v1 HTTP clients with 24h local caching.
 * @project W5CDN RadioPlanner (w5cdn-radio-planner)
 * @author Eden Blackfoot-Hare (Eden Hare), W5CDN
 * @copyright Copyright (C) 2026 Eden Blackfoot-Hare (Eden Hare), W5CDN. All rights reserved.
 * @license GPL-3.0-only
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

import fs from "node:fs";
import path from "node:path";
import { cleanSingleLine } from "../../shared/sanitize";
import { ApiError } from "../../shared/types";
import { type ServiceFailureDiagnostic, diagnoseServiceFailure } from "./serviceDiagnostics";

export const BRANDMEISTER_API_BASE = "https://api.brandmeister.network/v2";
export const TGIF_API_BASE = "https://api.tgif.network/v1";
export const DEFAULT_BM_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface BrandMeisterTalkgroupRecord {
  talkgroup: number;
  slot: number; // 0 for simplex hotspot, 1 or 2 for repeater
  name: string;
  static: boolean;
}

export interface BrandMeisterDeviceMetadata {
  id: string;
  callsign: string;
  rxFreq: number | null;
  txFreq: number | null;
  colorCode: number | null;
  city: string;
  description: string;
}

export interface TgifTalkgroupSlotPair {
  slot: number;
  talkgroup: number;
  name?: string;
}

export interface TgifStaticTalkgroupsResponse {
  deviceDmrId: string;
  supports_ts1: boolean;
  supports_ts2: boolean;
  talkgroups: TgifTalkgroupSlotPair[];
}

export interface ApiKeyTestResult {
  ok: boolean;
  status?: number;
  message: string;
  url?: string;
  method?: string;
  errorCause?: string;
  help?: string;
  diagnostic?: ServiceFailureDiagnostic;
}

export interface FetchErrorDescription {
  summary: string;
  code: string | null;
  detail: string;
  isTransient: boolean;
  help: string;
}

const TRANSIENT_NET_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
]);

/**
 * Unwraps Node.js `fetch` errors (including `err.cause` DNS/TLS/timeout codes) into
 * an informative diagnostic summary and actionable troubleshooting guidance.
 */
export function describeFetchError(err: unknown, url?: string): FetchErrorDescription {
  const baseMsg = err instanceof Error ? err.message : String(err ?? "Network error");
  const cause =
    err && typeof err === "object" && "cause" in err && (err as { cause?: unknown }).cause
      ? ((err as { cause?: unknown }).cause as Record<string, unknown>)
      : null;
  const code =
    typeof cause?.code === "string"
      ? cause.code
      : err && typeof err === "object" && typeof (err as { code?: unknown }).code === "string"
        ? String((err as { code?: unknown }).code)
        : err instanceof Error && err.name === "TimeoutError"
          ? "ETIMEDOUT"
          : null;
  const causeMsg = typeof cause?.message === "string" ? cause.message.trim() : "";
  const hostname =
    typeof cause?.hostname === "string"
      ? cause.hostname
      : (() => {
          try {
            return url ? new URL(url).hostname : "";
          } catch {
            return "";
          }
        })();

  const isTransient = Boolean(
    (code && TRANSIENT_NET_CODES.has(code)) ||
      /timeout|aborted/i.test(baseMsg) ||
      /timeout|ENOTFOUND|EAI_AGAIN|ECONNRESET/i.test(causeMsg),
  );

  let summary = baseMsg;
  let help =
    "Check your internet connection, local firewall/VPN, and retry in a few seconds. If the problem persists, use 'Report Bug on GitHub' with the technical details below.";

  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    summary = `DNS lookup failed for ${hostname || "remote host"} (${code})`;
    help = `Your network DNS server could not resolve ${hostname || "the API host"}. Retry in a few seconds (some ISP routers briefly drop DNS queries), check your internet/VPN connection, or test switching DNS to 1.1.1.1 / 8.8.8.8.`;
  } else if (code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT" || /timeout/i.test(baseMsg)) {
    summary = `Connection timed out reaching ${hostname || "remote host"} (${code || "TIMEOUT"})`;
    help = `The remote API did not respond in time. Verify ${hostname || "the service"} is online and not blocked by a firewall, VPN, or proxy, then retry.`;
  } else if (code === "ECONNREFUSED") {
    summary = `Connection refused by ${hostname || "remote host"} (ECONNREFUSED)`;
    help = `The remote server refused the connection. The upstream API may be temporarily down for maintenance or blocked by a local firewall/proxy.`;
  } else if (code && /CERT|SSL|TLS|UNABLE_TO_VERIFY/i.test(code)) {
    summary = `TLS/SSL certificate error connecting to ${hostname || "remote host"} (${code})`;
    help = `Check your system clock/date and verify no HTTPS-inspecting proxy or antivirus is intercepting connections to ${hostname || "the API host"}.`;
  } else if (causeMsg && causeMsg !== baseMsg) {
    summary = `${baseMsg} (${code ? `${code}: ` : ""}${causeMsg})`;
  }

  const detail = [baseMsg, code ? `code=${code}` : "", causeMsg && causeMsg !== baseMsg ? causeMsg : ""]
    .filter(Boolean)
    .join(" | ");

  return { summary, code, detail, isTransient, help };
}

/**
 * Executes `fetch(url, init)` with automatic short retry on transient DNS/socket errors
 * (e.g., intermittent ISP router `ENOTFOUND` / `EAI_AGAIN` / `ECONNRESET` hiccups).
 */
export async function fetchWithTransientRetry(
  url: string,
  init: RequestInit,
  retries = 1,
  retryDelayMs = 350,
): Promise<Response> {
  let lastErr: unknown;
  const maxAttempts = Math.max(1, retries + 1);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await fetch(url, init);
    } catch (err) {
      lastErr = err;
      const desc = describeFetchError(err, url);
      if (attempt + 1 >= maxAttempts || !desc.isTransient) {
        throw err;
      }
      if (retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }
  }
  throw lastErr;
}

interface BmCacheEntry {
  fetchedAt: number;
  found: boolean;
  talkgroups: BrandMeisterTalkgroupRecord[] | null;
}

export interface BrandMeisterCacheFileStatus {
  repeaterId: string;
  filename: string;
  path: string;
  exists: boolean;
  fresh: boolean;
  ageHours: number;
  bytes: number;
  found: boolean;
  talkgroupCount: number;
}

type BmCacheStore = Record<string, BmCacheEntry>;

/**
 * Strips an optional leading "Bearer " prefix from a user-provided API token.
 */
export function normalizeBearerToken(rawToken: string | null | undefined): string | null {
  if (!rawToken) return null;
  const trimmed = cleanSingleLine(rawToken, 4096);
  if (!trimmed) return null;
  const stripped = trimmed.replace(/^bearer\s+/i, "").trim();
  return stripped || null;
}

/**
 * Normalizes a raw BrandMeister v2 `/device/{id}/talkgroup` JSON payload into typed talkgroup records.
 */
export function normalizeBrandMeisterTalkgroups(raw: unknown): BrandMeisterTalkgroupRecord[] {
  const items: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).talkgroups)
      ? ((raw as Record<string, unknown>).talkgroups as unknown[])
      : [];

  const out: BrandMeisterTalkgroupRecord[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const tgNum = Number(rec.talkgroup ?? rec.group ?? rec.tg ?? rec.id);
    if (!Number.isFinite(tgNum) || tgNum < 1 || tgNum > 16777215) continue;
    const talkgroup = Math.round(tgNum);
    const slotNum = Number(rec.slot ?? rec.timeslot ?? rec.ts ?? 0);
    const slot = Number.isFinite(slotNum) && slotNum >= 0 && slotNum <= 2 ? Math.round(slotNum) : 0;
    const rawName = cleanSingleLine(rec.name ?? rec.description ?? rec.label ?? "", 48);
    const name = rawName || `TG ${talkgroup}`;
    const key = `${slot}:${talkgroup}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      talkgroup,
      slot,
      name,
      static: true,
    });
  }
  return out;
}

/**
 * BrandMeister API v2 client with optional Bearer JWT auth and per-repeater 24-hour local disk caching
 * (`cache/brandmeister/<repeater_id>.json`).
 */
export class BrandMeisterClient {
  cacheDir: string | null;
  readonly ttlMs: number;
  apiKey: string | null;
  offlineOnly: boolean;
  /** Details from the most recent failed `fetchDeviceTalkgroups` request (cleared on success). */
  lastFetchError: { url: string; httpStatus?: number; error?: unknown } | null = null;

  constructor(opts?: {
    cacheDir?: string | null;
    apiKey?: string | null;
    ttlMs?: number;
    offlineOnly?: boolean;
  }) {
    this.cacheDir = opts?.cacheDir ?? null;
    this.apiKey = normalizeBearerToken(opts?.apiKey);
    this.ttlMs = opts?.ttlMs ?? DEFAULT_BM_CACHE_TTL_MS;
    this.offlineOnly = Boolean(opts?.offlineOnly);
  }

  /**
   * Updates the BrandMeister per-repeater cache directory.
   */
  setCacheDir(dir: string | null): void {
    this.cacheDir = dir;
  }

  /**
   * Returns the per-repeater JSON cache file path (`<cacheDir>/<repeater_id>.json`).
   */
  getRepeaterCachePath(repeaterId: string): string | null {
    if (!this.cacheDir) return null;
    const cleanId = String(repeaterId ?? "").trim().replace(/\D+/g, "");
    if (!cleanId) return null;
    return path.join(this.cacheDir, `${cleanId}.json`);
  }

  private readRepeaterCache(repeaterId: string): BmCacheEntry | null {
    const filePath = this.getRepeaterCachePath(repeaterId);
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const entry = parsed as Partial<BmCacheEntry>;
        if (typeof entry.fetchedAt === "number" && typeof entry.found === "boolean") {
          return {
            fetchedAt: entry.fetchedAt,
            found: entry.found,
            talkgroups: Array.isArray(entry.talkgroups) ? entry.talkgroups : null,
          };
        }
      }
    } catch {
      // Ignore corrupt cache file
    }
    return null;
  }

  private writeRepeaterCache(repeaterId: string, entry: BmCacheEntry): void {
    const filePath = this.getRepeaterCachePath(repeaterId);
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(entry, null, 2) + "\n", "utf-8");
    } catch {
      // Cache write failure is non-fatal
    }
  }

  /**
   * Lists all cached BrandMeister repeater JSON files (`cache/brandmeister/<repeater_id>.json`)
   * with freshness (24-hour TTL), age in hours, byte size, and talkgroup count.
   */
  listCachedRepeaters(nowMs = Date.now()): BrandMeisterCacheFileStatus[] {
    if (!this.cacheDir || !fs.existsSync(this.cacheDir)) return [];
    const out: BrandMeisterCacheFileStatus[] = [];
    try {
      const files = fs
        .readdirSync(this.cacheDir)
        .filter((f) => f.toLowerCase().endsWith(".json"))
        .sort();
      for (const filename of files) {
        const filePath = path.join(this.cacheDir, filename);
        try {
          const stat = fs.statSync(filePath);
          if (!stat.isFile()) continue;
          const repeaterId = filename.replace(/\.json$/i, "");
          const entry = this.readRepeaterCache(repeaterId);
          const fetchedAt = entry?.fetchedAt ?? stat.mtimeMs;
          const ageMs = Math.max(0, nowMs - fetchedAt);
          out.push({
            repeaterId,
            filename,
            path: filePath,
            exists: true,
            fresh: ageMs < this.ttlMs,
            ageHours: Number((ageMs / (1000 * 60 * 60)).toFixed(1)),
            bytes: stat.size,
            found: entry?.found ?? false,
            talkgroupCount: Array.isArray(entry?.talkgroups) ? entry.talkgroups.length : 0,
          });
        } catch {
          // Skip unreadable file
        }
      }
    } catch {
      return [];
    }
    return out;
  }

  /**
   * Builds HTTP headers for BrandMeister API v2 requests, attaching Authorization only when a token is configured.
   */
  buildHeaders(overrideApiKey?: string | null): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "W5CDN-RadioPlanner/0.6.3",
    };
    const token = normalizeBearerToken(overrideApiKey !== undefined ? overrideApiKey : this.apiKey);
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  /**
   * Fetches static talkgroups for a BrandMeister repeater or hotspot.
   * Returns `null` cleanly on HTTP 404 (non-BrandMeister device) or offline/unreachable.
   */
  async fetchDeviceTalkgroups(
    repeaterId: string,
    opts?: { forceRefresh?: boolean; apiKey?: string | null; nowMs?: number },
  ): Promise<BrandMeisterTalkgroupRecord[] | null> {
    const cleanId = String(repeaterId ?? "").trim().replace(/\D+/g, "");
    if (!cleanId) return null;

    const now = opts?.nowMs ?? Date.now();
    if (!opts?.forceRefresh) {
      const cached = this.readRepeaterCache(cleanId);
      if (cached && now - cached.fetchedAt < this.ttlMs) {
        return cached.found ? (cached.talkgroups ?? []) : null;
      }
    }

    if (this.offlineOnly) {
      return null;
    }

    const url = `${BRANDMEISTER_API_BASE}/device/${encodeURIComponent(cleanId)}/talkgroup`;
    this.lastFetchError = null;
    try {
      const res = await fetchWithTransientRetry(url, {
        method: "GET",
        headers: this.buildHeaders(opts?.apiKey),
        signal: AbortSignal.timeout(8000),
      });

      if (res.status === 404) {
        this.lastFetchError = { url, httpStatus: 404 };
        this.writeRepeaterCache(cleanId, { fetchedAt: now, found: false, talkgroups: null });
        return null;
      }

      if (!res.ok) {
        this.lastFetchError = { url, httpStatus: res.status };
        return null;
      }

      const raw = (await res.json()) as unknown;
      const normalized = normalizeBrandMeisterTalkgroups(raw);
      this.writeRepeaterCache(cleanId, { fetchedAt: now, found: true, talkgroups: normalized });
      return normalized;
    } catch (err) {
      this.lastFetchError = { url, error: err };
      return null;
    }
  }

  /**
   * Fetches general device metadata from BrandMeister API v2 (`GET /v2/device/{repeater_id}`).
   * Returns `null` cleanly on HTTP 404 or network failure.
   */
  async fetchDeviceMetadata(
    repeaterId: string,
    opts?: { apiKey?: string | null },
  ): Promise<BrandMeisterDeviceMetadata | null> {
    const cleanId = String(repeaterId ?? "").trim().replace(/\D+/g, "");
    if (!cleanId || this.offlineOnly) return null;
    const url = `${BRANDMEISTER_API_BASE}/device/${encodeURIComponent(cleanId)}`;
    try {
      const res = await fetchWithTransientRetry(url, {
        method: "GET",
        headers: this.buildHeaders(opts?.apiKey),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as Record<string, unknown>;
      const rxNum = Number(body.rx ?? body.rxFreq);
      const txNum = Number(body.tx ?? body.txFreq);
      const ccNum = Number(body.colorcode ?? body.colorCode);
      return {
        id: cleanId,
        callsign: cleanSingleLine(body.callsign ?? "", 24).toUpperCase(),
        rxFreq: Number.isFinite(rxNum) && rxNum > 0 ? rxNum : null,
        txFreq: Number.isFinite(txNum) && txNum > 0 ? txNum : null,
        colorCode: Number.isFinite(ccNum) && ccNum >= 0 && ccNum <= 15 ? Math.round(ccNum) : null,
        city: cleanSingleLine(body.city ?? "", 64),
        description: cleanSingleLine(body.description ?? "", 180),
      };
    } catch {
      return null;
    }
  }

  /**
   * Verifies a BrandMeister API v2 Bearer JWT against the official read-only authenticated
   * endpoint `GET /v2/device/{device_id}/action/getRepeater` (and fetches device metadata
   * from `GET /v2/device/{device_id}` for callsign/RF diagnostics).
   */
  async testApiKey(
    deviceDmrId?: string | null,
    overrideApiKey?: string | null,
  ): Promise<ApiKeyTestResult> {
    const token = normalizeBearerToken(overrideApiKey !== undefined ? overrideApiKey : this.apiKey);
    if (!token) {
      const diagnostic = await diagnoseServiceFailure({ serviceId: "brandmeister", errorCode: "missing_key" });
      return {
        ok: false,
        method: "GET",
        message: "No BrandMeister API key entered. Public read-only repeater lookups work without a key; enter a SelfCare v2 JWT to verify authenticated access.",
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      };
    }
    const cleanId = String(deviceDmrId ?? "").trim().replace(/\D+/g, "");
    if (!cleanId) {
      const diagnostic = await diagnoseServiceFailure({ serviceId: "brandmeister", errorCode: "missing_id" });
      return {
        ok: false,
        method: "GET",
        message: "Enter your BrandMeister DMR ID + ESSID (e.g. 322490101) to verify the v2 API key.",
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      };
    }
    if (this.offlineOnly) {
      const diagnostic = await diagnoseServiceFailure({ serviceId: "brandmeister", offlineOnly: true });
      return {
        ok: false,
        method: "GET",
        message: "Cannot verify BrandMeister API key while offline.",
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      };
    }
    const url = `${BRANDMEISTER_API_BASE}/device/${encodeURIComponent(cleanId)}/action/getRepeater`;
    try {
      const res = await fetchWithTransientRetry(url, {
        method: "GET",
        headers: this.buildHeaders(token),
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401) {
        const diagnostic = await diagnoseServiceFailure({
          serviceId: "brandmeister",
          url,
          httpStatus: 401,
          extra: { deviceId: cleanId },
        });
        return {
          ok: false,
          status: 401,
          url,
          method: "GET",
          message: "BrandMeister rejected the API key (HTTP 401 Unauthenticated). Generate a fresh v2 JWT in BrandMeister SelfCare → Profile Settings → API Keys.",
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        };
      }
      if (res.status === 403) {
        const diagnostic = await diagnoseServiceFailure({
          serviceId: "brandmeister",
          url,
          httpStatus: 403,
          extra: { deviceId: cleanId },
        });
        return {
          ok: false,
          status: 403,
          url,
          method: "GET",
          message: `BrandMeister API key was recognized, but lacks owner/sysop permission for device ${cleanId} (HTTP 403). Check your BrandMeister DMR ID + ESSID.`,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        };
      }
      if (res.status === 404) {
        const diagnostic = await diagnoseServiceFailure({
          serviceId: "brandmeister",
          url,
          httpStatus: 404,
          extra: { deviceId: cleanId },
        });
        return {
          ok: false,
          status: 404,
          url,
          method: "GET",
          message: `BrandMeister device ${cleanId} was not found (HTTP 404). Verify your BrandMeister DMR ID + ESSID.`,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        };
      }
      if (!res.ok) {
        const diagnostic = await diagnoseServiceFailure({ serviceId: "brandmeister", url, httpStatus: res.status });
        return {
          ok: false,
          status: res.status,
          url,
          method: "GET",
          message: `BrandMeister API v2 returned HTTP ${res.status}.`,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        };
      }
      const meta = await this.fetchDeviceMetadata(cleanId, { apiKey: token });
      const ident = meta
        ? ` (${[meta.callsign, meta.rxFreq ? `${meta.rxFreq.toFixed(4)} MHz` : "", meta.colorCode !== null ? `CC ${meta.colorCode}` : ""].filter(Boolean).join(", ")})`
        : ` (device ${cleanId})`;
      return {
        ok: true,
        status: res.status,
        url,
        method: "GET",
        message: `BrandMeister API v2 key verified${ident}.`,
      };
    } catch (err) {
      const desc = describeFetchError(err, url);
      const diagnostic = await diagnoseServiceFailure({
        serviceId: "brandmeister",
        url,
        error: err,
        offlineOnly: this.offlineOnly,
      });
      return {
        ok: false,
        url,
        method: "GET",
        errorCause: desc.detail,
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
        message: `BrandMeister API unreachable: ${desc.summary}`,
      };
    }
  }
}

/**
 * Parses a raw TGIF Static Talkgroups API v1 response payload.
 */
export function normalizeTgifStaticTalkgroups(
  deviceDmrId: string,
  raw: unknown,
): TgifStaticTalkgroupsResponse {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawList = Array.isArray(obj.talkgroups)
    ? obj.talkgroups
    : Array.isArray(obj.static_talkgroups)
      ? obj.static_talkgroups
      : Array.isArray(raw)
        ? raw
        : [];

  const talkgroups: TgifTalkgroupSlotPair[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const tgNum = Number(rec.talkgroup ?? rec.group ?? rec.tg ?? rec.id);
    if (!Number.isFinite(tgNum) || tgNum < 1 || tgNum > 16777215) continue;
    const slotNum = Number(rec.slot ?? rec.ts ?? 2);
    const slot = Number.isFinite(slotNum) && slotNum >= 0 && slotNum <= 2 ? Math.round(slotNum) : 2;
    const talkgroup = Math.round(tgNum);
    const key = `${slot}:${talkgroup}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rawName = cleanSingleLine(rec.name ?? rec.description ?? "", 48);
    talkgroups.push({
      slot,
      talkgroup,
      ...(rawName ? { name: rawName } : {}),
    });
  }

  return {
    deviceDmrId,
    supports_ts1: Boolean(obj.supports_ts1),
    supports_ts2: obj.supports_ts2 === undefined ? true : Boolean(obj.supports_ts2),
    talkgroups,
  };
}

/**
 * TGIF Network Static Talkgroups API v1 client (account-scoped Bearer auth).
 */
export class TgifClient {
  apiKey: string | null;
  offlineOnly: boolean;

  constructor(opts?: { apiKey?: string | null; offlineOnly?: boolean }) {
    this.apiKey = normalizeBearerToken(opts?.apiKey);
    this.offlineOnly = Boolean(opts?.offlineOnly);
  }

  /**
   * Queries `GET https://api.tgif.network/v1/static-talkgroups/{device_dmr_id}` using the
   * user's account-scoped Bearer token.
   */
  async fetchStaticTalkgroups(
    deviceDmrId: string,
    overrideApiKey?: string | null,
  ): Promise<TgifStaticTalkgroupsResponse> {
    const cleanId = String(deviceDmrId ?? "").trim().replace(/\D+/g, "");
    if (!cleanId) {
      throw new ApiError(400, "A valid TGIF device DMR ID is required.");
    }
    const token = normalizeBearerToken(overrideApiKey !== undefined ? overrideApiKey : this.apiKey);
    if (!token) {
      throw new ApiError(400, "TGIF Network API Key is not configured in Preferences → DMR.");
    }
    if (this.offlineOnly) {
      throw new ApiError(503, "TGIF API lookup is unavailable in offline mode.");
    }

    const url = `${TGIF_API_BASE}/static-talkgroups/${encodeURIComponent(cleanId)}`;
    let res: Response;
    try {
      res = await fetchWithTransientRetry(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "W5CDN-RadioPlanner/0.6.3",
        },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      const desc = describeFetchError(err, url);
      const diagnostic = await diagnoseServiceFailure({
        serviceId: "tgif",
        url,
        error: err,
        offlineOnly: this.offlineOnly,
      });
      throw new ApiError(502, `TGIF Network API unreachable (${url}): ${desc.summary}`, {
        url,
        method: "GET",
        errorCause: desc.detail,
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      });
    }

    if (res.status === 401 || res.status === 403) {
      const diagnostic = await diagnoseServiceFailure({
        serviceId: "tgif",
        url,
        httpStatus: res.status,
        extra: { deviceId: cleanId },
      });
      throw new ApiError(
        res.status,
        "TGIF Network rejected the API key or device ownership check (ensure device is online with secure hotspot auth).",
        {
          url,
          method: "GET",
          httpStatus: res.status,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        },
      );
    }
    if (res.status === 404) {
      const diagnostic = await diagnoseServiceFailure({
        serviceId: "tgif",
        url,
        httpStatus: 404,
        extra: { deviceId: cleanId },
      });
      throw new ApiError(404, `TGIF device ${cleanId} was not found or is currently offline.`, {
        url,
        method: "GET",
        httpStatus: 404,
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      });
    }
    if (!res.ok) {
      const diagnostic = await diagnoseServiceFailure({ serviceId: "tgif", url, httpStatus: res.status });
      throw new ApiError(res.status, `TGIF Network API error (HTTP ${res.status}).`, {
        url,
        method: "GET",
        httpStatus: res.status,
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      });
    }

    const raw = (await res.json()) as unknown;
    return normalizeTgifStaticTalkgroups(cleanId, raw);
  }

  /**
   * Verifies a TGIF Network Static Talkgroups API v1 Bearer token against `GET /v1/static-talkgroups/{device_dmr_id}`.
   */
  async testApiKey(
    deviceDmrId: string,
    overrideApiKey?: string | null,
  ): Promise<ApiKeyTestResult> {
    const token = normalizeBearerToken(overrideApiKey !== undefined ? overrideApiKey : this.apiKey);
    if (!token) {
      const diagnostic = await diagnoseServiceFailure({ serviceId: "tgif", errorCode: "missing_key" });
      return {
        ok: false,
        method: "GET",
        message: "No TGIF Network API key entered. Paste your TGIF Static Talkgroups API v1 Bearer token to verify.",
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      };
    }
    const cleanId = String(deviceDmrId ?? "").trim().replace(/\D+/g, "");
    if (!cleanId) {
      const diagnostic = await diagnoseServiceFailure({ serviceId: "tgif", errorCode: "missing_id" });
      return {
        ok: false,
        method: "GET",
        message: "Enter your TGIF DMR ID + ESSID (e.g. 322490102) to verify the account-scoped TGIF API token.",
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      };
    }
    if (this.offlineOnly) {
      const diagnostic = await diagnoseServiceFailure({ serviceId: "tgif", offlineOnly: true });
      return {
        ok: false,
        method: "GET",
        message: "Cannot verify TGIF API key while offline.",
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      };
    }
    const url = `${TGIF_API_BASE}/static-talkgroups/${encodeURIComponent(cleanId)}`;
    try {
      const res = await fetchWithTransientRetry(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "W5CDN-RadioPlanner/0.6.3",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403) {
        const diagnostic = await diagnoseServiceFailure({
          serviceId: "tgif",
          url,
          httpStatus: res.status,
          extra: { deviceId: cleanId },
        });
        return {
          ok: false,
          status: res.status,
          url,
          method: "GET",
          message: `TGIF rejected the API token or ESSID check (HTTP ${res.status}). Remember TGIF's Static Talkgroups API token is tied to a specific ESSID and is separate from your hotspot's DMR security password.`,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        };
      }
      if (res.status === 404) {
        const diagnostic = await diagnoseServiceFailure({
          serviceId: "tgif",
          url,
          httpStatus: 404,
          extra: { deviceId: cleanId },
        });
        return {
          ok: false,
          status: 404,
          url,
          method: "GET",
          message: `TGIF device ${cleanId} was not found or is currently offline (must be online with TGIF secure hotspot authentication).`,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        };
      }
      if (!res.ok) {
        const diagnostic = await diagnoseServiceFailure({ serviceId: "tgif", url, httpStatus: res.status });
        return {
          ok: false,
          status: res.status,
          url,
          method: "GET",
          message: `TGIF Network API v1 returned HTTP ${res.status}.`,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        };
      }
      const raw = (await res.json()) as unknown;
      const parsed = normalizeTgifStaticTalkgroups(cleanId, raw);
      const slots = [parsed.supports_ts1 ? "TS1" : "", parsed.supports_ts2 ? "TS2" : ""].filter(Boolean).join("/") || "TS2";
      return {
        ok: true,
        status: res.status,
        url,
        method: "GET",
        message: `TGIF API v1 verified for ${cleanId} (${parsed.talkgroups.length} static TG(s), ${slots}).`,
      };
    } catch (err) {
      const desc = describeFetchError(err, url);
      const diagnostic = await diagnoseServiceFailure({
        serviceId: "tgif",
        url,
        error: err,
        offlineOnly: this.offlineOnly,
      });
      return {
        ok: false,
        url,
        method: "GET",
        errorCause: desc.detail,
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
        message: `TGIF Network API unreachable: ${desc.summary}`,
      };
    }
  }
}
