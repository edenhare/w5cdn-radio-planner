/**
 * @file src/electron/main/engines/sequence.ts — Module src/electron/main/engines/sequence.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Sequence Organizer & Channel Assembly Engine.
 * Merges sequence blocks (templates + primary plan), filters for radio hardware & bands/modes,
 * deduplicates, condenses LCD names, and renumbers slots starting at radioSpec.startChannel.
 */

import fs from "node:fs";
import path from "node:path";
import { DstarDefaultsConfig, applyDstarDefaultsToChannel, channelBand } from "../../shared/sanitize";
import { RadioChannel, TargetRadioSpec, createRadioChannel } from "../../shared/types";
import { NameCondenser } from "../condenser";
import { resolveResourcesDir } from "../paths";

/**
 * Data contract and TypeScript shape for special channels resource.
 */
interface SpecialChannelsResource {
  calling: Array<Partial<RadioChannel> & { name: string; rxFreq: number }>;
  weather: Array<Partial<RadioChannel> & { name: string; rxFreq: number }>;
}

let specialChannelsCache: SpecialChannelsResource | null = null;

/**
 * Loads special channels.
 */
function loadSpecialChannels(): SpecialChannelsResource {
  if (specialChannelsCache) return specialChannelsCache;
  try {
    const filePath = path.join(resolveResourcesDir(), "special_channels.json");
    specialChannelsCache = JSON.parse(fs.readFileSync(filePath, "utf-8")) as SpecialChannelsResource;
  } catch {
    specialChannelsCache = { calling: [], weather: [] };
  }
  return specialChannelsCache;
}

/**
 * Gets national calling channels.
 */
export function getNationalCallingChannels(): RadioChannel[] {
  return loadSpecialChannels().calling.map((c) => createRadioChannel(c));
}

/**
 * Gets noaa WX channels.
 */
export function getNoaaWxChannels(): RadioChannel[] {
  return loadSpecialChannels().weather.map((c) => createRadioChannel(c));
}

export function filterChannelsForRadio(
  channels: RadioChannel[],
  spec: TargetRadioSpec,
  opts?: { allowedBands?: string[] | null; allowedModes?: string[] | null },
): RadioChannel[] {
  const radioBands = new Set((spec.supportedBands || []).map((b) => b.toLowerCase()));
  const radioModes = new Set((spec.supportedModes || []).map((m) => m.toUpperCase()));
  const userBands =
    opts?.allowedBands && opts.allowedBands.length > 0
      ? new Set(opts.allowedBands.map((b) => b.toLowerCase()))
      : null;
  const userModes =
    opts?.allowedModes && opts.allowedModes.length > 0
      ? new Set(opts.allowedModes.map((m) => m.toUpperCase()))
      : null;

  return channels.filter((ch) => {
    const band = channelBand(ch.rxFreq).toLowerCase();
    const isCustomUserBlock = ch.specialType === "CUSTOM";

    if (radioBands.size > 0 && !radioBands.has(band)) {
      return false;
    }
    if (userBands && !isCustomUserBlock && !userBands.has(band)) {
      return false;
    }

    const modeUp = (ch.mode || "FM").toUpperCase();
    const modeMatchesSet = (set: Set<string>): boolean => {
      if (set.size === 0 || set.has(modeUp)) return true;
      if ((modeUp === "FM" || modeUp === "NFM" || modeUp === "ANALOG") && (set.has("FM") || set.has("ANALOG"))) {
        return true;
      }
      if ((modeUp === "DMR" || modeUp === "DIGITAL") && (set.has("DMR") || set.has("DIGITAL"))) {
        return true;
      }
      if ((modeUp === "DV" || modeUp === "D-STAR" || modeUp === "DSTAR") && (set.has("DV") || set.has("D-STAR") || set.has("DSTAR"))) {
        return true;
      }
      return false;
    };

    if (!modeMatchesSet(radioModes)) return false;
    if (userModes && !isCustomUserBlock && !modeMatchesSet(userModes)) return false;
    return true;
  });
}

