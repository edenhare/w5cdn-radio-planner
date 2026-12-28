/**
 * @file src/electron/main/providers/repeaterbook.ts — Module src/electron/main/providers/repeaterbook.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * RepeaterBook Local Cache + Live REST Provider + Offline Amateur/GMRS Fallback.
 */

import fs from "node:fs";
import path from "node:path";
import { dstarBandModule, formatDstarCall8 } from "../../shared/sanitize";
import { RadioChannel, createRadioChannel } from "../../shared/types";
import { getSourceCacheDir, resolveResourcesDir } from "../paths";
import { describeFetchError, fetchWithTransientRetry } from "./dmrNetworks";
import { type ServiceFailureDiagnostic, diagnoseServiceFailure } from "./serviceDiagnostics";

/**
 * Data contract and TypeScript shape for state geo data.
 */
interface StateGeoData {
  US_STATE_ABBR: Record<string, string>;
  FIPS_STATE_ABBR: Record<string, string>;
  STATE_TO_FIPS: Record<string, string>;
  US_STATE_REGIONS: Record<string, Array<[number, number, number, number]> | [number, number, number, number]>;
}

/**
 * Data contract and TypeScript shape for raw repeater record.
 */
interface RawRepeaterRecord {
  [key: string]: unknown;
}

let stateGeoCache: StateGeoData | null = null;
let offlineRepeatersCache: RawRepeaterRecord[] | null = null;
let gmrsRepeatersCache: RawRepeaterRecord[] | null = null;
let wxStationsCache: RawRepeaterRecord[] | null = null;

/**
 * Loads state geo.
 */
function loadStateGeo(): StateGeoData {
  if (stateGeoCache) return stateGeoCache;
  const filePath = path.join(resolveResourcesDir(), "state_geo.json");
  stateGeoCache = JSON.parse(fs.readFileSync(filePath, "utf-8")) as StateGeoData;
  return stateGeoCache;
}

/**
 * Gets offline repeaters.
 */
export function getOfflineRepeaters(): RawRepeaterRecord[] {
  if (offlineRepeatersCache) return offlineRepeatersCache;
  try {
    const filePath = path.join(resolveResourcesDir(), "offline_repeaters.json");
    offlineRepeatersCache = JSON.parse(fs.readFileSync(filePath, "utf-8")) as RawRepeaterRecord[];
  } catch {
    offlineRepeatersCache = [];
  }
  return offlineRepeatersCache;
}

/**
 * Gets GMRS repeaters.
 */
export function getGmrsRepeaters(): RawRepeaterRecord[] {
  if (gmrsRepeatersCache) return gmrsRepeatersCache;
  try {
    const filePath = path.join(resolveResourcesDir(), "gmrs_repeaters.json");
    gmrsRepeatersCache = JSON.parse(fs.readFileSync(filePath, "utf-8")) as RawRepeaterRecord[];
  } catch {
    gmrsRepeatersCache = [];
  }
  return gmrsRepeatersCache;
}

/**
 * Gets offline WX stations.
 */
export function getOfflineWxStations(): RadioChannel[] {
  if (!wxStationsCache) {
    try {
      const filePath = path.join(resolveResourcesDir(), "offline_wx_stations.json");
      wxStationsCache = JSON.parse(fs.readFileSync(filePath, "utf-8")) as RawRepeaterRecord[];
    } catch {
      wxStationsCache = [];
    }
  }
  return wxStationsCache.map((rec, idx) => {
    const rxFreq = Number(rec.rxFreq ?? rec.Frequency ?? 162.55);
    const city = String(rec.city ?? "").trim() || null;
    const state = String(rec.state ?? "").trim() || null;
    const callsign = String(rec.callsign ?? "").trim() || null;
    const lat = rec.lat !== undefined ? Number(rec.lat) : null;
    const lon = rec.lon !== undefined ? Number(rec.lon) : null;
    const name = String(rec.name ?? (city ? `${city} WX` : `WX ${rxFreq.toFixed(3)}`)).trim();
    const comment =
      String(rec.comment ?? "").trim() ||
      [callsign ? `NOAA NWR ${callsign}` : "NOAA Weather Radio", city && state ? `${city}, ${state}` : city]
        .filter(Boolean)
        .join(" - ");
    return createRadioChannel({
      number: idx + 1,
      name,
      callsign,
      rxFreq,
      txFreq: rxFreq,
      offset: 0,
      offsetDir: "off",
      mode: "FM",
      power: "Low",
      toneMode: "None",
      ctcss: "None",
      rxCtcss: "None",
      dcs: "None",
      rxDcs: "None",
      city,
      state,
      lat: lat !== null && Number.isFinite(lat) ? lat : null,
      lon: lon !== null && Number.isFinite(lon) ? lon : null,
      specialType: "WX",
      comment,
    });
  });
}

