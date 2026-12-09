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

import { csvSafeCell } from "../shared/sanitize";
import { CustomColumnMapping, RadioChannel, TargetRadioSpec } from "../shared/types";
import { NameCondenser } from "./condenser";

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
  const columns = spec.columns && spec.columns.length > 0 ? spec.columns : [...DEFAULT_RT_SYSTEMS_COLUMNS];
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

    const rowMap: Record<string, string | number> = {
      "Channel Number": ch.number,
      "Receive Frequency": ch.rxFreq.toFixed(5),
      "Transmit Frequency": ch.txFreq.toFixed(5),
      "Offset Frequency": ch.offset.toFixed(5),
      "Offset direction": offsetDir,
      "Operating Mode": isDv ? "DV" : ch.mode,
      "Show Name": "Yes",
      Name: ch.name,
      "Channel Name": ch.name,
      "Channel Type": chType,
      "Tone Mode": toneMode,
      CTCSS: ch.ctcss && ch.ctcss !== "None" ? ch.ctcss : "88.5",
      "Rx CTCSS": ch.rxCtcss && ch.rxCtcss !== "None" ? ch.rxCtcss : "88.5",
      "CTCSS / DCS Decode": ch.rxCtcss && ch.rxCtcss !== "None" ? ch.rxCtcss : "None",
      "CTCSS / DCS Encode": ch.ctcss && ch.ctcss !== "None" ? ch.ctcss : "None",
      DCS: ch.dcs && ch.dcs !== "None" ? ch.dcs : "023",
      "Rx DCS": ch.rxDcs && ch.rxDcs !== "None" ? ch.rxDcs : "023",
      "DCS Polarity": ch.dcsPolarity || "NN",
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
      "Contact Call Type": "Group Call",
      "Contact TG/DMR ID": ch.dmrId || "3100",
      "Radio ID": "1",
      "Color Code": ch.colorCode !== null ? ch.colorCode : 1,
      Slot: ch.timeSlot ? `Slot ${ch.timeSlot}` : "Slot 1",
      "Rx Group List": "None",
      "Tx Permit": "Always",
      "Scan List": "None",
      Squelch: "Normal",
      TOT: "180",
      "Standby Color": "Blue",
      "Rx Color": "Orange",
      "Tx Color": "Red",
      "Your Call Sign": isDv ? ch.urcall || "CQCQCQ" : "",
      "RPT1 Call Sign": isDv ? ch.rpt1Call || "" : "",
      "RPT2 Call Sign": isDv ? ch.rpt2Call || "" : "",
      "Digital Squelch": isDv ? (ch.dvCode && ch.dvCode > 0 ? "Code" : "Off") : "",
      "Digital Code": isDv ? String(ch.dvCode ?? 0) : "",
      Comment: csvSafeCell(ch.comment || ""),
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
  const columns = spec.columns && spec.columns.length > 0 ? spec.columns : [...DEFAULT_GENERIC_COLUMNS];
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
