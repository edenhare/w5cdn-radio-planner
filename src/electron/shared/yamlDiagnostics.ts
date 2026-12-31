/**
 * @file src/electron/shared/yamlDiagnostics.ts — Module src/electron/shared/yamlDiagnostics.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Strict YAML loader, clean YAML serializer, and human-friendly schema validators
 * for hand-edited Radio Profiles, Channel Templates, Recipes, Preferences, and Tokens.
 */

import fs from "node:fs";
import YAML from "yaml";
import { DEFAULT_DSTAR_PRESETS, formatDstarUrcall } from "./sanitize";
import {
  ApiTokens,
  CIR_EXPORT_FIELDS,
  ChannelTableColumnKey,
  ChannelTableColumnsConfig,
  ChirpExportMode,
  ChirpRadioProfile,
  CirExportFieldKey,
  CsvLineEnding,
  CustomColumnMapping,
  DEFAULT_PANEL_LAYOUT,
  DmrCallType,
  HotspotTalkgroupEntry,
  PresetTemplateFile,
  RadioPlannerRecipe,
  RecipeMode,
  TargetRadioSpec,
  TemplateChannelItem,
  UserPreferences,
  VALID_COCKPIT_THEMES,
  VALID_MONO_FONTS,
  VALID_UI_FONTS,
  sanitizePanelLayout,
} from "./types";

const VALID_CIR_FIELD_KEYS = new Set<string>(CIR_EXPORT_FIELDS.map((f) => f.key));

/**
 * Encapsulates YAML diagnostic error state, persistence, and domain operations.
 */
export class YamlDiagnosticError extends Error {
  filePath?: string;
  line?: number;
  column?: number;
  snippet?: string;
  suggestion?: string;
  issues: string[];

  constructor(opts: {
    message: string;
    filePath?: string;
    line?: number;
    column?: number;
    snippet?: string;
    suggestion?: string;
    issues?: string[];
  }) {
    super(opts.message);
    this.name = "YamlDiagnosticError";
    this.filePath = opts.filePath;
    this.line = opts.line;
    this.column = opts.column;
    this.snippet = opts.snippet;
    this.suggestion = opts.suggestion;
    this.issues = opts.issues ?? [];
  }

  /**
   * Formats report.
   */
  formatReport(): string {
    const lines: string[] = [];
    if (this.filePath) lines.push(`File: ${this.filePath}`);
    if (this.line !== undefined) {
      lines.push(`Location: Line ${this.line}${this.column !== undefined ? `, Column ${this.column}` : ""}`);
    }
    lines.push(`Error: ${this.message}`);
    if (this.issues.length > 0) {
      lines.push("Validation issues:");
      for (const issue of this.issues) {
        lines.push(`  - ${issue}`);
      }
    }
    if (this.snippet) {
      lines.push("Context:");
      lines.push(this.snippet);
    }
    if (this.suggestion) {
      lines.push(`Tip: ${this.suggestion}`);
    }
    return lines.join("\n");
  }

  /**
   * Handles to payload.
   */
  toPayload(): Record<string, unknown> {
    return {
      error: this.message,
      file: this.filePath ?? null,
      line: this.line ?? null,
      column: this.column ?? null,
      snippet: this.snippet ?? null,
      suggestion: this.suggestion ?? null,
      issues: this.issues,
      formatted: this.formatReport(),
    };
  }
}

/**
 * Builds line snippet.
 * @param text — text input parameter.
 * @param lineNumber — line number input parameter.
 * @param radius — radius input parameter.
 */
export function buildLineSnippet(text: string, lineNumber: number, radius = 2): string {
  const rows = text.replace(/\r\n/g, "\n").split("\n");
  const start = Math.max(0, lineNumber - 1 - radius);
  const end = Math.min(rows.length, lineNumber + radius);
  const out: string[] = [];
  for (let i = start; i < end; i++) {
    const marker = i + 1 === lineNumber ? ">> " : "   ";
    out.push(`${marker}${String(i + 1).padStart(3, " ")} | ${rows[i]}`);
  }
  return out.join("\n");
}

/**
 * Parses YAML text.
 * @param text — text input parameter.
 * @param filePath — file path input parameter.
 */
export function parseYamlText(text: string, filePath?: string): Record<string, unknown> {
  if (!text || !text.trim()) {
    throw new YamlDiagnosticError({
      message: "YAML content is empty.",
      filePath,
      suggestion: "Provide a valid YAML mapping (key: value pairs).",
    });
  }

  const doc = YAML.parseDocument(text, { prettyErrors: true });
  if (doc.errors.length > 0) {
    const first = doc.errors[0];
    const linePos = first.linePos?.[0];
    const line = linePos?.line;
    const column = linePos?.col;
    const rawMsg = first.message || "Invalid YAML syntax";
    let suggestion = "Check indentation (use spaces, never tabs) and make sure quotes/colons are balanced.";
    if (text.includes("\t")) {
      suggestion = "YAML does not allow tab characters for indentation. Replace tabs with 2 spaces.";
    }
    throw new YamlDiagnosticError({
      message: `YAML syntax error: ${rawMsg.split("\n")[0]}`,
      filePath,
      line,
      column,
      snippet: line ? buildLineSnippet(text, line) : undefined,
      suggestion,
    });
  }

  const parsed: unknown = doc.toJS();
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new YamlDiagnosticError({
      message: "Top-level YAML document must be a key-value mapping (object).",
      filePath,
      suggestion: "Start the file with named keys such as 'id:', 'name:', or 'mode:'.",
    });
  }
  return parsed as Record<string, unknown>;
}

/**
 * Loads YAML file.
 * @param filePath — file path input parameter.
 */
export function loadYamlFile(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) {
    throw new YamlDiagnosticError({
      message: `YAML file not found: ${filePath}`,
      filePath,
    });
  }
  const text = fs.readFileSync(filePath, "utf-8");
  return parseYamlText(text, filePath);
}

/**
 * Handles dump YAML text.
 * @param data — data input parameter.
 * @param headerComment — header comment input parameter.
 */
export function dumpYamlText(data: unknown, headerComment?: string): string {
  const body = YAML.stringify(data, {
    indent: 2,
    lineWidth: 120,
  });
  if (headerComment && headerComment.trim()) {
    const commented = headerComment
      .trim()
      .split("\n")
      .map((line) => (line.startsWith("#") ? line : `# ${line}`))
      .join("\n");
    return `${commented}\n\n${body}`;
  }
  return body;
}

/**
 * Handles as string.
 * @param v — v input parameter.
 * @param fallback — fallback input parameter.
 */
function asString(v: unknown, fallback = ""): string {
  if (v === null || v === undefined) return fallback;
  return String(v).trim();
}

/**
 * Handles as number.
 * @param v — v input parameter.
 */
function asNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * Handles as string array.
 * @param v — v input parameter.
 */
