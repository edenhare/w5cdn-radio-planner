/**
 * @file src/electron/main/router.ts — In-process REST-like API router dispatching /api/* requests to Net Logger domain services.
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
 * In-Process API Router for W5CDN RadioPlanner.
 * Implements 100% parity with all 33 original REST endpoints PLUS hand-editable YAML export/import
 * endpoints with strict line/column & field-level schema validation.
 */

import fs from "node:fs";
import path from "node:path";
import {
  BandModeChangeHint,
  channelBand,
  channelIsSimplex,
  DEFAULT_DSTAR_PRESETS,
  DstarDefaultsConfig,
  cleanSingleLine,
  defaultModesForRadio,
  dstarBandModule,
  formatDstarCall8,
  formatDstarUrcall,
  parseDstarPresets,
  reconcileBandsAndModes,
  safeChildPath,
  sanitizeFilename,
  sanitizeHttpUrl,
  sanitizeSlug,
  utcNowIso,
} from "../shared/sanitize";
import {
  AVIATION_NAMING_FORMAT_OPTIONS,
  ApiError,
  BAND_COLORS,
  CIR_EXPORT_FIELDS,
  CirExportFieldKey,
  CustomColumnMapping,
  NAMING_FORMAT_OPTIONS,
  PresetTemplateFile,
  RING_COLORS,
  RadioChannel,
  RadioPlannerRecipe,
  TargetRadioSpec,
  TemplateChannelItem,
  radioChannelToTemplateItem,
  resolveCockpitTheme,
  resolveUiFont,
  sanitizePanelLayout,
} from "../shared/types";
import { YamlDiagnosticError, parseYamlText, validateTemplateFile } from "../shared/yamlDiagnostics";
import { createConfigBackupZipBytes, restoreConfigBackupZipBytes } from "./backup";
import { buildGitHubBugReport } from "./bugReport";
import { NameCondenser } from "./condenser";
import {
  SUITE_PREFERENCE_GROUPS,
  type SuiteAppId,
  type SuiteDiscoveryOptions,
  discoverInstalledSuiteApps,
  launchInstalledSuiteApp,
  parseDmrTalkgroupsSpec,
  registerInstalledSuiteApp,
} from "w5cdn-suite-core";
import { AviationEngine } from "./engines/aviation";
import { ProximityEngine } from "./engines/proximity";
import { RouteCorridorEngine } from "./engines/routeCorridor";
import { SequenceOrganizer } from "./engines/sequence";
import { exportCodeplugCsv, exportCodeplugCsvByBand } from "./exporters";
import { getExportsDir } from "./paths";
import { CallsignLookupService } from "./providers/callsignLookup";
import { haversineMiles } from "./providers/geocoding";
import { RadioIdProvider } from "./providers/radioId";
import {
  DEFAULT_REPEATERBOOK_USER_AGENT,
  getOfflineWxStations,
  identifyStatesForProximity,
  identifyStatesForRoute,
} from "./providers/repeaterbook";
import {
  UpdateError,
  type UpdateProgressEvent,
  applyGitUpdate,
  applyStandaloneUpdate,
  checkForUpdate,
  detectInstallMode,
  safeUpdateErrorMessage,
} from "./updater";
import { CodeplugState, WebWorkspace, channelDeleteKey } from "./workspace";

/**
 * Data contract and TypeScript shape for router request.
 */
export interface RouterRequest {
  method: string;
  pathname: string;
  query: URLSearchParams;
  bodyText?: string;
  bodyBuffer?: Buffer;
}

/**
 * Data contract and TypeScript shape for router response.
 */
export interface RouterResponse {
  status: number;
  headers: Record<string, string>;
  body: string | Buffer;
}

const APP_TITLE = "W5CDN RadioPlanner";

/**
 * Reads app version.
 */
function readAppVersion(): string {
  try {
    const pkgCandidates = [
      path.resolve(__dirname, "..", "..", "package.json"),
      path.resolve(__dirname, "..", "..", "..", "package.json"),
      path.resolve(process.cwd(), "package.json"),
    ];
    for (const p of pkgCandidates) {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, "utf-8")) as { version?: string };
        if (parsed.version) return parsed.version;
      }
    }
  } catch {
    // fallback
  }
  return "0.2.0";
}

/**
 * Handles JSON response.
 * @param data — data input parameter.
 * @param status — status input parameter.
 */
function jsonResponse(data: unknown, status = 200): RouterResponse {
  return {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(data),
  };
}

/**
 * Handles text download response.
 * @param content — content input parameter.
 * @param contentType — content type input parameter.
 * @param filename — filename input parameter.
 */
function textDownloadResponse(content: string, contentType: string, filename: string): RouterResponse {
  const safeName = sanitizeFilename(filename, "export.txt");
  return {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${safeName}"`,
    },
    body: content,
  };
}

/**
 * Parses JSON body.
 * @param bodyText — body text input parameter.
 */
function parseJsonBody(bodyText?: string): Record<string, unknown> {
  if (!bodyText || !bodyText.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    throw new ApiError(400, "Invalid JSON request body.");
  }
}

function computeBandCountsAndMapChannels(
  channels: RadioChannel[],
  activeBands: string[],
  extraWxStations: RadioChannel[] = [],
): { bandCounts: Record<string, number>; mapChannels: Array<Record<string, unknown>> } {
  const counts: Record<string, number> = {};
  for (const b of activeBands) counts[b] = 0;

  const mapChannels: Array<Record<string, unknown>> = [];
  const mappedCoordKeys = new Set<string>();
  const wxChannelByFreq = new Map<string, RadioChannel>();

  for (const ch of channels) {
    const band = channelBand(ch.rxFreq);
    counts[band] = (counts[band] ?? 0) + 1;
    if (band === "WX" && !wxChannelByFreq.has(ch.rxFreq.toFixed(3))) {
      wxChannelByFreq.set(ch.rxFreq.toFixed(3), ch);
    }
    if (ch.lat !== null && ch.lon !== null) {
      const isDv = String(ch.mode || "").toUpperCase() === "DV";
      const toneLbl = isDv
        ? ch.rpt1Call || ch.urcall || "DV"
        : ch.toneMode === "Tone" || ch.toneMode === "TSQL"
          ? ch.ctcss
          : ch.toneMode === "DCS" || ch.toneMode === "DTCS"
            ? `D${ch.dcs}`
            : "CSQ";
      const coordKey = `${ch.rxFreq.toFixed(3)}|${ch.lat.toFixed(3)}|${ch.lon.toFixed(3)}`;
      mappedCoordKeys.add(coordKey);
      mapChannels.push({
        number: ch.number,
        name: ch.name,
        callsign: ch.callsign || "",
        rxFreq: ch.rxFreq,
        mode: ch.mode,
        band,
        color: BAND_COLORS[band] ?? "#10b981",
        tone: toneLbl,
        location:
          ch.specialType === "AVIATION" && ch.comment
            ? ch.comment
            : [ch.city, ch.state].filter(Boolean).join(", "),
        lat: ch.lat,
        lon: ch.lon,
      });
    }
  }

  // Also include nearby/corridor NOAA WX transmitter sites on the map when WX band/channels are active
  const wxActive =
    (counts.WX ?? 0) > 0 || activeBands.some((b) => b.toUpperCase() === "WX");
  if (wxActive && extraWxStations.length > 0) {
    for (const wx of extraWxStations) {
      if (wx.lat === null || wx.lon === null) continue;
      const coordKey = `${wx.rxFreq.toFixed(3)}|${wx.lat.toFixed(3)}|${wx.lon.toFixed(3)}`;
      if (mappedCoordKeys.has(coordKey)) continue;
      mappedCoordKeys.add(coordKey);
      const matchedSlot = wxChannelByFreq.get(wx.rxFreq.toFixed(3));
      mapChannels.push({
        number: matchedSlot ? matchedSlot.number : wx.number,
        name: matchedSlot ? `${matchedSlot.name} (${wx.city || wx.callsign || "NWR"})` : wx.name,
        callsign: wx.callsign || matchedSlot?.callsign || "NWR",
        rxFreq: wx.rxFreq,
        mode: wx.mode || "FM",
        band: "WX",
        color: BAND_COLORS.WX ?? "#38bdf8",
        tone: "CSQ",
        location: [wx.city, wx.state].filter(Boolean).join(", "),
        lat: wx.lat,
        lon: wx.lon,
      });
    }
  }

  return { bandCounts: counts, mapChannels };
}

/**
 * Builds naming previews.
 * @param spec — spec input parameter.
 * @param mode — mode input parameter.
 */
function buildNamingPreviews(spec: TargetRadioSpec, mode = "ROUTE_CORRIDOR"): Array<Record<string, string>> {
  if (mode.toUpperCase() === "AVIATION_PLANNER") {
    const sampleAir: RadioChannel = {
      number: 1,
      name: "KTYR ATIS",
      callsign: "KTYR",
      rxFreq: 126.25,
      txFreq: 126.25,
      offset: 0,
      offsetDir: "off",
      mode: "AM",
      power: "Low",
      toneMode: "None",
      ctcss: "None",
      rxCtcss: "None",
      dcs: "None",
      rxDcs: "None",
      dcsPolarity: "NN",
      bandwidth: "25KHz",
      city: "Tyler",
      state: "TX",
      lat: null,
      lon: null,
      specialType: "AVIATION",
      colorCode: null,
      timeSlot: null,
      dmrId: null,
      contact: null,
      urcall: null,
      rpt1Call: null,
      rpt2Call: null,
      dvCode: null,
      comment: "",
    };
    return AVIATION_NAMING_FORMAT_OPTIONS.map(([code, label, desc]) => ({
      code,
      label,
      desc,
      sample: NameCondenser.condenseChannel(sampleAir, spec, code),
    }));
  }

  const sampleCh: RadioChannel = {
    number: 1,
    name: "Tyler 147.20",
    callsign: "W5ETX",
    rxFreq: 147.2,
    txFreq: 147.8,
    offset: 0.6,
    offsetDir: "+",
    mode: "FM",
    power: "High",
    toneMode: "Tone",
    ctcss: "136.5",
    rxCtcss: "None",
    dcs: "None",
    rxDcs: "None",
    dcsPolarity: "NN",
    bandwidth: "25KHz",
    city: "Tyler",
    state: "TX",
    lat: null,
    lon: null,
    specialType: "REPEATERS",
    colorCode: null,
    timeSlot: null,
    dmrId: null,
    contact: null,
    urcall: null,
    rpt1Call: null,
    rpt2Call: null,
    dvCode: null,
    comment: "",
  };
  return NAMING_FORMAT_OPTIONS.map(([code, label, desc]) => ({
    code,
    label,
    desc,
    sample: NameCondenser.condenseChannel(sampleCh, spec, code),
  }));
}

/**
 * Handles serialize channel.
 * @param ch — ch input parameter.
 */
function serializeChannel(ch: RadioChannel): Record<string, unknown> {
  return {
    ...ch,
    band: channelBand(ch.rxFreq),
    is_simplex: channelIsSimplex(ch),
  };
}

/**
 * Handles default export filename.
 * @param recipe — recipe input parameter.
 * @param spec — spec input parameter.
 */
function defaultExportFilename(recipe: RadioPlannerRecipe, spec: TargetRadioSpec): string {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const yy = String(now.getFullYear()).slice(-2);
  const prog = (recipe.radio_target.programmer_format || spec.programmerType || "RT_SYSTEMS").toLowerCase();
  return `${sanitizeFilename(recipe.name, "codeplug")}-${spec.id}-${prog}-${mm}${dd}${yy}.csv`;
}

/**
 * Handles has band.
 * @param bands — bands input parameter.
 * @param target — target input parameter.
 */
function hasBand(bands: readonly string[], target: string): boolean {
  const needle = target.trim().toLowerCase();
  return bands.some((b) => String(b).trim().toLowerCase() === needle);
}

function filterBandsForSpec(
  requested: readonly string[],
  spec: TargetRadioSpec,
  allowAirbandPreview = false,
): string[] {
  const lowerToCanonical = new Map<string, string>();
  for (const raw of spec.supportedBands || []) {
    const clean = String(raw || "").trim();
    const key = clean.toLowerCase();
    if (clean && !lowerToCanonical.has(key)) {
      lowerToCanonical.set(key, clean);
    }
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of requested) {
    const key = String(raw || "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    if (lowerToCanonical.has(key)) {
      seen.add(key);
      out.push(lowerToCanonical.get(key)!);
    } else if (allowAirbandPreview && key === "airband") {
      seen.add("airband");
      out.push("Airband");
    }
  }
  return out;
}

/**
 * Handles default bands for radio.
 * @param spec — spec input parameter.
 * @param mode — mode input parameter.
 * @param sequenceOrder — sequence order input parameter.
 */
function defaultBandsForRadio(spec: TargetRadioSpec, mode: string, sequenceOrder: string[] = []): string[] {
  if (mode.toUpperCase() === "AVIATION_PLANNER") {
    const hasTemplates = sequenceOrder.some((k) => k.startsWith("TEMPLATE:"));
    return hasTemplates ? Array.from(new Set([...spec.supportedBands, "Airband"])) : ["Airband"];
  }
  const isGmrsOnly = hasBand(spec.supportedBands, "GMRS") && !hasBand(spec.supportedBands, "2m");
  const hasGmrsTemplate = sequenceOrder.includes("TEMPLATE:gmrs_channels");
  const defaultAmateur = spec.supportedBands.filter((b) => {
    const low = b.toLowerCase();
    if (low === "airband") return false;
    if (low === "gmrs" && !isGmrsOnly && !hasGmrsTemplate) return false;
    return true;
  });
  return defaultAmateur.length > 0 ? defaultAmateur : [...spec.supportedBands];
}

/**
 * Handles renumber channels.
 * @param channels — channels input parameter.
 * @param startSlot — start slot input parameter.
 */
function renumberChannels(channels: RadioChannel[], startSlot: number): RadioChannel[] {
  return channels.map((ch, idx) => ({ ...ch, number: startSlot + idx }));
}

function isEmbeddedTemplateChannel(ch: RadioChannel): boolean {
  if (ch.specialType === "CALLING" || ch.specialType === "CUSTOM") return true;
  if ((ch.specialType === "WX" || ch.specialType === "GMRS") && ch.lat === null && ch.lon === null) return true;
  return false;
}

function defaultTagForRecipeMode(mode: string): string {
  const up = String(mode || "").toUpperCase();
  if (up === "ROUTE_CORRIDOR") return "ROUTE";
  if (up === "PROXIMITY_SEARCH") return "PROX";
  if (up === "AVIATION_PLANNER") return "AIR";
  return "RECIPE";
}

function parseNetLoggerJsonToTemplate(opts: {
  cleanId: string;
  name: string;
  description: string;
  tagText: string;
  rawJson: string;
}): PresetTemplateFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(opts.rawJson);
  } catch {
    throw new Error("Invalid JSON syntax.");
  }

  const records: Array<[string, Record<string, unknown>]> = [];
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (obj.net_type_defaults && typeof obj.net_type_defaults === "object" && !Array.isArray(obj.net_type_defaults)) {
      for (const [label, cfg] of Object.entries(obj.net_type_defaults as Record<string, unknown>)) {
        if (cfg && typeof cfg === "object" && !Array.isArray(cfg)) {
          records.push([label, cfg as Record<string, unknown>]);
        }
      }
    } else if ("frequency" in obj) {
      records.push([String(obj.name || obj.callsign || "Net Preset"), obj]);
    } else {
      for (const [label, cfg] of Object.entries(obj)) {
        if (cfg && typeof cfg === "object" && !Array.isArray(cfg)) {
          const rec = cfg as Record<string, unknown>;
          if ("frequency" in rec || "rxFreq" in rec) {
            records.push([String(rec.name || label), rec]);
          }
        }
      }
    }
  } else if (Array.isArray(parsed)) {
    parsed.forEach((cfg, idx) => {
      if (cfg && typeof cfg === "object" && !Array.isArray(cfg)) {
        const rec = cfg as Record<string, unknown>;
        records.push([String(rec.name || rec.callsign || `Net ${idx + 1}`), rec]);
      }
    });
  }

  const channels: TemplateChannelItem[] = [];
  const freqRe = /(\d{1,4}(?:\.\d{1,6})?)/;
  const offRe = /([+-])[ \t]{0,4}(\d{1,4}(?:\.\d{1,5})?)/;
  const plRe = /\b(?:PL|CTCSS|TONE)[ \t:=]{0,6}(\d{2,3}\.\d)\b/i;
  const dcsRe = /\b(?:DCS|DTCS|D)[ \t:=]{0,6}(\d{3})\b/i;

  for (const [label, cfg] of records) {
    const freqRaw = String(cfg.frequency ?? cfg.rxFreq ?? "").trim().slice(0, 40);
    const fm = freqRaw.match(freqRe);
    if (!fm) continue;
    const rx = Number(Number(fm[1]).toFixed(5));
    if (!Number.isFinite(rx) || rx <= 0 || rx >= 3000) continue;

    const toneOff = String(cfg.tone_offset ?? "").trim().slice(0, 120);
    let offDir = "off";
    let offVal = 0.0;
    const om = toneOff.match(offRe);
    if (om) {
      offDir = om[1];
      const rawOff = Number(om[2]);
      offVal = Number((rawOff > 50 ? rawOff / 1000 : rawOff).toFixed(5));
    }

    const tx =
      offDir === "+"
        ? Number((rx + offVal).toFixed(5))
        : offDir === "-"
          ? Number((rx - offVal).toFixed(5))
          : rx;

    let toneMode = "None";
    let ctcss = "None";
    let dcs = "None";
    const pm = toneOff.match(plRe);
    const dm = toneOff.match(dcsRe);
    if (pm) {
      toneMode = "Tone";
      ctcss = pm[1];
    } else if (dm) {
      toneMode = "DCS";
      dcs = dm[1];
    }

    const modeVal = cleanSingleLine(cfg.mode ?? "FM", 12).toUpperCase() || "FM";
    const commentBits = [
      cleanSingleLine(cfg.callsign ?? "", 16),
      cleanSingleLine(cfg.location ?? "", 80),
      cleanSingleLine(toneOff, 60),
    ].filter(Boolean);

    channels.push({
      name: cleanSingleLine(label, 64) || `Net ${channels.length + 1}`,
      rxFreq: rx,
      txFreq: tx,
      offset: offDir !== "off" ? offVal : null,
      offsetDir: offDir,
      mode: modeVal,
      power: "High",
      toneMode,
      ctcss,
      rxCtcss: "None",
      dcs,
      rxDcs: toneMode === "DCS" ? dcs : "None",
      dcsPolarity: "NN",
      bandwidth: "25KHz",
      specialType: null,
      comment: commentBits.join(" | ").slice(0, 240),
    });
  }

  if (channels.length === 0) {
    throw new Error("No valid frequency entries found in Net Logger JSON.");
  }

  return {
    id: opts.cleanId,
    name: cleanSingleLine(opts.name, 100) || opts.cleanId,
    description: cleanSingleLine(opts.description, 240),
    tagText: cleanSingleLine(opts.tagText, 24).toUpperCase() || "NETLOG",
    tagColorHex: "#38bdf8",
    channels,
    fileName: null,
    rawCsvContent: null,
  };
}

