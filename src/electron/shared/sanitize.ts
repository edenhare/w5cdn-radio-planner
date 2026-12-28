/**
 * @file src/electron/shared/sanitize.ts — String sanitization, UTC timestamp formatters, and CSV/HTML escaping helpers.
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
 * Sanitization, frequency-band classification, CSV safety, and path-safety helpers.
 */

import {
  csvSafeCell,
  safeChildPath,
  sanitizeFilename,
  sanitizeSlug,
  sanitizeText,
  utcNowIso,
} from "w5cdn-suite-core";
import { RadioChannel, TargetRadioSpec } from "./types";

const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

export {
  csvSafeCell,
  safeChildPath,
  sanitizeFilename,
  sanitizeSlug,
  sanitizeText,
  utcNowIso,
};

/**
 * Cleans single line.
 * @param value — value input parameter.
 * @param maxLen — max len input parameter.
 */
export function cleanSingleLine(value: unknown, maxLen = 256): string {
  if (value === null || value === undefined) return "";
  const cleaned = String(value).replace(CONTROL_CHARS_RE, "").replace(/[\r\n]+/g, " ").trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

/**
 * Sanitizes HTTP URL.
 * @param rawUrl — raw URL input parameter.
 */
export function sanitizeHttpUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Handles channel is simplex.
 * @param ch — ch input parameter.
 */
export function channelIsSimplex(ch: Pick<RadioChannel, "rxFreq" | "txFreq" | "offsetDir">): boolean {
  return Math.abs(ch.rxFreq - ch.txFreq) < 1e-5 || ch.offsetDir === "off";
}

/**
 * Handles channel band.
 * @param rxFreq — rx freq input parameter.
 */
export function channelBand(rxFreq: number): string {
  if (rxFreq >= 161.0 && rxFreq <= 163.0) return "WX";
  if (rxFreq >= 108.0 && rxFreq <= 137.0) return "Airband";
  if (rxFreq >= 28.0 && rxFreq <= 29.7) return "10m";
  if (rxFreq >= 50.0 && rxFreq <= 54.0) return "6m";
  if (rxFreq >= 144.0 && rxFreq <= 148.0) return "2m";
  if (rxFreq >= 222.0 && rxFreq <= 225.0) return "1.25m";
  if (rxFreq >= 420.0 && rxFreq <= 450.0) return "70cm";
  if (rxFreq >= 462.0 && rxFreq <= 468.0) return "GMRS";
  if (rxFreq >= 1240.0 && rxFreq <= 1300.0) return "23cm";
  return "Other";
}

/**
 * Returns the conventional D-STAR repeater module letter for an RF band:
 * A = 23cm (1.2 GHz), B = 70cm (440 MHz), C = 2m (144 MHz).
 */
export function dstarBandModule(rxFreq: number): "A" | "B" | "C" {
  if (rxFreq >= 1240.0 && rxFreq <= 1300.0) return "A";
  if (rxFreq >= 420.0 && rxFreq <= 450.0) return "B";
  return "C";
}

/**
 * Formats an 8-character fixed-width D-STAR callsign field (e.g. "W5ETX  B", "W5ETX  G").
 * When `moduleChar` is provided, right-pads the base callsign (up to 7 chars) with spaces
 * so the module letter sits in column 8.
 */
export function formatDstarCall8(callsign: string | null | undefined, moduleChar?: string | null): string | null {
  const raw = String(callsign ?? "")
    .replace(CONTROL_CHARS_RE, "")
    .toUpperCase();
  if (!raw.trim()) return null;

  const mod = String(moduleChar ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 1);

  if (mod) {
    // Strip any trailing module token or slash suffix to isolate the base repeater callsign
    const firstToken = raw.trim().split(/[\s/]+/)[0] || "";
    const base = firstToken.replace(/[^A-Z0-9-]/g, "").slice(0, 7);
    if (!base) return null;
    return `${base.padEnd(7, " ")}${mod}`;
  }

  // Preserve explicit 8-char D-STAR callsign spacing if already formatted (e.g. "W5ETX  B")
  if (raw.length === 8 && /^[A-Z0-9-]{3,7}\s*[A-Z0-9]$/.test(raw)) {
    return raw;
  }
  const tokens = raw.trim().split(/\s+/);
  if (tokens.length === 2 && tokens[1].length === 1 && /^[A-Z0-9]$/.test(tokens[1])) {
    const base = tokens[0].replace(/[^A-Z0-9-]/g, "").slice(0, 7);
    return base ? `${base.padEnd(7, " ")}${tokens[1]}` : null;
  }
  return raw.trim().slice(0, 8) || null;
}

export const DEFAULT_DSTAR_PRESETS =
  "Use Reflector=CQCQCQ,Info=       I,Echo=       E,Unlink=       U,REF030C=REF030CL,REF001C=REF001CL";

export interface DstarPresetItem {
  label: string;
  urcall: string;
}

export interface DstarDefaultsConfig {
  urcall?: string;
  rpt2Mode?: string;
  digitalSquelch?: string;
  dvCode?: number;
}

/**
 * Formats an 8-character D-STAR URCALL field while preserving leading spaces for
 * single-character reflector/gateway commands (e.g. "       I", "       E", "       U").
 */
export function formatDstarUrcall(raw: string | null | undefined): string {
  const cleaned = String(raw ?? "")
    .replace(CONTROL_CHARS_RE, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 /-]/g, "");
  const trimmed = cleaned.trim();
  if (!trimmed) return "";
  if (trimmed.length === 1 && /^[A-Z]$/.test(trimmed)) {
    return trimmed.padStart(8, " ");
  }
  if (cleaned.length === 8 && /^\s{7}[A-Z]$/.test(cleaned)) {
    return cleaned;
  }
  return trimmed.slice(0, 8);
}

