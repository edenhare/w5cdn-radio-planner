/**
 * @file tests/electron/phase2_router_and_services.test.ts — Automated test suite (phase2_router_and_services.test.ts).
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
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiRouter } from "../../src/electron/main/router";
import { startTestServer } from "../../src/electron/main/testServer";
import { WebWorkspace } from "../../src/electron/main/workspace";

describe("Phase 2: ApiRouter Full Parity, Hand-Edit YAML & Backup/Restore", () => {
  let tmpDir: string;
  let workspace: WebWorkspace;
  let router: ApiRouter;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp_router_test_"));
    workspace = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
    router = new ApiRouter(workspace, "0.2.0");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function apiJson(
    method: string,
    pathname: string,
    body?: unknown,
    query?: Record<string, string>,
  ): Promise<{ status: number; data: Record<string, unknown> }> {
    const qs = new URLSearchParams(query ?? {});
    const res = await router.handle({
      method,
      pathname,
      query: qs,
      bodyText: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: JSON.parse(String(res.body)) as Record<string, unknown> };
  }

  it("bootstraps /api/config and updates /api/preferences + tokens", async () => {
    const cfg = await apiJson("GET", "/api/config");
    expect(cfg.status).toBe(200);
    expect(cfg.data.app_title).toBe("W5CDN RadioPlanner");
    expect(Array.isArray(cfg.data.radios)).toBe(true);
    expect((cfg.data.radios as unknown[]).length).toBeGreaterThanOrEqual(8);
    expect((cfg.data.templates as unknown[]).length).toBeGreaterThanOrEqual(4);

    const longBmJwt = `eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.${"a".repeat(320)}.sig_bm_v2`;
    const upd = await apiJson("PUT", "/api/preferences", {
      callsign: "w5cdn",
      operatorName: "Eden",
      colorTheme: "amber-crt",
      uiFontSize: 16,
      repeaterBookApiKey: "secret-rb-token",
      repeaterBookUserAgent: "MyHamApp/1.0 (w5cdn@example.org)",
      brandMeisterApiKey: longBmJwt,
      tgifApiKey: "secret-tgif-bearer-token",
      qrzUsername: "W5CDN",
      qrzPassword: "qrz-secret-password",
    });
    expect(upd.status).toBe(200);
    const prefs = upd.data.preferences as Record<string, unknown>;
    expect(prefs.callsign).toBe("W5CDN");
    expect(prefs.theme).toBe("amber-crt");
    expect(prefs.repeaterBookApiKeySet).toBe(true);
    expect(prefs.repeaterBookUserAgent).toBe("MyHamApp/1.0 (w5cdn@example.org)");
    expect(prefs.brandMeisterApiKeySet).toBe(true);
    expect(prefs.tgifApiKeySet).toBe(true);
    expect(prefs.brandMeisterApiKey).toBeUndefined();
    expect(prefs.tgifApiKey).toBeUndefined();
    expect(prefs.qrzConfigured).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, "preferences.yaml"))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, "tokens"))).toBe(true);
    expect(workspace.prefsMgr.getEffectiveTokens().brandMeisterApiKey).toBe(longBmJwt);
    expect(workspace.prefsMgr.getEffectiveTokens().tgifApiKey).toBe("secret-tgif-bearer-token");

    // Reload from disk and verify BM & TGIF keys persist intact (including >256-char JWT)
    workspace.reloadAll();
    expect(workspace.prefsMgr.getEffectiveTokens().brandMeisterApiKey).toBe(longBmJwt);
    expect(workspace.prefsMgr.getEffectiveTokens().tgifApiKey).toBe("secret-tgif-bearer-token");

    // Clear BM and TGIF keys individually
    const cleared = await apiJson("PUT", "/api/preferences", {
      clearBrandMeisterApiKey: true,
      clearTgifApiKey: true,
    });
    expect(cleared.status).toBe(200);
    const clearedPrefs = cleared.data.preferences as Record<string, unknown>;
    expect(clearedPrefs.brandMeisterApiKeySet).toBe(false);
    expect(clearedPrefs.tgifApiKeySet).toBe(false);
    expect(workspace.prefsMgr.getEffectiveTokens().brandMeisterApiKey).toBeNull();
    expect(workspace.prefsMgr.getEffectiveTokens().tgifApiKey).toBeNull();

    const testRb = await apiJson("POST", "/api/preferences/test-repeaterbook", {});
    expect(testRb.status).toBe(200);
    expect(testRb.data.ok).toBe(true);
    expect(testRb.data.userAgent).toBe("MyHamApp/1.0 (w5cdn@example.org)");
  });

  it("generates Route Corridor, Proximity, and Aviation plans + edits, deletes, undoes, reports & exports CSV", async () => {
    // 1. Route Corridor
    const route = await apiJson("POST", "/api/plan/generate", {
      mode: "ROUTE_CORRIDOR",
      waypoints: ["Tyler, TX", "Shreveport, LA"],
      corridor_width: 25,
      radio_id: "baofeng_5rm",
    });
    expect(route.status).toBe(200);
    expect(route.data.active).toBe(true);
    const cp = route.data.codeplug as { total_channels: number; channels: Array<{ number: number; name: string }> };
    expect(cp.total_channels).toBeGreaterThan(5);
    const routeMapChannels = (route.data.map_data as { channels: Array<{ band: string; lat: number; lon: number }> })
      .channels;
    expect(routeMapChannels.some((mc) => mc.band === "2m")).toBe(true);
    expect(routeMapChannels.some((mc) => mc.band === "70cm")).toBe(true);
    expect(routeMapChannels.some((mc) => mc.band === "WX" && mc.lat !== null && mc.lon !== null)).toBe(true);

    // Retarget radio live
    const retarget = await apiJson("POST", "/api/codeplug/update", {
      radio_id: "btech_dmr6x2",
      naming_format: "CALLSIGN_FREQ",
      radio_changed: true,
    });
    expect(retarget.status).toBe(200);

    // Inline channel edit
    const editRes = await apiJson("PATCH", "/api/codeplug/channels/1", {
      name: "CUSTOM1",
      rxFreq: 146.52,
      offsetDir: "off",
      toneMode: "Tone",
      ctcss: "100.0",
    });
    expect(editRes.status).toBe(200);
    const editedCh = (editRes.data.codeplug as { channels: Array<{ name: string }> }).channels[0];
    expect(editedCh.name).toBe("CUSTOM1");

    // Net Logger preset JSON for slot 1
    const presetRes = await apiJson("GET", "/api/codeplug/channels/1/net-logger-preset");
    expect(presetRes.status).toBe(200);
    expect((presetRes.data.preset as { frequency: string }).frequency).toBe("146.5200 MHz");

    // Delete channel & undo
    const countBefore = (editRes.data.codeplug as { total_channels: number }).total_channels;
    const delRes = await apiJson("POST", "/api/codeplug/delete-channels", { slots: [1] });
    expect(delRes.status).toBe(200);
    expect((delRes.data.codeplug as { total_channels: number }).total_channels).toBe(countBefore - 1);

    const undoRes = await apiJson("POST", "/api/codeplug/undo-delete");
    expect(undoRes.status).toBe(200);
    expect((undoRes.data.codeplug as { total_channels: number }).total_channels).toBe(countBefore);

    // Channel listing & compact Pocket Reference Card report + CSV export
    const report = await apiJson("GET", "/api/codeplug/report");
    expect(report.status).toBe(200);
    const fullText = String(report.data.text);
    const pocketText = String(report.data.pocket_text);
    expect(fullText).toContain("RADIOPLANNER CODEPLUG REFERENCE CARD");
    expect(fullText).toContain("RX (MHz)");
    expect(String(report.data.filename)).toContain("_channel_listing.txt");
    expect(pocketText).toContain("RADIOPLANNER CODEPLUG REFERENCE CARD");
    expect(pocketText).toContain("Target Radio:");
    expect(pocketText).toContain("Generated:");
    expect(pocketText).toContain("Operator:");
    expect(pocketText).toContain("CH  NAME");
    expect(pocketText).toContain("LOCATION");
    expect(pocketText).not.toContain("RX (MHz)");
    expect(pocketText).not.toContain("TONE");
    expect(String(report.data.pocket_filename)).toContain("_pocket_card.txt");

    const csvRes = await router.handle({
      method: "POST",
      pathname: "/api/codeplug/export",
      query: new URLSearchParams(),
      bodyText: JSON.stringify({ programmer_type: "CHIRP", filename: "test_route.csv" }),
    });
    expect(csvRes.status).toBe(200);
    expect(String(csvRes.body)).toContain("Location,Name,Frequency");

    // Verify built-in Baofeng DM-32UV custom CPS profile and 40-column VENDOR_CPS export
    expect(workspace.radioMgr.hasRadio("baofeng_dm32uv")).toBe(true);
    const dm32Spec = workspace.radioMgr.getRadio("baofeng_dm32uv");
    expect(dm32Spec.programmerType).toBe("VENDOR_CPS");
    expect(dm32Spec.columnMappings?.length).toBe(40);
    for (const colMap of dm32Spec.columnMappings ?? []) {
      expect(colMap.valueMap).toBeDefined();
      expect(Object.keys(colMap.valueMap ?? {}).length).toBeGreaterThan(0);
    }
    await apiJson("POST", "/api/codeplug/update", { radio_id: "baofeng_dm32uv", radio_changed: true });
    const dm32Exp = await router.handle({
      method: "POST",
      pathname: "/api/codeplug/export",
      query: new URLSearchParams(),
      bodyText: JSON.stringify({ programmer_type: "VENDOR_CPS", filename: "dm32uv.csv" }),
    });
    expect(dm32Exp.status).toBe(200);
    const dm32Header = String(dm32Exp.body).trim().split("\n")[0];
    expect(dm32Header).toContain("No.,Channel Name,Channel Type,RX Frequency[MHz],TX Frequency[MHz],Power,Band Width");
    expect(dm32Header).toContain("TX Contact,RX Group List,Color Code,Time Slot");

    // Verify unified Icom IC-9700 hardware profile (including 23cm band support & legacy alias resolution)
    expect(workspace.radioMgr.hasRadio("icom_ic9700")).toBe(true);
    expect(workspace.radioMgr.hasRadio("icom_ic9700_chirp")).toBe(true);
    expect(workspace.radioMgr.listRadios().map((r) => r.id)).not.toContain("icom_ic9700_chirp");
    const ic9700RtSpec = workspace.radioMgr.getRadio("icom_ic9700");
    const ic9700AliasSpec = workspace.radioMgr.getRadio("icom_ic9700_chirp");
    expect(ic9700AliasSpec.id).toBe("icom_ic9700");
    expect(ic9700RtSpec.model).toBe("IC-9700");
    expect(ic9700RtSpec.maxNameLength).toBe(16);
    expect(ic9700RtSpec.supportedBands).toEqual(["2m", "70cm", "23cm"]);
    expect(ic9700RtSpec.bandMemoryBanks).toEqual({ "2m": 99, "70cm": 99, "23cm": 99 });

    await apiJson("POST", "/api/codeplug/update", { radio_id: "icom_ic9700", radio_changed: true });
    // Edit slot #1 to D-STAR (DV) mode with a comma in Comment and verify WCS-9700 exact headers,
    // comma-safe comment sanitization, and per-band CSV export
    const dstarEdit = await apiJson("PATCH", "/api/codeplug/channels/1", {
      callsign: "W5ETX",
      rxFreq: 444.125,
      offsetDir: "+",
      offset: 5.0,
      mode: "DV",
      comment: "W5ETX - Tyler, Texas",
    });
    expect(dstarEdit.status).toBe(200);
    const dstarCh = ((dstarEdit.data.codeplug as { channels: Array<Record<string, unknown>> }).channels)[0];
    expect(dstarCh.mode).toBe("DV");
    expect(dstarCh.urcall).toBe("CQCQCQ");
    expect(dstarCh.rpt1Call).toBe("W5ETX  B");
    expect(dstarCh.rpt2Call).toBe("W5ETX  G");
    expect(dstarCh.dvCode).toBe(0);

    const ic9700RtExp = await router.handle({
      method: "POST",
      pathname: "/api/codeplug/export",
      query: new URLSearchParams(),
      bodyText: JSON.stringify({ programmer_type: "RT_SYSTEMS", filename: "ic9700_rt.csv" }),
    });
    expect(ic9700RtExp.status).toBe(200);
    const ic9700RtBody = String(ic9700RtExp.body);
    expect(ic9700RtBody.split("\n")[0]).toBe(
      "Channel Number,Receive Frequency,Transmit Frequency,Offset Frequency,Offset Direction,Operating Mode,Data Mode,Filter,Name,Tone Mode,CTCSS,Rx CTCSS,DCS,DCS Polarity,Scan Select,Digital Squelch,Digital Code,Your Callsign,Rpt-1 CallSign,Rpt-2 CallSign,Comment,Bank",
    );
    expect(ic9700RtBody).toContain(",Off,0,CQCQCQ,W5ETX  B,W5ETX  G,W5ETX - Tyler Texas");
    expect(ic9700RtBody).not.toContain('"W5ETX - Tyler, Texas"');
    expect(ic9700RtBody).toContain("1294.50000");

    const ic9700ByBand = await apiJson("POST", "/api/codeplug/export-by-band", {
      programmer_type: "RT_SYSTEMS",
      filename: "ic9700_rt.csv",
    });
    expect(ic9700ByBand.status).toBe(200);
    const bandFiles = ic9700ByBand.data.files as Array<{
      band: string;
      filename: string;
      channelCount: number;
      maxChannels: number;
      csvContent: string;
    }>;
    expect(bandFiles.map((f) => f.band)).toEqual(["2m", "70cm", "23cm"]);
    expect(bandFiles.map((f) => f.filename)).toEqual([
      "ic9700_rt-2m_144MHz.csv",
      "ic9700_rt-70cm_430MHz.csv",
      "ic9700_rt-23cm_1200MHz.csv",
    ]);
    for (const bf of bandFiles) {
      expect(bf.maxChannels).toBe(99);
      const dataLines = bf.csvContent.trim().split("\n").slice(1);
      expect(dataLines.length).toBe(bf.channelCount);
      expect(dataLines[0].startsWith("1,")).toBe(true);
    }

    // Update D-STAR preferences, verify 8-char URCALL alignment preservation, and expand D-STAR presets
    const dstarPrefSave = await apiJson("PUT", "/api/preferences", {
      defaultDstarUrcall: "CQCQCQ",
      defaultDstarRpt2Mode: "LOCAL",
      defaultDstarDigitalSquelch: "Code",
      defaultDstarDvCode: 17,
      defaultDstarPresets: "Use Reflector=CQCQCQ,Info=       I,Unlink=       U,REF030C=REF030CL",
    });
    expect(dstarPrefSave.status).toBe(200);
    const savedPrefs = dstarPrefSave.data.preferences as Record<string, unknown>;
    expect(savedPrefs.defaultDstarRpt2Mode).toBe("LOCAL");
    expect(savedPrefs.defaultDstarDigitalSquelch).toBe("Code");
    expect(savedPrefs.defaultDstarDvCode).toBe(17);

    const dstarCmdEdit = await apiJson("PATCH", "/api/codeplug/channels/1", {
      urcall: "       I",
      dvSquelch: "Code",
      dvCode: 17,
    });
    expect(dstarCmdEdit.status).toBe(200);
    const cmdCh = ((dstarCmdEdit.data.codeplug as { channels: Array<Record<string, unknown>> }).channels)[0];
    expect(cmdCh.urcall).toBe("       I");
    expect(cmdCh.dvSquelch).toBe("Code");
    expect(cmdCh.dvCode).toBe(17);

    const expDstar = await apiJson("POST", "/api/codeplug/expand-dstar");
    expect(expDstar.status).toBe(200);
    const expChannels = (expDstar.data.codeplug as { channels: Array<Record<string, unknown>> }).channels;
    expect(expChannels.some((c) => c.urcall === "REF030CL")).toBe(true);
    expect(expChannels.some((c) => c.urcall === "       U")).toBe(true);

    // Restore default GATEWAY D-STAR prefs so subsequent assertions start clean
    await apiJson("PUT", "/api/preferences", {
      defaultDstarRpt2Mode: "GATEWAY",
      defaultDstarDigitalSquelch: "Off",
      defaultDstarDvCode: 0,
    });

    await apiJson("POST", "/api/codeplug/update", { radio_id: "icom_ic9700_chirp", radio_changed: true });
    await apiJson("PATCH", "/api/codeplug/channels/1", {
      callsign: "W5ETX",
      rxFreq: 444.125,
      offsetDir: "+",
      offset: 5.0,
      mode: "DV",
    });
    const ic9700Report = await apiJson("GET", "/api/codeplug/report");
    expect(String(ic9700Report.data.text)).toContain("W5ETX  B");
    const ic9700ChirpExp = await router.handle({
      method: "POST",
      pathname: "/api/codeplug/export",
      query: new URLSearchParams(),
      bodyText: JSON.stringify({ programmer_type: "CHIRP", filename: "ic9700_chirp.csv" }),
    });
    expect(ic9700ChirpExp.status).toBe(200);
    const ic9700ChirpBody = String(ic9700ChirpExp.body);
    expect(ic9700ChirpBody.split("\n")[0]).toContain("Location,Name,Frequency,Duplex,Offset");
    expect(ic9700ChirpBody).toContain("CQCQCQ,W5ETX  B,W5ETX  G,0");
    expect(ic9700ChirpBody).toContain("1294.500000");

    // Toggle Airband on Baofeng 5RM via /api/codeplug/update and verify AM mode couples automatically
    const airToggle = await apiJson("POST", "/api/codeplug/update", {
      radio_id: "baofeng_5rm",
      bands: ["2m", "70cm", "Airband", "WX"],
      modes: ["FM"],
      changed: { kind: "band", value: "Airband", checked: true },
    });
    expect(airToggle.status).toBe(200);
    const airTarget = (airToggle.data.recipe as { radio_target: { bands: string[]; modes: string[] } }).radio_target;
    expect(airTarget.bands).toContain("Airband");
    expect(airTarget.modes).toContain("AM");

    const amUntoggle = await apiJson("POST", "/api/codeplug/update", {
      radio_id: "baofeng_5rm",
      bands: airTarget.bands,
      modes: ["FM"],
      changed: { kind: "mode", value: "AM", checked: false },
    });
    expect(amUntoggle.status).toBe(200);
    const amOffTarget = (amUntoggle.data.recipe as { radio_target: { bands: string[]; modes: string[] } }).radio_target;
    expect(amOffTarget.bands).not.toContain("Airband");
    expect(amOffTarget.modes).not.toContain("AM");

    // Save custom radio with CPS columnMappings, target it, and export VENDOR_CPS CSV
    const cpsSave = await apiJson("POST", "/api/radios", {
      id: "custom_cps_rig",
      brand: "Custom",
      model: "CPS-100",
      maxChannels: 500,
      maxNameLength: 10,
      programmerType: "VENDOR_CPS",
      supportedBands: ["2m", "70cm", "WX"],
      supportedModes: ["FM"],
      columnMappings: [
        { header: "Slot", source: "number" },
        { header: "Ch Name", source: "name" },
        { header: "RX", source: "rxFreq" },
        { header: "PowerCode", source: "power", valueMap: { High: "HI", Low: "LO" } },
        { header: "Bank", source: "static", defaultValue: "TRAVEL" },
      ],
    });
    expect(cpsSave.status).toBe(200);
    await apiJson("POST", "/api/codeplug/update", { radio_id: "custom_cps_rig", radio_changed: true });
    const cpsExp = await router.handle({
      method: "POST",
      pathname: "/api/codeplug/export",
      query: new URLSearchParams(),
      bodyText: JSON.stringify({ programmer_type: "VENDOR_CPS", filename: "custom_cps.csv" }),
    });
    expect(cpsExp.status).toBe(200);
    expect(String(cpsExp.body).endsWith("\r\n")).toBe(true);
    const cpsFirstLines = String(cpsExp.body).trim().split(/\r?\n/);
    expect(cpsFirstLines[0]).toBe("Slot,Ch Name,RX,PowerCode,Bank");
    expect(cpsFirstLines[1]).toContain(",TRAVEL");
    await apiJson("DELETE", "/api/radios/custom_cps_rig");

    // 2. Proximity Search
    const prox = await apiJson("POST", "/api/plan/generate", {
      mode: "PROXIMITY_SEARCH",
      center_location: "Tyler, TX",
      radius_miles: 50,
      radio_id: "baofeng_5rm",
    });
    expect(prox.status).toBe(200);
    expect(Array.isArray((prox.data.map_data as { rings: unknown[] }).rings)).toBe(true);
    const savedPrefsAfterProx = await apiJson("GET", "/api/preferences");
    expect((savedPrefsAfterProx.data.preferences as { lastProximityLocation: string }).lastProximityLocation).toBe("Tyler, TX");

    // 3. Aviation Planner
    const air = await apiJson("POST", "/api/plan/generate", {
      mode: "AVIATION_PLANNER",
      center_location: "Tyler, TX",
      radius_miles: 50,
      radio_id: "baofeng_5rm",
    });
    expect(air.status).toBe(200);
    const airChannels = (air.data.codeplug as { total_channels: number; channels: Array<{ callsign: string; comment: string }> }).channels;
    expect(airChannels.length).toBeGreaterThan(0);
    expect(airChannels.some((c) => c.callsign === "KTYR" && c.comment.includes("Tyler Pounds Regional Airport") && c.comment.includes("ATIS"))).toBe(true);
    expect(airChannels.some((c) => c.callsign === "KTYR" && c.comment.includes("Tyler Pounds Regional Airport") && c.comment.includes("UNICOM"))).toBe(true);

    const airReport = await apiJson("GET", "/api/codeplug/report");
    expect(airReport.status).toBe(200);
    expect(String(airReport.data.text)).toContain("Tyler Pounds Regional Airport");
    expect(String(airReport.data.text)).toContain("UNICOM");
    expect(String(airReport.data.pocket_text)).toContain("Tyler Pounds Regional Airport");
    expect(String(airReport.data.pocket_text)).toContain("ATIS");
  });

  it("supports hand-editable YAML Export & Strictly Validated Import for Radios, Templates, and Recipes", async () => {
    // 1. Export radio YAML, hand-edit it, and re-import it
    const expRadio = await router.handle({
      method: "GET",
      pathname: "/api/radios/baofeng_5rm/export",
      query: new URLSearchParams(),
    });
    expect(expRadio.status).toBe(200);
    const radioYaml = String(expRadio.body);
    expect(radioYaml).toContain("id: baofeng_5rm");

    const handEditedRadioYaml = radioYaml
      .replace("id: baofeng_5rm", "id: custom_ft60r")
      .replace("brand: Baofeng", "brand: Yaesu")
      .replace("model: 5RM", "model: FT-60R");

    const impRadio = await apiJson("POST", "/api/radios/import", {
      filename: "custom_ft60r.yaml",
      yaml_text: handEditedRadioYaml,
    });
    expect(impRadio.status).toBe(200);
    expect(impRadio.data.imported).toBe(true);
    expect(workspace.radioMgr.hasRadio("custom_ft60r")).toBe(true);

    // Built-in radios can also be deleted and re-imported
    const delBuiltin = await apiJson("DELETE", "/api/radios/baofeng_uv21r");
    expect(delBuiltin.status).toBe(200);
    expect(workspace.radioMgr.hasRadio("baofeng_uv21r")).toBe(false);
    workspace.radioMgr.reload();
    expect(workspace.radioMgr.hasRadio("baofeng_uv21r")).toBe(false);

    // Invalid hand-edited radio YAML is rejected with clear 400 diagnostic
    const badRadio = await apiJson("POST", "/api/radios/import", {
      filename: "bad_radio.yaml",
      yaml_text: "id: bad slug!\nbrand: ''\nmaxChannels: -5\n",
    });
    expect(badRadio.status).toBe(400);
    expect(String(badRadio.data.detail)).toContain("schema validation");

    // 2. Export template YAML & import custom template (YAML + Net Logger JSON)
    const expTpl = await router.handle({
      method: "GET",
      pathname: "/api/templates/calling_channels/export",
      query: new URLSearchParams(),
    });
    expect(expTpl.status).toBe(200);
    expect(String(expTpl.body)).toContain("id: calling_channels");

    const impNetLog = await apiJson("POST", "/api/templates/import-net-logger", {
      id: "w5cdn_nets",
      name: "W5CDN Nets",
      tagText: "NETLOG",
      json_text: JSON.stringify({
        net_type_defaults: {
          "East TX ARES": { frequency: "147.200 MHz", tone_offset: "+0.600 MHz / PL 136.5", mode: "FM" },
        },
      }),
    });
    expect(impNetLog.status).toBe(200);
    expect(workspace.templateMgr.hasTemplate("w5cdn_nets")).toBe(true);

    // 3. Save, Export, Re-Upload, and Delete Recipe YAML
    await apiJson("POST", "/api/plan/generate", {
      mode: "ROUTE_CORRIDOR",
      waypoints: ["Tyler, TX", "Shreveport, LA"],
      radio_id: "baofeng_5rm",
    });
    const savedRec = await apiJson("POST", "/api/recipes/save", {
      name: "I20_EastTX_Trip",
      description: "Test corridor recipe",
    });
    expect(savedRec.status).toBe(200);
    const fname = String(savedRec.data.filename);

    const expRec = await router.handle({
      method: "GET",
      pathname: `/api/recipes/${encodeURIComponent(fname)}/export`,
      query: new URLSearchParams(),
    });
    expect(expRec.status).toBe(200);
    expect(String(expRec.body)).toContain("mode: ROUTE_CORRIDOR");

    const reloadRes = await apiJson("POST", "/api/workspace/reload");
    expect(reloadRes.status).toBe(200);
    expect(reloadRes.data.reloaded).toBe(true);

    const delRec = await apiJson("DELETE", `/api/recipes/${encodeURIComponent(fname)}`);
    expect(delRec.status).toBe(200);
  });

  it("creates and restores ZIP backups safely while rejecting Zip-Slip attacks", async () => {
    await apiJson("PUT", "/api/preferences", { callsign: "K5TEST" });

    const exp = await router.handle({
      method: "GET",
      pathname: "/api/backup/export",
      query: new URLSearchParams({ include_tokens: "false" }),
    });
    expect(exp.status).toBe(200);
    expect(Buffer.isBuffer(exp.body)).toBe(true);

    // Mutate preferences, then restore from ZIP
    await apiJson("PUT", "/api/preferences", { callsign: "N0TEMP" });
    const restoreRes = await router.handle({
      method: "POST",
      pathname: "/api/backup/restore",
      query: new URLSearchParams(),
      bodyBuffer: exp.body as Buffer,
    });
    expect(restoreRes.status).toBe(200);
    expect(workspace.prefsMgr.preferences.callsign).toBe("K5TEST");
    expect(fs.existsSync(path.join(tmpDir, "radioplanner.pre_restore.bak"))).toBe(true);

    // Zip-Slip rejection
    const evilZip = new JSZip();
    evilZip.file("../evil.yaml", "pwned: true\n");
    const evilBuf = await evilZip.generateAsync({ type: "nodebuffer" });
    const evilRes = await router.handle({
      method: "POST",
      pathname: "/api/backup/restore",
      query: new URLSearchParams(),
      bodyBuffer: evilBuf,
    });
    expect(evilRes.status).toBe(400);
    expect(String(evilRes.body)).toContain("unsafe path");
  });

  it("reconciles stale persisted session radio_spec and live radio edits so unsupported bands never leak", async () => {
    // 1. Generate an active plan on wouxun_kg_uv980p
    const gen = await apiJson("POST", "/api/plan/generate", {
      mode: "ROUTE_CORRIDOR",
      waypoints: ["Tyler, TX", "Shreveport, LA"],
      corridor_width: 25,
      radio_id: "wouxun_kg_uv980p",
    });
    expect(gen.status).toBe(200);
    const genSpec = gen.data.radio_spec as { supportedBands: string[] };
    expect(genSpec.supportedBands).not.toContain("GMRS");

    // 2. Simulate an older persisted session.json that still cached GMRS on wouxun_kg_uv980p
    const sessPath = path.join(tmpDir, "session.json");
    const persisted = JSON.parse(fs.readFileSync(sessPath, "utf-8")) as {
      radio_spec: { supportedBands: string[] };
      recipe: { radio_target: { bands: string[] }; sequence_order: string[] };
      codeplug: { channels: Array<Record<string, unknown>> };
    };
    persisted.radio_spec.supportedBands = ["10m", "6m", "2m", "70cm", "GMRS", "Airband", "WX"];
    persisted.recipe.radio_target.bands = ["10m", "6m", "GMRS"];
    persisted.recipe.sequence_order = ["TEMPLATE:gmrs_channels", ...persisted.recipe.sequence_order];
    persisted.codeplug.channels.push({
      number: 999,
      name: "GMRS 1",
      callsign: null,
      rxFreq: 462.5625,
      txFreq: 462.5625,
      offset: 0,
      offsetDir: "off",
      mode: "FM",
      power: "High",
      toneMode: "None",
      ctcss: "None",
      rxCtcss: "None",
      dcs: "None",
      rxDcs: "None",
      dcsPolarity: "NN",
      bandwidth: "25KHz",
      city: null,
      state: null,
      lat: null,
      lon: null,
      specialType: "GMRS",
      colorCode: null,
      timeSlot: null,
      dmrId: null,
      contact: null,
      comment: "[GMRS] Stale channel",
    });
    fs.writeFileSync(sessPath, JSON.stringify(persisted, null, 2), "utf-8");

    // 3. Reload into a fresh workspace + router: stale GMRS spec, bands, template, and channels are stripped
    const wsReloaded = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: true, offlineOnly: true });
    const routerReloaded = new ApiRouter(wsReloaded, "0.3.0");
    const cfgRes = await routerReloaded.handle({
      method: "GET",
      pathname: "/api/config",
      query: new URLSearchParams(),
    });
    expect(cfgRes.status).toBe(200);
    const cfgData = JSON.parse(String(cfgRes.body)) as {
      active_plan: {
        radio_spec: { supportedBands: string[] };
        recipe: { radio_target: { bands: string[] }; sequence_order: string[] };
        codeplug: { channels: Array<{ band: string }> };
      };
    };
    expect(cfgData.active_plan.radio_spec.supportedBands).toEqual(["10m", "6m", "2m", "70cm", "Airband", "WX"]);
    expect(cfgData.active_plan.recipe.radio_target.bands).toEqual(["10m", "6m"]);
    expect(cfgData.active_plan.recipe.sequence_order).not.toContain("TEMPLATE:gmrs_channels");
    expect(cfgData.active_plan.codeplug.channels.some((c) => c.band === "GMRS")).toBe(false);

    // 4. Switching from a GMRS-capable radio with Std GMRS enabled to a non-GMRS radio clears TEMPLATE:gmrs_channels
    const toGmrs = await apiJson("POST", "/api/codeplug/update", {
      radio_id: "wouxun_kg_1000g",
      radio_changed: true,
    });
    expect(toGmrs.status).toBe(200);
    expect((toGmrs.data.recipe as { sequence_order: string[] }).sequence_order).toContain("TEMPLATE:gmrs_channels");

    const toNonGmrs = await apiJson("POST", "/api/codeplug/update", {
      radio_id: "alinco_dr735t",
      radio_changed: true,
    });
    expect(toNonGmrs.status).toBe(200);
    expect((toNonGmrs.data.radio_spec as { supportedBands: string[] }).supportedBands).not.toContain("GMRS");
    expect((toNonGmrs.data.recipe as { sequence_order: string[] }).sequence_order).not.toContain("TEMPLATE:gmrs_channels");
    expect((toNonGmrs.data.recipe as { radio_target: { bands: string[] } }).radio_target.bands).not.toContain("GMRS");

    // 5. Editing the active radio profile to remove GMRS immediately updates active_plan
    await apiJson("POST", "/api/codeplug/update", {
      radio_id: "baofeng_5rm",
      radio_changed: true,
    });
    await apiJson("POST", "/api/codeplug/update", {
      radio_id: "baofeng_5rm",
      bands: ["2m", "70cm", "GMRS"],
      include_gmrs_std: true,
      radio_changed: false,
    });
    const editedRadio = await apiJson("POST", "/api/radios", {
      id: "baofeng_5rm",
      brand: "Baofeng",
      model: "5RM",
      maxChannels: 999,
      maxNameLength: 10,
      programmerType: "RT_SYSTEMS",
      supportedBands: ["2m", "70cm", "WX"],
      supportedModes: ["FM"],
    });
    expect(editedRadio.status).toBe(200);
    const updatedPlan = editedRadio.data.active_plan as {
      radio_spec: { supportedBands: string[] };
      recipe: { radio_target: { bands: string[] }; sequence_order: string[] };
    };
    expect(updatedPlan.radio_spec.supportedBands).toEqual(["2m", "70cm", "WX"]);
    expect(updatedPlan.recipe.radio_target.bands).toEqual(["2m", "70cm"]);
    expect(updatedPlan.recipe.sequence_order).not.toContain("TEMPLATE:gmrs_channels");
  });

  it("serves static UI and API over ephemeral localhost testServer", async () => {
    const srv = await startTestServer({ baseDir: tmpDir, offlineOnly: true });
    try {
      const idx = await fetch(`${srv.url}/`);
      expect(idx.status).toBe(200);
      expect(await idx.text()).toContain("W5CDN RadioPlanner");

      const cfg = await fetch(`${srv.url}/api/config`);
      expect(cfg.status).toBe(200);
      const data = (await cfg.json()) as { app_title: string };
      expect(data.app_title).toBe("W5CDN RadioPlanner");
    } finally {
      await srv.close();
    }
  });

  it("synchronizes QRZ credentials and invalid/verified status two-way via shared qrz-credentials.json", async () => {
    const saveRes = await apiJson("PUT", "/api/preferences", {
      qrzUsername: "W5CDN",
      qrzPassword: "bad-password",
    });
    expect(saveRes.status).toBe(200);
    const sharedQrzPath = workspace.prefsMgr.getSharedQrzConfigPath();
    expect(fs.existsSync(sharedQrzPath)).toBe(true);
    let written = JSON.parse(fs.readFileSync(sharedQrzPath, "utf-8")) as Record<string, unknown>;
    expect(written.qrz_user).toBe("W5CDN");
    expect(written.qrz_pass).toBe("bad-password");
    expect(written.qrz_status).toBe("unverified");

    // Mark invalid locally -> synced to shared qrz-credentials.json
    workspace.prefsMgr.recordQrzVerificationResult(false);
    written = JSON.parse(fs.readFileSync(sharedQrzPath, "utf-8")) as Record<string, unknown>;
    expect(written.qrz_status).toBe("invalid");
    const afterInvalid = await apiJson("GET", "/api/preferences");
    expect((afterInvalid.data.preferences as { qrzStatus: string }).qrzStatus).toBe("invalid");

    // External update from Net Logger / NTS marking verified is immediately read by RadioPlanner
    fs.writeFileSync(
      sharedQrzPath,
      JSON.stringify({
        qrz_user: "W5CDN",
        qrz_pass: "good-password",
        qrz_status: "verified",
        updated_at: "2099-01-01T00:00:00.000Z",
      }),
      "utf-8",
    );
    const reloaded = await apiJson("GET", "/api/preferences");
    const prefs = reloaded.data.preferences as {
      qrzUsername: string;
      qrzConfigured: boolean;
      qrzStatus: string;
      qrzVerified: boolean;
    };
    expect(prefs.qrzUsername).toBe("W5CDN");
    expect(prefs.qrzConfigured).toBe(true);
    expect(prefs.qrzStatus).toBe("verified");
    expect(prefs.qrzVerified).toBe(true);
  });

  it("builds a sanitized GitHub bug report URL via POST /api/diagnostics/bug-report", async () => {
    const res = await apiJson("POST", "/api/diagnostics/bug-report", {
      title: "Planner Issue",
      error: "RepeaterBook failed api_key=rpsecret123 password=pw999",
      context: "Plan Assembly",
    });
    expect(res.status).toBe(200);
    expect(res.data.ok).toBe(true);
    expect(res.data.repo).toBe("edenhare/w5cdn-radio-planner");
    expect(String(res.data.url)).toContain("https://github.com/edenhare/w5cdn-radio-planner/issues/new?");
    expect(String(res.data.markdown)).not.toContain("rpsecret123");
    expect(String(res.data.markdown)).not.toContain("pw999");
    expect(String(res.data.markdown)).toContain("[REDACTED]");

    const progRes = await apiJson("GET", "/api/update/progress");
    expect(progRes.status).toBe(200);
    expect(progRes.data.stage).toBe("idle");
  });

  it("saves an active plan or saved YAML recipe as a reusable Preset Template preserving channel metadata", async () => {
    // 1. Fails cleanly when no active plan exists
    const noActive = await apiJson("POST", "/api/plan/save-as-template", {
      id: "empty_attempt",
      name: "Empty Attempt",
    });
    expect(noActive.status).toBe(400);

    // 2. Generate a Route Corridor plan on a short-LCD radio (Baofeng 5RM, 10-char LCD)
    const route = await apiJson("POST", "/api/plan/generate", {
      mode: "ROUTE_CORRIDOR",
      waypoints: ["Tyler, TX", "Shreveport, LA"],
      corridor_width: 25,
      radio_id: "baofeng_5rm",
      plan_name: "I20_East_TX",
      plan_description: "Tyler to Shreveport I-20 repeaters",
    });
    expect(route.status).toBe(200);
    const routeChannels = (route.data.codeplug as { channels: Array<Record<string, unknown>> }).channels;
    const totalCount = routeChannels.length;

    // Save the route plan as a YAML recipe first so we can also test converting from Saved Recipes
    const savedRec = await apiJson("POST", "/api/recipes/save", {
      name: "I20_East_TX",
      description: "Tyler to Shreveport I-20 repeaters",
    });
    expect(savedRec.status).toBe(200);
    const savedRecipeFilename = String(savedRec.data.filename);

    // 3. Save active plan as template with scope='primary' (excludes Calling/WX template blocks)
    const savePrimary = await apiJson("POST", "/api/plan/save-as-template", {
      id: "i20_corridor_rpts",
      name: "I-20 Corridor Repeaters",
      description: "Primary repeaters along I-20",
      tagText: "ROUTE",
      tagColorHex: "#10b981",
      scope: "primary",
    });
    expect(savePrimary.status).toBe(200);
    expect(savePrimary.data.saved).toBe(true);
    expect(savePrimary.data.id).toBe("i20_corridor_rpts");
    expect(savePrimary.data.scope).toBe("primary");
    const primaryCount = Number(savePrimary.data.channel_count);
    expect(primaryCount).toBeGreaterThan(0);
    expect(primaryCount).toBeLessThan(totalCount);

    // Reload TemplateManager from disk and verify YAML round-trip preserves callsign/city/lat/lon
    workspace.templateMgr.reload();
    expect(workspace.templateMgr.hasTemplate("i20_corridor_rpts")).toBe(true);
    const loadedTpl = workspace.templateMgr.getTemplate("i20_corridor_rpts");
    expect(loadedTpl.name).toBe("I-20 Corridor Repeaters");
    expect(loadedTpl.tagText).toBe("ROUTE");
    expect(loadedTpl.channels.length).toBe(primaryCount);
    expect(loadedTpl.channels.some((c) => Boolean(c.callsign))).toBe(true);
    expect(loadedTpl.channels.some((c) => Boolean(c.city))).toBe(true);
    expect(loadedTpl.channels.some((c) => c.lat !== null && c.lat !== undefined && c.lon !== null && c.lon !== undefined)).toBe(true);

    // 4. Save active plan as template with scope='all' (includes full codeplug)
    const saveAll = await apiJson("POST", "/api/plan/save-as-template", {
      id: "i20_corridor_full",
      name: "I-20 Corridor Full",
      scope: "all",
    });
    expect(saveAll.status).toBe(200);
    expect(Number(saveAll.data.channel_count)).toBe(totalCount);

    // 5. Insert the newly saved template into a brand-new Proximity plan on a different radio
    const proxWithTpl = await apiJson("POST", "/api/plan/generate", {
      mode: "PROXIMITY_SEARCH",
      center_location: "Dallas, TX",
      radius_miles: 25,
      radio_id: "icom_ic9700",
      sequence_order: ["TEMPLATE:i20_corridor_rpts", "PROXIMITY_PLAN"],
    });
    expect(proxWithTpl.status).toBe(200);
    const proxChannels = (proxWithTpl.data.codeplug as { channels: Array<Record<string, unknown>> }).channels;
    const taggedFromTpl = proxChannels.filter((c) => String(c.comment || "").includes("[ROUTE]"));
    expect(taggedFromTpl.length).toBeGreaterThan(0);
    expect(taggedFromTpl.some((c) => Boolean(c.callsign) && Boolean(c.city))).toBe(true);
    const proxMapChannels = (proxWithTpl.data.map_data as { channels: Array<Record<string, unknown>> }).channels;
    expect(proxMapChannels.some((mc) => taggedFromTpl.some((tc) => tc.number === mc.number))).toBe(true);

    // 6. Convert the saved YAML recipe directly into a template WITHOUT disturbing the active Dallas Proximity session
    const activeNameBefore = (workspace.session.recipe?.name) || "";
    const fromSaved = await apiJson("POST", `/api/recipes/${encodeURIComponent(savedRecipeFilename)}/save-as-template`, {
      id: "i20_from_saved_recipe",
      name: "I-20 From Saved Recipe",
      tagText: "I20",
      scope: "primary",
    });
    expect(fromSaved.status).toBe(200);
    expect(fromSaved.data.saved).toBe(true);
    expect(fromSaved.data.id).toBe("i20_from_saved_recipe");
    expect(fromSaved.data.source_recipe).toBe(savedRecipeFilename);
    expect(Number(fromSaved.data.channel_count)).toBeGreaterThan(0);
    expect(workspace.session.recipe?.name).toBe(activeNameBefore);
    expect(workspace.session.recipe?.mode).toBe("PROXIMITY_SEARCH");

    // Also test converting a saved Aviation recipe directly to a template
    const airPlan = await apiJson("POST", "/api/plan/generate", {
      mode: "AVIATION_PLANNER",
      center_location: "Tyler, TX",
      radius_miles: 35,
      radio_id: "baofeng_5rm",
      plan_name: "Tyler_Airfields",
    });
    expect(airPlan.status).toBe(200);
    const savedAir = await apiJson("POST", "/api/recipes/save", {
      name: "Tyler_Airfields",
      description: "Local East TX aviation frequencies",
    });
    expect(savedAir.status).toBe(200);
    const airTpl = await apiJson(
      "POST",
      `/api/recipes/${encodeURIComponent(String(savedAir.data.filename))}/save-as-template`,
      {
        id: "tyler_air_tpl",
        name: "Tyler Airfields Template",
        scope: "primary",
      },
    );
    expect(airTpl.status).toBe(200);
    expect(Number(airTpl.data.channel_count)).toBeGreaterThan(0);
    const airLoaded = workspace.templateMgr.getTemplate("tyler_air_tpl");
    expect(airLoaded.tagText).toBe("AIR");
    expect(airLoaded.channels.every((c) => c.mode === "AM")).toBe(true);

    // 7. Re-saving from Template Editor endpoint preserves callsign/city/lat/lon metadata
    const serializedTpls = (fromSaved.data.templates as Array<Record<string, unknown>>);
    const i20Serialized = serializedTpls.find((t) => t.id === "i20_corridor_rpts") as {
      channels: Array<Record<string, unknown>>;
    };
    expect(i20Serialized).toBeDefined();
    expect(i20Serialized.channels.some((c) => Boolean(c.callsign))).toBe(true);
    const reSaved = await apiJson("POST", "/api/templates", {
      id: "i20_corridor_rpts",
      name: "I-20 Corridor Repeaters Edited",
      tagText: "ROUTE",
      tagColorHex: "#10b981",
      description: "Edited in spreadsheet",
      channels: i20Serialized.channels,
    });
    expect(reSaved.status).toBe(200);
    const afterEditTpl = workspace.templateMgr.getTemplate("i20_corridor_rpts");
    expect(afterEditTpl.channels.some((c) => Boolean(c.callsign) && c.lat !== null && c.lat !== undefined)).toBe(true);

    // 8. Missing saved recipe returns 404
    const missingRec = await apiJson("POST", "/api/recipes/does_not_exist.yaml/save-as-template", {
      id: "nope",
      name: "Nope",
    });
    expect(missingRec.status).toBe(404);
  });
});
