/**
 * @file src/electron/main/providers/airports.ts — Module src/electron/main/providers/airports.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Aviation Airfields & Frequencies Provider (offline bundled dataset).
 */

import fs from "node:fs";
import path from "node:path";
import { AirfieldRecord, AviationFrequency, RadioChannel, createRadioChannel } from "../../shared/types";
import { resolveResourcesDir } from "../paths";
import { haversineMiles } from "./geocoding";

/**
 * Handles escape reg exp.
 * @param s — s input parameter.
 */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Formats aviation comment.
 * @param af — af input parameter.
 * @param freq — freq input parameter.
 */
export function formatAviationComment(af: Pick<AirfieldRecord, "ident" | "name" | "municipality">, freq: Pick<AviationFrequency, "type" | "description">): string {
  const ident = (af.ident || "").trim();
  const airportName = (af.name || "").trim();
  const airportLabel = ident && airportName ? `${ident} ${airportName}` : airportName || ident || "Airport";

  const freqType = (freq.type || "").trim();
  let cleanDesc = (freq.description || "").trim();

  if (cleanDesc) {
    const shortAirport = airportName
      .replace(/\s*\([^)]*\)\s*/g, " ")
      .replace(/\s+(Regional|Municipal|Intl|International|Executive|Downtown|Memorial|Airport|Air Force Base|Field).*$/i, "")
      .trim();
    const prefixes = [airportName, shortAirport, (af.municipality || "").trim()]
      .filter((p) => p.length >= 3)
      .sort((a, b) => b.length - a.length);

    for (const prefix of prefixes) {
      const re = new RegExp(`^${escapeRegExp(prefix)}\\s+`, "i");
      const stripped = cleanDesc.replace(re, "").trim();
      if (re.test(cleanDesc) && stripped.length >= 3) {
        cleanDesc = stripped;
        break;
      }
    }
  }

  let serviceLabel: string;
  if (!freqType) {
    serviceLabel = cleanDesc || "Aviation";
  } else if (!cleanDesc) {
    serviceLabel = freqType;
  } else if (new RegExp(`\\b${escapeRegExp(freqType)}\\b`, "i").test(cleanDesc)) {
    serviceLabel = cleanDesc;
  } else {
    serviceLabel = `${freqType} (${cleanDesc})`;
  }

  return `${airportLabel} - ${serviceLabel}`.trim();
}

let offlineAirfieldsCache: AirfieldRecord[] | null = null;

/**
 * Gets offline airfields.
 */
export function getOfflineAirfields(): AirfieldRecord[] {
  if (offlineAirfieldsCache) return offlineAirfieldsCache;
  try {
    const filePath = path.join(resolveResourcesDir(), "offline_airfields.json");
    offlineAirfieldsCache = JSON.parse(fs.readFileSync(filePath, "utf-8")) as AirfieldRecord[];
  } catch {
    offlineAirfieldsCache = [];
  }
  return offlineAirfieldsCache;
}

/**
 * Encapsulates airports provider state, persistence, and domain operations.
 */
export class AirportsProvider {
  private airfields: AirfieldRecord[];

  constructor(airfields?: AirfieldRecord[]) {
    this.airfields = airfields ?? getOfflineAirfields();
  }

  findAirportsNear(centerLat: number, centerLon: number, radiusMiles = 35.0): Array<{ airfield: AirfieldRecord; distanceMiles: number }> {
    const matches: Array<{ airfield: AirfieldRecord; distanceMiles: number }> = [];
    for (const af of this.airfields) {
      const d = haversineMiles(centerLat, centerLon, af.latitude, af.longitude);
      if (d <= radiusMiles) {
        matches.push({ airfield: af, distanceMiles: d });
      }
    }
    matches.sort((a, b) => a.distanceMiles - b.distanceMiles);
    return matches;
  }

  /**
   * Handles convert to channels.
   * @param airfields — airfields input parameter.
   */
  convertToChannels(airfields: AirfieldRecord[]): RadioChannel[] {
    const channels: RadioChannel[] = [];
    let num = 1;
    for (const af of airfields) {
      for (const freq of af.frequencies) {
        channels.push(
          createRadioChannel({
            number: num++,
            name: `${af.ident} ${freq.type}`,
            callsign: af.ident,
            rxFreq: freq.frequencyMhz,
            txFreq: freq.frequencyMhz,
            offset: 0.0,
            offsetDir: "off",
            mode: "AM",
            power: "Low",
            toneMode: "None",
            city: af.municipality || null,
            state: af.state || null,
            lat: af.latitude,
            lon: af.longitude,
            specialType: "AVIATION",
            comment: formatAviationComment(af, freq),
          }),
        );
      }
    }
    return channels;
  }
}
