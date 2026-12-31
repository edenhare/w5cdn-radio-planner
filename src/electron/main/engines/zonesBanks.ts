/**
 * @file src/electron/main/engines/zonesBanks.ts — Radio-Aware Zone / Bank Auto-Assignment Rules & Manual Assignment Engine.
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

import { abbreviateStateName, channelBand, cleanSingleLine } from "../../shared/sanitize";
import { CorridorZoneGrouping, ProximityZoneGrouping, RadioChannel, TargetRadioSpec } from "../../shared/types";
import { haversineMiles } from "../providers/geocoding";

export type ZoneBankKind = "zone" | "bank";

export type ZoneBankApplyMode = "replace" | "append" | "remove";

export type ZoneBankRule =
  | "BY_BAND"
  | "BY_MODE"
  | "BY_BLOCK"
  | "BY_LOCATION"
  | "BY_LOCATION_SPLIT_DMR"
  | "BY_REPEATER"
  | "BY_NETWORK"
  | "BY_RING"
  | "SINGLE"
  | "CLEAR";

export interface ProximityRingSpec {
  index: number;
  start_mi: number;
  end_mi: number;
  startMiExact?: number;
  endMiExact?: number;
}

export interface ProximityRingContext {
  centerLat: number;
  centerLon: number;
  radiusMiles: number;
  rings?: ProximityRingSpec[];
}

export interface RadioZoneBankProfile {
  kind: ZoneBankKind;
  label: string;
  pluralLabel: string;
  maxNameLength: number;
  maxChannelsPerGroup: number;
  supportsSplitBandBanks: boolean;
  supportsZonesOrBanks: boolean;
}

export interface ZoneBankGroupSummary {
  name: string;
  count: number;
  slots: number[];
}

export interface ZoneBankApplyResult {
  channels: RadioChannel[];
  groups: ZoneBankGroupSummary[];
  profile: RadioZoneBankProfile;
  affectedCount: number;
}

export const VALID_ZONE_BANK_RULES: ReadonlySet<ZoneBankRule> = new Set<ZoneBankRule>([
  "BY_BAND",
  "BY_MODE",
  "BY_BLOCK",
  "BY_LOCATION",
  "BY_LOCATION_SPLIT_DMR",
  "BY_REPEATER",
  "BY_NETWORK",
  "BY_RING",
  "SINGLE",
  "CLEAR",
]);

/**
 * Returns true if a channel belongs to the Personal Hotspot (default `"My Hotspot"` or
 * a user-configured custom hotspot zone name) so it is always kept isolated in its own zone.
 */
