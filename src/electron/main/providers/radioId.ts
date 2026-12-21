/**
 * @file src/electron/main/providers/radioId.ts — Module src/electron/main/providers/radioId.ts for the W5CDN Amateur Radio Desktop Suite.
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
/**
 * RadioID.net DMR Callsign Lookup and Talkgroup Expansion Helper.
 */

import fs from "node:fs";
import path from "node:path";
import { RadioChannel } from "../../shared/types";
import { describeFetchError, fetchWithTransientRetry } from "./dmrNetworks";
import { type ServiceFailureDiagnostic, diagnoseServiceFailure } from "./serviceDiagnostics";

export const DEFAULT_RADIOID_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7-day TTL

export const RADIOID_CACHE_FILES = [
  { filename: "user.csv", url: "https://radioid.net/static/user.csv" },
  { filename: "rptrs.json", url: "https://radioid.net/static/rptrs.json" },
  { filename: "cbridge_rptr.csv", url: "https://radioid.net/static/cbridge_rptr.csv" },
] as const;

export type RadioIdCacheFilename = (typeof RADIOID_CACHE_FILES)[number]["filename"];

export interface RadioIdCacheFileStatus {
  filename: RadioIdCacheFilename;
  path: string;
  exists: boolean;
  fresh: boolean;
  ageDays: number | null;
  bytes: number;
}

/**
 * Data contract and TypeScript shape for DMR talkgroup.
 */
export interface DmrTalkgroup {
  name: string;
  tgId: string;
  timeSlot: number;
}

export const DEFAULT_DMR_TALKGROUPS: DmrTalkgroup[] = [
  { name: "Local 9", tgId: "9", timeSlot: 2 },
  { name: "Parrot", tgId: "9990", timeSlot: 2 },
  { name: "Statewide", tgId: "3148", timeSlot: 1 },
  { name: "USA Nationwide", tgId: "3100", timeSlot: 1 },
  { name: "TAC 310", tgId: "310", timeSlot: 1 },
];

/**
 * Data contract and TypeScript shape for radio ID result.
 */
export interface RadioIdResult {
  callsign: string;
  dmrId: string;
  fname: string;
  surname: string;
  city: string;
  state: string;
  country: string;
}

export interface RadioIdRepeaterEntry {
  id: string;
  callsign: string;
  frequency: number;
  colorCode: number | null;
  offset: number | null;
  network: string;
  city: string;
  state: string;
}

/**
 * Parses RadioID.net `rptrs.json` (either top-level array or `{ rptrs: [...] }` / `{ results: [...] }`)
 * into normalized repeater records with ID, callsign, frequency, Color Code, and network.
 */
export function parseRadioIdRepeatersJson(raw: unknown): RadioIdRepeaterEntry[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? ((raw as { rptrs?: unknown[]; results?: unknown[] }).rptrs ??
        (raw as { rptrs?: unknown[]; results?: unknown[] }).results ??
        [])
      : [];
  if (!Array.isArray(arr)) return [];

  const out: RadioIdRepeaterEntry[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const idDigits = String(rec.id ?? rec.locator ?? "").trim().replace(/\D+/g, "");
    const callsign = String(rec.callsign ?? "").trim().toUpperCase();
    const freq = Number(rec.frequency ?? rec.rx_freq ?? rec.output_freq);
    if (!Number.isFinite(freq) || freq <= 0 || (!idDigits && !callsign)) continue;
    const ccRaw = rec.color_code ?? rec.colorCode ?? rec.cc;
    const ccNum = ccRaw !== undefined && ccRaw !== null && String(ccRaw).trim() !== "" ? Number(ccRaw) : NaN;
    const colorCode = Number.isFinite(ccNum) && ccNum >= 0 && ccNum <= 15 ? Math.round(ccNum) : null;
    const offNum = Number(rec.offset);
    const offset = Number.isFinite(offNum) ? offNum : null;
    const network = String(rec.ipsc_network ?? rec.network ?? "").trim();
    out.push({
      id: idDigits,
      callsign,
      frequency: Number(freq.toFixed(5)),
      colorCode,
      offset,
      network,
      city: String(rec.city ?? "").trim(),
      state: String(rec.state ?? "").trim(),
    });
  }
  return out;
}

