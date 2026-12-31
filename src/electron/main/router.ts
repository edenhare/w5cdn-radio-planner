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
  HotspotTalkgroupEntry,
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
import {
  YamlDiagnosticError,
  parseYamlText,
  sanitizeChannelTableColumns,
  sanitizeHotspotTalkgroups,
  validateTemplateFile,
} from "../shared/yamlDiagnostics";
import { createConfigBackupZipBytes, restoreConfigBackupZipBytes } from "./backup";
import { buildGitHubBugReport } from "./bugReport";
import { NameCondenser } from "./condenser";
import {
  SUITE_PREFERENCE_GROUPS,
  type SuiteAppId,
  type SuiteDiscoveryOptions,
  discoverInstalledSuiteApps,
  launchInstalledSuiteApp,
  registerInstalledSuiteApp,
} from "w5cdn-suite-core";
import { AviationEngine } from "./engines/aviation";
import {
  buildCustomHotspotChannels,
  buildDmrArtifactsFromChannels,
  buildDmrFallbackNotice,
  buildFallbackHotspotChannels,
  expandDmrChannelsWithArtifacts,
  isExplicitCustomDmrChannel,
  isHotspotChannel,
  matchesDmrOverrideEntry,
  parseBulkHotspotTalkgroupsText,
  resolveHotspotCallsign,
  resolveHotspotZoneName,
  resolveTalkgroupCallType,
  syncHotspotChannels,
} from "./engines/dmrPlanner";
import {
  ProximityRingContext,
  ProximityRingSpec,
  VALID_ZONE_BANK_RULES,
  ZoneBankApplyMode,
  ZoneBankRule,
  applyCorridorZoneGrouping,
  applyProximityZoneGrouping,
  applyZoneBankRule,
  assignManualZoneBank,
  computeProximityRingBounds,
  formatChannelZones,
  getRadioZoneBankProfile,
  parseChannelZones,
  summarizeZoneBankGroups,
  truncateGroupName,
} from "./engines/zonesBanks";
import { ProximityEngine } from "./engines/proximity";
import { RouteCorridorEngine } from "./engines/routeCorridor";
import { SequenceOrganizer } from "./engines/sequence";
import {
  CPS_BUNDLE_README_FILENAME,
  buildDmrCpsReadmeText,
  createDmrCpsBundleZipBytes,
  exportCodeplugCsv,
  exportCodeplugCsvByBand,
  exportDmrCpsBundle,
} from "./exporters";
import { getCacheDir, getExportsDir } from "./paths";
import { CallsignLookupService } from "./providers/callsignLookup";
import { haversineMiles } from "./providers/geocoding";
import { normalizeBearerToken } from "./providers/dmrNetworks";
import { diagnoseServiceFailure } from "./providers/serviceDiagnostics";
import {
  DEFAULT_REPEATERBOOK_USER_AGENT,
  getOfflineWxStations,
  identifyStatesForProximity,
  identifyStatesForRoute,
} from "./providers/repeaterbook";
import {
  type UpdateEtagCacheEntry,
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

/** 1x1 transparent PNG returned when offline or if an OSM tile fetch fails, avoiding broken-image errors. */
const TRANSPARENT_1X1_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const OSM_TILE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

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

/**
 * Formats the Tone / Digital Routing field accurately for FM, DMR, D-STAR (DV), and AM channels.
 */
export function formatChannelReportToneDigital(ch: RadioChannel): string {
  const modeUp = String(ch.mode || "FM").trim().toUpperCase();
  if (modeUp === "DMR") {
    const cc = ch.colorCode !== null && ch.colorCode !== undefined ? `CC ${ch.colorCode}` : "CC ?";
    const ts = ch.timeSlot ? ` TS${ch.timeSlot}` : "";
    const tg = ch.dmrId ? ` TG ${ch.dmrId}` : "";
    return `${cc}${ts}${tg}`;
  }
  if (modeUp === "DV" || modeUp === "D-STAR" || modeUp === "DSTAR") {
    const parts = [ch.rpt1Call?.trim(), ch.urcall?.trim()].filter(Boolean);
    return parts.length > 0 ? parts.join(" / ") : "D-STAR";
  }
  if ((ch.toneMode === "Tone" || ch.toneMode === "TSQL") && ch.ctcss && ch.ctcss !== "None") {
    return `${ch.toneMode} ${ch.ctcss}`;
  }
  if ((ch.toneMode === "DCS" || ch.toneMode === "DTCS") && ch.dcs && ch.dcs !== "None") {
    return `DCS ${ch.dcs}`;
  }
  if (modeUp === "AM") {
    return "AM";
  }
  return "CSQ";
}

function buildChannelListingText(
  recipe: RadioPlannerRecipe,
  codeplug: CodeplugState,
  spec: TargetRadioSpec,
  summary: Record<string, unknown>,
  operatorCallsign: string,
  generatedAt: string,
  scopeLabel = "All Channels",
): string {
  const total = codeplug.channels.length;
  const firstSlot = total > 0 ? codeplug.channels[0].number : spec.startChannel;
  const endSlot = total > 0 ? codeplug.channels[total - 1].number : spec.startChannel;
  const hasZoneOrContact = codeplug.channels.some((c) => Boolean(c.zoneName || c.contact || c.dmrRepeaterId));
  const sep = "=".repeat(118);
  const dash = "-".repeat(118);
  const lines: string[] = [
    `RADIOPLANNER CODEPLUG REFERENCE CARD — ${codeplug.name}`,
    sep,
    `Mode:         ${recipe.mode} | Scope: ${scopeLabel}`,
    `Target Radio: ${spec.brand} ${spec.model} (${spec.id}) | Slots ${firstSlot}..${endSlot} (${total}/${spec.maxChannels})`,
    `LCD Limit:    ${spec.maxNameLength} chars | Naming: ${recipe.radio_target.naming_format} | Format: ${recipe.radio_target.programmer_format || spec.programmerType}`,
    `Generated:    ${generatedAt} | Operator: ${operatorCallsign}`,
  ];
  if (summary.subtitle) lines.push(`Coverage:     ${String(summary.subtitle)}`);
  if (Array.isArray(summary.states) && summary.states.length > 0) {
    lines.push(`States:       ${summary.states.join(", ")}`);
  }
  if (recipe.description) lines.push(`Notes:        ${recipe.description}`);

  const headerLine = hasZoneOrContact
    ? `${"CH".padStart(4)}  ${"LCD NAME".padEnd(16)} ${"CALL".padEnd(8)} ${"RX (MHz)".padStart(10)} ${"TX (MHz)".padStart(10)} ${"DUP".padStart(7)} ${"PWR".padEnd(4)} ${"TONE / CC / RPT".padEnd(19)} ${"MODE".padEnd(5)} ${"ZONE / CONTACT".padEnd(20)} LOCATION`
    : `${"CH".padStart(4)}  ${"LCD NAME".padEnd(16)} ${"CALL".padEnd(8)} ${"RX (MHz)".padStart(10)} ${"TX (MHz)".padStart(10)} ${"DUP".padStart(7)} ${"PWR".padEnd(4)} ${"TONE / CC / RPT".padEnd(19)} ${"MODE".padEnd(5)} LOCATION`;

  lines.push(dash, headerLine, dash);

  for (const ch of codeplug.channels) {
    const dup = channelIsSimplex(ch) ? "SIMPLEX" : `${ch.offsetDir}${ch.offset.toFixed(3)}`;
    const tone = formatChannelReportToneDigital(ch);
    const pwr = (ch.power || "High").slice(0, 4);
    const loc =
      ch.specialType === "AVIATION" && ch.comment
        ? ch.comment
        : ch.city && ch.state
          ? `${ch.city}, ${ch.state}`
          : ch.city || ch.comment.slice(0, 32) || "-";
    const zoneContact = [ch.zoneName, ch.contact].filter(Boolean).join(" / ") || "-";
    if (hasZoneOrContact) {
      lines.push(
        `${String(ch.number).padStart(4)}  ${ch.name.slice(0, 16).padEnd(16)} ${(ch.callsign || "-").slice(0, 8).padEnd(8)} ${ch.rxFreq.toFixed(4).padStart(10)} ${ch.txFreq.toFixed(4).padStart(10)} ${dup.padStart(7)} ${pwr.padEnd(4)} ${tone.slice(0, 19).padEnd(19)} ${ch.mode.slice(0, 5).padEnd(5)} ${zoneContact.slice(0, 20).padEnd(20)} ${loc}`,
      );
    } else {
      lines.push(
        `${String(ch.number).padStart(4)}  ${ch.name.slice(0, 16).padEnd(16)} ${(ch.callsign || "-").slice(0, 8).padEnd(8)} ${ch.rxFreq.toFixed(4).padStart(10)} ${ch.txFreq.toFixed(4).padStart(10)} ${dup.padStart(7)} ${pwr.padEnd(4)} ${tone.slice(0, 19).padEnd(19)} ${ch.mode.slice(0, 5).padEnd(5)} ${loc}`,
      );
    }
  }
  lines.push(dash, `Total Channels Listed: ${total}`);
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
  tileFetchFn?: typeof fetch;
  onUpdateRestartRequested?: () => void;
  private updateEtagCache = new Map<string, UpdateEtagCacheEntry>();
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
   * Fetches (and locally caches) a single OpenStreetMap slippy tile PNG for
   * strip maps and offscreen print/PDF rendering. Returns a transparent 1x1 PNG
   * in offline mode or on network failure so maps degrade gracefully with zero errors.
   */
  async getOsmTilePng(z: number, x: number, y: number): Promise<Buffer> {
    if (!Number.isInteger(z) || z < 0 || z > 15) {
      throw new ApiError(400, "Invalid map tile zoom level.");
    }
    const maxCoord = (1 << z) - 1;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > maxCoord || y > maxCoord) {
      throw new ApiError(400, "Invalid map tile coordinates.");
    }

    const cacheRoot = getCacheDir(this.workspace.baseDir, this.workspace.prefsMgr.preferences.cacheDir);
    const cacheFile = path.join(cacheRoot, "osm_tiles", String(z), String(x), `${y}.png`);
    let staleBuf: Buffer | null = null;
    try {
      if (fs.existsSync(cacheFile)) {
        const stat = fs.statSync(cacheFile);
        const buf = fs.readFileSync(cacheFile);
        if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) {
          if (Date.now() - stat.mtimeMs < OSM_TILE_CACHE_TTL_MS) {
            return buf;
          }
          staleBuf = buf;
        }
      }
    } catch {
      // ignore cache read errors
    }

    if (this.workspace.offlineOnly) {
      return staleBuf ?? TRANSPARENT_1X1_PNG;
    }

    const fetchImpl = this.tileFetchFn ?? fetch;
    const tileUrl = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const resp = await fetchImpl(tileUrl, {
        headers: {
          "User-Agent": `W5CDN-RadioPlanner/${this.appVersion} (+https://github.com/edenhare/w5cdn-radio-planner)`,
          Accept: "image/png,image/*;q=0.8",
        },
        signal: controller.signal,
      });
      if (!resp.ok) {
        return staleBuf ?? TRANSPARENT_1X1_PNG;
      }
      const arrBuf = await resp.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      if (buf.length <= 8 || buf[0] !== 0x89 || buf[1] !== 0x50) {
        return staleBuf ?? TRANSPARENT_1X1_PNG;
      }
      try {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        fs.writeFileSync(cacheFile, buf);
      } catch {
        // best-effort disk cache
      }
      return buf;
    } catch {
      return staleBuf ?? TRANSPARENT_1X1_PNG;
    } finally {
      clearTimeout(timer);
    }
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
      autoExpandDmr: Boolean(prefs.autoExpandDmr),
      autoIncludeHotspot: Boolean(prefs.autoIncludeHotspot),
      dmrOverridesFile: prefs.dmrOverridesFile || "dmr_overrides.yaml",
      dmrOverridesPath: this.workspace.dmrOverridesMgr.getFilePath(),
      dmrZoneStrategy: prefs.dmrZoneStrategy || "per_repeater",
      dmrDefaultZoneName: prefs.dmrDefaultZoneName || "DMR Route",
      dmrZoneNameTemplate: prefs.dmrZoneNameTemplate || "{callsign} {freq}",
      hotspotDmrId: prefs.hotspotDmrId || "",
      bmHotspotDmrId: prefs.bmHotspotDmrId || prefs.hotspotDmrId || "",
      tgifHotspotDmrId: prefs.tgifHotspotDmrId || prefs.hotspotDmrId || "",
      hotspotZoneName: resolveHotspotZoneName(prefs.hotspotZoneName),
      hotspotCallsign: cleanSingleLine(prefs.hotspotCallsign, 16).toUpperCase(),
      hotspotNetwork: prefs.hotspotNetwork || "BRANDMEISTER",
      hotspotFreqMhz: prefs.hotspotRxFreqMhz ?? prefs.hotspotFreqMhz ?? 438.8,
      hotspotRxFreqMhz: prefs.hotspotRxFreqMhz ?? prefs.hotspotFreqMhz ?? 438.8,
      hotspotTxFreqMhz: prefs.hotspotTxFreqMhz ?? prefs.hotspotRxFreqMhz ?? prefs.hotspotFreqMhz ?? 438.8,
      hotspotMode: prefs.hotspotMode || "simplex",
      hotspotPower: prefs.hotspotPower || "Low",
      hotspotColorCode: prefs.hotspotColorCode ?? 1,
      hotspotNetworkPrefixes: prefs.hotspotNetworkPrefixes || {},
      hotspotTalkgroups: sanitizeHotspotTalkgroups(prefs.hotspotTalkgroups),
      defaultDstarUrcall: prefs.defaultDstarUrcall || "CQCQCQ",
      defaultDstarRpt2Mode: prefs.defaultDstarRpt2Mode || "GATEWAY",
      defaultDstarDigitalSquelch: prefs.defaultDstarDigitalSquelch || "Off",
      defaultDstarDvCode: prefs.defaultDstarDvCode ?? 0,
      defaultDstarPresets: prefs.defaultDstarPresets || DEFAULT_DSTAR_PRESETS,
      dstarPresets: parseDstarPresets(prefs.defaultDstarPresets),
      defaultExportsDir: prefs.defaultExportsDir || "",
      csvLineEnding: prefs.csvLineEnding || "AUTO",
      chirpExportMode: prefs.chirpExportMode || "DEVICE_SPECIFIC",
      cacheDir: prefs.cacheDir || "",
      effectiveCacheDir: getCacheDir(this.workspace.baseDir, prefs.cacheDir),
      channelTableColumns: sanitizeChannelTableColumns(prefs.channelTableColumns),
      updateCheckIntervalHours: prefs.updateCheckIntervalHours ?? 4,
      webPort: prefs.webPort,
      theme: resolveCockpitTheme(prefs.colorTheme),
      ui_font: resolveUiFont(prefs.fontFamily),
      mono_font: prefs.monoFont,
      font_size: prefs.uiFontSize,
      lcd_font_size: prefs.lcdFontSize,
      panel_layout: sanitizePanelLayout(prefs.panelLayout),
      repeaterBookApiKeySet: Boolean(tokens.repeaterBookApiKey),
      repeaterBookUserAgent: tokens.repeaterBookUserAgent || "",
      repeaterBookStatus:
        tokens.repeaterBookStatus === "verified" && !tokens.repeaterBookApiKey
          ? "unverified"
          : tokens.repeaterBookStatus || "unverified",
      defaultRepeaterBookUserAgent: DEFAULT_REPEATERBOOK_USER_AGENT,
      radioIdUsername: tokens.radioIdUsername || "",
      radioIdApiKeySet: Boolean(tokens.radioIdApiKey),
      radioIdStatus: tokens.radioIdStatus || "unverified",
      brandMeisterApiKeySet: Boolean(tokens.brandMeisterApiKey),
      brandMeisterStatus:
        tokens.brandMeisterStatus === "verified" && !tokens.brandMeisterApiKey
          ? "unverified"
          : tokens.brandMeisterStatus || "unverified",
      tgifApiKeySet: Boolean(tokens.tgifApiKey),
      tgifStatus:
        tokens.tgifStatus === "verified" && !tokens.tgifApiKey
          ? "unverified"
          : tokens.tgifStatus || "unverified",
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
      zone_bank_profile: getRadioZoneBankProfile(spec),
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
        const modeUp = (ch.mode || "FM").toUpperCase();
        const defaultBw = modeUp === "DMR" || modeUp === "NFM" ? "12.5KHz" : "25KHz";
        const row: Record<string, unknown> = {
          name: ch.name,
          rxFreq: ch.rxFreq,
          txFreq: txF,
          offsetDir: effDir,
          offset: Number((effDir !== "off" ? calcOff : 0.0).toFixed(5)),
          mode: ch.mode,
          power: ch.power,
          bandwidth: ch.bandwidth || defaultBw,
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
        if (ch.dmrRepeaterId) row.dmrRepeaterId = ch.dmrRepeaterId;
        if (ch.dmrCallType) row.dmrCallType = ch.dmrCallType;
        if (ch.dmrNetwork) row.dmrNetwork = ch.dmrNetwork;
        if (ch.rxGroupList) row.rxGroupList = ch.rxGroupList;
        if (ch.zoneName) row.zoneName = ch.zoneName;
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
    const hasDmr =
      sess.codeplug.channels.some((c) => (c.mode || "").toUpperCase() === "DMR") ||
      sess.dmr_resolutions.length > 0;
    const dmrArtifacts = hasDmr
      ? buildDmrArtifactsFromChannels(sess.codeplug.channels, sess.dmr_resolutions, sess.radio_spec)
      : null;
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
      dmr_artifacts: dmrArtifacts,
      zone_bank_profile: getRadioZoneBankProfile(sess.radio_spec),
      zone_bank_groups: summarizeZoneBankGroups(sess.codeplug.channels),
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
        const details =
          body.details && typeof body.details === "object" && !Array.isArray(body.details)
            ? (body.details as Record<string, unknown>)
            : typeof body.details === "string"
              ? body.details
              : null;
        return jsonResponse(
          buildGitHubBugReport({
            appName: "W5CDN RadioPlanner",
            appVersion: this.appVersion,
            title,
            errorMessage,
            context,
            details,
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
          dmr_overrides_count: this.workspace.dmrOverridesMgr.listEntries().length,
          dmr_overrides_file: this.workspace.dmrOverridesMgr.getFilePath(),
          active_plan: this.serializeActivePlan(),
        });
      }

      // ─── Cached OpenStreetMap Basemap Tile Proxy (Strip Maps & Print/PDF) ─
      const tileMatch = /^\/api\/map\/tile\/(\d{1,2})\/(\d{1,6})\/(\d{1,6})\.png$/.exec(p);
      if (method === "GET" && tileMatch) {
        const z = Number(tileMatch[1]);
        const x = Number(tileMatch[2]);
        const y = Number(tileMatch[3]);
        const pngBuf = await this.getOsmTilePng(z, x, y);
        return {
          status: 200,
          headers: {
            "Content-Type": "image/png",
            "Cache-Control": "public, max-age=86400",
          },
          body: pngBuf,
        };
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
          dmr_overrides_count: this.workspace.dmrOverridesMgr.listEntries().length,
          dmr_overrides_file: this.workspace.dmrOverridesMgr.getFilePath(),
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
        if (body.autoExpandDmr !== undefined && body.autoExpandDmr !== null) {
          nextPrefs.autoExpandDmr = Boolean(body.autoExpandDmr);
        }
        if (body.autoIncludeHotspot !== undefined && body.autoIncludeHotspot !== null) {
          nextPrefs.autoIncludeHotspot = Boolean(body.autoIncludeHotspot);
        }
        if (body.dmrOverridesFile !== undefined && body.dmrOverridesFile !== null) {
          nextPrefs.dmrOverridesFile = cleanSingleLine(body.dmrOverridesFile, 260) || "dmr_overrides.yaml";
        }
        if (body.dmrZoneStrategy !== undefined && body.dmrZoneStrategy !== null) {
          const zs = String(body.dmrZoneStrategy).trim().toLowerCase();
          nextPrefs.dmrZoneStrategy =
            zs === "single" ? "single" : zs === "per_network" ? "per_network" : "per_repeater";
        }
        if (body.dmrDefaultZoneName !== undefined && body.dmrDefaultZoneName !== null) {
          nextPrefs.dmrDefaultZoneName = cleanSingleLine(body.dmrDefaultZoneName, 64) || "DMR Route";
        }
        if (body.dmrZoneNameTemplate !== undefined && body.dmrZoneNameTemplate !== null) {
          nextPrefs.dmrZoneNameTemplate = cleanSingleLine(body.dmrZoneNameTemplate, 64) || "{callsign} {freq}";
        }
        if (body.hotspotDmrId !== undefined) {
          nextPrefs.hotspotDmrId = cleanSingleLine(body.hotspotDmrId, 16) || null;
        }
        if (body.bmHotspotDmrId !== undefined) {
          nextPrefs.bmHotspotDmrId = cleanSingleLine(body.bmHotspotDmrId, 16) || null;
        }
        if (body.tgifHotspotDmrId !== undefined) {
          nextPrefs.tgifHotspotDmrId = cleanSingleLine(body.tgifHotspotDmrId, 16) || null;
        }
        const hsZoneIn = body.hotspotZoneName ?? body.hotspot_zone_name;
        if (hsZoneIn !== undefined && hsZoneIn !== null) {
          nextPrefs.hotspotZoneName = resolveHotspotZoneName(String(hsZoneIn));
        }
        const hsCallIn = body.hotspotCallsign ?? body.hotspot_callsign;
        if (hsCallIn !== undefined && hsCallIn !== null) {
          nextPrefs.hotspotCallsign = cleanSingleLine(hsCallIn, 16).toUpperCase();
        }
        if (body.hotspotNetwork !== undefined && body.hotspotNetwork !== null) {
          nextPrefs.hotspotNetwork =
            String(body.hotspotNetwork).trim().toUpperCase() === "TGIF" ? "TGIF" : "BRANDMEISTER";
        }
        if (body.hotspotMode !== undefined && body.hotspotMode !== null) {
          nextPrefs.hotspotMode =
            String(body.hotspotMode).trim().toLowerCase() === "duplex" ? "duplex" : "simplex";
        }
        if (body.hotspotPower !== undefined && body.hotspotPower !== null) {
          const pw = String(body.hotspotPower).trim().toLowerCase();
          nextPrefs.hotspotPower = pw === "high" ? "High" : pw === "mid" || pw === "medium" ? "Mid" : "Low";
        }
        const rxIn = body.hotspotRxFreqMhz ?? body.hotspotFreqMhz;
        if (rxIn !== undefined && rxIn !== null) {
          const n = Number(rxIn);
          if (Number.isFinite(n) && n >= 144 && n <= 450) {
            nextPrefs.hotspotRxFreqMhz = Number(n.toFixed(5));
            nextPrefs.hotspotFreqMhz = nextPrefs.hotspotRxFreqMhz;
          }
        }
        if (body.hotspotTxFreqMhz !== undefined && body.hotspotTxFreqMhz !== null) {
          const n = Number(body.hotspotTxFreqMhz);
          if (Number.isFinite(n) && n >= 144 && n <= 450) {
            nextPrefs.hotspotTxFreqMhz = Number(n.toFixed(5));
          }
        }
        if (nextPrefs.hotspotMode === "simplex" && nextPrefs.hotspotRxFreqMhz !== undefined) {
          nextPrefs.hotspotTxFreqMhz = nextPrefs.hotspotRxFreqMhz;
        }
        if (body.hotspotColorCode !== undefined && body.hotspotColorCode !== null) {
          const n = Number(body.hotspotColorCode);
          if (Number.isFinite(n) && n >= 0 && n <= 15) nextPrefs.hotspotColorCode = Math.round(n);
        }
        if (body.hotspotNetworkPrefixes !== undefined && body.hotspotNetworkPrefixes !== null) {
          if (typeof body.hotspotNetworkPrefixes === "object" && !Array.isArray(body.hotspotNetworkPrefixes)) {
            const cleanMap: Record<string, string> = {};
            for (const [k, v] of Object.entries(body.hotspotNetworkPrefixes as Record<string, unknown>)) {
              const nk = cleanSingleLine(k, 32);
              const pv = cleanSingleLine(v, 8).replace(/\D+/g, "");
              if (nk && pv) cleanMap[nk] = pv;
            }
            nextPrefs.hotspotNetworkPrefixes = cleanMap;
          }
        }
        const rawHsTgs = body.hotspotTalkgroups ?? body.hotspot_talkgroups;
        if (rawHsTgs !== undefined && Array.isArray(rawHsTgs)) {
          nextPrefs.hotspotTalkgroups = sanitizeHotspotTalkgroups(rawHsTgs);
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
        const lineEndingInput = body.csvLineEnding ?? body.csv_line_ending;
        if (lineEndingInput !== undefined && lineEndingInput !== null) {
          const leUp = cleanSingleLine(lineEndingInput, 16).toUpperCase();
          nextPrefs.csvLineEnding = leUp === "CRLF" ? "CRLF" : leUp === "LF" ? "LF" : "AUTO";
        }
        const chirpModeInput = body.chirpExportMode ?? body.chirp_export_mode;
        if (chirpModeInput !== undefined && chirpModeInput !== null) {
          const cmUp = cleanSingleLine(chirpModeInput, 24).toUpperCase();
          nextPrefs.chirpExportMode = cmUp === "GENERIC" ? "GENERIC" : "DEVICE_SPECIFIC";
        }
        const cacheDirInput = body.cacheDir ?? body.cache_dir;
        if (cacheDirInput !== undefined && cacheDirInput !== null) {
          nextPrefs.cacheDir = cleanSingleLine(cacheDirInput, 400);
        }
        if (body.channelTableColumns && typeof body.channelTableColumns === "object" && !Array.isArray(body.channelTableColumns)) {
          const currentCols = sanitizeChannelTableColumns(cur.channelTableColumns);
          const mergedCols: Record<string, unknown> = { ...currentCols };
          for (const [k, v] of Object.entries(body.channelTableColumns as Record<string, unknown>)) {
            if (k in currentCols && v && typeof v === "object" && !Array.isArray(v)) {
              mergedCols[k] = {
                ...currentCols[k as keyof typeof currentCols],
                ...(v as Record<string, unknown>),
              };
            }
          }
          nextPrefs.channelTableColumns = sanitizeChannelTableColumns(mergedCols);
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
        const updateIntervalIn = body.updateCheckIntervalHours ?? body.update_check_interval_hours;
        if (updateIntervalIn !== undefined && updateIntervalIn !== null) {
          const n = Number(updateIntervalIn);
          if (Number.isFinite(n) && n >= 0 && n <= 168) {
            nextPrefs.updateCheckIntervalHours = Math.round(n);
          }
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
          const incoming = body.panelLayout as Record<string, unknown>;
          const merged: Record<string, unknown> = { ...currentLayout };
          for (const [k, v] of Object.entries(incoming)) {
            if (k === "zoneSizes") {
              if (v === null) {
                delete merged.zoneSizes;
              } else if (v && typeof v === "object" && !Array.isArray(v)) {
                merged.zoneSizes = { ...(v as Record<string, unknown>) };
              }
              continue;
            }
            if (k in currentLayout && v && typeof v === "object" && !Array.isArray(v)) {
              const curItem =
                currentLayout[k] && typeof currentLayout[k] === "object"
                  ? (currentLayout[k] as unknown as Record<string, unknown>)
                  : {};
              merged[k] = { ...curItem, ...(v as Record<string, unknown>) };
            }
          }
          nextPrefs.panelLayout = sanitizePanelLayout(merged);
        }

        this.workspace.prefsMgr.savePreferences(nextPrefs);
        this.workspace.dmrOverridesMgr.setConfiguredPath(nextPrefs.dmrOverridesFile);
        this.workspace.updateCacheDirs(nextPrefs.cacheDir);

        const curTokens = this.workspace.prefsMgr.getEffectiveTokens();
        const nextTokens = { ...curTokens };
        let tokensChanged = false;
        let qrzCredsChanged = false;
        let qrzTouched = false;

        if (body.clearRepeaterBookApiKey === true) {
          nextTokens.repeaterBookApiKey = null;
          nextTokens.repeaterBookStatus = "unverified";
          tokensChanged = true;
        } else if (typeof body.repeaterBookApiKey === "string" && body.repeaterBookApiKey.trim()) {
          const nextKey = cleanSingleLine(body.repeaterBookApiKey, 256);
          if (nextKey !== curTokens.repeaterBookApiKey) nextTokens.repeaterBookStatus = "unverified";
          nextTokens.repeaterBookApiKey = nextKey;
          tokensChanged = true;
        }

        if (body.repeaterBookUserAgent !== undefined) {
          const nextUa = cleanSingleLine(body.repeaterBookUserAgent, 256) || null;
          if (nextUa !== curTokens.repeaterBookUserAgent) nextTokens.repeaterBookStatus = "unverified";
          nextTokens.repeaterBookUserAgent = nextUa;
          tokensChanged = true;
        }

        if (body.radioIdUsername !== undefined) {
          const nextRidUser = cleanSingleLine(body.radioIdUsername, 32).toUpperCase() || null;
          if (nextRidUser !== curTokens.radioIdUsername) nextTokens.radioIdStatus = "unverified";
          nextTokens.radioIdUsername = nextRidUser;
          tokensChanged = true;
        }

        if (body.clearRadioIdApiKey === true) {
          nextTokens.radioIdApiKey = null;
          nextTokens.radioIdStatus = "unverified";
          tokensChanged = true;
        } else if (typeof body.radioIdApiKey === "string" && body.radioIdApiKey.trim()) {
          const nextKey = cleanSingleLine(body.radioIdApiKey, 256);
          if (nextKey !== curTokens.radioIdApiKey) nextTokens.radioIdStatus = "unverified";
          nextTokens.radioIdApiKey = nextKey;
          tokensChanged = true;
        }

        if (body.clearBrandMeisterApiKey === true) {
          nextTokens.brandMeisterApiKey = null;
          nextTokens.brandMeisterStatus = "unverified";
          tokensChanged = true;
        } else if (typeof body.brandMeisterApiKey === "string" && body.brandMeisterApiKey.trim()) {
          const nextKey = cleanSingleLine(body.brandMeisterApiKey, 4096);
          if (nextKey !== curTokens.brandMeisterApiKey) nextTokens.brandMeisterStatus = "unverified";
          nextTokens.brandMeisterApiKey = nextKey;
          tokensChanged = true;
        }

        if (body.clearTgifApiKey === true) {
          nextTokens.tgifApiKey = null;
          nextTokens.tgifStatus = "unverified";
          tokensChanged = true;
        } else if (typeof body.tgifApiKey === "string" && body.tgifApiKey.trim()) {
          const nextKey = cleanSingleLine(body.tgifApiKey, 4096);
          if (nextKey !== curTokens.tgifApiKey) nextTokens.tgifStatus = "unverified";
          nextTokens.tgifApiKey = nextKey;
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
          this.workspace.bmClient.apiKey = normalizeBearerToken(nextTokens.brandMeisterApiKey);
          this.workspace.tgifClient.apiKey = normalizeBearerToken(nextTokens.tgifApiKey);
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
        const tokens = this.workspace.prefsMgr.getEffectiveTokens();
        const key =
          typeof body.repeaterBookApiKey === "string" && body.repeaterBookApiKey.trim()
            ? cleanSingleLine(body.repeaterBookApiKey, 256)
            : tokens.repeaterBookApiKey || "";
        const userAgent =
          body.repeaterBookUserAgent !== undefined
            ? cleanSingleLine(body.repeaterBookUserAgent, 256) || null
            : tokens.repeaterBookUserAgent;
        const result = await this.workspace.repeaterProvider.testApiKey(key, userAgent);
        const usingEffective = Boolean(tokens.repeaterBookApiKey) && key === tokens.repeaterBookApiKey;
        const status =
          !result.ok && result.diagnostic?.isTransient
            ? tokens.repeaterBookStatus || "unverified"
            : usingEffective || !body.repeaterBookApiKey
              ? this.workspace.prefsMgr.recordApiVerificationResult("repeaterBook", Boolean(result.ok))
              : result.ok
                ? "verified"
                : "invalid";
        return jsonResponse({ ...result, repeaterBookStatus: status });
      }

      if (method === "POST" && p === "/api/preferences/test-radioid") {
        const body = parseJsonBody(req.bodyText);
        const tokens = this.workspace.prefsMgr.getEffectiveTokens();
        const callsign =
          typeof body.radioIdUsername === "string" && body.radioIdUsername.trim()
            ? cleanSingleLine(body.radioIdUsername, 32).toUpperCase()
            : tokens.radioIdUsername || this.workspace.prefsMgr.preferences.callsign || "W5CDN";
        const apiKey =
          typeof body.radioIdApiKey === "string" && body.radioIdApiKey.trim()
            ? cleanSingleLine(body.radioIdApiKey, 256)
            : tokens.radioIdApiKey || null;
        const result = await this.workspace.radioIdProvider.testConnection(callsign, apiKey);
        const status =
          !result.ok && result.diagnostic?.isTransient
            ? tokens.radioIdStatus || "unverified"
            : this.workspace.prefsMgr.recordApiVerificationResult("radioId", Boolean(result.ok));
        return jsonResponse({ ...result, radioIdStatus: status });
      }

      if (method === "POST" && p === "/api/preferences/test-brandmeister") {
        const body = parseJsonBody(req.bodyText);
        const tokens = this.workspace.prefsMgr.getEffectiveTokens();
        const prefs = this.workspace.prefsMgr.preferences;
        const key =
          typeof body.brandMeisterApiKey === "string" && body.brandMeisterApiKey.trim()
            ? cleanSingleLine(body.brandMeisterApiKey, 4096)
            : tokens.brandMeisterApiKey || null;
        const deviceId = cleanSingleLine(
          body.bmHotspotDmrId ??
            body.hotspotDmrId ??
            body.hotspot_dmr_id ??
            prefs.bmHotspotDmrId ??
            prefs.hotspotDmrId ??
            prefs.primaryDmrId ??
            "",
          16,
        );
        const result = await this.workspace.bmClient.testApiKey(deviceId, key);
        const usingEffective = Boolean(tokens.brandMeisterApiKey) && key === tokens.brandMeisterApiKey;
        const status =
          !result.ok && result.diagnostic?.isTransient
            ? tokens.brandMeisterStatus || "unverified"
            : usingEffective || !body.brandMeisterApiKey
              ? this.workspace.prefsMgr.recordApiVerificationResult("brandMeister", Boolean(result.ok))
              : result.ok
                ? "verified"
                : "invalid";
        return jsonResponse({ ...result, brandMeisterStatus: status });
      }

      if (method === "POST" && p === "/api/preferences/test-tgif") {
        const body = parseJsonBody(req.bodyText);
        const tokens = this.workspace.prefsMgr.getEffectiveTokens();
        const prefs = this.workspace.prefsMgr.preferences;
        const key =
          typeof body.tgifApiKey === "string" && body.tgifApiKey.trim()
            ? cleanSingleLine(body.tgifApiKey, 4096)
            : tokens.tgifApiKey || null;
        const deviceId = cleanSingleLine(
          body.tgifHotspotDmrId ??
            body.hotspotDmrId ??
            body.hotspot_dmr_id ??
            prefs.tgifHotspotDmrId ??
            prefs.hotspotDmrId ??
            prefs.primaryDmrId ??
            "",
          16,
        );
        const result = await this.workspace.tgifClient.testApiKey(deviceId, key);
        const usingEffective = Boolean(tokens.tgifApiKey) && key === tokens.tgifApiKey;
        const status =
          !result.ok && result.diagnostic?.isTransient
            ? tokens.tgifStatus || "unverified"
            : usingEffective || !body.tgifApiKey
              ? this.workspace.prefsMgr.recordApiVerificationResult("tgif", Boolean(result.ok))
              : result.ok
                ? "verified"
                : "invalid";
        return jsonResponse({ ...result, tgifStatus: status });
      }

      // ─── NWS Alerts ───────────────────────────────────────────────────────
      if (method === "GET" && p === "/api/nws/plan-alerts") {
        const rawStates = (req.query.get("states") || "").trim();
        const targetStates = rawStates
          ? rawStates.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
          : Array.isArray(this.workspace.session.summary_data.states)
            ? (this.workspace.session.summary_data.states as string[])
            : [];
        const nwsRes = await this.workspace.nwsService.getAlertsForStates(targetStates);
        if (!nwsRes.online) {
          const diagnostic = await diagnoseServiceFailure({
            serviceId: "nws",
            url: "https://api.weather.gov/alerts/active",
            offlineOnly: this.workspace.offlineOnly,
            error: new Error(nwsRes.error || "NWS weather service unreachable"),
          });
          return jsonResponse({ ...nwsRes, diagnostic });
        }
        return jsonResponse(nwsRes);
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
        const updBody = parseJsonBody(req.bodyText);
        const sess = this.workspace.session;
        if (
          Array.isArray(updBody.sequence_order) &&
          updBody.sequence_order.some((k) => String(k || "").trim() === "MY_HOTSPOT") &&
          sess.hotspot_channels.length === 0
        ) {
          const rId = String(updBody.radio_id ?? sess.radio_spec?.id ?? sess.recipe?.radio_target?.radio_id ?? "").trim();
          const targetSpec = rId && this.workspace.radioMgr.hasRadio(rId)
            ? this.workspace.radioMgr.getRadio(rId)
            : sess.radio_spec;
          if (targetSpec && targetSpec.supportedModes.some((m) => ["DMR", "DIGITAL"].includes(m.toUpperCase()))) {
            const resolvedHs = await this.resolveAutoHotspotChannels(targetSpec);
            sess.hotspot_channels = resolvedHs.channels;
          }
        }
        return jsonResponse(this.handleCodeplugUpdate(updBody));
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
        return jsonResponse(await this.handleExpandDmr(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/codeplug/expand-dstar") {
        return jsonResponse(this.handleExpandDstar());
      }

      if (method === "POST" && p === "/api/codeplug/assign-zones") {
        return jsonResponse(this.handleAssignZones(parseJsonBody(req.bodyText)));
      }

      if (method === "GET" && p === "/api/codeplug/report") {
        const rawSlots = (req.query.get("slots") || "").trim();
        const selectedSlots = rawSlots
          ? rawSlots
              .split(",")
              .map((s) => Number(s.trim()))
              .filter((n) => Number.isInteger(n))
          : undefined;
        const scope = cleanSingleLine(req.query.get("scope") || "", 24).toLowerCase() || undefined;
        return jsonResponse(this.handleCodeplugReport(selectedSlots, scope));
      }

      if (method === "POST" && p === "/api/codeplug/export") {
        return this.handleCodeplugExport(parseJsonBody(req.bodyText));
      }

      if (method === "POST" && p === "/api/codeplug/export-by-band") {
        return jsonResponse(this.handleCodeplugExportByBand(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/codeplug/export-dmr-bundle") {
        return await this.handleCodeplugExportDmrBundle(parseJsonBody(req.bodyText));
      }

      // ─── DMR Overrides, Artifacts & Hotspot Sync API ──────────────────────
      if (method === "GET" && p === "/api/dmr/overrides") {
        return jsonResponse({
          file_path: this.workspace.dmrOverridesMgr.getFilePath(),
          overrides: this.workspace.dmrOverridesMgr.listEntries(),
        });
      }

      if (method === "POST" && p === "/api/dmr/overrides") {
        const body = parseJsonBody(req.bodyText);
        const originalKey = typeof body.originalKey === "string" ? body.originalKey : undefined;
        const saved = this.workspace.dmrOverridesMgr.upsertEntry(body.entry ?? body, originalKey);
        const shouldAutoApply = body.apply_to_plan !== false;
        const sess = this.workspace.session;
        let appliedToPlan = false;
        let activePlanPayload: Record<string, unknown> | null = null;
        if (
          shouldAutoApply &&
          sess.codeplug &&
          sess.radio_spec &&
          sess.codeplug.channels.some((ch) => matchesDmrOverrideEntry(ch, saved, originalKey))
        ) {
          activePlanPayload = await this.handleExpandDmr({});
          appliedToPlan = true;
        }
        return jsonResponse({
          saved: true,
          entry: saved,
          file_path: this.workspace.dmrOverridesMgr.getFilePath(),
          overrides: this.workspace.dmrOverridesMgr.listEntries(),
          applied_to_plan: appliedToPlan,
          ...(activePlanPayload ? { active_plan: activePlanPayload, dmr_artifacts: activePlanPayload.dmr_artifacts } : {}),
          message: appliedToPlan
            ? `Saved DMR profile for ${saved.callsign} (${saved.output_freq.toFixed(4)} MHz) and applied it to the active plan.`
            : `Saved DMR profile for ${saved.callsign} (${saved.output_freq.toFixed(4)} MHz).`,
        });
      }

      if (method === "GET" && p === "/api/dmr/overrides/export") {
        const exported = this.workspace.dmrOverridesMgr.exportYaml();
        return textDownloadResponse(exported.yaml, "application/x-yaml; charset=utf-8", exported.filename);
      }

      if (method === "POST" && p === "/api/dmr/overrides/import") {
        const body = parseJsonBody(req.bodyText);
        const yamlText = typeof body.yaml_text === "string" ? body.yaml_text : String(body.content ?? "");
        const filename = cleanSingleLine(body.filename ?? "dmr_overrides.yaml", 120) || "dmr_overrides.yaml";
        const mode = String(body.mode ?? "merge").toLowerCase() === "replace" ? "replace" : "merge";
        const imported = this.workspace.dmrOverridesMgr.importYaml(yamlText, filename, mode);
        return jsonResponse({
          imported: true,
          count: imported.length,
          file_path: this.workspace.dmrOverridesMgr.getFilePath(),
          overrides: this.workspace.dmrOverridesMgr.listEntries(),
          message: `Imported ${imported.length} DMR repeater override(s) from ${filename}.`,
        });
      }

      const dmrOverrideDeleteMatch = p.match(/^\/api\/dmr\/overrides\/([^/]+)$/);
      if (method === "DELETE" && dmrOverrideDeleteMatch) {
        const key = decodeURIComponent(dmrOverrideDeleteMatch[1]);
        const deleted = this.workspace.dmrOverridesMgr.deleteEntry(key);
        if (!deleted) throw new ApiError(404, `DMR override '${key}' not found.`);
        return jsonResponse({
          deleted: true,
          key,
          file_path: this.workspace.dmrOverridesMgr.getFilePath(),
          overrides: this.workspace.dmrOverridesMgr.listEntries(),
        });
      }

      if (method === "GET" && p === "/api/dmr/artifacts") {
        const sess = this.workspace.session;
        if (!sess.codeplug || !sess.radio_spec) {
          return jsonResponse({ active: false, artifacts: null });
        }
        const artifacts = buildDmrArtifactsFromChannels(
          sess.codeplug.channels,
          sess.dmr_resolutions,
          sess.radio_spec,
        );
        return jsonResponse({ active: true, artifacts });
      }

      if (method === "POST" && p === "/api/dmr/sync-hotspot") {
        return jsonResponse(await this.handleSyncHotspot(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/dmr/hotspot-talkgroups/save") {
        return jsonResponse(this.handleSaveHotspotTalkgroups(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/dmr/hotspot-talkgroups/import") {
        return jsonResponse(await this.handleImportHotspotTalkgroups(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/dmr/hotspot-talkgroups/build") {
        return jsonResponse(this.handleBuildHotspotTalkgroups(parseJsonBody(req.bodyText)));
      }

      if (method === "POST" && p === "/api/dmr/sync-users") {
        const body = parseJsonBody(req.bodyText);
        const forceRefresh = body.force === true || body.forceRefresh === true;
        const result = await this.workspace.radioIdProvider.syncUsers({ forceRefresh });
        return jsonResponse(result);
      }

      if (method === "GET" && p === "/api/cache/status") {
        const prefs = this.workspace.prefsMgr.preferences;
        return jsonResponse({
          cache_root: getCacheDir(this.workspace.baseDir, prefs.cacheDir),
          repeaterbook_dir: this.workspace.repeaterProvider.getCacheDir(),
          brandmeister_dir: this.workspace.bmClient.cacheDir,
          radioid_dir: this.workspace.radioIdProvider.cacheDir,
          radioid_files: this.workspace.radioIdProvider.getCacheStatus(),
          brandmeister_files: this.workspace.bmClient.listCachedRepeaters(),
          repeaterbook_states: this.workspace.repeaterProvider.listCachedStateFiles(),
          ttls: {
            repeaterbook_days: prefs.repeaterMaxAgeDays || 30,
            radioid_days: 7,
            brandmeister_hours: 24,
            callsign_lookup_days: prefs.lookupCacheTtlDays || 30,
          },
        });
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
          dmr_overrides_count: this.workspace.dmrOverridesMgr.listEntries().length,
          dmr_overrides_file: this.workspace.dmrOverridesMgr.getFilePath(),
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
      const rawCorrZoneGrouping = cleanSingleLine(
        body.corridor_zone_grouping ?? body.zone_grouping ?? "",
        32,
      ).toUpperCase();
      const corridorZoneGrouping =
        rawCorrZoneGrouping === "NONE" || rawCorrZoneGrouping === "OFF"
          ? "NONE"
          : rawCorrZoneGrouping === "BY_ROUTE_AND_CITY" ||
              rawCorrZoneGrouping === "BOTH" ||
              rawCorrZoneGrouping === "ROUTE_AND_CITY"
            ? "BY_ROUTE_AND_CITY"
            : "BY_CITY";

      recipe = {
        version: "1.0",
        mode: "ROUTE_CORRIDOR",
        name: planName,
        description: planDescription,
        corridor: { waypoints, corridor_width_miles: corridorWidth, zone_grouping: corridorZoneGrouping },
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
      const rawZoneGrouping = cleanSingleLine(
        body.proximity_zone_grouping ?? body.zone_grouping ?? "",
        40,
      ).toUpperCase();
      const proximityZoneGrouping =
        rawZoneGrouping === "BY_RING_AND_CITY_SPLIT_DMR" || rawZoneGrouping === "RING_AND_CITY_SPLIT_DMR"
          ? "BY_RING_AND_CITY_SPLIT_DMR"
          : rawZoneGrouping === "BY_CITY_SPLIT_DMR" || rawZoneGrouping === "CITY_SPLIT_DMR"
            ? "BY_CITY_SPLIT_DMR"
            : rawZoneGrouping === "BY_CITY" || rawZoneGrouping === "BY_LOCATION" || rawZoneGrouping === "CITY"
              ? "BY_CITY"
              : rawZoneGrouping === "BY_RING" || rawZoneGrouping === "RING"
                ? "BY_RING"
                : "BY_RING_AND_CITY";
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
      const ringSpecs = computeProximityRingBounds(radiusMiles);
      const rings: Array<{ index: number; start_mi: number; end_mi: number; color: string; count: number }> = ringSpecs.map(
        (rg, idx) => {
          const startMi = rg.startMiExact ?? rg.start_mi;
          const endMi = rg.endMiExact ?? rg.end_mi;
          const count = matches.filter((m) =>
            idx === 0 ? m.distanceMiles <= endMi : m.distanceMiles > startMi && m.distanceMiles <= endMi,
          ).length;
          return {
            index: rg.index,
            start_mi: rg.start_mi,
            end_mi: rg.end_mi,
            color: RING_COLORS[(rg.index - 1) % RING_COLORS.length],
            count,
          };
        },
      );

      const cityClean = centerLoc.split(",")[0].trim();
      const customName = cleanSingleLine(body.plan_name ?? "", 100);
      const planName = customName || `${cityClean}_Proximity_${Math.round(radiusMiles)}mi`;

      recipe = {
        version: "1.0",
        mode: "PROXIMITY_SEARCH",
        name: planName,
        description: planDescription,
        corridor: null,
        proximity: { center_location: centerLoc, radius_miles: radiusMiles, zone_grouping: proximityZoneGrouping },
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

    if (mode !== "AVIATION_PLANNER" && primaryChannels.length > 0) {
      const enrichRes = await this.workspace.radioIdProvider.enrichDmrChannels(primaryChannels);
      primaryChannels = enrichRes.channels;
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
    const radioSupportsDmr = radioSpec.supportedModes.some((m) =>
      ["DMR", "DIGITAL"].includes(String(m || "").toUpperCase()),
    );
    const shouldAutoHotspot =
      this.workspace.prefsMgr.preferences.autoIncludeHotspot === true &&
      radioSupportsDmr &&
      mode !== "AVIATION_PLANNER";
    if (shouldAutoHotspot && !recipe.sequence_order.includes("MY_HOTSPOT")) {
      recipe = { ...recipe, sequence_order: [...recipe.sequence_order, "MY_HOTSPOT"] };
    }
    let hotspotChannels: RadioChannel[] = [];
    if (recipe.sequence_order.includes("MY_HOTSPOT") && radioSupportsDmr) {
      const hsResolved = await this.resolveAutoHotspotChannels(radioSpec);
      hotspotChannels = hsResolved.channels;
      if (hsResolved.notice) notices.push(hsResolved.notice);
      if (!recipe.radio_target.modes.includes("DMR")) {
        recipe = {
          ...recipe,
          radio_target: { ...recipe.radio_target, modes: [...recipe.radio_target.modes, "DMR"] },
        };
      }
      if (hotspotChannels.length > 0) {
        const hsBand = channelBand(hotspotChannels[0].rxFreq);
        const hsCanon = radioSpec.supportedBands.find((b) => b.toLowerCase() === hsBand.toLowerCase());
        if (hsCanon && !hasBand(bands, hsCanon)) {
          bands = [...bands, hsCanon];
          recipe = { ...recipe, radio_target: { ...recipe.radio_target, bands } };
        }
      }
    }

    const rawAssembled = SequenceOrganizer.assemble({
      codeplugName: recipe.name,
      sequenceKeys: recipe.sequence_order,
      primaryChannels,
      hotspotChannels,
      targetSpec: uncondensedSpec,
      templateManager: this.workspace.templateMgr,
      allowedBands: bands,
      allowedModes: recipe.radio_target.modes,
      namingFormat: "STANDARD",
      dstarDefaults,
    });

    let codeplug = SequenceOrganizer.assemble({
      codeplugName: recipe.name,
      sequenceKeys: recipe.sequence_order,
      primaryChannels,
      hotspotChannels,
      targetSpec: assemblySpec,
      templateManager: this.workspace.templateMgr,
      allowedBands: bands,
      allowedModes: recipe.radio_target.modes,
      namingFormat,
      dstarDefaults,
    });

    // Automatically create Zones / Banks for Proximity (Ring + City / Ring / City) and Route Corridor (City / Route + City) on supporting radios
    const configuredHotspotZone = resolveHotspotZoneName(this.workspace.prefsMgr.preferences.hotspotZoneName);
    let finalRawChannels = [...rawAssembled.channels];
    if (getRadioZoneBankProfile(radioSpec).supportsZonesOrBanks) {
      if (
        mode === "PROXIMITY_SEARCH" &&
        Array.isArray(mapData.center) &&
        mapData.center.length === 2 &&
        recipe.proximity
      ) {
        const proxCtx: ProximityRingContext = {
          centerLat: Number(mapData.center[0]),
          centerLon: Number(mapData.center[1]),
          radiusMiles: recipe.proximity.radius_miles,
          rings: computeProximityRingBounds(recipe.proximity.radius_miles),
        };
        codeplug = {
          name: codeplug.name,
          channels: applyProximityZoneGrouping(codeplug.channels, recipe.proximity.zone_grouping, {
            radioSpec,
            proximity: proxCtx,
            hotspotZoneName: configuredHotspotZone,
          }).channels,
        };
        finalRawChannels = applyProximityZoneGrouping(finalRawChannels, recipe.proximity.zone_grouping, {
          radioSpec,
          proximity: proxCtx,
          hotspotZoneName: configuredHotspotZone,
        }).channels;
      } else if (mode === "ROUTE_CORRIDOR" && recipe.corridor && recipe.corridor.zone_grouping !== "NONE") {
        const startShort = (recipe.corridor.waypoints[0] || "Route").split(",")[0].trim();
        const endShort = (recipe.corridor.waypoints[recipe.corridor.waypoints.length - 1] || "").split(",")[0].trim();
        const routeLabel = endShort && endShort !== startShort ? `${startShort}-${endShort}` : startShort;
        codeplug = {
          name: codeplug.name,
          channels: applyCorridorZoneGrouping(codeplug.channels, recipe.corridor.zone_grouping, {
            radioSpec,
            routeLabel,
            hotspotZoneName: configuredHotspotZone,
          }).channels,
        };
        finalRawChannels = applyCorridorZoneGrouping(finalRawChannels, recipe.corridor.zone_grouping, {
          radioSpec,
          routeLabel,
          hotspotZoneName: configuredHotspotZone,
        }).channels;
      }
    }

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
    this.workspace.session.hotspot_channels = hotspotChannels;
    this.workspace.session.raw_channels = finalRawChannels;
    this.workspace.session.map_data = mapData;
    this.workspace.session.summary_data = summary;
    this.workspace.session.notices = notices;
    this.workspace.saveSession();

    if (
      this.workspace.prefsMgr.preferences.autoExpandDmr === true &&
      codeplug.channels.some(
        (ch) => (ch.mode || "").toUpperCase() === "DMR" && !isHotspotChannel(ch) && !isExplicitCustomDmrChannel(ch),
      )
    ) {
      return await this.handleExpandDmr({ skip_undo: true });
    }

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

    const radioId = String(body.radio_id ?? sess.radio_spec?.id ?? sess.recipe.radio_target.radio_id ?? "").trim();
    const spec = this.workspace.radioMgr.getRadio(radioId);
    const reqBands = Array.isArray(body.bands) ? body.bands.map((b) => String(b).trim()).filter(Boolean) : [];
    const reqModes = Array.isArray(body.modes) ? body.modes.map((m) => String(m).trim().toUpperCase()).filter(Boolean) : [];
    const reqNaming = typeof body.naming_format === "string" ? body.naming_format.trim().toUpperCase() : "";
    const radioChanged = Boolean(body.radio_changed);
    const hasExplicitSeq = Array.isArray(body.sequence_order);
    const reqSequenceOrder = hasExplicitSeq
      ? Array.from(new Set((body.sequence_order as unknown[]).map((s) => String(s ?? "").trim()).filter(Boolean)))
      : null;
    const includeGmrsStd =
      body.include_gmrs_std !== undefined
        ? Boolean(body.include_gmrs_std)
        : reqSequenceOrder !== null
          ? reqSequenceOrder.includes("TEMPLATE:gmrs_channels")
          : sess.recipe.sequence_order.includes("TEMPLATE:gmrs_channels");
    const includeCalling =
      body.include_calling !== undefined ? Boolean(body.include_calling) : undefined;
    const rawChanged = body.changed && typeof body.changed === "object" ? (body.changed as Record<string, unknown>) : null;
    const changeHint: BandModeChangeHint | null =
      rawChanged &&
      (rawChanged.kind === "band" || rawChanged.kind === "mode") &&
      typeof rawChanged.value === "string"
        ? { kind: rawChanged.kind, value: rawChanged.value, checked: Boolean(rawChanged.checked) }
        : null;

    const isRadioSwitch =
      radioChanged || (sess.radio_spec !== null && sess.radio_spec.id !== spec.id && reqBands.length === 0 && !hasExplicitSeq);
    const supportsGmrs = hasBand(spec.supportedBands, "GMRS");
    const isGmrsOnly = supportsGmrs && !hasBand(spec.supportedBands, "2m");
    const isAviationMode = sess.recipe.mode === "AVIATION_PLANNER";

    let activeNaming: string;
    let activeBands: string[];
    let activeModes: string[];
    const prevSeq = [...sess.recipe.sequence_order];
    let seq = reqSequenceOrder !== null ? [...reqSequenceOrder] : [...prevSeq];
    const sequenceChanged =
      reqSequenceOrder !== null &&
      (seq.length !== prevSeq.length || seq.some((k, i) => k !== prevSeq[i]));

    if (sequenceChanged) {
      sess.pushUndo("Update sequence blocks");
    }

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

      // If user explicitly added or removed WX, GMRS, or Calling template block in Sequence Builder, keep band/mode aligned
      if (sequenceChanged) {
        const prevSet = new Set(prevSeq);
        const hasWxTpl = (arr: string[] | Set<string>) =>
          arr instanceof Set
            ? arr.has("TEMPLATE:noaa_wx_channels") || arr.has("TEMPLATE:noaa_weather")
            : arr.includes("TEMPLATE:noaa_wx_channels") || arr.includes("TEMPLATE:noaa_weather");
        const addedWx = hasWxTpl(seq) && !hasWxTpl(prevSet);
        const removedWx = !hasWxTpl(seq) && hasWxTpl(prevSet);
        const addedGmrs = seq.includes("TEMPLATE:gmrs_channels") && !prevSet.has("TEMPLATE:gmrs_channels");
        const addedCalling =
          (seq.includes("TEMPLATE:calling_channels") || seq.includes("TEMPLATE:builtin_calling_channels")) &&
          !prevSet.has("TEMPLATE:calling_channels") &&
          !prevSet.has("TEMPLATE:builtin_calling_channels");
        if (addedWx && hasBand(spec.supportedBands, "WX")) {
          const wxCanon = spec.supportedBands.find((b) => b.toLowerCase() === "wx") || "WX";
          if (!hasBand(baseBands, "WX")) baseBands.push(wxCanon);
          if (!baseModes.includes("FM")) baseModes.push("FM");
        } else if (removedWx) {
          for (let i = baseBands.length - 1; i >= 0; i -= 1) {
            if (baseBands[i].toLowerCase() === "wx") baseBands.splice(i, 1);
          }
        }
        if (addedGmrs && supportsGmrs) {
          const gmrsCanon = spec.supportedBands.find((b) => b.toLowerCase() === "gmrs") || "GMRS";
          if (!hasBand(baseBands, "GMRS")) baseBands.push(gmrsCanon);
          if (!baseModes.includes("FM")) baseModes.push("FM");
        }
        if (addedCalling && !baseModes.includes("FM")) {
          baseModes.push("FM");
        }
        const addedHotspot = seq.includes("MY_HOTSPOT") && !prevSet.has("MY_HOTSPOT");
        if (addedHotspot && spec.supportedModes.some((m) => ["DMR", "DIGITAL"].includes(m.toUpperCase()))) {
          if (!baseModes.includes("DMR")) baseModes.push("DMR");
          const hsFreq = sess.hotspot_channels[0]?.rxFreq ?? this.workspace.prefsMgr.preferences.hotspotRxFreqMhz ?? 438.8;
          const hsBand = channelBand(hsFreq);
          const hsCanon = spec.supportedBands.find((b) => b.toLowerCase() === hsBand.toLowerCase());
          if (hsCanon && !hasBand(baseBands, hsCanon)) baseBands.push(hsCanon);
        }
      }

      const reconciled = reconcileBandsAndModes({
        spec,
        bands: baseBands,
        modes: baseModes,
        changed: changeHint,
        isAviationMode,
      });
      activeBands = reconciled.bands;
      activeModes = reconciled.modes;

      if (includeCalling !== undefined) {
        if (includeCalling) {
          if (!seq.includes("TEMPLATE:calling_channels")) seq = ["TEMPLATE:calling_channels", ...seq];
        } else {
          seq = seq.filter((k) => k !== "TEMPLATE:calling_channels" && k !== "TEMPLATE:builtin_calling_channels");
        }
      }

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
      hotspotChannels: sess.hotspot_channels,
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
      hotspotChannels: sess.hotspot_channels,
      targetSpec: { ...assemblySpec, maxNameLength: 64, allowDots: true, allowSpaces: true },
      templateManager: this.workspace.templateMgr,
      allowedBands: activeBands,
      allowedModes: updatedRecipe.radio_target.modes,
      namingFormat: "STANDARD",
      dstarDefaults,
    });

    let finalRawChannels = [...rawAssembled.channels];
    const centerArr = Array.isArray(sess.map_data?.center) ? sess.map_data.center : null;
    const configuredHotspotZone = resolveHotspotZoneName(this.workspace.prefsMgr.preferences.hotspotZoneName);
    if (getRadioZoneBankProfile(spec).supportsZonesOrBanks) {
      if (
        updatedRecipe.mode === "PROXIMITY_SEARCH" &&
        centerArr &&
        centerArr.length === 2 &&
        updatedRecipe.proximity
      ) {
        const proxCtx: ProximityRingContext = {
          centerLat: Number(centerArr[0]),
          centerLon: Number(centerArr[1]),
          radiusMiles: updatedRecipe.proximity.radius_miles,
          rings: computeProximityRingBounds(updatedRecipe.proximity.radius_miles),
        };
        assembled = {
          name: assembled.name,
          channels: applyProximityZoneGrouping(assembled.channels, updatedRecipe.proximity.zone_grouping, {
            radioSpec: spec,
            proximity: proxCtx,
            hotspotZoneName: configuredHotspotZone,
          }).channels,
        };
        finalRawChannels = applyProximityZoneGrouping(finalRawChannels, updatedRecipe.proximity.zone_grouping, {
          radioSpec: spec,
          proximity: proxCtx,
          hotspotZoneName: configuredHotspotZone,
        }).channels;
      } else if (
        updatedRecipe.mode === "ROUTE_CORRIDOR" &&
        updatedRecipe.corridor &&
        updatedRecipe.corridor.zone_grouping !== "NONE"
      ) {
        const startShort = (updatedRecipe.corridor.waypoints[0] || "Route").split(",")[0].trim();
        const endShort = (updatedRecipe.corridor.waypoints[updatedRecipe.corridor.waypoints.length - 1] || "")
          .split(",")[0]
          .trim();
        const routeLabel = endShort && endShort !== startShort ? `${startShort}-${endShort}` : startShort;
        assembled = {
          name: assembled.name,
          channels: applyCorridorZoneGrouping(assembled.channels, updatedRecipe.corridor.zone_grouping, {
            radioSpec: spec,
            routeLabel,
            hotspotZoneName: configuredHotspotZone,
          }).channels,
        };
        finalRawChannels = applyCorridorZoneGrouping(finalRawChannels, updatedRecipe.corridor.zone_grouping, {
          radioSpec: spec,
          routeLabel,
          hotspotZoneName: configuredHotspotZone,
        }).channels;
      }
    }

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
    sess.raw_channels = finalRawChannels;
    sess.radio_spec = spec;
    sess.notices = notices;
    sess.dmr_resolutions = [];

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

    const isDmrMode = normalizedMode === "DMR";
    let colorCode = cur.colorCode;
    if (body.colorCode !== undefined) {
      if (body.colorCode === null || body.colorCode === "") {
        colorCode = null;
      } else {
        const n = Number(body.colorCode);
        if (Number.isFinite(n)) colorCode = Math.max(0, Math.min(15, Math.round(n)));
      }
    }
    let timeSlot = cur.timeSlot;
    if (body.timeSlot !== undefined) {
      if (body.timeSlot === null || body.timeSlot === "") {
        timeSlot = null;
      } else {
        const n = Number(body.timeSlot);
        if (n === 1 || n === 2) timeSlot = n;
      }
    }
    let dmrId = body.dmrId !== undefined ? cleanSingleLine(body.dmrId, 32) || null : cur.dmrId;
    let contact = body.contact !== undefined ? cleanSingleLine(body.contact, 64) || null : cur.contact;
    let dmrRepeaterId =
      body.dmrRepeaterId !== undefined
        ? cleanSingleLine(body.dmrRepeaterId, 16).replace(/\D+/g, "") || null
        : cur.dmrRepeaterId ?? null;
    if (isDmrMode) {
      if (colorCode === null) colorCode = 1;
      if (timeSlot === null) timeSlot = 1;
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
      toneMode: isDmrMode ? "None" : toneMode,
      ctcss: isDmrMode ? "None" : ctcss,
      rxCtcss: isDmrMode ? "None" : rxCtcss,
      dcs: isDmrMode ? "None" : dcs,
      rxDcs: isDmrMode ? "None" : rxDcs,
      colorCode,
      timeSlot,
      dmrId,
      contact,
      dmrRepeaterId,
      zoneName:
        body.zoneName !== undefined
          ? formatChannelZones(
              parseChannelZones(String(body.zoneName ?? ""), getRadioZoneBankProfile(spec).maxNameLength),
              getRadioZoneBankProfile(spec).maxNameLength,
            )
          : cur.zoneName ?? null,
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
   * Assigns channels into radio-appropriate Zones or Banks via a grouping rule,
   * manual bulk slot assignment, or group rename (with full Undo support).
   */
  private handleAssignZones(body: Record<string, unknown>): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.recipe || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug session.");
    }
    const profile = getRadioZoneBankProfile(sess.radio_spec);
    const rawRule = typeof body.rule === "string" ? body.rule.trim().toUpperCase() : "";
    const rawMode = typeof body.mode === "string" ? body.mode.trim().toLowerCase() : "replace";
    const applyMode: ZoneBankApplyMode =
      rawMode === "append" ? "append" : rawMode === "remove" ? "remove" : "replace";
    const slots = Array.isArray(body.slots)
      ? body.slots.map((n) => Number(n)).filter((n) => Number.isInteger(n))
      : undefined;
    const renameFrom = typeof body.rename_from === "string" ? cleanSingleLine(body.rename_from, 48) : "";
    const customName =
      typeof body.zone_name === "string"
        ? body.zone_name
        : typeof body.custom_name === "string"
          ? body.custom_name
          : "";

    let result;
    let undoLabel: string;
    let message: string;

    if (rawRule) {
      if (!VALID_ZONE_BANK_RULES.has(rawRule as ZoneBankRule)) {
        throw new ApiError(400, `Unsupported ${profile.label.toLowerCase()} rule '${rawRule}'.`);
      }
      const rule = rawRule as ZoneBankRule;
      const ruleMode = applyMode === "append" ? "append" : "replace";
      undoLabel = `${ruleMode === "append" ? "Add" : "Assign"} ${profile.pluralLabel} (${rule})`;
      sess.pushUndo(undoLabel);
      const centerArr = Array.isArray(sess.map_data?.center) ? sess.map_data.center : null;
      const proximityCtx: ProximityRingContext | null =
        sess.recipe?.mode === "PROXIMITY_SEARCH" && centerArr && centerArr.length === 2 && sess.recipe.proximity
          ? {
              centerLat: Number(centerArr[0]),
              centerLon: Number(centerArr[1]),
              radiusMiles: sess.recipe.proximity.radius_miles,
              rings: computeProximityRingBounds(sess.recipe.proximity.radius_miles) as ProximityRingSpec[],
            }
          : null;
      result = applyZoneBankRule(sess.codeplug.channels, rule, {
        radioSpec: sess.radio_spec,
        customName,
        targetSlots: slots,
        mode: ruleMode,
        proximity: proximityCtx,
        hotspotZoneName: resolveHotspotZoneName(this.workspace.prefsMgr.preferences.hotspotZoneName),
      });
      message =
        rule === "CLEAR"
          ? `Cleared ${profile.label.toLowerCase()} assignments on ${result.affectedCount} channel(s).`
          : `${ruleMode === "append" ? "Added" : "Organized"} ${result.affectedCount} channel(s) across ${result.groups.length} ${result.groups.length === 1 ? profile.label.toLowerCase() : profile.pluralLabel.toLowerCase()}.`;
    } else if (renameFrom) {
      undoLabel = `Rename ${profile.label} '${renameFrom}'`;
      sess.pushUndo(undoLabel);
      result = assignManualZoneBank(sess.codeplug.channels, {
        renameFrom,
        zoneName: customName,
        radioSpec: sess.radio_spec,
      });
      const nextLabel = formatChannelZones(parseChannelZones(customName, profile.maxNameLength), profile.maxNameLength);
      message = nextLabel
        ? `Renamed ${profile.label.toLowerCase()} '${renameFrom}' to '${nextLabel}' (${result.affectedCount} channel(s)).`
        : `Removed ${profile.label.toLowerCase()} '${renameFrom}' (${result.affectedCount} channel(s)).`;
    } else if (slots && slots.length > 0) {
      const nextLabel = formatChannelZones(parseChannelZones(customName, profile.maxNameLength), profile.maxNameLength);
      undoLabel =
        applyMode === "append"
          ? `Add ${slots.length} ch to ${profile.label} '${nextLabel || ""}'`
          : applyMode === "remove"
            ? `Remove ${profile.label} '${nextLabel || ""}' from ${slots.length} ch`
            : nextLabel
              ? `Assign ${slots.length} ch to ${profile.label} '${nextLabel}'`
              : `Clear ${profile.label} on ${slots.length} ch`;
      sess.pushUndo(undoLabel);
      result = assignManualZoneBank(sess.codeplug.channels, {
        slots,
        zoneName: customName,
        mode: applyMode,
        radioSpec: sess.radio_spec,
      });
      message =
        applyMode === "append" && nextLabel
          ? `Added ${result.affectedCount} channel(s) to ${profile.label.toLowerCase()} '${nextLabel}' (keeping existing memberships).`
          : applyMode === "remove" && nextLabel
            ? `Removed ${profile.label.toLowerCase()} '${nextLabel}' from ${result.affectedCount} channel(s).`
            : nextLabel
              ? `Assigned ${result.affectedCount} channel(s) to ${profile.label.toLowerCase()} '${nextLabel}'.`
              : `Cleared ${profile.label.toLowerCase()} on ${result.affectedCount} channel(s).`;
    } else {
      throw new ApiError(400, `Provide a rule, rename_from, or slots to update ${profile.pluralLabel.toLowerCase()}.`);
    }

    sess.codeplug = { name: sess.codeplug.name, channels: result.channels };
    this.workspace.saveSession();
    return this.serializeActivePlan(message);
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
   * Handles expand DMR via the 3-tier resolution waterfall (Local YAML Override -> BrandMeister v2 -> Fallback).
   */
  private async handleExpandDmr(body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.recipe || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug session.");
    }
    const prefs = this.workspace.prefsMgr.preferences;
    const tokens = this.workspace.prefsMgr.getEffectiveTokens();
    this.workspace.dmrOverridesMgr.setConfiguredPath(prefs.dmrOverridesFile);
    this.workspace.bmClient.apiKey = normalizeBearerToken(tokens.brandMeisterApiKey);

    const routeZoneOverride =
      cleanSingleLine(body.dmr_zone ?? body.dmrZone ?? sess.recipe.dmr_zone ?? "", 64) || null;
    if (body.dmr_zone !== undefined || body.dmrZone !== undefined) {
      sess.recipe = { ...sess.recipe, dmr_zone: routeZoneOverride };
    }

    const preEnriched = await this.workspace.radioIdProvider.enrichDmrChannels(sess.codeplug.channels);
    const result = await expandDmrChannelsWithArtifacts(preEnriched.channels, {
      overrides: this.workspace.dmrOverridesMgr,
      bmClient: this.workspace.bmClient,
      defaultTalkgroupsSpec: prefs.defaultDmrTalkgroups,
      primaryDmrId: prefs.primaryDmrId,
      radioSpec: sess.radio_spec,
      routeZoneOverride,
      zoneStrategy: prefs.dmrZoneStrategy || "per_repeater",
      defaultZoneName: prefs.dmrDefaultZoneName || "DMR Route",
      zoneNameTemplate: prefs.dmrZoneNameTemplate || "{callsign} {freq}",
      networkPrefixes: prefs.hotspotNetworkPrefixes,
      preserveExistingZones:
        sess.recipe.mode === "PROXIMITY_SEARCH" ||
        (sess.recipe.mode === "ROUTE_CORRIDOR" && sess.recipe.corridor?.zone_grouping !== "NONE"),
    });

    const hasAnyDmr = sess.codeplug.channels.some((c) => (c.mode || "").toUpperCase() === "DMR");
    let msg = hasAnyDmr
      ? "All DMR channels in this codeplug already have explicit talkgroups configured."
      : "No DMR channels present in current codeplug.";
    if (result.expandedRepeaterCount > 0) {
      if (body.skip_undo !== true) {
        sess.pushUndo(`Expand ${result.expandedRepeaterCount} DMR repeater(s)`);
      }
      const renumbered = renumberChannels(result.channels, sess.radio_spec.startChannel);
      sess.codeplug = { name: sess.codeplug.name, channels: renumbered };
      sess.dmr_resolutions = result.artifacts.resolutions;
      const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(renumbered, sess.recipe.radio_target.bands);
      sess.summary_data.band_counts = bandCounts;
      sess.map_data.channels = mapChannels;

      // Refresh calm informational notice if any repeaters used default fallback talkgroups
      sess.notices = sess.notices.filter(
        (n) => n.action !== "dmr_fallback_guide" && !n.message.includes("UNVERIFIED_NON_BM"),
      );
      const fallbackNotice = buildDmrFallbackNotice(result.unverifiedCount, result.expandedRepeaterCount);
      if (fallbackNotice) {
        sess.notices.push(fallbackNotice);
      }

      this.workspace.saveSession();
      const bmCnt = result.artifacts.resolutions.filter((r) => r.source === "BRANDMEISTER").length;
      const ovCnt = result.artifacts.resolutions.filter((r) => r.source === "OVERRIDE").length;
      const fbCnt = result.artifacts.resolutions.filter((r) => r.source === "FALLBACK").length;
      msg = `Resolved ${result.expandedRepeaterCount} DMR repeater(s) (${ovCnt} override, ${bmCnt} BrandMeister, ${fbCnt} fallback) -> ${renumbered.length} total channels, ${result.artifacts.contacts.length} unique TG contacts.`;
    }
    return {
      ...this.serializeActivePlan(msg),
      dmr_artifacts: result.artifacts,
    };
  }

  /**
   * Handles linked DMR CPS bundle export (Channels + Talkgroup Contacts + Zones + RX Group Lists).
   */
  private async handleCodeplugExportDmrBundle(body: Record<string, unknown>): Promise<RouterResponse> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug to export.");
    }
    const defaultFormat =
      (sess.radio_spec.programmerType || "").toUpperCase() === "RT_SYSTEMS" ? "RT_SYSTEMS" : "BTECH_CPS";
    const format = cleanSingleLine(body.format ?? defaultFormat, 32).toUpperCase() || defaultFormat;
    const baseFilename = cleanSingleLine(body.filename ?? sess.codeplug.name ?? "dmr_codeplug", 140) || "dmr_codeplug";
    const downloadZip = body.download_zip === true || body.downloadZip === true;
    const prefs = this.workspace.prefsMgr.preferences;

    const lineEndingOverride = cleanSingleLine(body.line_ending ?? body.lineEnding ?? "", 16).toUpperCase();
    const effectiveLineEnding =
      lineEndingOverride === "CRLF" || lineEndingOverride === "LF" || lineEndingOverride === "AUTO"
        ? lineEndingOverride
        : prefs.csvLineEnding || "AUTO";

    const bundle = exportDmrCpsBundle(sess.codeplug.channels, sess.radio_spec, {
      format,
      baseFilename,
      resolutions: sess.dmr_resolutions,
      primaryDmrId: prefs.primaryDmrId,
      radioIdName: prefs.callsign || "My Radio",
      radioIdComment: prefs.operatorName || "",
      lineEnding: effectiveLineEnding,
    });

    const rawLeafName = baseFilename.split(/[\\/]/).pop() || baseFilename;
    const cleanStem = sanitizeFilename(
      rawLeafName.replace(/(?:_(?:btech_cps|rt_systems|opengd77|cps))?\.(csv|zip)$/i, ""),
      "dmr_codeplug",
    );

    // Best-effort archive of individual CSVs into a per-export subfolder of the configured exports directory
    let savedDir = "";
    try {
      const configuredOut = (this.workspace.prefsMgr.preferences.defaultExportsDir || "").trim();
      const outDir = configuredOut ? path.resolve(configuredOut) : getExportsDir();
      const bundleDir = safeChildPath(outDir, cleanStem);
      fs.mkdirSync(bundleDir, { recursive: true });
      for (const file of bundle.files) {
        const dest = safeChildPath(bundleDir, file.filename);
        fs.writeFileSync(dest, file.csvContent, "utf-8");
      }
      fs.writeFileSync(safeChildPath(bundleDir, CPS_BUNDLE_README_FILENAME), buildDmrCpsReadmeText(bundle), "utf-8");
      savedDir = bundleDir;
    } catch {
      // Best-effort only
    }

    if (downloadZip) {
      const zipBuf = await createDmrCpsBundleZipBytes(bundle);
      const zipSuffix = bundle.format === "RT_SYSTEMS" ? "rt_systems" : bundle.format === "OPENGD77" ? "opengd77" : "cps";
      const zipName = sanitizeFilename(`${cleanStem}_${zipSuffix}.zip`, "dmr_bundle.zip");
      return {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${zipName}"`,
        },
        body: zipBuf,
      };
    }

    return jsonResponse({
      format: bundle.format,
      files: bundle.files,
      artifacts: bundle.artifacts,
      summary_table: bundle.summaryTableText,
      saved_dir: savedDir,
      message: `Exported ${bundle.files.length} linked ${bundle.format} DMR CPS CSV files (${bundle.artifacts.contacts.length} unique TG contacts, ${bundle.artifacts.zones.length} zone(s)).`,
    });
  }

  /**
   * Resolves Personal Hotspot (`My Hotspot`) channels for automatic inclusion in DMR plans.
   * Attempts live BrandMeister / TGIF sync when a hotspot ESSID is configured; gracefully falls back
   * to default talkgroups with a calm informational notice if offline, unconfigured, or unreachable.
   */
  private async resolveAutoHotspotChannels(
    radioSpec: TargetRadioSpec,
  ): Promise<{ channels: RadioChannel[]; notice: { level: string; message: string } | null }> {
    const prefs = this.workspace.prefsMgr.preferences;
    const tokens = this.workspace.prefsMgr.getEffectiveTokens();
    const network: "BRANDMEISTER" | "TGIF" = prefs.hotspotNetwork === "TGIF" ? "TGIF" : "BRANDMEISTER";
    const hotspotDmrId =
      network === "TGIF"
        ? String(prefs.tgifHotspotDmrId || prefs.hotspotDmrId || "").replace(/\D+/g, "")
        : String(prefs.bmHotspotDmrId || prefs.hotspotDmrId || "").replace(/\D+/g, "");
    const mode = prefs.hotspotMode === "duplex" ? "duplex" : "simplex";
    const power: "Low" | "Mid" | "High" =
      prefs.hotspotPower === "High" ? "High" : prefs.hotspotPower === "Mid" ? "Mid" : "Low";
    const rxFreqMhz = Number(prefs.hotspotRxFreqMhz ?? prefs.hotspotFreqMhz ?? 438.8) || 438.8;
    const txFreqMhz = mode === "simplex" ? rxFreqMhz : Number(prefs.hotspotTxFreqMhz ?? rxFreqMhz) || rxFreqMhz;
    const colorCode = Number.isFinite(Number(prefs.hotspotColorCode)) ? Number(prefs.hotspotColorCode) : 1;
    const hotspotZoneName = resolveHotspotZoneName(prefs.hotspotZoneName);
    const hotspotCallsign = cleanSingleLine(prefs.hotspotCallsign, 16).toUpperCase() || null;

    // Prefer the user's curated Hotspot Talkgroup Builder list when any entries are enabled
    const savedCustomTgs = sanitizeHotspotTalkgroups(prefs.hotspotTalkgroups).filter((t) => t.enabled !== false);
    if (savedCustomTgs.length > 0) {
      const customChannels = buildCustomHotspotChannels({
        talkgroups: savedCustomTgs,
        rxFreqMhz,
        txFreqMhz,
        mode,
        power,
        colorCode,
        primaryDmrId: prefs.primaryDmrId,
        bmHotspotDmrId: prefs.bmHotspotDmrId,
        tgifHotspotDmrId: prefs.tgifHotspotDmrId,
        hotspotDmrId: prefs.hotspotDmrId,
        radioSpec,
        networkPrefixes: prefs.hotspotNetworkPrefixes,
        zoneName: hotspotZoneName,
        callsign: hotspotCallsign,
      });
      if (customChannels.length > 0) {
        return { channels: customChannels, notice: null };
      }
    }

    const buildLocalFallback = (reason: string, level: "info" | "warning" = "info") => ({
      channels: buildFallbackHotspotChannels({
        network,
        hotspotDmrId,
        rxFreqMhz,
        txFreqMhz,
        mode,
        power,
        colorCode,
        primaryDmrId: prefs.primaryDmrId,
        radioSpec,
        networkPrefixes: prefs.hotspotNetworkPrefixes,
        defaultTalkgroupsSpec: prefs.defaultDmrTalkgroups,
        zoneName: hotspotZoneName,
        callsign: hotspotCallsign,
      }),
      notice: {
        level,
        message: `Personal Hotspot (${hotspotZoneName}) used your default talkgroups — ${reason}`,
      },
    });

    if (hotspotDmrId.length < 6) {
      return buildLocalFallback("no 9-digit hotspot DMR ID + ESSID is configured in Preferences → DMR yet.");
    }
    if (this.workspace.offlineOnly) {
      return buildLocalFallback("offline mode is active.");
    }
    if (network === "TGIF" && !normalizeBearerToken(tokens.tgifApiKey)) {
      return buildLocalFallback("no TGIF Static Talkgroups API key is configured in Preferences → DMR.", "warning");
    }

    try {
      const syncRes = await syncHotspotChannels({
        network,
        hotspotDmrId,
        rxFreqMhz,
        txFreqMhz,
        mode,
        power,
        colorCode,
        primaryDmrId: prefs.primaryDmrId,
        bmClient: this.workspace.bmClient,
        tgifClient: this.workspace.tgifClient,
        bmApiKey: tokens.brandMeisterApiKey,
        tgifApiKey: tokens.tgifApiKey,
        radioSpec,
        networkPrefixes: prefs.hotspotNetworkPrefixes,
        useFallbackIfEmpty: true,
        defaultTalkgroupsSpec: prefs.defaultDmrTalkgroups,
        zoneName: hotspotZoneName,
        callsign: hotspotCallsign,
      });
      if (syncRes.usedFallback) {
        return {
          channels: syncRes.channels,
          notice: {
            level: "info",
            message: `Personal Hotspot (${hotspotZoneName}) used your default talkgroups — ${network === "TGIF" ? "TGIF" : "BrandMeister"} hotspot ${hotspotDmrId} is reachable with 0 static talkgroups configured.`,
          },
        };
      }
      return { channels: syncRes.channels, notice: null };
    } catch (err) {
      const serviceId = network === "TGIF" ? "tgif" : "brandmeister";
      const netLabel = network === "TGIF" ? "TGIF" : "BrandMeister";
      const bmLast = network === "BRANDMEISTER" ? this.workspace.bmClient.lastFetchError : null;
      const httpStatus =
        bmLast?.httpStatus ??
        (err instanceof ApiError && err.status >= 400 ? err.status : undefined);
      const rawErr = bmLast?.error ?? err;
      const errStr = String(
        (rawErr as { cause?: { code?: unknown }; code?: unknown; message?: unknown })?.cause?.code ||
          (rawErr as { code?: unknown; message?: unknown })?.code ||
          (rawErr as { message?: unknown })?.message ||
          "",
      );

      if (httpStatus === 401 || httpStatus === 403) {
        return buildLocalFallback(
          `${netLabel} rejected your API key (HTTP ${httpStatus}). Check your ${netLabel} token in Preferences → DMR.`,
          "warning",
        );
      }
      if (httpStatus === 404) {
        return buildLocalFallback(
          `hotspot DMR ID ${hotspotDmrId} was not found on ${netLabel} (HTTP 404). Verify your 9-digit DMR ID + ESSID in Preferences → DMR.`,
          "warning",
        );
      }
      if (/ENOTFOUND|EAI_AGAIN/i.test(errStr)) {
        return buildLocalFallback(
          `DNS lookup failed for ${netLabel} (${errStr.match(/ENOTFOUND|EAI_AGAIN/i)?.[0] || "DNS error"}). Your router/ISP DNS couldn't resolve the host — this is usually a local DNS glitch, not an invalid API key or ${netLabel} outage.`,
        );
      }
      const diag = await diagnoseServiceFailure({
        serviceId,
        httpStatus,
        error: rawErr,
        url: bmLast?.url,
      });
      if (diag.category === "transient_offline") {
        return buildLocalFallback("no internet connection detected (not an API key issue).");
      }
      if (diag.category === "transient_target_outage") {
        return buildLocalFallback(
          `${netLabel} API appears temporarily down or rate-limiting right now${httpStatus ? ` (HTTP ${httpStatus})` : ""} — not an API key issue.`,
        );
      }
      return buildLocalFallback(diag.diagnosisSummary || `${netLabel} lookup failed (${errStr || "network error"}).`);
    }
  }

  /**
   * Saves the user's curated Hotspot Talkgroup Builder list to preferences.yaml.
   */
  private handleSaveHotspotTalkgroups(body: Record<string, unknown>): Record<string, unknown> {
    const rawList = body.talkgroups ?? body.hotspotTalkgroups ?? body.hotspot_talkgroups;
    let parsed: HotspotTalkgroupEntry[];
    if (typeof body.bulk_text === "string" && body.bulk_text.trim()) {
      const existing = sanitizeHotspotTalkgroups(this.workspace.prefsMgr.preferences.hotspotTalkgroups);
      const fromBulk = parseBulkHotspotTalkgroupsText(
        body.bulk_text,
        cleanSingleLine(body.default_network ?? "BrandMeister", 32) || "BrandMeister",
      );
      parsed = sanitizeHotspotTalkgroups([...existing, ...fromBulk]);
    } else {
      parsed = sanitizeHotspotTalkgroups(rawList);
    }
    const curPrefs = this.workspace.prefsMgr.preferences;
    const nextPrefs = { ...curPrefs, hotspotTalkgroups: parsed };
    const hsZoneIn = body.hotspotZoneName ?? body.hotspot_zone_name;
    if (hsZoneIn !== undefined && hsZoneIn !== null) {
      nextPrefs.hotspotZoneName = resolveHotspotZoneName(String(hsZoneIn));
    }
    const hsCallIn = body.hotspotCallsign ?? body.hotspot_callsign;
    if (hsCallIn !== undefined && hsCallIn !== null) {
      nextPrefs.hotspotCallsign = cleanSingleLine(hsCallIn, 16).toUpperCase();
    }
    this.workspace.prefsMgr.savePreferences(nextPrefs);
    return {
      saved: true,
      count: parsed.length,
      enabled_count: parsed.filter((t) => t.enabled !== false).length,
      hotspotTalkgroups: parsed,
      preferences: this.serializePreferences(),
      message: `Saved ${parsed.length} hotspot talkgroup${parsed.length === 1 ? "" : "s"}.`,
    };
  }

  /**
   * Pulls live static talkgroups from BrandMeister (API v2) or TGIF (API v1) and merges them
   * into the user's persistent Hotspot Talkgroup Builder list without removing custom dynamic TGs.
   */
  private async handleImportHotspotTalkgroups(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const prefs = this.workspace.prefsMgr.preferences;
    const tokens = this.workspace.prefsMgr.getEffectiveTokens();
    const rawNet = String(body.network ?? prefs.hotspotNetwork ?? "BRANDMEISTER").trim().toUpperCase();
    const network: "BRANDMEISTER" | "TGIF" = rawNet === "TGIF" ? "TGIF" : "BRANDMEISTER";
    const netLabel = network === "TGIF" ? "TGIF" : "BrandMeister";
    const defaultNetDmrId =
      network === "TGIF"
        ? prefs.tgifHotspotDmrId || prefs.hotspotDmrId || ""
        : prefs.bmHotspotDmrId || prefs.hotspotDmrId || "";
    const hotspotDmrId = cleanSingleLine(body.hotspot_dmr_id ?? body.hotspotDmrId ?? defaultNetDmrId, 16).replace(/\D+/g, "");

    if (hotspotDmrId.length < 6) {
      throw new ApiError(
        400,
        `Configure your ${netLabel} 9-digit Hotspot DMR ID + ESSID in Preferences → DMR before importing static talkgroups.`,
      );
    }
    if (network === "TGIF" && !normalizeBearerToken(tokens.tgifApiKey)) {
      throw new ApiError(400, "Configure your TGIF Static Talkgroups API key in Preferences → DMR first.");
    }

    const syncRes = await syncHotspotChannels({
      network,
      hotspotDmrId,
      rxFreqMhz: Number(prefs.hotspotRxFreqMhz ?? prefs.hotspotFreqMhz ?? 438.8) || 438.8,
      txFreqMhz: Number(prefs.hotspotTxFreqMhz ?? prefs.hotspotRxFreqMhz ?? 438.8) || 438.8,
      mode: prefs.hotspotMode === "duplex" ? "duplex" : "simplex",
      power: prefs.hotspotPower === "High" ? "High" : prefs.hotspotPower === "Mid" ? "Mid" : "Low",
      colorCode: Number.isFinite(Number(prefs.hotspotColorCode)) ? Number(prefs.hotspotColorCode) : 1,
      primaryDmrId: prefs.primaryDmrId,
      bmClient: this.workspace.bmClient,
      tgifClient: this.workspace.tgifClient,
      bmApiKey: tokens.brandMeisterApiKey,
      tgifApiKey: tokens.tgifApiKey,
      radioSpec: null,
      networkPrefixes: {}, // Keep unprefixed base TG IDs in the editable builder; prefixes apply at build time
      useFallbackIfEmpty: false,
    });

    const existing = sanitizeHotspotTalkgroups(
      Array.isArray(body.current_talkgroups) ? body.current_talkgroups : prefs.hotspotTalkgroups,
    );
    const importedEntries: HotspotTalkgroupEntry[] = [];
    for (const ch of syncRes.channels) {
      const tgNum = Number(String(ch.dmrId || "").replace(/\D+/g, ""));
      if (!Number.isFinite(tgNum) || tgNum < 1) continue;
      importedEntries.push({
        tg: Math.round(tgNum),
        name: cleanSingleLine(ch.contact || ch.name || `TG ${tgNum}`, 48) || `TG ${tgNum}`,
        network: netLabel,
        ts: (ch.timeSlot === 1 ? 1 : 2) as 1 | 2,
        call_type: (ch.dmrCallType === "Private" ? "Private" : "Group") as "Group" | "Private",
        enabled: true,
      });
    }

    const merged = sanitizeHotspotTalkgroups([...existing, ...importedEntries]);
    const addedCount = Math.max(0, merged.length - existing.length);
    const nextPrefs = { ...prefs, hotspotTalkgroups: merged };
    this.workspace.prefsMgr.savePreferences(nextPrefs);

    return {
      imported: true,
      network: netLabel,
      hotspot_dmr_id: hotspotDmrId,
      imported_count: importedEntries.length,
      added_count: addedCount,
      total_count: merged.length,
      hotspotTalkgroups: merged,
      preferences: this.serializePreferences(),
      message:
        importedEntries.length === 0
          ? `${netLabel} hotspot ${hotspotDmrId} has 0 static talkgroups configured.`
          : `Pulled ${importedEntries.length} static TG${importedEntries.length === 1 ? "" : "s"} from ${netLabel} (${addedCount} new added, ${merged.length} total).`,
    };
  }

  /**
   * Builds all enabled talkgroups from the user's Hotspot Talkgroup Builder into the `My Hotspot` zone
   * (either updating/appending to the active plan or generating a dedicated standalone hotspot plan).
   */
  private handleBuildHotspotTalkgroups(body: Record<string, unknown>): Record<string, unknown> {
    let prefs = this.workspace.prefsMgr.preferences;
    const rawList = body.talkgroups ?? body.hotspotTalkgroups ?? body.hotspot_talkgroups;
    const sanitizedList =
      rawList !== undefined ? sanitizeHotspotTalkgroups(rawList) : sanitizeHotspotTalkgroups(prefs.hotspotTalkgroups);

    const hsZoneIn = body.hotspotZoneName ?? body.hotspot_zone_name;
    const hsCallIn = body.hotspotCallsign ?? body.hotspot_callsign;
    const hotspotZoneName =
      hsZoneIn !== undefined && hsZoneIn !== null
        ? resolveHotspotZoneName(String(hsZoneIn))
        : resolveHotspotZoneName(prefs.hotspotZoneName);
    const hotspotCallsign =
      hsCallIn !== undefined && hsCallIn !== null
        ? cleanSingleLine(hsCallIn, 16).toUpperCase()
        : cleanSingleLine(prefs.hotspotCallsign, 16).toUpperCase();

    if (rawList !== undefined || hsZoneIn !== undefined || hsCallIn !== undefined) {
      prefs = {
        ...prefs,
        hotspotTalkgroups: sanitizedList,
        hotspotZoneName,
        hotspotCallsign,
      };
      this.workspace.prefsMgr.savePreferences(prefs);
    }

    const enabledTgs = sanitizedList.filter((t) => t.enabled !== false);
    if (enabledTgs.length === 0) {
      throw new ApiError(400, "Add and enable at least one talkgroup in the Hotspot Talkgroup Builder first.");
    }

    const mode: "simplex" | "duplex" = prefs.hotspotMode === "duplex" ? "duplex" : "simplex";
    const power: "Low" | "Mid" | "High" =
      prefs.hotspotPower === "High" ? "High" : prefs.hotspotPower === "Mid" ? "Mid" : "Low";
    const rxFreqMhz = Number(prefs.hotspotRxFreqMhz ?? prefs.hotspotFreqMhz ?? 438.8) || 438.8;
    const txFreqMhz = mode === "simplex" ? rxFreqMhz : Number(prefs.hotspotTxFreqMhz ?? rxFreqMhz) || rxFreqMhz;
    const colorCode = Number.isFinite(Number(prefs.hotspotColorCode)) ? Number(prefs.hotspotColorCode) : 1;
    const standaloneRequested = body.standalone === true || String(body.mode || "").toLowerCase() === "standalone";

    const sess = this.workspace.session;
    const radioSpec =
      (!standaloneRequested && sess.radio_spec) ||
      this.workspace.radioMgr.listRadios().find((r) => r.id === (body.radio_id || prefs.defaultRadioId)) ||
      this.workspace.radioMgr.listRadios().find((r) => r.supportedModes.some((m) => m.toUpperCase() === "DMR")) ||
      this.workspace.radioMgr.listRadios()[0];

    if (!radioSpec) {
      throw new ApiError(400, "No radio hardware specification is available.");
    }

    const builtChannels = buildCustomHotspotChannels({
      talkgroups: enabledTgs,
      rxFreqMhz,
      txFreqMhz,
      mode,
      power,
      colorCode,
      primaryDmrId: prefs.primaryDmrId,
      bmHotspotDmrId: prefs.bmHotspotDmrId,
      tgifHotspotDmrId: prefs.tgifHotspotDmrId,
      hotspotDmrId: prefs.hotspotDmrId,
      radioSpec,
      networkPrefixes: prefs.hotspotNetworkPrefixes,
      zoneName: hotspotZoneName,
      callsign: hotspotCallsign || null,
    });

    const uniqueNetworks = Array.from(new Set(enabledTgs.map((t) => t.network || "BrandMeister")));
    const zoneSlug = hotspotZoneName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "my_hotspot";

    if (!standaloneRequested && sess.codeplug && sess.recipe && sess.radio_spec) {
      sess.pushUndo(`Build ${hotspotZoneName} (${builtChannels.length} TGs)`);
      const kept = sess.codeplug.channels.filter((c) => !isHotspotChannel(c, hotspotZoneName));
      const combined = renumberChannels([...kept, ...builtChannels], sess.radio_spec.startChannel);
      sess.codeplug = { name: sess.codeplug.name, channels: combined };
      sess.hotspot_channels = builtChannels;
      if (!sess.recipe.sequence_order.includes("MY_HOTSPOT")) {
        sess.recipe = { ...sess.recipe, sequence_order: [...sess.recipe.sequence_order, "MY_HOTSPOT"] };
      }
      if (!sess.recipe.radio_target.modes.includes("DMR")) {
        sess.recipe = {
          ...sess.recipe,
          radio_target: { ...sess.recipe.radio_target, modes: [...sess.recipe.radio_target.modes, "DMR"] },
        };
      }
      const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(combined, sess.recipe.radio_target.bands);
      sess.summary_data.band_counts = bandCounts;
      sess.map_data.channels = mapChannels;
      this.workspace.saveSession();
    } else {
      const renumbered = renumberChannels(builtChannels, radioSpec.startChannel);
      const bands = Array.from(new Set(renumbered.map((c) => channelBand(c.rxFreq))));
      const hsRecipe: RadioPlannerRecipe = {
        version: "1.0",
        name: hotspotZoneName,
        mode: "PROXIMITY_SEARCH",
        description: `Custom ${mode === "duplex" ? "Duplex" : "Simplex"} Hotspot (${uniqueNetworks.join(", ")}) — ${renumbered.length} talkgroups`,
        corridor: null,
        proximity: { center_location: hotspotZoneName, radius_miles: 5 },
        aviation: null,
        radio_target: {
          radio_id: radioSpec.id,
          bands: bands.length ? bands : ["70cm"],
          modes: ["DMR"],
          include_simplex: true,
          repeater_access: ["OPEN"],
          naming_format: "STANDARD",
          programmer_format: radioSpec.programmerType,
        },
        sequence_order: ["MY_HOTSPOT"],
        export: { output_dir: "exports", filename_pattern: `${zoneSlug}.csv` },
      };
      sess.recipe = hsRecipe;
      sess.radio_spec = radioSpec;
      sess.codeplug = { name: hotspotZoneName, channels: renumbered };
      sess.primary_channels = renumbered;
      sess.raw_channels = renumbered;
      sess.hotspot_channels = renumbered;
      const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(renumbered, hsRecipe.radio_target.bands);
      sess.summary_data = {
        title: `${hotspotZoneName} (DMR ${mode === "duplex" ? "Duplex" : "Simplex TS2"})`,
        subtitle: `${uniqueNetworks.join(" / ")} @ ${rxFreqMhz.toFixed(4)} MHz CC ${colorCode} (${power}) • ${renumbered.length} TGs`,
        band_counts: bandCounts,
        states: [],
        rows: [],
      };
      sess.map_data = { mode: "PROXIMITY_SEARCH", channels: mapChannels };
      sess.notices = [];
      this.workspace.saveSession();
    }

    const artifacts = buildDmrArtifactsFromChannels(
      sess.codeplug.channels,
      sess.dmr_resolutions,
      sess.radio_spec || radioSpec,
    );
    const activePlan = this.serializeActivePlan(
      `Built ${builtChannels.length} hotspot talkgroup${builtChannels.length === 1 ? "" : "s"} into "${hotspotZoneName}" (${uniqueNetworks.join(", ")}).`,
    );
    return {
      ...activePlan,
      hotspotTalkgroups: sanitizedList,
      preferences: this.serializePreferences(),
      hotspot_build: {
        zone_name: hotspotZoneName,
        callsign: resolveHotspotCallsign(hotspotCallsign, prefs.bmHotspotDmrId || prefs.tgifHotspotDmrId || prefs.hotspotDmrId),
        channel_count: builtChannels.length,
        networks: uniqueNetworks,
        mode,
        power,
        rx_freq_mhz: rxFreqMhz,
        tx_freq_mhz: txFreqMhz,
        color_code: colorCode,
        standalone: standaloneRequested,
      },
      dmr_artifacts: artifacts,
    };
  }

  /**
   * Handles opt-in Hotspot Zone Sync (BrandMeister API v2 or TGIF API v1) into the dedicated `My Hotspot` zone.
   */
  private async handleSyncHotspot(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const prefs = this.workspace.prefsMgr.preferences;
    const tokens = this.workspace.prefsMgr.getEffectiveTokens();
    const rawNet = String(body.network ?? prefs.hotspotNetwork ?? "BRANDMEISTER").trim().toUpperCase();
    const network = rawNet === "TGIF" ? "TGIF" : "BRANDMEISTER";
    const defaultNetDmrId =
      network === "TGIF"
        ? prefs.tgifHotspotDmrId || prefs.hotspotDmrId || ""
        : prefs.bmHotspotDmrId || prefs.hotspotDmrId || "";
    const hotspotDmrId = cleanSingleLine(body.hotspot_dmr_id ?? body.hotspotDmrId ?? defaultNetDmrId, 16);
    const useFallbackIfEmpty = body.use_fallback_if_empty === true || body.useFallbackIfEmpty === true;
    const rawMode = String(body.mode ?? body.hotspotMode ?? prefs.hotspotMode ?? "simplex").trim().toLowerCase();
    const mode = rawMode === "duplex" ? "duplex" : "simplex";
    const rawPower = String(body.power ?? body.hotspotPower ?? prefs.hotspotPower ?? "Low").trim().toLowerCase();
    const power: "Low" | "Mid" | "High" = rawPower === "high" ? "High" : rawPower === "mid" || rawPower === "medium" ? "Mid" : "Low";
    const rxFreqMhz = Number(body.rx_freq ?? body.rxFreqMhz ?? body.freq_mhz ?? body.hotspotRxFreqMhz ?? prefs.hotspotRxFreqMhz ?? prefs.hotspotFreqMhz ?? 438.8);
    const txFreqMhz = mode === "simplex"
      ? rxFreqMhz
      : Number(body.tx_freq ?? body.txFreqMhz ?? body.hotspotTxFreqMhz ?? prefs.hotspotTxFreqMhz ?? rxFreqMhz);
    const colorCode = Number(body.color_code ?? body.hotspotColorCode ?? prefs.hotspotColorCode ?? 1);
    const tgPrefix = cleanSingleLine(body.tg_prefix ?? body.tgPrefix ?? "", 8) || null;
    const appendNetwork = body.append === true || body.merge_networks === true;
    const hsZoneIn = body.hotspotZoneName ?? body.hotspot_zone_name;
    const hsCallIn = body.hotspotCallsign ?? body.hotspot_callsign;
    const hotspotZoneName =
      hsZoneIn !== undefined && hsZoneIn !== null
        ? resolveHotspotZoneName(String(hsZoneIn))
        : resolveHotspotZoneName(prefs.hotspotZoneName);
    const hotspotCallsign =
      hsCallIn !== undefined && hsCallIn !== null
        ? cleanSingleLine(hsCallIn, 16).toUpperCase()
        : cleanSingleLine(prefs.hotspotCallsign, 16).toUpperCase();
    if (hsZoneIn !== undefined || hsCallIn !== undefined) {
      this.workspace.prefsMgr.savePreferences({ ...prefs, hotspotZoneName, hotspotCallsign });
    }

    const sess = this.workspace.session;
    const fallbackSpec =
      sess.radio_spec ||
      this.workspace.radioMgr.listRadios().find((r) => r.id === prefs.defaultRadioId) ||
      this.workspace.radioMgr.listRadios().find((r) => r.supportedModes.some((m) => m.toUpperCase() === "DMR")) ||
      this.workspace.radioMgr.listRadios()[0];

    const syncRes = await syncHotspotChannels({
      network,
      hotspotDmrId,
      rxFreqMhz,
      txFreqMhz,
      mode,
      power,
      colorCode,
      primaryDmrId: prefs.primaryDmrId,
      bmClient: this.workspace.bmClient,
      tgifClient: this.workspace.tgifClient,
      bmApiKey: tokens.brandMeisterApiKey,
      tgifApiKey: tokens.tgifApiKey,
      radioSpec: fallbackSpec,
      tgPrefix,
      networkPrefixes: prefs.hotspotNetworkPrefixes,
      useFallbackIfEmpty,
      defaultTalkgroupsSpec: prefs.defaultDmrTalkgroups,
      zoneName: hotspotZoneName,
      callsign: hotspotCallsign || null,
    });

    if (sess.codeplug && sess.recipe && sess.radio_spec) {
      sess.pushUndo(`Sync ${network} Hotspot (${syncRes.channels.length} ch)`);
      const netLabel = network === "TGIF" ? "TGIF" : "BrandMeister";
      const kept = appendNetwork
        ? sess.codeplug.channels.filter(
            (c) => !(isHotspotChannel(c, hotspotZoneName) && (c.dmrNetwork || "").toLowerCase() === netLabel.toLowerCase()),
          )
        : sess.codeplug.channels.filter((c) => !isHotspotChannel(c, hotspotZoneName));
      const combined = renumberChannels([...kept, ...syncRes.channels], sess.radio_spec.startChannel);
      sess.codeplug = { name: sess.codeplug.name, channels: combined };
      const keptHs = appendNetwork
        ? sess.hotspot_channels.filter((c) => (c.dmrNetwork || "").toLowerCase() !== netLabel.toLowerCase())
        : [];
      sess.hotspot_channels = [...keptHs, ...syncRes.channels];
      if (!sess.recipe.sequence_order.includes("MY_HOTSPOT")) {
        sess.recipe = { ...sess.recipe, sequence_order: [...sess.recipe.sequence_order, "MY_HOTSPOT"] };
      }
      const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(combined, sess.recipe.radio_target.bands);
      sess.summary_data.band_counts = bandCounts;
      sess.map_data.channels = mapChannels;
      this.workspace.saveSession();
    } else if (fallbackSpec) {
      // Create a clean standalone hotspot plan if no active plan exists yet
      const renumbered = renumberChannels(syncRes.channels, fallbackSpec.startChannel);
      const bands = Array.from(new Set(renumbered.map((c) => channelBand(c.rxFreq))));
      const zoneSlug = syncRes.zoneName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "my_hotspot";
      const hsRecipe: RadioPlannerRecipe = {
        version: "1.0",
        name: syncRes.zoneName,
        mode: "PROXIMITY_SEARCH",
        description: `${network} ${mode === "duplex" ? "Duplex" : "Simplex"} Hotspot (${syncRes.hotspotDmrId}) — ${power} Power`,
        corridor: null,
        proximity: { center_location: syncRes.zoneName, radius_miles: 5 },
        aviation: null,
        radio_target: {
          radio_id: fallbackSpec.id,
          bands: bands.length ? bands : ["70cm"],
          modes: ["DMR"],
          include_simplex: true,
          repeater_access: ["OPEN"],
          naming_format: "STANDARD",
          programmer_format: fallbackSpec.programmerType,
        },
        sequence_order: ["ROUTE_PLAN"],
        export: { output_dir: "exports", filename_pattern: `${zoneSlug}.csv` },
      };
      sess.recipe = hsRecipe;
      sess.radio_spec = fallbackSpec;
      sess.codeplug = { name: syncRes.zoneName, channels: renumbered };
      sess.primary_channels = renumbered;
      sess.raw_channels = renumbered;
      const { bandCounts, mapChannels } = computeBandCountsAndMapChannels(renumbered, hsRecipe.radio_target.bands);
      sess.summary_data = {
        title: `${syncRes.zoneName} (DMR ${mode === "duplex" ? "Duplex" : "Simplex TS2"})`,
        subtitle: `${network} Hotspot ${syncRes.hotspotDmrId} @ ${rxFreqMhz.toFixed(4)} MHz CC ${colorCode} (${power})`,
        band_counts: bandCounts,
        states: [],
        rows: [],
      };
      sess.map_data = { mode: "PROXIMITY_SEARCH", channels: mapChannels };
      sess.notices = [];
      this.workspace.saveSession();
    }

    const msg = `Synced ${syncRes.channels.length} ${network} hotspot talkgroup(s) into zone '${syncRes.zoneName}' (${syncRes.mode}, ${syncRes.power} power${syncRes.mode === "simplex" ? ", TS2" : ""}).`;
    return {
      ...this.serializeActivePlan(msg),
      preferences: this.serializePreferences(),
      hotspot_sync: {
        network: syncRes.network,
        hotspot_dmr_id: syncRes.hotspotDmrId,
        mode: syncRes.mode,
        power: syncRes.power,
        zone_name: syncRes.zoneName,
        callsign: resolveHotspotCallsign(hotspotCallsign, syncRes.hotspotDmrId),
        channel_count: syncRes.channels.length,
        contacts: syncRes.contacts,
        zone: syncRes.zone,
        rx_group_list: syncRes.rxGroupList,
      },
    };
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
   * Handles codeplug report (optionally scoped to specific checked/filtered channel slots).
   */
  private handleCodeplugReport(selectedSlots?: number[], requestedScope?: string): Record<string, unknown> {
    const sess = this.workspace.session;
    if (!sess.codeplug || !sess.recipe || !sess.radio_spec) {
      throw new ApiError(400, "No active codeplug session.");
    }
    const summary = sess.summary_data || {};
    const allChannels = sess.codeplug.channels;
    const slotFilterSet =
      Array.isArray(selectedSlots) && selectedSlots.length > 0 ? new Set(selectedSlots) : null;
    const channels = slotFilterSet
      ? allChannels.filter((ch) => slotFilterSet.has(ch.number))
      : allChannels;
    const scopedCodeplug: CodeplugState = { name: sess.codeplug.name, channels };
    const scopeKind =
      slotFilterSet && channels.length < allChannels.length
        ? requestedScope === "filtered"
          ? "filtered"
          : "selected"
        : "all";
    const scopeLabel =
      scopeKind === "selected"
        ? `Selected Channels (${channels.length} of ${allChannels.length})`
        : scopeKind === "filtered"
          ? `Filtered View (${channels.length} of ${allChannels.length})`
          : `All Channels (${channels.length})`;

    const activeBandSet = new Set(channels.map((c) => channelBand(c.rxFreq)));
    const repeaterCnt = channels.filter((c) => c.specialType === "REPEATERS").length;
    const simplexCnt = channels.filter((c) => channelIsSimplex(c)).length;
    const dmrCnt = channels.filter((c) => c.mode.toUpperCase() === "DMR").length;
    const opCall = this.workspace.prefsMgr.preferences.callsign;
    const generatedAt = utcNowIso();
    let channelListingText = buildChannelListingText(
      sess.recipe,
      scopedCodeplug,
      sess.radio_spec,
      summary,
      opCall,
      generatedAt,
      scopeLabel,
    );
    const dmrArtifacts =
      dmrCnt > 0 || sess.dmr_resolutions.length > 0
        ? buildDmrArtifactsFromChannels(channels, sess.dmr_resolutions, sess.radio_spec)
        : null;
    if (dmrArtifacts && sess.dmr_resolutions.length > 0) {
      channelListingText = `${channelListingText}\n${dmrArtifacts.summaryTableText}\n`;
    }
    const pocketCardText = buildPocketCardText(scopedCodeplug, sess.radio_spec, opCall, generatedAt);
    const baseName = sanitizeFilename(sess.codeplug.name, "codeplug");

    return {
      name: sess.codeplug.name,
      mode: sess.recipe.mode,
      scope: scopeKind,
      scope_label: scopeLabel,
      total_codeplug_channels: allChannels.length,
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
        bands_active: activeBandSet.size,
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
    const prefs = this.workspace.prefsMgr.preferences;
    const lineEndingOverride = cleanSingleLine(body.line_ending ?? body.lineEnding ?? "", 16).toUpperCase();
    const effectiveLineEnding =
      lineEndingOverride === "CRLF" || lineEndingOverride === "LF" || lineEndingOverride === "AUTO"
        ? lineEndingOverride
        : prefs.csvLineEnding || "AUTO";
    const chirpModeOverride = cleanSingleLine(body.chirp_mode ?? body.chirpMode ?? "", 24).toUpperCase();
    const effectiveChirpMode =
      chirpModeOverride === "GENERIC" || chirpModeOverride === "DEVICE_SPECIFIC"
        ? chirpModeOverride
        : prefs.chirpExportMode || "DEVICE_SPECIFIC";
    const csvContent = exportCodeplugCsv(sess.codeplug.channels, sess.radio_spec, programmer, {
      radioIdName: prefs.callsign || "My Radio",
      lineEnding: effectiveLineEnding,
      chirpMode: effectiveChirpMode,
    });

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
    const prefs = this.workspace.prefsMgr.preferences;
    const lineEndingOverride = cleanSingleLine(body.line_ending ?? body.lineEnding ?? "", 16).toUpperCase();
    const effectiveLineEnding =
      lineEndingOverride === "CRLF" || lineEndingOverride === "LF" || lineEndingOverride === "AUTO"
        ? lineEndingOverride
        : prefs.csvLineEnding || "AUTO";
    const chirpModeOverride = cleanSingleLine(body.chirp_mode ?? body.chirpMode ?? "", 24).toUpperCase();
    const effectiveChirpMode =
      chirpModeOverride === "GENERIC" || chirpModeOverride === "DEVICE_SPECIFIC"
        ? chirpModeOverride
        : prefs.chirpExportMode || "DEVICE_SPECIFIC";
    const files = exportCodeplugCsvByBand(sess.codeplug.channels, sess.radio_spec, programmer, safeName, {
      radioIdName: prefs.callsign || "My Radio",
      lineEnding: effectiveLineEnding,
      chirpMode: effectiveChirpMode,
    });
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
      const isDmr = modeVal === "DMR";
      const isDv = modeVal === "DV";
      const pRaw = cleanSingleLine(item.power ?? "High", 16);
      const pCap = pRaw ? pRaw[0].toUpperCase() + pRaw.slice(1).toLowerCase() : "High";
      const powerVal = pCap === "High" || pCap === "Mid" || pCap === "Low" ? pCap : "High";

      const rawBw = cleanSingleLine(item.bandwidth ?? "", 16);
      const defaultBw = isDmr || modeVal === "NFM" ? "12.5KHz" : "25KHz";
      const bandwidthVal = rawBw
        ? /^12\.?5/i.test(rawBw)
          ? "12.5KHz"
          : /^25/i.test(rawBw)
            ? "25KHz"
            : rawBw
        : defaultBw;

      const tModeRaw = String(item.toneMode ?? "None").trim();
      const tMode = isDmr || isDv ? "None" : ["None", "Tone", "TSQL", "DCS"].includes(tModeRaw) ? tModeRaw : "None";
      const tVal = isDmr || isDv ? "None" : cleanSingleLine(item.toneVal ?? "None", 16) || "None";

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
        bandwidth: bandwidthVal,
        specialType: null,
        comment: cleanSingleLine(item.comment ?? "", 240),
      };
      if (typeof item.callsign === "string" && item.callsign.trim()) {
        tplCh.callsign = cleanSingleLine(item.callsign, 16).toUpperCase();
      }
      if (typeof item.zoneName === "string" && item.zoneName.trim()) {
        tplCh.zoneName = cleanSingleLine(item.zoneName, 120);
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
      if (isDmr) {
        const hasCc = item.colorCode !== undefined && item.colorCode !== null && String(item.colorCode).trim() !== "";
        const ccNum = hasCc ? Number(item.colorCode) : 1;
        if (!Number.isFinite(ccNum) || ccNum < 0 || ccNum > 15) {
          throw new ApiError(400, `Channel #${idx + 1} has an invalid DMR Color Code (must be 0-15).`);
        }
        tplCh.colorCode = Math.round(ccNum);

        const hasTs = item.timeSlot !== undefined && item.timeSlot !== null && String(item.timeSlot).trim() !== "";
        const tsNum = hasTs ? Number(item.timeSlot) : 1;
        if (!Number.isFinite(tsNum) || (Math.round(tsNum) !== 1 && Math.round(tsNum) !== 2)) {
          throw new ApiError(400, `Channel #${idx + 1} has an invalid DMR Time Slot (must be 1 or 2).`);
        }
        tplCh.timeSlot = Math.round(tsNum);

        const cleanDmrId =
          item.dmrId !== undefined && item.dmrId !== null ? cleanSingleLine(String(item.dmrId), 32) : "";
        if (cleanDmrId) tplCh.dmrId = cleanDmrId;

        if (typeof item.contact === "string" && item.contact.trim()) {
          tplCh.contact = cleanSingleLine(item.contact, 64);
        }
        const rawCallType = typeof item.dmrCallType === "string" ? item.dmrCallType.trim() : "";
        const explicitCallType = rawCallType.toLowerCase().startsWith("priv")
          ? "Private"
          : rawCallType.toLowerCase().startsWith("group") || rawCallType.toLowerCase().startsWith("grp")
            ? "Group"
            : null;
        const parsedTg = cleanDmrId ? Number(cleanDmrId) : NaN;
        tplCh.dmrCallType = Number.isFinite(parsedTg)
          ? resolveTalkgroupCallType(parsedTg, explicitCallType)
          : explicitCallType ?? "Group";

        if (typeof item.dmrRepeaterId === "string" && item.dmrRepeaterId.trim()) {
          tplCh.dmrRepeaterId = cleanSingleLine(item.dmrRepeaterId, 16);
        }
        if (typeof item.dmrNetwork === "string" && item.dmrNetwork.trim()) {
          tplCh.dmrNetwork = cleanSingleLine(item.dmrNetwork, 48);
        }
        if (typeof item.rxGroupList === "string" && item.rxGroupList.trim()) {
          tplCh.rxGroupList = cleanSingleLine(item.rxGroupList, 32);
        }
      }
      if (isDv) {
        if (typeof item.urcall === "string" && item.urcall.trim()) tplCh.urcall = formatDstarUrcall(item.urcall);
        if (typeof item.rpt1Call === "string" && item.rpt1Call.trim()) tplCh.rpt1Call = formatDstarCall8(item.rpt1Call);
        if (typeof item.rpt2Call === "string" && item.rpt2Call.trim()) tplCh.rpt2Call = formatDstarCall8(item.rpt2Call);
        if (typeof item.dvSquelch === "string" && item.dvSquelch.trim()) tplCh.dvSquelch = cleanSingleLine(item.dvSquelch, 16);
        const dvCodeNum = item.dvCode !== undefined && item.dvCode !== null && item.dvCode !== "" ? Number(item.dvCode) : NaN;
        if (Number.isFinite(dvCodeNum)) tplCh.dvCode = Math.max(0, Math.min(99, Math.round(dvCodeNum)));
      }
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

    let dmrConfig: TargetRadioSpec["dmr"] = existingRadio?.dmr ? { ...existingRadio.dmr } : undefined;
    if (body.dmr && typeof body.dmr === "object" && !Array.isArray(body.dmr)) {
      const rawDmr = body.dmr as Record<string, unknown>;
      const nextDmr: NonNullable<TargetRadioSpec["dmr"]> = {};
      if (rawDmr.limits && typeof rawDmr.limits === "object" && !Array.isArray(rawDmr.limits)) {
        const lim = rawDmr.limits as Record<string, unknown>;
        const maxZoneNameLen = Number(lim.max_zone_name_len ?? lim.maxZoneNameLen);
        const maxChPerZone = Number(lim.max_channels_per_zone ?? lim.maxChannelsPerZone);
        const parsedLimits: { max_zone_name_len?: number; max_channels_per_zone?: number } = {};
        if (Number.isFinite(maxZoneNameLen) && maxZoneNameLen >= 4 && maxZoneNameLen <= 64) {
          parsedLimits.max_zone_name_len = Math.round(maxZoneNameLen);
        }
        if (Number.isFinite(maxChPerZone) && maxChPerZone >= 1 && maxChPerZone <= 4000) {
          parsedLimits.max_channels_per_zone = Math.round(maxChPerZone);
        }
        if (Object.keys(parsedLimits).length > 0) nextDmr.limits = parsedLimits;
      } else if (existingRadio?.dmr?.limits) {
        nextDmr.limits = { ...existingRadio.dmr.limits };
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
              ? eObj.columns.map((c) => cleanSingleLine(c, 80)).filter(Boolean)
              : [];
            if (cols.length > 0) {
              const fname = cleanSingleLine(eObj.filename ?? "", 80);
              parsedCps[key] = fname ? { filename: fname, columns: cols } : { columns: cols };
            }
          }
        }
        if (Object.keys(parsedCps).length > 0) nextDmr.cpsFiles = parsedCps;
      }
      dmrConfig = Object.keys(nextDmr).length > 0 ? nextDmr : undefined;
    }

    const rawRadioLineEnding = cleanSingleLine(
      body.csvLineEnding ?? body.csv_line_ending ?? existingRadio?.csvLineEnding ?? "",
      16,
    ).toUpperCase();
    const radioCsvLineEnding =
      rawRadioLineEnding === "CRLF" ? "CRLF" : rawRadioLineEnding === "LF" ? "LF" : undefined;

    const spec: TargetRadioSpec = {
      id: cleanId,
      brand,
      model,
      description: cleanSingleLine(body.description ?? `${brand} ${model}`, 200) || `${brand} ${model}`,
      startChannel: Number(body.startChannel ?? 1) === 0 ? 0 : 1,
      maxChannels: Math.max(1, Math.min(10000, Math.round(Number(body.maxChannels ?? 128) || 128))),
      maxNameLength: Math.max(1, Math.min(32, Math.round(Number(body.maxNameLength ?? 8) || 8))),
      programmerType: cleanSingleLine(body.programmerType ?? "RT_SYSTEMS", 32).toUpperCase() || "RT_SYSTEMS",
      ...(radioCsvLineEnding ? { csvLineEnding: radioCsvLineEnding } : {}),
      allowDots: body.allowDots !== undefined ? Boolean(body.allowDots) : true,
      allowSpaces: body.allowSpaces !== undefined ? Boolean(body.allowSpaces) : true,
      allowedSpecialChars: existingRadio?.allowedSpecialChars || " -_./#",
      supportedBands: bands.length > 0 ? bands : ["2m", "70cm", "WX"],
      supportedModes: modes.length > 0 ? modes : ["FM"],
      columns:
        columnMappings && columnMappings.length > 0
          ? columnMappings.map((m) => m.header)
          : dmrConfig?.cpsFiles?.channel?.columns?.length
            ? [...dmrConfig.cpsFiles.channel.columns]
            : existingCols,
      ...(columnMappings && columnMappings.length > 0 ? { columnMappings } : {}),
      ...(existingRadio?.bandMemoryBanks && body.bandMemoryBanks === undefined
        ? { bandMemoryBanks: existingRadio.bandMemoryBanks }
        : {}),
      ...(existingRadio?.chirp ? { chirp: existingRadio.chirp } : {}),
      ...(dmrConfig ? { dmr: dmrConfig } : {}),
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
      etagCache: this.updateEtagCache,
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