/**
 * Formats pocket location.
 * @param ch — ch input parameter.
 */
function formatPocketLocation(ch: RadioChannel): string {
  if (ch.specialType === "AVIATION" && ch.comment) return ch.comment;
  if (ch.city && ch.state) return `${ch.city}, ${ch.state}`;
  if (ch.city) return ch.city;
  const cleaned = (ch.comment || "")
    .replace(/^\[[^\]]+\]\s*/, "")
    .replace(/\s+\d+(?:\.\d+)?\s*MHz\b.*$/i, "")
    .trim();
  return cleaned || "-";
}

function buildChannelListingText(
  recipe: RadioPlannerRecipe,
  codeplug: CodeplugState,
  spec: TargetRadioSpec,
  summary: Record<string, unknown>,
  operatorCallsign: string,
  generatedAt: string,
): string {
  const total = codeplug.channels.length;
  const endSlot = spec.startChannel + Math.max(total - 1, 0);
  const lines: string[] = [
    `RADIOPLANNER CODEPLUG REFERENCE CARD — ${codeplug.name}`,
    "=".repeat(78),
    `Mode:         ${recipe.mode}`,
    `Target Radio: ${spec.brand} ${spec.model} (${spec.id}) | Slots ${spec.startChannel}..${endSlot} (${total}/${spec.maxChannels})`,
    `LCD Limit:    ${spec.maxNameLength} chars | Naming: ${recipe.radio_target.naming_format} | Format: ${recipe.radio_target.programmer_format || spec.programmerType}`,
    `Generated:    ${generatedAt} | Operator: ${operatorCallsign}`,
  ];
  if (summary.subtitle) lines.push(`Coverage:     ${String(summary.subtitle)}`);
  if (Array.isArray(summary.states) && summary.states.length > 0) {
    lines.push(`States:       ${summary.states.join(", ")}`);
  }
  if (recipe.description) lines.push(`Notes:        ${recipe.description}`);

  lines.push(
    "-".repeat(78),
    `${"CH".padStart(4)}  ${"LCD NAME".padEnd(16)} ${"CALL".padEnd(8)} ${"RX (MHz)".padStart(10)} ${"DUP".padStart(7)} ${"TONE".padEnd(11)} ${"MODE".padEnd(5)} LOCATION`,
    "-".repeat(78),
  );

  for (const ch of codeplug.channels) {
    const dup = channelIsSimplex(ch) ? "SIMPLEX" : `${ch.offsetDir}${ch.offset.toFixed(3)}`;
    let tone = "CSQ";
    if (String(ch.mode || "").toUpperCase() === "DV") {
      tone = ch.rpt1Call || ch.urcall || "D-STAR";
    } else if ((ch.toneMode === "Tone" || ch.toneMode === "TSQL") && ch.ctcss !== "None") {
      tone = `${ch.toneMode.slice(0, 4)} ${ch.ctcss}`;
    } else if ((ch.toneMode === "DCS" || ch.toneMode === "DTCS") && ch.dcs !== "None") {
      tone = `DCS ${ch.dcs}`;
    }
    const loc =
      ch.specialType === "AVIATION" && ch.comment
        ? ch.comment
        : ch.city && ch.state
          ? `${ch.city}, ${ch.state}`
          : ch.city || ch.comment.slice(0, 24) || "-";
    lines.push(
      `${String(ch.number).padStart(4)}  ${ch.name.slice(0, 16).padEnd(16)} ${(ch.callsign || "-").padEnd(8)} ${ch.rxFreq.toFixed(4).padStart(10)} ${dup.padStart(7)} ${tone.padEnd(11)} ${ch.mode.padEnd(5)} ${loc}`,
    );
  }
  lines.push("-".repeat(78), `Total Channels: ${total}`);
  return `${lines.join("\n")}\n`;
}