/**
 * Encapsulates radio ID provider state, persistence, and domain operations.
 */
export class RadioIdProvider {
  private offlineOnly: boolean;
  cacheDir: string | null;
  readonly ttlMs: number;
  private repeaterIndexCache: {
    mtimeMs: number;
    byId: Map<string, RadioIdRepeaterEntry>;
    byFreqCall: Map<string, RadioIdRepeaterEntry>;
    byCallsign: Map<string, RadioIdRepeaterEntry[]>;
  } | null = null;

  constructor(offlineOnly = false, cacheDir: string | null = null, ttlMs = DEFAULT_RADIOID_CACHE_TTL_MS) {
    this.offlineOnly = offlineOnly;
    this.cacheDir = cacheDir;
    this.ttlMs = ttlMs;
  }

  /**
   * Updates the RadioID per-source cache directory (`cache/radioid/`).
   */
  setCacheDir(dir: string | null): void {
    this.cacheDir = dir;
    this.repeaterIndexCache = null;
  }

  /**
   * Resolves the local cache path for a RadioID static dataset (`user.csv`, `rptrs.json`, `cbridge_rptr.csv`).
   */
  getCacheFilePath(filename: RadioIdCacheFilename): string | null {
    if (!this.cacheDir) return null;
    return path.join(this.cacheDir, filename);
  }

  /**
   * Returns true if the cached RadioID file exists and is within the 7-day TTL.
   */
  isCacheFileFresh(filename: RadioIdCacheFilename, nowMs = Date.now()): boolean {
    const filePath = this.getCacheFilePath(filename);
    if (!filePath || !fs.existsSync(filePath)) return false;
    try {
      const stat = fs.statSync(filePath);
      return stat.size > 0 && nowMs - stat.mtimeMs < this.ttlMs;
    } catch {
      return false;
    }
  }

  /**
   * Returns freshness and size status for all RadioID cache files (`user.csv`, `rptrs.json`, `cbridge_rptr.csv`).
   */
  getCacheStatus(nowMs = Date.now()): RadioIdCacheFileStatus[] {
    return RADIOID_CACHE_FILES.map(({ filename }) => {
      const filePath = this.getCacheFilePath(filename) || "";
      if (!filePath || !fs.existsSync(filePath)) {
        return { filename, path: filePath, exists: false, fresh: false, ageDays: null, bytes: 0 };
      }
      try {
        const stat = fs.statSync(filePath);
        const ageMs = Math.max(0, nowMs - stat.mtimeMs);
        return {
          filename,
          path: filePath,
          exists: true,
          fresh: stat.size > 0 && ageMs < this.ttlMs,
          ageDays: Number((ageMs / (1000 * 60 * 60 * 24)).toFixed(2)),
          bytes: stat.size,
        };
      } catch {
        return { filename, path: filePath, exists: false, fresh: false, ageDays: null, bytes: 0 };
      }
    });
  }

