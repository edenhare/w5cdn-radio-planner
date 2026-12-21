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

import { channelBand, cleanSingleLine } from "../../shared/sanitize";
import { RadioChannel, TargetRadioSpec } from "../../shared/types";

export type ZoneBankKind = "zone" | "bank";

export type ZoneBankApplyMode = "replace" | "append" | "remove";

export type ZoneBankRule =
  | "BY_BAND"
  | "BY_MODE"
  | "BY_BLOCK"
  | "BY_LOCATION"
  | "BY_REPEATER"
  | "BY_NETWORK"
  | "SINGLE"
  | "CLEAR";

export interface RadioZoneBankProfile {
  kind: ZoneBankKind;
  label: string;
  pluralLabel: string;
  maxNameLength: number;
  maxChannelsPerGroup: number;
  supportsSplitBandBanks: boolean;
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
  "BY_REPEATER",
  "BY_NETWORK",
  "SINGLE",
  "CLEAR",
]);

/**
 * Determines whether the target radio organizes channels into Zones (DMR / VENDOR_CPS)
 * or Banks (analog multi-bank / CHIRP / RT Systems) along with name length & capacity caps.
 */
export function getRadioZoneBankProfile(spec?: TargetRadioSpec | null): RadioZoneBankProfile {
  const hasDmrLimits = Boolean(spec?.dmr?.limits);
  const supportsDmr = (spec?.supportedModes || []).some((m) =>
    ["DMR", "DIGITAL"].includes(String(m || "").trim().toUpperCase()),
  );
  const hasBandBanks = Boolean(spec?.bandMemoryBanks && Object.keys(spec.bandMemoryBanks).length > 0);
  const isZoneRadio = hasDmrLimits || supportsDmr || (spec?.programmerType === "VENDOR_CPS" && !hasBandBanks);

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
  };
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
): string {
  if (rule === "CLEAR") return "";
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
    case "BY_LOCATION": {
      const city = cleanSingleLine(ch.city || "", 32);
      const st = cleanSingleLine(ch.state || "", 8).toUpperCase();
      if (city && st) return `${city} ${st}`;
      if (city) return city;
      if (st) return st;
      if (special === "CALLING") return "Calling";
      if (special === "WX" || band === "WX") return "Weather";
      if (special === "AVIATION" || band === "Airband") return "Aviation";
      if (band === "GMRS") return "GMRS";
      return "General";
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
    const raw = resolveChannelGroupName(ch, rule, opts.customName);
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