/**
 * Resolves state code.
 * @param stateInput — state input input parameter.
 */
export function resolveStateCode(stateInput: string): string | null {
  const geo = loadStateGeo();
  const s = (stateInput || "").trim().toUpperCase();
  if (!s) return null;
  if (s in geo.STATE_TO_FIPS) return s;
  const low = s.toLowerCase();
  for (const [name, abbr] of Object.entries(geo.US_STATE_ABBR)) {
    if (name.toLowerCase() === low) return abbr;
  }
  if (s in geo.FIPS_STATE_ABBR) return geo.FIPS_STATE_ABBR[s];
  return null;
}

/**
 * Handles extract state from text.
 * @param text — text input parameter.
 */
export function extractStateFromText(text: string): string | null {
  if (!text) return null;
  const geo = loadStateGeo();
  const parts = text.split(",").map((p) => p.trim());
  for (let i = parts.length - 1; i >= 0; i--) {
    const tokens = parts[i].split(/\s+/);
    for (const tok of tokens) {
      const code = resolveStateCode(tok);
      if (code) return code;
    }
    const whole = resolveStateCode(parts[i]);
    if (whole) return whole;
  }
  const upper = text.toUpperCase();
  for (const [name, abbr] of Object.entries(geo.US_STATE_ABBR)) {
    if (upper.includes(name.toUpperCase())) return abbr;
  }
  return null;
}

/**
 * Handles identify states for point and radius.
 * @param lat — lat input parameter.
 * @param lon — lon input parameter.
 * @param radiusMiles — radius miles input parameter.
 */
export function identifyStatesForPointAndRadius(lat: number, lon: number, radiusMiles: number): string[] {
  const geo = loadStateGeo();
  const degLat = radiusMiles / 69.0;
  const degLon = radiusMiles / (69.0 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));

  const minLat = lat - degLat;
  const maxLat = lat + degLat;
  const minLon = lon - degLon;
  const maxLon = lon + degLon;

  const states: string[] = [];
  for (const [abbr, rawRegion] of Object.entries(geo.US_STATE_REGIONS)) {
    const boxes: Array<[number, number, number, number]> = Array.isArray(rawRegion[0])
      ? (rawRegion as Array<[number, number, number, number]>)
      : [rawRegion as [number, number, number, number]];
    for (const [sMinLat, sMaxLat, sMinLon, sMaxLon] of boxes) {
      const latOverlap = maxLat >= sMinLat && minLat <= sMaxLat;
      const lonOverlap = maxLon >= sMinLon && minLon <= sMaxLon;
      if (latOverlap && lonOverlap) {
        states.push(abbr);
        break;
      }
    }
  }
  return states.sort();
}

export function identifyStatesForRoute(
  routePoints: Array<[number, number]>,
  corridorMiles: number,
  waypointNames: string[] = [],
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const addState = (st: string | null) => {
    if (st && !seen.has(st)) {
      seen.add(st);
      ordered.push(st);
    }
  };

  // Prioritize explicit waypoint states first in route order so multi-state and cross-border
  // routes (e.g. US -> Canada/Ontario) always fetch user-named regions ahead of peripheral overlaps.
  for (const name of waypointNames) {
    addState(extractStateFromText(name));
  }

  const overlapFound = new Set<string>();
  for (const [lat, lon] of routePoints) {
    for (const st of identifyStatesForPointAndRadius(lat, lon, Math.max(15, corridorMiles))) {
      overlapFound.add(st);
    }
  }
  // Interpolate midpoints for long highway segments
  for (let i = 0; i < routePoints.length - 1; i++) {
    const [aLat, aLon] = routePoints[i];
    const [bLat, bLon] = routePoints[i + 1];
    const steps = 6;
    for (let s = 1; s < steps; s++) {
      const f = s / steps;
      const mLat = aLat + f * (bLat - aLat);
      const mLon = aLon + f * (bLon - aLon);
      for (const st of identifyStatesForPointAndRadius(mLat, mLon, Math.max(15, corridorMiles))) {
        overlapFound.add(st);
      }
    }
  }
  for (const st of Array.from(overlapFound).sort()) {
    addState(st);
  }
  return ordered;
}

export function identifyStatesForProximity(
  lat: number,
  lon: number,
  radiusMiles: number,
  centerText = "",
): string[] {
  const found = new Set<string>(identifyStatesForPointAndRadius(lat, lon, radiusMiles));
  const st = extractStateFromText(centerText);
  if (st) found.add(st);
  return Array.from(found).sort();
}

/**
 * Handles normalize repeater record.
 * @param raw — raw input parameter.
 * @param index — index input parameter.
 * @param allowedUseSet — allowed use set input parameter.
 */