function asStringArray(v: unknown): string[] {
  if (Array.isArray(v)) {
    return v.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof v === "string") {
    return v
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Strictly validate a TargetRadioSpec object (used when loading or hand-importing radio YAML).
 */
export function validateRadioSpec(raw: Record<string, unknown>, sourceLabel?: string): TargetRadioSpec {
  const issues: string[] = [];

  const id = asString(raw.id);
  const brand = asString(raw.brand);
  const model = asString(raw.model);
  const description = asString(raw.description || `${brand} ${model}`.trim());

  if (!id) issues.push("Field 'id' is required (e.g. 'my_custom_radio').");
  else if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    issues.push("Field 'id' may only contain letters, numbers, underscores, and hyphens.");
  }
  if (!brand) issues.push("Field 'brand' is required (e.g. 'Baofeng', 'Yaesu', 'Icom').");
  if (!model) issues.push("Field 'model' is required (e.g. '5RM', 'FT-60R').");

  const startChannel = raw.startChannel !== undefined ? asNumber(raw.startChannel) : 1;
  if (startChannel === null || !Number.isInteger(startChannel) || startChannel < 0 || startChannel > 1000) {
    issues.push("Field 'startChannel' must be an integer between 0 and 1000.");
  }

  const maxChannels = raw.maxChannels !== undefined ? asNumber(raw.maxChannels) : 128;
  if (maxChannels === null || !Number.isInteger(maxChannels) || maxChannels < 1 || maxChannels > 100000) {
    issues.push("Field 'maxChannels' must be an integer between 1 and 100000.");
  }

  const maxNameLength = raw.maxNameLength !== undefined ? asNumber(raw.maxNameLength) : 10;
  if (maxNameLength === null || !Number.isInteger(maxNameLength) || maxNameLength < 1 || maxNameLength > 64) {
    issues.push("Field 'maxNameLength' must be an integer between 1 and 64.");
  }

  const allowDots = raw.allowDots !== undefined ? Boolean(raw.allowDots) : true;
  const allowSpaces = raw.allowSpaces !== undefined ? Boolean(raw.allowSpaces) : true;
  const allowedSpecialChars =
    typeof raw.allowedSpecialChars === "string" ? raw.allowedSpecialChars : " -_./#";

  const rawSupportedBands =
    raw.supportedBands !== undefined ? asStringArray(raw.supportedBands) : ["2m", "70cm"];
  const supportedBands: string[] = [];
  const seenBandKeys = new Set<string>();
  for (const b of rawSupportedBands) {
    const key = b.toLowerCase();
    if (!seenBandKeys.has(key)) {
      seenBandKeys.add(key);
      supportedBands.push(b);
    }
  }
  if (supportedBands.length === 0) {
    issues.push("Field 'supportedBands' must contain at least one band (e.g. ['2m', '70cm']).");
  }

  const supportedModes = raw.supportedModes !== undefined ? asStringArray(raw.supportedModes) : ["FM", "AM"];
  if (supportedModes.length === 0) {
    issues.push("Field 'supportedModes' must contain at least one mode (e.g. ['FM', 'AM']).");
  }

  const programmerType = asString(raw.programmerType || "RT_SYSTEMS").toUpperCase();
  const validProgrammers = new Set(["CHIRP", "RT_SYSTEMS", "VENDOR_CPS", "GENERIC_CSV"]);
  if (!validProgrammers.has(programmerType)) {
    issues.push(`Field 'programmerType' must be one of: CHIRP, RT_SYSTEMS, VENDOR_CPS, GENERIC_CSV (got '${programmerType}').`);
  }

  let csvLineEnding: CsvLineEnding | undefined;
  if (raw.csvLineEnding !== undefined && raw.csvLineEnding !== null && String(raw.csvLineEnding).trim() !== "") {
    const leRaw = asString(raw.csvLineEnding).toUpperCase();
    if (leRaw === "AUTO" || leRaw === "CRLF" || leRaw === "LF") {
      if (leRaw !== "AUTO") csvLineEnding = leRaw;
    } else {
      issues.push(`Field 'csvLineEnding' must be one of: AUTO, CRLF, LF (got '${leRaw}').`);
    }
  }

  const columns = raw.columns !== undefined ? asStringArray(raw.columns) : [];

  let columnMappings: CustomColumnMapping[] | undefined;
  if (raw.columnMappings !== undefined && raw.columnMappings !== null) {
    if (!Array.isArray(raw.columnMappings)) {
      issues.push("Field 'columnMappings' must be a YAML list of { header, source, defaultValue?, decimals?, valueMap? } objects.");
    } else {
      const parsedMappings: CustomColumnMapping[] = [];
      raw.columnMappings.forEach((entry, idx) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          issues.push(`columnMappings[${idx}] must be an object with 'header' and 'source'.`);
          return;
        }
        const m = entry as Record<string, unknown>;
        const header = asString(m.header);
        const source = asString(m.source);
        if (!header) {
          issues.push(`columnMappings[${idx}].header is required.`);
          return;
        }
        if (!VALID_CIR_FIELD_KEYS.has(source)) {
          issues.push(
            `columnMappings[${idx}].source '${source}' is invalid. Valid CIR fields: ${Array.from(VALID_CIR_FIELD_KEYS).join(", ")}.`,
          );
          return;
        }
        const item: CustomColumnMapping = {
          header,
          source: source as CirExportFieldKey,
        };
        if (m.defaultValue !== undefined && m.defaultValue !== null) {
          const dv = String(m.defaultValue);
          if (dv !== "") item.defaultValue = dv;
        }
        if (m.decimals !== undefined && m.decimals !== null && m.decimals !== "") {
          const dec = asNumber(m.decimals);
          if (dec === null || !Number.isInteger(dec) || dec < 0 || dec > 8) {
            issues.push(`columnMappings[${idx}].decimals must be an integer between 0 and 8.`);
          } else {
            item.decimals = dec;
          }
        }
        if (m.valueMap !== undefined && m.valueMap !== null) {
          if (typeof m.valueMap !== "object" || Array.isArray(m.valueMap)) {
            issues.push(`columnMappings[${idx}].valueMap must be a key-value mapping.`);
          } else {
            const vm: Record<string, string> = {};
            for (const [k, v] of Object.entries(m.valueMap as Record<string, unknown>)) {
              const cleanK = String(k).trim();
              if (cleanK) vm[cleanK] = String(v ?? "").trim();
            }
            if (Object.keys(vm).length > 0) item.valueMap = vm;
          }
        }
        parsedMappings.push(item);
      });
      if (parsedMappings.length > 0) {
        columnMappings = parsedMappings;
      }
    }
  }

  let bandMemoryBanks: Record<string, number> | undefined;
  if (raw.bandMemoryBanks !== undefined && raw.bandMemoryBanks !== null) {
    if (typeof raw.bandMemoryBanks !== "object" || Array.isArray(raw.bandMemoryBanks)) {
      issues.push("Field 'bandMemoryBanks' must be a mapping of band names to integer slot limits (e.g. { 2m: 99, 70cm: 99 }).");
    } else {
      const parsedBanks: Record<string, number> = {};
      for (const [bKey, bVal] of Object.entries(raw.bandMemoryBanks as Record<string, unknown>)) {
        const cleanBand = asString(bKey);
        const limit = asNumber(bVal);
        if (!cleanBand || limit === null || !Number.isInteger(limit) || limit < 1 || limit > 100000) {
          issues.push(`bandMemoryBanks['${bKey}'] must be an integer between 1 and 100000.`);
        } else {
          parsedBanks[cleanBand] = limit;
        }
      }
      if (Object.keys(parsedBanks).length > 0) {
        bandMemoryBanks = parsedBanks;
      }
    }
  }

  if (issues.length > 0) {
    throw new YamlDiagnosticError({
      message: "Radio profile YAML failed schema validation.",
      filePath: sourceLabel,
      issues,
      suggestion: "Export an existing radio profile YAML to see a valid template, then re-import.",
    });
  }

  const validated: TargetRadioSpec = {
    id,
    brand,
    model,
    description: description || `${brand} ${model}`.trim(),
    startChannel: startChannel ?? 1,
    maxChannels: maxChannels ?? 128,
    maxNameLength: maxNameLength ?? 10,
    allowDots,
    allowSpaces,
    allowedSpecialChars,
    supportedBands,
    supportedModes,
    programmerType,
    ...(csvLineEnding ? { csvLineEnding } : {}),
    columns,
  };
  if (columnMappings && columnMappings.length > 0) {
    validated.columnMappings = columnMappings;
  }
  if (bandMemoryBanks && Object.keys(bandMemoryBanks).length > 0) {
    validated.bandMemoryBanks = bandMemoryBanks;
  }
  if (raw.chirp && typeof raw.chirp === "object" && !Array.isArray(raw.chirp)) {
    const rawChirp = raw.chirp as Record<string, unknown>;
    const parsedChirp: ChirpRadioProfile = {};
    if (rawChirp.powerLevels && typeof rawChirp.powerLevels === "object" && !Array.isArray(rawChirp.powerLevels)) {
      const pMap: Partial<Record<"High" | "Mid" | "Low", string>> = {};
      for (const [k, v] of Object.entries(rawChirp.powerLevels as Record<string, unknown>)) {
        const cleanV = asString(v);
        if (!cleanV) continue;
        const low = k.trim().toLowerCase();
        if (low === "high") pMap.High = cleanV;
        else if (low === "mid" || low === "medium" || low === "med") pMap.Mid = cleanV;
        else if (low === "low") pMap.Low = cleanV;
      }
      if (Object.keys(pMap).length > 0) parsedChirp.powerLevels = pMap;
    }
    if (rawChirp.tuningSteps !== undefined) {
      const steps = asStringArray(rawChirp.tuningSteps);
      if (steps.length > 0) parsedChirp.tuningSteps = steps;
    }
    if (
      rawChirp.defaultStepByBand &&
      typeof rawChirp.defaultStepByBand === "object" &&
      !Array.isArray(rawChirp.defaultStepByBand)
    ) {
      const bandSteps: Record<string, string> = {};
      for (const [bKey, sVal] of Object.entries(rawChirp.defaultStepByBand as Record<string, unknown>)) {
        const cleanB = asString(bKey);
        const cleanS = asString(sVal);
        if (cleanB && cleanS) bandSteps[cleanB] = cleanS;
      }
      if (Object.keys(bandSteps).length > 0) parsedChirp.defaultStepByBand = bandSteps;
    }
    if (rawChirp.validModes !== undefined) {
      const modes = asStringArray(rawChirp.validModes).map((m) => m.toUpperCase());
      if (modes.length > 0) parsedChirp.validModes = modes;
    }
    if (rawChirp.rxOnlyDuplexOff !== undefined) {
      parsedChirp.rxOnlyDuplexOff = Boolean(rawChirp.rxOnlyDuplexOff);
    }
    if (rawChirp.supportsOddSplit !== undefined) {
      parsedChirp.supportsOddSplit = Boolean(rawChirp.supportsOddSplit);
    }
    if (rawChirp.includeDstarColumns !== undefined) {
      parsedChirp.includeDstarColumns = Boolean(rawChirp.includeDstarColumns);
    }
    const maxCmt = asNumber(rawChirp.maxCommentLength);
    if (maxCmt !== null && maxCmt >= 1 && maxCmt <= 500) {
      parsedChirp.maxCommentLength = Math.round(maxCmt);
    }
    if (Object.keys(parsedChirp).length > 0) {
      validated.chirp = parsedChirp;
    }
  }
  if (raw.dmr && typeof raw.dmr === "object" && !Array.isArray(raw.dmr)) {
    const rawDmr = raw.dmr as Record<string, unknown>;
    const parsedDmr: NonNullable<TargetRadioSpec["dmr"]> = {};
    if (rawDmr.limits && typeof rawDmr.limits === "object" && !Array.isArray(rawDmr.limits)) {
      const lim = rawDmr.limits as Record<string, unknown>;
      const maxZoneNameLen = asNumber(lim.max_zone_name_len ?? lim.maxZoneNameLen);
      const maxChPerZone = asNumber(lim.max_channels_per_zone ?? lim.maxChannelsPerZone);
      const parsedLimits: { max_zone_name_len?: number; max_channels_per_zone?: number } = {};
      if (maxZoneNameLen !== null && maxZoneNameLen >= 4 && maxZoneNameLen <= 64) {
        parsedLimits.max_zone_name_len = Math.round(maxZoneNameLen);
      }
      if (maxChPerZone !== null && maxChPerZone >= 1 && maxChPerZone <= 4000) {
        parsedLimits.max_channels_per_zone = Math.round(maxChPerZone);
      }
      if (Object.keys(parsedLimits).length > 0) {
        parsedDmr.limits = parsedLimits;
      }
    }
    const rawCpsFiles = rawDmr.cpsFiles ?? rawDmr.cps_files;
    if (rawCpsFiles && typeof rawCpsFiles === "object" && !Array.isArray(rawCpsFiles)) {
      const cpsObj = rawCpsFiles as Record<string, unknown>;
      const allowedKeys = [
        "radio_id",
        "talkgroups",
        "rx_groups",
        "channel",
        "zones",
        "scan_list",
        "analog_address",
        "digital_address",
      ] as const;
      const parsedCps: NonNullable<NonNullable<TargetRadioSpec["dmr"]>["cpsFiles"]> = {};
      for (const key of allowedKeys) {
        const entry = cpsObj[key];
        if (entry && typeof entry === "object" && !Array.isArray(entry)) {
          const eObj = entry as Record<string, unknown>;
          const cols = Array.isArray(eObj.columns)
            ? eObj.columns
                .filter((c) => c !== null && c !== undefined && String(c).trim() !== "")
                .map((c) => String(c))
            : [];
          if (cols.length > 0) {
            const fname = asString(eObj.filename);
            parsedCps[key] = fname ? { filename: fname, columns: cols } : { columns: cols };
          }
        }
      }
      if (Object.keys(parsedCps).length > 0) {
        parsedDmr.cpsFiles = parsedCps;
      }
    }
    if (Object.keys(parsedDmr).length > 0) {
      validated.dmr = parsedDmr;
    }
  }
  return validated;
}

