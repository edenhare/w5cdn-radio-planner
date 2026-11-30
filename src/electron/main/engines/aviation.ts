/**
 * @file src/electron/main/engines/aviation.ts — Module src/electron/main/engines/aviation.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Local Aviation Planner Engine.
 */

import { AirfieldRecord, RadioChannel } from "../../shared/types";
import { AirportsProvider } from "../providers/airports";

/**
 * Data contract and TypeScript shape for aviation plan result.
 */
export interface AviationPlanResult {
  airfields: Array<{ airfield: AirfieldRecord; distanceMiles: number }>;
  channels: RadioChannel[];
}

/**
 * Encapsulates aviation engine state, persistence, and domain operations.
 */
export class AviationEngine {
  private provider: AirportsProvider;

  constructor(provider = new AirportsProvider()) {
    this.provider = provider;
  }

  /**
   * Discovers.
   * @param centerLat — center lat input parameter.
   * @param centerLon — center lon input parameter.
   * @param radiusMiles — radius miles input parameter.
   */
  discover(centerLat: number, centerLon: number, radiusMiles = 35.0): AviationPlanResult {
    const matches = this.provider.findAirportsNear(centerLat, centerLon, radiusMiles);
    const channels = this.provider.convertToChannels(matches.map((m) => m.airfield));
    return { airfields: matches, channels };
  }
}