function parseCoord(val: unknown): number | null {
  if (val === undefined || val === null) return null;
  if (typeof val === "string" && !val.trim()) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function normalizeRepeaterRecord(
  raw: RawRepeaterRecord,
  index: number,
  allowedUseSet: Set<string> = new Set(["OPEN"]),
): RadioChannel | null {
  const useVal = String(raw.Use || raw.use || "OPEN").trim().toUpperCase();
  if (allowedUseSet.size > 0 && !allowedUseSet.has(useVal)) {
    return null;
  }

  const rxFreq = Number(raw.Frequency ?? raw.rxFreq ?? raw.frequency);
  if (!Number.isFinite(rxFreq) || rxFreq <= 0) return null;

  const inputRaw = raw["Input Freq"] ?? raw.txFreq ?? raw.input_freq;
  let txFreq = Number(inputRaw);
  if (!Number.isFinite(txFreq) || txFreq <= 0) {
    txFreq = rxFreq;
  }

  const diff = txFreq - rxFreq;
  const offset = Math.abs(diff);
  const offsetDir = offset > 1e-4 ? (diff > 0 ? "+" : "-") : "off";

  const callsign = String(raw.Callsign ?? raw.callsign ?? "").trim() || null;
  const city = String(raw["Nearest City"] ?? raw.city ?? "").trim() || null;
  const state = String(raw.State ?? raw.state ?? "").trim() || null;
  const lat = parseCoord(raw.Lat ?? raw.lat);
  const lon = parseCoord(raw.Long ?? raw.lon ?? raw.Lon);

  const pl = String(raw.PL ?? raw.ctcss ?? "").trim();
  const tsq = String(raw.TSQ ?? raw.rxCtcss ?? "").trim();
  let toneMode = "None";
  let ctcss = "None";
  let rxCtcss = "None";
  let dcs = "None";
  let rxDcs = "None";

  if (pl && pl.toUpperCase() !== "NONE" && pl !== "0") {
    if (pl.toUpperCase().startsWith("D")) {
      toneMode = "DCS";
      dcs = pl.slice(1).replace(/\D/g, "") || "023";
      rxDcs = dcs;
    } else if (!Number.isNaN(Number(pl))) {
      toneMode = "Tone";
      ctcss = Number(pl).toFixed(1);
    }
  }
  if (tsq && tsq.toUpperCase() !== "NONE" && tsq !== "0") {
    if (!Number.isNaN(Number(tsq))) {
      toneMode = "TSQL";
      rxCtcss = Number(tsq).toFixed(1);
      if (ctcss === "None") ctcss = rxCtcss;
    }
  }

  const rawDmrFlag = String(raw.DMR ?? "").trim().toUpperCase();
  const dmrCcRaw = raw["DMR Color Code"] ?? raw["Color Code"] ?? raw.color_code ?? raw.colorCode ?? raw.CC ?? raw.cc;
  const dmrCcText = dmrCcRaw !== undefined && dmrCcRaw !== null ? String(dmrCcRaw).trim() : "";
  const hasDmrColorCode =
    rawDmrFlag !== "NO" &&
    dmrCcText !== "" &&
    dmrCcText.toUpperCase() !== "NONE" &&
    !Number.isNaN(Number(dmrCcText));
  const rawModeUp = String(raw.mode ?? "").trim().toUpperCase();
  const isDmr = rawDmrFlag === "YES" || rawModeUp === "DMR" || hasDmrColorCode;
  const rawDstar = String(raw["D-Star"] ?? raw.DStar ?? raw.dstar ?? "").trim().toUpperCase();
  const rawFmAnalog = String(raw["FM Analog"] ?? "").trim().toUpperCase();
  const isExplicitDv = rawModeUp === "DV" || rawModeUp === "D-STAR" || rawModeUp === "DSTAR";
  const isDstar = !isDmr && (isExplicitDv || (rawDstar === "YES" && rawFmAnalog !== "YES"));

  const mode = isDmr
    ? "DMR"
    : isDstar
      ? "DV"
      : String(raw.mode ?? "FM").trim().toUpperCase() || "FM";

  let colorCode: number | null = null;
  if (isDmr) {
    if (dmrCcText !== "" && Number.isFinite(Number(dmrCcText))) {
      const n = Math.round(Number(dmrCcText));
      if (n >= 0 && n <= 15) colorCode = n;
    }
    if (colorCode === null) {
      const notesBlob = `${String(raw.Notes ?? "")} ${String(raw.Landmark ?? "")} ${String(raw.comment ?? "")}`;
      const ccMatch = notesBlob.match(/\b(?:CC|COLOR\s*CODE)\s*[:=#]?\s*(\d{1,2})\b/i);
      if (ccMatch) {
        const n = parseInt(ccMatch[1], 10);
        if (n >= 0 && n <= 15) colorCode = n;
      }
    }
    // DMR repeaters use Color Code instead of analog CTCSS/DCS
    toneMode = "None";
    ctcss = "None";
    rxCtcss = "None";
    dcs = "None";
    rxDcs = "None";
  }
  const dmrRptIdRaw = raw["DMR ID"] ?? raw.dmrRepeaterId ?? raw.repeaterId ?? raw.dmr_id;
  const dmrRptIdDigits =
    dmrRptIdRaw !== undefined && dmrRptIdRaw !== null ? String(dmrRptIdRaw).trim().replace(/\D+/g, "") : "";
  const dmrRepeaterId = isDmr && dmrRptIdDigits.length >= 4 && dmrRptIdDigits.length <= 10 ? dmrRptIdDigits : null;

  let urcall: string | null = null;
  let rpt1Call: string | null = null;
  let rpt2Call: string | null = null;
  let dvCode: number | null = null;
  if (isDstar) {
    // D-STAR repeaters use digital voice routing instead of analog CTCSS/DCS
    toneMode = "None";
    ctcss = "None";
    rxCtcss = "None";
    dcs = "None";
    rxDcs = "None";

    const mod = dstarBandModule(rxFreq);
    const rawUrcall = String(raw.urcall ?? raw.URCALL ?? "").trim().toUpperCase().slice(0, 8);
    const rawRpt1 = raw.rpt1Call ?? raw.RPT1CALL;
    const rawRpt2 = raw.rpt2Call ?? raw.RPT2CALL;
    const rawDvCode = raw.dvCode ?? raw.DVCODE;

    urcall = rawUrcall || "CQCQCQ";
    rpt1Call =
      rawRpt1 !== undefined && rawRpt1 !== null && String(rawRpt1).trim()
        ? formatDstarCall8(String(rawRpt1))
        : callsign
          ? formatDstarCall8(callsign, mod)
          : null;
    rpt2Call =
      rawRpt2 !== undefined && rawRpt2 !== null && String(rawRpt2).trim()
        ? formatDstarCall8(String(rawRpt2))
        : callsign
          ? formatDstarCall8(callsign, "G")
          : null;
    dvCode =
      rawDvCode !== undefined && rawDvCode !== null && rawDvCode !== "" && Number.isFinite(Number(rawDvCode))
        ? Math.max(0, Math.min(99, Math.round(Number(rawDvCode))))
        : 0;
  }

  const isGmrs = rxFreq >= 462.0 && rxFreq <= 468.0;
  const specialType = isGmrs ? "GMRS" : "REPEATERS";

  const landmark = String(raw.Landmark ?? raw.comment ?? "").trim();
  const displayName = city ? `${city} ${rxFreq.toFixed(2)}` : callsign || `RPT ${rxFreq.toFixed(2)}`;
  const commentParts = [callsign, city && state ? `${city}, ${state}` : city, landmark].filter(Boolean);

  return createRadioChannel({
    number: index + 1,
    name: displayName,
    callsign,
    rxFreq,
    txFreq,
    offset,
    offsetDir,
    mode,
    power: "High",
    toneMode,
    ctcss,
    rxCtcss,
    dcs,
    rxDcs,
    city,
    state,
    lat: lat !== null && Number.isFinite(lat) ? lat : null,
    lon: lon !== null && Number.isFinite(lon) ? lon : null,
    specialType,
    colorCode: colorCode !== null && Number.isFinite(colorCode) ? colorCode : null,
    timeSlot: isDmr ? 1 : null,
    dmrRepeaterId,
    urcall,
    rpt1Call,
    rpt2Call,
    dvCode,
    comment: commentParts.join(" - "),
  });
}

/**
 * Data contract and TypeScript shape for cached state file info.
 */
export interface CachedStateFileInfo {
  state: string;
  filename: string;
  date: string;
  age_days: number;
  count: number;
}

export const DEFAULT_REPEATERBOOK_USER_AGENT = "RepeaterBook Python Client/0.6.0 (+micael@jarniac.dev)";

function extractHttpErrorDetails(rawText: string): { errorCode?: string; detail?: string } {
  const trimmed = (rawText || "").trim();
  if (!trimmed) return {};

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const pickStr = (val: unknown): string | undefined =>
        typeof val === "string" && val.trim() ? val.trim() : undefined;
      const errorCode = pickStr(parsed.error_code) ?? pickStr(parsed.code);
      const parts: string[] = [];
      for (const candidate of [parsed.error, parsed.message, parsed.detail, parsed.reason]) {
        const s = pickStr(candidate);
        if (s && s !== errorCode && !parts.includes(s)) {
          parts.push(s);
        }
      }
      return {
        errorCode,
        detail: parts.length > 0 ? parts.join(" — ") : undefined,
      };
    }
  } catch {
    // Non-JSON response body
  }

  let snippet = trimmed;
  if (/<[a-z][\s\S]*>/i.test(snippet)) {
    const titleMatch = snippet.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch && titleMatch[1].trim()) {
      snippet = titleMatch[1].trim();
    } else {
      snippet = snippet.replace(/<[^>]+>/g, " ");
    }
  }
  snippet = snippet.replace(/\s+/g, " ").trim();
  if (snippet.length > 180) {
    snippet = `${snippet.slice(0, 177)}...`;
  }
  return snippet ? { detail: snippet } : {};
}