/**
 * Parses legacy raw CSV.
 * @param rawCsv — raw CSV input parameter.
 */
function parseLegacyRawCsv(rawCsv: string): TemplateChannelItem[] {
  const lines = rawCsv.trim().split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  const out: TemplateChannelItem[] = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = lines[i].split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = vals[idx] ?? "";
    });
    const name = row["Name"] || row["Channel Name"] || "CH";
    const rxStr = row["RX Frequency"] || row["Frequency"] || row["Receive Frequency"] || "146.520";
    const txStr = row["TX Frequency"] || row["Transmit Frequency"] || rxStr;
    const rx = Number(rxStr);
    const tx = Number(txStr);
    if (!Number.isFinite(rx) || !Number.isFinite(tx)) continue;
    const rawMode = row["Mode"] || row["Operating Mode"] || "";
    const chType = (row["Channel Type"] || "").trim().toLowerCase();
    const mode = rawMode || (chType.includes("digital") ? "DMR" : "FM");
    const isDmr = mode.toUpperCase() === "DMR" || chType.includes("digital");
    const ccRaw = row["Color Code"] || row["CC"] || row["TX ColorCode"] || "";
    const ccNum = ccRaw !== "" ? asNumber(ccRaw) : null;
    const tsRaw = (row["Time Slot"] || row["Slot"] || row["TS"] || "").replace(/[^\d]/g, "");
    const tsNum = tsRaw ? asNumber(tsRaw) : null;
    const dmrIdVal = (row["Talkgroup"] || row["TG"] || row["DMR ID"] || row["Contact TG/DMR ID"] || "").trim();
    const contactVal = (row["Contact"] || row["Talkgroup Name"] || "").trim();
    const callTypeRaw = (row["Call Type"] || row["Contact Call Type"] || "").trim().toLowerCase();
    const dmrCallType: DmrCallType | null = callTypeRaw.includes("private")
      ? "Private"
      : callTypeRaw.includes("group")
        ? "Group"
        : null;
    const rxGroupList = (row["RX Group List"] || row["Rx Group List"] || "").trim();
    const zoneName = (row["Zone"] || row["Zone Name"] || row["Bank"] || "").trim();
    const dmrRepeaterId = (row["DMR Repeater ID"] || row["Repeater ID"] || "").trim();
    const callsign = (row["Callsign"] || "").trim().toUpperCase();
    const bw = (row["Bandwidth"] || row["Band Width"] || "").trim() || (isDmr ? "12.5KHz" : "25KHz");
    const item: TemplateChannelItem = {
      name,
      rxFreq: rx,
      txFreq: tx,
      offset: Math.abs(rx - tx),
      offsetDir: Math.abs(rx - tx) > 1e-5 ? (tx > rx ? "+" : "-") : "off",
      mode: isDmr && !rawMode ? "DMR" : mode,
      power: row["Power"] || row["Tx Power"] || "High",
      toneMode: "None",
      ctcss: "None",
      rxCtcss: "None",
      dcs: "None",
      rxDcs: "None",
      dcsPolarity: "NN",
      bandwidth: bw,
      specialType: null,
      comment: row["Comment"] || "",
    };
    if (callsign) item.callsign = callsign;
    if (isDmr && ccNum !== null && ccNum >= 0 && ccNum <= 15) item.colorCode = Math.round(ccNum);
    if (isDmr && (tsNum === 1 || tsNum === 2)) item.timeSlot = tsNum;
    if (isDmr && dmrIdVal) item.dmrId = dmrIdVal;
    if (isDmr && contactVal) item.contact = contactVal;
    if (isDmr && dmrCallType) item.dmrCallType = dmrCallType;
    if (isDmr && dmrRepeaterId) item.dmrRepeaterId = dmrRepeaterId;
    if (isDmr && rxGroupList && rxGroupList.toLowerCase() !== "none") item.rxGroupList = rxGroupList;
    if (zoneName) item.zoneName = zoneName;
    out.push(item);
  }
  return out;
}