function buildPocketCardText(
  codeplug: CodeplugState,
  spec: TargetRadioSpec,
  operatorCallsign: string,
  generatedAt: string,
): string {
  const nameWidth = Math.max(12, Math.min(16, spec.maxNameLength));
  const lines: string[] = [
    `RADIOPLANNER CODEPLUG REFERENCE CARD — ${codeplug.name}`,
    "=".repeat(78),
    `Target Radio: ${spec.brand} ${spec.model} (${spec.id})`,
    `Generated:    ${generatedAt} | Operator: ${operatorCallsign}`,
    "-".repeat(78),
    `${"CH".padStart(4)}  ${"NAME".padEnd(nameWidth)} LOCATION`,
    "-".repeat(78),
  ];

  for (const ch of codeplug.channels) {
    const loc = formatPocketLocation(ch);
    lines.push(
      `${String(ch.number).padStart(4)}  ${ch.name.slice(0, nameWidth).padEnd(nameWidth)} ${loc}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Encapsulates API router state, persistence, and domain operations.
 */
export class ApiRouter {
  readonly workspace: WebWorkspace;
  readonly appVersion: string;
  updateFetchFn?: typeof fetch;
  onUpdateRestartRequested?: () => void;
  private updateProgress: UpdateProgressEvent = {
    stage: "idle",
    percent: null,
    downloaded_bytes: 0,
    total_bytes: 0,
    message: "",
  };
  private suiteDiscoveryOpts: SuiteDiscoveryOptions;

  constructor(workspace: WebWorkspace, appVersion = readAppVersion()) {
    this.workspace = workspace;
    this.appVersion = appVersion;
    const distRoot = path.resolve(__dirname, "..", "..");
    const srcRoot = path.resolve(__dirname, "..", "..", "..");
    const projectRoot = fs.existsSync(path.join(distRoot, "package.json")) ? distRoot : srcRoot;
    const sharedDir = path.dirname(workspace.prefsMgr.getSharedQrzConfigPath());
    this.suiteDiscoveryOpts = {
      currentAppId: "RadioPlanner",
      sharedDir,
      workspaceParentDir: path.dirname(projectRoot),
    };
    registerInstalledSuiteApp({
      sharedDir,
      appId: "RadioPlanner",
      mode: detectInstallMode() === "standalone" ? "packaged" : "source",
      launchPath: detectInstallMode() === "standalone" ? process.execPath : projectRoot,
      version: this.appVersion,
    });
  }

  /**
   * Sets suite discovery options.
   * @param patch — patch input parameter.
   */
  setSuiteDiscoveryOptions(patch: Partial<SuiteDiscoveryOptions>): void {
    this.suiteDiscoveryOpts = { ...this.suiteDiscoveryOpts, ...patch, currentAppId: "RadioPlanner" };
  }

  /**
   * Handles smart default naming.
   * @param spec — spec input parameter.
   * @param mode — mode input parameter.
   */
  private smartDefaultNaming(spec: TargetRadioSpec, mode: string): string {
    if (mode.toUpperCase() === "AVIATION_PLANNER") return "IDENT_TYPE";
    if (spec.maxNameLength <= 6) return "CALLSIGN";
    return this.workspace.prefsMgr.preferences.channelNamingFormat || "CITY_FREQ";
  }

  /**
   * Handles serialize preferences.
   */
  private serializePreferences(): Record<string, unknown> {
    const prefs = this.workspace.prefsMgr.preferences;
    const tokens = this.workspace.prefsMgr.getEffectiveTokens();
    const qrzConfigured = Boolean(tokens.qrzUsername && tokens.qrzPassword);
    const rawQrzStatus = tokens.qrzStatus || "unverified";
    const qrzStatus = rawQrzStatus === "verified" && !qrzConfigured ? "unverified" : rawQrzStatus;
    return {
      callsign: prefs.callsign,
      operatorName: prefs.operatorName,
      operatorQth: prefs.operatorQth || "TYLER, TX",
      homeGrid: prefs.homeGrid || "EM22",
      homeCounty: prefs.homeCounty || "Smith",
      homeState: prefs.homeState || "TX",
      lookupCacheTtlDays: prefs.lookupCacheTtlDays || 30,
      primaryDmrId: prefs.primaryDmrId || "",
      distanceUnit: prefs.distanceUnit,
      defaultRadioId: prefs.defaultRadioId || "",
      channelNamingFormat: prefs.channelNamingFormat,
      repeaterAccess: [...prefs.repeaterAccess],
      repeaterMaxAgeDays: prefs.repeaterMaxAgeDays,
      defaultCorridorWidthMiles: prefs.defaultCorridorWidthMiles || 25,
      defaultProximityRadiusMiles: prefs.defaultProximityRadiusMiles || 50,
      lastProximityLocation: prefs.lastProximityLocation || "",
      defaultDmrTalkgroups:
        prefs.defaultDmrTalkgroups ||
        "Local 9=9:2,Parrot=9990:2,Statewide=3148:1,USA Nationwide=3100:1,TAC 310=310:1",
      defaultDstarUrcall: prefs.defaultDstarUrcall || "CQCQCQ",
      defaultDstarRpt2Mode: prefs.defaultDstarRpt2Mode || "GATEWAY",
      defaultDstarDigitalSquelch: prefs.defaultDstarDigitalSquelch || "Off",
      defaultDstarDvCode: prefs.defaultDstarDvCode ?? 0,
      defaultDstarPresets: prefs.defaultDstarPresets || DEFAULT_DSTAR_PRESETS,
      dstarPresets: parseDstarPresets(prefs.defaultDstarPresets),
      defaultExportsDir: prefs.defaultExportsDir || "",
      webPort: prefs.webPort,
      theme: resolveCockpitTheme(prefs.colorTheme),
      ui_font: resolveUiFont(prefs.fontFamily),
      mono_font: prefs.monoFont,
      font_size: prefs.uiFontSize,
      lcd_font_size: prefs.lcdFontSize,
      panel_layout: sanitizePanelLayout(prefs.panelLayout),
      repeaterBookApiKeySet: Boolean(tokens.repeaterBookApiKey),
      repeaterBookUserAgent: tokens.repeaterBookUserAgent || "",
      defaultRepeaterBookUserAgent: DEFAULT_REPEATERBOOK_USER_AGENT,
      radioIdUsername: tokens.radioIdUsername || "",
      radioIdApiKeySet: Boolean(tokens.radioIdApiKey),
      qrzUsername: tokens.qrzUsername || "",
      qrzConfigured,
      qrzStatus,
      qrzVerified: Boolean(qrzConfigured && qrzStatus === "verified"),
      has_api_key: this.workspace.repeaterProvider.hasApiKey(),
      config_dir: this.workspace.baseDir,
      preference_groups: SUITE_PREFERENCE_GROUPS,
    };
  }

  /**
   * Handles serialize radios.
   */
  private serializeRadios(): Array<Record<string, unknown>> {
    return this.workspace.radioMgr.listRadios().map((spec) => ({
      ...spec,
      is_user: this.workspace.radioMgr.isUserRadio(spec.id),
    }));
  }

  /**
   * Handles serialize templates.
   */
  private serializeTemplates(): Array<Record<string, unknown>> {
    this.workspace.templateMgr.reload();
    return this.workspace.templateMgr.listTemplates().map((tpl) => {
      const channelsOut = tpl.channels.map((ch) => {
        const txF = ch.txFreq !== null && ch.txFreq !== undefined ? ch.txFreq : ch.rxFreq;
        const calcOff = ch.offset !== null && ch.offset !== undefined ? ch.offset : Math.abs(txF - ch.rxFreq);
        let effDir = "off";
        if (ch.offsetDir === "+" || ch.offsetDir === "-") effDir = ch.offsetDir;
        else if (txF - ch.rxFreq > 0.0001) effDir = "+";
        else if (ch.rxFreq - txF > 0.0001) effDir = "-";
        const effTone =
          ch.toneMode === "DCS" ? ch.dcs : ch.toneMode === "Tone" || ch.toneMode === "TSQL" ? ch.ctcss : "None";
        const row: Record<string, unknown> = {
          name: ch.name,
          rxFreq: ch.rxFreq,
          txFreq: txF,
          offsetDir: effDir,
          offset: Number((effDir !== "off" ? calcOff : 0.0).toFixed(5)),
          mode: ch.mode,
          power: ch.power,
          toneMode: ch.toneMode,
          toneVal: effTone,
          comment: ch.comment,
        };
        if (ch.callsign) row.callsign = ch.callsign;
        if (ch.city) row.city = ch.city;
        if (ch.state) row.state = ch.state;
        if (ch.lat !== null && ch.lat !== undefined) row.lat = ch.lat;
        if (ch.lon !== null && ch.lon !== undefined) row.lon = ch.lon;
        if (ch.colorCode !== null && ch.colorCode !== undefined) row.colorCode = ch.colorCode;
        if (ch.timeSlot !== null && ch.timeSlot !== undefined) row.timeSlot = ch.timeSlot;
        if (ch.dmrId) row.dmrId = ch.dmrId;
        if (ch.contact) row.contact = ch.contact;
        if (ch.urcall) row.urcall = ch.urcall;
        if (ch.rpt1Call) row.rpt1Call = ch.rpt1Call;
        if (ch.rpt2Call) row.rpt2Call = ch.rpt2Call;
        if (ch.dvSquelch) row.dvSquelch = ch.dvSquelch;
        if (ch.dvCode !== null && ch.dvCode !== undefined) row.dvCode = ch.dvCode;
        return row;
      });
      return {
        id: tpl.id,
        name: tpl.name,
        description: tpl.description,
        tagText: tpl.tagText,
        tagColorHex: tpl.tagColorHex,
        channelCount: channelsOut.length,
        channels: channelsOut,
        is_user: this.workspace.templateMgr.isUserTemplate(tpl.id),
        is_builtin: tpl.id === "calling_channels" || tpl.id === "noaa_wx_channels" || tpl.id === "gmrs_channels",
      };
    });
  }

  /**
   * Handles serialize recipes.
   */
  private serializeRecipes(): Array<Record<string, unknown>> {
    return this.workspace.recipeMgr.listRecipes().map(({ filename, recipe }) => ({
      filename,
      name: recipe.name,
      description: recipe.description,
      mode: recipe.mode,
      corridor: recipe.corridor,
      proximity: recipe.proximity,
      aviation: recipe.aviation,
      radio_target: recipe.radio_target,
      sequence_order: [...recipe.sequence_order],
    }));
  }

  /**
   * Refreshs active session for radio changes.
   */
  private refreshActiveSessionForRadioChanges(): void {
    const sess = this.workspace.session;
    if (!sess.recipe || !sess.codeplug || !sess.radio_spec) return;
    if (!this.workspace.radioMgr.hasRadio(sess.radio_spec.id)) {
      const remaining = this.workspace.radioMgr.listRadios();
      if (remaining.length > 0) {
        this.handleCodeplugUpdate({
          radio_id: remaining[0].id,
          radio_changed: true,
        });
      }
      return;
    }
    const latestSpec = this.workspace.radioMgr.getRadio(sess.radio_spec.id);
    if (JSON.stringify(latestSpec) !== JSON.stringify(sess.radio_spec)) {
      const supportsGmrs = hasBand(latestSpec.supportedBands, "GMRS");
      this.handleCodeplugUpdate({
        radio_id: latestSpec.id,
        naming_format: sess.recipe.radio_target.naming_format,
        bands: filterBandsForSpec(
          sess.recipe.radio_target.bands,
          latestSpec,
          sess.recipe.mode === "AVIATION_PLANNER",
        ),
        include_gmrs_std: supportsGmrs && sess.recipe.sequence_order.includes("TEMPLATE:gmrs_channels"),
        radio_changed: false,
      });
      return;
    }
    this.workspace.reconcileSessionRadioSpec();
  }

  /**
   * Handles serialize active plan.
   * @param message — message input parameter.
   */
  private serializeActivePlan(message = ""): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.recipe || !sess.codeplug || !sess.radio_spec) {
      return { active: false };
    }
    this.workspace.reconcileSessionRadioSpec();
    return {
      active: true,
      message,
      recipe: sess.recipe,
      radio_spec: sess.radio_spec,
      naming_previews: buildNamingPreviews(sess.radio_spec, sess.recipe.mode),
      codeplug: {
        name: sess.codeplug.name,
        total_channels: sess.codeplug.channels.length,
        channels: sess.codeplug.channels.map(serializeChannel),
      },
      summary: sess.summary_data,
      map_data: sess.map_data,
      notices: sess.notices,
      band_colors: BAND_COLORS,
      default_export_filename: defaultExportFilename(sess.recipe, sess.radio_spec),
      can_undo: sess.undo_stack.length > 0,
      undo_count: sess.undo_stack.length,
      undo_label: sess.undo_stack.length > 0 ? sess.undo_stack[sess.undo_stack.length - 1].label : "",
    };
  }

  /**
   * Handles asynchronously.
   * @param req — req input parameter.
   */
  async handle(req: RouterRequest): Promise<RouterResponse> {
    const method = req.method.toUpperCase();
    const p = req.pathname.replace(/\/+$/, "") || "/";

    try {
      // ─── Client unload (no-op in Electron) ────────────────────────────────
      if (method === "POST" && p === "/api/client/unload") {
        return jsonResponse({ ok: true, shutdown_scheduled: false });
      }

      if (method === "POST" && p === "/api/diagnostics/bug-report") {
        const body = parseJsonBody(req.bodyText);
        const title = cleanSingleLine(body.title ?? "", 160);
        const errorMessage = String(body.error ?? "").slice(0, 2000);
        const context = cleanSingleLine(body.context ?? "", 400);
        return jsonResponse(
          buildGitHubBugReport({
            appName: "W5CDN RadioPlanner",
            appVersion: this.appVersion,
            title,
            errorMessage,
            context,
            logDirs: [this.workspace.baseDir],
          }),
        );
      }

      if (method === "GET" && p === "/api/suite/apps") {
        return jsonResponse(discoverInstalledSuiteApps(this.suiteDiscoveryOpts));
      }

      if (method === "POST" && p === "/api/suite/launch") {
        const body = parseJsonBody(req.bodyText);
        const targetId = cleanSingleLine(body.app_id, 40) as SuiteAppId;
        const res = launchInstalledSuiteApp(targetId, this.suiteDiscoveryOpts);
        return jsonResponse(res, res.ok ? 200 : 400);
      }

      // ─── Workspace reload (hand-edited files on disk) ─────────────────────
      if (method === "POST" && p === "/api/workspace/reload") {
        this.workspace.reloadAll();
        this.refreshActiveSessionForRadioChanges();
        return jsonResponse({
          reloaded: true,
          preferences: this.serializePreferences(),
          radios: this.serializeRadios(),
          templates: this.serializeTemplates(),
          recipes: this.serializeRecipes(),
          active_plan: this.serializeActivePlan(),
        });
      }

      // ─── Bootstrap Config ─────────────────────────────────────────────────
      if (method === "GET" && p === "/api/config") {
        const recipes = this.serializeRecipes();
        return jsonResponse({
          app_title: APP_TITLE,
          version: this.appVersion,
          install_mode: detectInstallMode(),
          utc_now: utcNowIso(),
          preferences: this.serializePreferences(),
          radios: this.serializeRadios(),
          templates: this.serializeTemplates(),
          recipes_count: recipes.length,
          recipes_dir: this.workspace.recipeMgr.recipesDir,
          config_dir: this.workspace.baseDir,
          cached_states: this.workspace.repeaterProvider.listCachedStateFiles(),
          band_colors: BAND_COLORS,
          cir_export_fields: CIR_EXPORT_FIELDS,
          active_plan: this.serializeActivePlan(),
        });
      }

      // ─── Preferences ──────────────────────────────────────────────────────
      if (method === "GET" && p === "/api/preferences") {
        return jsonResponse({
          preferences: this.serializePreferences(),
          cached_states: this.workspace.repeaterProvider.listCachedStateFiles(),
        });
      }

      if (method === "PUT" && p === "/api/preferences") {
        const body = parseJsonBody(req.bodyText);
        const cur = this.workspace.prefsMgr.preferences;
        const nextPrefs = { ...cur };

        if (body.callsign !== undefined && body.callsign !== null) {
          nextPrefs.callsign = cleanSingleLine(body.callsign, 24).toUpperCase() || "N0CALL";
        }
        if (body.operatorName !== undefined && body.operatorName !== null) {
          nextPrefs.operatorName = cleanSingleLine(body.operatorName, 80) || "Radio Operator";
        }
        if (body.operatorQth !== undefined && body.operatorQth !== null) {
          nextPrefs.operatorQth = cleanSingleLine(body.operatorQth, 120);
        }
        if (body.homeGrid !== undefined && body.homeGrid !== null) {
          nextPrefs.homeGrid = cleanSingleLine(body.homeGrid, 8).toUpperCase() || "EM22";
        }
        if (body.homeCounty !== undefined && body.homeCounty !== null) {
          nextPrefs.homeCounty = cleanSingleLine(body.homeCounty, 120) || "Smith";
        }
        if (body.homeState !== undefined && body.homeState !== null) {
          const st = cleanSingleLine(body.homeState, 4).toUpperCase();
          if (/^[A-Z]{2}$/.test(st)) nextPrefs.homeState = st;
        }
        if (body.lookupCacheTtlDays !== undefined && body.lookupCacheTtlDays !== null) {
          const n = Number(body.lookupCacheTtlDays);
          if (Number.isFinite(n) && n >= 1 && n <= 365) nextPrefs.lookupCacheTtlDays = Math.round(n);
        }
        if (body.defaultCorridorWidthMiles !== undefined && body.defaultCorridorWidthMiles !== null) {
          const n = Number(body.defaultCorridorWidthMiles);
          if (Number.isFinite(n) && n >= 5 && n <= 250) nextPrefs.defaultCorridorWidthMiles = Math.round(n);
        }
        if (body.defaultProximityRadiusMiles !== undefined && body.defaultProximityRadiusMiles !== null) {
          const n = Number(body.defaultProximityRadiusMiles);
          if (Number.isFinite(n) && n >= 5 && n <= 300) nextPrefs.defaultProximityRadiusMiles = Math.round(n);
        }
        if (body.lastProximityLocation !== undefined && body.lastProximityLocation !== null) {
          nextPrefs.lastProximityLocation = cleanSingleLine(body.lastProximityLocation, 120);
        }
        if (body.defaultDmrTalkgroups !== undefined && body.defaultDmrTalkgroups !== null) {
          nextPrefs.defaultDmrTalkgroups = cleanSingleLine(body.defaultDmrTalkgroups, 400);
        }
        if (body.defaultDstarUrcall !== undefined && body.defaultDstarUrcall !== null) {
          const ur = formatDstarUrcall(String(body.defaultDstarUrcall));
          nextPrefs.defaultDstarUrcall = ur || "CQCQCQ";
        }
        if (body.defaultDstarRpt2Mode !== undefined && body.defaultDstarRpt2Mode !== null) {
          nextPrefs.defaultDstarRpt2Mode =
            String(body.defaultDstarRpt2Mode).toUpperCase() === "LOCAL" ? "LOCAL" : "GATEWAY";
        }
        if (body.defaultDstarDigitalSquelch !== undefined && body.defaultDstarDigitalSquelch !== null) {
          nextPrefs.defaultDstarDigitalSquelch =
            String(body.defaultDstarDigitalSquelch).toLowerCase() === "code" ? "Code" : "Off";
        }
        if (body.defaultDstarDvCode !== undefined && body.defaultDstarDvCode !== null) {
          const n = Number(body.defaultDstarDvCode);
          if (Number.isFinite(n) && n >= 0 && n <= 99) nextPrefs.defaultDstarDvCode = Math.round(n);
        }
        if (body.defaultDstarPresets !== undefined && body.defaultDstarPresets !== null) {
          const rawPresets = String(body.defaultDstarPresets).replace(/[\r\n]+/g, " ").slice(0, 600);
          nextPrefs.defaultDstarPresets = rawPresets.trim() ? rawPresets : DEFAULT_DSTAR_PRESETS;
        }
        if (body.defaultExportsDir !== undefined && body.defaultExportsDir !== null) {
          nextPrefs.defaultExportsDir = cleanSingleLine(body.defaultExportsDir, 400);
        }
        if (body.primaryDmrId !== undefined) {
          nextPrefs.primaryDmrId = cleanSingleLine(body.primaryDmrId, 16) || null;
        }
        if (body.defaultRadioId !== undefined) {
          nextPrefs.defaultRadioId = cleanSingleLine(body.defaultRadioId, 64) || null;
        }
        if (body.channelNamingFormat !== undefined && body.channelNamingFormat !== null) {
          nextPrefs.channelNamingFormat = cleanSingleLine(body.channelNamingFormat, 32);
        }
        if (body.distanceUnit !== undefined && body.distanceUnit !== null) {
          nextPrefs.distanceUnit = cleanSingleLine(body.distanceUnit, 16);
        }
        if (body.repeaterMaxAgeDays !== undefined && body.repeaterMaxAgeDays !== null) {
          const n = Number(body.repeaterMaxAgeDays);
          if (Number.isFinite(n) && n >= 1 && n <= 365) nextPrefs.repeaterMaxAgeDays = Math.round(n);
        }
        if (body.webPort !== undefined && body.webPort !== null) {
          const n = Number(body.webPort);
          if (Number.isFinite(n) && n >= 1 && n <= 65535) nextPrefs.webPort = Math.round(n);
        }
        if (body.colorTheme !== undefined && body.colorTheme !== null) {
          nextPrefs.colorTheme = cleanSingleLine(body.colorTheme, 32);
        }
        if (body.fontFamily !== undefined && body.fontFamily !== null) {
          nextPrefs.fontFamily = cleanSingleLine(body.fontFamily, 32);
        }
        if (body.monoFont !== undefined && body.monoFont !== null) {
          nextPrefs.monoFont = cleanSingleLine(body.monoFont, 32);
        }
        if (body.uiFontSize !== undefined && body.uiFontSize !== null) {
          const n = Number(body.uiFontSize);
          if (Number.isFinite(n)) nextPrefs.uiFontSize = Math.max(11, Math.min(22, Math.round(n)));
        }
        if (body.lcdFontSize !== undefined && body.lcdFontSize !== null) {
          const n = Number(body.lcdFontSize);
          if (Number.isFinite(n)) nextPrefs.lcdFontSize = Math.max(12, Math.min(26, Math.round(n)));
        }
        if (body.panelLayout && typeof body.panelLayout === "object" && !Array.isArray(body.panelLayout)) {
          const currentLayout = sanitizePanelLayout(cur.panelLayout);
          const merged = { ...currentLayout };
          for (const [k, v] of Object.entries(body.panelLayout as Record<string, unknown>)) {
            if (k in currentLayout && v && typeof v === "object" && !Array.isArray(v)) {
              merged[k] = { ...currentLayout[k], ...(v as Record<string, unknown>) };
            }
          }
          nextPrefs.panelLayout = sanitizePanelLayout(merged);
        }

        this.workspace.prefsMgr.savePreferences(nextPrefs);

        const curTokens = this.workspace.prefsMgr.getEffectiveTokens();
        const nextTokens = { ...curTokens };
        let tokensChanged = false;
        let qrzCredsChanged = false;
        let qrzTouched = false;

        if (body.clearRepeaterBookApiKey === true) {
          nextTokens.repeaterBookApiKey = null;
          tokensChanged = true;
        } else if (typeof body.repeaterBookApiKey === "string" && body.repeaterBookApiKey.trim()) {
          nextTokens.repeaterBookApiKey = cleanSingleLine(body.repeaterBookApiKey, 256);
          tokensChanged = true;
        }

        if (body.repeaterBookUserAgent !== undefined) {
          nextTokens.repeaterBookUserAgent = cleanSingleLine(body.repeaterBookUserAgent, 256) || null;
          tokensChanged = true;
        }

        if (body.radioIdUsername !== undefined) {
          nextTokens.radioIdUsername = cleanSingleLine(body.radioIdUsername, 32).toUpperCase() || null;
          tokensChanged = true;
        }

        if (body.clearRadioIdApiKey === true) {
          nextTokens.radioIdApiKey = null;
          tokensChanged = true;
        } else if (typeof body.radioIdApiKey === "string" && body.radioIdApiKey.trim()) {
          nextTokens.radioIdApiKey = cleanSingleLine(body.radioIdApiKey, 256);
          tokensChanged = true;
        }

        if (body.qrzUsername !== undefined) {
          const nextUser = cleanSingleLine(body.qrzUsername, 120) || null;
          if (nextUser !== curTokens.qrzUsername) qrzCredsChanged = true;
          nextTokens.qrzUsername = nextUser;
          tokensChanged = true;
          qrzTouched = true;
        }

        if (body.clearQrzPassword === true) {
          if (curTokens.qrzPassword) qrzCredsChanged = true;
          nextTokens.qrzPassword = null;
          tokensChanged = true;
          qrzTouched = true;
        } else if (typeof body.qrzPassword === "string" && body.qrzPassword.trim()) {
          if (/[\x00\r\n]/.test(body.qrzPassword)) {
            throw new ApiError(400, "Password cannot contain newline or NUL characters.");
          }
          const nextPass = body.qrzPassword.trim().slice(0, 200);
          if (nextPass !== curTokens.qrzPassword) qrzCredsChanged = true;
          nextTokens.qrzPassword = nextPass;
          tokensChanged = true;
          qrzTouched = true;
        }

        if (qrzCredsChanged) {
          nextTokens.qrzStatus = "unverified";
        }

        if (tokensChanged) {
          const sharedQrzMissing = !fs.existsSync(this.workspace.prefsMgr.getSharedQrzConfigPath());
          const shouldSyncQrz =
            qrzCredsChanged || (qrzTouched && sharedQrzMissing && Boolean(nextTokens.qrzUsername || nextTokens.qrzPassword));
          this.workspace.prefsMgr.saveTokens(nextTokens, { syncSharedQrz: shouldSyncQrz });
          this.workspace.repeaterProvider.apiKey = nextTokens.repeaterBookApiKey;
          this.workspace.repeaterProvider.userAgent = nextTokens.repeaterBookUserAgent;
          this.workspace.repeaterProvider.lastStatus = nextTokens.repeaterBookApiKey ? "CONFIGURED" : "NO_KEY";
          this.workspace.lookupService = new CallsignLookupService(
            nextTokens.qrzUsername,
            nextTokens.qrzPassword,
            path.basename(path.dirname(this.workspace.baseDir)).toLowerCase() === "w5cdn"
              ? path.resolve(this.workspace.baseDir, "..", "shared")
              : path.join(this.workspace.baseDir, "shared"),
          );
        }

        return jsonResponse({
          preferences: this.serializePreferences(),
          cached_states: this.workspace.repeaterProvider.listCachedStateFiles(),
        });
      }

      // ─── Callsign Lookup & QRZ Test ───────────────────────────────────────
      if (method === "GET" && p.startsWith("/api/lookup/")) {
        const callsign = decodeURIComponent(p.slice("/api/lookup/".length));
        const cleaned = cleanSingleLine(callsign, 24).toUpperCase();
        const ttlDays = this.workspace.prefsMgr.preferences.lookupCacheTtlDays || 30;
        const effTokens = this.workspace.prefsMgr.getEffectiveTokens();
        this.workspace.lookupService = new CallsignLookupService(
          effTokens.qrzUsername,
          effTokens.qrzPassword,
          path.dirname(this.workspace.prefsMgr.getSharedQrzConfigPath()),
        );
        const res = await this.workspace.lookupService.lookup(cleaned, ttlDays);
        if (!res) {
          return jsonResponse({ found: false, callsign: cleaned, error: "Callsign not found or offline." });
        }
        return jsonResponse({ found: true, ...res });
      }

      if (method === "POST" && p === "/api/preferences/test-qrz") {
        const body = parseJsonBody(req.bodyText);
        const tokens = this.workspace.prefsMgr.getEffectiveTokens();
        const user =
          typeof body.qrzUsername === "string" && body.qrzUsername.trim()
            ? cleanSingleLine(body.qrzUsername, 120)
            : tokens.qrzUsername || "";
        const pwd =
          typeof body.qrzPassword === "string" && body.qrzPassword.trim()
            ? body.qrzPassword.trim()
            : tokens.qrzPassword || "";
        const tester = new CallsignLookupService(user, pwd);
        const result = await tester.testQrzLogin();
        const usingEffective =
          user === (tokens.qrzUsername || "") &&
          pwd === (tokens.qrzPassword || "") &&
          Boolean(tokens.qrzUsername && tokens.qrzPassword);
        let qrzStatus = result.ok ? "verified" : "invalid";
        if (usingEffective || (!body.qrzUsername && !body.qrzPassword)) {
          qrzStatus = this.workspace.prefsMgr.recordQrzVerificationResult(Boolean(result.ok));
        }
        return jsonResponse({ ...result, qrzVerified: Boolean(result.ok), qrzStatus });
      }

      if (method === "POST" && p === "/api/preferences/test-repeaterbook") {
        const body = parseJsonBody(req.bodyText);
        const tokens = this.workspace.prefsMgr.tokens;
        const key =
          typeof body.repeaterBookApiKey === "string" && body.repeaterBookApiKey.trim()
            ? cleanSingleLine(body.repeaterBookApiKey, 256)
            : tokens.repeaterBookApiKey || "";
        const userAgent =
          body.repeaterBookUserAgent !== undefined
            ? cleanSingleLine(body.repeaterBookUserAgent, 256) || null
            : tokens.repeaterBookUserAgent;
        return jsonResponse(await this.workspace.repeaterProvider.testApiKey(key, userAgent));
      }

      // ─── NWS Alerts ───────────────────────────────────────────────────────
      if (method === "GET" && p === "/api/nws/plan-alerts") {
        const rawStates = (req.query.get("states") || "").trim();
        const targetStates = rawStates
          ? rawStates.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
          : Array.isArray(this.workspace.session.summary_data.states)
            ? (this.workspace.session.summary_data.states as string[])
            : [];
        return jsonResponse(await this.workspace.nwsService.getAlertsForStates(targetStates));
      }

      // ─── Geolocation ──────────────────────────────────────────────────────
      if (method === "GET" && p === "/api/geolocate") {
        const latStr = req.query.get("lat");
        const lonStr = req.query.get("lon");
        if (latStr !== null && lonStr !== null) {
          const lat = Number(latStr);
          const lon = Number(lonStr);
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            const loc = await this.workspace.geocoder.reverseGeocode(lat, lon);
            return jsonResponse({ ok: true, location: loc || `${lat.toFixed(4)}, ${lon.toFixed(4)}`, lat, lon });
          }
        }
        const detected = await this.workspace.geocoder.geolocateByIp();
        if (detected) {
          return jsonResponse({ ok: true, location: detected.label, ...detected });
        }
        return jsonResponse({ ok: false, error: "Unable to detect current location." });
      }

      // ─── Plan Current & Generate ──────────────────────────────────────────
      if (method === "GET" && p === "/api/plan/current") {
        return jsonResponse(this.serializeActivePlan());
      }

      if (method === "POST" && p === "/api/plan/generate") {
        return jsonResponse(await this.handlePlanGenerate(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/plan/save-as-template") {
        return jsonResponse(this.handleSavePlanAsTemplate(parseJsonBody(req.bodyText)));
      }

      // ─── Codeplug Operations ──────────────────────────────────────────────
      if (method === "POST" && p === "/api/codeplug/update") {
        return jsonResponse(this.handleCodeplugUpdate(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/codeplug/delete-channels") {
        return jsonResponse(this.handleDeleteChannels(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/codeplug/undo-delete") {
        return jsonResponse(this.handleUndoDelete());
      }

      const netLoggerPresetMatch = p.match(/^\/api\/codeplug\/channels\/(\d+)\/net-logger-preset$/);
      if (method === "GET" && netLoggerPresetMatch) {
        return jsonResponse(this.handleChannelNetLoggerPreset(parseInt(netLoggerPresetMatch[1], 10)));
      }

      const editChannelMatch = p.match(/^\/api\/codeplug\/channels\/(\d+)$/);
      if (method === "PATCH" && editChannelMatch) {
        return jsonResponse(this.handleEditChannel(parseInt(editChannelMatch[1], 10), parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/codeplug/expand-dmr") {
        return jsonResponse(this.handleExpandDmr());
      }

      if (method === "POST" && p === "/api/codeplug/expand-dstar") {
        return jsonResponse(this.handleExpandDstar());
      }

      if (method === "GET" && p === "/api/codeplug/report") {
        return jsonResponse(this.handleCodeplugReport());
      }

      if (method === "POST" && p === "/api/codeplug/export") {
        return this.handleCodeplugExport(parseJsonBody(req.bodyText));
      }

      if (method === "POST" && p === "/api/codeplug/export-by-band") {
        return jsonResponse(this.handleCodeplugExportByBand(parseJsonBody(req.bodyText)));
      }

      // ─── Recipes API (+ Export YAML) ──────────────────────────────────────
      if (method === "GET" && p === "/api/recipes") {
        return jsonResponse({
          recipes_dir: this.workspace.recipeMgr.recipesDir,
          recipes: this.serializeRecipes(),
        });
      }

      if (method === "POST" && p === "/api/recipes/save") {
        const body = parseJsonBody(req.bodyText);
        const sess = this.workspace.session;
        if (!sess.recipe || !sess.codeplug || !sess.radio_spec) {
          throw new ApiError(400, "No active recipe to save.");
        }
        const nextName = cleanSingleLine(body.name ?? sess.recipe.name, 100) || sess.recipe.name;
        const nextDesc = cleanSingleLine(body.description ?? sess.recipe.description, 300);
        sess.recipe = {
          ...sess.recipe,
          name: nextName,
          description: nextDesc,
        };
        sess.codeplug = {
          ...sess.codeplug,
          name: nextName,
        };
        this.workspace.saveSession();
        const saved = this.workspace.recipeMgr.saveRecipe(sess.recipe);
        return jsonResponse({
          saved: true,
          filename: saved.filename,
          path: saved.fullPath,
          message: `Saved radio-agnostic recipe '${sess.recipe.name}' to ${saved.filename}`,
          recipes: this.serializeRecipes(),
          active_plan: this.serializeActivePlan(),
        });
      }

      if (method === "POST" && p === "/api/recipes/upload") {
        const body = parseJsonBody(req.bodyText);
        const yamlText = typeof body.yaml_text === "string" ? body.yaml_text : "";
        const filename = cleanSingleLine(body.filename ?? "uploaded_recipe.yaml", 120) || "uploaded_recipe.yaml";
        const imported = this.workspace.recipeMgr.importRecipeYaml(yamlText, filename);
        return jsonResponse({
          uploaded: true,
          filename: imported.filename,
          recipe: imported.recipe,
          recipes: this.serializeRecipes(),
        });
      }

      const recipeSaveTemplateMatch = p.match(/^\/api\/recipes\/([^/]+)\/save-as-template$/);
      if (method === "POST" && recipeSaveTemplateMatch) {
        const fname = decodeURIComponent(recipeSaveTemplateMatch[1]);
        return jsonResponse(await this.handleSaveRecipeAsTemplate(fname, parseJsonBody(req.bodyText)));
      }

      const recipeExportMatch = p.match(/^\/api\/recipes\/([^/]+)\/export$/);
      if (method === "GET" && recipeExportMatch) {
        const fname = decodeURIComponent(recipeExportMatch[1]);
        const item = this.workspace.recipeMgr.getRecipe(fname);
        return textDownloadResponse(item.rawYaml, "application/x-yaml; charset=utf-8", item.filename);
      }

      const recipeItemMatch = p.match(/^\/api\/recipes\/([^/]+)$/);
      if (recipeItemMatch) {
        const fname = decodeURIComponent(recipeItemMatch[1]);
        if (method === "GET") {
          const item = this.workspace.recipeMgr.getRecipe(fname);
          return jsonResponse({ filename: item.filename, recipe: item.recipe });
        }
        if (method === "DELETE") {
          const deleted = this.workspace.recipeMgr.deleteRecipe(fname);
          if (!deleted) throw new ApiError(404, "Recipe file not found.");
          return jsonResponse({ deleted: true, filename: fname, recipes: this.serializeRecipes() });
        }
      }

      // ─── Templates API (+ Export YAML) ────────────────────────────────────
      if (method === "GET" && p === "/api/templates") {
        return jsonResponse({
          core_templates_dir: this.workspace.templateMgr.appDir,
          user_templates_dir: this.workspace.templateMgr.userDir,
          templates: this.serializeTemplates(),
        });
      }

      if (method === "POST" && p === "/api/templates") {
        return jsonResponse(this.handleSaveTemplate(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/templates/import") {
        return jsonResponse(this.handleImportTemplate(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/templates/import-net-logger") {
        const body = parseJsonBody(req.bodyText);
        const cleanId = sanitizeSlug(String(body.id ?? "net_logger_presets"), "net_logger_presets");
        const tpl = parseNetLoggerJsonToTemplate({
          cleanId,
          name: String(body.name ?? "W5CDN Net Logger Presets"),
          description: String(body.description ?? "Imported from W5CDN Net Logger net_type_defaults JSON"),
          tagText: String(body.tagText ?? "NETLOG"),
          rawJson: String(body.json_text ?? ""),
        });
        this.workspace.templateMgr.saveTemplate(tpl);
        return jsonResponse({
          imported: true,
          id: tpl.id,
          message: `Imported ${tpl.channels.length} Net Logger preset(s) into template '${tpl.name}'.`,
          templates: this.serializeTemplates(),
        });
      }

      const tplExportMatch = p.match(/^\/api\/templates\/([^/]+)\/export$/);
      if (method === "GET" && tplExportMatch) {
        const tplId = decodeURIComponent(tplExportMatch[1]);
        const exported = this.workspace.templateMgr.exportTemplateYaml(tplId);
        return textDownloadResponse(exported.yaml, "application/x-yaml; charset=utf-8", exported.filename);
      }

      const tplDeleteMatch = p.match(/^\/api\/templates\/([^/]+)$/);
      if (method === "DELETE" && tplDeleteMatch) {
        const tplId = cleanSingleLine(decodeURIComponent(tplDeleteMatch[1]), 64);
        const deleted = this.workspace.templateMgr.deleteTemplate(tplId);
        if (!deleted) throw new ApiError(404, `Template '${tplId}' not found.`);
        return jsonResponse({ deleted: true, id: tplId, templates: this.serializeTemplates() });
      }

      // ─── Radios API (+ Export YAML & Validated Import YAML) ───────────────
      if (method === "GET" && p === "/api/radios") {
        return jsonResponse({ radios: this.serializeRadios() });
      }

      if (method === "POST" && p === "/api/radios/import") {
        const body = parseJsonBody(req.bodyText);
        const yamlText = typeof body.yaml_text === "string" ? body.yaml_text : String(body.content ?? "");
        const filename = cleanSingleLine(body.filename ?? "imported_radio.yaml", 120) || "imported_radio.yaml";
        const spec = this.workspace.radioMgr.importRadioYaml(yamlText, filename);
        this.refreshActiveSessionForRadioChanges();
        return jsonResponse({
          imported: true,
          radio: spec,
          message: `Validated and imported radio profile '${spec.brand} ${spec.model}' (${spec.id}).`,
          radios: this.serializeRadios(),
          active_plan: this.serializeActivePlan(),
        });
      }

      if (method === "POST" && p === "/api/radios") {
        return jsonResponse(this.handleSaveRadio(parseJsonBody(req.bodyText)));
      }

      const radioExportMatch = p.match(/^\/api\/radios\/([^/]+)\/export$/);
      if (method === "GET" && radioExportMatch) {
        const radioId = decodeURIComponent(radioExportMatch[1]);
        const exported = this.workspace.radioMgr.exportRadioYaml(radioId);
        return textDownloadResponse(exported.yaml, "application/x-yaml; charset=utf-8", exported.filename);
      }

      const radioPreviewsMatch = p.match(/^\/api\/radios\/([^/]+)\/naming-previews$/);
      if (method === "GET" && radioPreviewsMatch) {
        const radioId = decodeURIComponent(radioPreviewsMatch[1]);
        const mode = req.query.get("mode") || "ROUTE_CORRIDOR";
        const spec = this.workspace.radioMgr.getRadio(radioId);
        return jsonResponse({
          radio: spec,
          naming_previews: buildNamingPreviews(spec, mode),
        });
      }

      const radioDeleteMatch = p.match(/^\/api\/radios\/([^/]+)$/);
      if (method === "DELETE" && radioDeleteMatch) {
        const radioId = cleanSingleLine(decodeURIComponent(radioDeleteMatch[1]), 64);
        const deleted = this.workspace.radioMgr.deleteRadio(radioId);
        if (!deleted) throw new ApiError(404, `Radio '${radioId}' not found.`);
        this.refreshActiveSessionForRadioChanges();
        return jsonResponse({
          deleted: true,
          id: radioId,
          radios: this.serializeRadios(),
          active_plan: this.serializeActivePlan(),
        });
      }

      // ─── Backup & Restore ─────────────────────────────────────────────────
      if (method === "GET" && p === "/api/backup/export") {
        const includeTokens = req.query.get("include_tokens") === "true" || req.query.get("include_tokens") === "1";
        const buf = await createConfigBackupZipBytes(this.workspace, {
          includeTokens,
          appVersion: this.appVersion,
        });
        const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "_");
        return {
          status: 200,
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="radioplanner_backup_${stamp}.zip"`,
          },
          body: buf,
        };
      }

      if (method === "POST" && p === "/api/backup/restore") {
        const rawBuf = req.bodyBuffer ?? Buffer.from(req.bodyText ?? "", "utf-8");
        const res = await restoreConfigBackupZipBytes(this.workspace, rawBuf);
        this.refreshActiveSessionForRadioChanges();
        return jsonResponse({
          ...res,
          preferences: this.serializePreferences(),
          radios: this.serializeRadios(),
          templates: this.serializeTemplates(),
          recipes: this.serializeRecipes(),
          active_plan: this.serializeActivePlan(),
        });
      }

      // ─── Update Check & Apply (GitHub Releases) ───────────────────────────
      if (method === "GET" && p === "/api/update/check") {
        return jsonResponse(await this.handleUpdateCheck());
      }

      if (method === "GET" && p === "/api/update/progress") {
        return jsonResponse({ ...this.updateProgress });
      }

      if (method === "POST" && p === "/api/update/apply") {
        return jsonResponse(await this.handleUpdateApply());
      }

      return jsonResponse({ detail: "API endpoint not found." }, 404);
    } catch (err) {
      if (err instanceof ApiError) {
        return jsonResponse({ detail: err.message, ...(err.detail ? { info: err.detail } : {}) }, err.status);
      }
      if (err instanceof YamlDiagnosticError) {
        return jsonResponse({ detail: err.formatReport(), diagnostic: err.toPayload() }, 400);
      }
      const msg = err instanceof Error ? err.message : "Internal server error";
      if (/not found/i.test(msg)) {
        return jsonResponse({ detail: msg }, 404);
      }
      if (/unsafe filename|escapes base directory|invalid|required/i.test(msg)) {
        return jsonResponse({ detail: msg }, 400);
      }
      return jsonResponse({ detail: msg }, 500);
    }
  }

  /**
   * Handles plan generate asynchronously.
   * @param body — body input parameter.
   */
  private async handlePlanGenerate(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const mode = String(body.mode ?? "ROUTE_CORRIDOR").trim().toUpperCase();
    if (mode !== "ROUTE_CORRIDOR" && mode !== "PROXIMITY_SEARCH" && mode !== "AVIATION_PLANNER") {
      throw new ApiError(400, `Unsupported planner mode: ${mode}`);
    }

    const includeSimplex = body.include_simplex !== undefined ? Boolean(body.include_simplex) : true;
    const repeaterAccess = Array.isArray(body.repeater_access)
      ? body.repeater_access.map((a) => String(a).trim().toUpperCase()).filter(Boolean)
      : ["OPEN"];
    if (repeaterAccess.length === 0) repeaterAccess.push("OPEN");

    let sequenceOrder = Array.isArray(body.sequence_order)
      ? body.sequence_order.map((s) => String(s).trim()).filter(Boolean)
      : [];

    const allRadios = this.workspace.radioMgr.listRadios();
    if (allRadios.length === 0) {
      throw new ApiError(500, "No target radio hardware specs configured.");
    }

    let radioId: string;
    const reqRadioId = typeof body.radio_id === "string" ? body.radio_id.trim() : "";
    if (reqRadioId && this.workspace.radioMgr.hasRadio(reqRadioId)) {
      radioId = reqRadioId;
    } else if (this.workspace.session.radio_spec && this.workspace.radioMgr.hasRadio(this.workspace.session.radio_spec.id)) {
      radioId = this.workspace.session.radio_spec.id;
    } else {
      const defPref = this.workspace.prefsMgr.preferences.defaultRadioId;
      radioId = defPref && this.workspace.radioMgr.hasRadio(defPref) ? defPref : allRadios[0].id;
      if (mode === "AVIATION_PLANNER" && !hasBand(this.workspace.radioMgr.getRadio(radioId).supportedBands, "Airband")) {
        const airRadio = allRadios.find((r) => hasBand(r.supportedBands, "Airband"));
        if (airRadio) radioId = airRadio.id;
      }
    }

    const radioSpec = this.workspace.radioMgr.getRadio(radioId);
    const radioSupportsGmrs = hasBand(radioSpec.supportedBands, "GMRS");
    if (!radioSupportsGmrs) {
      sequenceOrder = sequenceOrder.filter((k) => k !== "TEMPLATE:gmrs_channels");
    }
    const rawSubmittedBands = Array.isArray(body.bands)
      ? body.bands.map((b) => String(b).trim()).filter(Boolean)
      : [];
    const submittedBands = filterBandsForSpec(
      rawSubmittedBands,
      radioSpec,
      mode === "AVIATION_PLANNER",
    );
    let bands = submittedBands.length > 0 ? submittedBands : defaultBandsForRadio(radioSpec, mode, sequenceOrder);
    const submittedNaming = typeof body.naming_format === "string" ? body.naming_format.trim().toUpperCase() : "";
    const namingFormat = submittedNaming || this.smartDefaultNaming(radioSpec, mode);

    this.workspace.session.deleted_keys = new Set();
    this.workspace.session.undo_stack = [];

    const planDescription = cleanSingleLine(body.plan_description ?? "", 300);
    const notices: Array<{ level: string; message: string }> = [];
    const mapData: Record<string, unknown> = { center: [32.35, -95.3], zoom: 6, channels: [] };
    const summary: Record<string, unknown> = {
      title: "Plan Summary",
      subtitle: "",
      metric_badge: "",
      rows: [],
      band_counts: {},
      states: [],
    };

    let primaryChannels: RadioChannel[] = [];
    let recipe: RadioPlannerRecipe;

    if (mode === "ROUTE_CORRIDOR") {
      const rawWaypoints = Array.isArray(body.waypoints)
        ? body.waypoints
        : ["Tyler, TX", "Shreveport, LA", "Jackson, MS"];
      const waypoints = rawWaypoints.map((w) => cleanSingleLine(w, 120)).filter(Boolean);
      if (waypoints.length < 2) {
        throw new ApiError(400, "At least 2 waypoints are required for a route corridor.");
      }
      const corridorWidth = Math.max(1, Math.min(200, Number(body.corridor_width ?? 25) || 25));
      if (sequenceOrder.length === 0) {
        sequenceOrder = ["TEMPLATE:calling_channels", "ROUTE_PLAN", "TEMPLATE:noaa_wx_channels"];
      }
      if (radioSupportsGmrs && !hasBand(radioSpec.supportedBands, "2m")) {
        if (!sequenceOrder.includes("TEMPLATE:gmrs_channels")) {
          sequenceOrder = ["TEMPLATE:gmrs_channels", ...sequenceOrder];
        }
      }

      const resolvedPts: Array<{ name: string; lat: number; lon: number }> = [];
      for (const wp of waypoints) {
        const coords = await this.workspace.geocoder.geocode(wp);
        if (coords) {
          resolvedPts.push({ name: wp, lat: coords[0], lon: coords[1] });
        }
      }
      if (resolvedPts.length < 2) {
        throw new ApiError(400, `Could not geocode at least 2 waypoints from: ${waypoints.join(", ")}`);
      }

      const routeCoords: Array<[number, number]> = resolvedPts.map((pt) => [pt.lat, pt.lon]);
      const routeStates = identifyStatesForRoute(routeCoords, corridorWidth, waypoints);
      const rbRes = await this.workspace.repeaterProvider.getRepeatersForStates(routeStates, {
        allowedUse: repeaterAccess,
        includeGmrs: true,
      });
      for (const w of rbRes.warnings) {
        notices.push({ level: "warning", message: w });
      }
      const candidateChannels = includeSimplex
        ? rbRes.channels
        : rbRes.channels.filter((ch) => !channelIsSimplex(ch));

      const matches = RouteCorridorEngine.filterAndOrder(candidateChannels, routeCoords, corridorWidth);
      const wxMatches = RouteCorridorEngine.filterAndOrder(
        getOfflineWxStations(),
        routeCoords,
        Math.max(corridorWidth, 45),
      );
      primaryChannels = [...matches.map((m) => m.channel), ...wxMatches.map((m) => m.channel)];

      const cumulativeMiles: number[] = [0];
      let totalMiles = 0;
      for (let i = 1; i < resolvedPts.length; i++) {
        totalMiles += haversineMiles(
          resolvedPts[i - 1].lat,
          resolvedPts[i - 1].lon,
          resolvedPts[i].lat,
          resolvedPts[i].lon,
        );
        cumulativeMiles.push(totalMiles);
      }

      const startCity = waypoints[0].split(",")[0].trim();
      const endCity = waypoints[waypoints.length - 1].split(",")[0].trim();
      const customName = cleanSingleLine(body.plan_name ?? "", 100);
      const planName = customName || `${startCity}_to_${endCity}_Corridor`;

      recipe = {
        version: "1.0",
        mode: "ROUTE_CORRIDOR",
        name: planName,
        description: planDescription,
        corridor: { waypoints, corridor_width_miles: corridorWidth },
        proximity: null,
        aviation: null,
        radio_target: {
          radio_id: radioId,
          programmer_format: radioSpec.programmerType,
          include_simplex: includeSimplex,
          bands,
          modes: defaultModesForRadio(radioSpec, bands, "ROUTE_CORRIDOR"),
          repeater_access: repeaterAccess,
          naming_format: namingFormat,
        },
        sequence_order: sequenceOrder,
        export: { output_dir: "./exports", filename_pattern: null },
      };

      mapData.center = routeCoords[Math.floor(routeCoords.length / 2)];
      mapData.route_coords = routeCoords;
      mapData.waypoints = resolvedPts;
      summary.title = "Route Waypoints & Distance";
      summary.subtitle = `${resolvedPts.length} stops • ${totalMiles.toFixed(1)} miles`;
      summary.metric_badge = `${totalMiles.toFixed(1)} mi`;
      summary.rows = resolvedPts.map((pt, i) => ({
        label: pt.name || `Stop ${i + 1}`,
        value: `${cumulativeMiles[i].toFixed(1)} mi`,
      }));
      summary.states = routeStates;
    } else if (mode === "PROXIMITY_SEARCH") {
      const centerLoc = cleanSingleLine(body.center_location ?? "Dallas, TX", 120) || "Dallas, TX";
      const radiusMiles = Math.max(1, Math.min(300, Number(body.radius_miles ?? 50) || 50));
      if (sequenceOrder.length === 0) {
        sequenceOrder = ["TEMPLATE:calling_channels", "PROXIMITY_PLAN", "TEMPLATE:noaa_wx_channels"];
      }
      if (radioSupportsGmrs && !hasBand(radioSpec.supportedBands, "2m")) {
        if (!sequenceOrder.includes("TEMPLATE:gmrs_channels")) {
          sequenceOrder = ["TEMPLATE:gmrs_channels", ...sequenceOrder];
        }
      }

      const centerCoords = await this.workspace.geocoder.geocode(centerLoc);
      if (!centerCoords) {
        throw new ApiError(400, `Could not geocode center location '${centerLoc}'.`);
      }

      // Remember the user's chosen proximity center location for future sessions
      if (centerLoc && this.workspace.prefsMgr.preferences.lastProximityLocation !== centerLoc) {
        this.workspace.prefsMgr.savePreferences({
          ...this.workspace.prefsMgr.preferences,
          lastProximityLocation: centerLoc,
        });
      }

      const proxStates = identifyStatesForProximity(centerCoords[0], centerCoords[1], radiusMiles, centerLoc);
      const rbRes = await this.workspace.repeaterProvider.getRepeatersForStates(proxStates, {
        allowedUse: repeaterAccess,
        includeGmrs: true,
      });
      for (const w of rbRes.warnings) {
        notices.push({ level: "warning", message: w });
      }
      const candidateChannels = includeSimplex
        ? rbRes.channels
        : rbRes.channels.filter((ch) => !channelIsSimplex(ch));

      const matches = ProximityEngine.filterAndOrder(candidateChannels, centerCoords[0], centerCoords[1], radiusMiles);
      if (matches.length === 0) {
        const srcLabel = rbRes.sources.length ? rbRes.sources.join(", ") : "none";
        notices.push({
          level: "warning",
          message: `No repeaters found within ${Math.round(radiusMiles)} miles of '${centerLoc}' (${centerCoords[0].toFixed(3)}, ${centerCoords[1].toFixed(3)}; states: ${proxStates.join(", ") || "none"}; sources: ${srcLabel}). Try increasing the radius or verify your RepeaterBook API Key & User-Agent in Preferences.`,
        });
      }
      const wxMatches = ProximityEngine.filterAndOrder(
        getOfflineWxStations(),
        centerCoords[0],
        centerCoords[1],
        Math.max(radiusMiles, 50),
      );
      primaryChannels = [...matches.map((m) => m.channel), ...wxMatches.map((m) => m.channel)];

      // Build concentric distance rings (up to 4 rings)
      const ringCount = radiusMiles <= 20 ? 2 : radiusMiles <= 45 ? 3 : 4;
      const ringStep = radiusMiles / ringCount;
      const rings: Array<{ index: number; start_mi: number; end_mi: number; color: string; count: number }> = [];
      for (let r = 1; r <= ringCount; r++) {
        const startMi = (r - 1) * ringStep;
        const endMi = r * ringStep;
        const count = matches.filter((m) => (r === 1 ? m.distanceMiles <= endMi : m.distanceMiles > startMi && m.distanceMiles <= endMi)).length;
        rings.push({
          index: r,
          start_mi: Math.round(startMi),
          end_mi: Math.round(endMi),
          color: RING_COLORS[(r - 1) % RING_COLORS.length],
          count,
        });
      }

      const cityClean = centerLoc.split(",")[0].trim();
      const customName = cleanSingleLine(body.plan_name ?? "", 100);
      const planName = customName || `${cityClean}_Proximity_${Math.round(radiusMiles)}mi`;

      recipe = {
        version: "1.0",
        mode: "PROXIMITY_SEARCH",
        name: planName,
        description: planDescription,
        corridor: null,
        proximity: { center_location: centerLoc, radius_miles: radiusMiles },
        aviation: null,
        radio_target: {
          radio_id: radioId,
          programmer_format: radioSpec.programmerType,
          include_simplex: includeSimplex,
          bands,
          modes: defaultModesForRadio(radioSpec, bands, "PROXIMITY_SEARCH"),
          repeater_access: repeaterAccess,
          naming_format: namingFormat,
        },
        sequence_order: sequenceOrder,
        export: { output_dir: "./exports", filename_pattern: null },
      };

      mapData.center = [centerCoords[0], centerCoords[1]];
      mapData.waypoints = [{ name: centerLoc, lat: centerCoords[0], lon: centerCoords[1] }];
      mapData.rings = rings;
      summary.title = "Concentric Proximity Rings";
      summary.subtitle = `${centerLoc} • ${Math.round(radiusMiles)} mi radius`;
      summary.metric_badge = `${Math.round(radiusMiles)} mi radius`;
      summary.rows = rings.map((rg) => ({
        label: `Ring ${rg.index} (${rg.start_mi}–${rg.end_mi} mi)`,
        value: `${rg.count} ch`,
        color: rg.color,
      }));
      summary.states = proxStates;
    } else {
      // AVIATION_PLANNER
      const centerLoc = cleanSingleLine(body.center_location ?? "Tyler, TX", 120) || "Tyler, TX";
      const radiusMiles = Math.max(1, Math.min(300, Number(body.radius_miles ?? 35) || 35));
      if (sequenceOrder.length === 0) {
        sequenceOrder = ["AVIATION_BLOCK"];
      }

      if (!hasBand(radioSpec.supportedBands, "Airband")) {
        notices.push({
          level: "warning",
          message: `${radioSpec.brand} ${radioSpec.model} does not list 'Airband' (108–137 MHz AM) in its supported hardware bands. Airband channels are shown below for preview, or switch to an Airband-capable radio.`,
        });
      }

      const centerCoords = await this.workspace.geocoder.geocode(centerLoc);
      if (!centerCoords) {
        throw new ApiError(400, `Could not geocode center location '${centerLoc}'.`);
      }

      const hasTemplates = sequenceOrder.some((k) => k.startsWith("TEMPLATE:"));
      const activeBands = hasTemplates ? Array.from(new Set([...radioSpec.supportedBands, "Airband"])) : ["Airband"];
      const activeModes = hasTemplates ? Array.from(new Set([...radioSpec.supportedModes, "AM"])) : ["AM"];

      const engine = new AviationEngine(this.workspace.airportsProvider);
      const res = engine.discover(centerCoords[0], centerCoords[1], radiusMiles);
      primaryChannels = res.channels;

      if (res.airfields.length === 0) {
        notices.push({
          level: "warning",
          message: `No airfields found within ${Math.round(radiusMiles)} miles of '${centerLoc}'. Try increasing the search radius.`,
        });
      }

      const cityClean = centerLoc.split(",")[0].trim();
      const customName = cleanSingleLine(body.plan_name ?? "", 100);
      const planName = customName || `${cityClean}_Aviation_${Math.round(radiusMiles)}mi`;

      recipe = {
        version: "1.0",
        mode: "AVIATION_PLANNER",
        name: planName,
        description: planDescription,
        corridor: null,
        proximity: null,
        aviation: { center_location: centerLoc, radius_miles: radiusMiles },
        radio_target: {
          radio_id: radioId,
          programmer_format: radioSpec.programmerType,
          include_simplex: false,
          bands: activeBands,
          modes: activeModes,
          repeater_access: ["OPEN"],
          naming_format: namingFormat,
        },
        sequence_order: sequenceOrder,
        export: { output_dir: "./exports", filename_pattern: null },
      };

      bands = activeBands;
      mapData.center = [centerCoords[0], centerCoords[1]];
      mapData.waypoints = res.airfields.map(({ airfield }) => ({
        name: `${airfield.ident} (${airfield.name})`,
        lat: airfield.latitude,
        lon: airfield.longitude,
      }));
      summary.title = "Airfields Within Range";
      summary.subtitle = `${res.airfields.length} airfields within ${Math.round(radiusMiles)} mi`;
      summary.metric_badge = `${res.airfields.length} airfields`;
      summary.rows = res.airfields.map(({ airfield, distanceMiles }) => ({
        label: `${airfield.ident} — ${airfield.name}`,
        value: `${distanceMiles.toFixed(1)} mi`,
      }));
      summary.states = identifyStatesForProximity(centerCoords[0], centerCoords[1], radiusMiles, centerLoc);
    }

    const assemblySpec: TargetRadioSpec =
      mode === "AVIATION_PLANNER"
        ? {
            ...radioSpec,
            supportedBands: Array.from(new Set([...radioSpec.supportedBands, "Airband"])),
            supportedModes: Array.from(new Set([...radioSpec.supportedModes, "AM"])),
          }
        : radioSpec;

    const uncondensedSpec: TargetRadioSpec = {
      ...assemblySpec,
      maxNameLength: 64,
      allowDots: true,
      allowSpaces: true,
    };

    const dstarDefaults = this.getDstarDefaults();
    const rawAssembled = SequenceOrganizer.assemble({
      codeplugName: recipe.name,
      sequenceKeys: recipe.sequence_order,
      primaryChannels,
      targetSpec: uncondensedSpec,
      templateManager: this.workspace.templateMgr,
      allowedBands: bands,
      allowedModes: recipe.radio_target.modes,
      namingFormat: "STANDARD",
      dstarDefaults,
    });

    const codeplug = SequenceOrganizer.assemble({
      codeplugName: recipe.name,
      sequenceKeys: recipe.sequence_order,
      primaryChannels,
      targetSpec: assemblySpec,
      templateManager: this.workspace.templateMgr,
      allowedBands: bands,
      allowedModes: recipe.radio_target.modes,
      namingFormat,
      dstarDefaults,
    });

    if (codeplug.channels.length > radioSpec.maxChannels) {
      notices.push({
        level: "warning",
        message: `Plan contains ${codeplug.channels.length} channels, which exceeds ${radioSpec.brand} ${radioSpec.model}'s ${radioSpec.maxChannels}-channel memory limit.`,
      });
    }

    const primaryWxStations = primaryChannels.filter((ch) => channelBand(ch.rxFreq) === "WX");
    const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(
      codeplug.channels,
      bands,
      primaryWxStations,
    );
    mapData.channels = mapChannels;
    summary.band_counts = bandCounts;

    this.workspace.session.recipe = recipe;
    this.workspace.session.codeplug = codeplug;
    this.workspace.session.radio_spec = radioSpec;
    this.workspace.session.primary_channels = primaryChannels;
    this.workspace.session.raw_channels = [...rawAssembled.channels];
    this.workspace.session.map_data = mapData;
    this.workspace.session.summary_data = summary;
    this.workspace.session.notices = notices;
    this.workspace.saveSession();

    return this.serializeActivePlan(
      `Assembled ${codeplug.channels.length} channels for ${radioSpec.brand} ${radioSpec.model}.`,
    );
  }

  /**
   * Handles codeplug update.
   * @param body — body input parameter.
   */
  private handleCodeplugUpdate(body: Record<string, unknown>): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.recipe || !sess.codeplug) {
      throw new ApiError(400, "No active codeplug session.");
    }

    const radioId = String(body.radio_id ?? "").trim();
    const spec = this.workspace.radioMgr.getRadio(radioId);
    const reqBands = Array.isArray(body.bands) ? body.bands.map((b) => String(b).trim()).filter(Boolean) : [];
    const reqModes = Array.isArray(body.modes) ? body.modes.map((m) => String(m).trim().toUpperCase()).filter(Boolean) : [];
    const reqNaming = typeof body.naming_format === "string" ? body.naming_format.trim().toUpperCase() : "";
    const radioChanged = Boolean(body.radio_changed);
    const includeGmrsStd = Boolean(body.include_gmrs_std);
    const rawChanged = body.changed && typeof body.changed === "object" ? (body.changed as Record<string, unknown>) : null;
    const changeHint: BandModeChangeHint | null =
      rawChanged &&
      (rawChanged.kind === "band" || rawChanged.kind === "mode") &&
      typeof rawChanged.value === "string"
        ? { kind: rawChanged.kind, value: rawChanged.value, checked: Boolean(rawChanged.checked) }
        : null;

    const isRadioSwitch =
      radioChanged || (sess.radio_spec !== null && sess.radio_spec.id !== spec.id && reqBands.length === 0);
    const supportsGmrs = hasBand(spec.supportedBands, "GMRS");
    const isGmrsOnly = supportsGmrs && !hasBand(spec.supportedBands, "2m");
    const isAviationMode = sess.recipe.mode === "AVIATION_PLANNER";

    let activeNaming: string;
    let activeBands: string[];
    let activeModes: string[];
    let seq = [...sess.recipe.sequence_order];

    if (!supportsGmrs) {
      seq = seq.filter((k) => k !== "TEMPLATE:gmrs_channels");
    }

    if (isRadioSwitch) {
      activeNaming = !reqNaming || radioChanged ? this.smartDefaultNaming(spec, sess.recipe.mode) : reqNaming;
      if (isGmrsOnly && !seq.includes("TEMPLATE:gmrs_channels")) {
        seq = ["TEMPLATE:gmrs_channels", ...seq];
      }
      activeBands = defaultBandsForRadio(spec, sess.recipe.mode, seq);
      activeModes = defaultModesForRadio(spec, activeBands, sess.recipe.mode);
    } else {
      activeNaming = reqNaming || sess.recipe.radio_target.naming_format || this.smartDefaultNaming(spec, sess.recipe.mode);
      const baseBands =
        reqBands.length > 0 || changeHint?.kind === "band"
          ? filterBandsForSpec(reqBands, spec, isAviationMode)
          : filterBandsForSpec(sess.recipe.radio_target.bands, spec, isAviationMode);
      const baseModes =
        reqModes.length > 0 || changeHint?.kind === "mode"
          ? reqModes
          : sess.recipe.radio_target.modes && sess.recipe.radio_target.modes.length > 0
            ? sess.recipe.radio_target.modes
            : defaultModesForRadio(spec, baseBands, sess.recipe.mode);

      const reconciled = reconcileBandsAndModes({
        spec,
        bands: baseBands,
        modes: baseModes,
        changed: changeHint,
        isAviationMode,
      });
      activeBands = reconciled.bands;
      activeModes = reconciled.modes;

      if (supportsGmrs) {
        if (includeGmrsStd && hasBand(activeBands, "GMRS")) {
          if (!seq.includes("TEMPLATE:gmrs_channels")) seq = ["TEMPLATE:gmrs_channels", ...seq];
          if (!activeModes.includes("FM")) activeModes = ["FM", ...activeModes];
        } else if (includeGmrsStd && changeHint?.kind === "band" && changeHint.value.toLowerCase() === "gmrs" && changeHint.checked) {
          if (!seq.includes("TEMPLATE:gmrs_channels")) seq = ["TEMPLATE:gmrs_channels", ...seq];
          const gmrsCanonical = spec.supportedBands.find((b) => b.toLowerCase() === "gmrs") || "GMRS";
          if (!hasBand(activeBands, "GMRS")) activeBands.push(gmrsCanonical);
          if (!activeModes.includes("FM")) activeModes = ["FM", ...activeModes];
        } else {
          seq = seq.filter((k) => k !== "TEMPLATE:gmrs_channels");
        }
      }
    }

    const updatedRecipe: RadioPlannerRecipe = {
      ...sess.recipe,
      sequence_order: seq,
      radio_target: {
        ...sess.recipe.radio_target,
        radio_id: spec.id,
        programmer_format: spec.programmerType,
        naming_format: activeNaming,
        bands: activeBands,
        modes: activeModes,
      },
    };

    const assemblySpec: TargetRadioSpec =
      updatedRecipe.mode === "AVIATION_PLANNER"
        ? {
            ...spec,
            supportedBands: Array.from(new Set([...spec.supportedBands, "Airband"])),
            supportedModes: Array.from(new Set([...spec.supportedModes, "AM"])),
          }
        : spec;

    const dstarDefaults = this.getDstarDefaults();
    let assembled = SequenceOrganizer.assemble({
      codeplugName: updatedRecipe.name,
      sequenceKeys: updatedRecipe.sequence_order,
      primaryChannels: sess.primary_channels,
      targetSpec: assemblySpec,
      templateManager: this.workspace.templateMgr,
      allowedBands: activeBands,
      allowedModes: updatedRecipe.radio_target.modes,
      namingFormat: activeNaming,
      dstarDefaults,
    });

    if (sess.deleted_keys.size > 0) {
      const kept = assembled.channels.filter((ch) => !sess.deleted_keys.has(channelDeleteKey(ch)));
      assembled = { name: assembled.name, channels: renumberChannels(kept, spec.startChannel) };
    }

    const rawAssembled = SequenceOrganizer.assemble({
      codeplugName: updatedRecipe.name,
      sequenceKeys: updatedRecipe.sequence_order,
      primaryChannels: sess.primary_channels,
      targetSpec: { ...assemblySpec, maxNameLength: 64, allowDots: true, allowSpaces: true },
      templateManager: this.workspace.templateMgr,
      allowedBands: activeBands,
      allowedModes: updatedRecipe.radio_target.modes,
      namingFormat: "STANDARD",
      dstarDefaults,
    });

    const notices: Array<{ level: string; message: string }> = [];
    if (updatedRecipe.mode === "AVIATION_PLANNER" && !hasBand(spec.supportedBands, "Airband")) {
      notices.push({
        level: "warning",
        message: `${spec.brand} ${spec.model} does not list 'Airband' in its supported hardware bands.`,
      });
    }
    if (assembled.channels.length > spec.maxChannels) {
      notices.push({
        level: "warning",
        message: `Plan contains ${assembled.channels.length} channels, exceeding ${spec.brand} ${spec.model}'s ${spec.maxChannels}-channel limit.`,
      });
    }

    sess.recipe = updatedRecipe;
    sess.codeplug = assembled;
    sess.raw_channels = [...rawAssembled.channels];
    sess.radio_spec = spec;
    sess.notices = notices;

    const primaryWxStations = sess.primary_channels.filter((ch) => channelBand(ch.rxFreq) === "WX");
    const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(
      assembled.channels,
      activeBands,
      primaryWxStations,
    );
    sess.summary_data.band_counts = bandCounts;
    sess.map_data.channels = mapChannels;
    this.workspace.saveSession();

    const endSlot = assembled.channels.length > 0 ? spec.startChannel + assembled.channels.length - 1 : spec.startChannel;
    return this.serializeActivePlan(
      `Targeted ${spec.brand} ${spec.model} • Bands: ${activeBands.join(", ")} • Naming: ${activeNaming} (Slots ${spec.startChannel}..${endSlot})`,
    );
  }

  /**
   * Handles delete channels.
   * @param body — body input parameter.
   */
  private handleDeleteChannels(body: Record<string, unknown>): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.recipe || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug session.");
    }
    const slots = Array.isArray(body.slots) ? body.slots.map((s) => Number(s)).filter(Number.isFinite) : [];
    const selectedSet = new Set(slots);
    if (selectedSet.size === 0) {
      throw new ApiError(400, "No channel slots selected for deletion.");
    }

    const deletedChannels = sess.codeplug.channels.filter((ch) => selectedSet.has(ch.number));
    if (deletedChannels.length === 0) {
      throw new ApiError(404, "Selected channel slot(s) not found.");
    }

    sess.pushUndo(`Delete ${deletedChannels.length} channel(s)`);
    const remaining = sess.codeplug.channels.filter((ch) => !selectedSet.has(ch.number));

    if (sess.raw_channels.length === sess.codeplug.channels.length) {
      sess.raw_channels = sess.raw_channels.filter((_, idx) => !selectedSet.has(sess.codeplug!.channels[idx].number));
    }

    const delKeys = new Set(deletedChannels.map(channelDeleteKey));
    for (const k of delKeys) sess.deleted_keys.add(k);
    if (sess.primary_channels.length > 0) {
      sess.primary_channels = sess.primary_channels.filter((ch) => !delKeys.has(channelDeleteKey(ch)));
    }

    const renumbered = renumberChannels(remaining, sess.radio_spec.startChannel);
    sess.codeplug = { name: sess.codeplug.name, channels: renumbered };

    const primaryWxStations = sess.primary_channels.filter((ch) => channelBand(ch.rxFreq) === "WX");
    const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(
      renumbered,
      sess.recipe.radio_target.bands,
      primaryWxStations,
    );
    sess.summary_data.band_counts = bandCounts;
    sess.map_data.channels = mapChannels;
    this.workspace.saveSession();

    return this.serializeActivePlan(
      `Deleted ${deletedChannels.length} channel(s). Renumbered ${renumbered.length} remaining channel(s).`,
    );
  }

  /**
   * Handles undo delete.
   */
  private handleUndoDelete(): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.recipe || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug session.");
    }
    const snap = sess.popUndo();
    if (!snap) {
      throw new ApiError(400, "Nothing to undo.");
    }

    const restored = renumberChannels(snap.channels, sess.radio_spec.startChannel);
    sess.codeplug = { name: sess.codeplug.name, channels: restored };
    sess.raw_channels = [...snap.raw_channels];
    sess.primary_channels = [...snap.primary_channels];
    sess.deleted_keys = new Set(snap.deleted_keys);

    const primaryWxStations = sess.primary_channels.filter((ch) => channelBand(ch.rxFreq) === "WX");
    const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(
      restored,
      sess.recipe.radio_target.bands,
      primaryWxStations,
    );
    sess.summary_data.band_counts = bandCounts;
    sess.map_data.channels = mapChannels;
    this.workspace.saveSession();

    return this.serializeActivePlan(`Undid: ${snap.label} (${restored.length} channels).`);
  }

  /**
   * Handles edit channel.
   * @param slot — slot input parameter.
   * @param body — body input parameter.
   */
  private handleEditChannel(slot: number, body: Record<string, unknown>): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.recipe || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug session.");
    }
    const spec = sess.radio_spec;
    const idx = sess.codeplug.channels.findIndex((c) => c.number === slot);
    if (idx < 0) {
      throw new ApiError(404, `Channel slot ${slot} not found.`);
    }

    const cur = sess.codeplug.channels[idx];
    sess.pushUndo(`Edit slot #${slot} (${cur.name})`);

    const rx =
      body.rxFreq !== undefined && body.rxFreq !== null
        ? Number(Number(body.rxFreq).toFixed(5))
        : cur.rxFreq;
    if (!Number.isFinite(rx) || rx <= 0 || rx >= 3000) {
      throw new ApiError(400, "rxFreq must be between 0 and 3000 MHz.");
    }

    let offDir = cur.offsetDir;
    if (body.offsetDir !== undefined && body.offsetDir !== null) {
      const cand = String(body.offsetDir).trim();
      if (cand !== "off" && cand !== "+" && cand !== "-") {
        throw new ApiError(400, "offsetDir must be 'off', '+', or '-'.");
      }
      offDir = cand;
    }

    let offVal =
      body.offset !== undefined && body.offset !== null
        ? Number(Math.abs(Number(body.offset)).toFixed(5))
        : cur.offset;
    let tx = rx;
    if (offDir === "+") tx = Number((rx + offVal).toFixed(5));
    else if (offDir === "-") tx = Number((rx - offVal).toFixed(5));
    else offVal = 0.0;

    let newName = cur.name;
    if (body.name !== undefined && body.name !== null) {
      let cleaned = cleanSingleLine(body.name, 64);
      if (!cleaned) throw new ApiError(400, "Channel LCD name cannot be empty.");
      if (!spec.allowDots) cleaned = cleaned.replace(/\./g, "");
      if (!spec.allowSpaces) cleaned = cleaned.replace(/ /g, "");
      newName = cleaned.slice(0, spec.maxNameLength);
    }

    let toneMode = cur.toneMode;
    if (body.toneMode !== undefined && body.toneMode !== null) {
      const cand = String(body.toneMode).trim();
      if (!["None", "Tone", "TSQL", "DCS", "DTCS"].includes(cand)) {
        throw new ApiError(400, "Invalid toneMode.");
      }
      toneMode = cand;
    }

    let ctcss = cur.ctcss;
    let rxCtcss = cur.rxCtcss;
    let dcs = cur.dcs;
    let rxDcs = cur.rxDcs;
    if (toneMode === "None") {
      ctcss = "None";
      rxCtcss = "None";
      dcs = "None";
      rxDcs = "None";
    } else if (toneMode === "Tone" || toneMode === "TSQL") {
      if (body.ctcss !== undefined && body.ctcss !== null) {
        ctcss = cleanSingleLine(body.ctcss, 12) || "88.5";
      } else if (ctcss === "None") {
        ctcss = "88.5";
      }
      rxCtcss = toneMode === "TSQL" ? ctcss : "None";
      dcs = "None";
      rxDcs = "None";
    } else if (toneMode === "DCS" || toneMode === "DTCS") {
      if (body.dcs !== undefined && body.dcs !== null) {
        dcs = cleanSingleLine(body.dcs, 12).replace(/^[Dd]+/, "") || "023";
      } else if (dcs === "None") {
        dcs = "023";
      }
      rxDcs = dcs;
      ctcss = "None";
      rxCtcss = "None";
    }

    const modeVal = body.mode ? cleanSingleLine(body.mode, 12).toUpperCase() : cur.mode;
    let powerVal = cur.power;
    if (body.power !== undefined && body.power !== null) {
      const pRaw = cleanSingleLine(body.power, 12);
      const pCap = pRaw ? pRaw[0].toUpperCase() + pRaw.slice(1).toLowerCase() : "";
      if (pCap === "High" || pCap === "Mid" || pCap === "Low") powerVal = pCap;
    }

    const nextCallsign =
      body.callsign !== undefined ? cleanSingleLine(body.callsign, 16).toUpperCase() || null : cur.callsign;
    const isDvMode = modeVal === "DV" || modeVal === "D-STAR" || modeVal === "DSTAR";
    const normalizedMode = isDvMode ? "DV" : modeVal;

    const dstarDefaults = this.getDstarDefaults();
    let urcall =
      body.urcall !== undefined
        ? formatDstarUrcall(String(body.urcall ?? "")) || null
        : cur.urcall;
    let rpt1Call =
      body.rpt1Call !== undefined
        ? formatDstarCall8(String(body.rpt1Call ?? ""))
        : cur.rpt1Call;
    let rpt2Call =
      body.rpt2Call !== undefined
        ? formatDstarCall8(String(body.rpt2Call ?? ""))
        : cur.rpt2Call;
    let dvSquelch: string | null = cur.dvSquelch ?? null;
    if (body.dvSquelch !== undefined) {
      const sqRaw = String(body.dvSquelch ?? "").trim().toLowerCase();
      dvSquelch = sqRaw === "code" ? "Code" : sqRaw === "off" ? "Off" : null;
    }
    let dvCode = cur.dvCode;
    if (body.dvCode !== undefined) {
      if (body.dvCode === null || body.dvCode === "") {
        dvCode = null;
      } else {
        const n = Number(body.dvCode);
        if (Number.isFinite(n)) dvCode = Math.max(0, Math.min(99, Math.round(n)));
      }
    }
    if (isDvMode) {
      if (!urcall) urcall = dstarDefaults.urcall || "CQCQCQ";
      if (!rpt1Call && nextCallsign) rpt1Call = formatDstarCall8(nextCallsign, dstarBandModule(rx));
      if (body.rpt2Call === undefined && !rpt2Call && nextCallsign && dstarDefaults.rpt2Mode !== "LOCAL") {
        rpt2Call = formatDstarCall8(nextCallsign, "G");
      }
      if (!dvSquelch) dvSquelch = dstarDefaults.digitalSquelch || "Off";
      if (dvCode === null) dvCode = dstarDefaults.dvCode ?? 0;
    } else if (body.mode !== undefined && cur.mode === "DV") {
      // Clear D-STAR routing if switching off DV mode unless explicitly provided
      if (body.urcall === undefined) urcall = null;
      if (body.rpt1Call === undefined) rpt1Call = null;
      if (body.rpt2Call === undefined) rpt2Call = null;
      if (body.dvSquelch === undefined) dvSquelch = null;
      if (body.dvCode === undefined) dvCode = null;
    }

    const edited: RadioChannel = {
      ...cur,
      name: newName,
      callsign: nextCallsign,
      rxFreq: rx,
      txFreq: tx,
      offset: offVal,
      offsetDir: offDir,
      mode: normalizedMode,
      power: powerVal,
      toneMode,
      ctcss,
      rxCtcss,
      dcs,
      rxDcs,
      urcall,
      rpt1Call,
      rpt2Call,
      dvSquelch,
      dvCode,
      city: body.city !== undefined ? cleanSingleLine(body.city, 64) || null : cur.city,
      state: body.state !== undefined ? cleanSingleLine(body.state, 8).toUpperCase() || null : cur.state,
      comment: body.comment !== undefined ? cleanSingleLine(body.comment, 240) : cur.comment,
    };

    const updatedChannels = [...sess.codeplug.channels];
    updatedChannels[idx] = edited;
    sess.codeplug = { name: sess.codeplug.name, channels: updatedChannels };
    if (idx < sess.raw_channels.length) sess.raw_channels[idx] = edited;

    const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(
      updatedChannels,
      sess.recipe.radio_target.bands,
    );
    sess.summary_data.band_counts = bandCounts;
    sess.map_data.channels = mapChannels;
    this.workspace.saveSession();

    return this.serializeActivePlan(`Updated channel slot #${slot} (${edited.name}).`);
  }

  /**
   * Handles channel net logger preset.
   * @param slot — slot input parameter.
   */
  private handleChannelNetLoggerPreset(slot: number): Record<string, unknown> {
    const cp = this.workspace.session.codeplug;
    if (!cp) throw new ApiError(400, "No active codeplug session.");
    const ch = cp.channels.find((c) => c.number === slot);
    if (!ch) throw new ApiError(404, `Channel slot ${slot} not found.`);

    const simplex = channelIsSimplex(ch);
    const toneParts: string[] = [];
    if (!simplex && (ch.offsetDir === "+" || ch.offsetDir === "-") && ch.offset > 0) {
      toneParts.push(`${ch.offsetDir}${ch.offset.toFixed(3)} MHz`);
    }
    if ((ch.toneMode === "Tone" || ch.toneMode === "TSQL") && ch.ctcss && ch.ctcss !== "None") {
      toneParts.push(`PL ${ch.ctcss}`);
    } else if ((ch.toneMode === "DCS" || ch.toneMode === "DTCS") && ch.dcs && ch.dcs !== "None") {
      toneParts.push(`DCS ${ch.dcs}`);
    } else if (simplex) {
      toneParts.push("Simplex");
    }

    return {
      slot,
      preset: {
        name: ch.name,
        frequency: `${ch.rxFreq.toFixed(4)} MHz`,
        band: channelBand(ch.rxFreq),
        mode: ch.mode,
        tone_offset: toneParts.join(" / ") || "CSQ",
        callsign: ch.callsign || "",
        location:
          ch.specialType === "AVIATION" && ch.comment
            ? ch.comment
            : [ch.city, ch.state].filter(Boolean).join(", "),
      },
    };
  }

  /**
   * Handles expand DMR.
   */
  private handleExpandDmr(): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.recipe || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug session.");
    }
    const expanded: RadioChannel[] = [];
    let dmrCount = 0;
    const customSpec = this.workspace.prefsMgr.preferences.defaultDmrTalkgroups || "";
    const customTgs = customSpec
      ? parseDmrTalkgroupsSpec(customSpec).map((t) => ({ name: t.name, tgId: t.id, timeSlot: t.timeSlot }))
      : undefined;
    for (const ch of sess.codeplug.channels) {
      if (ch.mode.toUpperCase() === "DMR") {
        dmrCount++;
        expanded.push(...RadioIdProvider.duplicateChannelForTalkgroups(ch, customTgs));
      } else {
        expanded.push(ch);
      }
    }

    let msg = "No DMR channels present in current codeplug.";
    if (dmrCount > 0) {
      sess.pushUndo(`Expand ${dmrCount} DMR channel(s)`);
      const renumbered = renumberChannels(expanded, sess.radio_spec.startChannel);
      sess.codeplug = { name: sess.codeplug.name, channels: renumbered };
      const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(renumbered, sess.recipe.radio_target.bands);
      sess.summary_data.band_counts = bandCounts;
      sess.map_data.channels = mapChannels;
      this.workspace.saveSession();
      msg = `Expanded ${dmrCount} DMR channel(s) across standard Talkgroups (${renumbered.length} total).`;
    }
    return this.serializeActivePlan(msg);
  }

  /**
   * Returns normalized D-STAR / DV defaults from UserPreferences.
   */
  private getDstarDefaults(): DstarDefaultsConfig {
    const prefs = this.workspace.prefsMgr.preferences;
    return {
      urcall: prefs.defaultDstarUrcall || "CQCQCQ",
      rpt2Mode: prefs.defaultDstarRpt2Mode || "GATEWAY",
      digitalSquelch: prefs.defaultDstarDigitalSquelch || "Off",
      dvCode: prefs.defaultDstarDvCode ?? 0,
    };
  }

  /**
   * Expands each D-STAR (DV) channel across the operator's configured D-STAR reflector/command presets.
   */
  private handleExpandDstar(): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.recipe || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug session.");
    }
    const presets = parseDstarPresets(this.workspace.prefsMgr.preferences.defaultDstarPresets);
    const expanded: RadioChannel[] = [];
    let dvCount = 0;

    for (const ch of sess.codeplug.channels) {
      if (ch.mode.toUpperCase() === "DV") {
        dvCount++;
        const baseName = ch.name || ch.callsign || "DSTAR";
        for (const preset of presets) {
          const isPrimaryCq = preset.urcall === "CQCQCQ" && presets[0] === preset;
          const rawName = isPrimaryCq ? baseName : `${baseName} ${preset.label}`;
          const condensedName = NameCondenser.condense(rawName, sess.radio_spec, false);
          const tag = `[D-STAR: ${preset.label}]`;
          const comment = ch.comment && !ch.comment.includes(tag) ? `${ch.comment} ${tag}` : ch.comment || tag;
          expanded.push({
            ...ch,
            name: condensedName,
            urcall: preset.urcall,
            comment,
          });
        }
      } else {
        expanded.push(ch);
      }
    }

    let msg = "No D-STAR (DV) channels present in current codeplug.";
    if (dvCount > 0) {
      sess.pushUndo(`Expand ${dvCount} D-STAR channel(s)`);
      const renumbered = renumberChannels(expanded, sess.radio_spec.startChannel);
      sess.codeplug = { name: sess.codeplug.name, channels: renumbered };
      const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(renumbered, sess.recipe.radio_target.bands);
      sess.summary_data.band_counts = bandCounts;
      sess.map_data.channels = mapChannels;
      this.workspace.saveSession();
      msg = `Expanded ${dvCount} D-STAR channel(s) across ${presets.length} presets (${renumbered.length} total).`;
    }
    return this.serializeActivePlan(msg);
  }

  /**
   * Handles codeplug report.
   */
  private handleCodeplugReport(): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.recipe || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug session.");
    }
    const summary = sess.summary_data || {};
    const bandCounts = (summary.band_counts as Record<string, number>) || {};
    const channels = sess.codeplug.channels;
    const repeaterCnt = channels.filter((c) => c.specialType === "REPEATERS").length;
    const simplexCnt = channels.filter((c) => channelIsSimplex(c)).length;
    const dmrCnt = channels.filter((c) => c.mode.toUpperCase() === "DMR").length;
    const opCall = this.workspace.prefsMgr.preferences.callsign;
    const generatedAt = utcNowIso();
    const channelListingText = buildChannelListingText(
      sess.recipe,
      sess.codeplug,
      sess.radio_spec,
      summary,
      opCall,
      generatedAt,
    );
    const pocketCardText = buildPocketCardText(sess.codeplug, sess.radio_spec, opCall, generatedAt);
    const baseName = sanitizeFilename(sess.codeplug.name, "codeplug");

    return {
      name: sess.codeplug.name,
      mode: sess.recipe.mode,
      description: sess.recipe.description,
      generated_at: generatedAt,
      operator: opCall,
      radio: `${sess.radio_spec.brand} ${sess.radio_spec.model}`,
      radio_id: sess.radio_spec.id,
      max_channels: sess.radio_spec.maxChannels,
      lcd_limit: sess.radio_spec.maxNameLength,
      programmer: sess.recipe.radio_target.programmer_format || sess.radio_spec.programmerType,
      naming_format: sess.recipe.radio_target.naming_format,
      coverage: summary.subtitle || "",
      states: summary.states || [],
      kpis: {
        total_channels: channels.length,
        capacity_pct: Number(((channels.length / Math.max(sess.radio_spec.maxChannels, 1)) * 100).toFixed(1)),
        repeaters: repeaterCnt,
        simplex: simplexCnt,
        dmr: dmrCnt,
        bands_active: Object.values(bandCounts).filter((v) => v > 0).length,
      },
      channels: channels.map(serializeChannel),
      text: channelListingText,
      filename: `${baseName}_channel_listing.txt`,
      pocket_text: pocketCardText,
      pocket_filename: `${baseName}_pocket_card.txt`,
    };
  }

  /**
   * Handles codeplug export.
   * @param body — body input parameter.
   */
  private handleCodeplugExport(body: Record<string, unknown>): RouterResponse {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug to export.");
    }
    let rawName = cleanSingleLine(body.filename ?? "codeplug.csv", 140) || "codeplug.csv";
    if (!rawName.toLowerCase().endsWith(".csv")) rawName += ".csv";
    const safeName = sanitizeFilename(rawName, "codeplug.csv");

    const programmer = cleanSingleLine(body.programmer_type ?? "CHIRP", 32).toUpperCase() || "CHIRP";
    const csvContent = exportCodeplugCsv(sess.codeplug.channels, sess.radio_spec, programmer);

    // Best-effort archive copy into configured or local exports/ dir
    try {
      const configuredOut = (this.workspace.prefsMgr.preferences.defaultExportsDir || "").trim();
      const outDir = configuredOut ? path.resolve(configuredOut) : getExportsDir();
      fs.mkdirSync(outDir, { recursive: true });
      const dest = safeChildPath(outDir, safeName);
      fs.writeFileSync(dest, csvContent, "utf-8");
    } catch {
      // Best-effort only
    }

    return textDownloadResponse(csvContent, "text/csv; charset=utf-8", safeName);
  }

  /**
   * Exports one consecutively numbered CSV per RF band for multi-band-bank radios.
   * @param body — body input parameter.
   */
  private handleCodeplugExportByBand(body: Record<string, unknown>): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug to export.");
    }
    let rawName = cleanSingleLine(body.filename ?? "codeplug.csv", 140) || "codeplug.csv";
    if (!rawName.toLowerCase().endsWith(".csv")) rawName += ".csv";
    const safeName = sanitizeFilename(rawName, "codeplug.csv");

    const programmer = cleanSingleLine(body.programmer_type ?? "RT_SYSTEMS", 32).toUpperCase() || "RT_SYSTEMS";
    const files = exportCodeplugCsvByBand(sess.codeplug.channels, sess.radio_spec, programmer, safeName);
    if (files.length === 0) {
      throw new ApiError(400, "Active codeplug has no channels to export.");
    }

    let savedDir = "";
    try {
      const configuredOut = (this.workspace.prefsMgr.preferences.defaultExportsDir || "").trim();
      const outDir = configuredOut ? path.resolve(configuredOut) : getExportsDir();
      fs.mkdirSync(outDir, { recursive: true });
      for (const file of files) {
        const dest = safeChildPath(outDir, file.filename);
        fs.writeFileSync(dest, file.csvContent, "utf-8");
      }
      savedDir = outDir;
    } catch {
      // Best-effort archive only
    }

    const summary = files.map((f) => `${f.band}: ${f.channelCount} ch`).join(", ");
    return {
      files,
      saved_dir: savedDir,
      programmer_type: programmer,
      message: `Exported ${files.length} band CSV${files.length === 1 ? "" : "s"} (${summary})`,
    };
  }

  /**
   * Handles save template.
   * @param body — body input parameter.
   */
  private handleSaveTemplate(body: Record<string, unknown>): Record<string, unknown> {
    const cleanId = sanitizeSlug(String(body.id ?? ""), "");
    if (!cleanId) throw new ApiError(400, "Template ID slug is required.");

    const rawChannels = Array.isArray(body.channels) ? body.channels : [];
    const items: TemplateChannelItem[] = rawChannels.map((raw, idx) => {
      const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const rx = Number(Number(item.rxFreq).toFixed(5));
      if (!Number.isFinite(rx) || rx <= 0 || rx >= 3000) {
        throw new ApiError(400, `Channel #${idx + 1} has an invalid rxFreq.`);
      }
      const offDirRaw = String(item.offsetDir ?? "off").trim();
      const offDir = offDirRaw === "+" || offDirRaw === "-" ? offDirRaw : "off";
      let offVal = Number(Math.abs(Number(item.offset ?? 0)).toFixed(5)) || 0;
      let tx = rx;
      if (offDir === "+") tx = Number((rx + offVal).toFixed(5));
      else if (offDir === "-") tx = Number((rx - offVal).toFixed(5));
      else offVal = 0;

      const modeVal = cleanSingleLine(item.mode ?? "FM", 16).toUpperCase() || "FM";
      const pRaw = cleanSingleLine(item.power ?? "High", 16);
      const pCap = pRaw ? pRaw[0].toUpperCase() + pRaw.slice(1).toLowerCase() : "High";
      const powerVal = pCap === "High" || pCap === "Mid" || pCap === "Low" ? pCap : "High";

      const tModeRaw = String(item.toneMode ?? "None").trim();
      const tMode = ["None", "Tone", "TSQL", "DCS"].includes(tModeRaw) ? tModeRaw : "None";
      const tVal = cleanSingleLine(item.toneVal ?? "None", 16) || "None";

      let ctcss = "None";
      let rxCtcss = "None";
      let dcs = "None";
      let rxDcs = "None";
      if (tMode === "Tone" || tMode === "TSQL") {
        ctcss = tVal.toLowerCase() !== "none" ? tVal : "88.5";
        rxCtcss = tMode === "TSQL" ? ctcss : "None";
      } else if (tMode === "DCS") {
        dcs = tVal.toLowerCase() !== "none" ? tVal.replace(/^[Dd]+/, "") : "023";
        rxDcs = dcs;
      }

      const tplCh: TemplateChannelItem = {
        name: cleanSingleLine(item.name ?? `CH ${idx + 1}`, 64) || `CH ${idx + 1}`,
        rxFreq: rx,
        txFreq: tx,
        offset: offDir !== "off" ? offVal : null,
        offsetDir: offDir,
        mode: modeVal,
        power: powerVal,
        toneMode: tMode,
        ctcss,
        rxCtcss,
        dcs,
        rxDcs,
        dcsPolarity: "NN",
        bandwidth: "25KHz",
        specialType: null,
        comment: cleanSingleLine(item.comment ?? "", 240),
      };
      if (typeof item.callsign === "string" && item.callsign.trim()) {
        tplCh.callsign = cleanSingleLine(item.callsign, 16).toUpperCase();
      }
      if (typeof item.city === "string" && item.city.trim()) {
        tplCh.city = cleanSingleLine(item.city, 64);
      }
      if (typeof item.state === "string" && item.state.trim()) {
        tplCh.state = cleanSingleLine(item.state, 8).toUpperCase();
      }
      const latNum = item.lat !== undefined && item.lat !== null && item.lat !== "" ? Number(item.lat) : NaN;
      const lonNum = item.lon !== undefined && item.lon !== null && item.lon !== "" ? Number(item.lon) : NaN;
      if (Number.isFinite(latNum) && Number.isFinite(lonNum) && latNum >= -90 && latNum <= 90 && lonNum >= -180 && lonNum <= 180) {
        tplCh.lat = Number(latNum.toFixed(5));
        tplCh.lon = Number(lonNum.toFixed(5));
      }
      const ccNum = item.colorCode !== undefined && item.colorCode !== null && item.colorCode !== "" ? Number(item.colorCode) : NaN;
      if (Number.isFinite(ccNum)) tplCh.colorCode = Math.round(ccNum);
      const tsNum = item.timeSlot !== undefined && item.timeSlot !== null && item.timeSlot !== "" ? Number(item.timeSlot) : NaN;
      if (Number.isFinite(tsNum)) tplCh.timeSlot = Math.round(tsNum);
      if (typeof item.dmrId === "string" && item.dmrId.trim()) tplCh.dmrId = cleanSingleLine(item.dmrId, 32);
      if (typeof item.contact === "string" && item.contact.trim()) tplCh.contact = cleanSingleLine(item.contact, 64);
      if (typeof item.urcall === "string" && item.urcall.trim()) tplCh.urcall = formatDstarUrcall(item.urcall);
      if (typeof item.rpt1Call === "string" && item.rpt1Call.trim()) tplCh.rpt1Call = formatDstarCall8(item.rpt1Call);
      if (typeof item.rpt2Call === "string" && item.rpt2Call.trim()) tplCh.rpt2Call = formatDstarCall8(item.rpt2Call);
      if (typeof item.dvSquelch === "string" && item.dvSquelch.trim()) tplCh.dvSquelch = cleanSingleLine(item.dvSquelch, 16);
      const dvCodeNum = item.dvCode !== undefined && item.dvCode !== null && item.dvCode !== "" ? Number(item.dvCode) : NaN;
      if (Number.isFinite(dvCodeNum)) tplCh.dvCode = Math.max(0, Math.min(99, Math.round(dvCodeNum)));
      return tplCh;
    });

    const tpl: PresetTemplateFile = {
      id: cleanId,
      name: cleanSingleLine(body.name ?? cleanId, 100) || cleanId,
      description: cleanSingleLine(body.description ?? "", 240),
      tagText: cleanSingleLine(body.tagText ?? "PRESET", 24).toUpperCase() || "PRESET",
      tagColorHex: cleanSingleLine(body.tagColorHex ?? "#00BCD4", 16) || "#00BCD4",
      channels: items,
      fileName: null,
      rawCsvContent: null,
    };

    const dest = this.workspace.templateMgr.saveTemplate(tpl);
    return {
      saved: true,
      id: cleanId,
      filename: path.basename(dest),
      message: `Saved ${items.length} channel(s) to template ${path.basename(dest)}`,
      templates: this.serializeTemplates(),
    };
  }

  /**
   * Saves the active plan's assembled channels as a reusable Preset Template YAML.
   */
  private handleSavePlanAsTemplate(body: Record<string, unknown>): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.recipe || !sess.codeplug || !sess.radio_spec) {
      throw new ApiError(400, "No active plan to save as a template.");
    }

    const scope = String(body.scope ?? "primary").trim().toLowerCase() === "all" ? "all" : "primary";
    const hasAlignedRaw = sess.raw_channels.length === sess.codeplug.channels.length;
    const paired = sess.codeplug.channels.map((ch, idx) => {
      const rawCh = hasAlignedRaw ? sess.raw_channels[idx] : null;
      const fullName =
        rawCh && Math.abs(rawCh.rxFreq - ch.rxFreq) < 1e-4 && rawCh.name.trim()
          ? rawCh.name
          : ch.name;
      return { ch, fullName };
    });

    const selected = scope === "primary" ? paired.filter(({ ch }) => !isEmbeddedTemplateChannel(ch)) : paired;
    if (selected.length === 0) {
      if (scope === "primary" && paired.length > 0) {
        throw new ApiError(
          400,
          "No primary recipe channels found in the active plan. Choose 'All assembled channels' to include template blocks.",
        );
      }
      throw new ApiError(400, "Active plan has no channels to save as a template.");
    }

    const displayName = cleanSingleLine(body.name ?? sess.recipe.name, 100) || sess.recipe.name || "Recipe Template";
    const cleanId = sanitizeSlug(String(body.id ?? displayName), "");
    if (!cleanId) {
      throw new ApiError(400, "Template ID slug is required.");
    }

    const defaultDesc =
      sess.recipe.description ||
      (typeof sess.summary_data?.subtitle === "string" ? sess.summary_data.subtitle : "") ||
      `Saved from ${sess.recipe.mode} plan '${sess.recipe.name}'`;
    const description = cleanSingleLine(body.description !== undefined ? body.description : defaultDesc, 240);
    const tagText =
      cleanSingleLine(body.tagText ?? defaultTagForRecipeMode(sess.recipe.mode), 24).toUpperCase() || "RECIPE";
    const rawColor = cleanSingleLine(body.tagColorHex ?? "#10b981", 16);
    const tagColorHex = /^#[0-9a-fA-F]{3,8}$/.test(rawColor) ? rawColor : "#10b981";

    const tpl: PresetTemplateFile = {
      id: cleanId,
      name: displayName,
      description,
      tagText,
      tagColorHex,
      channels: selected.map(({ ch, fullName }) => radioChannelToTemplateItem(ch, { name: fullName })),
      fileName: null,
      rawCsvContent: null,
    };

    const dest = this.workspace.templateMgr.saveTemplate(tpl);
    return {
      saved: true,
      id: tpl.id,
      filename: path.basename(dest),
      channel_count: tpl.channels.length,
      scope,
      message: `Saved template '${tpl.name}' (${tpl.channels.length} channels) to ${path.basename(dest)}`,
      templates: this.serializeTemplates(),
    };
  }

  /**
   * Resolves a saved YAML recipe without altering the active session and saves its channels as a Preset Template YAML.
   */
  private async handleSaveRecipeAsTemplate(
    filename: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const item = this.workspace.recipeMgr.getRecipe(filename);
    const recipe = item.recipe;
    const scope = String(body.scope ?? "primary").trim().toLowerCase() === "all" ? "all" : "primary";

    const includeSimplex = recipe.radio_target.include_simplex !== false;
    const repeaterAccess =
      recipe.radio_target.repeater_access && recipe.radio_target.repeater_access.length > 0
        ? recipe.radio_target.repeater_access.map((a) => String(a).trim().toUpperCase()).filter(Boolean)
        : ["OPEN"];

    let primaryChannels: RadioChannel[] = [];
    let primaryBlockKey = "ROUTE_PLAN";

    if (recipe.mode === "ROUTE_CORRIDOR" && recipe.corridor) {
      primaryBlockKey = "ROUTE_PLAN";
      const waypoints = recipe.corridor.waypoints.map((w) => cleanSingleLine(w, 120)).filter(Boolean);
      const corridorWidth = Math.max(1, Math.min(200, Number(recipe.corridor.corridor_width_miles || 25)));
      const resolvedPts: Array<{ name: string; lat: number; lon: number }> = [];
      for (const wp of waypoints) {
        const coords = await this.workspace.geocoder.geocode(wp);
        if (coords) resolvedPts.push({ name: wp, lat: coords[0], lon: coords[1] });
      }
      if (resolvedPts.length < 2) {
        throw new ApiError(400, `Could not geocode at least 2 waypoints from saved recipe '${recipe.name}'.`);
      }
      const routeCoords: Array<[number, number]> = resolvedPts.map((pt) => [pt.lat, pt.lon]);
      const routeStates = identifyStatesForRoute(routeCoords, corridorWidth, waypoints);
      const rbRes = await this.workspace.repeaterProvider.getRepeatersForStates(routeStates, {
        allowedUse: repeaterAccess,
        includeGmrs: true,
      });
      const candidates = includeSimplex
        ? rbRes.channels
        : rbRes.channels.filter((ch) => !channelIsSimplex(ch));
      const matches = RouteCorridorEngine.filterAndOrder(candidates, routeCoords, corridorWidth);
      const wxMatches = RouteCorridorEngine.filterAndOrder(
        getOfflineWxStations(),
        routeCoords,
        Math.max(corridorWidth, 45),
      );
      primaryChannels = [...matches.map((m) => m.channel), ...wxMatches.map((m) => m.channel)];
    } else if (recipe.mode === "PROXIMITY_SEARCH" && recipe.proximity) {
      primaryBlockKey = "PROXIMITY_PLAN";
      const centerLoc = cleanSingleLine(recipe.proximity.center_location, 120);
      const radiusMiles = Math.max(1, Math.min(300, Number(recipe.proximity.radius_miles || 50)));
      const centerCoords = await this.workspace.geocoder.geocode(centerLoc);
      if (!centerCoords) {
        throw new ApiError(400, `Could not geocode center location '${centerLoc}' from saved recipe '${recipe.name}'.`);
      }
      const proxStates = identifyStatesForProximity(centerCoords[0], centerCoords[1], radiusMiles, centerLoc);
      const rbRes = await this.workspace.repeaterProvider.getRepeatersForStates(proxStates, {
        allowedUse: repeaterAccess,
        includeGmrs: true,
      });
      const candidates = includeSimplex
        ? rbRes.channels
        : rbRes.channels.filter((ch) => !channelIsSimplex(ch));
      const matches = ProximityEngine.filterAndOrder(candidates, centerCoords[0], centerCoords[1], radiusMiles);
      const wxMatches = ProximityEngine.filterAndOrder(
        getOfflineWxStations(),
        centerCoords[0],
        centerCoords[1],
        Math.max(radiusMiles, 50),
      );
      primaryChannels = [...matches.map((m) => m.channel), ...wxMatches.map((m) => m.channel)];
    } else if (recipe.mode === "AVIATION_PLANNER" && recipe.aviation) {
      primaryBlockKey = "AVIATION_BLOCK";
      const centerLoc = cleanSingleLine(recipe.aviation.center_location, 120);
      const radiusMiles = Math.max(1, Math.min(300, Number(recipe.aviation.radius_miles || 35)));
      const centerCoords = await this.workspace.geocoder.geocode(centerLoc);
      if (!centerCoords) {
        throw new ApiError(400, `Could not geocode center location '${centerLoc}' from saved recipe '${recipe.name}'.`);
      }
      const engine = new AviationEngine(this.workspace.airportsProvider);
      primaryChannels = engine.discover(centerCoords[0], centerCoords[1], radiusMiles).channels;
    }

    const defaultAllBands = ["10m", "6m", "2m", "1.25m", "70cm", "23cm", "GMRS", "Airband", "WX"];
    const defaultAllModes = ["FM", "NFM", "AM", "DMR", "DV", "USB", "LSB", "CW"];
    const recipeBands =
      recipe.radio_target.bands && recipe.radio_target.bands.length > 0
        ? Array.from(
            new Set(
              recipe.mode === "AVIATION_PLANNER"
                ? [...recipe.radio_target.bands, "Airband"]
                : recipe.radio_target.bands,
            ),
          )
        : defaultAllBands;
    const recipeModes =
      recipe.radio_target.modes && recipe.radio_target.modes.length > 0
        ? Array.from(
            new Set(
              recipe.mode === "AVIATION_PLANNER"
                ? [...recipe.radio_target.modes, "AM"]
                : recipe.radio_target.modes,
            ),
          )
        : defaultAllModes;

    const wideSpec: TargetRadioSpec = {
      id: "recipe_template_export",
      brand: "Generic",
      model: "Template",
      description: "Radio-agnostic template assembly spec",
      startChannel: 1,
      maxChannels: 10000,
      maxNameLength: 64,
      allowDots: true,
      allowSpaces: true,
      allowedSpecialChars: " -_./#",
      supportedBands: scope === "all" ? Array.from(new Set([...recipeBands, ...defaultAllBands])) : recipeBands,
      supportedModes: scope === "all" ? Array.from(new Set([...recipeModes, ...defaultAllModes])) : recipeModes,
      programmerType: "GENERIC_CSV",
      columns: [],
    };

    const sequenceKeys =
      recipe.mode === "PRESET_TEMPLATES" || scope === "all"
        ? recipe.sequence_order.length > 0
          ? recipe.sequence_order
          : [primaryBlockKey]
        : [primaryBlockKey];

    const assembled = SequenceOrganizer.assemble({
      codeplugName: recipe.name,
      sequenceKeys,
      primaryChannels,
      targetSpec: wideSpec,
      templateManager: this.workspace.templateMgr,
      allowedBands: recipeBands,
      allowedModes: recipeModes,
      namingFormat: recipe.mode === "AVIATION_PLANNER" ? "IDENT_TYPE" : "STANDARD",
      dstarDefaults: this.getDstarDefaults(),
    });

    if (assembled.channels.length === 0) {
      throw new ApiError(
        400,
        scope === "primary"
          ? `Saved recipe '${recipe.name}' produced 0 primary channels. Try 'All assembled channels' or verify repeater cache.`
          : `Saved recipe '${recipe.name}' produced 0 channels.`,
      );
    }

    const displayName = cleanSingleLine(body.name ?? recipe.name, 100) || recipe.name || "Recipe Template";
    const cleanId = sanitizeSlug(String(body.id ?? displayName), "");
    if (!cleanId) {
      throw new ApiError(400, "Template ID slug is required.");
    }

    const description = cleanSingleLine(
      body.description !== undefined
        ? body.description
        : recipe.description || `Saved from recipe ${item.filename}`,
      240,
    );
    const tagText =
      cleanSingleLine(body.tagText ?? defaultTagForRecipeMode(recipe.mode), 24).toUpperCase() || "RECIPE";
    const rawColor = cleanSingleLine(body.tagColorHex ?? "#10b981", 16);
    const tagColorHex = /^#[0-9a-fA-F]{3,8}$/.test(rawColor) ? rawColor : "#10b981";

    const tpl: PresetTemplateFile = {
      id: cleanId,
      name: displayName,
      description,
      tagText,
      tagColorHex,
      channels: assembled.channels.map((ch) => radioChannelToTemplateItem(ch)),
      fileName: null,
      rawCsvContent: null,
    };

    const dest = this.workspace.templateMgr.saveTemplate(tpl);
    return {
      saved: true,
      id: tpl.id,
      filename: path.basename(dest),
      source_recipe: item.filename,
      channel_count: tpl.channels.length,
      scope,
      message: `Saved recipe '${recipe.name}' as template '${tpl.name}' (${tpl.channels.length} channels)`,
      templates: this.serializeTemplates(),
    };
  }

  /**
   * Handles import template.
   * @param body — body input parameter.
   */
  private handleImportTemplate(body: Record<string, unknown>): Record<string, unknown> {
    const cleanId = sanitizeSlug(String(body.id ?? ""), "");
    if (!cleanId) throw new ApiError(400, "Template ID slug is required.");

    const filename = String(body.filename ?? "imported.csv").toLowerCase();
    const content = String(body.content ?? "");
    let tpl: PresetTemplateFile;

    if (filename.endsWith(".yaml") || filename.endsWith(".yml")) {
      const parsed = parseYamlText(content, filename);
      tpl = validateTemplateFile({ id: cleanId, name: body.name || cleanId, ...parsed }, filename);
    } else if (filename.endsWith(".json") || content.trimStart().startsWith("{") || content.trimStart().startsWith("[")) {
      tpl = parseNetLoggerJsonToTemplate({
        cleanId,
        name: String(body.name ?? cleanId),
        description: String(body.description ?? ""),
        tagText: String(body.tagText ?? "NETLOG"),
        rawJson: content,
      });
    } else {
      tpl = validateTemplateFile(
        {
          id: cleanId,
          name: cleanSingleLine(body.name ?? cleanId, 100) || cleanId,
          description: cleanSingleLine(body.description ?? "", 240),
          tagText: cleanSingleLine(body.tagText ?? "CUSTOM", 24).toUpperCase() || "CUSTOM",
          tagColorHex: "#4CAF50",
          rawCsvContent: content,
        },
        filename,
      );
    }

    this.workspace.templateMgr.saveTemplate(tpl);
    return {
      imported: true,
      id: tpl.id,
      message: `Imported template '${tpl.name}' (${tpl.channels.length} channels).`,
      templates: this.serializeTemplates(),
    };
  }

  /**
   * Handles save radio.
   * @param body — body input parameter.
   */
  private handleSaveRadio(body: Record<string, unknown>): Record<string, unknown> {
    const cleanId = sanitizeSlug(String(body.id ?? ""), "");
    if (!cleanId) throw new ApiError(400, "Unique radio ID slug is required.");

    const existingRadio = this.workspace.radioMgr.hasRadio(cleanId)
      ? this.workspace.radioMgr.getRadio(cleanId)
      : null;
    const existingCols = existingRadio ? existingRadio.columns : [];

    const validCirKeys = new Set<string>(CIR_EXPORT_FIELDS.map((f) => f.key));
    let columnMappings: CustomColumnMapping[] | undefined;
    if (Array.isArray(body.columnMappings)) {
      const parsed: CustomColumnMapping[] = [];
      for (const rawEntry of body.columnMappings) {
        if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) continue;
        const entry = rawEntry as Record<string, unknown>;
        const header = cleanSingleLine(entry.header ?? "", 64);
        const source = cleanSingleLine(entry.source ?? "", 32);
        if (!header) continue;
        if (!validCirKeys.has(source)) {
          throw new ApiError(400, `Unsupported CIR source field '${source}' for column '${header}'.`);
        }
        const item: CustomColumnMapping = {
          header,
          source: source as CirExportFieldKey,
        };
        if (entry.defaultValue !== undefined && entry.defaultValue !== null) {
          const dv = cleanSingleLine(entry.defaultValue, 120);
          if (dv !== "") item.defaultValue = dv;
        }
        if (entry.decimals !== undefined && entry.decimals !== null && entry.decimals !== "") {
          const dec = Number(entry.decimals);
          if (Number.isInteger(dec) && dec >= 0 && dec <= 8) {
            item.decimals = dec;
          }
        }
        if (entry.valueMap && typeof entry.valueMap === "object" && !Array.isArray(entry.valueMap)) {
          const vm: Record<string, string> = {};
          for (const [k, v] of Object.entries(entry.valueMap as Record<string, unknown>)) {
            const cleanK = cleanSingleLine(k, 48);
            if (cleanK) vm[cleanK] = cleanSingleLine(v ?? "", 48);
          }
          if (Object.keys(vm).length > 0) item.valueMap = vm;
        }
        parsed.push(item);
      }
      if (parsed.length > 0) columnMappings = parsed;
    } else if (body.columnMappings === undefined && existingRadio?.columnMappings?.length) {
      columnMappings = existingRadio.columnMappings;
    }

    const rawBands = Array.isArray(body.supportedBands)
      ? body.supportedBands.map((b) => cleanSingleLine(b, 24)).filter(Boolean)
      : ["2m", "70cm", "WX"];
    const bands: string[] = [];
    const seenBandKeys = new Set<string>();
    for (const b of rawBands) {
      const key = b.toLowerCase();
      if (!seenBandKeys.has(key)) {
        seenBandKeys.add(key);
        bands.push(b);
      }
    }
    const modes = Array.isArray(body.supportedModes)
      ? body.supportedModes.map((m) => cleanSingleLine(m, 16).toUpperCase()).filter(Boolean)
      : ["FM"];

    const brand = cleanSingleLine(body.brand ?? "", 64);
    const model = cleanSingleLine(body.model ?? "", 64);
    if (!brand || !model) throw new ApiError(400, "Brand and model are required.");

    const spec: TargetRadioSpec = {
      id: cleanId,
      brand,
      model,
      description: cleanSingleLine(body.description ?? `${brand} ${model}`, 200) || `${brand} ${model}`,
      startChannel: Number(body.startChannel ?? 1) === 0 ? 0 : 1,
      maxChannels: Math.max(1, Math.min(10000, Math.round(Number(body.maxChannels ?? 128) || 128))),
      maxNameLength: Math.max(1, Math.min(32, Math.round(Number(body.maxNameLength ?? 8) || 8))),
      programmerType: cleanSingleLine(body.programmerType ?? "RT_SYSTEMS", 32).toUpperCase() || "RT_SYSTEMS",
      allowDots: body.allowDots !== undefined ? Boolean(body.allowDots) : true,
      allowSpaces: body.allowSpaces !== undefined ? Boolean(body.allowSpaces) : true,
      allowedSpecialChars: existingRadio?.allowedSpecialChars || " -_./#",
      supportedBands: bands.length > 0 ? bands : ["2m", "70cm", "WX"],
      supportedModes: modes.length > 0 ? modes : ["FM"],
      columns: columnMappings && columnMappings.length > 0 ? columnMappings.map((m) => m.header) : existingCols,
      ...(columnMappings && columnMappings.length > 0 ? { columnMappings } : {}),
      ...(existingRadio?.bandMemoryBanks && body.bandMemoryBanks === undefined
        ? { bandMemoryBanks: existingRadio.bandMemoryBanks }
        : {}),
    };

    this.workspace.radioMgr.saveUserRadio(spec);
    this.refreshActiveSessionForRadioChanges();
    return {
      saved: true,
      radio: spec,
      message: `Saved radio specification ${spec.brand} ${spec.model}`,
      radios: this.serializeRadios(),
      active_plan: this.serializeActivePlan(),
    };
  }

  /**
   * Handles update check asynchronously.
   */
  private async handleUpdateCheck(): Promise<Record<string, unknown>> {
    const res = await checkForUpdate({
      currentVersion: this.appVersion,
      offlineOnly: this.workspace.offlineOnly,
      fetchFn: this.updateFetchFn,
    });
    return { ...res };
  }

  /**
   * Handles update apply asynchronously.
   */
  private async handleUpdateApply(): Promise<Record<string, unknown>> {
    this.updateProgress = {
      stage: "checking",
      percent: 0,
      downloaded_bytes: 0,
      total_bytes: 0,
      message: "Checking latest GitHub Release...",
    };
    const info = await checkForUpdate({
      currentVersion: this.appVersion,
      offlineOnly: this.workspace.offlineOnly,
      fetchFn: this.updateFetchFn,
    });

    if (!info.update_available) {
      this.updateProgress = {
        stage: "idle",
        percent: null,
        downloaded_bytes: 0,
        total_bytes: 0,
        message: info.message || "",
      };
      return {
        ok: true,
        mode: info.install_mode,
        restart_required: false,
        message: info.message || `W5CDN RadioPlanner v${this.appVersion} is already up to date.`,
      };
    }

    const onProgress = (ev: UpdateProgressEvent): void => {
      this.updateProgress = ev;
    };

    try {
      if (info.asset_url && info.checksum_url && (info.install_mode === "standalone" || info.install_mode === "source")) {
        return await applyStandaloneUpdate({
          workspace: this.workspace,
          currentVersion: this.appVersion,
          assetName: info.asset_name,
          assetUrl: info.asset_url,
          checksumUrl: info.checksum_url,
          fetchFn: this.updateFetchFn,
          spawnHelper: !this.workspace.offlineOnly && process.env.VITEST === undefined,
          onProgress,
          onRestartRequested: this.onUpdateRestartRequested,
        });
      }

      if (info.install_mode === "git") {
        try {
          return await applyGitUpdate({
            workspace: this.workspace,
            currentVersion: this.appVersion,
          });
        } catch (gitErr) {
          // Fall back to downloading the verified standalone release installer if git pull cannot be used
          if (info.asset_url && info.checksum_url) {
            return await applyStandaloneUpdate({
              workspace: this.workspace,
              currentVersion: this.appVersion,
              assetName: info.asset_name,
              assetUrl: info.asset_url,
              checksumUrl: info.checksum_url,
              fetchFn: this.updateFetchFn,
              spawnHelper: !this.workspace.offlineOnly && process.env.VITEST === undefined,
              onProgress,
              onRestartRequested: this.onUpdateRestartRequested,
            });
          }
          throw gitErr;
        }
      }

      if (info.asset_url && info.checksum_url) {
        return await applyStandaloneUpdate({
          workspace: this.workspace,
          currentVersion: this.appVersion,
          assetName: info.asset_name,
          assetUrl: info.asset_url,
          checksumUrl: info.checksum_url,
          fetchFn: this.updateFetchFn,
          spawnHelper: !this.workspace.offlineOnly && process.env.VITEST === undefined,
          onProgress,
          onRestartRequested: this.onUpdateRestartRequested,
        });
      }
    } catch (err) {
      if (err instanceof UpdateError) {
        this.updateProgress = {
          stage: "error",
          percent: null,
          downloaded_bytes: 0,
          total_bytes: 0,
          message: safeUpdateErrorMessage(err),
        };
        throw new ApiError(400, safeUpdateErrorMessage(err));
      }
      throw err;
    }

    throw new ApiError(
      400,
      "No matching standalone installer or SHA256SUMS.txt found on the latest GitHub Release.",
    );
  }
}
