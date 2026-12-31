/**
 * @file src/electron/main/exporters.ts — Module src/electron/main/exporters.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Codeplug CSV Exporters: CHIRP (21-column standard), RT Systems, and Generic CSV.
 */

import JSZip from "jszip";
import { channelBand, csvSafeCell, sanitizeFilename } from "../shared/sanitize";
import {
  ChirpExportMode,
  CsvLineEnding,
  CustomColumnMapping,
  DmrCodeplugArtifacts,
  DmrRepeaterResolutionSummary,
  RadioChannel,
  TargetRadioSpec,
} from "../shared/types";
import { NameCondenser } from "./condenser";
import {
  buildDmrArtifactsFromChannels,
  isSimplexHotspotChannel,
} from "./engines/dmrPlanner";
import { parseChannelZones } from "./engines/zonesBanks";

const BAND_EXPORT_LABELS: Record<string, { suffix: string; label: string }> = {
  "10m": { suffix: "10m_28MHz", label: "10m (28 MHz)" },
  "6m": { suffix: "6m_50MHz", label: "6m (50 MHz)" },
  "2m": { suffix: "2m_144MHz", label: "2m (144 MHz)" },
  "1.25m": { suffix: "1.25m_220MHz", label: "1.25m (220 MHz)" },
  "70cm": { suffix: "70cm_430MHz", label: "70cm (430 MHz)" },
  "23cm": { suffix: "23cm_1200MHz", label: "23cm (1200 MHz)" },
  GMRS: { suffix: "GMRS", label: "GMRS" },
  Airband: { suffix: "Airband", label: "Airband" },
  WX: { suffix: "WX", label: "WX" },
};

export interface BandExportFile {
  band: string;
  bankLabel: string;
  filename: string;
  channelCount: number;
  maxChannels: number;
  truncatedCount: number;
  csvContent: string;
}

/**
 * Sanitizes text for RT Systems CSV programmers (e.g. WCS-9700) that split
 * naively on commas and truncate quoted Comment cells at the first comma.
 */
