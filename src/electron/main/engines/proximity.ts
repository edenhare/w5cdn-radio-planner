/**
 * @file src/electron/main/engines/proximity.ts — Module src/electron/main/engines/proximity.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Radial Proximity Search Repeater Discovery Engine.
 */

import { RadioChannel } from "../../shared/types";
import { haversineMiles } from "../providers/geocoding";

/**
 * Data contract and TypeScript shape for proximity channel match.
 */
export interface ProximityChannelMatch {
  channel: RadioChannel;
  distanceMiles: number;
}

/**
 * Encapsulates proximity engine state, persistence, and domain operations.
 */
export class ProximityEngine {
  static filterAndOrder(
    candidates: RadioChannel[],
    centerLat: number,
    centerLon: number,
    radiusMiles = 50.0,
  ): ProximityChannelMatch[] {
    const matches: ProximityChannelMatch[] = [];
    for (const ch of candidates) {
      if (ch.lat === null || ch.lon === null) continue;
      const dist = haversineMiles(centerLat, centerLon, ch.lat, ch.lon);
      if (dist <= radiusMiles) {
        matches.push({ channel: ch, distanceMiles: dist });
      }
    }
    matches.sort((a, b) => a.distanceMiles - b.distanceMiles);
    return matches;
  }
}