  /**
   * Refreshes RadioID static datasets (`user.csv`, `rptrs.json`, `cbridge_rptr.csv`) into `cache/radioid/`
   * respecting the 7-day TTL unless `forceRefresh` is true (on-demand `sync-users`).
   */
  async syncUsers(opts?: {
    forceRefresh?: boolean;
    nowMs?: number;
  }): Promise<{
    ok: boolean;
    cacheDir: string | null;
    downloaded: string[];
    skippedFresh: string[];
    errors: string[];
    files: RadioIdCacheFileStatus[];
  }> {
    const now = opts?.nowMs ?? Date.now();
    const downloaded: string[] = [];
    const skippedFresh: string[] = [];
    const errors: string[] = [];

    if (!this.cacheDir) {
      return { ok: false, cacheDir: null, downloaded, skippedFresh, errors: ["RadioID cache directory not configured."], files: [] };
    }
    fs.mkdirSync(this.cacheDir, { recursive: true });

    for (const item of RADIOID_CACHE_FILES) {
      if (!opts?.forceRefresh && this.isCacheFileFresh(item.filename, now)) {
        skippedFresh.push(item.filename);
        continue;
      }
      if (this.offlineOnly) {
        errors.push(`${item.filename}: offline mode`);
        continue;
      }
      try {
        const res = await fetchWithTransientRetry(item.url, {
          headers: { "User-Agent": "W5CDN-RadioPlanner/0.6.3" },
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok) {
          errors.push(`${item.filename}: HTTP ${res.status}`);
          continue;
        }
        const text = await res.text();
        const dest = path.join(this.cacheDir, item.filename);
        fs.writeFileSync(dest, text, "utf-8");
        if (item.filename === "rptrs.json") this.repeaterIndexCache = null;
        downloaded.push(item.filename);
      } catch (err) {
        const desc = describeFetchError(err, item.url);
        errors.push(`${item.filename}: ${desc.summary}`);
      }
    }

    return {
      ok: errors.length === 0,
      cacheDir: this.cacheDir,
      downloaded,
      skippedFresh,
      errors,
      files: this.getCacheStatus(now),
    };
  }

  /**
   * Automatically ensures `cache/radioid/rptrs.json` is downloaded and fresh (within the 7-day TTL)
   * without downloading the full 25MB `user.csv` unless explicitly requested via `syncUsers()`.
   */
  async ensureRepeatersCached(opts?: {
    forceRefresh?: boolean;
    nowMs?: number;
  }): Promise<{ ok: boolean; path: string | null; downloaded: boolean; count: number; error?: string }> {
    const filePath = this.getCacheFilePath("rptrs.json");
    if (!filePath || !this.cacheDir) {
      return { ok: false, path: null, downloaded: false, count: 0, error: "RadioID cache directory not configured." };
    }
    const now = opts?.nowMs ?? Date.now();
    let downloaded = false;

    if (opts?.forceRefresh || !this.isCacheFileFresh("rptrs.json", now)) {
      if (!this.offlineOnly) {
        const url = "https://radioid.net/static/rptrs.json";
        try {
          fs.mkdirSync(this.cacheDir, { recursive: true });
          const res = await fetchWithTransientRetry(url, {
            headers: { "User-Agent": "W5CDN-RadioPlanner/0.6.3", Accept: "application/json" },
            signal: AbortSignal.timeout(15000),
          });
          if (res.ok) {
            const text = await res.text();
            fs.writeFileSync(filePath, text, "utf-8");
            this.repeaterIndexCache = null;
            downloaded = true;
          } else if (!fs.existsSync(filePath)) {
            return { ok: false, path: filePath, downloaded: false, count: 0, error: `HTTP ${res.status}` };
          }
        } catch (err) {
          if (!fs.existsSync(filePath)) {
            const desc = describeFetchError(err, url);
            return { ok: false, path: filePath, downloaded: false, count: 0, error: desc.summary };
          }
        }
      }
    }

    const index = this.loadRepeaterIndex();
    if (!index) {
      return { ok: false, path: filePath, downloaded, count: 0, error: "RadioID rptrs.json cache unavailable." };
    }
    return { ok: true, path: filePath, downloaded, count: index.byId.size };
  }

  private loadRepeaterIndex(): {
    mtimeMs: number;
    byId: Map<string, RadioIdRepeaterEntry>;
    byFreqCall: Map<string, RadioIdRepeaterEntry>;
    byCallsign: Map<string, RadioIdRepeaterEntry[]>;
  } | null {
    const filePath = this.getCacheFilePath("rptrs.json");
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      const stat = fs.statSync(filePath);
      if (this.repeaterIndexCache && this.repeaterIndexCache.mtimeMs === stat.mtimeMs) {
        return this.repeaterIndexCache;
      }
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8")) as unknown;
      const entries = parseRadioIdRepeatersJson(parsed);
      const byId = new Map<string, RadioIdRepeaterEntry>();
      const byFreqCall = new Map<string, RadioIdRepeaterEntry>();
      const byCallsign = new Map<string, RadioIdRepeaterEntry[]>();
      for (const entry of entries) {
        if (entry.id) byId.set(entry.id, entry);
        if (entry.callsign && entry.frequency > 0) {
          byFreqCall.set(`${entry.frequency.toFixed(4)}_${entry.callsign}`, entry);
          const list = byCallsign.get(entry.callsign) ?? [];
          list.push(entry);
          byCallsign.set(entry.callsign, list);
        }
      }
      this.repeaterIndexCache = { mtimeMs: stat.mtimeMs, byId, byFreqCall, byCallsign };
      return this.repeaterIndexCache;
    } catch {
      return null;
    }
  }