/**
 * Result payload returned when verifying a RepeaterBook API token.
 */
export interface RepeaterBookKeyTestResult {
  ok: boolean;
  message: string;
  count?: number;
  httpStatus?: number;
  errorCode?: string;
  detail?: string;
  userAgent?: string;
  url?: string;
  method?: string;
  errorCause?: string;
  help?: string;
  diagnostic?: ServiceFailureDiagnostic;
}

export const DEFAULT_RB_REQUEST_DELAY_MS = 1200;
export const DEFAULT_RB_RETRY_BASE_MS = 2000;
export const DEFAULT_RB_MAX_RETRIES = 3;

/**
 * Parses an HTTP `Retry-After` header (delta seconds or HTTP date) into milliseconds,
 * bounded to `[250, maxMs]`. Returns `null` if absent or invalid.
 */
export function parseRetryAfterMs(headerVal: string | null | undefined, maxMs = 30_000): number | null {
  const raw = String(headerVal ?? "").trim();
  if (!raw) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.min(maxMs, Math.max(250, Math.round(secs * 1000)));
    }
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) {
      return Math.min(maxMs, Math.max(250, Math.round(delta)));
    }
  }
  return null;
}

/**
 * Encapsulates repeater book provider state, persistence, and domain operations.
 */
export class RepeaterBookProvider {
  private cacheDir: string;
  apiKey: string | null;
  userAgent: string | null;
  lastStatus: string;
  private maxAgeDays: number;
  private offlineOnly: boolean;
  private requestDelayMs: number;
  private retryBaseDelayMs: number;
  private maxRetries: number;
  private sleepFn: (ms: number) => Promise<void>;