function rtSystemsSafeText(val: string | null | undefined): string {
  const cleaned = (val || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s*,\s*/g, " ")
    .replace(/"/g, "'")
    .replace(/\s{2,}/g, " ")
    .trim();
  return csvSafeCell(cleaned);
}

export const CHIRP_ANALOG_COLUMNS = [
  "Location",
  "Name",
  "Frequency",
  "Duplex",
  "Offset",
  "Tone",
  "rToneFreq",
  "cToneFreq",
  "DtcsCode",
  "DtcsPolarity",
  "RxDtcsCode",
  "CrossMode",
  "Mode",
  "TStep",
  "Skip",
  "Power",
  "Comment",
] as const;

export const CHIRP_COLUMNS = [
  ...CHIRP_ANALOG_COLUMNS,
  "URCALL",
  "RPT1CALL",
  "RPT2CALL",
  "DVCODE",
] as const;

export const DEFAULT_RT_SYSTEMS_COLUMNS = [
  "Receive Frequency",
  "Transmit Frequency",
  "Offset Frequency",
  "Offset direction",
  "Operating Mode",
  "Name",
  "Tone Mode",
  "CTCSS",
  "Rx CTCSS",
  "DCS",
  "Rx DCS",
  "DCS Polarity",
  "Tx Power",
  "Comment",
] as const;

export const DEFAULT_GENERIC_COLUMNS = [
  "Channel Number",
  "Name",
  "Receive Frequency",
  "Transmit Frequency",
  "Offset",
  "Offset Direction",
  "Mode",
  "Power",
  "Tone Mode",
  "CTCSS",
  "Rx CTCSS",
  "DCS",
  "Rx DCS",
  "DCS Polarity",
  "Bandwidth",
  "City",
  "State",
  "Latitude",
  "Longitude",
  "Comment",
] as const;

/**
 * Handles CSV escape field.
 * @param val — val input parameter.
 */
function csvEscapeField(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Resolves the effective CSV line ending (`\r\n` or `\n`) using:
 * 1. Explicit global/request `lineEnding` override (`CRLF` / `LF`)
 * 2. Per-radio `spec.csvLineEnding` setting (`CRLF` / `LF`)
 * 3. Format/programmer default (`BTECH_CPS` / `VENDOR_CPS` -> `\r\n`, others -> `\n`)
 */
export function resolveCsvLineEnding(opts?: {
  lineEnding?: CsvLineEnding | string | null;
  spec?: TargetRadioSpec | null;
  formatType?: string | null;
}): "\r\n" | "\n" {
  const override = String(opts?.lineEnding || "").trim().toUpperCase();
  if (override === "CRLF") return "\r\n";
  if (override === "LF") return "\n";
  const radioPref = String(opts?.spec?.csvLineEnding || "").trim().toUpperCase();
  if (radioPref === "CRLF") return "\r\n";
  if (radioPref === "LF") return "\n";
  const fmt = String(opts?.formatType || opts?.spec?.programmerType || "").trim().toUpperCase();
  if (fmt === "BTECH_CPS" || fmt === "VENDOR_CPS" || (opts?.spec && isBtechAnytoneCpsSpec(opts.spec))) {
    return "\r\n";
  }
  return "\n";
}

/**
 * Joins CSV lines with the resolved line ending (`\r\n` or `\n`) and terminates the final row.
 */
function joinCsvLines(lines: string[], eol: "\r\n" | "\n"): string {
  return `${lines.join(eol)}${eol}`;
}

/**
 * Handles to CSV line.
 * @param fields — fields input parameter.
 */
function toCsvLine(fields: Array<string | number | null | undefined>): string {
  return fields.map(csvEscapeField).join(",");
}

/**
 * Handles prepare channels for export.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 */
export function prepareChannelsForExport(channels: RadioChannel[], spec: TargetRadioSpec): RadioChannel[] {
  const startChannel = Math.max(0, spec.startChannel ?? 1);
  const maxChannels = Math.max(1, spec.maxChannels || 999);
  const limited = channels.slice(0, maxChannels);
  return limited.map((ch, idx) => ({
    ...ch,
    number: startChannel + idx,
    name: NameCondenser.condense(ch.name, spec, false),
  }));
}

/**
 * Resolves a tuning step string (e.g. "5.00", "12.50") for a channel band
 * against a radio's CHIRP driver profile.
 */
function resolveChirpTuningStep(rxBand: string, spec: TargetRadioSpec): string {
  const chirp = spec.chirp;
  if (!chirp) return "5.00";
  const stepMap = chirp.defaultStepByBand || {};
  const bandKey = Object.keys(stepMap).find((k) => k.toLowerCase() === rxBand.toLowerCase());
  const rawStep = bandKey !== undefined ? stepMap[bandKey] : stepMap.default;
  const parsed = rawStep !== undefined ? Number(rawStep) : NaN;
  const validStepNums =
    Array.isArray(chirp.tuningSteps) && chirp.tuningSteps.length > 0
      ? chirp.tuningSteps.map((s) => Number(s)).filter((n) => Number.isFinite(n) && n > 0)
      : [];
  const validSteps = validStepNums.length > 0 ? validStepNums : null;

  if (Number.isFinite(parsed) && parsed > 0) {
    if (!validSteps || validSteps.some((s) => Math.abs(s - parsed) < 1e-4)) {
      return parsed.toFixed(2);
    }
    // Snap to closest supported tuning step if configured value isn't in validSteps
    let closest = validSteps[0];
    let bestDiff = Math.abs(closest - parsed);
    for (const step of validSteps) {
      const diff = Math.abs(step - parsed);
      if (diff < bestDiff) {
        closest = step;
        bestDiff = diff;
      }
    }
    return closest.toFixed(2);
  }

  if (validSteps && !validSteps.some((s) => Math.abs(s - 5.0) < 1e-4)) {
    return validSteps[0].toFixed(2);
  }
  return "5.00";
}

/**
 * Exports chirp CSV in either device-specific (tailored to TargetRadioSpec.chirp)
 * or generic (universal 21-column device-independent) mode.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 * @param opts — optional line ending and CHIRP export mode overrides.
 */
export function exportChirpCsv(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  opts?: { lineEnding?: CsvLineEnding | null; chirpMode?: ChirpExportMode | null },
): string {
  const prepared = prepareChannelsForExport(channels, spec);
  const requestedMode: ChirpExportMode = opts?.chirpMode === "GENERIC" ? "GENERIC" : "DEVICE_SPECIFIC";
  const chirpProfile = requestedMode === "DEVICE_SPECIFIC" ? spec.chirp : undefined;
  const useDeviceSpecific = Boolean(chirpProfile);
  const includeDstarCols = !useDeviceSpecific || chirpProfile!.includeDstarColumns !== false;
  const headerCols = includeDstarCols ? [...CHIRP_COLUMNS] : [...CHIRP_ANALOG_COLUMNS];
  const lines: string[] = [toCsvLine(headerCols)];

  for (const ch of prepared) {
    const rxBand = channelBand(ch.rxFreq);
    let duplex = ch.offsetDir === "+" || ch.offsetDir === "-" ? ch.offsetDir : "";
    let offsetVal = ch.offset;
    if (Math.abs(offsetVal) < 1e-5) {
      duplex = "";
      offsetVal = 0;
    }

    if (useDeviceSpecific && chirpProfile) {
      const isRxOnlyService =
        ch.specialType === "WX" ||
        rxBand === "WX" ||
        ch.specialType === "AVIATION" ||
        rxBand === "Airband";
      if (chirpProfile.rxOnlyDuplexOff && isRxOnlyService) {
        duplex = "off";
        offsetVal = 0;
      } else if (chirpProfile.supportsOddSplit && Math.abs(ch.txFreq - ch.rxFreq) > 1e-5) {
        const txBand = channelBand(ch.txFreq);
        const freqDelta = Math.abs(ch.txFreq - ch.rxFreq);
        if (rxBand !== txBand || freqDelta > 25) {
          duplex = "split";
          offsetVal = ch.txFreq;
        }
      }
    }

    let tone = "";
    let rTone = "88.5";
    let cTone = "88.5";
    let dtcsCode = "023";
    let rxDtcsCode = "023";
    let crossMode = "Tone->Tone";

    const rawCtcss = (ch.ctcss || "").trim();
    let validCtcss: string | null = null;
    if (rawCtcss && rawCtcss !== "None") {
      const fVal = Number(rawCtcss);
      if (Number.isFinite(fVal) && fVal > 50.0 && fVal < 300.0) {
        validCtcss = fVal.toFixed(1);
      }
    }
    const rawRxCtcss = (ch.rxCtcss || "").trim();
    let validRxCtcss: string | null = null;
    if (rawRxCtcss && rawRxCtcss !== "None") {
      const fVal = Number(rawRxCtcss);
      if (Number.isFinite(fVal) && fVal > 50.0 && fVal < 300.0) {
        validRxCtcss = fVal.toFixed(1);
      }
    }
    const parsedTxDcs =
      rawCtcss.toUpperCase().startsWith("D") && /^\d{3}/.test(rawCtcss.slice(1, 4))
        ? String(parseInt(rawCtcss.slice(1, 4), 10)).padStart(3, "0")
        : ch.dcs && ch.dcs !== "None" && /^\d+$/.test(ch.dcs)
          ? String(parseInt(ch.dcs, 10)).padStart(3, "0")
          : null;
    const parsedRxDcs =
      ch.rxDcs && ch.rxDcs !== "None" && /^\d+$/.test(ch.rxDcs)
        ? String(parseInt(ch.rxDcs, 10)).padStart(3, "0")
        : null;

    const toneModeUpper = (ch.toneMode || "None").toUpperCase();
    if (rawCtcss.toUpperCase().startsWith("D") && /^\d{3}/.test(rawCtcss.slice(1, 4))) {
      dtcsCode = parsedTxDcs || "023";
      rxDtcsCode = parsedRxDcs || dtcsCode;
      if (useDeviceSpecific && parsedRxDcs && parsedRxDcs !== dtcsCode) {
        tone = "Cross";
        crossMode = "DTCS->DTCS";
      } else {
        tone = "DTCS";
      }
    } else if (toneModeUpper === "TONE") {
      if (validCtcss) {
        tone = "Tone";
        rTone = validCtcss;
      }
    } else if (toneModeUpper === "TSQL" || toneModeUpper === "CTCSS") {
      if (useDeviceSpecific && validCtcss && validRxCtcss && validCtcss !== validRxCtcss) {
        tone = "Cross";
        rTone = validCtcss;
        cTone = validRxCtcss;
        crossMode = "Tone->Tone";
      } else if (useDeviceSpecific && validCtcss && parsedRxDcs) {
        tone = "Cross";
        rTone = validCtcss;
        rxDtcsCode = parsedRxDcs;
        crossMode = "Tone->DTCS";
      } else if (useDeviceSpecific && parsedTxDcs && validRxCtcss) {
        tone = "Cross";
        dtcsCode = parsedTxDcs;
        cTone = validRxCtcss;
        crossMode = "DTCS->Tone";
      } else if (validCtcss) {
        tone = "TSQL";
        cTone = validCtcss;
        rTone = validCtcss;
      }
    } else if (toneModeUpper === "DCS" || toneModeUpper === "DTCS") {
      dtcsCode = parsedTxDcs || "023";
      rxDtcsCode = parsedRxDcs || dtcsCode;
      if (useDeviceSpecific && parsedRxDcs && parsedRxDcs !== dtcsCode) {
        tone = "Cross";
        crossMode = "DTCS->DTCS";
      } else {
        tone = "DTCS";
      }
    }

    const pwrRaw = (ch.power || "High").trim().toLowerCase();
    let power = useDeviceSpecific ? chirpProfile?.powerLevels?.High || "50W" : "50W";
    if (useDeviceSpecific && chirpProfile?.powerLevels) {
      if (pwrRaw === "low") power = chirpProfile.powerLevels.Low || "5.0W";
      else if (pwrRaw === "mid" || pwrRaw === "medium" || pwrRaw === "med") {
        power = chirpProfile.powerLevels.Mid || chirpProfile.powerLevels.Low || "25W";
      } else if (pwrRaw === "high") power = chirpProfile.powerLevels.High || "50W";
      else if (pwrRaw.endsWith("w") || /^\d+(\.\d+)?$/.test(pwrRaw)) power = ch.power.trim();
    } else {
      if (pwrRaw === "low") power = "5.0W";
      else if (pwrRaw === "mid" || pwrRaw === "medium" || pwrRaw === "med") power = "25W";
      else if (pwrRaw === "high") power = "50W";
      else if (pwrRaw.endsWith("w") || /^\d+(\.\d+)?$/.test(pwrRaw)) power = ch.power.trim();
    }

    const modeUpper = (ch.mode || "FM").trim().toUpperCase();
    let mode = ["AM", "FM", "NFM", "DV", "USB", "LSB", "CW"].includes(modeUpper) ? modeUpper : "FM";
    if (useDeviceSpecific && chirpProfile) {
      const validModes =
        Array.isArray(chirpProfile.validModes) && chirpProfile.validModes.length > 0
          ? chirpProfile.validModes.map((m) => m.toUpperCase())
          : ["FM", "NFM", "AM"];
      const isNarrowband =
        (ch.bandwidth || "").trim().toUpperCase() === "12.5KHZ" ||
        (ch.rxFreq >= 467.56 && ch.rxFreq <= 467.72);
      if (mode === "FM" && isNarrowband && validModes.includes("NFM")) {
        mode = "NFM";
      }
      if (!validModes.includes(mode)) {
        mode = validModes.includes("FM") ? "FM" : validModes[0];
      }
    }

    const tStep = useDeviceSpecific ? resolveChirpTuningStep(rxBand, spec) : "5.00";

    let commentText = ch.comment || "";
    if (useDeviceSpecific && chirpProfile?.maxCommentLength && chirpProfile.maxCommentLength > 0) {
      commentText = commentText.slice(0, chirpProfile.maxCommentLength).trim();
    }

    const row: Array<string | number> = [
      ch.number,
      ch.name,
      ch.rxFreq.toFixed(6),
      duplex,
      offsetVal.toFixed(6),
      tone,
      rTone,
      cTone,
      dtcsCode,
      ch.dcsPolarity || "NN",
      rxDtcsCode,
      crossMode,
      mode,
      tStep,
      "",
      power,
      csvSafeCell(commentText),
    ];

    if (includeDstarCols) {
      const isDv = mode === "DV";
      const urcall = isDv ? ch.urcall || "CQCQCQ" : ch.urcall || "";
      const rpt1Call = isDv || ch.rpt1Call ? ch.rpt1Call || "" : "";
      const rpt2Call = isDv || ch.rpt2Call ? ch.rpt2Call || "" : "";
      const dvCode = isDv ? String(ch.dvCode ?? 0) : "";
      row.push(urcall, rpt1Call, rpt2Call, dvCode);
    }

    lines.push(toCsvLine(row));
  }

  return joinCsvLines(lines, resolveCsvLineEnding({ lineEnding: opts?.lineEnding, spec, formatType: "CHIRP" }));
}

/**
 * Exports rt systems CSV.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 */
export function exportRtSystemsCsv(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  opts?: { radioIdName?: string; lineEnding?: CsvLineEnding | null },
): string {
  if (
    isRtSystemsDmr6x2Spec(spec) ||
    (isBtechAnytoneCpsSpec(spec) && (spec.id === "btech_dmr6x2" || spec.id === "anytone_atd890uv"))
  ) {
    return exportRtSystemsDmrMemoriesCsv(channels, spec, opts);
  }
  const prepared = prepareChannelsForExport(channels, spec);
  const baseColumns = spec.columns && spec.columns.length > 0 ? [...spec.columns] : [...DEFAULT_RT_SYSTEMS_COLUMNS];
  const hasAssignedZones = prepared.some((c) => Boolean((c.zoneName || "").trim()));
  const hasZoneBankCol = baseColumns.some((col) => /^(bank|bank name|zone|zone name)$/i.test(col.trim()));
  const isDmrRadio = Boolean(spec.dmr?.limits) || (spec.supportedModes || []).some((m) => ["DMR", "DIGITAL"].includes(m.toUpperCase()));
  const columns =
    hasAssignedZones && !hasZoneBankCol
      ? [...baseColumns, isDmrRadio ? "Zone" : "Bank"]
      : baseColumns;
  const lines: string[] = [toCsvLine(columns)];

  for (const ch of prepared) {
    let offsetDir = ch.offsetDir === "+" || ch.offsetDir === "-" || ch.offsetDir === "off" ? ch.offsetDir : "off";
    if (Math.abs(ch.offset) < 1e-5) offsetDir = "off";

    let toneMode = ch.toneMode || "None";
    if (toneMode.toUpperCase() === "NONE" || toneMode.toUpperCase() === "OFF") {
      toneMode = "None";
    }

    const txPower = ch.power ? ch.power[0].toUpperCase() + ch.power.slice(1).toLowerCase() : "High";
    const modeUp = (ch.mode || "FM").toUpperCase();
    const isDv = modeUp === "DV" || modeUp === "D-STAR" || modeUp === "DSTAR";
    const chType = modeUp === "DMR" || isDv || ch.colorCode !== null ? "Digital" : "Analog";

    const urcall = isDv ? ch.urcall || "CQCQCQ" : "";
    const rpt1 = isDv ? ch.rpt1Call || "" : "";
    const rpt2 = isDv ? ch.rpt2Call || "" : "";
    const safeName = rtSystemsSafeText(ch.name);

    const rowMap: Record<string, string | number> = {
      "Channel Number": ch.number,
      "Receive Frequency": ch.rxFreq.toFixed(5),
      "Transmit Frequency": ch.txFreq.toFixed(5),
      "Offset Frequency": ch.offset.toFixed(5),
      "Offset direction": offsetDir,
      "Offset Direction": offsetDir,
      "Operating Mode": isDv ? "DV" : ch.mode,
      "Data Mode": "",
      Filter: "1",
      "Show Name": "Yes",
      Name: safeName,
      "Channel Name": safeName,
      "Channel Type": chType,
      "Tone Mode": toneMode,
      CTCSS: ch.ctcss && ch.ctcss !== "None" ? ch.ctcss : "88.5",
      "Rx CTCSS": ch.rxCtcss && ch.rxCtcss !== "None" ? ch.rxCtcss : "88.5",
      "CTCSS / DCS Decode": ch.rxCtcss && ch.rxCtcss !== "None" ? ch.rxCtcss : "None",
      "CTCSS / DCS Encode": ch.ctcss && ch.ctcss !== "None" ? ch.ctcss : "None",
      DCS: ch.dcs && ch.dcs !== "None" ? ch.dcs : "023",
      "Rx DCS": ch.rxDcs && ch.rxDcs !== "None" ? ch.rxDcs : "023",
      "DCS Polarity": ch.dcsPolarity || "NN",
      "Scan Select": "",
      "Tx Power": txPower,
      "Transmit Power": txPower,
      Bandwidth: ch.bandwidth || "25KHz",
      "Scan Add": "On",
      Compander: "Off",
      Scrambler: "Off",
      "Busy Lock": "Off",
      FHSS: "Off",
      "Signal Code": "1",
      PTTID: "Off",
      Contact: ch.contact || "Local 9",
      "Contact Call Type": ch.dmrCallType === "Private" ? "Private Call" : "Group Call",
      "Contact TG/DMR ID": ch.dmrId || "3100",
      "Radio ID": ch.radioId || "1",
      "Color Code": ch.colorCode !== null ? ch.colorCode : 1,
      Slot: ch.timeSlot ? `Slot ${ch.timeSlot}` : "Slot 1",
      "Rx Group List": resolveDmrRxGroupForChannel(ch, "Local 9"),
      "Tx Permit": "Always",
      "Scan List": "None",
      Squelch: "Normal",
      TOT: "180",
      "Standby Color": "Blue",
      "Rx Color": "Orange",
      "Tx Color": "Red",
      "Your Call Sign": urcall,
      "Your Callsign": urcall,
      "RPT1 Call Sign": rpt1,
      "Rpt-1 CallSign": rpt1,
      "RPT2 Call Sign": rpt2,
      "Rpt-2 CallSign": rpt2,
      "Digital Squelch": isDv
        ? ch.dvSquelch === "Code"
          ? "Code"
          : ch.dvSquelch === "Off"
            ? "Off"
            : ch.dvCode && ch.dvCode > 0
              ? "Code"
              : "Off"
        : "Off",
      "Digital Code": isDv ? String(ch.dvCode ?? 0) : "0",
      Bank: rtSystemsSafeText(parseChannelZones(ch.zoneName).join("; ")),
      "Bank Name": rtSystemsSafeText(parseChannelZones(ch.zoneName).join("; ")),
      Zone: rtSystemsSafeText(parseChannelZones(ch.zoneName)[0] || ""),
      "Zone Name": rtSystemsSafeText(parseChannelZones(ch.zoneName)[0] || ""),
      Comment: rtSystemsSafeText(ch.comment),
    };

    lines.push(toCsvLine(columns.map((col) => rowMap[col] ?? "")));
  }

  return joinCsvLines(lines, resolveCsvLineEnding({ lineEnding: opts?.lineEnding, spec, formatType: "RT_SYSTEMS" }));
}

/**
 * Exports generic CSV.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 */
export function exportGenericCsv(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  opts?: { lineEnding?: CsvLineEnding | null },
): string {
  const prepared = prepareChannelsForExport(channels, spec);
  const baseColumns = spec.columns && spec.columns.length > 0 ? [...spec.columns] : [...DEFAULT_GENERIC_COLUMNS];
  const hasAssignedZones = prepared.some((c) => Boolean((c.zoneName || "").trim()));
  const hasZoneBankCol = baseColumns.some((col) => /^(zone|bank|zone\s*\/\s*bank)$/i.test(col.trim()));
  const columns = hasAssignedZones && !hasZoneBankCol ? [...baseColumns, "Zone / Bank"] : baseColumns;
  const lines: string[] = [toCsvLine(columns)];

  for (const ch of prepared) {
    const rowMap: Record<string, string | number> = {
      "Channel Number": ch.number,
      Name: csvSafeCell(ch.name),
      "Receive Frequency": ch.rxFreq.toFixed(5),
      "Transmit Frequency": ch.txFreq.toFixed(5),
      Offset: ch.offset.toFixed(5),
      "Offset Direction": ch.offsetDir,
      Mode: ch.mode,
      Power: ch.power,
      "Tone Mode": ch.toneMode,
      CTCSS: ch.ctcss,
      "Rx CTCSS": ch.rxCtcss,
      DCS: ch.dcs,
      "Rx DCS": ch.rxDcs,
      "DCS Polarity": ch.dcsPolarity,
      Bandwidth: ch.bandwidth,
      City: csvSafeCell(ch.city || ""),
      State: csvSafeCell(ch.state || ""),
      Latitude: ch.lat !== null ? ch.lat.toFixed(5) : "",
      Longitude: ch.lon !== null ? ch.lon.toFixed(5) : "",
      Zone: csvSafeCell(ch.zoneName || ""),
      Bank: csvSafeCell(ch.zoneName || ""),
      "Zone / Bank": csvSafeCell(ch.zoneName || ""),
      Comment: csvSafeCell(ch.comment || ""),
    };
    lines.push(toCsvLine(columns.map((col) => rowMap[col] ?? "")));
  }

  return joinCsvLines(lines, resolveCsvLineEnding({ lineEnding: opts?.lineEnding, spec, formatType: "GENERIC_CSV" }));
}

/**
 * Resolves the 1-to-1 RX Group List / Group List name for a DMR channel.
 * Every Group Call talkgroup has a matching single-contact RX Group List with
 * the exact same name as the talkgroup contact; Private Call channels (e.g.
 * 9990 Parrot, 4000 Disconnect) and analog channels receive "None".
 */
function resolveDmrRxGroupForChannel(ch: RadioChannel, fallbackContact = "Local 9"): string {
  const modeUp = (ch.mode || "").toUpperCase();
  if (modeUp !== "DMR" && modeUp !== "DIGITAL" && ch.colorCode === null) return "None";
  const rawTg = Number(ch.dmrId);
  const isPrivate =
    ch.dmrCallType === "Private" ||
    (Number.isFinite(rawTg) && (Math.round(rawTg) === 9990 || Math.round(rawTg) === 4000));
  if (isPrivate) return "None";
  const contactName =
    (ch.contact || "").trim() ||
    (Number.isFinite(rawTg) && rawTg > 0 ? `TG ${Math.round(rawTg)}` : fallbackContact);
  return contactName || "None";
}

/**
 * Resolves CIR field value.
 * @param ch — ch input parameter.
 * @param mapping — mapping input parameter.
 */
function resolveCirFieldValue(
  ch: RadioChannel,
  mapping: CustomColumnMapping,
  opts?: { radioIdName?: string; radioIdNameByNumericId?: Map<string, string> },
): string {
  const dec =
    typeof mapping.decimals === "number" && Number.isInteger(mapping.decimals) && mapping.decimals >= 0 && mapping.decimals <= 8
      ? mapping.decimals
      : null;

  let raw = "";
  switch (mapping.source) {
    case "number":
      raw = String(ch.number);
      break;
    case "name":
      raw = ch.name || "";
      break;
    case "rxFreq":
      raw = ch.rxFreq.toFixed(dec ?? 5);
      break;
    case "txFreq":
      raw = ch.txFreq.toFixed(dec ?? 5);
      break;
    case "offset":
      raw = ch.offset.toFixed(dec ?? 5);
      break;
    case "offsetDir":
      raw = Math.abs(ch.offset) < 1e-5 ? "off" : ch.offsetDir === "+" || ch.offsetDir === "-" ? ch.offsetDir : "off";
      break;
    case "mode":
      raw = ch.mode || "FM";
      break;
    case "channelType": {
      const m = (ch.mode || "").toUpperCase();
      raw = m === "DMR" || m === "DV" || m === "D-STAR" || ch.colorCode !== null ? "Digital" : "Analog";
      break;
    }
    case "power":
      raw = ch.power ? ch.power[0].toUpperCase() + ch.power.slice(1).toLowerCase() : "High";
      break;
    case "toneMode": {
      const tm = (ch.toneMode || "None").trim();
      raw = !tm || tm.toUpperCase() === "OFF" ? "None" : tm;
      break;
    }
    case "ctcss":
      raw = ch.ctcss && ch.ctcss !== "None" ? ch.ctcss : "";
      break;
    case "rxCtcss":
      raw = ch.rxCtcss && ch.rxCtcss !== "None" ? ch.rxCtcss : "";
      break;
    case "dcs":
      raw = ch.dcs && ch.dcs !== "None" ? ch.dcs : "";
      break;
    case "rxDcs":
      raw = ch.rxDcs && ch.rxDcs !== "None" ? ch.rxDcs : "";
      break;
    case "dcsPolarity":
      raw = ch.dcsPolarity || "NN";
      break;
    case "txTone": {
      const tm = (ch.toneMode || "None").toUpperCase();
      if ((tm === "DCS" || tm === "DTCS") && ch.dcs && ch.dcs !== "None") {
        raw = `D${ch.dcs}${(ch.dcsPolarity || "NN")[0] || "N"}`;
      } else if ((tm === "TONE" || tm === "TSQL" || tm === "CTCSS") && ch.ctcss && ch.ctcss !== "None") {
        raw = ch.ctcss;
      } else {
        raw = "";
      }
      break;
    }
    case "rxTone": {
      const tm = (ch.toneMode || "None").toUpperCase();
      if ((tm === "DCS" || tm === "DTCS") && ch.rxDcs && ch.rxDcs !== "None") {
        raw = `D${ch.rxDcs}${(ch.dcsPolarity || "NN")[1] || "N"}`;
      } else if ((tm === "TSQL" || tm === "CTCSS") && ch.rxCtcss && ch.rxCtcss !== "None") {
        raw = ch.rxCtcss;
      } else {
        raw = "";
      }
      break;
    }
    case "bandwidth":
      raw = ch.bandwidth || "25KHz";
      break;
    case "callsign":
      raw = ch.callsign || "";
      break;
    case "city":
      raw = ch.city || "";
      break;
    case "state":
      raw = ch.state || "";
      break;
    case "lat":
      raw = ch.lat !== null ? ch.lat.toFixed(dec ?? 5) : "";
      break;
    case "lon":
      raw = ch.lon !== null ? ch.lon.toFixed(dec ?? 5) : "";
      break;
    case "colorCode":
      raw = ch.colorCode !== null ? String(ch.colorCode) : "";
      break;
    case "timeSlot":
      raw = ch.timeSlot !== null ? String(ch.timeSlot) : "";
      break;
    case "dmrId":
      raw = ch.dmrId || "";
      break;
    case "contact":
      raw = ch.contact || "";
      break;
    case "dmrCallType":
      raw = ch.dmrCallType === "Private" ? "Private Call" : ch.mode.toUpperCase() === "DMR" ? "Group Call" : "";
      break;
    case "rxGroupList": {
      const resolved = resolveDmrRxGroupForChannel(ch, "");
      raw = resolved === "None" ? "" : resolved;
      break;
    }
    case "zoneName":
      raw = parseChannelZones(ch.zoneName)[0] || "";
      break;
    case "radioId": {
      const rawDigits = String(ch.radioId || "").replace(/\D+/g, "");
      raw =
        (rawDigits && opts?.radioIdNameByNumericId?.get(rawDigits)) ||
        opts?.radioIdName ||
        ch.radioId ||
        "";
      break;
    }
    case "dmrRepeaterId":
      raw = ch.dmrRepeaterId || "";
      break;
    case "urcall":
      raw = ch.urcall || "";
      break;
    case "rpt1Call":
      raw = ch.rpt1Call || "";
      break;
    case "rpt2Call":
      raw = ch.rpt2Call || "";
      break;
    case "dvCode":
      raw = ch.dvCode !== null ? String(ch.dvCode) : "";
      break;
    case "comment":
      raw = ch.comment || "";
      break;
    case "static":
      raw = mapping.defaultValue ?? "";
      break;
    default:
      raw = "";
  }

  if (raw === "" && mapping.defaultValue !== undefined && mapping.defaultValue !== "") {
    raw = mapping.defaultValue;
  }

  if (mapping.valueMap && Object.keys(mapping.valueMap).length > 0) {
    if (Object.prototype.hasOwnProperty.call(mapping.valueMap, raw)) {
      raw = mapping.valueMap[raw];
    } else {
      const rawLow = raw.toLowerCase();
      for (const [k, v] of Object.entries(mapping.valueMap)) {
        if (k.toLowerCase() === rawLow) {
          raw = v;
          break;
        }
      }
    }
  }

  if (raw === "" && mapping.defaultValue !== undefined && mapping.defaultValue !== "") {
    raw = mapping.defaultValue;
  }

  return csvSafeCell(raw);
}

/**
 * Official 53-column BTECH DMR-6X2 Factory CPS `channel.CSV` header list.
 */
export const BTECH_DMR6X2_CHANNEL_COLUMNS = [
  "No.",
  "Channel Name",
  "Receive Frequency",
  "Transmit Frequency",
  "Channel Type",
  "Transmit Power",
  "Band Width",
  "CTCSS/DCS Decode",
  "CTCSS/DCS Encode",
  "Contact",
  "Contact Call Type",
  "Radio ID",
  "Busy channel Lock-Out/TX Permit",
  "Squelch Mode",
  "Optional Signal",
  "DTMF ID",
  "2Tone ID",
  "5Tone ID",
  "PTT ID",
  "Color Code",
  "Slot",
  "Receive Group List",
  "TX Prohibit",
  "Reverse",
  "Simplex TDMA",
  "TDMA Adaptive",
  "Extend Encryption Type",
  "Digital Encryption",
  "Call Confirmation",
  "Talk Around",
  "Work Alone",
  "Custom CTCSS",
  "2TONE Decode",
  "DTMF Own ID",
  "5TONE Own ID",
  "Scan List 1",
  "Scan List 2",
  "Scan List 3",
  "Scan List 4",
  "Scan List 5",
  "Scan List 6",
  "Scan List 7",
  "Scan List 8",
  "Ranging",
  "Through Mode",
  "Exclude Channel From Roaming",
  "APRS Report Channel",
  "AES Digital Encryption",
  "Multiple Key",
  "Random Key",
  "AprsUpDateKind",
  "AnaAprsUpDate",
  "DigiAprsUpDate1",
] as const;

export const BTECH_TALKGROUP_COLUMNS = ["No.", "Radio ID", "Name", "Call Type", "Call Alert"] as const;

export const BTECH_RX_GROUP_COLUMNS = ["No.", "Group Name", "Contact"] as const;

export const BTECH_ZONE_COLUMNS = ["No.", "Zone Name", "Zone Channel Member", "A Channel", "B Channel"] as const;

export const BTECH_SCAN_LIST_COLUMNS = [
  "No.",
  "Scan List Name",
  "Scan Channel Member",
  "Scan Mode",
  "Priority Channel Select",
  "Priority Channel 1",
  "Priority Channel 2",
  "Revert Channel",
  "Look Back Time A[s]",
  "Look Back Time B[s]",
  "Dropout Delay Time[s]",
  "Dwell Time[s]",
] as const;

export const BTECH_ANALOG_ADDRESS_COLUMNS = ["No.", "Number", "Name"] as const;

export const BTECH_DIGITAL_ADDRESS_COLUMNS = [
  "No.",
  "Radio ID",
  "Callsign",
  "Name",
  "City",
  "State",
  "Country",
  "Remarks",
  "Call Type",
  "Call Alert",
] as const;

/**
 * Formats a CSV row with every cell double-quoted (matching BTECH DMR-6X2 / AnyTone CPS native CSV format).
 */
function toQuotedCsvLine(values: Array<string | number>): string {
  return values.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",");
}

/**
 * Formats CTCSS / DCS tone values in BTECH DMR-6X2 / AnyTone CPS format (`Off`, `100.0`, `D023N`).
 */
function formatBtechTone(toneMode: string, ctcss: string, dcs: string, dcsPolChar: string, isRx: boolean): string {
  const tm = (toneMode || "None").toUpperCase();
  if (tm === "DCS" || tm === "DTCS") {
    if (dcs && dcs !== "None") {
      return `D${dcs.replace(/^[Dd]+/, "").padStart(3, "0")}${dcsPolChar || "N"}`;
    }
    return "Off";
  }
  if (tm === "TSQL" || tm === "CTCSS" || (!isRx && tm === "TONE")) {
    if (ctcss && ctcss !== "None") return ctcss;
  }
  return "Off";
}

/**
 * Official 53-column RT Systems DMR-6X2 Programmer `Memories` CSV header list.
 */
export const RT_SYSTEMS_DMR6X2_MEMORY_COLUMNS = [
  "Channel Number",
  "Receive Frequency",
  "Transmit Frequency",
  "Offset Frequency",
  "Offset Direction",
  "Operating Mode",
  "Bandwidth",
  "Name",
  "Tone Mode",
  "CTCSS",
  "Rx CTCSS",
  "DCS",
  "Rx DCS",
  "DCS Polarity",
  "Squelch Mode",
  "Busy Lockout",
  "Optional Signal",
  "DTMF ID",
  "2 Tone",
  "2 Tone Decode",
  "5 Tone",
  "PTTID",
  "Offset Reverse",
  "Tx Power",
  "Scan List",
  "Scan List 2",
  "Scan List 3",
  "Scan List 4",
  "Scan List 5",
  "Scan List 6",
  "Scan List 7",
  "Scan List 8",
  "Admit Criteria",
  "Color Code",
  "Repeater Slot",
  "Radio ID",
  "Talk Group",
  "Group List",
  "DataACK Disable",
  "Call Confirmation",
  "SMS Confirmation",
  "Ranging",
  "Encryption ID",
  "Exclude Roaming",
  "Lone Worker",
  "DMR Mode",
  "Talk Around",
  "Send Alias",
  "APRS Rx",
  "APRS Report",
  "APRS PTT Mode",
  "APRS Channel",
  "Comment",
] as const;

export const RT_SYSTEMS_TALKGROUP_COLUMNS = [
  "Call ID",
  "Name",
  "Call Type",
  "Call Rx Tone",
  "Callsign",
  "City",
  "State",
  "Country",
  "Remarks",
] as const;

/**
 * Official 53-column RT Systems ATD890 Programmer (AnyTone AT-D890UV) `Memories` CSV header list.
 */
export const RT_SYSTEMS_ATD890UV_MEMORY_COLUMNS = [
  "Channel Number",
  "Receive Frequency",
  "Transmit Frequency",
  "Correct Frequency",
  "Offset Frequency",
  "Offset Direction",
  "Operating Mode",
  "Bandwidth",
  "Name",
  "Tone Mode",
  "CTCSS",
  "Rx CTCSS",
  "DCS",
  "Rx DCS",
  "DCS Polarity",
  "Squelch Mode",
  "Tx Power",
  "Busy Lockout",
  "Optional Signal",
  "DTMF ID",
  "2 Tone",
  "2 Tone Decode",
  "QDC1200",
  "5 Tone",
  "PTTID",
  "Offset Reverse",
  "Compander",
  "Scan List",
  "Auto Scan",
  "Admit Criteria",
  "RX ColorCode",
  "TX ColorCode",
  "Repeater Slot",
  "Slot Suit",
  "Radio ID",
  "Talk Group",
  "Group List",
  "DataACK Disable",
  "Call Confirmation",
  "SMS Confirmation",
  "Ranging",
  "Encryption",
  "Exclude Roaming",
  "Lone Worker",
  "DMR Mode",
  "Talk Around",
  "Send Alias",
  "DMR CRC Ignore",
  "SMS Forbid",
  "Tx Interrupt",
  "APRS Rx",
  "APRS Channel",
  "Comment",
] as const;

/**
 * Official 10-column RT Systems ATD890 Programmer (AnyTone AT-D890UV) `Talk Groups` CSV header list.
 */
export const RT_SYSTEMS_ATD890UV_TALKGROUP_COLUMNS = [
  "Channel Number",
  "Call ID",
  "Name",
  "Call Type",
  "Call Rx Tone",
  "Callsign",
  "City",
  "State",
  "Country",
  "Remarks",
] as const;

export const BTECH_RADIO_ID_COLUMNS = ["No.", "Radio ID", "Name"] as const;

export const RT_SYSTEMS_RADIO_ID_COLUMNS = ["Radio ID", "Name", "Comment"] as const;

/**
 * Builds the deduplicated Radio ID table (primary operator DMR ID + any distinct numeric
 * channel radio IDs) along with a numeric-ID -> display-Name lookup map used to link
 * Channel / Memories rows to the Radio ID tab in RT Systems and BTECH / AnyTone CPS.
 */
export function buildDmrRadioIdTable(
  channels: RadioChannel[],
  opts?: {
    primaryDmrId?: string | null;
    radioIdName?: string | null;
    radioIdComment?: string | null;
  },
): {
  primaryRadioIdName: string;
  radioIdNameByNumericId: Map<string, string>;
  rows: Array<{ radioId: string; name: string; comment: string }>;
} {
  const primaryNumericId =
    String(opts?.primaryDmrId || "").replace(/\D+/g, "") ||
    channels.map((c) => String(c.radioId || "").replace(/\D+/g, "")).find((id) => id.length >= 4) ||
    "1234567";
  const primaryRadioIdName = rtSystemsSafeText((opts?.radioIdName || "").trim() || "My Radio");
  const primaryRadioIdComment = rtSystemsSafeText(opts?.radioIdComment || "");

  const radioIdNameByNumericId = new Map<string, string>();
  const rows: Array<{ radioId: string; name: string; comment: string }> = [
    { radioId: primaryNumericId, name: primaryRadioIdName, comment: primaryRadioIdComment },
  ];
  radioIdNameByNumericId.set(primaryNumericId, primaryRadioIdName);

  for (const ch of channels) {
    const chNumericId = String(ch.radioId || "").replace(/\D+/g, "");
    if (chNumericId.length >= 4 && !radioIdNameByNumericId.has(chNumericId)) {
      const extraName = `Radio ${chNumericId.slice(-4)}`;
      radioIdNameByNumericId.set(chNumericId, extraName);
      rows.push({ radioId: chNumericId, name: extraName, comment: "" });
    }
  }

  return { primaryRadioIdName, radioIdNameByNumericId, rows };
}

export const RT_SYSTEMS_GROUP_LIST_MAX_CONTACTS = 32;

export const RT_SYSTEMS_ZONE_MAX_CHANNELS = 32;

/**
 * Formats a channel entry for RT Systems DMR-6X2 Zones (`<rxFreq 5dp> <Channel Name>`, e.g. `435.52500 Channel 1`).
 */
export function formatRtSystemsZoneChannelRef(
  channelName: string | undefined,
  channelByName: Map<string, RadioChannel>,
): string {
  const safeName = rtSystemsSafeText(channelName || "");
  if (!safeName) return "";
  const ch = channelByName.get(channelName || "") ?? channelByName.get(safeName);
  return ch ? `${ch.rxFreq.toFixed(5)} ${rtSystemsSafeText(ch.name)}` : safeName;
}

/**
 * Formats CTCSS frequency for RT Systems DMR-6X2 (`100.0 Hz`, `136.5 Hz`).
 */
export function formatRtSystemsCtcss(val: string | null | undefined): string {
  const clean = (val || "").trim();
  if (!clean || /^(none|off)$/i.test(clean)) return "100.0 Hz";
  if (/hz$/i.test(clean)) return clean;
  return `${clean} Hz`;
}

/**
 * Formats 2-letter DCS polarity (`NN`, `NR`, `RN`, `RR`) to RT Systems DMR-6X2 labels.
 */
export function formatRtSystemsDcsPolarity(pol: string | null | undefined): string {
  const p = (pol || "NN").trim().toUpperCase();
  if (p === "NR") return "TN-RR";
  if (p === "RN") return "TR-RN";
  if (p === "RR") return "Both R";
  return "Both N";
}

/**
 * Formats tone mode for RT Systems DMR-6X2 (`None`, `Tone`, `T Sql`, `DCS`).
 */
export function formatRtSystemsToneMode(toneMode: string | null | undefined, isDmr: boolean): string {
  if (isDmr) return "None";
  const tm = (toneMode || "None").trim().toUpperCase();
  if (tm === "TSQL" || tm === "T SQL" || tm === "CTCSS" || tm === "CROSS") return "T Sql";
  if (tm === "TONE") return "Tone";
  if (tm === "DCS" || tm === "DTCS") return "DCS";
  return "None";
}

/**
 * Returns true if the target radio spec uses the RT Systems ATD890 (AnyTone AT-D890UV) schema.
 */
export function isRtSystemsAtd890uvSpec(spec: TargetRadioSpec): boolean {
  if (spec.id === "anytone_atd890uv_rt_systems" || spec.id === "anytone_atd890uv") {
    return true;
  }
  const cols = new Set((spec.columns || []).map((c) => c.trim().toLowerCase()));
  return cols.has("rx colorcode") && cols.has("tx colorcode");
}

/**
 * Returns true if the target radio spec uses an RT Systems DMR `Memories` CSV schema
 * (BTECH DMR-6X2 or AnyTone AT-D890UV).
 */
export function isRtSystemsDmr6x2Spec(spec: TargetRadioSpec): boolean {
  if (spec.id === "btech_dmr6x2_rt_systems" || spec.id === "anytone_atd890uv_rt_systems") {
    return true;
  }
  const cols = new Set((spec.columns || []).map((c) => c.trim().toLowerCase()));
  if (cols.has("repeater slot") && cols.has("talk group") && cols.has("group list")) {
    return true;
  }
  return (
    (spec.id === "btech_dmr6x2" || spec.id === "anytone_atd890uv") &&
    (spec.programmerType || "RT_SYSTEMS").toUpperCase() === "RT_SYSTEMS" &&
    cols.size === 0
  );
}

/**
 * Exports channels in native RT Systems DMR Programmer `Memories` CSV format
 * (supports both BTECH DMR-6X2 and AnyTone AT-D890UV 53-column schemas):
 * - `Operating Mode` = `Digital` (DMR), `AM` (AT-D890UV AM airband), or `Analog` (FM/WX/Calling)
 * - `Bandwidth` = `12.5 kHz` (Digital/narrow) or `25 kHz` / `25 Khz` (Analog wide)
 * - `Name`, `Repeater Slot` (`1`/`2`), `Radio ID` (name matching Radio ID tab), `Talk Group`, `Group List`, `DMR Mode`
 */
export function exportRtSystemsDmrMemoriesCsv(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  opts?: { radioIdName?: string; radioIdNameByNumericId?: Map<string, string>; lineEnding?: CsvLineEnding | null },
): string {
  const prepared = prepareChannelsForExport(channels, spec);
  const specCols = spec.columns || [];
  const specColSet = new Set(specCols.map((c) => c.trim().toLowerCase()));
  const useSpecCols =
    specCols.length > 0 &&
    specColSet.has("repeater slot") &&
    specColSet.has("talk group") &&
    specColSet.has("group list");
  const isAtd890 = isRtSystemsAtd890uvSpec(spec);
  const columns = useSpecCols
    ? [...specCols]
    : isAtd890
      ? [...RT_SYSTEMS_ATD890UV_MEMORY_COLUMNS]
      : [...RT_SYSTEMS_DMR6X2_MEMORY_COLUMNS];
  const defaultRadioIdName = rtSystemsSafeText((opts?.radioIdName || "").trim() || "My Radio");
  const lines: string[] = [toCsvLine(columns)];

  for (const ch of prepared) {
    const modeUp = (ch.mode || "FM").toUpperCase();
    const isDmr = modeUp === "DMR" || modeUp === "DIGITAL" || ch.colorCode !== null;
    const freqDiff = Math.abs(ch.txFreq - ch.rxFreq);
    const isSimplex = freqDiff < 1e-5 || ch.offsetDir === "off";
    const offsetDir = isSimplex
      ? "Simplex"
      : ch.offsetDir === "+" || ch.txFreq > ch.rxFreq
        ? "Plus"
        : "Minus";
    const offsetFreq = isSimplex ? "" : (ch.offset > 1e-5 ? ch.offset : freqDiff).toFixed(5);
    const bwRaw = (ch.bandwidth || "").toUpperCase();
    const bandwidth = isDmr || bwRaw.includes("12.5") ? "12.5 kHz" : isAtd890 ? "25 kHz" : "25 Khz";
    const pwrRaw = (ch.power || "High").trim().toLowerCase();
    const txPower =
      pwrRaw === "turbo" ? "Turbo" : pwrRaw === "low" ? "Low" : pwrRaw === "mid" || pwrRaw === "medium" ? "Mid" : "High";
    const dcsTx = ch.dcs && ch.dcs !== "None" ? String(ch.dcs).replace(/\D+/g, "").padStart(3, "0") : "023";
    const dcsRx = ch.rxDcs && ch.rxDcs !== "None" ? String(ch.rxDcs).replace(/\D+/g, "").padStart(3, "0") : "023";
    const tsNum = ch.timeSlot === 2 ? 2 : 1;
    const colorCode = ch.colorCode !== null ? ch.colorCode : 1;
    const rawChRadioId = String(ch.radioId || "").replace(/\D+/g, "");
    const resolvedRadioIdName =
      (rawChRadioId && opts?.radioIdNameByNumericId?.get(rawChRadioId)) || defaultRadioIdName;
    const opMode = isDmr ? "Digital" : isAtd890 && modeUp === "AM" ? "AM" : "Analog";
    const admitCriteria = isAtd890 && isDmr && !isSimplex ? "Same Color Code" : "Always";

    const rowMap: Record<string, string | number> = {
      "Channel Number": ch.number,
      "Receive Frequency": ch.rxFreq.toFixed(5),
      "Transmit Frequency": ch.txFreq.toFixed(5),
      "Correct Frequency": "",
      "Offset Frequency": offsetFreq,
      "Offset Direction": offsetDir,
      "Operating Mode": opMode,
      Bandwidth: bandwidth,
      Name: rtSystemsSafeText(ch.name),
      "Tone Mode": formatRtSystemsToneMode(ch.toneMode, isDmr),
      CTCSS: formatRtSystemsCtcss(ch.ctcss),
      "Rx CTCSS": formatRtSystemsCtcss(ch.rxCtcss),
      DCS: dcsTx,
      "Rx DCS": dcsRx,
      "DCS Polarity": formatRtSystemsDcsPolarity(ch.dcsPolarity),
      "Squelch Mode": "Carrier",
      "Busy Lockout": "Off",
      "Optional Signal": "Off",
      "DTMF ID": "1",
      "2 Tone": "1",
      "2 Tone Decode": "1",
      QDC1200: "",
      "5 Tone": "1",
      PTTID: "Off",
      "Offset Reverse": "Off",
      Compander: "Off",
      "Tx Power": txPower,
      "Scan List": "None",
      "Auto Scan": "Off",
      "Scan List 2": "None",
      "Scan List 3": "None",
      "Scan List 4": "None",
      "Scan List 5": "None",
      "Scan List 6": "None",
      "Scan List 7": "None",
      "Scan List 8": "None",
      "Admit Criteria": admitCriteria,
      "Color Code": colorCode,
      "RX ColorCode": colorCode,
      "TX ColorCode": colorCode,
      "Repeater Slot": tsNum,
      "Slot Suit": "Off",
      "Radio ID": resolvedRadioIdName,
      "Talk Group": isDmr ? rtSystemsSafeText(ch.contact || "Local 9") : "",
      "Group List": isDmr ? rtSystemsSafeText(resolveDmrRxGroupForChannel(ch, "Local 9")) : "None",
      "DataACK Disable": "Off",
      "Call Confirmation": "Off",
      "SMS Confirmation": "Off",
      Ranging: "Off",
      "Encryption ID": "Off",
      Encryption: "None",
      "Exclude Roaming": "Off",
      "Lone Worker": "Off",
      "DMR Mode": isDmr && isSimplex ? "Simplex" : "Repeater",
      "Talk Around": "Off",
      "Send Alias": "Off",
      "DMR CRC Ignore": "Off",
      "SMS Forbid": "Off",
      "Tx Interrupt": "Off",
      "APRS Rx": "Off",
      "APRS Report": "Off",
      "APRS PTT Mode": "Off",
      "APRS Channel": "1",
      Comment: rtSystemsSafeText(ch.comment),
    };

    lines.push(toCsvLine(columns.map((col) => rowMap[col] ?? "")));
  }

  return joinCsvLines(lines, resolveCsvLineEnding({ lineEnding: opts?.lineEnding, spec, formatType: "RT_SYSTEMS" }));
}

/**
 * Returns true if the target radio spec uses the BTECH DMR-6X2 / AnyTone Factory CPS channel schema.
 */
function isBtechAnytoneCpsSpec(spec: TargetRadioSpec): boolean {
  if (spec.id === "btech_dmr6x2_cps" || spec.id === "anytone_atd890uv") return true;
  if (spec.id === "btech_dmr6x2" && (spec.programmerType || "").toUpperCase() === "VENDOR_CPS") return true;
  const cols = new Set((spec.columns || []).map((c) => c.trim().toLowerCase()));
  return (
    cols.has("receive group list") &&
    cols.has("channel type") &&
    (cols.has("busy channel lock-out/tx permit") || cols.has("busy lock/tx permit"))
  );
}

function isAnytoneAtd890uvSpec(spec: TargetRadioSpec, columns?: ReadonlyArray<string>): boolean {
  if (spec.id === "anytone_atd890uv") return true;
  const cols = new Set((columns ?? spec.dmr?.cpsFiles?.channel?.columns ?? spec.columns ?? []).map((c) => c.trim()));
  return cols.has("Contact/Talk Group") && cols.has("txcc");
}

/**
 * Exports channels in native BTECH DMR-6X2 Factory CPS `channel.CSV` format:
 * - Exact 53-column header from `spec.dmr.cpsFiles.channel.columns` / `spec.columns` / `BTECH_DMR6X2_CHANNEL_COLUMNS`
 * - `Channel Type` = `D-Digital` (DMR) or `A-Analog` (FM/AM/WX/Calling)
 * - `Slot` = numeric `1` or `2`
 * - `Contact`, `Contact Call Type`, `Radio ID`, and `Receive Group List` linked to Radio ID, TalkGroups & RX Groups CSVs
 */
export function exportBtechDmr6x2ChannelsCsv(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  opts?: { radioIdName?: string; radioIdNameByNumericId?: Map<string, string>; lineEnding?: CsvLineEnding | null },
): string {
  const prepared = prepareChannelsForExport(channels, spec);
  const configuredCols = isBtechAnytoneCpsSpec(spec) ? spec.dmr?.cpsFiles?.channel?.columns : undefined;
  const specColSet = new Set((spec.columns || []).map((c) => c.trim().toLowerCase()));
  const columns =
    configuredCols && configuredCols.length > 0
      ? configuredCols
      : spec.columns && spec.columns.length > 0 && specColSet.has("no.") && specColSet.has("receive group list")
        ? spec.columns
        : [...BTECH_DMR6X2_CHANNEL_COLUMNS];
  const defaultRadioIdName = opts?.radioIdName ? csvSafeCell(opts.radioIdName.trim()) : "";
  const isAnytone890 = isAnytoneAtd890uvSpec(spec, columns);
  const lines: string[] = [toQuotedCsvLine(columns)];

  for (const ch of prepared) {
    const modeUp = (ch.mode || "FM").toUpperCase();
    const isDmr = modeUp === "DMR" || modeUp === "DIGITAL" || ch.colorCode !== null;
    const chType = isDmr ? "D-Digital" : "A-Analog";
    const powerCap = ch.power ? ch.power[0].toUpperCase() + ch.power.slice(1).toLowerCase() : "High";
    const txPower =
      powerCap === "Turbo" || powerCap === "Low" || powerCap === "Mid" || powerCap === "High" ? powerCap : "High";
    const bwRaw = (ch.bandwidth || "").toUpperCase();
    const bandWidth = isDmr || bwRaw.includes("12.5") ? "12.5K" : "25K";
    const rxTone = isDmr
      ? "Off"
      : formatBtechTone(ch.toneMode, ch.rxCtcss, ch.rxDcs, (ch.dcsPolarity || "NN")[1] || "N", true);
    const txTone = isDmr
      ? "Off"
      : formatBtechTone(ch.toneMode, ch.ctcss, ch.dcs, (ch.dcsPolarity || "NN")[0] || "N", false);
    const isRepeater = Math.abs(ch.txFreq - ch.rxFreq) > 1e-5;
    const tsNum = ch.timeSlot === 2 ? 2 : 1;
    const tgId = isDmr ? String(ch.dmrId || "9") : "0";
    const contactName = isDmr ? csvSafeCell(ch.contact || `TG ${tgId}`) : "";
    const callType = isDmr ? (ch.dmrCallType === "Private" ? "Private Call" : "Group Call") : "";
    const rxGroup = isDmr ? csvSafeCell(resolveDmrRxGroupForChannel(ch, `TG ${tgId}`)) : "None";
    const colorCode = isDmr && ch.colorCode !== null && ch.colorCode !== undefined ? String(ch.colorCode) : "1";
    const rawChRadioId = String(ch.radioId || "").replace(/\D+/g, "");
    const radioId = isDmr
      ? (rawChRadioId && opts?.radioIdNameByNumericId?.get(rawChRadioId)) ||
        defaultRadioIdName ||
        csvSafeCell(ch.radioId || "1")
      : "";
    const busyLock = isDmr ? (isRepeater ? "Same Color Code" : "Always") : "Off";
    const squelchMode = !isDmr && rxTone !== "Off" ? "CTCSS/DCS" : "Carrier";
    const chBand = channelBand(ch.rxFreq);
    const txProhibit = modeUp === "AM" || chBand === "Airband" || chBand === "WX" ? "On" : "Off";
    const safeName = csvSafeCell(ch.name || `CH ${ch.number}`);

    const rowMap: Record<string, string | number> = {
      "No.": ch.number,
      "Channel Name": safeName,
      "Receive Frequency": ch.rxFreq.toFixed(5),
      "Transmit Frequency": ch.txFreq.toFixed(5),
      "Channel Type": chType,
      "Transmit Power": txPower,
      "Band Width": bandWidth,
      "CTCSS/DCS Decode": rxTone,
      "CTCSS/DCS Encode": txTone,
      Contact: contactName,
      "Contact Call Type": callType,
      "Contact TG/DMR ID": tgId,
      "Contact/Talk Group": contactName,
      "Contact/Talk Group Call Type": callType,
      "Contact/Talk Group TG/DMR ID": tgId,
      "Radio ID": radioId,
      "Busy channel Lock-Out/TX Permit": busyLock,
      "Busy Lock/TX Permit": busyLock,
      "Squelch Mode": squelchMode,
      "Optional Signal": "Off",
      "DTMF ID": "1",
      "2Tone ID": "1",
      "5Tone ID": "1",
      "PTT ID": "Off",
      "Color Code": colorCode,
      "RX Color Code": colorCode,
      txcc: colorCode,
      Slot: String(tsNum),
      "Scan List": "None",
      "Receive Group List": rxGroup,
      "TX Prohibit": txProhibit,
      "PTT Prohibit": txProhibit,
      Reverse: "Off",
      "Digital Duplex": "Off",
      "Simplex TDMA": "Off",
      "TDMA Adaptive": "Off",
      "Slot Suit": "Off",
      "Extend Encryption Type": "Normal Encryption",
      "Digital Encryption": "Off",
      "Call Confirmation": "Off",
      "Talk Around": "Off",
      "Talk Around(Simplex)": "Off",
      "Work Alone": "Off",
      "Custom CTCSS": isAnytone890 ? "251.1" : "131.8",
      "2TONE Decode": isAnytone890 ? "0" : "1",
      "DTMF Own ID": "1",
      "5TONE Own ID": "1",
      "Scan List 1": "",
      "Scan List 2": "",
      "Scan List 3": "",
      "Scan List 4": "",
      "Scan List 5": "",
      "Scan List 6": "",
      "Scan List 7": "",
      "Scan List 8": "",
      Ranging: "Off",
      "Idle TX": "Off",
      "Through Mode": isDmr && !isRepeater ? "On" : "Off",
      "Exclude Channel From Roaming": "Off",
      "Exclude channel from roaming": "0",
      "APRS Report Channel": "1",
      "AES Digital Encryption": isAnytone890 ? "Normal Encryption" : "0",
      "Multiple Key": "0",
      "Random Key": "0",
      AprsUpDateKind: "0",
      AnaAprsUpDate: "0",
      DigiAprsUpDate1: "0",
      "APRS RX": "Off",
      "Analog APRS PTT Mode": "Off",
      "Digital APRS PTT Mode": "Off",
      "APRS Report Type": "Off",
      "Digital APRS Report Channel": "1",
      "Correct Frequency[Hz]": "0",
      "SMS Confirmation": "Off",
      "DMR MODE": isDmr && isRepeater ? "1" : "0",
      "DataACK Disable": "0",
      R5toneBot: "0",
      R5ToneEot: "0",
      "Auto Scan": "0",
      "Ana APRS Mute": "0",
      "Send Talker Alias DMR/NX": "0",
      AnaAprsTxPath: "0",
      ARC4: "0",
      ex_emg_kind: "0",
      Rpga_Mdc: "0",
      DisturEn: "0",
      DisturFreq: "0",
      dmr_crc_ignore: "0",
      compand: "0",
      tx_talkalaes: "0",
      dup_call: "0",
      tx_int: "0",
      BtRxState: "0",
      idle_tx: "0",
      nxdn_wn: "0",
      NxdnRpga: "0",
      nxdnSqCon: "0",
      NxdnTxBusy: "0",
      NxDnPttId: "0",
      EnRan: "0",
      DeRan: "0",
      NxdnEncry: "0",
      NxdnGroupId: "0",
      NxdnIdNum: "0",
      NxdnStateNum: "0",
    };

    lines.push(toQuotedCsvLine(columns.map((col) => rowMap[col] ?? "")));
  }

  return joinCsvLines(lines, resolveCsvLineEnding({ lineEnding: opts?.lineEnding, spec, formatType: "BTECH_CPS" }));
}

/**
 * Exports custom CPS CSV.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 */
export function exportCustomCpsCsv(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  opts?: { radioIdName?: string; radioIdNameByNumericId?: Map<string, string>; lineEnding?: CsvLineEnding | null },
): string {
  const mappings = spec.columnMappings && spec.columnMappings.length > 0 ? spec.columnMappings : null;
  if (!mappings) {
    if (isBtechAnytoneCpsSpec(spec)) {
      return exportBtechDmr6x2ChannelsCsv(channels, spec, opts);
    }
    return exportRtSystemsCsv(channels, spec, opts);
  }
  const prepared = prepareChannelsForExport(channels, spec);
  const lines: string[] = [toCsvLine(mappings.map((m) => m.header))];
  for (const ch of prepared) {
    lines.push(toCsvLine(mappings.map((m) => resolveCirFieldValue(ch, m, opts))));
  }
  return joinCsvLines(lines, resolveCsvLineEnding({ lineEnding: opts?.lineEnding, spec, formatType: "VENDOR_CPS" }));
}

/**
 * Exports codeplug CSV.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 * @param formatType — format type input parameter.
 */
export function exportCodeplugCsv(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  formatType = "RT_SYSTEMS",
  opts?: { radioIdName?: string; lineEnding?: CsvLineEnding | null; chirpMode?: ChirpExportMode | null },
): string {
  const fmt = (formatType || spec.programmerType || "RT_SYSTEMS").trim().toUpperCase();
  if (fmt === "CHIRP") {
    return exportChirpCsv(channels, spec, opts);
  }
  if (fmt === "GENERIC" || fmt === "GENERIC_CSV") {
    return exportGenericCsv(channels, spec, opts);
  }
  if (fmt === "VENDOR_CPS") {
    return exportCustomCpsCsv(channels, spec, opts);
  }
  return exportRtSystemsCsv(channels, spec, opts);
}

/**
 * Exports one consecutively numbered CSV per RF band for multi-band-bank radios
 * (such as the Icom IC-9700 / RT Systems WCS-9700 with separate 144/430/1200 MHz tabs).
 */
export function exportCodeplugCsvByBand(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  formatType = "RT_SYSTEMS",
  baseFilename = "codeplug.csv",
  opts?: { radioIdName?: string; lineEnding?: CsvLineEnding | null; chirpMode?: ChirpExportMode | null },
): BandExportFile[] {
  const grouped = new Map<string, RadioChannel[]>();
  for (const ch of channels) {
    const band = channelBand(ch.rxFreq);
    const list = grouped.get(band);
    if (list) list.push(ch);
    else grouped.set(band, [ch]);
  }

  const bankEntries = spec.bandMemoryBanks ? Object.entries(spec.bandMemoryBanks) : [];
  const bankLimitMap = new Map<string, number>();
  for (const [b, limit] of bankEntries) {
    bankLimitMap.set(b.toLowerCase(), limit);
  }

  const orderedBands: string[] = [];
  const seen = new Set<string>();
  const pushBand = (b: string) => {
    const key = b.toLowerCase();
    if (seen.has(key)) return;
    for (const actualBand of grouped.keys()) {
      if (actualBand.toLowerCase() === key) {
        seen.add(key);
        orderedBands.push(actualBand);
        return;
      }
    }
  };
  for (const [b] of bankEntries) pushBand(b);
  for (const b of spec.supportedBands || []) pushBand(b);
  for (const actualBand of grouped.keys()) pushBand(actualBand);

  const stem = baseFilename.replace(/\.csv$/i, "") || "codeplug";
  const out: BandExportFile[] = [];

  for (const band of orderedBands) {
    const bandChannels = grouped.get(band);
    if (!bandChannels || bandChannels.length === 0) continue;

    const meta = BAND_EXPORT_LABELS[band] || {
      suffix: band.replace(/[^A-Za-z0-9._-]+/g, "_"),
      label: band,
    };
    const bankLimit = bankLimitMap.get(band.toLowerCase()) ?? Math.max(1, spec.maxChannels || 999);
    const truncatedCount = Math.max(0, bandChannels.length - bankLimit);
    const bandSpec: TargetRadioSpec = {
      ...spec,
      maxChannels: bankLimit,
    };
    const csvContent = exportCodeplugCsv(bandChannels, bandSpec, formatType, opts);
    const filename = sanitizeFilename(`${stem}-${meta.suffix}.csv`, `codeplug-${meta.suffix}.csv`);

    out.push({
      band,
      bankLabel: meta.label,
      filename,
      channelCount: Math.min(bandChannels.length, bankLimit),
      maxChannels: bankLimit,
      truncatedCount,
      csvContent,
    });
  }

  return out;
}

export type DmrCpsBundleFormat = "BTECH_CPS" | "RT_SYSTEMS" | "OPENGD77";

export interface DmrCpsExportFile {
  role:
    | "radio_id"
    | "channels"
    | "talkgroups"
    | "zones"
    | "rx_groups"
    | "scan_list"
    | "analog_address"
    | "digital_address";
  label: string;
  filename: string;
  rowCount: number;
  csvContent: string;
}

export interface DmrCpsExportBundle {
  format: DmrCpsBundleFormat;
  files: DmrCpsExportFile[];
  artifacts: DmrCodeplugArtifacts;
  summaryTableText: string;
}

export const OPENGD77_CHANNELS_COLUMNS = [
  "Channel Number",
  "Channel Name",
  "Channel Type",
  "Rx Frequency",
  "Tx Frequency",
  "Bandwidth (kHz)",
  "Colour Code",
  "Timeslot",
  "Contact",
  "TG List",
  "DMR ID",
  "TS1_TA_Tx",
  "TS2_TA_Tx ID",
  "RX Tone",
  "TX Tone",
  "Squelch",
  "Power",
  "Rx Only",
  "Zone Skip",
  "All Skip",
  "TOT",
  "VOX",
  "No Beep",
  "No Eco",
  "APRS",
  "Latitude",
  "Longitude",
  "Use Location",
] as const;

/**
 * Exports OpenGD77 CPS Channels CSV with Contact, TG List, Colour Code, Timeslot, and DMR ID references.
 */
export function exportOpenGd77ChannelsCsv(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  opts?: { lineEnding?: CsvLineEnding | null },
): string {
  const prepared = prepareChannelsForExport(channels, spec);
  const lines: string[] = [toCsvLine([...OPENGD77_CHANNELS_COLUMNS])];

  for (const ch of prepared) {
    const isDmr = (ch.mode || "").toUpperCase() === "DMR";
    const bw = ch.bandwidth === "12.5KHz" || isDmr ? "12.5" : "25";
    const txTone = !isDmr && ch.ctcss && ch.ctcss !== "None" ? ch.ctcss : "None";
    const rxTone = !isDmr && ch.rxCtcss && ch.rxCtcss !== "None" ? ch.rxCtcss : "None";
    const pwrRaw = (ch.power || "High").toLowerCase();
    const power = pwrRaw === "low" ? "1W" : pwrRaw === "mid" || pwrRaw === "medium" ? "2W" : "Master";

    lines.push(
      toCsvLine([
        ch.number,
        csvSafeCell(ch.name),
        isDmr ? "Digital" : "Analogue",
        ch.rxFreq.toFixed(5),
        ch.txFreq.toFixed(5),
        bw,
        isDmr ? String(ch.colorCode ?? 1) : "None",
        isDmr ? String(ch.timeSlot ?? 1) : "None",
        isDmr ? csvSafeCell(ch.contact || "Local 9") : "None",
        isDmr ? csvSafeCell(resolveDmrRxGroupForChannel(ch, "Local 9")) : "None",
        isDmr ? csvSafeCell(ch.radioId || "None") : "None",
        "Off",
        "Off",
        rxTone,
        txTone,
        "Disabled",
        power,
        "No",
        "No",
        "No",
        "180",
        "Off",
        "No",
        "No",
        "None",
        ch.lat !== null ? ch.lat.toFixed(5) : "0",
        ch.lon !== null ? ch.lon.toFixed(5) : "0",
        ch.lat !== null && ch.lon !== null ? "Yes" : "No",
      ]),
    );
  }

  return joinCsvLines(lines, resolveCsvLineEnding({ lineEnding: opts?.lineEnding, spec, formatType: "OPENGD77" }));
}

/**
 * Exports a linked DMR CPS CSV bundle containing Channels, deduplicated Talkgroup Contacts,
 * Zones, and RX Group Lists / TG Lists so channel-to-contact and zone references stay intact
 * on import into BTECH / AnyTone / RT Systems CPS or OpenGD77 CPS.
 * Explicitly excludes RadioID digital user contacts (`user.csv`).
 */
export function exportDmrCpsBundle(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  opts?: {
    format?: string;
    baseFilename?: string;
    resolutions?: DmrRepeaterResolutionSummary[];
    primaryDmrId?: string | null;
    radioIdName?: string | null;
    radioIdComment?: string | null;
    lineEnding?: CsvLineEnding | null;
  },
): DmrCpsExportBundle {
  const fmtRaw = (opts?.format || "BTECH_CPS").trim().toUpperCase();
  const format: DmrCpsBundleFormat =
    fmtRaw === "OPENGD77" ? "OPENGD77" : fmtRaw === "RT_SYSTEMS" ? "RT_SYSTEMS" : "BTECH_CPS";
  const eol = resolveCsvLineEnding({ lineEnding: opts?.lineEnding, spec, formatType: format });

  const prepared = prepareChannelsForExport(channels, spec);
  const artifacts = buildDmrArtifactsFromChannels(prepared, opts?.resolutions ?? [], spec);

  // Ensure every DMR channel's Contact name, TG ID, and Receive Group List match TalkGroups & RX Group Lists verbatim
  const canonicalNameById = new Map<number, string>();
  for (const c of artifacts.contacts) {
    canonicalNameById.set(c.id, c.name);
  }
  const validRxGroupByLow = new Map<string, string>();
  for (const grp of artifacts.rxGroupLists) {
    validRxGroupByLow.set(grp.name.toLowerCase(), grp.name);
  }
  const linkedChannels = prepared.map((ch) => {
    const modeUp = (ch.mode || "").toUpperCase();
    if (modeUp !== "DMR" && modeUp !== "DIGITAL" && ch.colorCode === null) return ch;
    const rawTg = Number(ch.dmrId);
    const tgId = Number.isFinite(rawTg) && rawTg > 0 ? Math.round(rawTg) : 9;
    const simplexHotspot = isSimplexHotspotChannel(ch);
    const ts: 1 | 2 = simplexHotspot ? 2 : ch.timeSlot === 2 ? 2 : 1;
    const canonicalContact = canonicalNameById.get(tgId) || ch.contact || (tgId === 9 ? "Local 9" : `TG ${tgId}`);
    const rxGroup = validRxGroupByLow.get(canonicalContact.toLowerCase()) ?? null;
    return {
      ...ch,
      dmrId: String(tgId),
      timeSlot: ts,
      contact: canonicalContact,
      rxGroupList: rxGroup,
    };
  });

  const channelByName = new Map<string, RadioChannel>();
  for (const ch of linkedChannels) {
    if (!channelByName.has(ch.name)) channelByName.set(ch.name, ch);
  }

  const files: DmrCpsExportFile[] = [];

  if (format === "OPENGD77") {
    const channelsCsv = exportOpenGd77ChannelsCsv(linkedChannels, spec, { lineEnding: opts?.lineEnding });
    files.push({
      role: "channels",
      label: "Channels (OpenGD77)",
      filename: "Channels.csv",
      rowCount: linkedChannels.length,
      csvContent: channelsCsv,
    });

    // Contacts.csv (deduplicated Talkgroup Contacts only)
    const contactLines: string[] = [toCsvLine(["Contact Name", "ID", "ID Type", "TS Override"])];
    for (const c of artifacts.contacts) {
      contactLines.push(toCsvLine([csvSafeCell(c.name), c.id, c.callType, "Disabled"]));
    }
    files.push({
      role: "talkgroups",
      label: "Talkgroup Contacts (OpenGD77)",
      filename: "Contacts.csv",
      rowCount: artifacts.contacts.length,
      csvContent: joinCsvLines(contactLines, eol),
    });

    // TG_Lists.csv
    const maxTgListLen = Math.max(1, ...artifacts.rxGroupLists.map((g) => g.contacts.length));
    const tgHeaders = ["TG List Name", ...Array.from({ length: maxTgListLen }, (_, i) => `Contact ${i + 1}`)];
    const tgLines: string[] = [toCsvLine(tgHeaders)];
    for (const grp of artifacts.rxGroupLists) {
      const padded = Array.from({ length: maxTgListLen }, (_, i) =>
        grp.contacts[i] ? csvSafeCell(grp.contacts[i]) : "",
      );
      tgLines.push(toCsvLine([csvSafeCell(grp.name), ...padded]));
    }
    files.push({
      role: "rx_groups",
      label: "TG Lists / RX Groups (OpenGD77)",
      filename: "TG_Lists.csv",
      rowCount: artifacts.rxGroupLists.length,
      csvContent: joinCsvLines(tgLines, eol),
    });

    // Zones.csv
    const maxZoneLen = Math.max(1, ...artifacts.zones.map((z) => z.channels.length));
    const zoneHeaders = ["Zone Name", ...Array.from({ length: maxZoneLen }, (_, i) => `Channel ${i + 1}`)];
    const zoneLines: string[] = [toCsvLine(zoneHeaders)];
    for (const zone of artifacts.zones) {
      const padded = Array.from({ length: maxZoneLen }, (_, i) =>
        zone.channels[i] ? csvSafeCell(zone.channels[i]) : "",
      );
      zoneLines.push(toCsvLine([csvSafeCell(zone.name), ...padded]));
    }
    files.push({
      role: "zones",
      label: "Zones (OpenGD77)",
      filename: "Zones.csv",
      rowCount: artifacts.zones.length,
      csvContent: joinCsvLines(zoneLines, eol),
    });
  } else if (format === "RT_SYSTEMS") {
    // RT Systems DMR-6X2 Programmer 5-tab linked CSV bundle:
    // 1. Radio ID -> 2. Talk Groups -> 3. Group Lists -> 4. Memories -> 5. Zones
    const radioIdTable = buildDmrRadioIdTable(linkedChannels, opts);

    // 1. Radio ID CSV (`Radio ID,Name,Comment`)
    const radioIdLines: string[] = [toCsvLine([...RT_SYSTEMS_RADIO_ID_COLUMNS])];
    for (const row of radioIdTable.rows) {
      radioIdLines.push(toCsvLine([row.radioId, row.name, row.comment]));
    }
    files.push({
      role: "radio_id",
      label: "Radio ID (RT Systems)",
      filename: "radio_id.csv",
      rowCount: radioIdTable.rows.length,
      csvContent: joinCsvLines(radioIdLines, eol),
    });

    // 2. Talk Groups CSV (AT-D890UV 10-col with `Channel Number` | DMR-6X2 9-col)
    const isAtd890Rt = isRtSystemsAtd890uvSpec(spec);
    const rtTgCols = isAtd890Rt ? [...RT_SYSTEMS_ATD890UV_TALKGROUP_COLUMNS] : [...RT_SYSTEMS_TALKGROUP_COLUMNS];
    const tgLines: string[] = [toCsvLine(rtTgCols)];
    artifacts.contacts.forEach((c, idx) => {
      const rowMap: Record<string, string | number> = {
        "Channel Number": idx + 1,
        "Call ID": c.id,
        Name: rtSystemsSafeText(c.name),
        "Call Type": c.callType === "Private" ? "Private Call" : "Group Call",
        "Call Rx Tone": "Off",
        Callsign: "",
        City: "",
        State: "",
        Country: "",
        Remarks: "",
      };
      tgLines.push(toCsvLine(rtTgCols.map((col) => rowMap[col] ?? "")));
    });
    files.push({
      role: "talkgroups",
      label: "Talk Groups (RT Systems)",
      filename: "talkgroups.csv",
      rowCount: artifacts.contacts.length,
      csvContent: joinCsvLines(tgLines, eol),
    });

    // 3. Group Lists CSV (`Name,Contact 1,Contact 2,...,Contact 32`)
    const groupListHeaders = [
      "Name",
      ...Array.from({ length: RT_SYSTEMS_GROUP_LIST_MAX_CONTACTS }, (_, i) => `Contact ${i + 1}`),
    ];
    const groupListLines: string[] = [toCsvLine(groupListHeaders)];
    for (const grp of artifacts.rxGroupLists) {
      const padded = Array.from({ length: RT_SYSTEMS_GROUP_LIST_MAX_CONTACTS }, (_, i) =>
        grp.contacts[i] ? rtSystemsSafeText(grp.contacts[i]) : "",
      );
      groupListLines.push(toCsvLine([rtSystemsSafeText(grp.name), ...padded]));
    }
    files.push({
      role: "rx_groups",
      label: "Group Lists (RT Systems)",
      filename: "group_lists.csv",
      rowCount: artifacts.rxGroupLists.length,
      csvContent: joinCsvLines(groupListLines, eol),
    });

    // 4. Memories CSV (exact 53-column RT Systems DMR-6X2 Memories grid)
    const memoriesCsv = exportRtSystemsDmrMemoriesCsv(linkedChannels, spec, {
      radioIdName: radioIdTable.primaryRadioIdName,
      radioIdNameByNumericId: radioIdTable.radioIdNameByNumericId,
      lineEnding: opts?.lineEnding,
    });
    files.push({
      role: "channels",
      label: "Memories / Channels (RT Systems)",
      filename: "memories.csv",
      rowCount: linkedChannels.length,
      csvContent: memoriesCsv,
    });

    // 5. Zones CSV (`Name,A Channel,B Channel,Channel 1,...,Channel 32`)
    const zoneHeaders = [
      "Name",
      "A Channel",
      "B Channel",
      ...Array.from({ length: RT_SYSTEMS_ZONE_MAX_CHANNELS }, (_, i) => `Channel ${i + 1}`),
    ];
    const zoneLines: string[] = [toCsvLine(zoneHeaders)];
    for (const zone of artifacts.zones) {
      const aChan = rtSystemsSafeText(zone.channels[0] || "");
      const bChan = rtSystemsSafeText(zone.channels[1] || zone.channels[0] || "");
      const padded = Array.from({ length: RT_SYSTEMS_ZONE_MAX_CHANNELS }, (_, i) =>
        zone.channels[i] ? formatRtSystemsZoneChannelRef(zone.channels[i], channelByName) : "",
      );
      zoneLines.push(toCsvLine([rtSystemsSafeText(zone.name), aChan, bChan, ...padded]));
    }
    files.push({
      role: "zones",
      label: "Zones (RT Systems)",
      filename: "zones.csv",
      rowCount: artifacts.zones.length,
      csvContent: joinCsvLines(zoneLines, eol),
    });
  } else {
    // Vendor / Factory CPS linked CSVs (driven by spec.dmr.cpsFiles for BTECH DMR-6X2, Baofeng DM-32UV, or custom Vendor CPS specs)
    const isBtechCps = isBtechAnytoneCpsSpec(spec);
    const isAnytone890 = isAnytoneAtd890uvSpec(spec);
    const cpsFiles =
      isBtechCps || (spec.programmerType || "").toUpperCase() === "VENDOR_CPS" ? spec.dmr?.cpsFiles : undefined;
    const hasConfiguredFiles = Boolean(cpsFiles && Object.keys(cpsFiles).length > 0);
    const shouldInclude = (key: keyof NonNullable<NonNullable<TargetRadioSpec["dmr"]>["cpsFiles"]>) =>
      !hasConfiguredFiles || Boolean(cpsFiles?.[key]);
    const useQuotedCells = isBtechCps || !hasConfiguredFiles;
    const fmtRow = (vals: Array<string | number>) => (useQuotedCells ? toQuotedCsvLine(vals) : toCsvLine(vals));
    const cpsLabelTag = isAnytone890 ? "AnyTone CPS" : isBtechCps ? "BTECH CPS" : `${spec.brand || "Vendor"} CPS`.trim();
    const cpsFileSuffix = (
      key: keyof NonNullable<NonNullable<TargetRadioSpec["dmr"]>["cpsFiles"]>,
      fallback: string,
    ): string => {
      const configured = cpsFiles?.[key]?.filename;
      if (!configured) return fallback;
      const clean = configured.replace(/\.csv$/i, "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_");
      return clean || fallback;
    };
    const radioIdTable = buildDmrRadioIdTable(linkedChannels, opts);

    // 1. Radio ID List (BTECH: `"No.","Radio ID","Name"` | DM-32UV: `No.,Radio ID,Radio Name`)
    if (shouldInclude("radio_id")) {
      const radioIdCols = cpsFiles?.radio_id?.columns?.length ? cpsFiles.radio_id.columns : [...BTECH_RADIO_ID_COLUMNS];
      const radioIdLines: string[] = [fmtRow(radioIdCols)];
      radioIdTable.rows.forEach((row, idx) => {
        const safeRadioName = csvSafeCell(row.name);
        const rMap: Record<string, string | number> = {
          "No.": idx + 1,
          "Radio ID": row.radioId,
          Name: safeRadioName,
          "Radio Name": safeRadioName,
        };
        radioIdLines.push(fmtRow(radioIdCols.map((c) => rMap[c] ?? "")));
      });
      files.push({
        role: "radio_id",
        label: `Radio ID List (${cpsLabelTag})`,
        filename: `${cpsFileSuffix("radio_id", "radioid")}.csv`,
        rowCount: radioIdTable.rows.length,
        csvContent: joinCsvLines(radioIdLines, eol),
      });
    }

    // 2. Talk Groups (BTECH: `"No.","Radio ID","Name","Call Type","Call Alert"` | DM-32UV: `No.,Name,ID,Type`)
    if (shouldInclude("talkgroups")) {
      const tgCols = cpsFiles?.talkgroups?.columns?.length ? cpsFiles.talkgroups.columns : [...BTECH_TALKGROUP_COLUMNS];
      const tgLines: string[] = [fmtRow(tgCols)];
      artifacts.contacts.forEach((c, idx) => {
        const callTypeLabel = c.callType === "Private" ? "Private Call" : "Group Call";
        const rMap: Record<string, string | number> = {
          "No.": idx + 1,
          "Radio ID": c.id,
          ID: c.id,
          Name: csvSafeCell(c.name),
          "Call Type": callTypeLabel,
          Type: callTypeLabel,
          "Call Alert": "None",
        };
        tgLines.push(fmtRow(tgCols.map((col) => rMap[col] ?? "")));
      });
      files.push({
        role: "talkgroups",
        label: `Talk Groups (${cpsLabelTag})`,
        filename: `${cpsFileSuffix("talkgroups", "talkgroups")}.csv`,
        rowCount: artifacts.contacts.length,
        csvContent: joinCsvLines(tgLines, eol),
      });
    }

    // 3. Receive Group Call List (BTECH: `"No.","Group Name","Contact"` | DM-32UV: `No.,RX Group Name,Contact Members`)
    if (shouldInclude("rx_groups")) {
      const rxCols = cpsFiles?.rx_groups?.columns?.length ? cpsFiles.rx_groups.columns : [...BTECH_RX_GROUP_COLUMNS];
      const contactIdByName = new Map<string, number>();
      for (const c of artifacts.contacts) {
        contactIdByName.set(c.name.toLowerCase(), c.id);
      }
      const rxLines: string[] = [fmtRow(rxCols)];
      artifacts.rxGroupLists.forEach((grp, idx) => {
        const ids =
          grp.contactIds && grp.contactIds.length === grp.contacts.length
            ? grp.contactIds.map((id) => String(id))
            : grp.contacts.map((name) => String(contactIdByName.get(name.toLowerCase()) ?? ""));
        const safeGrpName = csvSafeCell(grp.name);
        const safeMembers = csvSafeCell(grp.contacts.join("|"));
        const rMap: Record<string, string | number> = {
          "No.": idx + 1,
          "Group Name": safeGrpName,
          "RX Group Name": safeGrpName,
          Contact: safeMembers,
          "Contact Members": safeMembers,
          "Contact TG/DMR ID": ids.join("|"),
        };
        rxLines.push(fmtRow(rxCols.map((col) => rMap[col] ?? "")));
      });
      files.push({
        role: "rx_groups",
        label: `Receive Group Call List (${cpsLabelTag})`,
        filename: `${cpsFileSuffix("rx_groups", "rxgroups")}.csv`,
        rowCount: artifacts.rxGroupLists.length,
        csvContent: joinCsvLines(rxLines, eol),
      });
    }

    // 4. Channels (BTECH 53-column Factory CPS or custom columnMappings such as Baofeng DM-32UV 40-column CPS)
    if (shouldInclude("channel")) {
      const channelsCsv =
        spec.programmerType === "VENDOR_CPS" && spec.columnMappings && spec.columnMappings.length > 0
          ? exportCustomCpsCsv(linkedChannels, spec, {
              radioIdName: radioIdTable.primaryRadioIdName,
              radioIdNameByNumericId: radioIdTable.radioIdNameByNumericId,
              lineEnding: opts?.lineEnding,
            })
          : exportBtechDmr6x2ChannelsCsv(linkedChannels, spec, {
              radioIdName: radioIdTable.primaryRadioIdName,
              radioIdNameByNumericId: radioIdTable.radioIdNameByNumericId,
              lineEnding: opts?.lineEnding,
            });
      files.push({
        role: "channels",
        label: `Channels (${cpsLabelTag})`,
        filename: `${cpsFileSuffix("channel", "channel")}.csv`,
        rowCount: linkedChannels.length,
        csvContent: channelsCsv,
      });
    }

    // 5. Zones (BTECH: `"No.","Zone Name","Zone Channel Member","A Channel","B Channel"` | DM-32UV: `No.,Zone Name,Channel Members`)
    if (shouldInclude("zones")) {
      const zoneCols = cpsFiles?.zones?.columns?.length ? cpsFiles.zones.columns : [...BTECH_ZONE_COLUMNS];
      const zoneLines: string[] = [fmtRow(zoneCols)];
      artifacts.zones.forEach((zone, idx) => {
        const rxFreqs = zone.channels.map((name) => {
          const ch = channelByName.get(name);
          return ch ? ch.rxFreq.toFixed(5) : "";
        });
        const txFreqs = zone.channels.map((name) => {
          const ch = channelByName.get(name);
          return ch ? ch.txFreq.toFixed(5) : "";
        });
        const aName = zone.channels[0] || "";
        const bName = zone.channels[1] || aName;
        const aCh = channelByName.get(aName);
        const bCh = channelByName.get(bName);
        const safeMembers = csvSafeCell(zone.channels.join("|"));
        const rMap: Record<string, string | number> = {
          "No.": idx + 1,
          "Zone Name": csvSafeCell(zone.name),
          "Zone Channel Member": safeMembers,
          "Channel Members": safeMembers,
          "Zone Channel Member RX Frequency": rxFreqs.join("|"),
          "Zone Channel Member TX Frequency": txFreqs.join("|"),
          "A Channel": csvSafeCell(aName),
          "A Channel RX Frequency": aCh ? aCh.rxFreq.toFixed(5) : "",
          "A Channel TX Frequency": aCh ? aCh.txFreq.toFixed(5) : "",
          "B Channel": csvSafeCell(bName),
          "B Channel RX Frequency": bCh ? bCh.rxFreq.toFixed(5) : "",
          "B Channel TX Frequency": bCh ? bCh.txFreq.toFixed(5) : "",
          "Zone Hide ": "0",
          "Zone Hide": "0",
        };
        zoneLines.push(fmtRow(zoneCols.map((col) => rMap[col] ?? "")));
      });
      files.push({
        role: "zones",
        label: `Zones (${cpsLabelTag})`,
        filename: `${cpsFileSuffix("zones", "zones")}.csv`,
        rowCount: artifacts.zones.length,
        csvContent: joinCsvLines(zoneLines, eol),
      });
    }

    // 6. Scan Lists (BTECH 12-col or DM-32UV 11-col — one scan list per Zone, max 50 channels each)
    if (shouldInclude("scan_list")) {
      const scanCols = cpsFiles?.scan_list?.columns?.length ? cpsFiles.scan_list.columns : [...BTECH_SCAN_LIST_COLUMNS];
      const scanLines: string[] = [fmtRow(scanCols)];
      artifacts.zones.forEach((zone, idx) => {
        const members = zone.channels.slice(0, 50);
        const rxFreqs = members.map((name) => {
          const ch = channelByName.get(name);
          return ch ? ch.rxFreq.toFixed(5) : "";
        });
        const txFreqs = members.map((name) => {
          const ch = channelByName.get(name);
          return ch ? ch.txFreq.toFixed(5) : "";
        });
        const safeScanName = csvSafeCell(zone.name.slice(0, 16));
        const priNone = useQuotedCells ? "Off" : "None";
        const rMap: Record<string, string | number> = {
          "No.": idx + 1,
          "Scan List Name": safeScanName,
          "Scan Name": safeScanName,
          "Scan Channel Member": csvSafeCell(members.join("|")),
          "Scan Channel Member RX Frequency": rxFreqs.join("|"),
          "Scan Channel Member TX Frequency": txFreqs.join("|"),
          "Channel Members": csvSafeCell(members.length > 0 ? `${members.join("|")}|` : ""),
          "Scan Mode": "Off",
          "CTC Scan Mode": "Detection CTC",
          "Scan Tx Mode": "Current Channel",
          "Hang Time": "3.0",
          "Priority Channel Select": "Off",
          "Priority Channel 1": priNone,
          "Priority Channel 1 RX Frequency": "",
          "Priority Channel 1 TX Frequency": "",
          "Priority Channel 2": priNone,
          "Priority Channel 2 RX Frequency": "",
          "Priority Channel 2 TX Frequency": "",
          "Designed Channel": csvSafeCell(members[0] || "None"),
          "Priority Sweep Time": "500",
          Talkback: "0",
          "Revert Channel": "Selected",
          "Look Back Time A[s]": "2.0",
          "Look Back Time B[s]": "2.0",
          "Dropout Delay Time[s]": "3.1",
          "Dwell Time[s]": "3.1",
        };
        scanLines.push(fmtRow(scanCols.map((col) => rMap[col] ?? "")));
      });
      files.push({
        role: "scan_list",
        label: `Scan Lists (${cpsLabelTag})`,
        filename: `${cpsFileSuffix("scan_list", "scanlist")}.csv`,
        rowCount: artifacts.zones.length,
        csvContent: joinCsvLines(scanLines, eol),
      });
    }

    // 7. Analog Address Book / Analog Contacts (header template)
    if (shouldInclude("analog_address")) {
      const analogAddrCols = cpsFiles?.analog_address?.columns?.length
        ? cpsFiles.analog_address.columns
        : [...BTECH_ANALOG_ADDRESS_COLUMNS];
      files.push({
        role: "analog_address",
        label: `Analog Address Book (${cpsLabelTag})`,
        filename: `${cpsFileSuffix("analog_address", "analog_address")}.csv`,
        rowCount: 0,
        csvContent: joinCsvLines([fmtRow(analogAddrCols)], eol),
      });
    }

    // 8. Digital Contact List Template (header template — excludes RadioID user.csv contacts)
    if (shouldInclude("digital_address")) {
      const digitalAddrCols = cpsFiles?.digital_address?.columns?.length
        ? cpsFiles.digital_address.columns
        : [...BTECH_DIGITAL_ADDRESS_COLUMNS];
      files.push({
        role: "digital_address",
        label: `Digital Contact List Template (${cpsLabelTag})`,
        filename: `${cpsFileSuffix("digital_address", "digital_address")}.csv`,
        rowCount: 0,
        csvContent: joinCsvLines([fmtRow(digitalAddrCols)], eol),
      });
    }
  }

  return {
    format,
    files,
    artifacts,
    summaryTableText: artifacts.summaryTableText,
  };
}

export const CPS_BUNDLE_README_FILENAME = "README_FIRST.txt";

/**
 * Builds the `README_FIRST.txt` import guide and DMR resolution summary included in
 * multi-file CPS export bundles so users immediately see the exact CPS import order.
 */
export function buildDmrCpsReadmeText(bundle: DmrCpsExportBundle): string {
  const fileByRole = (role: DmrCpsExportFile["role"]): string | undefined =>
    bundle.files.find((f) => f.role === role)?.filename;

  const sections: string[] = [];

  if (bundle.format === "RT_SYSTEMS") {
    const chCsv = bundle.files.find((f) => f.role === "channels")?.csvContent || "";
    const rtHeading = chCsv.includes("RX ColorCode")
      ? "RT Systems AnyTone AT-D890UV (ATD890) Import Workflow:"
      : "RT Systems DMR-6X2 Import Workflow:";
    sections.push(
      `${rtHeading}\n` +
        `  1. Radio ID tab    -> enter manually using ${fileByRole("radio_id") || "radio_id.csv"} as reference (no CSV import in RT Systems)\n` +
        `  2. Talk Groups tab -> File -> Import <- ${fileByRole("talkgroups") || "talkgroups.csv"}\n` +
        `  3. Group Lists tab -> create manually via Edit button using ${fileByRole("rx_groups") || "group_lists.csv"} as reference (no CSV import in RT Systems)\n` +
        `  4. Memories tab    -> File -> Import <- ${fileByRole("channels") || "memories.csv"}\n` +
        `  5. Zones tab       -> create manually via Edit button using ${fileByRole("zones") || "zones.csv"} as reference (no CSV import in RT Systems)`,
    );
  } else if (bundle.format === "OPENGD77") {
    sections.push(
      "OpenGD77 CPS Import Order (Extras -> CSV -> Import):\n" +
        `  1. Talkgroup Contacts <- ${fileByRole("talkgroups") || "Contacts.csv"}\n` +
        `  2. TG Lists           <- ${fileByRole("rx_groups") || "TG_Lists.csv"}\n` +
        `  3. Channels           <- ${fileByRole("channels") || "Channels.csv"}\n` +
        `  4. Zones              <- ${fileByRole("zones") || "Zones.csv"}`,
    );
  } else {
    const orderedSteps: Array<[DmrCpsExportFile["role"], string]> = [
      ["radio_id", "Radio ID List"],
      ["talkgroups", "Talk Groups"],
      ["rx_groups", "Receive Group Call List"],
      ["channels", "Channel"],
      ["zones", "Zone"],
      ["scan_list", "Scan List (optional)"],
    ];
    const lines = ["Factory CPS Import Order (Tool -> Import):"];
    let stepNum = 1;
    for (const [role, label] of orderedSteps) {
      const fname = fileByRole(role);
      if (fname) {
        lines.push(`  ${stepNum}. ${label.padEnd(24)} <- ${fname}`);
        stepNum += 1;
      }
    }
    const extraTemplates = [fileByRole("analog_address"), fileByRole("digital_address")].filter(Boolean);
    if (extraTemplates.length > 0) {
      lines.push(`  (Skip unless needed: ${extraTemplates.join(" and ")} are empty header-only templates)`);
    }
    sections.push(lines.join("\n"));
  }

  if (bundle.summaryTableText && bundle.summaryTableText.trim()) {
    sections.push(bundle.summaryTableText.trim());
  }

  return `${sections.join("\n\n")}\n`;
}

/**
 * Packages a linked multi-file CPS export bundle and its `README_FIRST.txt` import guide into a single ZIP buffer.
 */
export async function createDmrCpsBundleZipBytes(bundle: DmrCpsExportBundle): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(CPS_BUNDLE_README_FILENAME, buildDmrCpsReadmeText(bundle));
  for (const file of bundle.files) {
    zip.file(file.filename, file.csvContent);
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
