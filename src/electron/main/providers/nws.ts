/**
 * @file src/electron/main/providers/nws.ts — Module src/electron/main/providers/nws.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * National Weather Service (NWS) Active Weather Alerts Provider.
 * Delegates to shared `NwsWeatherService` in `w5cdn-suite-core`.
 */

import { NwsWeatherService, type NwsAlertItem, type NwsStatesAlertsResponse } from "w5cdn-suite-core";

export type { NwsAlertItem };
/**
 * Data contract and TypeScript shape for NWS alerts response.
 */
export type NwsAlertsResponse = NwsStatesAlertsResponse;

/**
 * Encapsulates NWS alerts service state, persistence, and domain operations.
 */
export class NwsAlertsService {
  private readonly svc: NwsWeatherService;

  constructor(offlineOnly = false) {
    this.svc = new NwsWeatherService((input, init) => globalThis.fetch(input, init), {
      offlineOnly,
      userAgent: "(W5CDN-RadioPlanner/0.3.2, amateur-radio-codeplug-studio)",
    });
  }

  /**
   * Gets alerts for states asynchronously.
   * @param states — states input parameter.
   */
  async getAlertsForStates(states: string[]): Promise<NwsAlertsResponse> {
    return this.svc.getAlertsForStates(states);
  }
}