  constructor(opts?: {
    cacheDir?: string;
    apiKey?: string | null;
    userAgent?: string | null;
    maxAgeDays?: number;
    offlineOnly?: boolean;
    requestDelayMs?: number;
    retryBaseDelayMs?: number;
    maxRetries?: number;
    sleep?: (ms: number) => Promise<void>;
  }) {
    this.cacheDir = opts?.cacheDir ?? getSourceCacheDir("repeaterbook", undefined, undefined, !opts?.offlineOnly);
    this.apiKey = opts?.apiKey ?? null;
    this.userAgent = opts?.userAgent ?? null;
    this.lastStatus = this.apiKey ? "CONFIGURED" : "NO_KEY";
    this.maxAgeDays = opts?.maxAgeDays ?? 1;
    this.offlineOnly = opts?.offlineOnly ?? false;
    this.requestDelayMs = Math.max(0, opts?.requestDelayMs ?? DEFAULT_RB_REQUEST_DELAY_MS);
    this.retryBaseDelayMs = Math.max(0, opts?.retryBaseDelayMs ?? DEFAULT_RB_RETRY_BASE_MS);
    this.maxRetries = Math.max(0, opts?.maxRetries ?? DEFAULT_RB_MAX_RETRIES);
    this.sleepFn = opts?.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /**
   * Updates the RepeaterBook per-source cache directory (`cache/repeaterbook/`).
   */
  setCacheDir(dir: string): void {
    this.cacheDir = dir;
  }

  /**
   * Returns the active RepeaterBook cache directory.
   */
  getCacheDir(): string {
    return this.cacheDir;
  }

  /**
   * Handles has API key.
   */
  hasApiKey(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  /**
   * Resolves the effective User-Agent string sent to RepeaterBook API endpoints.
   */
  effectiveUserAgent(candidateUserAgent?: string | null): string {
    const ua = (candidateUserAgent !== undefined ? candidateUserAgent : this.userAgent) || "";
    return ua.trim() || DEFAULT_REPEATERBOOK_USER_AGENT;
  }

  async testApiKey(
    candidateKey?: string | null,
    candidateUserAgent?: string | null,
  ): Promise<RepeaterBookKeyTestResult> {
    const keyToTest = (candidateKey !== undefined && candidateKey !== null ? candidateKey : this.apiKey || "").trim();
    if (!keyToTest) {
      const diagnostic = await diagnoseServiceFailure({ serviceId: "repeaterbook", errorCode: "missing_key" });
      return {
        ok: false,
        method: "GET",
        message: "Enter a RepeaterBook API Key first (or save one in Preferences).",
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      };
    }
    const ua = this.effectiveUserAgent(candidateUserAgent);
    if (this.offlineOnly) {
      return {
        ok: true,
        userAgent: ua,
        message: "Offline test mode — RepeaterBook API key format accepted (live network check skipped).",
      };
    }

    const headers: Record<string, string> = {
      "User-Agent": ua,
      Accept: "application/json",
      "X-RB-App-Token": keyToTest,
    };

    const url = "https://www.repeaterbook.com/api/export.php?state_id=10";
    try {
      // Delaware (FIPS 10) is a small, fast state export query for verifying token auth
      const res = await fetchWithTransientRetry(url, { headers, signal: AbortSignal.timeout(8000) });
      const text = await res.text().catch(() => "");

      if (res.status === 401 || res.status === 403) {
        const parsedErr = extractHttpErrorDetails(text);
        const wwwAuth = (res.headers.get("www-authenticate") || "").trim();
        const detailText = parsedErr.detail || (wwwAuth ? `WWW-Authenticate: ${wwwAuth}` : undefined);
        const serverReason =
          parsedErr.errorCode && detailText
            ? `[${parsedErr.errorCode}] ${detailText}`
            : parsedErr.errorCode
              ? `[${parsedErr.errorCode}]`
              : detailText || "no error details returned in response body";
        const statusLabel = res.statusText ? `HTTP ${res.status} ${res.statusText}` : `HTTP ${res.status}`;
        const hint =
          parsedErr.errorCode === "ua_mismatch"
            ? `Your User-Agent must exactly match the User-Agent registered for this token in RepeaterBook API Apps. Sent User-Agent: "${ua}".`
            : `Verify your RepeaterBook API token (sent via X-RB-App-Token) and ensure the User-Agent matches your registered RepeaterBook API application. Sent User-Agent: "${ua}".`;
        const cleanServerReason = serverReason.replace(/\.+$/, "");
        const diagnostic = await diagnoseServiceFailure({
          serviceId: "repeaterbook",
          url,
          httpStatus: res.status,
          errorCode: parsedErr.errorCode === "ua_mismatch" ? "ua_mismatch" : undefined,
          extra: { userAgent: ua },
        });
        return {
          ok: false,
          httpStatus: res.status,
          url,
          method: "GET",
          errorCode: parsedErr.errorCode,
          detail: detailText,
          userAgent: ua,
          help: hint,
          diagnostic,
          message: `RepeaterBook rejected this request (${statusLabel}): ${cleanServerReason}.\n${hint}`,
        };
      }
      if (!res.ok) {
        const parsedErr = extractHttpErrorDetails(text);
        const serverReason =
          parsedErr.errorCode && parsedErr.detail
            ? `[${parsedErr.errorCode}] ${parsedErr.detail}`
            : parsedErr.errorCode
              ? `[${parsedErr.errorCode}]`
              : parsedErr.detail;
        const statusLabel = res.statusText ? `HTTP ${res.status} ${res.statusText}` : `HTTP ${res.status}`;
        const diagnostic = await diagnoseServiceFailure({ serviceId: "repeaterbook", url, httpStatus: res.status });
        return {
          ok: false,
          httpStatus: res.status,
          url,
          method: "GET",
          errorCode: parsedErr.errorCode,
          detail: parsedErr.detail,
          userAgent: ua,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
          message: serverReason
            ? `RepeaterBook API returned ${statusLabel}: ${serverReason}.`
            : `RepeaterBook API returned ${statusLabel}.`,
        };
      }
      let body: { results?: unknown[]; count?: number; error?: string; error_code?: string; message?: string } | null = null;
      try {
        body = JSON.parse(text) as { results?: unknown[]; count?: number; error?: string; error_code?: string; message?: string };
      } catch {
        const diagnostic = await diagnoseServiceFailure({ serviceId: "repeaterbook", url, httpStatus: 503 });
        return {
          ok: false,
          httpStatus: res.status,
          url,
          method: "GET",
          userAgent: ua,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
          message: `RepeaterBook returned non-JSON response: ${text.slice(0, 120).trim()}`,
        };
      }
      if (body && (body.error || body.error_code || body.message) && !Array.isArray(body.results)) {
        const errCode = body.error_code ? `[${body.error_code}] ` : "";
        const diagnostic = await diagnoseServiceFailure({
          serviceId: "repeaterbook",
          url,
          httpStatus: 400,
          extra: { userAgent: ua },
        });
        return {
          ok: false,
          httpStatus: res.status,
          url,
          method: "GET",
          errorCode: body.error_code,
          detail: String(body.error || body.message || ""),
          userAgent: ua,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
          message: `RepeaterBook API error: ${errCode}${String(body.error || body.message || "Unknown error")}`,
        };
      }
      if (!body || !Array.isArray(body.results)) {
        return {
          ok: false,
          httpStatus: res.status,
          url,
          method: "GET",
          userAgent: ua,
          message: "RepeaterBook API response did not contain a valid repeater results array.",
        };
      }
      return {
        ok: true,
        httpStatus: res.status,
        url,
        method: "GET",
        count: body.results.length,
        userAgent: ua,
        message: `RepeaterBook API key verified (${body.results.length} repeaters returned in test query).`,
      };
    } catch (err) {
      const desc = describeFetchError(err, url);
      const diagnostic = await diagnoseServiceFailure({
        serviceId: "repeaterbook",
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
        userAgent: ua,
        message: `Could not reach RepeaterBook API: ${desc.summary}`,
      };
    }
  }

  /**
   * Lists cached state files.
   */
  listCachedStateFiles(): CachedStateFileInfo[] {
    if (!fs.existsSync(this.cacheDir)) return [];
    const results: CachedStateFileInfo[] = [];
    const files = fs
      .readdirSync(this.cacheDir)
      .filter((f) => /^rb_[A-Z]{2}_\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort()
      .reverse();
    const seen = new Set<string>();
    for (const f of files) {
      const m = f.match(/^rb_([A-Z]{2})_(\d{4}-\d{2}-\d{2})\.json$/);
      if (!m || seen.has(m[1])) continue;
      seen.add(m[1]);
      const fullPath = path.join(this.cacheDir, f);
      try {
        const stat = fs.statSync(fullPath);
        const ageDays = Math.max(0, Math.round((Date.now() - stat.mtimeMs) / (1000 * 60 * 60 * 24)));
        const parsed = JSON.parse(fs.readFileSync(fullPath, "utf-8"));
        const count = Array.isArray(parsed) ? parsed.length : 0;
        results.push({
          state: m[1],
          filename: f,
          date: m[2],
          age_days: ageDays,
          count,
        });
      } catch {
        // Ignore corrupt cache entry
      }
    }
    return results.sort((a, b) => a.state.localeCompare(b.state));
  }

  /**
   * Finds the most recent cached state file (fresh or stale fallback).
   * @param stateAbbr — state abbr input parameter.
   * @param allowStale — when true, returns the newest cache file even if older than maxAgeDays.
   */
  private findCacheFile(stateAbbr: string, allowStale = false): string | null {
    if (!fs.existsSync(this.cacheDir)) return null;
    const prefix = `rb_${stateAbbr.toUpperCase()}_`;
    const files = fs
      .readdirSync(this.cacheDir)
      .filter((f) => f.startsWith(prefix) && f.endsWith(".json"))
      .sort()
      .reverse();

    if (files.length === 0) return null;
    const latest = path.join(this.cacheDir, files[0]);
    if (allowStale) return latest;
    try {
      const stat = fs.statSync(latest);
      const ageDays = (Date.now() - stat.mtimeMs) / (1000 * 60 * 60 * 24);
      if (ageDays <= this.maxAgeDays) {
        return latest;
      }
    } catch {
      return null;
    }
    return null;
  }

  /**
   * Handles download state repeaters asynchronously.
   * @param stateAbbr — state abbr input parameter.
   */
  private async downloadStateRepeaters(
    stateAbbr: string,
  ): Promise<{ records: RawRepeaterRecord[] | null; error?: string; gotHttpResponse?: boolean }> {
    if (this.offlineOnly) return { records: null };
    const geo = loadStateGeo();
    const fips = geo.STATE_TO_FIPS[stateAbbr.toUpperCase()];
    if (!fips) return { records: null };

    const headers: Record<string, string> = {
      "User-Agent": this.effectiveUserAgent(),
      Accept: "application/json",
    };
    if (this.apiKey) {
      headers["X-RB-App-Token"] = this.apiKey;
    }

    const url = fips.startsWith("CA")
      ? `https://www.repeaterbook.com/api/export.php?state_id=${encodeURIComponent(fips)}&country=Canada`
      : `https://www.repeaterbook.com/api/export.php?state_id=${encodeURIComponent(fips)}`;

    let lastError = "request rejected";
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        const res = await fetchWithTransientRetry(url, { headers, signal: AbortSignal.timeout(20000) });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          const parsedErr = extractHttpErrorDetails(errText);
          const detail =
            parsedErr.errorCode && parsedErr.detail
              ? `[${parsedErr.errorCode}] ${parsedErr.detail}`
              : parsedErr.errorCode
                ? `[${parsedErr.errorCode}]`
                : parsedErr.detail || res.statusText || "request rejected";
          lastError = `HTTP ${res.status} (${detail})`;

          // Retry on HTTP 429 Too Many Requests / 503 Service Unavailable with Retry-After or exponential backoff
          if ((res.status === 429 || res.status === 503) && attempt < this.maxRetries) {
            const retryAfter = parseRetryAfterMs(res.headers?.get?.("retry-after"));
            const backoffMs = retryAfter ?? Math.min(30_000, this.retryBaseDelayMs * 2 ** attempt);
            if (backoffMs > 0) {
              await this.sleepFn(backoffMs);
            }
            continue;
          }
          return { records: null, error: lastError, gotHttpResponse: true };
        }
        const body = (await res.json()) as { results?: RawRepeaterRecord[] };
        if (!body || !Array.isArray(body.results)) {
          return { records: null, error: "unexpected response format", gotHttpResponse: true };
        }

        fs.mkdirSync(this.cacheDir, { recursive: true });
        const dateStr = new Date().toISOString().slice(0, 10);
        const outPath = path.join(this.cacheDir, `rb_${stateAbbr.toUpperCase()}_${dateStr}.json`);
        fs.writeFileSync(outPath, JSON.stringify(body.results), "utf-8");
        return { records: body.results, gotHttpResponse: true };
      } catch (err) {
        // Transient network/DNS errors are already retried by fetchWithTransientRetry;
        // return immediately so offline fallback stays responsive without extra backoff.
        return { records: null, error: err instanceof Error ? err.message : "network error", gotHttpResponse: false };
      }
    }
    return { records: null, error: lastError, gotHttpResponse: true };
  }

  async getRepeatersForStates(
    states: string[],
    opts?: { allowedUse?: string[]; includeGmrs?: boolean },
  ): Promise<{ channels: RadioChannel[]; sources: string[]; warnings: string[] }> {
    const allowedUse = new Set((opts?.allowedUse ?? ["OPEN"]).map((u) => u.trim().toUpperCase()));
    const includeGmrs = opts?.includeGmrs ?? true;

    const rawRecords: RawRepeaterRecord[] = [];
    const sources: string[] = [];
    const warnings: string[] = [];

    const normalizedStates = Array.from(
      new Set(states.map((s) => resolveStateCode(s)).filter((s): s is string => Boolean(s))),
    );

    let gotLiveOrCache = false;
    let prevLiveGotHttp = false;
    const failedStates: string[] = [];
    for (const st of normalizedStates) {
      const cacheFile = this.findCacheFile(st, false);
      if (cacheFile) {
        try {
          const parsed = JSON.parse(fs.readFileSync(cacheFile, "utf-8")) as RawRepeaterRecord[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            rawRecords.push(...parsed);
            sources.push(`cache:${st}`);
            gotLiveOrCache = true;
            continue;
          }
        } catch {
          // Fall through to live/offline
        }
      }

      if (!this.offlineOnly && prevLiveGotHttp && this.requestDelayMs > 0) {
        await this.sleepFn(this.requestDelayMs);
      }

      const live = await this.downloadStateRepeaters(st);
      prevLiveGotHttp = Boolean(live.gotHttpResponse);
      if (live.records && live.records.length > 0) {
        rawRecords.push(...live.records);
        sources.push(`live:${st}`);
        gotLiveOrCache = true;
        continue;
      }

      // Fall back to stale disk cache for this state if live download failed
      const staleFile = this.findCacheFile(st, true);
      if (staleFile) {
        try {
          const parsed = JSON.parse(fs.readFileSync(staleFile, "utf-8")) as RawRepeaterRecord[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            rawRecords.push(...parsed);
            sources.push(`stale_cache:${st}`);
            gotLiveOrCache = true;
            warnings.push(`Using older cached RepeaterBook dataset for ${st}${live.error ? ` (live refresh failed: ${live.error})` : ""}.`);
            continue;
          }
        } catch {
          // Ignore corrupt stale cache
        }
      }

      if (live.error) {
        failedStates.push(`${st}: ${live.error}`);
      }
    }

    if (failedStates.length > 0 && !this.offlineOnly) {
      warnings.push(`RepeaterBook live download failed for ${failedStates.join("; ")}.`);
    }

    // Always merge offline dataset when live/cache wasn't available for all requested states
    if (!gotLiveOrCache || normalizedStates.length === 0) {
      const offline = getOfflineRepeaters();
      rawRecords.push(...offline);
      sources.push("offline_fallback");
      if (normalizedStates.length > 0 && !this.offlineOnly) {
        warnings.push(
          `Using built-in offline repeater dataset (${offline.length} repeaters) for ${normalizedStates.join(", ")}.`,
        );
      }
    }

    if (includeGmrs) {
      rawRecords.push(...getGmrsRepeaters());
    }

    const channels: RadioChannel[] = [];
    rawRecords.forEach((rec, idx) => {
      const ch = normalizeRepeaterRecord(rec, idx, allowedUse);
      if (ch) channels.push(ch);
    });

    return { channels, sources, warnings };
  }
}
