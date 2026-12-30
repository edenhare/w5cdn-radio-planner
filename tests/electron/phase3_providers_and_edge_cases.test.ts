/**
 * @file tests/electron/phase3_providers_and_edge_cases.test.ts — Automated test suite (phase3_providers_and_edge_cases.test.ts).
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
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import { restoreConfigBackupZipBytes } from "../../src/electron/main/backup";
import { NameCondenser } from "../../src/electron/main/condenser";
import {
  CHIRP_ANALOG_COLUMNS,
  CHIRP_COLUMNS,
  exportChirpCsv,
  exportCodeplugCsv,
  exportCustomCpsCsv,
  exportGenericCsv,
  exportRtSystemsCsv,
} from "../../src/electron/main/exporters";
import { CallsignLookupService } from "../../src/electron/main/providers/callsignLookup";
import { GeocodingProvider } from "../../src/electron/main/providers/geocoding";
import { NwsAlertsService } from "../../src/electron/main/providers/nws";
import { RadioIdProvider } from "../../src/electron/main/providers/radioId";
import {
  RepeaterBookProvider,
  identifyStatesForRoute,
  parseRetryAfterMs,
} from "../../src/electron/main/providers/repeaterbook";
import { ApiRouter } from "../../src/electron/main/router";
import {
  isNewerVersion,
  parseSemver,
  parseSha256Sums,
  selectReleaseAsset,
  validateDownloadUrl,
  verifySha256,
} from "../../src/electron/main/updater";
import { startTestServer } from "../../src/electron/main/testServer";
import { WebWorkspace } from "../../src/electron/main/workspace";
import {
  channelBand,
  channelIsSimplex,
  cleanFreqDisplay,
  sanitizeChannelsForRadio,
  sanitizeHttpUrl,
} from "../../src/electron/shared/sanitize";
import { normalizeUserPreferences } from "../../src/electron/shared/yamlDiagnostics";

describe("Phase 3: Online Providers (Mocked Fetch), Session Persistence & Router Edge Cases", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("handles CallsignLookupService QRZ XML auth, single-pass entity decoding, XXE guard, and Callook fallback", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");

    // 1. QRZ auth + lookup
    fetchMock
      .mockResolvedValueOnce(
        new Response("<QRZDatabase><Session><Key>abc123</Key></Session></QRZDatabase>", { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          "<QRZDatabase><Callsign><call>W5CDN</call><fname>Eden &amp; Friends</fname><name>Hare</name><addr2>Tyler</addr2><state>TX</state><grid>EM22</grid><lat>32.35</lat><lon>-95.30</lon><class>E</class></Callsign></QRZDatabase>",
          { status: 200 },
        ),
      );

    const svc = new CallsignLookupService("W5CDN", "pass123");
    const res = await svc.lookup("w5cdn");
    expect(res).not.toBeNull();
    expect(res!.callsign).toBe("W5CDN");
    expect(res!.name).toBe("Eden & Friends Hare");
    expect(res!.source).toBe("QRZ");

    // 2. XXE rejection returns null safely
    fetchMock.mockResolvedValueOnce(
      new Response('<!DOCTYPE foo [<!ENTITY xxe "bad">]><QRZDatabase><Session><Key>k</Key></Session></QRZDatabase>', {
        status: 200,
      }),
    );
    const xxeTest = await new CallsignLookupService("u", "p").testQrzLogin();
    expect(xxeTest.ok).toBe(false);
    expect(xxeTest.message).toContain("DOCTYPE");

    // 3. Callook fallback when no QRZ credentials
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "VALID",
          current: { callsign: "W1AW", operClass: "CLUB" },
          name: "ARRL HQ",
          address: { line2: "Newington, CT 06111" },
          location: { latitude: "41.714", longitude: "-72.727", gridsquare: "FN31pr" },
        }),
        { status: 200 },
      ),
    );
    const callook = await new CallsignLookupService().lookup("W1AW");
    expect(callook).not.toBeNull();
    expect(callook!.source).toBe("Callook.info");
    expect(callook!.city).toBe("Newington");
    expect(callook!.state).toBe("CT");
  });

  it("handles NwsAlertsService online alerts, empty states, and offline mode", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          features: [
            {
              id: "nws-1",
              properties: {
                event: "Severe Thunderstorm Watch",
                severity: "Severe",
                headline: "Severe Thunderstorm Watch in effect",
                areaDesc: "Smith County, TX",
                effective: "2026-11-24T12:00:00Z",
                expires: "2026-11-24T20:00:00Z",
                description: "Damaging winds possible.",
                instruction: "Move indoors.",
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const nws = new NwsAlertsService(false);
    const active = await nws.getAlertsForStates(["tx", "TX"]);
    expect(active.online).toBe(true);
    expect(active.count).toBe(1);
    expect(active.alerts[0].event).toBe("Severe Thunderstorm Watch");
    expect(active.briefing_text).toContain("SEVERE");

    const empty = await nws.getAlertsForStates([]);
    expect(empty.count).toBe(0);

    const offline = await new NwsAlertsService(true).getAlertsForStates(["TX"]);
    expect(offline.online).toBe(false);
  });

  it("handles RadioIdProvider, GeocodingProvider online paths, and RepeaterBook disk cache", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");

    // RadioID lookup
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [{ callsign: "W5CDN", id: 3148001, fname: "Eden", surname: "Hare", city: "Tyler", state: "TX", country: "US" }],
        }),
        { status: 200 },
      ),
    );
    const rid = await new RadioIdProvider(false).lookupCallsign("W5CDN");
    expect(rid?.dmrId).toBe("3148001");

    // Geocoding direct coords + Nominatim + reverse + IP
    const geo = new GeocodingProvider(false);
    expect(await geo.geocode("32.35, -95.30")).toEqual([32.35, -95.3]);

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([{ lat: "30.2672", lon: "-97.7431" }]), { status: 200 }));
    expect(await geo.geocode("Obscure Hamlet, TX")).toEqual([30.2672, -97.7431]);

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ address: { city: "Tyler", state: "Texas" } }), { status: 200 }),
    );
    expect(await geo.reverseGeocode(32.35, -95.3)).toBe("Tyler, Texas");

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "success", city: "Tyler", region: "TX", lat: 32.35, lon: -95.3 }), {
        status: 200,
      }),
    );
    const ipLoc = await geo.geolocateByIp();
    expect(ipLoc?.label).toBe("Tyler, TX");

    // RepeaterBook live download -> cache write -> listCachedStateFiles
    const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "rp_cache_"));
    try {
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [
              {
                Frequency: "147.2000",
                "Input Freq": "147.8000",
                Callsign: "W5ETX",
                "Nearest City": "Tyler",
                State: "TX",
                Lat: "32.35",
                Long: "-95.30",
                PL: "136.5",
                "FM Analog": "Yes",
                DMR: "No",
                "DMR Color Code": "",
                "D-Star": "No",
                Use: "OPEN",
              },
              {
                Frequency: "442.7500",
                "Input Freq": "447.7500",
                Callsign: "W5ETX",
                "Nearest City": "Tyler",
                State: "TX",
                Lat: "32.35",
                Long: "-95.30",
                DMR: "No",
                "DMR Color Code": null,
                "D-Star": "Yes",
                "FM Analog": "No",
                Use: "OPEN",
              },
            ],
          }),
          { status: 200 },
        ),
      );
      const rb = new RepeaterBookProvider({ cacheDir: tmpCache, apiKey: "test-key", offlineOnly: false });
      expect(rb.hasApiKey()).toBe(true);
      const live = await rb.getRepeatersForStates(["TX"], { allowedUse: ["OPEN"], includeGmrs: false });
      expect(live.sources).toContain("live:TX");
      expect(live.channels.length).toBe(2);
      const fmLive = live.channels.find((c) => c.rxFreq === 147.2);
      expect(fmLive?.mode).toBe("FM");
      expect(fmLive?.colorCode).toBeNull();
      const dstarLive = live.channels.find((c) => c.mode === "DV");
      expect(dstarLive).toBeDefined();
      expect(dstarLive?.urcall).toBe("CQCQCQ");
      expect(dstarLive?.rpt1Call).toBe("W5ETX  B");
      expect(dstarLive?.rpt2Call).toBe("W5ETX  G");
      expect(dstarLive?.dvCode).toBe(0);
      expect(dstarLive?.toneMode).toBe("None");
      const cachedFiles = rb.listCachedStateFiles();
      expect(cachedFiles.length).toBe(1);
      expect(cachedFiles[0].state).toBe("TX");

      // Test RepeaterBook API key verification (empty key, valid key, 401 rejected key) and second hit from fresh disk cache
      const cachedHit = await rb.getRepeatersForStates(["TX"], { allowedUse: ["OPEN"], includeGmrs: true });
      expect(cachedHit.sources).toContain("cache:TX");
      expect(cachedHit.channels.length).toBeGreaterThan(1);

      // Verify US -> Canada route prioritization, HTTP 429 retry/backoff, inter-request pacing, and CA08/CA13 URLs
      const caRouteStates = identifyStatesForRoute(
        [
          [42.3314, -83.0458], // Detroit, MI
          [42.9837, -81.2496], // London, ON
          [45.4215, -75.6972], // Ottawa, ON
        ],
        25,
        ["Detroit, MI", "London, ON", "Ottawa, ON"],
      );
      expect(caRouteStates.slice(0, 2)).toEqual(["MI", "ON"]);
      expect(caRouteStates).toContain("QC");

      expect(parseRetryAfterMs("3")).toBe(3000);
      expect(parseRetryAfterMs("0")).toBe(250);
      expect(parseRetryAfterMs("999")).toBe(30000);
      expect(parseRetryAfterMs("")).toBeNull();

      const sleepCalls: number[] = [];
      const pacedRb = new RepeaterBookProvider({
        cacheDir: tmpCache,
        apiKey: "test-key",
        offlineOnly: false,
        requestDelayMs: 1200,
        retryBaseDelayMs: 500,
        maxRetries: 2,
        sleep: async (ms: number) => {
          sleepCalls.push(ms);
        },
      });
      // First state (ON) hits HTTP 429 with Retry-After: 2 then succeeds; second state (NT) triggers 1200ms pacing and queries CA13
      fetchMock
        .mockResolvedValueOnce(
          new Response("Rate limit exceeded", { status: 429, headers: { "Retry-After": "2" } }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              results: [
                {
                  Frequency: "146.9400",
                  "Input Freq": "146.3400",
                  Callsign: "VE3TWO",
                  "Nearest City": "Ottawa",
                  State: "Ontario",
                  Lat: "45.4215",
                  Long: "-75.6972",
                  PL: "100.0",
                  Use: "OPEN",
                },
              ],
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              results: [
                {
                  Frequency: "146.9400",
                  "Input Freq": "146.3400",
                  Callsign: "VE8YK",
                  "Nearest City": "Yellowknife",
                  State: "Northwest Territories",
                  Lat: "62.4540",
                  Long: "-114.3718",
                  PL: "100.0",
                  Use: "OPEN",
                },
              ],
            }),
            { status: 200 },
          ),
        );

      const caRes = await pacedRb.getRepeatersForStates(["TX", "ON", "NT"], {
        allowedUse: ["OPEN"],
        includeGmrs: false,
      });
      expect(caRes.sources).toEqual(["cache:TX", "live:ON", "live:NT"]);
      expect(caRes.channels.some((c) => c.callsign === "VE3TWO" && c.city === "Ottawa")).toBe(true);
      expect(caRes.channels.some((c) => c.callsign === "VE8YK" && c.city === "Yellowknife")).toBe(true);
      // Verify Retry-After (2000ms) for 429 on ON and polite pacing (1200ms) before NT (zero delay for cache:TX)
      expect(sleepCalls).toEqual([2000, 1200]);
      const recentUrls = fetchMock.mock.calls.slice(-3).map((call) => String(call[0]));
      expect(recentUrls[0]).toContain("state_id=CA08&country=Canada");
      expect(recentUrls[1]).toContain("state_id=CA08&country=Canada");
      expect(recentUrls[2]).toContain("state_id=CA13&country=Canada");

      expect((await rb.testApiKey("")).ok).toBe(false);
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ results: [{ Frequency: "146.9400", Callsign: "W3DEL" }] }), { status: 200 }),
      );
      const validKeyTest = await rb.testApiKey("valid-rb-token", "CustomApp/1.0 (ham@example.org)");
      expect(validKeyTest.ok).toBe(true);
      expect(validKeyTest.count).toBe(1);
      expect(validKeyTest.userAgent).toBe("CustomApp/1.0 (ham@example.org)");
      const lastValidInit = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]?.[1] as {
        headers?: Record<string, string>;
      };
      expect(lastValidInit?.headers?.["User-Agent"]).toBe("CustomApp/1.0 (ham@example.org)");
      expect(lastValidInit?.headers?.["X-RB-App-Token"]).toBe("valid-rb-token");

      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: false, error_code: "ua_mismatch", message: "User-Agent does not match registered app." }),
          { status: 401, statusText: "Unauthorized" },
        ),
      );
      const uaMismatchTest = await rb.testApiKey("rbuapp_12345");
      expect(uaMismatchTest.ok).toBe(false);
      expect(uaMismatchTest.httpStatus).toBe(401);
      expect(uaMismatchTest.errorCode).toBe("ua_mismatch");
      expect(uaMismatchTest.message).toContain("401");
      expect(uaMismatchTest.message).toContain("ua_mismatch");
      expect(uaMismatchTest.userAgent).toBe("RepeaterBook Python Client/0.6.0 (+micael@jarniac.dev)");
      expect(uaMismatchTest.message).toContain("User-Agent does not match registered app.");
      expect(uaMismatchTest.message).toContain("Sent User-Agent:");

      fetchMock.mockResolvedValueOnce(
        new Response("<html><head><title>403 Forbidden</title></head><body>Blocked</body></html>", { status: 403 }),
      );
      const html403Test = await rb.testApiKey("blocked-rb-token");
      expect(html403Test.ok).toBe(false);
      expect(html403Test.message).toContain("403 Forbidden");

      fetchMock.mockResolvedValueOnce(
        new Response("", { status: 401, headers: { "WWW-Authenticate": 'Token realm="RepeaterBook"' } }),
      );
      const wwwAuthTest = await rb.testApiKey("empty-body-token");
      expect(wwwAuthTest.ok).toBe(false);
      expect(wwwAuthTest.message).toContain("WWW-Authenticate");

      fetchMock.mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));
      const badKeyTest = await rb.testApiKey("invalid-rb-token");
      expect(badKeyTest.ok).toBe(false);
      expect(badKeyTest.message).toContain("401");
      expect(badKeyTest.message).toContain("Unauthorized");

      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error_code: "rate_limited", message: "Too many requests" }), { status: 429 }),
      );
      const rateLimitTest = await rb.testApiKey("valid-rb-token");
      expect(rateLimitTest.ok).toBe(false);
      expect(rateLimitTest.httpStatus).toBe(429);
      expect(rateLimitTest.message).toContain("rate_limited");
    } finally {
      fs.rmSync(tmpCache, { recursive: true, force: true });
    }
  });

  it("persists and reloads session.json and exercises all remaining ApiRouter endpoints", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp_full_"));
    try {
      const ws1 = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router = new ApiRouter(ws1, "0.2.0");

      const call = async (method: string, pathname: string, body?: unknown, query?: Record<string, string>) => {
        const res = await router.handle({
          method,
          pathname,
          query: new URLSearchParams(query ?? {}),
          bodyText: body !== undefined ? JSON.stringify(body) : undefined,
        });
        return { status: res.status, data: JSON.parse(String(res.body)) as Record<string, unknown> };
      };

      // Generate plan (saves session.json)
      const gen = await call("POST", "/api/plan/generate", {
        mode: "ROUTE_CORRIDOR",
        waypoints: ["Tyler, TX", "Shreveport, LA"],
        radio_id: "btech_dmr6x2",
      });
      expect(gen.status).toBe(200);

      // Reload persisted session into a fresh WebWorkspace instance
      const ws2 = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: true, offlineOnly: true });
      expect(ws2.session.codeplug).not.toBeNull();
      expect(ws2.session.codeplug!.channels.length).toBeGreaterThan(0);

      // Naming previews for both Corridor and Aviation modes
      const prev1 = await call("GET", "/api/radios/baofeng_5rm/naming-previews", undefined, { mode: "ROUTE_CORRIDOR" });
      expect(prev1.status).toBe(200);
      const prev2 = await call("GET", "/api/radios/baofeng_5rm/naming-previews", undefined, { mode: "AVIATION_PLANNER" });
      expect(prev2.status).toBe(200);

      // Save & delete custom radio via form API
      const saveRad = await call("POST", "/api/radios", {
        id: "icom_id52",
        brand: "Icom",
        model: "ID-52A",
        maxChannels: 500,
        maxNameLength: 16,
        supportedBands: ["2m", "70cm", "Airband", "WX"],
        supportedModes: ["FM", "AM"],
      });
      expect(saveRad.status).toBe(200);
      expect((await call("DELETE", "/api/radios/icom_id52")).status).toBe(200);

      // Save, import CSV, import YAML, and delete custom template
      const saveTpl = await call("POST", "/api/templates", {
        id: "club_nets",
        name: "Club Nets",
        tagText: "CLUB",
        channels: [
          { name: "Club 2m", rxFreq: 147.2, offsetDir: "+", offset: 0.6, mode: "FM", power: "High", toneMode: "Tone", toneVal: "136.5" },
          { name: "Club DCS", rxFreq: 444.5, offsetDir: "+", offset: 5.0, mode: "FM", power: "Mid", toneMode: "DCS", toneVal: "023" },
        ],
      });
      expect(saveTpl.status).toBe(200);
      const impCsv = await call("POST", "/api/templates/import", {
        id: "csv_tpl",
        name: "CSV Imported",
        filename: "sample.csv",
        content: "Name,RX Frequency,TX Frequency,Mode,Power,Comment\nSimplex1,146.520,146.520,FM,High,Test\n",
      });
      expect(impCsv.status).toBe(200);
      expect((await call("DELETE", "/api/templates/calling_channels")).status).toBe(200);
      expect((await call("DELETE", "/api/templates/club_nets")).status).toBe(200);

      // Upload recipe YAML
      const upRec = await call("POST", "/api/recipes/upload", {
        filename: "uploaded.yaml",
        yaml_text: "mode: PROXIMITY_SEARCH\nname: Uploaded Dallas\nproximity:\n  center_location: Dallas, TX\n  radius_miles: 30\n",
      });
      expect(upRec.status).toBe(200);

      // Expand DMR, geolocate reverse, nws alerts, update check, client unload
      expect((await call("POST", "/api/codeplug/expand-dmr")).status).toBe(200);
      expect((await call("GET", "/api/geolocate", undefined, { lat: "32.35", lon: "-95.30" })).status).toBe(200);
      expect((await call("GET", "/api/geolocate")).status).toBe(200);
      expect((await call("GET", "/api/nws/plan-alerts", undefined, { states: "TX" })).status).toBe(200);
      expect((await call("GET", "/api/nws/plan-alerts")).status).toBe(200);
      expect((await call("GET", "/api/update/check")).status).toBe(200);
      expect((await call("POST", "/api/client/unload")).status).toBe(200);
      expect((await call("GET", "/api/suite/apps")).status).toBe(200);
      expect((await call("POST", "/api/suite/launch", { app_id: "NotInstalled" })).status).toBe(400);
      expect((await call("POST", "/api/workspace/reload")).status).toBe(200);

      // Preferences PUT with tokens, clear flags, panel layout, and lookups
      const putPrefs = await call("PUT", "/api/preferences", {
        callsign: "W5CDN",
        operatorName: "Eden Hare",
        operatorQth: "Tyler, TX",
        homeGrid: "EM22",
        homeCounty: "Smith",
        homeState: "TX",
        lookupCacheTtlDays: 45,
        defaultCorridorWidthMiles: 30,
        defaultProximityRadiusMiles: 40,
        defaultDmrTalkgroups: "3100,3148",
        defaultExportsDir: tmpDir,
        primaryDmrId: "3148001",
        defaultRadioId: "baofeng_5rm",
        channelNamingFormat: "CALL_FIRST",
        distanceUnit: "MILES",
        repeaterMaxAgeDays: 30,
        webPort: 8765,
        colorTheme: "amber-crt",
        fontFamily: "system",
        monoFont: "jetbrains",
        uiFontSize: 14,
        lcdFontSize: 16,
        panelLayout: { map: { zone: "top", order: 1 } },
        repeaterBookApiKey: "rb-token",
        radioIdUsername: "W5CDN",
        radioIdApiKey: "rid-token",
        brandMeisterApiKey: "bm-jwt-token",
        tgifApiKey: "tgif-bearer-token",
        qrzUsername: "W5CDN",
        qrzPassword: "secret",
      });
      expect(putPrefs.status).toBe(200);

      const clearPrefs = await call("PUT", "/api/preferences", {
        clearRepeaterBookApiKey: true,
        clearRadioIdApiKey: true,
        clearBrandMeisterApiKey: true,
        clearTgifApiKey: true,
        clearQrzPassword: true,
      });
      expect(clearPrefs.status).toBe(200);
      expect((await call("GET", "/api/preferences")).status).toBe(200);
      expect((await call("GET", "/api/lookup/W5CDN")).status).toBe(200);
      expect((await call("POST", "/api/preferences/test-qrz", {})).status).toBe(200);
      expect((await call("POST", "/api/preferences/test-repeaterbook", {})).status).toBe(200);

      // Proximity & Aviation plan generation, channel edit, delete, undo, Net Logger preset, report, and CSV exports
      expect(
        (
          await call("POST", "/api/plan/generate", {
            mode: "PROXIMITY_SEARCH",
            center_location: "Tyler, TX",
            radius_miles: 35,
            radio_id: "baofeng_5rm",
          })
        ).status
      ).toBe(200);

      expect(
        (
          await call("POST", "/api/plan/generate", {
            mode: "AVIATION_PLANNER",
            center_location: "Tyler, TX",
            radius_miles: 45,
            radio_id: "baofeng_5rm",
          })
        ).status
      ).toBe(200);

      expect((await call("GET", "/api/codeplug/channels/1/net-logger-preset")).status).toBe(200);
      expect(
        (
          await call("PATCH", "/api/codeplug/channels/1", {
            name: "TYR TWR",
            rx_freq: 120.1,
            offset_dir: "off",
            offset: 0,
            mode: "AM",
            power: "High",
            tone_mode: "None",
            comment: "Tower",
          })
        ).status
      ).toBe(200);
      expect((await call("POST", "/api/codeplug/delete-channels", { slots: [1] })).status).toBe(200);
      expect((await call("POST", "/api/codeplug/undo-delete")).status).toBe(200);
      expect((await call("GET", "/api/codeplug/report")).status).toBe(200);

      for (const fmt of ["CHIRP", "RT_SYSTEMS", "GENERIC_CSV", "VENDOR_CPS"]) {
        const expRes = await router.handle({
          method: "POST",
          pathname: "/api/codeplug/export",
          query: new URLSearchParams(),
          bodyText: JSON.stringify({ programmer_type: fmt, filename: `test_${fmt}.csv` }),
        });
        expect(expRes.status).toBe(200);
      }

      // Recipes save, get, export, delete & Net Logger template import
      const saveRec = await call("POST", "/api/recipes/save", { name: "Tyler Aviation Plan", description: "E2E recipe" });
      expect(saveRec.status).toBe(200);
      const recFile = String(saveRec.data.filename);
      expect((await call("GET", `/api/recipes/${encodeURIComponent(recFile)}`)).status).toBe(200);
      expect(
        (
          await router.handle({
            method: "GET",
            pathname: `/api/recipes/${encodeURIComponent(recFile)}/export`,
            query: new URLSearchParams(),
          })
        ).status
      ).toBe(200);
      expect((await call("DELETE", `/api/recipes/${encodeURIComponent(recFile)}`)).status).toBe(200);

      expect(
        (
          await call("POST", "/api/templates/import-net-logger", {
            id: "nl_presets",
            name: "Net Logger Presets",
            json_text: JSON.stringify([{ net_type: "Skywarn", frequency: "146.940", mode: "FM", tone: "136.5" }]),
          })
        ).status
      ).toBe(200);
      expect(
        (
          await router.handle({
            method: "GET",
            pathname: "/api/templates/nl_presets/export",
            query: new URLSearchParams(),
          })
        ).status
      ).toBe(200);

      // Custom radio with full CIR columnMappings + export
      const saveCustomRadio = await call("POST", "/api/radios", {
        id: "custom_cir_rig",
        brand: "Custom",
        model: "CIR-100",
        maxChannels: 200,
        maxNameLength: 12,
        programmerType: "VENDOR_CPS",
        supportedBands: ["2m", "70cm", "WX"],
        supportedModes: ["FM", "DMR"],
        columnMappings: [
          { header: "Ch", source: "number" },
          { header: "Name", source: "name" },
          { header: "RX", source: "rxFreq", decimals: 4 },
          { header: "TX", source: "txFreq", decimals: 4 },
          { header: "Off", source: "offset", decimals: 3 },
          { header: "Dir", source: "offsetDir" },
          { header: "Mode", source: "mode", valueMap: { FM: "FM-Wide" } },
          { header: "Type", source: "channelType" },
          { header: "Pwr", source: "power" },
          { header: "TMode", source: "toneMode" },
          { header: "TXTone", source: "txTone" },
          { header: "RXTone", source: "rxTone" },
          { header: "StaticCol", source: "static", defaultValue: "YES" },
        ],
      });
      expect(saveCustomRadio.status).toBe(200);
      expect(
        (
          await router.handle({
            method: "GET",
            pathname: "/api/radios/custom_cir_rig/export",
            query: new URLSearchParams(),
          })
        ).status
      ).toBe(200);

      // Backup ZIP export and restore roundtrip
      const bakExp = await router.handle({
        method: "GET",
        pathname: "/api/backup/export",
        query: new URLSearchParams({ include_tokens: "true" }),
      });
      expect(bakExp.status).toBe(200);
      const bakRestore = await router.handle({
        method: "POST",
        pathname: "/api/backup/restore",
        query: new URLSearchParams(),
        bodyBuffer: Buffer.isBuffer(bakExp.body) ? bakExp.body : Buffer.from(String(bakExp.body)),
      });
      expect(bakRestore.status).toBe(200);

      // Backup restore negative guards (empty buffer, invalid zip, zip-slip traversal, no restorable files, invalid YAML)
      await expect(restoreConfigBackupZipBytes(ws1, Buffer.alloc(0))).rejects.toThrow("Empty backup");
      await expect(restoreConfigBackupZipBytes(ws1, Buffer.from("not-a-zip"))).rejects.toThrow("not a valid ZIP");

      const traversalZip = await new JSZip().file("../evil.yaml", "a: 1\n").generateAsync({ type: "nodebuffer" });
      await expect(restoreConfigBackupZipBytes(ws1, traversalZip)).rejects.toThrow("unsafe path");

      const noFilesZip = await new JSZip().file("manifest.json", "{}").generateAsync({ type: "nodebuffer" });
      await expect(restoreConfigBackupZipBytes(ws1, noFilesZip)).rejects.toThrow("no restorable");

      const badYamlZip = await new JSZip()
        .file("preferences.yaml", ":\n  - [unclosed")
        .generateAsync({ type: "nodebuffer" });
      await expect(restoreConfigBackupZipBytes(ws1, badYamlZip)).rejects.toThrow("Invalid YAML");

      expect((await call("GET", "/api/does-not-exist")).status).toBe(404);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verifies dual-mode self-updater asset selection, SHA-256 verification, pre-update backup, and /api/update/apply", async () => {
    expect(parseSemver("v0.2.1")).toEqual([0, 2, 1]);
    expect(isNewerVersion("v0.2.1", "0.2.0")).toBe(true);
    expect(isNewerVersion("v0.2.0", "0.2.0")).toBe(false);
    expect(() => validateDownloadUrl("https://evil.example.com/setup.exe")).toThrow();
    expect(validateDownloadUrl("https://github.com/edenhare/w5cdn-radio-planner/releases/download/v0.2.1/SHA256SUMS.txt")).toContain(
      "https://github.com/",
    );

    const sampleAssets = [
      {
        name: "W5CDN.RadioPlanner.Setup.0.2.1.exe",
        browser_download_url:
          "https://github.com/edenhare/w5cdn-radio-planner/releases/download/v0.2.1/W5CDN.RadioPlanner.Setup.0.2.1.exe",
      },
      {
        name: "W5CDN.RadioPlanner-0.2.1.AppImage",
        browser_download_url:
          "https://github.com/edenhare/w5cdn-radio-planner/releases/download/v0.2.1/W5CDN.RadioPlanner-0.2.1.AppImage",
      },
      {
        name: "SHA256SUMS.txt",
        browser_download_url:
          "https://github.com/edenhare/w5cdn-radio-planner/releases/download/v0.2.1/SHA256SUMS.txt",
      },
    ];

    const winSel = selectReleaseAsset(sampleAssets, "win32");
    expect(winSel.asset?.name).toBe("W5CDN.RadioPlanner.Setup.0.2.1.exe");
    expect(winSel.checksum?.name).toBe("SHA256SUMS.txt");

    const linSel = selectReleaseAsset(sampleAssets, "linux");
    expect(linSel.asset?.name).toBe("W5CDN.RadioPlanner-0.2.1.AppImage");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp-updater-"));
    try {
      const dummyPayload = Buffer.from("FAKE_INSTALLER_BINARY_PAYLOAD_0.2.1", "utf-8");
      const dummyHash = crypto.createHash("sha256").update(dummyPayload).digest("hex");
      const sumsText = [
        `${dummyHash}  W5CDN.RadioPlanner.Setup.0.2.1.exe`,
        `${dummyHash}  W5CDN.RadioPlanner-0.2.1.AppImage`,
      ].join("\n");
      const parsedSums = parseSha256Sums(sumsText);
      expect(parsedSums["W5CDN.RadioPlanner.Setup.0.2.1.exe"]).toBe(dummyHash);

      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const router = new ApiRouter(ws, "0.2.0");
      router.updateFetchFn = async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("/releases/latest")) {
          return new Response(
            JSON.stringify({
              tag_name: "v0.2.1",
              name: "W5CDN RadioPlanner v0.2.1",
              html_url: "https://github.com/edenhare/w5cdn-radio-planner/releases/tag/v0.2.1",
              body: "### Changes\n- Self-updater & UI fixes",
              assets: sampleAssets,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("SHA256SUMS.txt")) {
          return new Response(sumsText, { status: 200 });
        }
        return new Response(dummyPayload, { status: 200 });
      };

      const prevMode = process.env.RADIOPLANNER_INSTALL_MODE;
      process.env.RADIOPLANNER_INSTALL_MODE = "standalone";
      try {
        const chkRes = await router.handle({
          method: "GET",
          pathname: "/api/update/check",
          query: new URLSearchParams(),
        });
        expect(chkRes.status).toBe(200);
        const chkData = JSON.parse(String(chkRes.body)) as Record<string, unknown>;
        expect(chkData.update_available).toBe(true);
        expect(chkData.can_self_update).toBe(true);
        expect(chkData.latest_version).toBe("0.2.1");

        const applyRes = await router.handle({
          method: "POST",
          pathname: "/api/update/apply",
          query: new URLSearchParams(),
        });
        expect(applyRes.status).toBe(200);
        const applyData = JSON.parse(String(applyRes.body)) as Record<string, unknown>;
        expect(applyData.ok).toBe(true);
        expect(applyData.backup_created).toBe(true);
        expect(fs.existsSync(path.join(tmpDir, "radioplanner.pre_update.bak"))).toBe(true);
        const stagedInstaller = String(applyData.installer_path);
        expect(verifySha256(stagedInstaller, dummyHash)).toBe(true);
      } finally {
        if (prevMode === undefined) delete process.env.RADIOPLANNER_INSTALL_MODE;
        else process.env.RADIOPLANNER_INSTALL_MODE = prevMode;
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("caches GitHub Releases ETag (If-None-Match / 304 Not Modified) and persists updateCheckIntervalHours preference", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp_update_etag_"));
    try {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const router = new ApiRouter(ws, "0.8.11");

      // 1. Default updateCheckIntervalHours is 4; PUT /api/preferences persists 0 (manual) and 12 (hours)
      const prefGet0 = await router.handle({ method: "GET", pathname: "/api/preferences", query: new URLSearchParams() });
      expect(prefGet0.status).toBe(200);
      expect(JSON.parse(String(prefGet0.body)).preferences.updateCheckIntervalHours).toBe(4);

      const prefPutManual = await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ updateCheckIntervalHours: 0 }),
      });
      expect(prefPutManual.status).toBe(200);
      expect(JSON.parse(String(prefPutManual.body)).preferences.updateCheckIntervalHours).toBe(0);

      // Verify reload from preferences.yaml preserves 0 (manual only)
      const wsReload = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      expect(wsReload.prefsMgr.preferences.updateCheckIntervalHours).toBe(0);

      const prefPut12 = await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ updateCheckIntervalHours: 12 }),
      });
      expect(prefPut12.status).toBe(200);
      expect(JSON.parse(String(prefPut12.body)).preferences.updateCheckIntervalHours).toBe(12);

      // Out-of-range / invalid values are safely ignored by PUT /api/preferences and defaulted by normalizeUserPreferences
      for (const badVal of [-5, 999, "bad"]) {
        const badRes = await router.handle({
          method: "PUT",
          pathname: "/api/preferences",
          query: new URLSearchParams(),
          bodyText: JSON.stringify({ updateCheckIntervalHours: badVal }),
        });
        expect(badRes.status).toBe(200);
        expect(JSON.parse(String(badRes.body)).preferences.updateCheckIntervalHours).toBe(12);
      }
      expect(normalizeUserPreferences({ updateCheckIntervalHours: -1 }).updateCheckIntervalHours).toBe(4);
      expect(normalizeUserPreferences({ updateCheckIntervalHours: 500 }).updateCheckIntervalHours).toBe(4);
      expect(normalizeUserPreferences({ updateCheckIntervalHours: "not-a-number" }).updateCheckIntervalHours).toBe(4);
      expect(normalizeUserPreferences({ update_check_interval_hours: 24 }).updateCheckIntervalHours).toBe(24);

      // Shared W5CDN/data/shared/config.txt UPDATE_CHECK_INTERVAL_HOURS fallback on first run
      const suiteDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp_suite_upd_"));
      const prevSuiteDir = process.env.W5CDN_SUITE_DIR;
      try {
        const sharedDir = path.join(suiteDir, "data", "shared");
        const freshRpDir = path.join(suiteDir, "data", "RadioPlanner");
        fs.mkdirSync(sharedDir, { recursive: true });
        fs.writeFileSync(path.join(sharedDir, "config.txt"), "UPDATE_CHECK_INTERVAL_HOURS=24\n", "utf-8");
        process.env.W5CDN_SUITE_DIR = suiteDir;
        const wsFromShared = new WebWorkspace({ baseDir: freshRpDir, loadPersistedSession: false, offlineOnly: true });
        expect(wsFromShared.prefsMgr.preferences.updateCheckIntervalHours).toBe(24);
      } finally {
        if (prevSuiteDir === undefined) delete process.env.W5CDN_SUITE_DIR;
        else process.env.W5CDN_SUITE_DIR = prevSuiteDir;
        fs.rmSync(suiteDir, { recursive: true, force: true });
      }

      // 2. ETag conditional polling: 1st request 200+ETag, 2nd sends If-None-Match -> 304 cache hit, 3rd returns new release
      let callCount = 0;
      const seenIfNoneMatch: Array<string | null> = [];
      router.updateFetchFn = async (_input: string | URL | Request, init?: RequestInit) => {
        callCount += 1;
        const hdrs = new Headers(init?.headers);
        const inm = hdrs.get("If-None-Match");
        seenIfNoneMatch.push(inm);
        if (callCount === 1) {
          return new Response(
            JSON.stringify({
              tag_name: "v0.8.12",
              name: "W5CDN RadioPlanner v0.8.12",
              html_url: "https://github.com/edenhare/w5cdn-radio-planner/releases/tag/v0.8.12",
              body: "Release 0.8.12",
              assets: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json", ETag: '"etag-0812"' } },
          );
        }
        if (callCount === 2 && inm === '"etag-0812"') {
          return new Response(null, { status: 304, headers: { ETag: '"etag-0812"' } });
        }
        return new Response(
          JSON.stringify({
            tag_name: "v0.8.13",
            name: "W5CDN RadioPlanner v0.8.13",
            html_url: "https://github.com/edenhare/w5cdn-radio-planner/releases/tag/v0.8.13",
            body: "Release 0.8.13",
            assets: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json", ETag: '"etag-0813"' } },
        );
      };

      const r1 = JSON.parse(
        String((await router.handle({ method: "GET", pathname: "/api/update/check", query: new URLSearchParams() })).body),
      ) as Record<string, unknown>;
      expect(r1.latest_version).toBe("0.8.12");
      expect(r1.update_available).toBe(true);
      expect(r1.from_cache).toBe(false);
      expect(typeof r1.checked_at).toBe("string");

      const r2 = JSON.parse(
        String((await router.handle({ method: "GET", pathname: "/api/update/check", query: new URLSearchParams() })).body),
      ) as Record<string, unknown>;
      expect(r2.latest_version).toBe("0.8.12");
      expect(r2.update_available).toBe(true);
      expect(r2.from_cache).toBe(true);

      const r3 = JSON.parse(
        String((await router.handle({ method: "GET", pathname: "/api/update/check", query: new URLSearchParams() })).body),
      ) as Record<string, unknown>;
      expect(r3.latest_version).toBe("0.8.13");
      expect(r3.from_cache).toBe(false);

      expect(seenIfNoneMatch).toEqual([null, '"etag-0812"', '"etag-0812"']);

      // 3. Verify release changelog generator preserves detailed commit body bullets & compare link while filtering noise
      const changelogMod = (await import("../../scripts/generate-changelog.mjs")) as {
        formatReleaseNotes: (opts: {
          version: string;
          commits: Array<{ sha: string; subject: string; body: string }>;
          repo?: string;
          fromRef?: string;
          releaseDate?: string;
        }) => string;
      };
      const notes = changelogMod.formatReleaseNotes({
        version: "v0.8.12",
        repo: "edenhare/w5cdn-radio-planner",
        fromRef: "v0.8.11",
        releaseDate: "2026-12-30",
        commits: [
          {
            sha: "abc1234",
            subject: "feat(updater): add periodic auto-update checks and strip map auto-fit",
            body: [
              "Detailed release highlights:",
              "- Periodic GitHub Releases update checks with ETag 304 caching",
              "  and configurable check interval in Preferences -> Updates",
              "- Automatic Route Strip Map segment distance reduction so dense corridors fit on 1 printed page",
              "",
              "Also bumps project version to 0.8.12.",
              "## Verification",
              "- npm test 88/88",
              "Signed-off-by: Test <test@example.com>",
            ].join("\n"),
          },
          {
            sha: "def5678",
            subject: "chore(release): prepare v0.8.12",
            body: "",
          },
        ],
      });
      expect(notes).toContain("## v0.8.12 (2026-12-30)");
      expect(notes).toContain("### Features");
      expect(notes).toContain("  - Periodic GitHub Releases update checks with ETag 304 caching and configurable check interval in Preferences -> Updates");
      expect(notes).toContain("  - Automatic Route Strip Map segment distance reduction so dense corridors fit on 1 printed page");
      expect(notes).not.toContain("chore(release)");
      expect(notes).not.toContain("Also bumps project version");
      expect(notes).not.toContain("Signed-off-by");
      expect(notes).not.toContain("npm test 88/88");
      expect(notes).toContain("https://github.com/edenhare/w5cdn-radio-planner/compare/v0.8.11...v0.8.12");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("exercises all CIR exporters (CHIRP, RT Systems, Generic CSV, Custom CPS with all CIR source fields), condenser formats, and sanitize helpers", () => {
    const sampleSpec = {
      id: "cir_all_fields",
      brand: "TestBrand",
      model: "AllFields",
      description: "Full CIR exporter coverage spec",
      startChannel: 1,
      maxChannels: 128,
      maxNameLength: 10,
      programmerType: "VENDOR_CPS",
      allowDots: true,
      allowSpaces: true,
      allowedSpecialChars: " -_./#",
      supportedBands: ["2m", "70cm", "WX"],
      supportedModes: ["FM", "DMR"],
      columns: [],
      columnMappings: [
        { header: "Num", source: "number" as const },
        { header: "Name", source: "name" as const },
        { header: "RX", source: "rxFreq" as const, decimals: 5 },
        { header: "TX", source: "txFreq" as const, decimals: 5 },
        { header: "Off", source: "offset" as const, decimals: 3 },
        { header: "Dir", source: "offsetDir" as const },
        { header: "Mode", source: "mode" as const, valueMap: { fm: "FM_NARROW" } },
        { header: "Type", source: "channelType" as const },
        { header: "Power", source: "power" as const },
        { header: "TMode", source: "toneMode" as const },
        { header: "CTCSS", source: "ctcss" as const, defaultValue: "88.5" },
        { header: "RXCTCSS", source: "rxCtcss" as const },
        { header: "DCS", source: "dcs" as const },
        { header: "RXDCS", source: "rxDcs" as const },
        { header: "Pol", source: "dcsPolarity" as const },
        { header: "TXTone", source: "txTone" as const },
        { header: "RXTone", source: "rxTone" as const },
        { header: "BW", source: "bandwidth" as const },
        { header: "Call", source: "callsign" as const },
        { header: "City", source: "city" as const },
        { header: "State", source: "state" as const },
        { header: "Lat", source: "lat" as const, decimals: 4 },
        { header: "Lon", source: "lon" as const, decimals: 4 },
        { header: "CC", source: "colorCode" as const },
        { header: "TS", source: "timeSlot" as const },
        { header: "DMRID", source: "dmrId" as const },
        { header: "Contact", source: "contact" as const },
        { header: "Comment", source: "comment" as const },
        { header: "Static", source: "static" as const, defaultValue: "CONST" },
      ],
    };

    const channels = [
      {
        number: 1,
        name: "Tyler 146.94",
        rxFreq: 146.94,
        txFreq: 146.34,
        offset: 0.6,
        offsetDir: "-" as const,
        mode: "FM",
        power: "High" as const,
        toneMode: "TSQL" as const,
        ctcss: "136.5",
        rxCtcss: "136.5",
        dcs: "None",
        rxDcs: "None",
        dcsPolarity: "NN",
        bandwidth: "25KHz",
        callsign: "W5ETX",
        city: "Tyler",
        state: "TX",
        lat: 32.3513,
        lon: -95.3011,
        colorCode: null,
        timeSlot: null,
        dmrId: null,
        contact: null,
        specialType: "REPEATERS",
        comment: "Skywarn Primary",
      },
      {
        number: 2,
        name: "DMR Local",
        rxFreq: 444.5,
        txFreq: 449.5,
        offset: 5.0,
        offsetDir: "+" as const,
        mode: "DMR",
        power: "Mid" as const,
        toneMode: "DCS" as const,
        ctcss: "None",
        rxCtcss: "None",
        dcs: "023",
        rxDcs: "023",
        dcsPolarity: "RN",
        bandwidth: "12.5KHz",
        callsign: "W5CDN",
        city: "Dallas",
        state: "TX",
        lat: null,
        lon: null,
        colorCode: 1,
        timeSlot: 2,
        dmrId: "3148",
        contact: "Texas Statewide",
        specialType: "REPEATERS",
        comment: "DMR TG 3148",
      },
    ];

    expect(exportChirpCsv(channels, sampleSpec)).toContain("146.940000");
    expect(exportRtSystemsCsv(channels, sampleSpec)).toContain("146.94000");
    expect(exportGenericCsv(channels, sampleSpec)).toContain("Tyler");
    expect(exportCustomCpsCsv(channels, sampleSpec)).toContain("FM_NARROW");
    expect(exportCodeplugCsv(channels, sampleSpec, "GENERIC")).toContain("Channel Number");
    expect(exportCodeplugCsv(channels, sampleSpec, "VENDOR_CPS")).toContain("CONST");

    for (const fmt of ["STANDARD", "CITY_FREQ", "CALLSIGN_FREQ", "CALLSIGN", "CITY"]) {
      const condensed = NameCondenser.condenseChannel(channels[0], sampleSpec, fmt);
      expect(condensed.length).toBeGreaterThan(0);
      expect(condensed.length).toBeLessThanOrEqual(sampleSpec.maxNameLength);
    }
    const avChannel = {
      ...channels[0],
      name: "KTYR TWR",
      callsign: "KTYR",
      city: "Tyler",
      specialType: "AVIATION",
    };
    for (const fmt of ["CITY_TYPE", "IDENT_FREQ", "TYPE_FREQ", "IDENT_ONLY", "STANDARD"]) {
      const condensed = NameCondenser.condenseChannel(avChannel, sampleSpec, fmt);
      expect(condensed.length).toBeGreaterThan(0);
    }

    const tightSpec = {
      ...sampleSpec,
      maxNameLength: 8,
      allowDots: false,
      allowSpaces: false,
      allowedSpecialChars: "-_",
    };
    expect(NameCondenser.condense("NORTHWEST COUNTY EMERGENCY REPEATER", tightSpec)).toBe("NWCNTYEM");
    expect(NameCondenser.condense("Northwest County Sheriff", tightSpec)).toBe("NwCntySo");
    expect(NameCondenser.condense("northwest fire department", tightSpec)).toBe("nwfddept");
    expect(NameCondenser.condense("Tyler 146.940", tightSpec)).toBe("Tyler694");
    expect(NameCondenser.applyHardwareCharRules("A@B$C%D", tightSpec)).toBe("A-B-C-D");
    expect(NameCondenser.applyHardwareCharRules("@@@", { ...tightSpec, allowedSpecialChars: "" })).toBe("CH");

    expect(sanitizeHttpUrl("https://w5cdn.org/plan")).toBe("https://w5cdn.org/plan");
    expect(sanitizeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeHttpUrl("")).toBeNull();
    expect(sanitizeHttpUrl(null)).toBeNull();
    expect(cleanFreqDisplay(146.94)).toBe("146.94000");
    expect(cleanFreqDisplay(Number.NaN)).toBe("0.00000");
    expect(channelIsSimplex({ rxFreq: 146.52, txFreq: 146.52, offsetDir: "off" })).toBe(true);
    for (const [f, b] of [
      [162.55, "WX"],
      [121.5, "Airband"],
      [29.6, "10m"],
      [52.525, "6m"],
      [146.52, "2m"],
      [223.5, "1.25m"],
      [446.0, "70cm"],
      [462.675, "GMRS"],
      [902.0, "Other"],
    ] as const) {
      expect(channelBand(f)).toBe(b);
    }

    expect(sanitizeChannelsForRadio(channels, null).channels).toHaveLength(2);
    const filtered = sanitizeChannelsForRadio(
      [
        ...channels,
        { ...channels[0], name: "6m Call", rxFreq: 52.525, txFreq: 52.525 },
        { ...channels[0], name: "Air Call", rxFreq: 146.52, mode: "P25" },
      ],
      { ...sampleSpec, maxChannels: 1, supportedBands: ["2m"], supportedModes: ["FM"] }
    );
    expect(filtered.channels).toHaveLength(1);
    expect(filtered.droppedCount).toBe(3);
    expect(filtered.truncatedCount).toBe(0);
  });

  it("serves static assets, CSV/YAML/ZIP downloads, favicon fallback, and 404s via startTestServer", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp_test_srv_"));
    const srv = await startTestServer({ baseDir: tmpDir, offlineOnly: true });
    try {
      const htmlRes = await fetch(`${srv.url}/`);
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get("content-type")).toContain("text/html");

      const jsRes = await fetch(`${srv.url}/static/app.js`);
      expect(jsRes.status).toBe(200);
      expect(jsRes.headers.get("content-type")).toContain("application/javascript");

      const favRes = await fetch(`${srv.url}/favicon.ico`);
      expect(favRes.status).toBe(200);

      const missingStatic = await fetch(`${srv.url}/does_not_exist.png`);
      expect(missingStatic.status).toBe(404);

      const genRes = await fetch(`${srv.url}/api/plan/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "PROXIMITY_SEARCH",
          center_location: "Tyler, TX",
          radius_miles: 25,
          radio_id: "baofeng_5rm",
        }),
      });
      expect(genRes.status).toBe(200);

      const csvRes = await fetch(`${srv.url}/api/codeplug/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ programmer_type: "CHIRP", filename: "srv.csv" }),
      });
      expect(csvRes.status).toBe(200);
      expect(csvRes.headers.get("content-type")).toContain("text/csv");

      const yamlRes = await fetch(`${srv.url}/api/radios/baofeng_5rm/export`);
      expect(yamlRes.status).toBe(200);
      expect(yamlRes.headers.get("content-type")).toContain("application/x-yaml");

      const zipRes = await fetch(`${srv.url}/api/backup/export`);
      expect(zipRes.status).toBe(200);
      expect(zipRes.headers.get("content-type")).toContain("application/zip");
    } finally {
      await srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("exports device-specific vs generic CHIRP CSVs and respects preferences + per-export override", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp_chirp_modes_"));
    try {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const baofengSpec = ws.radioMgr.getRadio("baofeng_5rm");
      const ic9700Spec = ws.radioMgr.getRadio("icom_ic9700");
      expect(baofengSpec?.chirp).toBeDefined();
      expect(ic9700Spec?.chirp).toBeDefined();

      const sampleChannels: RadioChannel[] = [
        {
          number: 1,
          name: "2m Rptr",
          rxFreq: 146.94,
          txFreq: 146.34,
          offset: 0.6,
          offsetDir: "-",
          toneMode: "TSQL",
          ctcss: "110.9",
          rxCtcss: "136.5",
          dcs: "023",
          rxDcs: "023",
          dcsPolarity: "NN",
          mode: "FM",
          power: "High",
          bandwidth: "25KHz",
          comment: "Split CTCSS repeater",
        },
        {
          number: 2,
          name: "GMRS 8",
          rxFreq: 467.5625,
          txFreq: 467.5625,
          offset: 0,
          offsetDir: "off",
          toneMode: "None",
          ctcss: "None",
          dcs: "023",
          dcsPolarity: "NN",
          mode: "FM",
          power: "Low",
          bandwidth: "12.5KHz",
          comment: "Narrowband FRS/GMRS",
        },
        {
          number: 3,
          name: "WX 1",
          rxFreq: 162.55,
          txFreq: 162.55,
          offset: 0,
          offsetDir: "off",
          toneMode: "None",
          ctcss: "None",
          dcs: "023",
          dcsPolarity: "NN",
          mode: "FM",
          power: "Mid",
          specialType: "WX",
          comment: "NOAA Weather",
        },
        {
          number: 4,
          name: "Cross Sat",
          rxFreq: 435.3,
          txFreq: 145.95,
          offset: 289.35,
          offsetDir: "-",
          toneMode: "Tone",
          ctcss: "67.0",
          dcs: "023",
          dcsPolarity: "NN",
          mode: "FM",
          power: "High",
          comment: "Cross-band satellite",
        },
        {
          number: 5,
          name: "23cm DV",
          rxFreq: 1291.0,
          txFreq: 1271.0,
          offset: 20.0,
          offsetDir: "-",
          toneMode: "None",
          ctcss: "None",
          dcs: "023",
          dcsPolarity: "NN",
          mode: "DV",
          power: "Mid",
          urcall: "CQCQCQ",
          rpt1Call: "W5CDN  A",
          rpt2Call: "W5CDN  G",
          dvCode: 0,
          comment: "23cm D-STAR",
        },
      ];

      // 1. Baofeng 5RM DEVICE_SPECIFIC: 17 cols (no D-STAR), 8.0W/4.0W/1.0W, per-band TStep, WX Duplex=off, NFM, Cross tone
      const bfSpecific = exportChirpCsv(sampleChannels, baofengSpec!, { chirpMode: "DEVICE_SPECIFIC" });
      const bfSpecRows = bfSpecific.split(/\r?\n/).filter(Boolean).map((r) => r.split(","));
      expect(bfSpecRows[0]).toEqual([...CHIRP_ANALOG_COLUMNS]);
      expect(bfSpecRows[0]).toHaveLength(17);
      // Row 1: 2m repeater with split TX/RX CTCSS -> Cross / Tone->Tone, 5.00 step, 8.0W
      expect(bfSpecRows[1][5]).toBe("Cross");
      expect(bfSpecRows[1][6]).toBe("110.9");
      expect(bfSpecRows[1][7]).toBe("136.5");
      expect(bfSpecRows[1][11]).toBe("Tone->Tone");
      expect(bfSpecRows[1][13]).toBe("5.00");
      expect(bfSpecRows[1][15]).toBe("8.0W");
      // Row 2: Narrowband GMRS -> NFM, 12.50 step, 1.0W
      expect(bfSpecRows[2][12]).toBe("NFM");
      expect(bfSpecRows[2][13]).toBe("12.50");
      expect(bfSpecRows[2][15]).toBe("1.0W");
      // Row 3: NOAA WX -> Duplex=off, 25.00 step, 4.0W
      expect(bfSpecRows[3][3]).toBe("off");
      expect(bfSpecRows[3][13]).toBe("25.00");
      expect(bfSpecRows[3][15]).toBe("4.0W");
      // Row 4: Cross-band on Baofeng 5RM (supportsOddSplit: true) -> Duplex=split, Offset=145.950000
      expect(bfSpecRows[4][3]).toBe("split");
      expect(bfSpecRows[4][4]).toBe("145.950000");

      // 2. Baofeng 5RM GENERIC: 21 cols, 50W/25W/5.0W, TStep=5.00, no Duplex=off, no NFM coercion
      const bfGeneric = exportChirpCsv(sampleChannels, baofengSpec!, { chirpMode: "GENERIC" });
      const bfGenRows = bfGeneric.split(/\r?\n/).filter(Boolean).map((r) => r.split(","));
      expect(bfGenRows[0]).toEqual([...CHIRP_COLUMNS]);
      expect(bfGenRows[0]).toHaveLength(21);
      expect(bfGenRows[1][5]).toBe("TSQL");
      expect(bfGenRows[1][13]).toBe("5.00");
      expect(bfGenRows[1][15]).toBe("50W");
      expect(bfGenRows[2][12]).toBe("FM");
      expect(bfGenRows[2][15]).toBe("5.0W");
      expect(bfGenRows[3][3]).toBe("");
      expect(bfGenRows[3][15]).toBe("25W");

      // 3. Icom IC-9700 DEVICE_SPECIFIC: keeps 21 cols (D-STAR), 100W/50W/10W, 23cm TStep=25.00, rxOnlyDuplexOff=false
      const icSpecific = exportChirpCsv(sampleChannels, ic9700Spec!, { chirpMode: "DEVICE_SPECIFIC" });
      const icRows = icSpecific.split(/\r?\n/).filter(Boolean).map((r) => r.split(","));
      expect(icRows[0]).toEqual([...CHIRP_COLUMNS]);
      expect(icRows[0]).toHaveLength(21);
      expect(icRows[1][15]).toBe("100W");
      expect(icRows[3][3]).toBe("");
      expect(icRows[5][12]).toBe("DV");
      expect(icRows[5][13]).toBe("25.00");
      expect(icRows[5][15]).toBe("50W");
      expect(icRows[5][17]).toBe("CQCQCQ");

      // 4. Router preference persistence & per-export chirp_mode override
      const router = new ApiRouter(ws, "0.8.5");
      const genRes = await router.handle({
        method: "POST",
        pathname: "/api/plan/generate",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          mode: "PROXIMITY_SEARCH",
          center_location: "Tyler, TX",
          radius_miles: 25,
          radio_id: "baofeng_5rm",
        }),
      });
      expect(genRes.status).toBe(200);

      // Default preference is DEVICE_SPECIFIC -> 17 columns for baofeng_5rm
      const expDefault = await router.handle({
        method: "POST",
        pathname: "/api/codeplug/export",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ programmer_type: "CHIRP", filename: "default.csv" }),
      });
      expect(expDefault.status).toBe(200);
      expect(String(expDefault.body).split(/\r?\n/)[0].split(",")).toHaveLength(17);

      // Per-request override to GENERIC -> 21 columns
      const expGenericOverride = await router.handle({
        method: "POST",
        pathname: "/api/codeplug/export",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ programmer_type: "CHIRP", filename: "generic.csv", chirp_mode: "GENERIC" }),
      });
      expect(expGenericOverride.status).toBe(200);
      expect(String(expGenericOverride.body).split(/\r?\n/)[0].split(",")).toHaveLength(21);

      // Save preference to GENERIC and verify default export uses GENERIC (21 cols)
      const prefRes = await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ chirpExportMode: "GENERIC" }),
      });
      expect(prefRes.status).toBe(200);
      const prefData = JSON.parse(String(prefRes.body)) as Record<string, Record<string, unknown>>;
      expect(prefData.preferences.chirpExportMode).toBe("GENERIC");

      const expAfterPref = await router.handle({
        method: "POST",
        pathname: "/api/codeplug/export",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ programmer_type: "CHIRP", filename: "after_pref.csv" }),
      });
      expect(expAfterPref.status).toBe(200);
      expect(String(expAfterPref.body).split(/\r?\n/)[0].split(",")).toHaveLength(21);

      // Verify editing/saving a radio via API preserves its chirp profile
      const saveRadioRes = await router.handle({
        method: "POST",
        pathname: "/api/radios",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          id: "baofeng_5rm",
          brand: "Baofeng",
          model: "5RM (Modified)",
          maxChannels: 999,
          maxNameLength: 12,
          programmerType: "CHIRP",
          supportedBands: ["2m", "70cm", "WX"],
          supportedModes: ["FM", "AM"],
        }),
      });
      expect(saveRadioRes.status).toBe(200);
      expect(ws.radioMgr.getRadio("baofeng_5rm")?.chirp?.powerLevels?.High).toBe("8.0W");

      // Verify panelLayout persists zoneSizes, order, and sizeRatio and resets them cleanly when nulled
      const dockSaveRes = await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          panelLayout: {
            builder: { visible: true, position: "left", order: 0, sizeRatio: null },
            map: { visible: true, position: "right", order: 1, sizeRatio: 1.75 },
            summary: { visible: true, position: "right", order: 0, sizeRatio: 0.75 },
            footer: { visible: true },
            zoneSizes: { left: 380, right: 410 },
          },
        }),
      });
      expect(dockSaveRes.status).toBe(200);
      const savedDock = (JSON.parse(String(dockSaveRes.body)) as Record<string, Record<string, unknown>>).preferences
        .panel_layout as Record<string, unknown>;
      expect(savedDock.zoneSizes).toEqual({ left: 380, right: 410 });
      expect(savedDock.summary).toEqual({ visible: true, position: "right", order: 0, sizeRatio: 0.75 });
      expect(savedDock.map).toEqual({ visible: true, position: "right", order: 1, sizeRatio: 1.75 });

      const dockResetRes = await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          panelLayout: {
            builder: { visible: true, position: "left", order: null, sizeRatio: null },
            map: { visible: true, position: "right", order: null, sizeRatio: null },
            summary: { visible: true, position: "right", order: null, sizeRatio: null },
            footer: { visible: true },
            zoneSizes: null,
          },
        }),
      });
      expect(dockResetRes.status).toBe(200);
      const resetDock = (JSON.parse(String(dockResetRes.body)) as Record<string, Record<string, unknown>>).preferences
        .panel_layout as Record<string, unknown>;
      expect(resetDock.zoneSizes).toBeUndefined();
      expect(resetDock.map).toEqual({ visible: true, position: "right" });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
