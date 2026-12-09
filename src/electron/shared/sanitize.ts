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