  /**
   * Looks up a DMR repeater in the locally cached RadioID.net `rptrs.json` index by
   * 6-digit DMR Repeater ID, then `{freq4}_{callsign}`, then nearest frequency (<= 0.005 MHz) for the same callsign.
   */
  findRepeaterMatch(
    dmrRepeaterId?: string | null,
    rxFreqMhz?: number | null,
    callsign?: string | null,
  ): RadioIdRepeaterEntry | null {
    const index = this.loadRepeaterIndex();
    if (!index) return null;
    const cleanId = String(dmrRepeaterId ?? "").trim().replace(/\D+/g, "");
    if (cleanId && index.byId.has(cleanId)) {
      return index.byId.get(cleanId)!;
    }
    const cleanCall = String(callsign ?? "").trim().toUpperCase().split(/[\s/]+/)[0] || "";
    if (cleanCall && rxFreqMhz && Number.isFinite(rxFreqMhz)) {
      const exactKey = `${rxFreqMhz.toFixed(4)}_${cleanCall}`;
      if (index.byFreqCall.has(exactKey)) {
        return index.byFreqCall.get(exactKey)!;
      }
      const candidates = index.byCallsign.get(cleanCall) ?? [];
      for (const cand of candidates) {
        if (Math.abs(cand.frequency - rxFreqMhz) <= 0.005) {
          return cand;
        }
      }
    }
    return null;
  }

  /**
   * Enriches DMR channels missing Color Code, DMR Repeater ID, or DMR network
   * by automatically refreshing and consulting the local 7-day `cache/radioid/rptrs.json` database.
   */
  async enrichDmrChannels(
    channels: RadioChannel[],
  ): Promise<{ channels: RadioChannel[]; enrichedCount: number; downloadedCache: boolean }> {
    const needsEnrich = channels.some(
      (ch) =>
        (ch.mode || "").toUpperCase() === "DMR" &&
        (ch.colorCode === null || ch.colorCode === undefined || !ch.dmrRepeaterId || !ch.dmrNetwork),
    );
    if (!needsEnrich) {
      return { channels, enrichedCount: 0, downloadedCache: false };
    }

    const cacheRes = await this.ensureRepeatersCached();
    if (!cacheRes.ok) {
      return { channels, enrichedCount: 0, downloadedCache: false };
    }

    let enrichedCount = 0;
    const out = channels.map((ch) => {
      if ((ch.mode || "").toUpperCase() !== "DMR") return ch;
      if (ch.colorCode !== null && ch.colorCode !== undefined && ch.dmrRepeaterId && ch.dmrNetwork) {
        return ch;
      }
      const match = this.findRepeaterMatch(ch.dmrRepeaterId, ch.rxFreq, ch.callsign);
      if (!match) return ch;
      const nextCc = ch.colorCode !== null && ch.colorCode !== undefined ? ch.colorCode : match.colorCode;
      const nextId = ch.dmrRepeaterId || match.id || null;
      const nextNet = ch.dmrNetwork || match.network || null;
      if (nextCc !== ch.colorCode || nextId !== ch.dmrRepeaterId || nextNet !== ch.dmrNetwork) {
        enrichedCount += 1;
        return {
          ...ch,
          colorCode: nextCc,
          dmrRepeaterId: nextId,
          dmrNetwork: nextNet,
        };
      }
      return ch;
    });

    return { channels: out, enrichedCount, downloadedCache: cacheRes.downloaded };
  }