/**
 * Parses a comma-separated list of D-STAR URCALL presets ("Label=URCALL,...")
 * while preserving 8-character D-STAR command alignment.
 */
export function parseDstarPresets(spec?: string | null): DstarPresetItem[] {
  const source = typeof spec === "string" && spec.trim() ? spec : DEFAULT_DSTAR_PRESETS;
  const out: DstarPresetItem[] = [];
  const seen = new Set<string>();
  for (const part of source.split(",")) {
    if (!part || !part.trim()) continue;
    const eqIdx = part.indexOf("=");
    let label = "";
    let rawUr = "";
    if (eqIdx >= 0) {
      label = part.slice(0, eqIdx).trim();
      rawUr = part.slice(eqIdx + 1);
    } else {
      rawUr = part;
      label = part.trim();
    }
    const urcall = formatDstarUrcall(rawUr);
    if (!urcall) continue;
    const finalLabel = (label || urcall.trim()).slice(0, 24);
    const key = `${finalLabel.toLowerCase()}|${urcall}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ label: finalLabel, urcall });
    }
  }
  return out.length > 0 ? out : parseDstarPresets(DEFAULT_DSTAR_PRESETS);
}

/**
 * Applies user D-STAR / DV defaults to a DV-mode RadioChannel during codeplug assembly.
 */
export function applyDstarDefaultsToChannel(ch: RadioChannel, defaults?: DstarDefaultsConfig | null): RadioChannel {
  if (!defaults || (ch.mode || "").toUpperCase() !== "DV") return ch;
  const prefUrcall = formatDstarUrcall(defaults.urcall || "CQCQCQ") || "CQCQCQ";
  const rpt2Mode = String(defaults.rpt2Mode || "GATEWAY").toUpperCase() === "LOCAL" ? "LOCAL" : "GATEWAY";
  const squelch = String(defaults.digitalSquelch || "Off").toLowerCase() === "code" ? "Code" : "Off";
  const dvCode =
    defaults.dvCode !== undefined && Number.isFinite(Number(defaults.dvCode))
      ? Math.max(0, Math.min(99, Math.round(Number(defaults.dvCode))))
      : 0;

  const nextUrcall = !ch.urcall || ch.urcall === "CQCQCQ" ? prefUrcall : ch.urcall;
  const nextRpt1 = ch.rpt1Call || (ch.callsign ? formatDstarCall8(ch.callsign, dstarBandModule(ch.rxFreq)) : null);
  const nextRpt2 =
    rpt2Mode === "LOCAL"
      ? null
      : ch.rpt2Call || (ch.callsign ? formatDstarCall8(ch.callsign, "G") : null);
  const nextDvSquelch = ch.dvSquelch || squelch;
  const nextDvCode = ch.dvCode === null || ch.dvCode === 0 ? dvCode : ch.dvCode;

  return {
    ...ch,
    urcall: nextUrcall,
    rpt1Call: nextRpt1,
    rpt2Call: nextRpt2,
    dvSquelch: nextDvSquelch,
    dvCode: nextDvCode,
  };
}

/**
 * Cleans freq display.
 * @param freq — freq input parameter.
 */
export function cleanFreqDisplay(freq: number): string {
  if (!Number.isFinite(freq)) return "0.00000";
  return freq.toFixed(5);
}

/**
 * Hardware data sanitizer: removes unsupported bands/modes and enforces channel capacity.
 */
export interface SanitizerResult {
  channels: RadioChannel[];
  droppedCount: number;
  droppedDetails: string[];
  truncatedCount: number;
}

export function sanitizeChannelsForRadio(
  channels: RadioChannel[],
  radioSpec: TargetRadioSpec | null,
): SanitizerResult {
  if (!radioSpec) {
    return {
      channels: channels.map((ch, idx) => ({ ...ch, number: idx + 1 })),
      droppedCount: 0,
      droppedDetails: [],
      truncatedCount: 0,
    };
  }

  const supportedBands = new Set((radioSpec.supportedBands || []).map((b) => b.toLowerCase()));
  const supportedModes = new Set((radioSpec.supportedModes || []).map((m) => m.toUpperCase()));

  const kept: RadioChannel[] = [];
  const droppedDetails: string[] = [];

  for (const ch of channels) {
    const band = channelBand(ch.rxFreq);
    const bandAllowed = supportedBands.size === 0 || supportedBands.has(band.toLowerCase());
    if (!bandAllowed) {
      droppedDetails.push(`Dropped '${ch.name}' (${ch.rxFreq.toFixed(4)} MHz): band ${band} not supported by ${radioSpec.brand} ${radioSpec.model}`);
      continue;
    }

    const modeUp = (ch.mode || "FM").toUpperCase();
    const isAnalog = modeUp === "FM" || modeUp === "NFM" || modeUp === "AM" || modeUp === "ANALOG";
    const isDigital = modeUp === "DMR" || modeUp === "DIGITAL";
    const isDstar = modeUp === "DV" || modeUp === "D-STAR" || modeUp === "DSTAR";
    let modeAllowed = supportedModes.size === 0 || supportedModes.has(modeUp);
    if (!modeAllowed && isAnalog && (supportedModes.has("ANALOG") || supportedModes.has("FM"))) {
      modeAllowed = modeUp !== "AM" || supportedModes.has("AM");
    }
    if (!modeAllowed && isDigital && (supportedModes.has("DMR") || supportedModes.has("DIGITAL"))) {
      modeAllowed = true;
    }
    if (!modeAllowed && isDstar && (supportedModes.has("DV") || supportedModes.has("D-STAR") || supportedModes.has("DSTAR"))) {
      modeAllowed = true;
    }
    if (!modeAllowed) {
      droppedDetails.push(`Dropped '${ch.name}': mode ${ch.mode} not supported by ${radioSpec.brand} ${radioSpec.model}`);
      continue;
    }

    kept.push(ch);
  }

  let truncatedCount = 0;
  const maxSlots = Math.max(1, radioSpec.maxChannels || 999);
  const startChannel = Math.max(0, radioSpec.startChannel ?? 1);
  let finalList = kept;
  if (kept.length > maxSlots) {
    truncatedCount = kept.length - maxSlots;
    finalList = kept.slice(0, maxSlots);
  }

  return {
    channels: finalList.map((ch, idx) => ({ ...ch, number: startChannel + idx })),
    droppedCount: droppedDetails.length,
    droppedDetails,
    truncatedCount,
  };
}

const AMATEUR_BANDS_LOWER = new Set(["10m", "6m", "2m", "1.25m", "70cm", "23cm"]);
const DSTAR_BANDS_LOWER = new Set(["2m", "70cm", "23cm"]);
const DMR_BANDS_LOWER = new Set(["2m", "1.25m", "70cm", "23cm"]);
const FM_BANDS_LOWER = new Set(["10m", "6m", "2m", "1.25m", "70cm", "23cm", "wx", "gmrs"]);
const MODE_DISPLAY_ORDER = ["FM", "DV", "DMR", "AM", "SSB", "CW"];

/**
 * Normalizes a radio's supportedModes into clean, deduplicated mode tokens for UI & filtering.
 * Collapses redundant "ANALOG" into "FM" when "FM" is present.
 */
export function normalizeSupportedModes(modes: string[] | undefined, isAviationMode = false): string[] {
  const raw = [...(modes || []), ...(isAviationMode ? ["AM"] : [])]
    .map((m) => String(m || "").trim().toUpperCase())
    .filter(Boolean);
  const mapped = new Set<string>();
  for (const m of raw) {
    if (m === "ANALOG") {
      mapped.add("FM");
    } else if (m === "DIGITAL") {
      mapped.add("DMR");
    } else if (m === "D-STAR" || m === "DSTAR") {
      mapped.add("DV");
    } else {
      mapped.add(m);
    }
  }
  if (mapped.size === 0) mapped.add("FM");

  const ordered: string[] = [];
  for (const canonical of MODE_DISPLAY_ORDER) {
    if (mapped.has(canonical)) {
      ordered.push(canonical);
      mapped.delete(canonical);
    }
  }
  for (const extra of mapped) ordered.push(extra);
  return ordered;
}

/**
 * Computes sensible default active modes for a radio given its active bands and planner mode.
 */
export function defaultModesForRadio(
  spec: TargetRadioSpec,
  activeBands: string[],
  planMode = "ROUTE_CORRIDOR",
): string[] {
  const isAviation = planMode.toUpperCase() === "AVIATION_PLANNER";
  const supported = normalizeSupportedModes(spec.supportedModes, isAviation);
  const activeBandsLow = new Set(activeBands.map((b) => b.toLowerCase()));
  const specHasAirband = (spec.supportedBands || []).some((b) => b.toLowerCase() === "airband");
  const isAllMode = supported.includes("SSB") || supported.includes("CW");

  if (isAviation) {
    const out = new Set<string>(["AM"]);
    const hasNonAirband = Array.from(activeBandsLow).some((b) => b !== "airband");
    if (hasNonAirband && supported.includes("FM")) out.add("FM");
    return supported.filter((m) => out.has(m));
  }

  let out = [...supported];
  // On FM/AM radios where Airband is the AM band, only enable AM when Airband is selected
  if (specHasAirband && !isAllMode && !activeBandsLow.has("airband")) {
    out = out.filter((m) => m !== "AM");
  }
  const hasAnyAmateur = Array.from(activeBandsLow).some((b) => AMATEUR_BANDS_LOWER.has(b));
  if (!hasAnyAmateur) {
    out = out.filter((m) => !["DMR", "DV", "SSB", "CW"].includes(m));
  }
  if (out.length === 0) {
    out = activeBandsLow.has("airband") && supported.includes("AM") ? ["AM"] : [supported[0]];
  }
  return out;
}

export interface BandModeChangeHint {
  kind: "band" | "mode";
  value: string;
  checked: boolean;
}

/**
 * Reconciles active bands and modes bidirectionally so incompatible combinations are avoided:
 * - Airband <-> AM (Airband requires AM; on FM+AM radios, Airband and AM toggle together)
 * - WX / GMRS <-> FM (both are FM-only)
 * - DMR / DV / SSB / CW <-> Amateur VHF/UHF/SHF bands
 */
export function reconcileBandsAndModes(opts: {
  spec: TargetRadioSpec;
  bands: string[];
  modes: string[];
  changed?: BandModeChangeHint | null;
  isAviationMode?: boolean;
}): { bands: string[]; modes: string[] } {
  const isAviation = Boolean(opts.isAviationMode);
  const supportedBands = Array.from(
    new Set([...(opts.spec.supportedBands || []), ...(isAviation ? ["Airband"] : [])]),
  );
  const bandByLow = new Map<string, string>();
  for (const b of supportedBands) {
    const low = b.trim().toLowerCase();
    if (low && !bandByLow.has(low)) bandByLow.set(low, b.trim());
  }

  const supportedModes = normalizeSupportedModes(opts.spec.supportedModes, isAviation);
  const supportedModeSet = new Set(supportedModes);
  const isAllMode = supportedModeSet.has("SSB") || supportedModeSet.has("CW");

  const bandSet = new Set<string>();
  for (const b of opts.bands || []) {
    const canonical = bandByLow.get(String(b || "").trim().toLowerCase());
    if (canonical) bandSet.add(canonical);
  }

  const modeSet = new Set<string>();
  for (const m of normalizeSupportedModes(opts.modes || [], false)) {
    if (supportedModeSet.has(m)) modeSet.add(m);
  }

  const addBand = (lowKey: string): void => {
    const c = bandByLow.get(lowKey);
    if (c) bandSet.add(c);
  };
  const removeBand = (lowKey: string): void => {
    const c = bandByLow.get(lowKey);
    if (c) bandSet.delete(c);
  };
  const hasBandLow = (lowKey: string): boolean => {
    const c = bandByLow.get(lowKey);
    return Boolean(c && bandSet.has(c));
  };
  const addMode = (m: string): void => {
    if (supportedModeSet.has(m)) modeSet.add(m);
  };
  const removeMode = (m: string): void => {
    modeSet.delete(m);
  };

  const hasAnyBandIn = (allowedLow: Set<string>): boolean =>
    Array.from(bandSet).some((b) => allowedLow.has(b.toLowerCase()));
  const addSupportedBandsIn = (allowedLow: Set<string>): void => {
    for (const [low, canonical] of bandByLow.entries()) {
      if (allowedLow.has(low)) bandSet.add(canonical);
    }
  };

  const ch = opts.changed;
  if (ch && ch.kind === "band") {
    const bLow = String(ch.value || "").trim().toLowerCase();
    if (ch.checked) {
      addBand(bLow);
      if (bLow === "airband") {
        addMode("AM");
      } else if (bLow === "wx" || bLow === "gmrs") {
        addMode("FM");
      } else if (AMATEUR_BANDS_LOWER.has(bLow)) {
        const hasAmateurMode = Array.from(modeSet).some((m) => m !== "AM" || isAllMode);
        if (!hasAmateurMode) {
          addMode("FM");
          if (modeSet.size === 0 && supportedModes.length > 0) addMode(supportedModes[0]);
        }
      }
    } else {
      removeBand(bLow);
      if (bLow === "airband" && !isAllMode) {
        removeMode("AM");
      }
      if (!hasAnyBandIn(AMATEUR_BANDS_LOWER)) {
        removeMode("DMR");
        removeMode("DV");
        removeMode("SSB");
        removeMode("CW");
      }
      if (!hasAnyBandIn(FM_BANDS_LOWER)) {
        removeMode("FM");
      }
    }
  } else if (ch && ch.kind === "mode") {
    const rawM = String(ch.value || "").trim().toUpperCase();
    const mUp =
      rawM === "ANALOG"
        ? "FM"
        : rawM === "DIGITAL"
          ? "DMR"
          : rawM === "D-STAR" || rawM === "DSTAR"
            ? "DV"
            : rawM;
    if (ch.checked) {
      addMode(mUp);
      if (mUp === "AM") {
        if (bandByLow.has("airband") && (!isAllMode || !hasAnyBandIn(AMATEUR_BANDS_LOWER))) {
          addBand("airband");
        } else if (!hasAnyBandIn(AMATEUR_BANDS_LOWER)) {
          addSupportedBandsIn(AMATEUR_BANDS_LOWER);
        }
      } else if (mUp === "FM") {
        if (!hasAnyBandIn(FM_BANDS_LOWER)) {
          addSupportedBandsIn(AMATEUR_BANDS_LOWER);
          if (!hasAnyBandIn(FM_BANDS_LOWER)) addSupportedBandsIn(FM_BANDS_LOWER);
        }
      } else if (mUp === "DMR") {
        if (!hasAnyBandIn(DMR_BANDS_LOWER)) addSupportedBandsIn(DMR_BANDS_LOWER);
      } else if (mUp === "DV") {
        if (!hasAnyBandIn(DSTAR_BANDS_LOWER)) addSupportedBandsIn(DSTAR_BANDS_LOWER);
      } else if (mUp === "SSB" || mUp === "CW") {
        if (!hasAnyBandIn(AMATEUR_BANDS_LOWER)) addSupportedBandsIn(AMATEUR_BANDS_LOWER);
      }
    } else {
      removeMode(mUp);
      if (mUp === "AM") {
        removeBand("airband");
      } else if (mUp === "FM") {
        removeBand("wx");
        removeBand("gmrs");
      }
      // Drop any remaining bands that have no compatible active mode
      if (!modeSet.has("FM") && !modeSet.has("DMR") && !modeSet.has("DV") && !modeSet.has("SSB") && !modeSet.has("CW") && !(modeSet.has("AM") && isAllMode)) {
        for (const low of AMATEUR_BANDS_LOWER) removeBand(low);
      }
    }
  } else {
    // Consistency pass without a specific click hint
    if (hasBandLow("airband")) addMode("AM");
    if (!modeSet.has("AM")) removeBand("airband");
    if (!modeSet.has("FM")) {
      removeBand("wx");
      removeBand("gmrs");
    }
    if (!hasAnyBandIn(AMATEUR_BANDS_LOWER)) {
      removeMode("DMR");
      removeMode("DV");
      removeMode("SSB");
      removeMode("CW");
    }
  }

  // Ensure neither bands nor modes end up empty
  if (bandSet.size === 0 && supportedBands.length > 0) {
    if (modeSet.has("AM") && bandByLow.has("airband")) {
      addBand("airband");
    } else {
      for (const b of supportedBands) {
        if (b.toLowerCase() !== "airband") bandSet.add(b);
      }
      if (bandSet.size === 0) bandSet.add(supportedBands[0]);
    }
  }
  if (modeSet.size === 0 && supportedModes.length > 0) {
    if (hasBandLow("airband") && bandSet.size === 1 && supportedModeSet.has("AM")) {
      addMode("AM");
    } else if (supportedModeSet.has("FM")) {
      addMode("FM");
    } else {
      addMode(supportedModes[0]);
    }
  }

  const orderedBands = supportedBands.filter((b) => bandSet.has(b));
  const orderedModes = supportedModes.filter((m) => modeSet.has(m));
  return { bands: orderedBands, modes: orderedModes };
}

/**
 * Standard 2-letter postal abbreviations for all 50 US states, District of Columbia,
 * US territories, and Canadian provinces/territories.
 */
export const STATE_NAME_TO_ABBR: Readonly<Record<string, string>> = {
  alabama: "AL",
  alaska: "AK",
  arizona: "AZ",
  arkansas: "AR",
  california: "CA",
  colorado: "CO",
  connecticut: "CT",
  delaware: "DE",
  florida: "FL",
  georgia: "GA",
  hawaii: "HI",
  idaho: "ID",
  illinois: "IL",
  indiana: "IN",
  iowa: "IA",
  kansas: "KS",
  kentucky: "KY",
  louisiana: "LA",
  maine: "ME",
  maryland: "MD",
  massachusetts: "MA",
  michigan: "MI",
  minnesota: "MN",
  mississippi: "MS",
  missouri: "MO",
  montana: "MT",
  nebraska: "NE",
  nevada: "NV",
  "new hampshire": "NH",
  "new jersey": "NJ",
  "new mexico": "NM",
  "new york": "NY",
  "north carolina": "NC",
  "north dakota": "ND",
  ohio: "OH",
  oklahoma: "OK",
  oregon: "OR",
  pennsylvania: "PA",
  "rhode island": "RI",
  "south carolina": "SC",
  "south dakota": "SD",
  tennessee: "TN",
  texas: "TX",
  utah: "UT",
  vermont: "VT",
  virginia: "VA",
  washington: "WA",
  "west virginia": "WV",
  wisconsin: "WI",
  wyoming: "WY",
  "district of columbia": "DC",
  "washington dc": "DC",
  "washington d c": "DC",
  "puerto rico": "PR",
  "u s virgin islands": "VI",
  "us virgin islands": "VI",
  "virgin islands": "VI",
  guam: "GU",
  "american samoa": "AS",
  "northern mariana islands": "MP",
  alberta: "AB",
  "british columbia": "BC",
  manitoba: "MB",
  "new brunswick": "NB",
  newfoundland: "NL",
  "newfoundland and labrador": "NL",
  "northwest territories": "NT",
  "nova scotia": "NS",
  nunavut: "NU",
  ontario: "ON",
  "prince edward island": "PE",
  quebec: "QC",
  saskatchewan: "SK",
  yukon: "YT",
  "yukon territory": "YT",
};

/**
 * Normalizes a US state, territory, or Canadian province name into its standard
 * 2-letter postal abbreviation (e.g. `"Texas"` / `"TEXAS"` -> `"TX"`, `"North Carolina"` -> `"NC"`).
 * Already-abbreviated 2-letter codes are uppercased; unknown non-US regions fall back cleanly.
 */
export function abbreviateStateName(raw: string | null | undefined): string {
  const cleaned = cleanSingleLine(raw ?? "", 40);
  if (!cleaned) return "";
  const alphaKey = cleaned
    .toLowerCase()
    .replace(/[.,-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (alphaKey in STATE_NAME_TO_ABBR) {
    return STATE_NAME_TO_ABBR[alphaKey];
  }
  const compactUpper = cleaned.replace(/\.+$/g, "").trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(compactUpper)) {
    return compactUpper;
  }
  return cleanSingleLine(cleaned, 8).toUpperCase();
}
