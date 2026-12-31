/**
 * @file src/electron/main/engines/dmrPlanner.ts — 3-Tier DMR Repeater Resolution Waterfall, Zone Strategy/Merging/Overflow, DMRGateway Prefixing & Hotspot Sync.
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

import { parseDmrTalkgroupsSpec } from "w5cdn-suite-core";
import { abbreviateStateName, cleanSingleLine } from "../../shared/sanitize";
import {
  ApiError,
  DmrCallType,
  DmrCodeplugArtifacts,
  DmrHotspotMode,
  DmrHotspotNetwork,
  DmrRadioLimits,
  DmrRepeaterResolutionSummary,
  DmrResolutionSource,
  DmrResolutionStatus,
  DmrRxGroupList,
  DmrTalkgroupContact,
  DmrTalkgroupEntry,
  DmrZone,
  DmrZoneStrategy,
  HotspotTalkgroupEntry,
  RadioChannel,
  TargetRadioSpec,
  createRadioChannel,
} from "../../shared/types";
import { NameCondenser } from "../condenser";
import { DmrOverridesManager, buildDmrCompositeKey } from "../dmrOverrides";
import { BrandMeisterClient, TgifClient } from "../providers/dmrNetworks";
import { formatChannelZones, parseChannelZones } from "./zonesBanks";

export const PRIVATE_UTILITY_TALKGROUPS = new Set<number>([9990, 4000]);
export const HOTSPOT_ZONE_NAME = "My Hotspot";
export const HOTSPOT_RX_GROUP_NAME = "My Hotspot TS2";
export const DEFAULT_MAX_ZONE_NAME_LEN = 16;
export const DEFAULT_MAX_CHANNELS_PER_ZONE = 64;

export interface ResolvedDmrRepeater {
  repeaterId: string | null;
  compositeKey: string;
  callsign: string;
  outputFreq: number;
  offset: number;
  colorCode: number;
  network: string;
  zoneNameOverride?: string;
  source: DmrResolutionSource;
  status: DmrResolutionStatus;
  talkgroups: DmrTalkgroupEntry[];
}

export interface DmrZoneResolutionContext {
  routeZoneOverride?: string | null;
  repeaterZoneOverride?: string | null;
  zoneStrategy?: DmrZoneStrategy;
  defaultZoneName?: string | null;
  zoneNameTemplate?: string | null;
  callsign?: string | null;
  city?: string | null;
  state?: string | null;
  freq?: number;
  network?: string | null;
  fallbackName?: string | null;
}

export interface DmrExpansionOptions {
  overrides: DmrOverridesManager;
  bmClient: BrandMeisterClient;
  fallbackTalkgroups?: DmrTalkgroupEntry[];
  defaultTalkgroupsSpec?: string;
  primaryDmrId?: string | null;
  radioSpec?: TargetRadioSpec | null;
  /** CLI / Route-level zone override (highest precedence). */
  routeZoneOverride?: string | null;
  /** Global DMR zone strategy ("single" | "per_repeater" | "per_network"). */
  zoneStrategy?: DmrZoneStrategy;
  /** Default zone name when zoneStrategy === "single". */
  defaultZoneName?: string | null;
  /** Zone name template when zoneStrategy === "per_repeater" (e.g. "{callsign} {freq}", "{city} {state}"). */
  zoneNameTemplate?: string | null;
  /** Optional per-network DMRGateway TG prefixes (e.g. { TGIF: "7" }). */
  networkPrefixes?: Record<string, string>;
  /** Preserve existing non-empty channel zone names (e.g. Proximity Ring zones) unless overridden. */
  preserveExistingZones?: boolean;
}

export interface DmrExpansionResult {
  channels: RadioChannel[];
  artifacts: DmrCodeplugArtifacts;
  expandedRepeaterCount: number;
  unverifiedCount: number;
}

export interface HotspotSyncOptions {
  network: DmrHotspotNetwork;
  hotspotDmrId: string;
  /** RX frequency in MHz (also accepts `freqMhz` alias). */
  rxFreqMhz?: number;
  freqMhz?: number;
  /** TX frequency in MHz (forced equal to rxFreqMhz when mode === "simplex"). */
  txFreqMhz?: number;
  /** Hotspot RF mode ("simplex" default or "duplex"). */
  mode?: DmrHotspotMode;
  /** Handheld TX power for hotspot ("Low" default so HT does not overload hotspot RX). */
  power?: "Low" | "Mid" | "High";
  colorCode: number;
  primaryDmrId?: string | null;
  bmClient: BrandMeisterClient;
  tgifClient: TgifClient;
  bmApiKey?: string | null;
  tgifApiKey?: string | null;
  radioSpec?: TargetRadioSpec | null;
  /** Optional DMRGateway rewrite prefix for this network (or per-network map). */
  tgPrefix?: string | null;
  networkPrefixes?: Record<string, string>;
  /** Optional custom Zone / Bank name for Personal Hotspot channels (defaults to "My Hotspot"). */
  zoneName?: string | null;
  /** Optional custom callsign for Personal Hotspot channels (defaults to HS<last4> / HOTSPOT when blank). */
  callsign?: string | null;
  /** When true and hotspot has 0 static TGs configured, populate My Hotspot with default fallback TGs. */
  useFallbackIfEmpty?: boolean;
  defaultTalkgroupsSpec?: string;
}

export interface HotspotSyncResult {
  network: DmrHotspotNetwork;
  hotspotDmrId: string;
  mode: DmrHotspotMode;
  power: "Low" | "Mid" | "High";
  zoneName: string;
  usedFallback?: boolean;
  channels: RadioChannel[];
  contacts: DmrTalkgroupContact[];
  rxGroupList: DmrRxGroupList;
  zone: DmrZone;
}

/**
 * Returns true if the given talkgroup number is a well-known private utility ID
 * (such as BrandMeister Parrot 9990 or Disconnect 4000).
 */
export function isPrivateUtilityTalkgroup(tg: number): boolean {
  return PRIVATE_UTILITY_TALKGROUPS.has(Math.round(tg));
}

/**
 * Resolves the effective DMR contact call type (`Group` or `Private`).
 * Respects explicit configuration when provided; otherwise defaults utility IDs
 * (9990 Parrot, 4000 Disconnect) to `Private` and standard talkgroups to `Group`.
 */
export function resolveTalkgroupCallType(
  tg: number,
  explicitCallType?: DmrCallType | null,
): DmrCallType {
  if (explicitCallType === "Private" || explicitCallType === "Group") {
    return explicitCallType;
  }
  return isPrivateUtilityTalkgroup(tg) ? "Private" : "Group";
}

/**
 * Forces all simplex hotspot channels to Time Slot 2, even when BrandMeister
 * returns `slot: 0` (or `slot: 1`) for a simplex hotspot.
 */
export function normalizeSimplexHotspotSlot(_slot: number | null | undefined): 2 {
  return 2;
}

/**
 * Resolves the Personal Hotspot Zone / Bank name, defaulting to `"My Hotspot"` when blank.
 */
export function resolveHotspotZoneName(zoneName?: string | null): string {
  const clean = cleanSingleLine(zoneName, 32);
  return clean || HOTSPOT_ZONE_NAME;
}

/**
 * Resolves the Personal Hotspot callsign, falling back to `HS<last4>` or `"HOTSPOT"` when blank.
 */
export function resolveHotspotCallsign(callsign?: string | null, hotspotDmrId?: string | null): string {
  const clean = cleanSingleLine(callsign, 16).toUpperCase();
  if (clean) return clean;
  const digits = String(hotspotDmrId || "").replace(/\D+/g, "");
  return digits ? `HS${digits.slice(-4)}` : "HOTSPOT";
}

