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
  CustomColumnMapping,
  DmrCodeplugArtifacts,
  DmrRepeaterResolutionSummary,
  RadioChannel,
  TargetRadioSpec,
} from "../shared/types";
import { NameCondenser } from "./condenser";
import { buildDmrArtifactsFromChannels } from "./engines/dmrPlanner";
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

export const CHIRP_COLUMNS = [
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
 * Exports chirp CSV.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 */
export function exportChirpCsv(channels: RadioChannel[], spec: TargetRadioSpec): string {
  const prepared = prepareChannelsForExport(channels, spec);
  const lines: string[] = [toCsvLine([...CHIRP_COLUMNS])];

  for (const ch of prepared) {
    let duplex = ch.offsetDir === "+" || ch.offsetDir === "-" ? ch.offsetDir : "";
    if (Math.abs(ch.offset) < 1e-5) duplex = "";

    let tone = "";
    let rTone = "88.5";
    let cTone = "88.5";
    let dtcsCode = "023";
    let rxDtcsCode = "023";

    const rawCtcss = (ch.ctcss || "").trim();
    let validCtcss: string | null = null;
    if (rawCtcss && rawCtcss !== "None") {
      const fVal = Number(rawCtcss);
      if (Number.isFinite(fVal) && fVal > 50.0 && fVal < 300.0) {
        validCtcss = fVal.toFixed(1);
      }
    }

    const toneModeUpper = (ch.toneMode || "None").toUpperCase();
    if (rawCtcss.toUpperCase().startsWith("D") && /^\d{3}/.test(rawCtcss.slice(1, 4))) {
      tone = "DTCS";
      dtcsCode = String(parseInt(rawCtcss.slice(1, 4), 10)).padStart(3, "0");
      rxDtcsCode = dtcsCode;
    } else if (toneModeUpper === "TONE") {
      if (validCtcss) {
        tone = "Tone";
        rTone = validCtcss;
      }
    } else if (toneModeUpper === "TSQL" || toneModeUpper === "CTCSS") {
      if (validCtcss) {
        tone = "TSQL";
        cTone = validCtcss;
        rTone = validCtcss;
      }
    } else if (toneModeUpper === "DCS" || toneModeUpper === "DTCS") {
      tone = "DTCS";
      dtcsCode =
        ch.dcs && ch.dcs !== "None" && /^\d+$/.test(ch.dcs)
          ? String(parseInt(ch.dcs, 10)).padStart(3, "0")
          : "023";
      rxDtcsCode =
        ch.rxDcs && ch.rxDcs !== "None" && /^\d+$/.test(ch.rxDcs)
          ? String(parseInt(ch.rxDcs, 10)).padStart(3, "0")
          : dtcsCode;
    }

    const pwrRaw = (ch.power || "High").trim().toLowerCase();
    let power = "50W";
    if (pwrRaw === "low") power = "5.0W";
    else if (pwrRaw === "mid" || pwrRaw === "medium" || pwrRaw === "med") power = "25W";
    else if (pwrRaw === "high") power = "50W";
    else if (pwrRaw.endsWith("w") || /^\d+(\.\d+)?$/.test(pwrRaw)) power = ch.power.trim();

    const modeUpper = (ch.mode || "FM").trim().toUpperCase();
    const mode = ["AM", "FM", "NFM", "DV", "USB", "LSB", "CW"].includes(modeUpper) ? modeUpper : "FM";
    const isDv = mode === "DV";
    const urcall = isDv ? ch.urcall || "CQCQCQ" : ch.urcall || "";
    const rpt1Call = isDv || ch.rpt1Call ? ch.rpt1Call || "" : "";
    const rpt2Call = isDv || ch.rpt2Call ? ch.rpt2Call || "" : "";
    const dvCode = isDv ? String(ch.dvCode ?? 0) : "";

    lines.push(
      toCsvLine([
        ch.number,
        ch.name,
        ch.rxFreq.toFixed(6),
        duplex,
        ch.offset.toFixed(6),
        tone,
        rTone,
        cTone,
        dtcsCode,
        ch.dcsPolarity || "NN",
        rxDtcsCode,
        "Tone->Tone",
        mode,
        "5.00",
        "",
        power,
        csvSafeCell(ch.comment || ""),
        urcall,
        rpt1Call,
        rpt2Call,
        dvCode,
      ]),
    );
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Exports rt systems CSV.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 */
export function exportRtSystemsCsv(channels: RadioChannel[], spec: TargetRadioSpec): string {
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
      "Rx Group List": ch.rxGroupList || "None",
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

  return `${lines.join("\n")}\n`;
}

/**
 * Exports generic CSV.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 */
export function exportGenericCsv(channels: RadioChannel[], spec: TargetRadioSpec): string {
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

  return `${lines.join("\n")}\n`;
}

/**
 * Resolves CIR field value.
 * @param ch — ch input parameter.
 * @param mapping — mapping input parameter.
 */
function resolveCirFieldValue(ch: RadioChannel, mapping: CustomColumnMapping): string {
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
    case "rxGroupList":
      raw = ch.rxGroupList || "";
      break;
    case "zoneName":
      raw = parseChannelZones(ch.zoneName)[0] || "";
      break;
    case "radioId":
      raw = ch.radioId || "";
      break;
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
 * Exports custom CPS CSV.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 */
export function exportCustomCpsCsv(channels: RadioChannel[], spec: TargetRadioSpec): string {
  const mappings = spec.columnMappings && spec.columnMappings.length > 0 ? spec.columnMappings : null;
  if (!mappings) {
    return exportRtSystemsCsv(channels, spec);
  }
  const prepared = prepareChannelsForExport(channels, spec);
  const lines: string[] = [toCsvLine(mappings.map((m) => m.header))];
  for (const ch of prepared) {
    lines.push(toCsvLine(mappings.map((m) => resolveCirFieldValue(ch, m))));
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Exports codeplug CSV.
 * @param channels — channels input parameter.
 * @param spec — spec input parameter.
 * @param formatType — format type input parameter.
 */
export function exportCodeplugCsv(channels: RadioChannel[], spec: TargetRadioSpec, formatType = "RT_SYSTEMS"): string {
  const fmt = (formatType || spec.programmerType || "RT_SYSTEMS").trim().toUpperCase();
  if (fmt === "CHIRP") {
    return exportChirpCsv(channels, spec);
  }
  if (fmt === "GENERIC" || fmt === "GENERIC_CSV") {
    return exportGenericCsv(channels, spec);
  }
  if (fmt === "VENDOR_CPS") {
    return exportCustomCpsCsv(channels, spec);
  }
  return exportRtSystemsCsv(channels, spec);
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
    const csvContent = exportCodeplugCsv(bandChannels, bandSpec, formatType);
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
  role: "channels" | "talkgroups" | "zones" | "rx_groups";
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
export function exportOpenGd77ChannelsCsv(channels: RadioChannel[], spec: TargetRadioSpec): string {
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
        isDmr ? csvSafeCell(ch.rxGroupList || "None") : "None",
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

  return `${lines.join("\n")}\n`;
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
  },
): DmrCpsExportBundle {
  const fmtRaw = (opts?.format || "BTECH_CPS").trim().toUpperCase();
  const format: DmrCpsBundleFormat =
    fmtRaw === "OPENGD77" ? "OPENGD77" : fmtRaw === "RT_SYSTEMS" ? "RT_SYSTEMS" : "BTECH_CPS";
  const stem = sanitizeFilename(
    (opts?.baseFilename || "dmr_codeplug").replace(/\.(csv|zip)$/i, ""),
    "dmr_codeplug",
  );

  const prepared = prepareChannelsForExport(channels, spec);
  const channelByName = new Map<string, RadioChannel>();
  for (const ch of prepared) {
    if (!channelByName.has(ch.name)) channelByName.set(ch.name, ch);
  }

  const artifacts = buildDmrArtifactsFromChannels(prepared, opts?.resolutions ?? [], spec);
  const files: DmrCpsExportFile[] = [];

  if (format === "OPENGD77") {
    const channelsCsv = exportOpenGd77ChannelsCsv(prepared, spec);
    files.push({
      role: "channels",
      label: "Channels (OpenGD77)",
      filename: "Channels.csv",
      rowCount: prepared.length,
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
      csvContent: `${contactLines.join("\n")}\n`,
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
      csvContent: `${tgLines.join("\n")}\n`,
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
      csvContent: `${zoneLines.join("\n")}\n`,
    });
  } else {
    // BTECH DMR-6X2 / AnyTone / RT Systems linked CPS CSVs
    const channelsCsv =
      spec.programmerType === "VENDOR_CPS" && spec.columnMappings && spec.columnMappings.length > 0
        ? exportCustomCpsCsv(prepared, spec)
        : exportRtSystemsCsv(prepared, spec);
    files.push({
      role: "channels",
      label: "Channels (BTECH / RT Systems CPS)",
      filename: `${stem}_channels.csv`,
      rowCount: prepared.length,
      csvContent: channelsCsv,
    });

    // Talkgroup Contacts CSV (deduplicated)
    const tgLines: string[] = [toCsvLine(["No.", "Radio ID", "Name", "Call Type", "Call Alert"])];
    artifacts.contacts.forEach((c, idx) => {
      tgLines.push(
        toCsvLine([
          idx + 1,
          c.id,
          csvSafeCell(c.name),
          c.callType === "Private" ? "Private Call" : "Group Call",
          "None",
        ]),
      );
    });
    files.push({
      role: "talkgroups",
      label: "Talkgroup Contacts",
      filename: `${stem}_talkgroups.csv`,
      rowCount: artifacts.contacts.length,
      csvContent: `${tgLines.join("\n")}\n`,
    });

    // Zones CSV
    const zoneLines: string[] = [
      toCsvLine([
        "No.",
        "Zone Name",
        "Zone Channel Member",
        "Zone Channel Member RX Frequency",
        "Zone Channel Member TX Frequency",
        "A Channel",
        "B Channel",
      ]),
    ];
    artifacts.zones.forEach((zone, idx) => {
      const rxFreqs = zone.channels.map((name) => {
        const ch = channelByName.get(name);
        return ch ? ch.rxFreq.toFixed(5) : "";
      });
      const txFreqs = zone.channels.map((name) => {
        const ch = channelByName.get(name);
        return ch ? ch.txFreq.toFixed(5) : "";
      });
      zoneLines.push(
        toCsvLine([
          idx + 1,
          csvSafeCell(zone.name),
          csvSafeCell(zone.channels.join("|")),
          rxFreqs.join("|"),
          txFreqs.join("|"),
          csvSafeCell(zone.channels[0] || ""),
          csvSafeCell(zone.channels[1] || zone.channels[0] || ""),
        ]),
      );
    });
    files.push({
      role: "zones",
      label: "Zones",
      filename: `${stem}_zones.csv`,
      rowCount: artifacts.zones.length,
      csvContent: `${zoneLines.join("\n")}\n`,
    });

    // RX Group Lists CSV
    const rxLines: string[] = [toCsvLine(["No.", "Group Name", "Contact"])];
    artifacts.rxGroupLists.forEach((grp, idx) => {
      rxLines.push(toCsvLine([idx + 1, csvSafeCell(grp.name), csvSafeCell(grp.contacts.join("|"))]));
    });
    files.push({
      role: "rx_groups",
      label: "RX Group Lists",
      filename: `${stem}_rx_groups.csv`,
      rowCount: artifacts.rxGroupLists.length,
      csvContent: `${rxLines.join("\n")}\n`,
    });
  }

  return {
    format,
    files,
    artifacts,
    summaryTableText: artifacts.summaryTableText,
  };
}

/**
 * Packages a linked DMR CPS export bundle and its resolution summary table into a single ZIP buffer.
 */
export async function createDmrCpsBundleZipBytes(bundle: DmrCpsExportBundle): Promise<Buffer> {
  const zip = new JSZip();
  for (const file of bundle.files) {
    zip.file(file.filename, file.csvContent);
  }
  if (bundle.summaryTableText) {
    zip.file("dmr_resolution_summary.txt", `${bundle.summaryTableText}\n`);
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