function isHotspotChannelForZoning(ch: RadioChannel, customHotspotZoneName?: string | null): boolean {
  const existing = parseChannelZones(ch.zoneName, 48);
  const customLow = cleanSingleLine(customHotspotZoneName || "", 48).toLowerCase();
  if (
    existing.some((z) => {
      const zl = z.toLowerCase();
      return zl === "my hotspot" || (customLow !== "" && zl === customLow);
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
 * Returns the dedicated hotspot zone name to preserve for a hotspot channel.
 */
function resolvePreservedHotspotZoneName(
  ch: RadioChannel,
  maxLen: number,
  customHotspotZoneName?: string | null,
): string {
  const existing = parseChannelZones(ch.zoneName, maxLen);
  const customClean = truncateGroupName(customHotspotZoneName || "", maxLen);
  const customLow = customClean.toLowerCase();
  const matched = existing.find((z) => {
    const zl = z.toLowerCase();
    return zl === "my hotspot" || (customLow !== "" && zl === customLow);
  });
  if (matched) return matched;
  if (existing.length > 0) return existing[0];
  return customClean || truncateGroupName("My Hotspot", maxLen) || "My Hotspot";
}

/**
 * Formats a City + optional DMR suffix zone name while guaranteeing the `" DMR"` suffix
 * is never clipped off on 16-character radio zone limits (e.g. `Tyler TX DMR`, `Shreveport DMR`).
 */
function formatCityZoneName(city: string, st: string, isDmr: boolean, maxLen: number): string {
  const limit = Math.max(4, Math.round(maxLen || 16));
  if (!isDmr) {
    if (city && st) {
      const withState = `${city} ${st}`;
      return withState.length <= limit ? withState : truncateGroupName(city, limit);
    }
    return truncateGroupName(city || st, limit);
  }
  const suffix = " DMR";
  if (city && st) {
    const full = `${city} ${st}${suffix}`;
    if (full.length <= limit) return full;
  }
  if (city) {
    const cityDmr = `${city}${suffix}`;
    if (cityDmr.length <= limit) return cityDmr;
    const baseMax = Math.max(1, limit - suffix.length);
    return `${city.slice(0, baseMax).trimEnd()}${suffix}`.slice(0, limit).trim();
  }
  if (st) {
    const stDmr = `${st}${suffix}`;
    return stDmr.length <= limit ? stDmr : truncateGroupName(stDmr, limit);
  }
  return truncateGroupName("DMR", limit);
}

/**
 * Determines whether the target radio organizes channels into Zones (DMR / VENDOR_CPS)
 * or Banks (analog multi-bank / RT Systems) along with name length & capacity caps.
 */
export function getRadioZoneBankProfile(spec?: TargetRadioSpec | null): RadioZoneBankProfile {
  const prog = String(spec?.programmerType || "").trim().toUpperCase();
  const hasDmrLimits = Boolean(spec?.dmr?.limits);
  const hasCpsZones = Boolean(spec?.dmr?.cpsFiles?.zones);
  const supportsDmr = (spec?.supportedModes || []).some((m) =>
    ["DMR", "DIGITAL"].includes(String(m || "").trim().toUpperCase()),
  );
  const hasBandBanks = Boolean(spec?.bandMemoryBanks && Object.keys(spec.bandMemoryBanks).length > 0);
  const hasExplicitZoneCol = (spec?.columns || []).some((c) => /^(zone|zone name)$/i.test(String(c || "").trim()));
  const hasExplicitBankCol = (spec?.columns || []).some((c) => /^(bank|bank name)$/i.test(String(c || "").trim()));
  const isZoneRadio =
    hasDmrLimits || hasCpsZones || supportsDmr || hasExplicitZoneCol || (prog === "VENDOR_CPS" && !hasBandBanks);
  const isBankRadio = !isZoneRadio && (hasBandBanks || hasExplicitBankCol || prog === "RT_SYSTEMS" || prog === "");
  const supportsZonesOrBanks = isZoneRadio || isBankRadio;

  const maxNameLength = Math.max(
    4,
    Math.min(
      32,
      Math.round(Number(spec?.dmr?.limits?.max_zone_name_len) || (isZoneRadio ? 16 : 16)),
    ),
  );

  let maxChannelsPerGroup = isZoneRadio ? 64 : 100;
  if (spec?.dmr?.limits?.max_channels_per_zone && Number.isFinite(spec.dmr.limits.max_channels_per_zone)) {
    maxChannelsPerGroup = Math.max(1, Math.round(spec.dmr.limits.max_channels_per_zone));
  } else if (hasBandBanks && spec?.bandMemoryBanks) {
    const caps = Object.values(spec.bandMemoryBanks).filter((n) => Number.isFinite(n) && n > 0);
    if (caps.length > 0) {
      maxChannelsPerGroup = Math.max(1, Math.round(Math.min(...caps)));
    }
  } else if (spec?.maxChannels && Number.isFinite(spec.maxChannels)) {
    maxChannelsPerGroup = Math.min(maxChannelsPerGroup, Math.max(1, Math.round(spec.maxChannels)));
  }

  return {
    kind: isZoneRadio ? "zone" : "bank",
    label: isZoneRadio ? "Zone" : "Bank",
    pluralLabel: isZoneRadio ? "Zones" : "Banks",
    maxNameLength,
    maxChannelsPerGroup,
    supportsSplitBandBanks: hasBandBanks,
    supportsZonesOrBanks,
  };
}

/**
 * Builds concentric proximity ring bounds matching the Proximity map & summary rings.
 */
export function computeProximityRingBounds(radiusMiles: number): ProximityRingSpec[] {
  const safeRadius = Math.max(1, Math.min(300, Number(radiusMiles) || 50));
  const ringCount = safeRadius <= 20 ? 2 : safeRadius <= 45 ? 3 : 4;
  const ringStep = safeRadius / ringCount;
  const rings: ProximityRingSpec[] = [];
  for (let r = 1; r <= ringCount; r += 1) {
    const startMiExact = (r - 1) * ringStep;
    const endMiExact = r * ringStep;
    rings.push({
      index: r,
      start_mi: Math.round(startMiExact),
      end_mi: Math.round(endMiExact),
      startMiExact,
      endMiExact,
    });
  }
  return rings;
}

/**
 * Formats a concise, CPS-safe Zone / Bank name for a concentric Proximity ring
 * (e.g. `Ring 1 0-13mi`, fitting comfortably inside 16-char hardware zone limits).
 */
export function formatProximityRingName(
  ring: Pick<ProximityRingSpec, "index" | "start_mi" | "end_mi">,
  maxLen = 16,
): string {
  const limit = Math.max(4, Math.round(maxLen || 16));
  const full = `Ring ${ring.index} ${ring.start_mi}-${ring.end_mi}mi`;
  if (full.length <= limit) return full;
  const compact = `Ring ${ring.index} ${ring.end_mi}mi`;
  if (compact.length <= limit) return compact;
  return truncateGroupName(`Ring ${ring.index}`, limit);
}

/**
 * Resolves the Proximity Ring Zone / Bank name for a channel given the Proximity center & rings.
 * Preserves `My Hotspot`, groups non-ring template channels cleanly (`Calling`, `Weather`, `GMRS`),
 * and maps every geographic repeater to its concentric distance ring.
 */
export function resolveProximityRingGroupName(
  ch: RadioChannel,
  ctx: ProximityRingContext,
  maxLen = 16,
  hotspotZoneName?: string | null,
): string {
  const existing = parseChannelZones(ch.zoneName, maxLen);
  if (isHotspotChannelForZoning(ch, hotspotZoneName)) {
    return resolvePreservedHotspotZoneName(ch, maxLen, hotspotZoneName);
  }

  const band = channelBand(ch.rxFreq);
  const special = String(ch.specialType || "").trim().toUpperCase();
  if (special === "CUSTOM" && existing.length > 0) return existing.join(", ");
  if (special === "CALLING") return "Calling";
  if (special === "WX" || band === "WX") return "Weather";
  if (band === "GMRS" && (ch.lat === null || ch.lon === null)) return "GMRS";

  if (ch.lat !== null && ch.lon !== null) {
    const rings =
      Array.isArray(ctx.rings) && ctx.rings.length > 0 ? ctx.rings : computeProximityRingBounds(ctx.radiusMiles);
    const dist = haversineMiles(ctx.centerLat, ctx.centerLon, ch.lat, ch.lon);
    let matched = rings[rings.length - 1];
    for (let i = 0; i < rings.length; i += 1) {
      const rg = rings[i];
      const start = rg.startMiExact ?? rg.start_mi;
      const end = rg.endMiExact ?? rg.end_mi;
      if (i === 0 ? dist <= end : dist > start && dist <= end) {
        matched = rg;
        break;
      }
    }
    return formatProximityRingName(matched, maxLen);
  }

  if (special === "SIMPLEX") return "Simplex";
  if (special === "AVIATION" || band === "Airband") return "Aviation";
  return "General";
}

/**
 * Truncates a single Zone/Bank name cleanly to the radio's maximum length.
 */
export function truncateGroupName(raw: string, maxLen: number): string {
  const limit = Math.max(1, Math.round(maxLen || 16));
  return cleanSingleLine(raw, limit).slice(0, limit).trim();
}

/**
 * Parses a channel's `zoneName` (single name or comma/semicolon-separated list)
 * into deduplicated, per-name truncated Zone/Bank names preserving order.
 */
export function parseChannelZones(
  raw: string | string[] | null | undefined,
  maxLen = 48,
): string[] {
  if (!raw) return [];
  const pieces = Array.isArray(raw) ? raw : String(raw).split(/[,;]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    const cleaned = truncateGroupName(String(piece || ""), maxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

/**
 * Formats an array of Zone/Bank names into the canonical channel `zoneName` string
 * (returns `null` when empty).
 */
export function formatChannelZones(zones: string[], maxLen = 48): string | null {
  const parsed = parseChannelZones(zones, maxLen);
  return parsed.length > 0 ? parsed.join(", ") : null;
}

/**
 * Formats an overflow numbered group name (`Base 1`, `Base 2`) while reserving enough
 * trailing characters so the suffix is never clipped by `maxLen`.
 */
export function formatOverflowGroupName(baseName: string, index: number, maxLen: number): string {
  const limit = Math.max(1, Math.round(maxLen || 16));
  const suffix = ` ${index}`;
  if (suffix.length >= limit) {
    return String(index).slice(0, limit);
  }
  const trimmedBase = cleanSingleLine(baseName, limit)
    .slice(0, Math.max(1, limit - suffix.length))
    .trimEnd();
  return `${trimmedBase || "Grp"}${suffix}`.slice(0, limit).trim();
}

/**
 * Derives the raw (un-truncated) Zone or Bank name for a single channel under a given rule.
 */
export function resolveChannelGroupName(
  ch: RadioChannel,
  rule: ZoneBankRule,
  customName?: string | null,
  maxLen = 16,
  hotspotZoneName?: string | null,
): string {
  if (rule === "CLEAR") return "";
  if (isHotspotChannelForZoning(ch, hotspotZoneName)) {
    return resolvePreservedHotspotZoneName(ch, maxLen, hotspotZoneName);
  }
  if (rule === "SINGLE") {
    return cleanSingleLine(customName || "Main", 48) || "Main";
  }

  const band = channelBand(ch.rxFreq);
  const modeUp = String(ch.mode || "FM").trim().toUpperCase();
  const special = String(ch.specialType || "").trim().toUpperCase();

  switch (rule) {
    case "BY_BAND": {
      if (special === "WX" || band === "WX") return "Weather";
      if (special === "AVIATION" || band === "Airband") return "Airband";
      return band || "Other";
    }
    case "BY_MODE": {
      if (modeUp === "DMR") return "DMR Digital";
      if (modeUp === "DV" || modeUp === "D-STAR" || modeUp === "DSTAR") return "D-STAR";
      if (modeUp === "AM") return "AM Airband";
      if (modeUp === "SSB" || modeUp === "USB" || modeUp === "LSB") return "SSB";
      if (modeUp === "CW") return "CW";
      return "FM Analog";
    }
    case "BY_BLOCK": {
      if (special === "CALLING") return "Calling";
      if (special === "WX" || band === "WX") return "Weather";
      if (special === "AVIATION" || band === "Airband") return "Aviation";
      if (band === "GMRS") return "GMRS";
      if (special === "SIMPLEX") return "Simplex";
      if (special === "CUSTOM") return "Custom";
      return modeUp === "DMR" ? "DMR Repeaters" : "Repeaters";
    }
    case "BY_LOCATION":
    case "BY_LOCATION_SPLIT_DMR": {
      const existing = parseChannelZones(ch.zoneName, maxLen);
      if (isHotspotChannelForZoning(ch, hotspotZoneName)) {
        return resolvePreservedHotspotZoneName(ch, maxLen, hotspotZoneName);
      }
      if (special === "CUSTOM" && existing.length > 0) return existing.join(", ");
      if (special === "CALLING") return "Calling";
      if (special === "WX" || band === "WX") return "Weather";
      if (band === "GMRS" && (ch.lat === null || ch.lon === null)) return "GMRS";
      const city = cleanSingleLine(ch.city || "", 32);
      const st = abbreviateStateName(ch.state);
      const isDmrSplit = rule === "BY_LOCATION_SPLIT_DMR" && modeUp === "DMR";
      if (city || st) {
        return formatCityZoneName(city, st, isDmrSplit, maxLen);
      }
      if (special === "AVIATION" || band === "Airband") return "Aviation";
      if (band === "GMRS") return "GMRS";
      return isDmrSplit ? "General DMR" : "General";
    }
    case "BY_REPEATER": {
      const call = cleanSingleLine(ch.callsign || "", 16).toUpperCase();
      if (call && special !== "CALLING" && special !== "WX") return call;
      if (special === "CALLING") return "Calling";
      if (special === "WX" || band === "WX") return "Weather";
      if (band === "GMRS") return "GMRS";
      return cleanSingleLine(ch.name || band || "General", 24) || "General";
    }
    case "BY_NETWORK": {
      if (modeUp === "DMR") return cleanSingleLine(ch.dmrNetwork || "DMR Local", 24) || "DMR Local";
      if (modeUp === "DV" || modeUp === "D-STAR" || modeUp === "DSTAR") return "D-STAR";
      if (special === "WX" || band === "WX") return "NOAA WX";
      if (special === "AVIATION" || band === "Airband") return "Aviation AM";
      if (band === "GMRS") return "GMRS";
      return "Analog FM";
    }
    default:
      return band || "General";
  }
}

/**
 * Summarizes all current non-empty Zones / Banks across a channel list in display order.
 * Channels belonging to multiple zones are counted in every zone they belong to.
 */
export function summarizeZoneBankGroups(channels: RadioChannel[]): ZoneBankGroupSummary[] {
  const map = new Map<string, number[]>();
  for (const ch of channels) {
    const zones = parseChannelZones(ch.zoneName, 48);
    for (const name of zones) {
      const list = map.get(name) ?? [];
      list.push(ch.number);
      map.set(name, list);
    }
  }
  return Array.from(map.entries()).map(([name, slots]) => ({
    name,
    count: slots.length,
    slots,
  }));
}

/**
 * Applies a Zone/Bank grouping rule to all channels (or a chosen subset of slots),
 * supporting both `replace` (default) and `append` (multi-zone) modes, truncating names
 * to the radio's limit and automatically splitting oversized groups (`Name 1`, `Name 2`).
 */
export function applyZoneBankRule(
  channels: RadioChannel[],
  rule: ZoneBankRule,
  opts: {
    radioSpec?: TargetRadioSpec | null;
    customName?: string | null;
    targetSlots?: number[] | null;
    mode?: "replace" | "append";
    proximity?: ProximityRingContext | null;
    hotspotZoneName?: string | null;
  } = {},
): ZoneBankApplyResult {
  const profile = getRadioZoneBankProfile(opts.radioSpec);
  const applyMode = opts.mode === "append" ? "append" : "replace";
  const slotFilter =
    Array.isArray(opts.targetSlots) && opts.targetSlots.length > 0
      ? new Set(opts.targetSlots.map((n) => Number(n)).filter((n) => Number.isInteger(n)))
      : null;

  let affectedCount = 0;
  const channelZoneLists: string[][] = channels.map((ch) => {
    const existing = parseChannelZones(ch.zoneName, profile.maxNameLength);
    if (slotFilter && !slotFilter.has(ch.number)) {
      return existing;
    }
    affectedCount += 1;
    if (rule === "CLEAR") {
      return [];
    }
    // Always keep Personal Hotspot channels strictly isolated in their own dedicated hotspot zone
    if (!slotFilter && isHotspotChannelForZoning(ch, opts.hotspotZoneName)) {
      return [resolvePreservedHotspotZoneName(ch, profile.maxNameLength, opts.hotspotZoneName)];
    }
    const raw =
      rule === "BY_RING" && opts.proximity
        ? resolveProximityRingGroupName(ch, opts.proximity, profile.maxNameLength, opts.hotspotZoneName)
        : resolveChannelGroupName(
            ch,
            rule === "BY_RING" ? "BY_LOCATION" : rule,
            opts.customName,
            profile.maxNameLength,
            opts.hotspotZoneName,
          );
    const derived = parseChannelZones(raw, profile.maxNameLength);
    if (applyMode === "append") {
      return parseChannelZones([...existing, ...derived], profile.maxNameLength);
    }
    return derived;
  });

  if (rule === "CLEAR") {
    const cleared = channels.map((ch, idx) => ({
      ...ch,
      zoneName: formatChannelZones(channelZoneLists[idx], profile.maxNameLength),
    }));
    return {
      channels: cleared,
      groups: summarizeZoneBankGroups(cleared),
      profile,
      affectedCount,
    };
  }

  // Enforce maxChannelsPerGroup per zone across all channels, preserving other zones on multi-zone channels
  const bucketIndices = new Map<string, number[]>();
  channelZoneLists.forEach((zList, idx) => {
    for (const zName of zList) {
      const arr = bucketIndices.get(zName) ?? [];
      arr.push(idx);
      bucketIndices.set(zName, arr);
    }
  });

  for (const [baseName, indices] of bucketIndices.entries()) {
    if (indices.length <= profile.maxChannelsPerGroup) continue;
    const totalChunks = Math.ceil(indices.length / profile.maxChannelsPerGroup);
    for (let c = 0; c < totalChunks; c += 1) {
      const chunkName = formatOverflowGroupName(baseName, c + 1, profile.maxNameLength);
      const start = c * profile.maxChannelsPerGroup;
      const slice = indices.slice(start, start + profile.maxChannelsPerGroup);
      for (const chIdx of slice) {
        channelZoneLists[chIdx] = parseChannelZones(
          channelZoneLists[chIdx].map((z) => (z === baseName ? chunkName : z)),
          profile.maxNameLength,
        );
      }
    }
  }

  const finalized = channels.map((ch, idx) => ({
    ...ch,
    zoneName: formatChannelZones(channelZoneLists[idx], profile.maxNameLength),
  }));

  return {
    channels: finalized,
    groups: summarizeZoneBankGroups(finalized),
    profile,
    affectedCount,
  };
}

function hasCityLocationForMultiZone(ch: RadioChannel, hotspotZoneName?: string | null): boolean {
  if (isHotspotChannelForZoning(ch, hotspotZoneName)) return false;
  const band = channelBand(ch.rxFreq);
  const special = String(ch.specialType || "").trim().toUpperCase();
  if (special === "CALLING" || special === "WX" || band === "WX") return false;
  return Boolean(cleanSingleLine(ch.city || "", 32) || cleanSingleLine(ch.state || "", 8));
}

/**
 * Applies a Proximity Zone/Bank grouping strategy (`BY_RING_AND_CITY_SPLIT_DMR`, `BY_RING_AND_CITY`,
 * `BY_RING`, `BY_CITY_SPLIT_DMR`, or `BY_CITY`).
 * - `BY_RING_AND_CITY_SPLIT_DMR`: on multi-zone radios, places repeaters in their concentric distance
 *   ring (`Ring 1 0-13mi`) AND separates Analog vs DMR city zones (`Tyler TX` for analog, `Tyler TX DMR` for DMR).
 * - `BY_RING_AND_CITY`: on multi-zone radios, places repeaters in both Ring and combined City (`Tyler TX`).
 * - `BY_CITY_SPLIT_DMR`: places Analog repeaters in `Tyler TX` and DMR repeaters in `Tyler TX DMR` (no rings).
 * - `BY_CITY`: combines Analog + Digital per city (`Tyler TX`).
 * - `BY_RING`: distance rings only.
 * Personal Hotspot channels always stay isolated in their own dedicated hotspot zone.
 */
export function applyProximityZoneGrouping(
  channels: RadioChannel[],
  grouping: ProximityZoneGrouping | undefined,
  opts: {
    radioSpec?: TargetRadioSpec | null;
    proximity: ProximityRingContext;
    hotspotZoneName?: string | null;
  },
): ZoneBankApplyResult {
  const effective: ProximityZoneGrouping =
    grouping === "BY_RING_AND_CITY_SPLIT_DMR"
      ? "BY_RING_AND_CITY_SPLIT_DMR"
      : grouping === "BY_CITY_SPLIT_DMR"
        ? "BY_CITY_SPLIT_DMR"
        : grouping === "BY_CITY"
          ? "BY_CITY"
          : grouping === "BY_RING"
            ? "BY_RING"
            : "BY_RING_AND_CITY";

  if (effective === "BY_CITY" || effective === "BY_CITY_SPLIT_DMR") {
    return applyZoneBankRule(channels, effective === "BY_CITY_SPLIT_DMR" ? "BY_LOCATION_SPLIT_DMR" : "BY_LOCATION", {
      radioSpec: opts.radioSpec,
      hotspotZoneName: opts.hotspotZoneName,
    });
  }

  const ringRes = applyZoneBankRule(channels, "BY_RING", {
    radioSpec: opts.radioSpec,
    proximity: opts.proximity,
    hotspotZoneName: opts.hotspotZoneName,
  });

  if (effective === "BY_RING" || ringRes.profile.kind !== "zone") {
    return ringRes;
  }

  const citySlots = ringRes.channels
    .filter((ch) => hasCityLocationForMultiZone(ch, opts.hotspotZoneName))
    .map((ch) => ch.number);
  if (citySlots.length === 0) {
    return ringRes;
  }

  return applyZoneBankRule(
    ringRes.channels,
    effective === "BY_RING_AND_CITY_SPLIT_DMR" ? "BY_LOCATION_SPLIT_DMR" : "BY_LOCATION",
    {
      radioSpec: opts.radioSpec,
      targetSlots: citySlots,
      mode: "append",
      hotspotZoneName: opts.hotspotZoneName,
    },
  );
}

/**
 * Applies a Route Corridor Zone/Bank grouping strategy (`BY_CITY`, `BY_ROUTE_AND_CITY`, or `NONE`).
 * - `BY_CITY`: creates one Zone/Bank per city found along the route (combining analog & digital channels).
 * - `BY_ROUTE_AND_CITY`: on multi-zone radios, places every geographic repeater in both a corridor-wide
 *   route zone and its individual city zone; on single-bank radios, falls back cleanly to `BY_CITY`.
 * - `NONE`: leaves channels untouched.
 */
export function applyCorridorZoneGrouping(
  channels: RadioChannel[],
  grouping: CorridorZoneGrouping | undefined,
  opts: {
    radioSpec?: TargetRadioSpec | null;
    routeLabel?: string | null;
    hotspotZoneName?: string | null;
  } = {},
): ZoneBankApplyResult {
  const profile = getRadioZoneBankProfile(opts.radioSpec);
  const effective: CorridorZoneGrouping =
    grouping === "NONE" ? "NONE" : grouping === "BY_ROUTE_AND_CITY" ? "BY_ROUTE_AND_CITY" : "BY_CITY";

  if (effective === "NONE") {
    return {
      channels: channels.map((ch) => ({ ...ch })),
      groups: summarizeZoneBankGroups(channels),
      profile,
      affectedCount: 0,
    };
  }

  if (effective === "BY_CITY" || profile.kind !== "zone") {
    return applyZoneBankRule(channels, "BY_LOCATION", {
      radioSpec: opts.radioSpec,
      hotspotZoneName: opts.hotspotZoneName,
    });
  }

  // BY_ROUTE_AND_CITY on multi-zone radios: route zone + per-city zone on geographic repeaters,
  // while template channels (Calling, Weather, Hotspot) keep their clean dedicated zone.
  const routeZoneName = truncateGroupName(opts.routeLabel || "Route", profile.maxNameLength) || "Route";
  const baseCityRes = applyZoneBankRule(channels, "BY_LOCATION", {
    radioSpec: opts.radioSpec,
    hotspotZoneName: opts.hotspotZoneName,
  });
  const geoSlots = baseCityRes.channels
    .filter((ch) => hasCityLocationForMultiZone(ch, opts.hotspotZoneName))
    .map((ch) => ch.number);
  if (geoSlots.length === 0) {
    return baseCityRes;
  }

  // Put route zone first, then append each channel's city zone so both zones are cleanly populated & overflow-safe
  const withRoute = applyZoneBankRule(baseCityRes.channels, "SINGLE", {
    radioSpec: opts.radioSpec,
    customName: routeZoneName,
    targetSlots: geoSlots,
    mode: "replace",
    hotspotZoneName: opts.hotspotZoneName,
  });
  return applyZoneBankRule(withRoute.channels, "BY_LOCATION", {
    radioSpec: opts.radioSpec,
    targetSlots: geoSlots,
    mode: "append",
    hotspotZoneName: opts.hotspotZoneName,
  });
}

/**
 * Manually assigns (replace or append), removes, or renames Zone/Bank membership for
 * the given channel slots or an existing group without disturbing other zones on multi-zone channels.
 */
export function assignManualZoneBank(
  channels: RadioChannel[],
  opts: {
    slots?: number[] | null;
    renameFrom?: string | null;
    zoneName: string;
    mode?: ZoneBankApplyMode;
    radioSpec?: TargetRadioSpec | null;
  },
): ZoneBankApplyResult {
  const profile = getRadioZoneBankProfile(opts.radioSpec);
  const mode: ZoneBankApplyMode =
    opts.mode === "append" ? "append" : opts.mode === "remove" ? "remove" : "replace";
  const targetZones = parseChannelZones(opts.zoneName || "", profile.maxNameLength);
  const renameFrom = cleanSingleLine(opts.renameFrom || "", 48);
  const renameFromLow = renameFrom.toLowerCase();
  const slotSet =
    Array.isArray(opts.slots) && opts.slots.length > 0
      ? new Set(opts.slots.map((n) => Number(n)).filter((n) => Number.isInteger(n)))
      : null;

  let affectedCount = 0;
  const updated = channels.map((ch) => {
    const existing = parseChannelZones(ch.zoneName, profile.maxNameLength);
    if (renameFrom) {
      const hasMatch = existing.some((z) => z.toLowerCase() === renameFromLow);
      if (!hasMatch) return { ...ch };
      affectedCount += 1;
      const nextList: string[] = [];
      for (const z of existing) {
        if (z.toLowerCase() === renameFromLow) {
          if (targetZones.length > 0) nextList.push(...targetZones);
        } else {
          nextList.push(z);
        }
      }
      return { ...ch, zoneName: formatChannelZones(nextList, profile.maxNameLength) };
    }

    if (!slotSet || !slotSet.has(ch.number)) {
      return { ...ch };
    }
    affectedCount += 1;
    if (mode === "append") {
      return { ...ch, zoneName: formatChannelZones([...existing, ...targetZones], profile.maxNameLength) };
    }
    if (mode === "remove") {
      const removeLow = new Set(targetZones.map((z) => z.toLowerCase()));
      const kept = existing.filter((z) => !removeLow.has(z.toLowerCase()));
      return { ...ch, zoneName: formatChannelZones(kept, profile.maxNameLength) };
    }
    return { ...ch, zoneName: formatChannelZones(targetZones, profile.maxNameLength) };
  });

  return {
    channels: updated,
    groups: summarizeZoneBankGroups(updated),
    profile,
    affectedCount,
  };
}