/**
 * Returns true if a channel belongs to the Personal Hotspot (default `"My Hotspot"` or a custom hotspot zone),
 * even when assigned to multiple zones (e.g. `"My Hotspot; Local"`).
 */
export function isHotspotChannel(ch: RadioChannel, customZoneName?: string | null): boolean {
  const zones = parseChannelZones(ch.zoneName);
  const customZoneLow = cleanSingleLine(customZoneName, 32).toLowerCase();
  if (
    zones.some((z) => {
      const zl = z.toLowerCase();
      return zl === HOTSPOT_ZONE_NAME.toLowerCase() || (customZoneLow !== "" && zl === customZoneLow);
    })
  ) {
    return true;
  }
  const rxGrp = (ch.rxGroupList || "").toLowerCase();
  if (rxGrp.includes("hotspot")) return true;
  const cmt = (ch.comment || "").toLowerCase();
  if (cmt.includes("hotspot")) return true;
  return false;
}

/**
 * Returns true if a channel is a simplex hotspot channel (same RX/TX frequency or `offsetDir === "off"`).
 * Simplex DMR hotspots always operate on Time Slot 2 (`My Hotspot TS2`).
 */
export function isSimplexHotspotChannel(ch: RadioChannel): boolean {
  if (!isHotspotChannel(ch)) return false;
  return Math.abs(ch.txFreq - ch.rxFreq) < 1e-5 || ch.offsetDir === "off";
}

/**
 * Applies an optional WPSD/Pi-Star DMRGateway numeric rewrite prefix for a talkgroup's network.
 * Example: network `"TGIF"` with prefix `"7"` and TG `31665` -> `731665`.
 */
export function applyDmrGatewayPrefix(
  tg: number,
  network: string | null | undefined,
  prefixes?: Record<string, string> | null,
  directPrefix?: string | null,
): number {
  const cleanTg = Math.round(tg);
  if (!Number.isFinite(cleanTg) || cleanTg < 1) return cleanTg;

  let rawPrefix = (directPrefix || "").trim();
  if (!rawPrefix && prefixes && network) {
    const netLow = network.trim().toLowerCase();
    for (const [k, v] of Object.entries(prefixes)) {
      if (k.trim().toLowerCase() === netLow && v) {
        rawPrefix = String(v).trim();
        break;
      }
    }
  }

  const digits = rawPrefix.replace(/\D+/g, "");
  if (!digits) return cleanTg;
  const combined = Number(`${digits}${cleanTg}`);
  if (Number.isFinite(combined) && combined >= 1 && combined <= 16777215) {
    return combined;
  }
  return cleanTg;
}

/**
 * Resolves effective DMR zone limits from a TargetRadioSpec (falling back to standard defaults).
 */
export function getEffectiveDmrLimits(radioSpec?: TargetRadioSpec | null): Required<DmrRadioLimits> {
  const rawLimits = radioSpec?.dmr?.limits;
  const max_zone_name_len =
    rawLimits?.max_zone_name_len && Number.isFinite(rawLimits.max_zone_name_len)
      ? Math.max(4, Math.round(rawLimits.max_zone_name_len))
      : DEFAULT_MAX_ZONE_NAME_LEN;
  const max_channels_per_zone =
    rawLimits?.max_channels_per_zone && Number.isFinite(rawLimits.max_channels_per_zone)
      ? Math.max(1, Math.round(rawLimits.max_channels_per_zone))
      : DEFAULT_MAX_CHANNELS_PER_ZONE;
  return { max_zone_name_len, max_channels_per_zone };
}

/**
 * Renders a `zone_name_template` (e.g. `{callsign}`, `{city} {state}`, `{callsign} {freq}`)
 * using repeater metadata tokens.
 */