  /**
   * Lookups callsign asynchronously.
   * @param callsign — callsign input parameter.
   */
  async lookupCallsign(callsign: string): Promise<RadioIdResult | null> {
    const clean = (callsign || "").trim().toUpperCase();
    if (!clean || this.offlineOnly) return null;
    try {
      const url = `https://radioid.net/api/dmr/user/?callsign=${encodeURIComponent(clean)}`;
      const res = await fetch(url, {
        headers: { "User-Agent": "W5CDN-RadioPlanner/0.2.0", Accept: "application/json" },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as {
        results?: Array<{
          callsign?: string;
          id?: number | string;
          fname?: string;
          surname?: string;
          city?: string;
          state?: string;
          country?: string;
        }>;
      };
      const first = body?.results?.[0];
      if (!first || !first.id) return null;
      return {
        callsign: String(first.callsign || clean).toUpperCase(),
        dmrId: String(first.id),
        fname: String(first.fname || ""),
        surname: String(first.surname || ""),
        city: String(first.city || ""),
        state: String(first.state || ""),
        country: String(first.country || ""),
      };
    } catch {
      return null;
    }
  }

  /**
   * Tests RadioID.net API reachability & credentials using the configured callsign (or probe fallback).
   */
  async testConnection(
    callsign?: string | null,
    apiKey?: string | null,
  ): Promise<{
    ok: boolean;
    status?: number;
    url?: string;
    method?: string;
    errorCause?: string;
    help?: string;
    diagnostic?: ServiceFailureDiagnostic;
    message: string;
    dmrId?: string;
  }> {
    if (this.offlineOnly) {
      const diagnostic = await diagnoseServiceFailure({ serviceId: "radioid", offlineOnly: true });
      return {
        ok: false,
        method: "GET",
        message: "Cannot verify RadioID.net while offline.",
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      };
    }
    const probeCall = (callsign || "").trim().toUpperCase() || "W5CDN";
    const headers: Record<string, string> = {
      "User-Agent": "W5CDN-RadioPlanner/0.6.3",
      Accept: "application/json",
    };
    const cleanKey = (apiKey || "").trim();
    if (cleanKey) {
      headers.Authorization = `Bearer ${cleanKey}`;
    }
    const url = `https://radioid.net/api/dmr/user/?callsign=${encodeURIComponent(probeCall)}`;
    try {
      const res = await fetchWithTransientRetry(url, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403) {
        const diagnostic = await diagnoseServiceFailure({ serviceId: "radioid", url, httpStatus: res.status });
        return {
          ok: false,
          status: res.status,
          url,
          method: "GET",
          message: `RadioID.net rejected credentials (HTTP ${res.status}).`,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        };
      }
      if (!res.ok) {
        const diagnostic = await diagnoseServiceFailure({ serviceId: "radioid", url, httpStatus: res.status });
        return {
          ok: false,
          status: res.status,
          url,
          method: "GET",
          message: `RadioID.net API returned HTTP ${res.status}.`,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        };
      }
      const body = (await res.json()) as {
        results?: Array<{ callsign?: string; id?: number | string }>;
      };
      const first = body?.results?.[0];
      if (first?.id) {
        return {
          ok: true,
          status: res.status,
          url,
          method: "GET",
          dmrId: String(first.id),
          message: `RadioID.net verified (${String(first.callsign || probeCall).toUpperCase()} → DMR ID ${first.id}).`,
        };
      }
      return {
        ok: true,
        status: res.status,
        url,
        method: "GET",
        message: `RadioID.net API reachable (no DMR ID record matched ${probeCall}).`,
      };
    } catch (err) {
      const desc = describeFetchError(err, url);
      const diagnostic = await diagnoseServiceFailure({
        serviceId: "radioid",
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
        message: `RadioID.net unreachable: ${desc.summary}`,
      };
    }
  }

  static duplicateChannelForTalkgroups(
    channel: RadioChannel,
    talkgroups: DmrTalkgroup[] = DEFAULT_DMR_TALKGROUPS,
  ): RadioChannel[] {
    return talkgroups.map((tg, idx) => ({
      ...channel,
      number: channel.number + idx,
      mode: "DMR",
      colorCode: channel.colorCode ?? 1,
      timeSlot: tg.timeSlot,
      dmrId: tg.tgId,
      contact: tg.name,
      name: `${(channel.city || channel.callsign || channel.name).slice(0, 8)} ${tg.name.slice(0, 6)}`.trim(),
      comment: `${channel.comment ? `${channel.comment} | ` : ""}DMR TG ${tg.tgId} (${tg.name}) TS${tg.timeSlot}`,
    }));
  }
}
