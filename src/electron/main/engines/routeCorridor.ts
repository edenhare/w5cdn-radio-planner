/**
 * @file src/electron/main/engines/routeCorridor.ts — Module src/electron/main/engines/routeCorridor.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Highway Route Corridor Repeater Discovery Engine.
 * Discovers repeaters within `corridorMiles` of a multi-waypoint polyline and sorts them along-track.
 */

import { RadioChannel } from "../../shared/types";
import { pointToRouteMetrics } from "../providers/geocoding";

/**
 * Data contract and TypeScript shape for corridor channel match.
 */
export interface CorridorChannelMatch {
  channel: RadioChannel;
  crossTrackMiles: number;
  alongTrackMiles: number;
}

/**
 * Encapsulates route corridor engine state, persistence, and domain operations.
 */
export class RouteCorridorEngine {
  static filterAndOrder(
    candidates: RadioChannel[],
    routePoints: Array<[number, number]>,
    corridorMiles = 25.0,
  ): CorridorChannelMatch[] {
    if (routePoints.length < 2) return [];
    const matches: CorridorChannelMatch[] = [];

    for (const ch of candidates) {
      if (ch.lat === null || ch.lon === null) continue;
      const metrics = pointToRouteMetrics(ch.lat, ch.lon, routePoints);
      if (metrics.crossTrackMiles <= corridorMiles) {
        matches.push({
          channel: ch,
          crossTrackMiles: metrics.crossTrackMiles,
          alongTrackMiles: metrics.alongTrackMiles,
        });
      }
    }

    matches.sort((a, b) => {
      if (Math.abs(a.alongTrackMiles - b.alongTrackMiles) > 0.25) {
        return a.alongTrackMiles - b.alongTrackMiles;
      }
      return a.crossTrackMiles - b.crossTrackMiles;
    });

    return matches;
  }
}