/**
 * Strictly validate a PresetTemplateFile object (used for built-in, user, and hand-edited YAML import).
 */
export function validateTemplateFile(raw: Record<string, unknown>, sourceLabel?: string): PresetTemplateFile {
  const issues: string[] = [];

  const id = asString(raw.id);
  const name = asString(raw.name);
  const description = asString(raw.description);
  const tagText = asString(raw.tagText || "PRESET") || "PRESET";
  const tagColorHex = asString(raw.tagColorHex || "#00BCD4") || "#00BCD4";
  const fileName = raw.fileName ? asString(raw.fileName) : null;
  const rawCsvContent = typeof raw.rawCsvContent === "string" ? raw.rawCsvContent : null;

  if (!id) issues.push("Field 'id' is required (e.g. 'local_ares_nets').");
  if (!name) issues.push("Field 'name' is required (e.g. 'Local ARES Nets').");
  if (tagColorHex && !/^#[0-9a-fA-F]{3,8}$/.test(tagColorHex)) {
    issues.push(`Field 'tagColorHex' must be a hex color like '#00BCD4' (got '${tagColorHex}').`);
  }

  const channels: TemplateChannelItem[] = [];
  if (Array.isArray(raw.channels)) {
    raw.channels.forEach((entry, idx) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        issues.push(`channels[${idx}] must be an object with 'name' and 'rxFreq'.`);
        return;
      }
      const ch = entry as Record<string, unknown>;
      const chName = asString(ch.name);
      const rxFreq = asNumber(ch.rxFreq);
      if (!chName) issues.push(`channels[${idx}].name is required.`);
      if (rxFreq === null || rxFreq <= 0 || rxFreq > 3000) {
        issues.push(`channels[${idx}].rxFreq must be a positive frequency in MHz (got '${String(ch.rxFreq)}').`);
        return;
      }
      const txFreq = ch.txFreq !== undefined && ch.txFreq !== null ? asNumber(ch.txFreq) : null;
      if (ch.txFreq !== undefined && ch.txFreq !== null && (txFreq === null || txFreq <= 0 || txFreq > 3000)) {
        issues.push(`channels[${idx}].txFreq must be a valid frequency in MHz.`);
      }
      const offset = ch.offset !== undefined && ch.offset !== null ? asNumber(ch.offset) : null;
      const offsetDir = asString(ch.offsetDir || "off") || "off";
      if (!["+", "-", "off", ""].includes(offsetDir)) {
        issues.push(`channels[${idx}].offsetDir must be '+', '-', or 'off' (got '${offsetDir}').`);
      }

      const callsign = ch.callsign !== undefined && ch.callsign !== null ? asString(ch.callsign).toUpperCase() : "";
      const city = ch.city !== undefined && ch.city !== null ? asString(ch.city) : "";
      const state = ch.state !== undefined && ch.state !== null ? asString(ch.state).toUpperCase() : "";
      const lat = ch.lat !== undefined && ch.lat !== null ? asNumber(ch.lat) : null;
      const lon = ch.lon !== undefined && ch.lon !== null ? asNumber(ch.lon) : null;
      if (lat !== null && (lat < -90 || lat > 90)) {
        issues.push(`channels[${idx}].lat must be between -90 and 90.`);
      }
      if (lon !== null && (lon < -180 || lon > 180)) {
        issues.push(`channels[${idx}].lon must be between -180 and 180.`);
      }
      const colorCode = ch.colorCode !== undefined && ch.colorCode !== null ? asNumber(ch.colorCode) : null;
      if (colorCode !== null && (!Number.isFinite(colorCode) || colorCode < 0 || colorCode > 15)) {
        issues.push(`channels[${idx}].colorCode must be an integer between 0 and 15 (got '${String(ch.colorCode)}').`);
      }
      const timeSlot = ch.timeSlot !== undefined && ch.timeSlot !== null ? asNumber(ch.timeSlot) : null;
      if (timeSlot !== null && Math.round(timeSlot) !== 1 && Math.round(timeSlot) !== 2) {
        issues.push(`channels[${idx}].timeSlot must be 1 or 2 (got '${String(ch.timeSlot)}').`);
      }
      const dmrId = ch.dmrId !== undefined && ch.dmrId !== null ? asString(ch.dmrId) : "";
      const contact = ch.contact !== undefined && ch.contact !== null ? asString(ch.contact) : "";
      const dmrRepeaterId =
        ch.dmrRepeaterId !== undefined && ch.dmrRepeaterId !== null ? asString(ch.dmrRepeaterId) : "";
      const rawCallType = ch.dmrCallType !== undefined && ch.dmrCallType !== null ? asString(ch.dmrCallType) : "";
      const dmrCallType: DmrCallType | null = rawCallType
        ? rawCallType.toLowerCase().startsWith("priv")
          ? "Private"
          : rawCallType.toLowerCase().startsWith("grp") || rawCallType.toLowerCase().startsWith("group")
            ? "Group"
            : null
        : null;
      if (rawCallType && !dmrCallType) {
        issues.push(`channels[${idx}].dmrCallType must be 'Group' or 'Private' (got '${rawCallType}').`);
      }
      const dmrNetwork = ch.dmrNetwork !== undefined && ch.dmrNetwork !== null ? asString(ch.dmrNetwork) : "";
      const rxGroupList = ch.rxGroupList !== undefined && ch.rxGroupList !== null ? asString(ch.rxGroupList) : "";
      const zoneName = ch.zoneName !== undefined && ch.zoneName !== null ? asString(ch.zoneName) : "";
      const urcall =
        ch.urcall !== undefined && ch.urcall !== null && String(ch.urcall).trim()
          ? String(ch.urcall).toUpperCase().slice(0, 8)
          : null;
      const rpt1Call =
        ch.rpt1Call !== undefined && ch.rpt1Call !== null && String(ch.rpt1Call).trim()
          ? String(ch.rpt1Call).toUpperCase().slice(0, 8)
          : null;
      const rpt2Call =
        ch.rpt2Call !== undefined && ch.rpt2Call !== null && String(ch.rpt2Call).trim()
          ? String(ch.rpt2Call).toUpperCase().slice(0, 8)
          : null;
      const dvSquelch = ch.dvSquelch !== undefined && ch.dvSquelch !== null ? asString(ch.dvSquelch) : "";
      const dvCode = asNumber(ch.dvCode);

      const modeVal = asString(ch.mode || "FM") || "FM";
      const modeUp = modeVal.toUpperCase();
      const defaultBw = modeUp === "DMR" || modeUp === "NFM" ? "12.5KHz" : "25KHz";

      const tplItem: TemplateChannelItem = {
        name: chName || `CH ${idx + 1}`,
        rxFreq,
        txFreq,
        offset,
        offsetDir: offsetDir || "off",
        mode: modeVal,
        power: asString(ch.power || "High") || "High",
        toneMode: asString(ch.toneMode || "None") || "None",
        ctcss: asString(ch.ctcss || "None") || "None",
        rxCtcss: asString(ch.rxCtcss || "None") || "None",
        dcs: asString(ch.dcs || "None") || "None",
        rxDcs: asString(ch.rxDcs || "None") || "None",
        dcsPolarity: asString(ch.dcsPolarity || "NN") || "NN",
        bandwidth: asString(ch.bandwidth || defaultBw) || defaultBw,
        specialType: ch.specialType ? asString(ch.specialType) : null,
        comment: asString(ch.comment),
      };
      if (callsign) tplItem.callsign = callsign;
      if (city) tplItem.city = city;
      if (state) tplItem.state = state;
      if (lat !== null && lon !== null) {
        tplItem.lat = lat;
        tplItem.lon = lon;
      }
      if (colorCode !== null && colorCode >= 0 && colorCode <= 15) tplItem.colorCode = Math.round(colorCode);
      if (timeSlot !== null && (Math.round(timeSlot) === 1 || Math.round(timeSlot) === 2)) {
        tplItem.timeSlot = Math.round(timeSlot);
      }
      if (dmrId) tplItem.dmrId = dmrId;
      if (contact) tplItem.contact = contact;
      if (dmrRepeaterId) tplItem.dmrRepeaterId = dmrRepeaterId;
      if (dmrCallType) tplItem.dmrCallType = dmrCallType;
      if (dmrNetwork) tplItem.dmrNetwork = dmrNetwork;
      if (rxGroupList) tplItem.rxGroupList = rxGroupList;
      if (zoneName) tplItem.zoneName = zoneName;
      if (urcall) tplItem.urcall = urcall;
      if (rpt1Call) tplItem.rpt1Call = rpt1Call;
      if (rpt2Call) tplItem.rpt2Call = rpt2Call;
      if (dvSquelch) tplItem.dvSquelch = dvSquelch;
      if (dvCode !== null) tplItem.dvCode = Math.max(0, Math.min(99, Math.round(dvCode)));

      channels.push(tplItem);
    });
  } else if (rawCsvContent) {
    channels.push(...parseLegacyRawCsv(rawCsvContent));
  } else if (raw.channels !== undefined) {
    issues.push("Field 'channels' must be a YAML list of channel entries.");
  }

  if (issues.length > 0) {
    throw new YamlDiagnosticError({
      message: "Template YAML failed schema validation.",
      filePath: sourceLabel,
      issues,
      suggestion: "Export an existing template YAML to see the exact schema, then re-import.",
    });
  }

  return {
    id,
    name,
    description,
    tagText,
    tagColorHex,
    channels,
    fileName,
    rawCsvContent,
  };
}