/**
 * Data contract and TypeScript shape for template lookup.
 */
export interface TemplateLookup {
  hasTemplate(id: string): boolean;
  getTemplateChannels(id: string): RadioChannel[];
}

/**
 * Data contract and TypeScript shape for assemble options.
 */
export interface AssembleOptions {
  codeplugName: string;
  sequenceKeys: string[];
  primaryChannels: RadioChannel[];
  hotspotChannels?: RadioChannel[];
  targetSpec: TargetRadioSpec;
  customTemplates?: Record<string, RadioChannel[]>;
  templateManager?: TemplateLookup;
  allowedBands?: string[] | null;
  allowedModes?: string[] | null;
  deduplicate?: boolean;
  namingFormat?: string;
  dstarDefaults?: DstarDefaultsConfig;
}

/**
 * Encapsulates sequence organizer state, persistence, and domain operations.
 */
export class SequenceOrganizer {
  static assemble(opts: AssembleOptions): { name: string; channels: RadioChannel[] } {
    const customMap = opts.customTemplates ?? {};
    const rawCombined: RadioChannel[] = [];

    for (const key of opts.sequenceKeys) {
      if (key === "ROUTE_PLAN" || key === "PROXIMITY_PLAN" || key === "AVIATION_BLOCK") {
        rawCombined.push(...opts.primaryChannels);
      } else if (key === "MY_HOTSPOT") {
        if (Array.isArray(opts.hotspotChannels) && opts.hotspotChannels.length > 0) {
          rawCombined.push(...opts.hotspotChannels);
        }
      } else if (key in customMap) {
        rawCombined.push(...customMap[key]);
      } else if (key.startsWith("TEMPLATE:")) {
        const tplId = key.slice("TEMPLATE:".length);
        if (opts.templateManager && opts.templateManager.hasTemplate(tplId)) {
          rawCombined.push(...opts.templateManager.getTemplateChannels(tplId));
        } else if (tplId === "calling_channels" || tplId === "builtin_calling_channels") {
          rawCombined.push(...getNationalCallingChannels());
        } else if (tplId === "noaa_wx_channels" || tplId === "builtin_noaa_wx_channels") {
          rawCombined.push(...getNoaaWxChannels());
        }
      }
    }

    let filtered = filterChannelsForRadio(rawCombined, opts.targetSpec, {
      allowedBands: opts.allowedBands,
      allowedModes: opts.allowedModes,
    });

    if (opts.deduplicate !== false) {
      const seen = new Set<string>();
      const unique: RadioChannel[] = [];
      for (const ch of filtered) {
        const chKey = [
          ch.rxFreq.toFixed(4),
          ch.txFreq.toFixed(4),
          ch.toneMode,
          ch.ctcss,
          ch.dcs,
          ch.callsign ?? "",
          (ch.mode || "").toUpperCase(),
          ch.dmrId ?? "",
          ch.timeSlot ?? "",
          ch.zoneName === "My Hotspot" ? ch.name : "",
        ].join("|");
        if (!seen.has(chKey)) {
          seen.add(chKey);
          unique.push(ch);
        }
      }
      filtered = unique;
    }

    const namingFormat = opts.namingFormat ?? "CITY_FREQ";
    const startSlot = Math.max(0, opts.targetSpec.startChannel ?? 1);
    const maxSlots = Math.max(1, opts.targetSpec.maxChannels || 999);
    const condensed = filtered.slice(0, maxSlots).map((ch, idx) => {
      const normalized = applyDstarDefaultsToChannel(ch, opts.dstarDefaults);
      const condensedName =
        normalized.zoneName === "My Hotspot"
          ? NameCondenser.condense(normalized.name, opts.targetSpec, false)
          : NameCondenser.condenseChannel(normalized, opts.targetSpec, namingFormat);
      return {
        ...normalized,
        number: startSlot + idx,
        name: condensedName,
      };
    });

    return {
      name: opts.codeplugName,
      channels: condensed,
    };
  }
}
