/**
 * National Weather Service (NWS) Active Weather Alerts Provider.
 * Delegates to shared `NwsWeatherService` in `w5cdn-suite-core`.
 */

import { NwsWeatherService, type NwsAlertItem, type NwsStatesAlertsResponse } from "w5cdn-suite-core";

export type { NwsAlertItem };
export type NwsAlertsResponse = NwsStatesAlertsResponse;

export class NwsAlertsService {
  private readonly svc: NwsWeatherService;

  constructor(offlineOnly = false) {
    this.svc = new NwsWeatherService((input, init) => globalThis.fetch(input, init), {
      offlineOnly,
      userAgent: "(W5CDN-RadioPlanner/0.3.2, amateur-radio-codeplug-studio)",
    });
  }

  async getAlertsForStates(states: string[]): Promise<NwsAlertsResponse> {
    return this.svc.getAlertsForStates(states);
  }
}