const VALID_RECIPE_MODES = new Set<RecipeMode>([
  "ROUTE_CORRIDOR",
  "PROXIMITY_SEARCH",
  "AVIATION_PLANNER",
  "PRESET_TEMPLATES",
]);

/**
 * Strictly validate a RadioPlannerRecipe object (for saved recipes & hand-edited YAML import).
 */
export function validateRecipe(raw: Record<string, unknown>, sourceLabel?: string): RadioPlannerRecipe {
  const issues: string[] = [];

  const modeRaw = asString(raw.mode).toUpperCase() as RecipeMode;
  if (!VALID_RECIPE_MODES.has(modeRaw)) {
    issues.push(
      `Field 'mode' must be one of ROUTE_CORRIDOR, PROXIMITY_SEARCH, AVIATION_PLANNER, PRESET_TEMPLATES (got '${asString(raw.mode)}').`,
    );
  }

  const version = asString(raw.version || "1.0") || "1.0";
  const name = asString(raw.name || "RadioPlanner-Run") || "RadioPlanner-Run";
  const description = asString(raw.description);

  let corridor = null;
  if (raw.corridor && typeof raw.corridor === "object" && !Array.isArray(raw.corridor)) {
    const c = raw.corridor as Record<string, unknown>;
    const waypoints = asStringArray(c.waypoints);
    const width = c.corridor_width_miles !== undefined ? asNumber(c.corridor_width_miles) : 25.0;
    const rawCorrGrouping = asString(c.zone_grouping ?? c.zoneGrouping).toUpperCase();
    const corr_zone_grouping: "BY_CITY" | "BY_ROUTE_AND_CITY" | "NONE" | undefined =
      rawCorrGrouping === "BY_ROUTE_AND_CITY" || rawCorrGrouping === "BOTH" || rawCorrGrouping === "ROUTE_AND_CITY"
        ? "BY_ROUTE_AND_CITY"
        : rawCorrGrouping === "BY_CITY" || rawCorrGrouping === "BY_LOCATION" || rawCorrGrouping === "CITY"
          ? "BY_CITY"
          : rawCorrGrouping === "NONE" || rawCorrGrouping === "OFF"
            ? "NONE"
            : undefined;
    if (width === null || width <= 0) {
      issues.push("Field 'corridor.corridor_width_miles' must be > 0.");
    }
    if (waypoints.length < 2) {
      issues.push("Field 'corridor.waypoints' must contain at least 2 waypoints.");
    }
    corridor = {
      waypoints,
      corridor_width_miles: width ?? 25.0,
      ...(corr_zone_grouping ? { zone_grouping: corr_zone_grouping } : {}),
    };
  }

  let proximity = null;
  if (raw.proximity && typeof raw.proximity === "object" && !Array.isArray(raw.proximity)) {
    const p = raw.proximity as Record<string, unknown>;
    const center = asString(p.center_location);
    const radius = p.radius_miles !== undefined ? asNumber(p.radius_miles) : 50.0;
    const rawGrouping = asString(p.zone_grouping ?? p.zoneGrouping).toUpperCase();
    const zone_grouping:
      | "BY_RING_AND_CITY_SPLIT_DMR"
      | "BY_RING_AND_CITY"
      | "BY_CITY_SPLIT_DMR"
      | "BY_CITY"
      | "BY_RING"
      | undefined =
      rawGrouping === "BY_RING_AND_CITY_SPLIT_DMR" || rawGrouping === "RING_AND_CITY_SPLIT_DMR"
        ? "BY_RING_AND_CITY_SPLIT_DMR"
        : rawGrouping === "BY_CITY_SPLIT_DMR" || rawGrouping === "CITY_SPLIT_DMR"
          ? "BY_CITY_SPLIT_DMR"
          : rawGrouping === "BY_RING_AND_CITY" || rawGrouping === "BOTH" || rawGrouping === "RING_AND_CITY"
            ? "BY_RING_AND_CITY"
            : rawGrouping === "BY_CITY" || rawGrouping === "BY_LOCATION" || rawGrouping === "CITY"
              ? "BY_CITY"
              : rawGrouping === "BY_RING" || rawGrouping === "RING"
                ? "BY_RING"
                : undefined;
    if (!center) issues.push("Field 'proximity.center_location' is required.");
    if (radius === null || radius <= 0) issues.push("Field 'proximity.radius_miles' must be > 0.");
    proximity = {
      center_location: center,
      radius_miles: radius ?? 50.0,
      ...(zone_grouping ? { zone_grouping } : {}),
    };
  }

  let aviation = null;
  if (raw.aviation && typeof raw.aviation === "object" && !Array.isArray(raw.aviation)) {
    const a = raw.aviation as Record<string, unknown>;
    const center = asString(a.center_location);
    const radius = a.radius_miles !== undefined ? asNumber(a.radius_miles) : 35.0;
    if (!center) issues.push("Field 'aviation.center_location' is required.");
    if (radius === null || radius <= 0) issues.push("Field 'aviation.radius_miles' must be > 0.");
    aviation = { center_location: center, radius_miles: radius ?? 35.0 };
  }

  if (modeRaw === "ROUTE_CORRIDOR" && (!corridor || corridor.waypoints.length < 2)) {
    issues.push("ROUTE_CORRIDOR requires a 'corridor' section with at least 2 waypoints.");
  } else if (modeRaw === "PROXIMITY_SEARCH" && (!proximity || !proximity.center_location)) {
    issues.push("PROXIMITY_SEARCH requires a 'proximity' section with 'center_location'.");
  } else if (modeRaw === "AVIATION_PLANNER" && (!aviation || !aviation.center_location)) {
    issues.push("AVIATION_PLANNER requires an 'aviation' section with 'center_location'.");
  }

  const rtRaw =
    raw.radio_target && typeof raw.radio_target === "object" && !Array.isArray(raw.radio_target)
      ? (raw.radio_target as Record<string, unknown>)
      : {};
  const radio_target = {
    radio_id: rtRaw.radio_id ? asString(rtRaw.radio_id) : null,
    programmer_format: rtRaw.programmer_format ? asString(rtRaw.programmer_format) : null,
    include_simplex: rtRaw.include_simplex !== undefined ? Boolean(rtRaw.include_simplex) : true,
    bands: rtRaw.bands !== undefined ? asStringArray(rtRaw.bands) : ["2m", "70cm", "WX"],
    modes: rtRaw.modes !== undefined ? asStringArray(rtRaw.modes) : ["FM", "AM"],
    repeater_access: rtRaw.repeater_access !== undefined ? asStringArray(rtRaw.repeater_access) : ["OPEN"],
    naming_format: asString(rtRaw.naming_format || "CITY_FREQ") || "CITY_FREQ",
  };

  const sequence_order =
    raw.sequence_order !== undefined
      ? asStringArray(raw.sequence_order)
      : ["TEMPLATE:builtin_calling_channels", "ROUTE_PLAN", "TEMPLATE:builtin_noaa_wx_channels"];

  const expRaw =
    raw.export && typeof raw.export === "object" && !Array.isArray(raw.export)
      ? (raw.export as Record<string, unknown>)
      : {};
  const expCfg = {
    output_dir: asString(expRaw.output_dir || "./exports") || "./exports",
    filename_pattern: expRaw.filename_pattern ? asString(expRaw.filename_pattern) : null,
  };

  if (issues.length > 0) {
    throw new YamlDiagnosticError({
      message: "Recipe YAML failed schema validation.",
      filePath: sourceLabel,
      issues,
      suggestion: "Verify that 'mode' and its matching section (corridor / proximity / aviation) are valid.",
    });
  }

  const dmrZoneRaw = asString(raw.dmr_zone ?? raw.dmrZone);
  return {
    version,
    mode: modeRaw,
    name,
    description,
    corridor,
    proximity,
    aviation,
    radio_target,
    sequence_order,
    export: expCfg,
    ...(dmrZoneRaw ? { dmr_zone: dmrZoneRaw } : {}),
  };
}