export function renderZoneNameTemplate(
  template: string | null | undefined,
  ctx: {
    callsign?: string | null;
    city?: string | null;
    state?: string | null;
    freq?: number;
    network?: string | null;
    fallbackName?: string | null;
  },
): string {
  const tpl = (template || "").trim() || "{callsign} {freq}";
  const callsign = (ctx.callsign || "").trim().toUpperCase();
  const city = (ctx.city || "").trim();
  const state = abbreviateStateName(ctx.state);
  const freq = ctx.freq !== undefined && Number.isFinite(ctx.freq) ? ctx.freq.toFixed(2) : "";
  const network = (ctx.network || "").trim();

  const rendered = tpl
    .replace(/\{callsign\}/gi, callsign)
    .replace(/\{city\}/gi, city)
    .replace(/\{state\}/gi, state)
    .replace(/\{freq\}/gi, freq)
    .replace(/\{network\}/gi, network)
    .replace(/\s*,\s*$/g, "")
    .replace(/^\s*,\s*/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (rendered) return rendered;
  return cleanSingleLine(callsign || city || ctx.fallbackName || `DMR ${freq}`.trim(), 64) || "DMR";
}

/**
 * Resolves the target DMR zone name according to the strict precedence order:
 *   1. CLI / Route Override (`routeZoneOverride` / `dmr_zone`)
 *   2. Repeater Override (`zone_name` in `dmr_overrides.yaml`)
 *   3. Global DMR Prefs (`zoneStrategy`: `single` | `per_repeater` | `per_network`)
 */
export function resolveDmrZoneName(ctx: DmrZoneResolutionContext): string {
  const routeOv = cleanSingleLine(ctx.routeZoneOverride ?? "", 64);
  if (routeOv) return routeOv;

  const rptOv = cleanSingleLine(ctx.repeaterZoneOverride ?? "", 64);
  if (rptOv) return rptOv;

  const strategy = ctx.zoneStrategy || "per_repeater";
  if (strategy === "single") {
    return cleanSingleLine(ctx.defaultZoneName ?? "", 64) || "DMR Route";
  }
  if (strategy === "per_network") {
    return cleanSingleLine(ctx.network ?? "", 64) || "DMR";
  }
  return renderZoneNameTemplate(ctx.zoneNameTemplate, ctx);
}

/**
 * Truncates every resolved zone name to `max_zone_name_len`, merges matching zone names,
 * and splits any zone exceeding `max_channels_per_zone` into numbered overflow zones
 * (e.g. `DMR Route 1`, `DMR Route 2`), reserving suffix characters so the index is never clipped.
 * Also updates channel `zoneName` values in place (returning updated copies) to match final zones.
 */
export function finalizeDmrZones(
  channels: RadioChannel[],
  radioSpec?: TargetRadioSpec | null,
): { channels: RadioChannel[]; zones: DmrZone[] } {
  const { max_zone_name_len, max_channels_per_zone } = getEffectiveDmrLimits(radioSpec);

  // Group all DMR channels (defaulting to repeater zone name) AND any non-DMR channels with explicit zoneName(s).
  // Supports multi-zone channels (comma-separated zoneName) so one memory channel can belong to multiple Zones.
  const groupedIndices = new Map<string, number[]>();
  const outChannels = channels.map((c) => ({ ...c }));
  const perChannelAssignedZones: string[][] = outChannels.map(() => []);

  outChannels.forEach((ch, idx) => {
    const isDmr = (ch.mode || "").toUpperCase() === "DMR";
    const explicitZones = parseChannelZones(ch.zoneName, 64);
    if (!isDmr && explicitZones.length === 0) return;
    const rawZones =
      explicitZones.length > 0
        ? explicitZones
        : [cleanSingleLine(buildRepeaterZoneName(ch), 64) || "DMR"];
    for (const rawZone of rawZones) {
      const list = groupedIndices.get(rawZone) ?? [];
      list.push(idx);
      groupedIndices.set(rawZone, list);
    }
  });

  const zones: DmrZone[] = [];

  for (const [rawZone, indices] of groupedIndices.entries()) {
    if (indices.length <= max_channels_per_zone) {
      const finalName = cleanSingleLine(rawZone, max_zone_name_len) || "DMR";
      const memberNames: string[] = [];
      for (const idx of indices) {
        perChannelAssignedZones[idx].push(finalName);
        const chName = radioSpec ? NameCondenser.condense(outChannels[idx].name, radioSpec, false) : outChannels[idx].name;
        memberNames.push(chName);
      }
      zones.push({ name: finalName, channels: memberNames });
    } else {
      const chunkCount = Math.ceil(indices.length / max_channels_per_zone);
      for (let part = 0; part < chunkCount; part += 1) {
        const suffix = ` ${part + 1}`;
        const baseMax = Math.max(1, max_zone_name_len - suffix.length);
        const base = cleanSingleLine(rawZone, baseMax).trimEnd() || "Z";
        const overflowName = `${base}${suffix}`;
        const slice = indices.slice(part * max_channels_per_zone, (part + 1) * max_channels_per_zone);
        const memberNames: string[] = [];
        for (const idx of slice) {
          perChannelAssignedZones[idx].push(overflowName);
          const chName = radioSpec ? NameCondenser.condense(outChannels[idx].name, radioSpec, false) : outChannels[idx].name;
          memberNames.push(chName);
        }
        zones.push({ name: overflowName, channels: memberNames });
      }
    }
  }

  outChannels.forEach((ch, idx) => {
    if (perChannelAssignedZones[idx].length > 0) {
      ch.zoneName = formatChannelZones(perChannelAssignedZones[idx], max_zone_name_len);
    }
  });

  return { channels: outChannels, zones };
}

/**
 * Parses the user's DMR prefs `defaultDmrTalkgroups` string (e.g. `Local 9=9:2,Parrot=9990:2`)
 * into typed fallback `DmrTalkgroupEntry` items.
 */
export function parseFallbackDmrTalkgroups(spec?: string | null): DmrTalkgroupEntry[] {
  const effectiveSpec =
    (spec || "").trim() || "Local 9=9:2,Parrot=9990:2,Statewide=3148:1,USA Nationwide=3100:1,TAC 310=310:1";
  const parsed = parseDmrTalkgroupsSpec(effectiveSpec);
  return parsed.map((item) => {
    const tg = Number(item.id);
    return {
      tg,
      name: item.name,
      ts: item.timeSlot === 2 ? 2 : 1,
      static: true,
      call_type: resolveTalkgroupCallType(tg),
    };
  });
}

/**
 * Builds a clean Zone name for a DMR repeater (bounded to 16 chars for DMR CPS compatibility).
 */
export function buildRepeaterZoneName(channel: Pick<RadioChannel, "callsign" | "city" | "rxFreq" | "name">): string {
  const call = (channel.callsign || "").trim().toUpperCase();
  const city = (channel.city || "").trim();
  const freqShort = channel.rxFreq.toFixed(2);
  const raw = call ? `${call} ${freqShort}` : city ? `${city} ${freqShort}` : channel.name || `DMR ${freqShort}`;
  return cleanSingleLine(raw, 16) || `DMR ${freqShort}`;
}

/**
 * Builds a clean RX Group List name for a repeater + timeslot (e.g., `W5ETX TS1`).
 */
export function buildRxGroupListName(callsignOrZone: string, timeSlot: 1 | 2): string {
  const base = cleanSingleLine(callsignOrZone, 12) || "DMR";
  return `${base} TS${timeSlot}`.slice(0, 16);
}

/**
 * Resolves a single DMR repeater through the 3-tier waterfall:
 *   1. Local YAML Override (matched by 6-digit DMR ID or `{output_freq}_{callsign}`) — skips BM API.
 *   2. BrandMeister API v2 (`GET /v2/device/{repeater_id}/talkgroup`) — when Repeater ID is present.
 *   3. Fallback Template from DMR preferences — tags repeater as `UNVERIFIED_NON_BM`.
 */
export async function resolveDmrRepeater(
  channel: RadioChannel,
  deps: {
    overrides: DmrOverridesManager;
    bmClient: BrandMeisterClient;
    fallbackTalkgroups: DmrTalkgroupEntry[];
  },
): Promise<ResolvedDmrRepeater> {
  const callsign = (channel.callsign || channel.name || "DMR").trim().toUpperCase();
  const repeaterId = channel.dmrRepeaterId ? String(channel.dmrRepeaterId).trim() : null;
  const compositeKey = buildDmrCompositeKey(channel.rxFreq, callsign);
  const baseOffset =
    channel.offsetDir === "-" ? -Math.abs(channel.offset) : channel.offsetDir === "+" ? Math.abs(channel.offset) : 0;

  // Tier 1: Local YAML Override (highest precedence — skips API calls)
  const override = deps.overrides.findMatch(repeaterId, channel.rxFreq, callsign);
  if (override && override.talkgroups.length > 0) {
    return {
      repeaterId: override.id ?? repeaterId,
      compositeKey: buildDmrCompositeKey(override.output_freq, override.callsign),
      callsign: override.callsign,
      outputFreq: override.output_freq,
      offset: override.offset,
      colorCode: override.color_code,
      network: override.network || "Local",
      zoneNameOverride: override.zone_name,
      source: "OVERRIDE",
      status: "VERIFIED",
      talkgroups: override.talkgroups.map((t) => ({ ...t })),
    };
  }

  // Tier 2: BrandMeister API v2 (public read-only or authenticated if JWT configured)
  if (repeaterId) {
    const bmRecords = await deps.bmClient.fetchDeviceTalkgroups(repeaterId);
    if (bmRecords && bmRecords.length > 0) {
      const talkgroups: DmrTalkgroupEntry[] = bmRecords.map((rec) => ({
        tg: rec.talkgroup,
        name: rec.name || `TG ${rec.talkgroup}`,
        ts: rec.slot === 2 ? 2 : 1,
        static: rec.static,
        call_type: resolveTalkgroupCallType(rec.talkgroup),
        network: "BrandMeister",
      }));
      return {
        repeaterId,
        compositeKey,
        callsign,
        outputFreq: channel.rxFreq,
        offset: baseOffset,
        colorCode: channel.colorCode ?? 1,
        network: "BrandMeister",
        source: "BRANDMEISTER",
        status: "VERIFIED",
        talkgroups,
      };
    }
  }

  // Tier 3: Fallback Template + UNVERIFIED_NON_BM status flag
  const fallbackList =
    deps.fallbackTalkgroups.length > 0
      ? deps.fallbackTalkgroups.map((t) => ({ ...t }))
      : parseFallbackDmrTalkgroups();

  return {
    repeaterId,
    compositeKey,
    callsign,
    outputFreq: channel.rxFreq,
    offset: baseOffset,
    colorCode: channel.colorCode ?? 1,
    network: "Unknown / Non-BM",
    source: "FALLBACK",
    status: "UNVERIFIED_NON_BM",
    talkgroups: fallbackList,
  };
}

/**
 * Formats a clean monospace summary table listing each DMR repeater, its resolution
 * source (`OVERRIDE`, `BRANDMEISTER`, `FALLBACK`), talkgroup count, and any
 * `UNVERIFIED_NON_BM` repeaters needing a manual entry in `dmr_overrides.yaml`.
 */
export function formatDmrResolutionSummaryTable(resolutions: DmrRepeaterResolutionSummary[]): string {
  if (resolutions.length === 0) {
    return "No DMR repeaters resolved in this plan.";
  }

  const header = [
    "Callsign".padEnd(10),
    "DMR ID".padEnd(10),
    "RX MHz".padEnd(10),
    "CC".padEnd(4),
    "Source".padEnd(14),
    "TGs".padEnd(5),
    "Status",
  ].join(" ");
  const divider = "-".repeat(header.length + 12);

  const rows = resolutions.map((r) =>
    [
      r.callsign.slice(0, 10).padEnd(10),
      (r.repeaterId || "(none)").slice(0, 10).padEnd(10),
      r.outputFreq.toFixed(4).padEnd(10),
      String(r.colorCode).padEnd(4),
      r.source.padEnd(14),
      String(r.talkgroupCount).padEnd(5),
      r.status,
    ].join(" "),
  );

  const lines = [
    "DMR Repeater Resolution Summary",
    divider,
    header,
    divider,
    ...rows,
    divider,
  ];

  const unverified = resolutions.filter((r) => r.status === "UNVERIFIED_NON_BM");
  if (unverified.length > 0) {
    lines.push("");
    lines.push(
      `Manual Review Needed (${unverified.length} UNVERIFIED_NON_BM repeater${unverified.length === 1 ? "" : "s"} — add to dmr_overrides.yaml):`,
    );
    for (const u of unverified) {
      const keyHint = u.repeaterId || u.compositeKey;
      lines.push(`  - ${u.callsign} (${u.outputFreq.toFixed(4)} MHz, CC ${u.colorCode}) -> key: ${keyHint}`);
    }
  }

  return lines.join("\n");
}

export const STANDARD_DMR_UTILITY_CONTACTS: ReadonlyArray<DmrTalkgroupContact> = [
  { id: 4000, name: "Disconnect", callType: "Private" },
  { id: 9990, name: "Parrot", callType: "Private" },
];

/**
 * Builds deduplicated Talkgroup Contacts, merged/overflow-safe Zones, and RX Group Lists
 * from any list of channels (explicitly excluding RadioID user contacts / `user.csv`).
 * - Always includes standard DMR utility Private Call contacts (`4000 Disconnect`, `9990 Parrot`)
 *   whenever the codeplug contains DMR channels so they can be dialed from the radio's Contacts menu.
 * - Excludes `Private` Call contacts from RX Group Lists (DMR CPS RX groups only accept `Group` Calls).
 */
export function buildDmrArtifactsFromChannels(
  channels: RadioChannel[],
  resolutions: DmrRepeaterResolutionSummary[] = [],
  radioSpec?: TargetRadioSpec | null,
): DmrCodeplugArtifacts {
  const contactById = new Map<number, DmrTalkgroupContact>();
  const rxGroupMap = new Map<string, { name: string; items: Array<{ name: string; id: number }> }>();

  const { channels: finalizedChannels, zones } = finalizeDmrZones(channels, radioSpec);
  let hasDmrChannels = false;

  for (const ch of finalizedChannels) {
    const modeUp = (ch.mode || "").toUpperCase();
    if (modeUp !== "DMR" && modeUp !== "DIGITAL" && ch.colorCode === null) continue;
    hasDmrChannels = true;

    const rawTg = Number(ch.dmrId);
    const id = Number.isFinite(rawTg) && rawTg > 0 ? Math.round(rawTg) : 9;
    const rawContactName = cleanSingleLine(
      ch.contact || (Number.isFinite(rawTg) && rawTg > 0 ? `TG ${id}` : "Local 9"),
      48,
    );
    const callType = resolveTalkgroupCallType(id, ch.dmrCallType);
    let canonicalContactName = rawContactName;
    let effectiveCallType = callType;
    const existing = contactById.get(id);
    if (!existing) {
      contactById.set(id, { id, name: rawContactName, callType });
    } else {
      canonicalContactName = existing.name;
      if (callType === "Private" && existing.callType !== "Private") {
        contactById.set(id, { ...existing, callType: "Private" });
        effectiveCallType = "Private";
      } else {
        effectiveCallType = existing.callType;
      }
    }

    // DMR RX Group Call Lists only accept Group Call contacts (exclude Private Calls like 9990 Parrot / 4000 Disconnect).
    // 1-to-1 per-talkgroup RX Group List model: every Group Call talkgroup gets a matching RX Group List
    // with the exact same name containing only that single talkgroup contact.
    if (effectiveCallType === "Private") continue;

    const rxGroupName = cleanSingleLine(canonicalContactName, 48);
    if (rxGroupName) {
      const rxGroupKey = rxGroupName.toLowerCase();
      if (!rxGroupMap.has(rxGroupKey)) {
        rxGroupMap.set(rxGroupKey, {
          name: rxGroupName,
          items: [{ name: canonicalContactName, id }],
        });
      }
    }
  }

  // Always include standard DMR utility Private Call contacts (4000 Disconnect, 9990 Parrot) when DMR channels exist
  if (hasDmrChannels) {
    for (const util of STANDARD_DMR_UTILITY_CONTACTS) {
      if (!contactById.has(util.id)) {
        contactById.set(util.id, { ...util });
      }
    }
  }

  const contacts = Array.from(contactById.values()).sort((a, b) => a.id - b.id);
  const rxGroupLists: DmrRxGroupList[] = Array.from(rxGroupMap.values()).map(({ name, items }) => ({
    name,
    contacts: items.map((i) => i.name),
    contactIds: items.map((i) => i.id),
  }));

  return {
    contacts,
    rxGroupLists,
    zones,
    resolutions,
    summaryTableText: formatDmrResolutionSummaryTable(resolutions),
  };
}

/**
 * Strips previously appended `DMR TG ...` expansion tags from a channel comment
 * so repeated DMR expansions do not duplicate comment suffixes.
 */
export function stripDmrExpansionComment(comment: string | null | undefined): string {
  const raw = String(comment || "").trim();
  if (!raw) return "";
  return raw
    .replace(/(?:\s*\|\s*)?DMR TG \d+.*$/i, "")
    .trim();
}

/**
 * Returns true if a channel is a user-authored preset template DMR channel
 * (`specialType === "CUSTOM"`) that already specifies an explicit Talkgroup/Contact ID
 * (not generated by repeater expansion), so DMR repeater expansion preserves it untouched.
 */
export function isExplicitCustomDmrChannel(ch: RadioChannel): boolean {
  return (
    (ch.mode || "").toUpperCase() === "DMR" &&
    ch.specialType === "CUSTOM" &&
    Boolean((ch.dmrId || "").trim()) &&
    !ch.dmrResolutionSource
  );
}

/**
 * Collapses already-expanded DMR repeater talkgroup rows back to one representative
 * base channel per DMR repeater (keyed by 6-digit DMR Repeater ID or `output_freq_callsign`),
 * while leaving non-DMR channels, `My Hotspot` channels, and explicit custom template DMR channels untouched in place.
 */
export function collapseExpandedDmrRepeaters(channels: RadioChannel[]): RadioChannel[] {
  const out: RadioChannel[] = [];
  const seenRepeaterKeys = new Set<string>();
  for (const ch of channels) {
    if ((ch.mode || "").toUpperCase() !== "DMR" || isHotspotChannel(ch) || isExplicitCustomDmrChannel(ch)) {
      out.push(ch);
      continue;
    }
    const idDigits = String(ch.dmrRepeaterId || "").replace(/\D+/g, "");
    const compKey = ch.dmrCompositeKey || buildDmrCompositeKey(ch.rxFreq, ch.callsign || ch.name || "DMR");
    const dedupKey = idDigits.length >= 6 ? `ID:${idDigits}` : `COMP:${compKey}`;
    if (seenRepeaterKeys.has(dedupKey)) {
      continue;
    }
    seenRepeaterKeys.add(dedupKey);
    out.push({
      ...ch,
      comment: stripDmrExpansionComment(ch.comment),
    });
  }
  return out;
}

/**
 * Returns true if a channel represents the same DMR repeater as a saved custom profile entry
 * (matching by 6-digit DMR Repeater ID, `output_freq_callsign` composite key, or prior key).
 */
export function matchesDmrOverrideEntry(
  ch: RadioChannel,
  entry: { id?: string; callsign: string; output_freq: number },
  originalKey?: string,
): boolean {
  if ((ch.mode || "").toUpperCase() !== "DMR" || isHotspotChannel(ch)) {
    return false;
  }
  const chId = String(ch.dmrRepeaterId || "").replace(/\D+/g, "");
  const entryId = String(entry.id || "").replace(/\D+/g, "");
  if (chId.length >= 6 && entryId.length >= 6 && chId === entryId) {
    return true;
  }
  const chComp = ch.dmrCompositeKey || buildDmrCompositeKey(ch.rxFreq, ch.callsign || ch.name || "DMR");
  const entryComp = buildDmrCompositeKey(entry.output_freq, entry.callsign);
  if (chComp === entryComp) {
    return true;
  }
  if (originalKey) {
    const cleanOrig = originalKey.trim();
    if (cleanOrig && (cleanOrig === chId || cleanOrig === chComp)) {
      return true;
    }
  }
  return false;
}

/**
 * Expands DMR repeater channels across resolved talkgroups using the 3-tier waterfall,
 * zone name resolution order, zone merging, automatic overflow splitting, and optional
 * per-network DMRGateway TG prefixes.
 */
export async function expandDmrChannelsWithArtifacts(
  channels: RadioChannel[],
  opts: DmrExpansionOptions,
): Promise<DmrExpansionResult> {
  const fallbackTalkgroups =
    opts.fallbackTalkgroups && opts.fallbackTalkgroups.length > 0
      ? opts.fallbackTalkgroups
      : parseFallbackDmrTalkgroups(opts.defaultTalkgroupsSpec);
  const primaryDmrId = opts.primaryDmrId ? cleanSingleLine(opts.primaryDmrId, 16) : null;

  const baseChannels = collapseExpandedDmrRepeaters(channels);
  const expanded: RadioChannel[] = [];
  const resolutions: DmrRepeaterResolutionSummary[] = [];
  let expandedRepeaterCount = 0;

  for (const ch of baseChannels) {
    if ((ch.mode || "").toUpperCase() !== "DMR" || isHotspotChannel(ch) || isExplicitCustomDmrChannel(ch)) {
      if (isSimplexHotspotChannel(ch)) {
        const rawTg = Number(ch.dmrId);
        const tgId = Number.isFinite(rawTg) && rawTg > 0 ? Math.round(rawTg) : 9;
        const callType = resolveTalkgroupCallType(tgId, ch.dmrCallType);
        const contactName = cleanSingleLine(ch.contact || `TG ${tgId}`, 48) || `TG ${tgId}`;
        const cleanRxGrp = callType === "Private" ? null : contactName;
        expanded.push({ ...ch, timeSlot: 2, rxGroupList: cleanRxGrp });
      } else if (isExplicitCustomDmrChannel(ch)) {
        expanded.push({
          ...ch,
          radioId: ch.radioId || primaryDmrId,
        });
      } else {
        expanded.push(ch);
      }
      continue;
    }

    const resolved = await resolveDmrRepeater(ch, {
      overrides: opts.overrides,
      bmClient: opts.bmClient,
      fallbackTalkgroups,
    });

    expandedRepeaterCount += 1;
    const rxFreq = resolved.outputFreq;
    const offsetAbs = Number(Math.abs(resolved.offset).toFixed(5));
    const offsetDir = offsetAbs < 1e-5 ? "off" : resolved.offset < 0 ? "-" : "+";
    const txFreq = Number((rxFreq + resolved.offset).toFixed(5));
    const usedRxGroups = new Set<string>();
    const assignedZones = new Set<string>();

    const existingZone = (ch.zoneName || "").trim();
    for (const tg of resolved.talkgroups) {
      const effectiveNetwork = (tg.network || resolved.network || "Local").trim();
      const effectiveTgId = applyDmrGatewayPrefix(tg.tg, effectiveNetwork, opts.networkPrefixes);
      const rawZoneName =
        opts.preserveExistingZones && !opts.routeZoneOverride && !resolved.zoneNameOverride && existingZone
          ? existingZone
          : resolveDmrZoneName({
              routeZoneOverride: opts.routeZoneOverride,
              repeaterZoneOverride: resolved.zoneNameOverride,
              zoneStrategy: opts.zoneStrategy,
              defaultZoneName: opts.defaultZoneName,
              zoneNameTemplate: opts.zoneNameTemplate,
              callsign: resolved.callsign,
              city: ch.city,
              state: ch.state,
              freq: resolved.outputFreq,
              network: effectiveNetwork,
              fallbackName: ch.name,
            });
      assignedZones.add(rawZoneName);

      const cleanTgName = cleanSingleLine(tg.name || `TG ${effectiveTgId}`, 48) || `TG ${effectiveTgId}`;
      const rxGroupName = tg.call_type === "Private" ? null : cleanTgName;
      if (rxGroupName) usedRxGroups.add(rxGroupName);
      const baseLabel = (ch.city || resolved.callsign || ch.name || "DMR").slice(0, 8).trim();
      const rawName = `${baseLabel} ${tg.name.slice(0, 7)}`.trim();
      const chName = opts.radioSpec ? NameCondenser.condense(rawName, opts.radioSpec, false) : rawName;
      const statusTag = resolved.status === "UNVERIFIED_NON_BM" ? " [UNVERIFIED_NON_BM]" : "";
      const commentBase = ch.comment ? `${ch.comment} | ` : "";

      expanded.push(
        createRadioChannel({
          ...ch,
          name: chName,
          callsign: resolved.callsign,
          rxFreq,
          txFreq,
          offset: offsetAbs,
          offsetDir,
          mode: "DMR",
          bandwidth: "12.5KHz",
          colorCode: resolved.colorCode,
          timeSlot: tg.ts,
          dmrId: String(effectiveTgId),
          contact: tg.name,
          dmrRepeaterId: resolved.repeaterId,
          dmrCallType: tg.call_type,
          dmrNetwork: effectiveNetwork,
          dmrResolutionSource: resolved.source,
          dmrResolutionStatus: resolved.status,
          dmrCompositeKey: resolved.compositeKey,
          rxGroupList: rxGroupName,
          zoneName: rawZoneName,
          radioId: primaryDmrId,
          comment: `${commentBase}DMR TG ${effectiveTgId} (${tg.name}) TS${tg.ts} [${effectiveNetwork}/${resolved.source}]${statusTag}`,
        }),
      );
    }

    const primaryZoneLabel = Array.from(assignedZones)[0] || buildRepeaterZoneName(ch);
    resolutions.push({
      repeaterId: resolved.repeaterId,
      compositeKey: resolved.compositeKey,
      callsign: resolved.callsign,
      outputFreq: resolved.outputFreq,
      offset: resolved.offset,
      colorCode: resolved.colorCode,
      network: resolved.network,
      source: resolved.source,
      status: resolved.status,
      talkgroupCount: resolved.talkgroups.length,
      zoneName: primaryZoneLabel,
      rxGroupLists: Array.from(usedRxGroups),
    });
  }

  // Merge matching zone names, truncate to max_zone_name_len, and split overflow zones
  const { channels: finalizedChannels } = finalizeDmrZones(expanded, opts.radioSpec);
  const artifacts = buildDmrArtifactsFromChannels(finalizedChannels, resolutions, opts.radioSpec);
  const unverifiedCount = resolutions.filter((r) => r.status === "UNVERIFIED_NON_BM").length;

  return {
    channels: finalizedChannels,
    artifacts,
    expandedRepeaterCount,
    unverifiedCount,
  };
}

/**
 * Optional opt-in Hotspot Zone Sync (`sync-hotspot`) for BrandMeister v2 or TGIF v1.
 * Supports simplex (forces TS2 even when BM returns slot 0) and duplex RF modes,
 * defaults TX power to Low to protect the hotspot receiver, applies optional WPSD
 * DMRGateway `tg_prefix` rewrites, and writes channels into the dedicated `My Hotspot` zone.
 */
export async function syncHotspotChannels(opts: HotspotSyncOptions): Promise<HotspotSyncResult> {
  const cleanHotspotId = String(opts.hotspotDmrId ?? "").trim().replace(/\D+/g, "");
  if (!cleanHotspotId) {
    throw new ApiError(400, "Hotspot DMR ID is required. Configure it in Preferences → DMR or the Hotspot Sync form.");
  }

  const mode: DmrHotspotMode = opts.mode === "duplex" ? "duplex" : "simplex";
  const power: "Low" | "Mid" | "High" =
    opts.power === "High" ? "High" : opts.power === "Mid" ? "Mid" : "Low";
  const rawRx = opts.rxFreqMhz ?? opts.freqMhz ?? 438.8;
  const rxFreq = Number.isFinite(rawRx) && rawRx >= 144 && rawRx <= 450 ? Number(rawRx.toFixed(5)) : 438.8;
  const rawTx = mode === "simplex" ? rxFreq : (opts.txFreqMhz ?? rxFreq);
  const txFreq = Number.isFinite(rawTx) && rawTx >= 144 && rawTx <= 450 ? Number(rawTx.toFixed(5)) : rxFreq;
  const diff = txFreq - rxFreq;
  const offset = Number(Math.abs(diff).toFixed(5));
  const isSimplexRf = mode === "simplex" || offset < 1e-5;
  const offsetDir = isSimplexRf ? "off" : diff > 0 ? "+" : "-";
  const colorCode =
    Number.isFinite(opts.colorCode) && opts.colorCode >= 0 && opts.colorCode <= 15 ? Math.round(opts.colorCode) : 1;
  const primaryDmrId = opts.primaryDmrId ? cleanSingleLine(opts.primaryDmrId, 16) : null;
  const networkLabel = opts.network === "TGIF" ? "TGIF" : "BrandMeister";
  const resolvedZoneName = resolveHotspotZoneName(opts.zoneName);
  const resolvedCallsign = resolveHotspotCallsign(opts.callsign, cleanHotspotId);

  const talkgroups: DmrTalkgroupEntry[] = [];

  if (opts.network === "TGIF") {
    const tgifRes = await opts.tgifClient.fetchStaticTalkgroups(cleanHotspotId, opts.tgifApiKey);
    for (const pair of tgifRes.talkgroups) {
      const ts: 1 | 2 = isSimplexRf ? normalizeSimplexHotspotSlot(pair.slot) : pair.slot === 1 ? 1 : 2;
      const dialedTg = applyDmrGatewayPrefix(pair.talkgroup, networkLabel, opts.networkPrefixes, opts.tgPrefix);
      talkgroups.push({
        tg: dialedTg,
        name: pair.name || `TGIF ${pair.talkgroup}`,
        ts,
        static: true,
        call_type: resolveTalkgroupCallType(pair.talkgroup),
        network: networkLabel,
      });
    }
  } else {
    const bmRecords = await opts.bmClient.fetchDeviceTalkgroups(cleanHotspotId, {
      forceRefresh: true,
      apiKey: opts.bmApiKey,
    });
    if (bmRecords === null) {
      const lastErr = opts.bmClient.lastFetchError;
      const status = lastErr?.httpStatus ?? 503;
      const errDetail = lastErr?.error ? describeErrorCode(lastErr.error) : "";
      if (status === 401 || status === 403) {
        throw new ApiError(
          status,
          `BrandMeister rejected your API key (HTTP ${status}). Check your v2 JWT in Preferences → DMR.`,
        );
      }
      if (status === 404) {
        throw new ApiError(
          404,
          `BrandMeister hotspot ${cleanHotspotId} was not found (HTTP 404). Verify your 9-digit DMR ID + ESSID.`,
        );
      }
      throw new ApiError(
        status,
        `BrandMeister API v2 lookup failed for hotspot ${cleanHotspotId}${errDetail ? ` (${errDetail})` : ` (HTTP ${status})`}.`,
      );
    }
    for (const rec of bmRecords) {
      const ts: 1 | 2 = isSimplexRf ? normalizeSimplexHotspotSlot(rec.slot) : rec.slot === 1 ? 1 : 2;
      const dialedTg = applyDmrGatewayPrefix(rec.talkgroup, networkLabel, opts.networkPrefixes, opts.tgPrefix);
      talkgroups.push({
        tg: dialedTg,
        name: rec.name || `BM ${rec.talkgroup}`,
        ts,
        static: rec.static,
        call_type: resolveTalkgroupCallType(rec.talkgroup),
        network: networkLabel,
      });
    }
  }

  let usedFallback = false;
  if (talkgroups.length === 0) {
    if (opts.useFallbackIfEmpty) {
      usedFallback = true;
      const defaults = parseFallbackDmrTalkgroups(opts.defaultTalkgroupsSpec);
      for (const def of defaults) {
        const ts: 1 | 2 = isSimplexRf ? normalizeSimplexHotspotSlot(def.ts) : def.ts;
        const dialedTg = applyDmrGatewayPrefix(def.tg, networkLabel, opts.networkPrefixes, opts.tgPrefix);
        talkgroups.push({
          ...def,
          tg: dialedTg,
          ts,
          network: networkLabel,
        });
      }
    } else {
      let detail = "";
      if (opts.network === "BRANDMEISTER") {
        const meta = await opts.bmClient.fetchDeviceMetadata(cleanHotspotId, { apiKey: opts.bmApiKey });
        if (meta) {
          const info = [
            meta.callsign,
            meta.rxFreq ? `${meta.rxFreq.toFixed(4)} MHz` : "",
            meta.colorCode !== null ? `CC ${meta.colorCode}` : "",
          ]
            .filter(Boolean)
            .join(", ");
          detail = info ? ` Device ${cleanHotspotId} (${info}) is reachable on BrandMeister, but has 0 static talkgroups assigned in BrandMeister SelfCare.` : "";
        }
      }
      throw new ApiError(
        404,
        `No static talkgroups found on ${opts.network} hotspot ${cleanHotspotId}.${detail} Add static talkgroups on ${networkLabel} or enable "Use default talkgroups if hotspot has none" to build your My Hotspot zone.`,
      );
    }
  }

  const channels: RadioChannel[] = talkgroups.map((tg, idx) => {
    const rawName = cleanSingleLine(tg.name || `TG ${tg.tg}`, 48) || `TG ${tg.tg}`;
    const chName = opts.radioSpec ? NameCondenser.condense(rawName, opts.radioSpec, false) : rawName;
    const rxGroup = tg.call_type === "Private" ? null : rawName;
    return createRadioChannel({
      number: idx + 1,
      name: chName,
      callsign: resolvedCallsign,
      rxFreq,
      txFreq,
      offset,
      offsetDir,
      mode: "DMR",
      power,
      toneMode: "None",
      bandwidth: "12.5KHz",
      specialType: mode === "simplex" ? "SIMPLEX" : "REPEATERS",
      colorCode,
      timeSlot: tg.ts,
      dmrId: String(tg.tg),
      contact: tg.name,
      dmrRepeaterId: cleanHotspotId,
      dmrCallType: tg.call_type,
      dmrNetwork: networkLabel,
      rxGroupList: rxGroup,
      zoneName: resolvedZoneName,
      radioId: primaryDmrId,
      comment: `${networkLabel} Hotspot ${cleanHotspotId} (${mode}, ${power}) TG ${tg.tg} (${tg.name}) TS${tg.ts}`,
    });
  });

  const artifacts = buildDmrArtifactsFromChannels(channels, [], opts.radioSpec);
  const zone: DmrZone = artifacts.zones[0];
  const rxGroupList: DmrRxGroupList = artifacts.rxGroupLists[0];

  return {
    network: opts.network,
    hotspotDmrId: cleanHotspotId,
    mode,
    power,
    zoneName: resolvedZoneName,
    usedFallback,
    channels,
    contacts: artifacts.contacts,
    rxGroupList,
    zone,
  };
}

function describeErrorCode(err: unknown): string {
  if (!err || typeof err !== "object") return "";
  const e = err as { code?: unknown; cause?: { code?: unknown; message?: unknown }; message?: unknown };
  const code = String(e.cause?.code || e.code || "").trim();
  const msg = String(e.cause?.message || e.message || "").trim();
  return code || msg;
}

export interface PlanNoticeItem {
  level: string;
  message: string;
  action?: string;
  actionLabel?: string;
}

/**
 * Builds a calm, plain-English informational notice when one or more DMR repeaters
 * used default fallback talkgroups instead of live BrandMeister or saved profile data.
 */
export function buildDmrFallbackNotice(
  unverifiedCount: number,
  totalDmrRepeaters = unverifiedCount,
): PlanNoticeItem | null {
  if (!Number.isFinite(unverifiedCount) || unverifiedCount <= 0) {
    return null;
  }
  const count = Math.round(unverifiedCount);
  const noun = count === 1 ? "repeater" : "repeaters";
  const scope =
    totalDmrRepeaters > count
      ? `${count} of ${Math.round(totalDmrRepeaters)} DMR ${noun}`
      : `${count} DMR ${noun}`;
  return {
    level: "info",
    message: `${scope} used your default talkgroups because live BrandMeister talkgroup data wasn't available (common for c-Bridge, TGIF, standalone repeaters, or entries without a 6-digit DMR ID).`,
    action: "dmr_fallback_guide",
    actionLabel: "Details & How to Customize",
  };
}

/**
 * Builds local Personal Hotspot (`My Hotspot`) channels from default fallback talkgroups
 * without requiring a live BrandMeister/TGIF lookup (used when auto-including a hotspot
 * offline, when no ESSID is configured yet, or when the remote hotspot API is temporarily unavailable).
 */
export function buildFallbackHotspotChannels(opts: {
  network?: DmrHotspotNetwork;
  hotspotDmrId?: string | null;
  rxFreqMhz?: number;
  txFreqMhz?: number;
  mode?: DmrHotspotMode;
  power?: "Low" | "Mid" | "High";
  colorCode?: number;
  primaryDmrId?: string | null;
  radioSpec?: TargetRadioSpec | null;
  tgPrefix?: string | null;
  networkPrefixes?: Record<string, string>;
  defaultTalkgroupsSpec?: string;
  zoneName?: string | null;
  callsign?: string | null;
}): RadioChannel[] {
  const network: DmrHotspotNetwork = opts.network === "TGIF" ? "TGIF" : "BRANDMEISTER";
  const networkLabel = network === "TGIF" ? "TGIF" : "BrandMeister";
  const mode: DmrHotspotMode = opts.mode === "duplex" ? "duplex" : "simplex";
  const power: "Low" | "Mid" | "High" = opts.power === "High" ? "High" : opts.power === "Mid" ? "Mid" : "Low";
  const rxFreq = Number.isFinite(Number(opts.rxFreqMhz)) && Number(opts.rxFreqMhz) > 0 ? Number(Number(opts.rxFreqMhz).toFixed(5)) : 438.8;
  const txFreq =
    mode === "simplex"
      ? rxFreq
      : Number.isFinite(Number(opts.txFreqMhz)) && Number(opts.txFreqMhz) > 0
        ? Number(Number(opts.txFreqMhz).toFixed(5))
        : rxFreq;
  const offset = Number(Math.abs(txFreq - rxFreq).toFixed(5));
  const isSimplexRf = mode === "simplex" || offset < 1e-5;
  const offsetDir = isSimplexRf ? "off" : txFreq > rxFreq ? "+" : "-";
  const colorCode = Number.isFinite(Number(opts.colorCode)) ? Math.max(0, Math.min(15, Math.round(Number(opts.colorCode)))) : 1;
  const cleanHotspotId = String(opts.hotspotDmrId || "").replace(/\D+/g, "");
  const primaryDmrId = opts.primaryDmrId ? cleanSingleLine(opts.primaryDmrId, 16) : null;
  const resolvedZoneName = resolveHotspotZoneName(opts.zoneName);
  const resolvedCallsign = resolveHotspotCallsign(opts.callsign, cleanHotspotId);
  const effectivePrefixes: Record<string, string> = { ...(opts.networkPrefixes || {}) };
  if (opts.tgPrefix && opts.tgPrefix.trim()) {
    effectivePrefixes[networkLabel] = opts.tgPrefix.trim();
  }
  const fallbackTgs = parseFallbackDmrTalkgroups(opts.defaultTalkgroupsSpec).map((tg) => ({
    ...tg,
    tg: applyDmrGatewayPrefix(tg.tg, networkLabel, effectivePrefixes),
    ts: isSimplexRf ? normalizeSimplexHotspotSlot(tg.ts) : tg.ts,
  }));

  return fallbackTgs.map((tg, idx) => {
    const rawName = cleanSingleLine(tg.name || `TG ${tg.tg}`, 48) || `TG ${tg.tg}`;
    const chName = opts.radioSpec ? NameCondenser.condense(rawName, opts.radioSpec, false) : rawName;
    const rxGroup = tg.call_type === "Private" ? null : rawName;
    return createRadioChannel({
      number: idx + 1,
      name: chName,
      callsign: resolvedCallsign,
      rxFreq,
      txFreq,
      offset,
      offsetDir,
      mode: "DMR",
      power,
      toneMode: "None",
      bandwidth: "12.5KHz",
      specialType: mode === "simplex" ? "SIMPLEX" : "REPEATERS",
      colorCode,
      timeSlot: tg.ts,
      dmrId: String(tg.tg),
      contact: tg.name,
      dmrRepeaterId: cleanHotspotId || null,
      dmrCallType: tg.call_type,
      dmrNetwork: networkLabel,
      rxGroupList: rxGroup,
      zoneName: resolvedZoneName,
      radioId: primaryDmrId,
      comment: `${networkLabel} Hotspot${cleanHotspotId ? ` ${cleanHotspotId}` : ""} (${mode}, ${power}) TG ${tg.tg} (${tg.name}) TS${tg.ts} [Default TGs]`,
    });
  });
}

/**
 * Parses bulk multi-line or comma-separated hotspot talkgroup text into HotspotTalkgroupEntry items.
 * Supports formats like:
 *   - `3148, Texas, BrandMeister, 2, Group`
 *   - `3100 = USA Nationwide`
 *   - `9990 Parrot Private`
 *   - `31665=TGIF Main:TGIF:2`
 */
export function parseBulkHotspotTalkgroupsText(
  rawText: string,
  defaultNetwork = "BrandMeister",
): HotspotTalkgroupEntry[] {
  const text = String(rawText || "").trim();
  if (!text) return [];
  const out: HotspotTalkgroupEntry[] = [];
  const seen = new Set<string>();
  const lines = text.split(/[\r\n;]+/).map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    if (line.startsWith("#")) continue;
    let tgNum: number | null = null;
    let name = "";
    let network = defaultNetwork || "BrandMeister";
    let ts: 1 | 2 = 2;
    let callType: DmrCallType = "Group";

    if (line.includes(",")) {
      const parts = line.split(",").map((p) => p.trim());
      const parsedId = Number(parts[0].replace(/\D+/g, ""));
      if (Number.isFinite(parsedId) && parsedId >= 1 && parsedId <= 16777215) {
        tgNum = Math.round(parsedId);
        name = parts[1] || `TG ${tgNum}`;
        if (parts[2]) network = parts[2].slice(0, 32);
        if (parts[3] === "1" || parts[3] === "2") ts = Number(parts[3]) as 1 | 2;
        if (parts[4] && parts[4].toLowerCase().startsWith("priv")) callType = "Private";
      }
    } else if (line.includes("=")) {
      const [left, right] = line.split("=", 2).map((p) => p.trim());
      const leftDigits = Number(left.replace(/\D+/g, ""));
      const rightParts = right.split(":").map((p) => p.trim());
      const rightDigits = Number(rightParts[0].replace(/\D+/g, ""));
      if (Number.isFinite(leftDigits) && leftDigits >= 1 && leftDigits <= 16777215 && /^\d+$/.test(left)) {
        // Format: 3148 = Texas[:BrandMeister[:2[:Private]]]
        tgNum = Math.round(leftDigits);
        name = rightParts[0] || `TG ${tgNum}`;
        if (rightParts[1]) network = rightParts[1].slice(0, 32);
        if (rightParts[2] === "1" || rightParts[2] === "2") ts = Number(rightParts[2]) as 1 | 2;
        if (rightParts[3] && rightParts[3].toLowerCase().startsWith("priv")) callType = "Private";
      } else if (Number.isFinite(rightDigits) && rightDigits >= 1 && rightDigits <= 16777215) {
        // Format: Texas = 3148[:2[:BrandMeister]]
        tgNum = Math.round(rightDigits);
        name = left || `TG ${tgNum}`;
        if (rightParts[1] === "1" || rightParts[1] === "2") ts = Number(rightParts[1]) as 1 | 2;
        if (rightParts[2]) network = rightParts[2].slice(0, 32);
      }
    } else {
      const m = /^(\d{1,8})\s+(.+)$/.exec(line);
      if (m) {
        const parsedId = Number(m[1]);
        if (Number.isFinite(parsedId) && parsedId >= 1 && parsedId <= 16777215) {
          tgNum = Math.round(parsedId);
          let rest = m[2].trim();
          if (/\bprivate\b/i.test(rest)) {
            callType = "Private";
            rest = rest.replace(/\bprivate\b/gi, "").trim();
          }
          const tsMatch = /\bTS([12])\b/i.exec(rest);
          if (tsMatch) {
            ts = Number(tsMatch[1]) as 1 | 2;
            rest = rest.replace(tsMatch[0], "").trim();
          }
          name = rest || `TG ${tgNum}`;
        }
      }
    }

    if (tgNum === null) continue;
    if (tgNum === 9990 || tgNum === 4000) callType = "Private";
    const cleanName = cleanSingleLine(name, 48) || `TG ${tgNum}`;
    const key = `${tgNum}|${network.toLowerCase()}|${callType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ tg: tgNum, name: cleanName, network, ts, call_type: callType, enabled: true });
  }
  return out;
}

/**
 * Builds RadioChannels for the `My Hotspot` zone from the user's curated Hotspot Talkgroup Builder list,
 * automatically applying Hotspot RF settings (simplex/duplex, CC, power) and per-network DMRGateway prefixes.
 */
export function buildCustomHotspotChannels(opts: {
  talkgroups: HotspotTalkgroupEntry[];
  rxFreqMhz?: number;
  txFreqMhz?: number;
  mode?: DmrHotspotMode;
  power?: "Low" | "Mid" | "High";
  colorCode?: number;
  primaryDmrId?: string | null;
  bmHotspotDmrId?: string | null;
  tgifHotspotDmrId?: string | null;
  hotspotDmrId?: string | null;
  radioSpec?: TargetRadioSpec | null;
  networkPrefixes?: Record<string, string>;
  zoneName?: string | null;
  callsign?: string | null;
}): RadioChannel[] {
  const enabledTgs = (opts.talkgroups || []).filter((t) => t && t.enabled !== false && Number(t.tg) >= 1);
  if (enabledTgs.length === 0) return [];

  const mode: DmrHotspotMode = opts.mode === "duplex" ? "duplex" : "simplex";
  const power: "Low" | "Mid" | "High" = opts.power === "High" ? "High" : opts.power === "Mid" ? "Mid" : "Low";
  const rxFreq = Number.isFinite(Number(opts.rxFreqMhz)) && Number(opts.rxFreqMhz) > 0 ? Number(Number(opts.rxFreqMhz).toFixed(5)) : 438.8;
  const txFreq =
    mode === "simplex"
      ? rxFreq
      : Number.isFinite(Number(opts.txFreqMhz)) && Number(opts.txFreqMhz) > 0
        ? Number(Number(opts.txFreqMhz).toFixed(5))
        : rxFreq;
  const offset = Number(Math.abs(txFreq - rxFreq).toFixed(5));
  const isSimplexRf = mode === "simplex" || offset < 1e-5;
  const offsetDir = isSimplexRf ? "off" : txFreq > rxFreq ? "+" : "-";
  const colorCode = Number.isFinite(Number(opts.colorCode)) ? Math.max(0, Math.min(15, Math.round(Number(opts.colorCode)))) : 1;
  const primaryDmrId = opts.primaryDmrId ? cleanSingleLine(opts.primaryDmrId, 16) : null;
  const bmId = String(opts.bmHotspotDmrId || opts.hotspotDmrId || "").replace(/\D+/g, "");
  const tgifId = String(opts.tgifHotspotDmrId || opts.hotspotDmrId || "").replace(/\D+/g, "");
  const genericId = String(opts.hotspotDmrId || bmId || tgifId || "").replace(/\D+/g, "");
  const prefixes: Record<string, string> = { ...(opts.networkPrefixes || {}) };
  const resolvedZoneName = resolveHotspotZoneName(opts.zoneName);

  return enabledTgs.map((entry, idx) => {
    const netLabel = cleanSingleLine(entry.network || "BrandMeister", 32) || "BrandMeister";
    const dialedTg = applyDmrGatewayPrefix(Math.round(entry.tg), netLabel, prefixes);
    const effectiveTs: 1 | 2 = isSimplexRf ? normalizeSimplexHotspotSlot(entry.ts) : entry.ts === 1 ? 1 : 2;
    const callType: DmrCallType = entry.call_type === "Private" ? "Private" : "Group";
    const cleanName = cleanSingleLine(entry.name || `TG ${entry.tg}`, 48) || `TG ${entry.tg}`;
    const chName = opts.radioSpec ? NameCondenser.condense(cleanName, opts.radioSpec, false) : cleanName;
    const hsId = netLabel.toLowerCase() === "tgif" ? tgifId || genericId : bmId || genericId;
    const rxGroup = callType === "Private" ? null : cleanName;
    const prefixNote = dialedTg !== Math.round(entry.tg) ? ` (base TG ${Math.round(entry.tg)})` : "";

    return createRadioChannel({
      number: idx + 1,
      name: chName,
      callsign: resolveHotspotCallsign(opts.callsign, hsId),
      rxFreq,
      txFreq,
      offset,
      offsetDir,
      mode: "DMR",
      power,
      toneMode: "None",
      bandwidth: "12.5KHz",
      specialType: mode === "simplex" ? "SIMPLEX" : "REPEATERS",
      colorCode,
      timeSlot: effectiveTs,
      dmrId: String(dialedTg),
      contact: cleanName,
      dmrRepeaterId: hsId || null,
      dmrCallType: callType,
      dmrNetwork: netLabel,
      rxGroupList: rxGroup,
      zoneName: resolvedZoneName,
      radioId: primaryDmrId,
      comment: `${netLabel} Hotspot${hsId ? ` ${hsId}` : ""} (${mode}, ${power}) TG ${dialedTg}${prefixNote} (${cleanName}) TS${effectiveTs} [${callType}]`,
    });
  });
}