export const DEFAULT_CHANNEL_TABLE_COLUMNS: ChannelTableColumnsConfig = {
  slot: { visible: true, width: 58 },
  badges: { visible: true, width: 132 },
  lcd: { visible: true, width: 158 },
  call: { visible: true, width: 96 },
  rx: { visible: true, width: 104 },
  tx: { visible: true, width: 104 },
  dup: { visible: true, width: 102 },
  tone: { visible: true, width: 132 },
  power: { visible: false, width: 72 },
  zone: { visible: false, width: 132 },
  loc: { visible: true, width: 220 },
};

/**
 * Validates and clamps user-configured channel table column visibility and widths.
 */
export function sanitizeChannelTableColumns(raw: unknown): ChannelTableColumnsConfig {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = {} as ChannelTableColumnsConfig;
  for (const key of Object.keys(DEFAULT_CHANNEL_TABLE_COLUMNS) as ChannelTableColumnKey[]) {
    const def = DEFAULT_CHANNEL_TABLE_COLUMNS[key];
    const item = src[key] && typeof src[key] === "object" && !Array.isArray(src[key])
      ? (src[key] as Record<string, unknown>)
      : {};
    const visible = typeof item.visible === "boolean" ? item.visible : def.visible;
    const wNum = asNumber(item.width);
    const width = wNum !== null ? Math.max(44, Math.min(600, Math.round(wNum))) : def.width;
    out[key] = { visible, width };
  }
  if (!(Object.keys(out) as ChannelTableColumnKey[]).some((k) => out[k].visible)) {
    out.lcd.visible = true;
    out.rx.visible = true;
  }
  return out;
}

/**
 * Handles default user preferences.
 */
export function sanitizeHotspotTalkgroups(rawList: unknown): HotspotTalkgroupEntry[] {
  const out: HotspotTalkgroupEntry[] = [];
  if (!Array.isArray(rawList)) return out;
  const seen = new Set<string>();
  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const tgNum = asNumber(obj.tg ?? obj.id ?? obj.tgId);
    if (tgNum === null || tgNum < 1 || tgNum > 16777215) continue;
    const tg = Math.round(tgNum);
    const name = asString(obj.name ?? obj.label).slice(0, 48) || `TG ${tg}`;
    const network = asString(obj.network).slice(0, 32) || "BrandMeister";
    const tsNum = asNumber(obj.ts ?? obj.timeslot ?? obj.timeSlot);
    const ts: 1 | 2 = tsNum === 1 ? 1 : 2;
    const ctRaw = asString(obj.call_type ?? obj.callType).toLowerCase();
    const call_type: DmrCallType = ctRaw === "private" ? "Private" : "Group";
    const enabled = obj.enabled !== false;
    const dedupeKey = `${tg}|${network.toLowerCase()}|${call_type}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({ tg, name, network, ts, call_type, enabled });
  }
  return out;
}

export function defaultUserPreferences(): UserPreferences {
  return {
    callsign: "N0CALL",
    operatorName: "Radio Operator",
    operatorQth: "TYLER, TX",
    homeGrid: "EM22",
    homeCounty: "Smith",
    homeState: "TX",
    lookupCacheTtlDays: 30,
    primaryDmrId: null,
    distanceUnit: "MILES",
    language: "ENGLISH",
    defaultRadioId: null,
    colorTheme: "shack-dark",
    fontFamily: "system",
    monoFont: "cascadia",
    fontSize: "MEDIUM",
    uiFontSize: 14,
    lcdFontSize: 15,
    panelLayout: sanitizePanelLayout(DEFAULT_PANEL_LAYOUT),
    channelNamingFormat: "CITY_FREQ",
    repeaterAccess: ["OPEN"],
    repeaterMaxAgeDays: 30,
    defaultCorridorWidthMiles: 25,
    defaultProximityRadiusMiles: 50,
    lastProximityLocation: "",
    defaultDmrTalkgroups: "Local 9=9:2,Parrot=9990:2,Statewide=3148:1,USA Nationwide=3100:1,TAC 310=310:1",
    autoExpandDmr: false,
    autoIncludeHotspot: false,
    dmrOverridesFile: "dmr_overrides.yaml",
    dmrZoneStrategy: "per_repeater",
    dmrDefaultZoneName: "DMR Route",
    dmrZoneNameTemplate: "{callsign} {freq}",
    hotspotDmrId: null,
    bmHotspotDmrId: null,
    tgifHotspotDmrId: null,
    hotspotZoneName: "My Hotspot",
    hotspotCallsign: "",
    hotspotNetwork: "BRANDMEISTER",
    hotspotFreqMhz: 438.8,
    hotspotRxFreqMhz: 438.8,
    hotspotTxFreqMhz: 438.8,
    hotspotMode: "simplex",
    hotspotPower: "Low",
    hotspotColorCode: 1,
    hotspotNetworkPrefixes: {},
    hotspotTalkgroups: [],
    defaultDstarUrcall: "CQCQCQ",
    defaultDstarRpt2Mode: "GATEWAY",
    defaultDstarDigitalSquelch: "Off",
    defaultDstarDvCode: 0,
    defaultDstarPresets: DEFAULT_DSTAR_PRESETS,
    defaultExportsDir: "",
    csvLineEnding: "AUTO",
    chirpExportMode: "DEVICE_SPECIFIC",
    cacheDir: "",
    channelTableColumns: sanitizeChannelTableColumns(DEFAULT_CHANNEL_TABLE_COLUMNS),
    updateCheckIntervalHours: 4,
    webPort: 8000,
  };
}

/**
 * Handles normalize user preferences.
 * @param raw — raw input parameter.
 */
export function normalizeUserPreferences(raw: Record<string, unknown>): UserPreferences {
  const base = defaultUserPreferences();

  const callsignRaw = asString(raw.callsign ?? base.callsign).toUpperCase();
  const callsign = callsignRaw || "N0CALL";

  const operatorName = asString(raw.operatorName ?? base.operatorName) || "Radio Operator";
  const primaryDmrId = raw.primaryDmrId ? asString(raw.primaryDmrId) : null;

  const distLow = asString(raw.distanceUnit ?? base.distanceUnit).toLowerCase();
  const distanceUnit = ["k", "km", "kilometers", "kilometer"].includes(distLow) ? "KILOMETERS" : "MILES";

  const langMap: Record<string, string> = {
    "1": "ENGLISH",
    "2": "SPANISH",
    "3": "FRENCH",
    "4": "GERMAN",
    ENGLISH: "ENGLISH",
    SPANISH: "SPANISH",
    FRENCH: "FRENCH",
    GERMAN: "GERMAN",
  };
  const language = langMap[asString(raw.language ?? base.language).toUpperCase()] ?? "ENGLISH";

  const defaultRadioId = raw.defaultRadioId ? asString(raw.defaultRadioId) : null;

  const themeRaw = asString(raw.colorTheme ?? base.colorTheme);
  const themeNumMap: Record<string, string> = { "1": "DARK", "2": "LIGHT", "3": "HIGH_CONTRAST" };
  let colorTheme = "shack-dark";
  if (themeRaw in themeNumMap) {
    colorTheme = themeNumMap[themeRaw];
  } else if ((VALID_COCKPIT_THEMES as readonly string[]).includes(themeRaw.toLowerCase())) {
    colorTheme = themeRaw.toLowerCase();
  } else if (["DARK", "LIGHT", "HIGH_CONTRAST"].includes(themeRaw.toUpperCase())) {
    colorTheme = themeRaw.toUpperCase();
  }

  const fontRaw = asString(raw.fontFamily ?? base.fontFamily);
  let fontFamily = "system";
  if ((VALID_UI_FONTS as readonly string[]).includes(fontRaw.toLowerCase())) {
    fontFamily = fontRaw.toLowerCase();
  } else if (["SANS", "MONO", "SERIF", "SYSTEM"].includes(fontRaw.toUpperCase())) {
    fontFamily = fontRaw.toUpperCase();
  }

  const monoLow = asString(raw.monoFont ?? base.monoFont).toLowerCase();
  const monoFont = (VALID_MONO_FONTS as readonly string[]).includes(monoLow) ? monoLow : "cascadia";

  const fontSizeUp = asString(raw.fontSize ?? base.fontSize).toUpperCase();
  const fontSize = ["SMALL", "MEDIUM", "LARGE", "XLARGE"].includes(fontSizeUp) ? fontSizeUp : "MEDIUM";

  const legacyUiSize: Record<string, number> = { SMALL: 12, MEDIUM: 14, LARGE: 17, XLARGE: 20 };
  let uiFontSize = base.uiFontSize;
  const rawUi = raw.uiFontSize;
  if (typeof rawUi === "string" && rawUi.trim().toUpperCase() in legacyUiSize) {
    uiFontSize = legacyUiSize[rawUi.trim().toUpperCase()];
  } else if (rawUi !== undefined) {
    const n = asNumber(rawUi);
    if (n !== null) uiFontSize = Math.max(11, Math.min(22, Math.round(n)));
  }

  let lcdFontSize = base.lcdFontSize;
  if (raw.lcdFontSize !== undefined) {
    const n = asNumber(raw.lcdFontSize);
    if (n !== null) lcdFontSize = Math.max(12, Math.min(26, Math.round(n)));
  }

  const panelLayout = sanitizePanelLayout(raw.panelLayout ?? base.panelLayout);

  const namingMap: Record<string, string> = {
    "1": "CITY_FREQ",
    "2": "CALLSIGN_FREQ",
    "3": "CALLSIGN",
    "4": "CITY",
    "5": "STANDARD",
    CITY_FREQ: "CITY_FREQ",
    CALLSIGN_FREQ: "CALLSIGN_FREQ",
    CALLSIGN: "CALLSIGN",
    CITY: "CITY",
    STANDARD: "STANDARD",
  };
  const channelNamingFormat =
    namingMap[asString(raw.channelNamingFormat ?? base.channelNamingFormat).toUpperCase()] ?? "CITY_FREQ";

  const validAccess = new Set(["OPEN", "CLOSED", "PRIVATE"]);
  let rawAccessItems: string[] = [];
  if (typeof raw.repeaterAccess === "string") {
    const up = raw.repeaterAccess.trim().toUpperCase();
    rawAccessItems = up === "ALL" ? ["OPEN", "CLOSED", "PRIVATE"] : up.split(",").map((s) => s.trim());
  } else if (Array.isArray(raw.repeaterAccess)) {
    rawAccessItems = raw.repeaterAccess.map((s) => String(s).trim().toUpperCase());
  }
  const filteredAccess = ["OPEN", "CLOSED", "PRIVATE"].filter(
    (k) => validAccess.has(k) && rawAccessItems.includes(k),
  );
  const repeaterAccess = filteredAccess.length > 0 ? filteredAccess : ["OPEN"];

  const maxAgeNum = asNumber(raw.repeaterMaxAgeDays);
  const repeaterMaxAgeDays = maxAgeNum !== null && maxAgeNum >= 1 ? Math.round(maxAgeNum) : 30;

  const ttlNum = asNumber(raw.lookupCacheTtlDays);
  const lookupCacheTtlDays = ttlNum !== null && ttlNum >= 1 && ttlNum <= 365 ? Math.round(ttlNum) : 30;

  const corrNum = asNumber(raw.defaultCorridorWidthMiles);
  const defaultCorridorWidthMiles = corrNum !== null && corrNum >= 5 && corrNum <= 250 ? Math.round(corrNum) : 25;

  const proxNum = asNumber(raw.defaultProximityRadiusMiles);
  const defaultProximityRadiusMiles = proxNum !== null && proxNum >= 5 && proxNum <= 300 ? Math.round(proxNum) : 50;
  const lastProximityLocation = asString(raw.lastProximityLocation ?? base.lastProximityLocation);

  const defaultDmrTalkgroups =
    asString(raw.defaultDmrTalkgroups ?? base.defaultDmrTalkgroups) || base.defaultDmrTalkgroups!;
  const autoExpandDmr =
    typeof raw.autoExpandDmr === "boolean" ? raw.autoExpandDmr : Boolean(base.autoExpandDmr);
  const autoIncludeHotspot =
    typeof raw.autoIncludeHotspot === "boolean" ? raw.autoIncludeHotspot : Boolean(base.autoIncludeHotspot);
  const dmrOverridesFile = asString(raw.dmrOverridesFile ?? base.dmrOverridesFile) || "dmr_overrides.yaml";
  const zStratRaw = asString(raw.dmrZoneStrategy ?? base.dmrZoneStrategy).toLowerCase();
  const dmrZoneStrategy: "single" | "per_repeater" | "per_network" =
    zStratRaw === "single" ? "single" : zStratRaw === "per_network" ? "per_network" : "per_repeater";
  const dmrDefaultZoneName = asString(raw.dmrDefaultZoneName ?? base.dmrDefaultZoneName) || "DMR Route";
  const dmrZoneNameTemplate = asString(raw.dmrZoneNameTemplate ?? base.dmrZoneNameTemplate) || "{callsign} {freq}";
  const hotspotDmrIdRaw = asString(raw.hotspotDmrId ?? "");
  const hotspotDmrId = hotspotDmrIdRaw || null;
  const bmHotspotDmrId = asString(raw.bmHotspotDmrId ?? raw.hotspotDmrId ?? "") || null;
  const tgifHotspotDmrId = asString(raw.tgifHotspotDmrId ?? raw.hotspotDmrId ?? "") || null;
  const hotspotNetRaw = asString(raw.hotspotNetwork ?? base.hotspotNetwork).toUpperCase();
  const hotspotZoneName =
    asString(raw.hotspotZoneName ?? raw.hotspot_zone_name).slice(0, 32) || base.hotspotZoneName || "My Hotspot";
  const hotspotCallsign = asString(raw.hotspotCallsign ?? raw.hotspot_callsign).toUpperCase().slice(0, 16);
  const hotspotNetwork: "BRANDMEISTER" | "TGIF" = hotspotNetRaw === "TGIF" ? "TGIF" : "BRANDMEISTER";
  const hsModeRaw = asString(raw.hotspotMode ?? base.hotspotMode).toLowerCase();
  const hotspotMode: "simplex" | "duplex" = hsModeRaw === "duplex" ? "duplex" : "simplex";
  const hsPwrRaw = asString(raw.hotspotPower ?? base.hotspotPower).toLowerCase();
  const hotspotPower: "Low" | "Mid" | "High" =
    hsPwrRaw === "high" ? "High" : hsPwrRaw === "mid" || hsPwrRaw === "medium" ? "Mid" : "Low";
  const hsRxNum = asNumber(raw.hotspotRxFreqMhz ?? raw.hotspotFreqMhz);
  const hotspotRxFreqMhz =
    hsRxNum !== null && hsRxNum >= 144 && hsRxNum <= 450 ? Number(hsRxNum.toFixed(5)) : 438.8;
  const hsTxNum = asNumber(raw.hotspotTxFreqMhz ?? raw.hotspotRxFreqMhz ?? raw.hotspotFreqMhz);
  const hotspotTxFreqMhz =
    hotspotMode === "simplex"
      ? hotspotRxFreqMhz
      : hsTxNum !== null && hsTxNum >= 144 && hsTxNum <= 450
        ? Number(hsTxNum.toFixed(5))
        : hotspotRxFreqMhz;
  const hotspotFreqMhz = hotspotRxFreqMhz;
  const hsCcNum = asNumber(raw.hotspotColorCode);
  const hotspotColorCode = hsCcNum !== null && hsCcNum >= 0 && hsCcNum <= 15 ? Math.round(hsCcNum) : 1;
  const hotspotNetworkPrefixes: Record<string, string> = {};
  if (raw.hotspotNetworkPrefixes && typeof raw.hotspotNetworkPrefixes === "object" && !Array.isArray(raw.hotspotNetworkPrefixes)) {
    for (const [netKey, prefVal] of Object.entries(raw.hotspotNetworkPrefixes as Record<string, unknown>)) {
      const cleanNet = asString(netKey).slice(0, 32);
      const cleanPref = asString(prefVal).replace(/\D+/g, "").slice(0, 6);
      if (cleanNet && cleanPref) {
        hotspotNetworkPrefixes[cleanNet] = cleanPref;
      }
    }
  }
  const hotspotTalkgroups = sanitizeHotspotTalkgroups(raw.hotspotTalkgroups ?? raw.hotspot_talkgroups);
  const defaultDstarUrcall =
    formatDstarUrcall(raw.defaultDstarUrcall !== undefined ? String(raw.defaultDstarUrcall ?? "") : base.defaultDstarUrcall) ||
    "CQCQCQ";
  const rpt2Raw = asString(raw.defaultDstarRpt2Mode ?? base.defaultDstarRpt2Mode).toUpperCase();
  const defaultDstarRpt2Mode: "GATEWAY" | "LOCAL" = rpt2Raw === "LOCAL" ? "LOCAL" : "GATEWAY";
  const sqRaw = asString(raw.defaultDstarDigitalSquelch ?? base.defaultDstarDigitalSquelch).toLowerCase();
  const defaultDstarDigitalSquelch: "Off" | "Code" = sqRaw === "code" ? "Code" : "Off";
  const dvCodeNum = asNumber(raw.defaultDstarDvCode);
  const defaultDstarDvCode =
    dvCodeNum !== null && dvCodeNum >= 0 && dvCodeNum <= 99 ? Math.round(dvCodeNum) : 0;
  const rawPresetsStr = typeof raw.defaultDstarPresets === "string" ? raw.defaultDstarPresets.replace(/[\r\n]+/g, " ") : "";
  const defaultDstarPresets = rawPresetsStr.trim() ? rawPresetsStr : base.defaultDstarPresets!;
  const defaultExportsDir = asString(raw.defaultExportsDir ?? "");
  const csvLineEndingRaw = asString(raw.csvLineEnding ?? raw.csv_line_ending ?? base.csvLineEnding).toUpperCase();
  const csvLineEnding: CsvLineEnding =
    csvLineEndingRaw === "CRLF" ? "CRLF" : csvLineEndingRaw === "LF" ? "LF" : "AUTO";
  const chirpModeRaw = asString(raw.chirpExportMode ?? raw.chirp_export_mode ?? base.chirpExportMode).toUpperCase();
  const chirpExportMode: ChirpExportMode = chirpModeRaw === "GENERIC" ? "GENERIC" : "DEVICE_SPECIFIC";
  const cacheDir = asString(raw.cacheDir ?? raw.cache_dir ?? "");

  const operatorQth = asString(raw.operatorQth ?? base.operatorQth);
  const homeGrid = asString(raw.homeGrid ?? base.homeGrid).toUpperCase() || "EM22";
  const homeCounty = asString(raw.homeCounty ?? base.homeCounty) || "Smith";
  const homeStateRaw = asString(raw.homeState ?? base.homeState).toUpperCase();
  const homeState = /^[A-Z]{2}$/.test(homeStateRaw) ? homeStateRaw : "TX";

  const updateIntervalRaw = asNumber(raw.updateCheckIntervalHours ?? raw.update_check_interval_hours);
  const updateCheckIntervalHours =
    updateIntervalRaw !== null && updateIntervalRaw >= 0 && updateIntervalRaw <= 168
      ? Math.round(updateIntervalRaw)
      : base.updateCheckIntervalHours ?? 4;

  const portNum = asNumber(raw.webPort);
  const webPort = portNum !== null && portNum >= 1 && portNum <= 65535 ? Math.round(portNum) : 8000;

  return {
    callsign,
    operatorName,
    operatorQth,
    homeGrid,
    homeCounty,
    homeState,
    lookupCacheTtlDays,
    primaryDmrId,
    distanceUnit,
    language,
    defaultRadioId,
    colorTheme,
    fontFamily,
    monoFont,
    fontSize,
    uiFontSize,
    lcdFontSize,
    panelLayout,
    channelNamingFormat,
    repeaterAccess,
    repeaterMaxAgeDays,
    defaultCorridorWidthMiles,
    defaultProximityRadiusMiles,
    lastProximityLocation,
    defaultDmrTalkgroups,
    autoExpandDmr,
    autoIncludeHotspot,
    dmrOverridesFile,
    dmrZoneStrategy,
    dmrDefaultZoneName,
    dmrZoneNameTemplate,
    hotspotDmrId,
    bmHotspotDmrId,
    tgifHotspotDmrId,
    hotspotZoneName,
    hotspotCallsign,
    hotspotNetwork,
    hotspotFreqMhz,
    hotspotRxFreqMhz,
    hotspotTxFreqMhz,
    hotspotMode,
    hotspotPower,
    hotspotColorCode,
    hotspotNetworkPrefixes,
    hotspotTalkgroups,
    defaultDstarUrcall,
    defaultDstarRpt2Mode,
    defaultDstarDigitalSquelch,
    defaultDstarDvCode,
    defaultDstarPresets,
    defaultExportsDir,
    csvLineEnding,
    chirpExportMode,
    cacheDir,
    channelTableColumns: sanitizeChannelTableColumns(raw.channelTableColumns ?? base.channelTableColumns),
    updateCheckIntervalHours,
    webPort,
  };
}

/**
 * Handles default API tokens.
 */
export function defaultApiTokens(): ApiTokens {
  return {
    repeaterBookApiKey: null,
    repeaterBookUserAgent: null,
    repeaterBookStatus: "unverified",
    radioIdUsername: null,
    radioIdApiKey: null,
    radioIdStatus: "unverified",
    brandMeisterApiKey: null,
    brandMeisterStatus: "unverified",
    tgifApiKey: null,
    tgifStatus: "unverified",
    qrzUsername: null,
    qrzPassword: null,
    qrzStatus: "unverified",
    qrzUpdatedAt: null,
  };
}

/**
 * Handles normalize API tokens.
 * @param raw — raw input parameter.
 */
export function normalizeApiTokens(raw: Record<string, unknown>): ApiTokens {
  const norm = (v: unknown): string | null => {
    const s = asString(v);
    return s ? s : null;
  };
  const normStatus = (v: unknown): "verified" | "invalid" | "unverified" => {
    const s = String(v || "").trim().toLowerCase();
    return s === "verified" ? "verified" : s === "invalid" || s === "failed" ? "invalid" : "unverified";
  };
  return {
    repeaterBookApiKey: norm(raw.repeaterBookApiKey),
    repeaterBookUserAgent: norm(raw.repeaterBookUserAgent),
    repeaterBookStatus: normStatus(raw.repeaterBookStatus),
    radioIdUsername: norm(raw.radioIdUsername),
    radioIdApiKey: norm(raw.radioIdApiKey),
    radioIdStatus: normStatus(raw.radioIdStatus),
    brandMeisterApiKey: norm(raw.brandMeisterApiKey),
    brandMeisterStatus: normStatus(raw.brandMeisterStatus),
    tgifApiKey: norm(raw.tgifApiKey),
    tgifStatus: normStatus(raw.tgifStatus),
    qrzUsername: norm(raw.qrzUsername),
    qrzPassword: norm(raw.qrzPassword),
    qrzStatus: normStatus(raw.qrzStatus),
    qrzUpdatedAt: norm(raw.qrzUpdatedAt),
  };
}
