/**
 * @file tests/electron/phase1_core.test.ts — Automated test suite (phase1_core.test.ts).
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
import { afterEach, describe, expect, it } from "vitest";
import { NameCondenser } from "../../src/electron/main/condenser";
import { AviationEngine } from "../../src/electron/main/engines/aviation";
import { ProximityEngine } from "../../src/electron/main/engines/proximity";
import { RouteCorridorEngine } from "../../src/electron/main/engines/routeCorridor";
import {
  SequenceOrganizer,
  getNationalCallingChannels,
  getNoaaWxChannels,
} from "../../src/electron/main/engines/sequence";
import {
  exportChirpCsv,
  exportCodeplugCsv,
  exportCodeplugCsvByBand,
  exportGenericCsv,
  exportRtSystemsCsv,
} from "../../src/electron/main/exporters";
import {
  getConfigDir,
  getRadioPlannerCacheDir,
  getSharedSuiteDir,
  getW5cdnDataRoot,
  getW5cdnSuiteRoot,
  migrateLegacyRadioPlannerData,
  readSharedSuiteConfig,
} from "../../src/electron/main/paths";
import {
  GeocodingProvider,
  haversineMiles,
  pointToRouteMetrics,
  pointToSegmentDistanceMiles,
} from "../../src/electron/main/providers/geocoding";
import { RadioIdProvider } from "../../src/electron/main/providers/radioId";
import {
  RepeaterBookProvider,
  extractStateFromText,
  identifyStatesForPointAndRadius,
  identifyStatesForProximity,
  identifyStatesForRoute,
  resolveStateCode,
} from "../../src/electron/main/providers/repeaterbook";
import {
  applyDstarDefaultsToChannel,
  channelBand,
  channelIsSimplex,
  cleanSingleLine,
  csvSafeCell,
  defaultModesForRadio,
  dstarBandModule,
  formatDstarCall8,
  formatDstarUrcall,
  normalizeSupportedModes,
  parseDstarPresets,
  reconcileBandsAndModes,
  safeChildPath,
  sanitizeChannelsForRadio,
  sanitizeFilename,
  sanitizeHttpUrl,
} from "../../src/electron/shared/sanitize";
import {
  TargetRadioSpec,
  createRadioChannel,
  resolveCockpitTheme,
  resolveUiFont,
  sanitizePanelLayout,
} from "../../src/electron/shared/types";
import {
  YamlDiagnosticError,
  dumpYamlText,
  normalizeUserPreferences,
  parseYamlText,
  validateRadioSpec,
  validateRecipe,
  validateTemplateFile,
} from "../../src/electron/shared/yamlDiagnostics";

const SAMPLE_SPEC: TargetRadioSpec = {
  id: "baofeng_5rm",
  brand: "Baofeng",
  model: "5RM",
  description: "Baofeng 5RM",
  startChannel: 1,
  maxChannels: 999,
  maxNameLength: 10,
  allowDots: true,
  allowSpaces: true,
  allowedSpecialChars: " -_./+#*",
  supportedBands: ["2m", "1.25m", "70cm", "GMRS", "Airband", "WX"],
  supportedModes: ["FM", "AM"],
  programmerType: "RT_SYSTEMS",
  columns: [],
};

describe("Phase 1: Core Sanitization, Paths & YAML Diagnostics", () => {
  const prevRpHome = process.env.RADIOPLANNER_HOME;
  const prevSuite = process.env.W5CDN_SUITE_DIR;

  afterEach(() => {
    if (prevRpHome === undefined) delete process.env.RADIOPLANNER_HOME;
    else process.env.RADIOPLANNER_HOME = prevRpHome;
    if (prevSuite === undefined) delete process.env.W5CDN_SUITE_DIR;
    else process.env.W5CDN_SUITE_DIR = prevSuite;
  });

  it("classifies radio frequency bands and simplex status accurately", () => {
    expect(channelBand(29.6)).toBe("10m");
    expect(channelBand(52.525)).toBe("6m");
    expect(channelBand(126.25)).toBe("Airband");
    expect(channelBand(146.52)).toBe("2m");
    expect(channelBand(162.55)).toBe("WX");
    expect(channelBand(223.5)).toBe("1.25m");
    expect(channelBand(446.0)).toBe("70cm");
    expect(channelBand(462.675)).toBe("GMRS");
    expect(channelBand(1294.5)).toBe("23cm");
    expect(channelBand(902.5)).toBe("Other");

    expect(channelIsSimplex({ rxFreq: 146.52, txFreq: 146.52, offsetDir: "off" })).toBe(true);
    expect(channelIsSimplex({ rxFreq: 147.2, txFreq: 147.8, offsetDir: "+" })).toBe(false);

    expect(dstarBandModule(146.52)).toBe("C");
    expect(dstarBandModule(444.0)).toBe("B");
    expect(dstarBandModule(1294.5)).toBe("A");
    expect(formatDstarCall8("W5ETX", "B")).toBe("W5ETX  B");
    expect(formatDstarCall8("KD4IZ", "G")).toBe("KD4IZ  G");
    expect(formatDstarCall8("W5ETX C")).toBe("W5ETX  C");
    expect(formatDstarCall8("W5ETX  A")).toBe("W5ETX  A");
    expect(formatDstarCall8("")).toBeNull();
  });

  it("sanitizes filenames, CSV formula cells, URLs, and rejects path traversal", () => {
    expect(cleanSingleLine("  Hello\r\nWorld\x00! ")).toBe("Hello World!");
    expect(sanitizeFilename("My:Trip/2026*.csv")).toBe("My_Trip_2026_.csv");
    expect(csvSafeCell("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
    expect(csvSafeCell("Normal comment")).toBe("Normal comment");
    expect(sanitizeHttpUrl("https://github.com/edenhare/w5cdn-radio-planner")).toBe(
      "https://github.com/edenhare/w5cdn-radio-planner",
    );
    expect(sanitizeHttpUrl("javascript:alert(1)")).toBeNull();

    const base = path.join(os.tmpdir(), "rp_path_test");
    expect(safeChildPath(base, "my_plan.yaml")).toBe(path.resolve(base, "my_plan.yaml"));
    expect(() => safeChildPath(base, "../secret.yaml")).toThrow();
    expect(() => safeChildPath(base, "sub/file.yaml")).toThrow();
  });

  it("resolves unified W5CDN/data directories, migrates legacy data non-destructively, and loads shared config.txt", () => {
    const tmpSuite = fs.mkdtempSync(path.join(os.tmpdir(), "rp_suite_"));
    try {
      delete process.env.RADIOPLANNER_HOME;
      process.env.W5CDN_SUITE_DIR = tmpSuite;

      // Seed legacy RadioPlanner user files + disposable Chromium Cache folder
      const legacyRpDir = path.join(tmpSuite, "RadioPlanner");
      const legacySharedDir = path.join(tmpSuite, "shared");
      fs.mkdirSync(path.join(legacyRpDir, "Cache"), { recursive: true });
      fs.mkdirSync(legacySharedDir, { recursive: true });
      fs.writeFileSync(path.join(legacyRpDir, "preferences.yaml"), "callsign: W5CDN\n", "utf-8");
      fs.writeFileSync(path.join(legacyRpDir, "Cache", "junk.bin"), "DISPOSABLE");
      fs.writeFileSync(
        path.join(legacySharedDir, "config.txt"),
        "# Shared W5CDN config\nOPERATOR_CALL=W5CDN\nQRZ_USER=W5CDN\n",
        "utf-8",
      );

      expect(getW5cdnSuiteRoot()).toBe(path.resolve(tmpSuite));
      expect(getW5cdnDataRoot()).toBe(path.join(path.resolve(tmpSuite), "data"));
      expect(getRadioPlannerCacheDir()).toBe(path.join(path.resolve(tmpSuite), "cache", "RadioPlanner"));
      expect(getConfigDir()).toBe(path.join(path.resolve(tmpSuite), "data", "radioplanner"));
      expect(getSharedSuiteDir()).toBe(path.join(path.resolve(tmpSuite), "data", "shared"));

      migrateLegacyRadioPlannerData();
      expect(fs.readFileSync(path.join(getConfigDir(), "preferences.yaml"), "utf-8")).toContain("callsign: W5CDN");
      expect(fs.existsSync(path.join(getConfigDir(), "Cache"))).toBe(false);
      // Original legacy file remains untouched
      expect(fs.existsSync(path.join(legacyRpDir, "preferences.yaml"))).toBe(true);

      const shared = readSharedSuiteConfig();
      expect(shared.OPERATOR_CALL).toBe("W5CDN");
      expect(shared.QRZ_USER).toBe("W5CDN");
    } finally {
      fs.rmSync(tmpSuite, { recursive: true, force: true });
    }
  });

  it("parses and validates YAML strictly with actionable line/column diagnostics", () => {
    const validRadioYaml = dumpYamlText(SAMPLE_SPEC, "Test radio header");
    const parsed = parseYamlText(validRadioYaml, "test.yaml");
    const validated = validateRadioSpec(parsed, "test.yaml");
    expect(validated.id).toBe("baofeng_5rm");
    expect(validated.maxNameLength).toBe(10);

    // Invalid YAML syntax (tabs / broken mapping)
    expect(() => parseYamlText("id: test\n\tbad: [unclosed", "broken.yaml")).toThrow(YamlDiagnosticError);

    // Schema validation errors on hand-edited radio YAML
    try {
      validateRadioSpec({ id: "bad slug!", brand: "", model: "X", maxChannels: 0, programmerType: "BOGUS" }, "bad.yaml");
      expect.unreachable("Should have thrown YamlDiagnosticError");
    } catch (err) {
      expect(err).toBeInstanceOf(YamlDiagnosticError);
      const diag = err as YamlDiagnosticError;
      expect(diag.issues.length).toBeGreaterThanOrEqual(4);
      expect(diag.formatReport()).toContain("Field 'id'");
    }

    // Schema validation errors on template & recipe YAML
    expect(() => validateTemplateFile({ id: "t1", name: "T1", channels: [{ name: "", rxFreq: -5 }] })).toThrow(
      YamlDiagnosticError,
    );
    expect(() => validateRecipe({ mode: "ROUTE_CORRIDOR", corridor: { waypoints: ["Only One"] } })).toThrow(
      YamlDiagnosticError,
    );

    // Preference & cockpit theme normalization
    const prefs = normalizeUserPreferences({
      callsign: " w5cdn ",
      colorTheme: "DARK",
      fontFamily: "SANS",
      uiFontSize: 99,
      repeaterAccess: "ALL",
    });
    expect(prefs.callsign).toBe("W5CDN");
    expect(resolveCockpitTheme(prefs.colorTheme)).toBe("shack-dark");
    expect(resolveUiFont(prefs.fontFamily)).toBe("system");
    expect(prefs.uiFontSize).toBe(22);
    expect(prefs.repeaterAccess).toEqual(["OPEN", "CLOSED", "PRIVATE"]);
    expect(sanitizePanelLayout({ builder: { visible: false, position: "top" } }).builder).toEqual({
      visible: false,
      position: "top",
    });

    const richLayout = sanitizePanelLayout({
      builder: { visible: true, position: "left", order: 0, sizeRatio: 1.5 },
      map: { visible: true, position: "right", order: 1, sizeRatio: 2.3456 },
      summary: { visible: true, position: "right", order: 0, sizeRatio: 0.01 },
      zoneSizes: { left: 420, right: 9999, top: 40, bottom: 260 },
    });
    expect(richLayout.builder).toEqual({ visible: true, position: "left", order: 0, sizeRatio: 1.5 });
    expect(richLayout.map).toEqual({ visible: true, position: "right", order: 1, sizeRatio: 2.346 });
    expect(richLayout.summary).toEqual({ visible: true, position: "right", order: 0, sizeRatio: 0.15 });
    expect(richLayout.zoneSizes).toEqual({ left: 420, right: 900, top: 100, bottom: 260 });
  });
});

describe("Phase 1: NameCondenser, Engines, Providers & Exporters", () => {
  it("condenses channel names accurately for LCD width and character constraints", () => {
    const ch = createRadioChannel({
      name: "Tyler 147.20",
      callsign: "W5ETX",
      rxFreq: 147.2,
      txFreq: 147.8,
      city: "Tyler",
      state: "TX",
    });
    expect(NameCondenser.condenseChannel(ch, SAMPLE_SPEC, "CITY_FREQ")).toBe("Tyler 7.20");
    expect(NameCondenser.condenseChannel(ch, SAMPLE_SPEC, "CALLSIGN_FREQ")).toBe("W5ETX 7.20");
    expect(NameCondenser.condenseChannel(ch, SAMPLE_SPEC, "CALLSIGN")).toBe("W5ETX");

    const tightSpec: TargetRadioSpec = {
      ...SAMPLE_SPEC,
      maxNameLength: 6,
      allowDots: false,
      allowSpaces: false,
    };
    const tightName = NameCondenser.condenseChannel(ch, tightSpec, "CITY_FREQ");
    expect(tightName.length).toBeLessThanOrEqual(6);
    expect(tightName).not.toContain(".");
    expect(tightName).not.toContain(" ");

    const airCh = createRadioChannel({
      name: "KTYR ATIS",
      callsign: "KTYR",
      rxFreq: 126.25,
      mode: "AM",
      city: "Tyler",
      specialType: "AVIATION",
    });
    expect(NameCondenser.condenseChannel(airCh, SAMPLE_SPEC, "IDENT_TYPE")).toBe("KTYR ATIS");
    expect(NameCondenser.condenseChannel(airCh, SAMPLE_SPEC, "CITY_TYPE")).toBe("Tyler ATIS");
  });

  it("geocodes offline cities, computes corridor/proximity distances, and identifies states", async () => {
    const geo = new GeocodingProvider(true);
    const tyler = await geo.geocode("Tyler, TX");
    const shreveport = await geo.geocode("Shreveport, LA");
    expect(tyler).not.toBeNull();
    expect(shreveport).not.toBeNull();

    const miles = haversineMiles(tyler![0], tyler![1], shreveport![0], shreveport![1]);
    expect(miles).toBeGreaterThan(80);
    expect(miles).toBeLessThan(120);

    const segDist = pointToSegmentDistanceMiles(tyler![0], tyler![1], tyler![0], tyler![1], shreveport![0], shreveport![1]);
    expect(segDist).toBeLessThan(0.01);

    const routeMetrics = pointToRouteMetrics(shreveport![0], shreveport![1], [tyler!, shreveport!]);
    expect(routeMetrics.crossTrackMiles).toBeLessThan(0.01);
    expect(routeMetrics.alongTrackMiles).toBeCloseTo(miles, 0);

    expect(resolveStateCode("Texas")).toBe("TX");
    expect(extractStateFromText("Shreveport, LA")).toBe("LA");
    const routeStates = identifyStatesForRoute([tyler!, shreveport!], 25, ["Tyler, TX", "Shreveport, LA"]);
    expect(routeStates).toContain("TX");
    expect(routeStates).toContain("LA");

    const proxStates = identifyStatesForProximity(tyler![0], tyler![1], 50, "Tyler, TX");
    expect(proxStates).toContain("TX");

    // Verify coordinate-only state lookup (e.g. ZIP codes or lat/lon without state text) and border overlap
    const coordOnlyStates = identifyStatesForPointAndRadius(tyler![0], tyler![1], 50);
    expect(coordOnlyStates).toContain("TX");
    const zipOnlyStates = identifyStatesForProximity(tyler![0], tyler![1], 50, "75701");
    expect(zipOnlyStates).toContain("TX");
    const borderStates = identifyStatesForPointAndRadius(32.5, -94.0, 50);
    expect(borderStates).toContain("TX");
    expect(borderStates).toContain("LA");

    // Offline city lookup must not silently match a same-named city in a different state
    expect(await geo.geocode("Tyler, ZZ")).toBeNull();
  });

  it("runs RouteCorridor, Proximity, Aviation, and SequenceOrganizer engines offline", async () => {
    const rb = new RepeaterBookProvider({ offlineOnly: true });
    const { channels } = await rb.getRepeatersForStates(["TX", "LA"], { allowedUse: ["OPEN"] });
    expect(channels.length).toBeGreaterThan(10);

    const geo = new GeocodingProvider(true);
    const tyler = (await geo.geocode("Tyler, TX"))!;
    const shreveport = (await geo.geocode("Shreveport, LA"))!;

    const corridorMatches = RouteCorridorEngine.filterAndOrder(channels, [tyler, shreveport], 30);
    expect(corridorMatches.length).toBeGreaterThan(0);

    const proxMatches = ProximityEngine.filterAndOrder(channels, tyler[0], tyler[1], 60);
    expect(proxMatches.length).toBeGreaterThan(0);

    const aviation = new AviationEngine().discover(tyler[0], tyler[1], 60);
    expect(aviation.airfields.length).toBeGreaterThan(0);
    expect(aviation.channels.length).toBeGreaterThan(0);
    const ktyrAtis = aviation.channels.find((c) => c.callsign === "KTYR" && c.rxFreq === 126.25);
    const ktyrUnicom = aviation.channels.find((c) => c.callsign === "KTYR" && c.rxFreq === 122.95);
    const ktyrGnd = aviation.channels.find((c) => c.callsign === "KTYR" && c.rxFreq === 121.9);
    expect(ktyrAtis?.comment).toContain("KTYR");
    expect(ktyrAtis?.comment).toContain("Tyler Pounds Regional Airport");
    expect(ktyrAtis?.comment).toContain("ATIS");
    expect(ktyrUnicom?.comment).toContain("Tyler Pounds Regional Airport");
    expect(ktyrUnicom?.comment).toContain("UNICOM");
    expect(ktyrGnd?.comment).toContain("GND");

    const assembled = SequenceOrganizer.assemble({
      codeplugName: "Test Plan",
      sequenceKeys: ["TEMPLATE:calling_channels", "ROUTE_PLAN", "TEMPLATE:noaa_wx_channels"],
      primaryChannels: corridorMatches.map((m) => m.channel),
      targetSpec: SAMPLE_SPEC,
      allowedBands: ["2m", "70cm", "WX"],
      allowedModes: ["FM", "AM"],
      namingFormat: "CITY_FREQ",
    });
    expect(assembled.channels.length).toBeGreaterThan(5);
    expect(assembled.channels.some((c) => c.name.includes("GMRS"))).toBe(false);
    expect(getNoaaWxChannels().length).toBe(7);

    // GMRS call channels are included when GMRS band is active on a GMRS-capable radio
    const gmrsAssembled = SequenceOrganizer.assemble({
      codeplugName: "Test Plan GMRS",
      sequenceKeys: ["TEMPLATE:calling_channels"],
      primaryChannels: [],
      targetSpec: SAMPLE_SPEC,
      allowedBands: ["2m", "70cm", "GMRS"],
      allowedModes: ["FM"],
      namingFormat: "CITY_FREQ",
    });
    expect(gmrsAssembled.channels.some((c) => c.rxFreq === 462.675)).toBe(true);

    // Hardware sanitizer drops unsupported Airband for 2m/70cm-only radio
    const vhfOnly: TargetRadioSpec = { ...SAMPLE_SPEC, supportedBands: ["2m", "70cm"], maxChannels: 3 };
    const sanitized = sanitizeChannelsForRadio([...aviation.channels, ...assembled.channels], vhfOnly);
    expect(sanitized.channels.length).toBeLessThanOrEqual(3);
    expect(sanitized.droppedCount).toBeGreaterThan(0);
  });

  it("exports CHIRP (21-column), RT Systems, and Generic CSV + DMR talkgroup expansion", () => {
    const ch1 = createRadioChannel({
      number: 1,
      name: "Tyler 7.20",
      callsign: "W5ETX",
      rxFreq: 147.2,
      txFreq: 147.8,
      offset: 0.6,
      offsetDir: "+",
      mode: "FM",
      power: "High",
      toneMode: "Tone",
      ctcss: "136.5",
      comment: "=SUM(1,2) Test",
    });
    const ch2 = createRadioChannel({
      number: 2,
      name: "DMR Local",
      callsign: "W5DMR",
      rxFreq: 444.5,
      txFreq: 449.5,
      offset: 5.0,
      offsetDir: "+",
      mode: "DMR",
      colorCode: 1,
      timeSlot: 2,
      toneMode: "DCS",
      dcs: "023",
    });

    const chirp = exportChirpCsv([ch1, ch2], SAMPLE_SPEC);
    const chirpHeader = chirp.split("\n")[0].split(",");
    expect(chirpHeader.length).toBe(21);
    expect(chirp).toContain("147.200000,+,0.600000,Tone,136.5");
    expect(chirp).toContain("'=SUM(1,2) Test");

    const rt = exportRtSystemsCsv([ch1, ch2], SAMPLE_SPEC);
    expect(rt).toContain("Receive Frequency,Transmit Frequency");
    expect(rt).toContain("147.20000,147.80000");

    const gen = exportGenericCsv([ch1, ch2], SAMPLE_SPEC);
    expect(gen).toContain("Channel Number,Name,Receive Frequency");
    expect(exportCodeplugCsv([ch1], SAMPLE_SPEC, "CHIRP")).toContain("Location,Name,Frequency");

    // Custom Vendor CPS output column mapping with valueMap, defaultValue, static column & CSV injection neutralization
    const cpsSpec: TargetRadioSpec = {
      ...SAMPLE_SPEC,
      programmerType: "VENDOR_CPS",
      columnMappings: [
        { header: "Ch#", source: "number" },
        { header: "Label", source: "name" },
        { header: "RX MHz", source: "rxFreq", decimals: 4 },
        { header: "TX MHz", source: "txFreq", decimals: 4 },
        { header: "Pwr", source: "power", valueMap: { High: "H", Mid: "M", Low: "L" } },
        { header: "TX Tone", source: "txTone", defaultValue: "OFF" },
        { header: "Zone", source: "static", defaultValue: "EastTX" },
        { header: "Notes", source: "comment" },
      ],
    };
    const cpsCsv = exportCodeplugCsv([ch1, ch2], cpsSpec, "VENDOR_CPS");
    expect(cpsCsv.endsWith("\r\n")).toBe(true);
    const cpsLines = cpsCsv.trim().split(/\r?\n/);
    expect(cpsLines[0]).toBe("Ch#,Label,RX MHz,TX MHz,Pwr,TX Tone,Zone,Notes");
    expect(cpsLines[1]).toBe(`1,Tyler 7.20,147.2000,147.8000,H,136.5,EastTX,"'=SUM(1,2) Test"`);
    expect(cpsLines[2]).toContain("2,DMR Local,444.5000,449.5000,H,D023N,EastTX,");

    // Round-trip YAML validation preserves columnMappings and rejects invalid CIR source fields
    const cpsYaml = dumpYamlText(cpsSpec);
    const validatedCps = validateRadioSpec(parseYamlText(cpsYaml, "cps.yaml"), "cps.yaml");
    expect(validatedCps.columnMappings?.length).toBe(8);
    expect(validatedCps.columnMappings?.[4].valueMap).toEqual({ High: "H", Mid: "M", Low: "L" });
    expect(() =>
      validateRadioSpec({ ...cpsSpec, columnMappings: [{ header: "Bad", source: "nonexistentField" }] }, "bad.yaml"),
    ).toThrow(YamlDiagnosticError);

    // Per-band memory bank export & validation
    const bankedSpec: TargetRadioSpec = {
      ...SAMPLE_SPEC,
      bandMemoryBanks: { "2m": 1, "70cm": 99 },
    };
    const ch1Extra = createRadioChannel({
      number: 3,
      name: "2m Extra",
      rxFreq: 146.52,
      txFreq: 146.52,
      offset: 0,
      offsetDir: "off",
      mode: "FM",
      comment: "Tyler, TX, USA",
    });
    const byBand = exportCodeplugCsvByBand([ch1, ch2, ch1Extra], bankedSpec, "RT_SYSTEMS", "Tyler.csv");
    expect(byBand.map((b) => b.band)).toEqual(["2m", "70cm"]);
    expect(byBand[0].channelCount).toBe(1);
    expect(byBand[0].truncatedCount).toBe(1);
    expect(byBand[0].filename).toBe("Tyler-2m_144MHz.csv");
    expect(byBand[1].channelCount).toBe(1);
    expect(byBand[1].truncatedCount).toBe(0);
    expect(byBand[1].filename).toBe("Tyler-70cm_430MHz.csv");
    expect(exportRtSystemsCsv([ch1Extra], SAMPLE_SPEC)).toContain("Tyler TX USA");
    expect(validateRadioSpec(bankedSpec, "banked.yaml").bandMemoryBanks).toEqual({ "2m": 1, "70cm": 99 });
    expect(() => validateRadioSpec({ ...SAMPLE_SPEC, bandMemoryBanks: ["2m"] }, "bad_banks.yaml")).toThrow(
      YamlDiagnosticError,
    );
    expect(() => validateRadioSpec({ ...SAMPLE_SPEC, bandMemoryBanks: { "2m": 0 } }, "bad_bank_num.yaml")).toThrow(
      YamlDiagnosticError,
    );

    // D-STAR URCALL alignment, preset parsing, and defaults application
    expect(formatDstarUrcall("i")).toBe("       I");
    expect(formatDstarUrcall("       u")).toBe("       U");
    expect(formatDstarUrcall("ref030cl")).toBe("REF030CL");
    const dstarPresets = parseDstarPresets("CQ=CQCQCQ,Info=I,Unlink=       U,REF030C=REF030CL");
    expect(dstarPresets).toEqual([
      { label: "CQ", urcall: "CQCQCQ" },
      { label: "Info", urcall: "       I" },
      { label: "Unlink", urcall: "       U" },
      { label: "REF030C", urcall: "REF030CL" },
    ]);
    const dvBase = createRadioChannel({
      name: "Tyler DV",
      callsign: "W5ETX",
      rxFreq: 147.12,
      txFreq: 147.87,
      offset: 0.75,
      offsetDir: "+",
      mode: "DV",
      urcall: "CQCQCQ",
      rpt1Call: "W5ETX  C",
      rpt2Call: "W5ETX  G",
    });
    const dvLocal = applyDstarDefaultsToChannel(dvBase, {
      urcall: "REF030CL",
      rpt2Mode: "LOCAL",
      digitalSquelch: "Code",
      dvCode: 42,
    });
    expect(dvLocal.urcall).toBe("REF030CL");
    expect(dvLocal.rpt1Call).toBe("W5ETX  C");
    expect(dvLocal.rpt2Call).toBeNull();
    expect(dvLocal.dvSquelch).toBe("Code");
    expect(dvLocal.dvCode).toBe(42);
    const dvPrefsNorm = normalizeUserPreferences({
      defaultDstarUrcall: "e",
      defaultDstarRpt2Mode: "LOCAL",
      defaultDstarDigitalSquelch: "Code",
      defaultDstarDvCode: 12,
      defaultDstarPresets: "Echo=E,Unlink=U",
    });
    expect(dvPrefsNorm.defaultDstarUrcall).toBe("       E");
    expect(dvPrefsNorm.defaultDstarRpt2Mode).toBe("LOCAL");
    expect(dvPrefsNorm.defaultDstarDigitalSquelch).toBe("Code");
    expect(dvPrefsNorm.defaultDstarDvCode).toBe(12);
    expect(dvPrefsNorm.defaultDstarPresets).toBe("Echo=E,Unlink=U");

    const expanded = RadioIdProvider.duplicateChannelForTalkgroups(ch2);
    expect(expanded.length).toBe(5);
    expect(expanded[0].dmrId).toBe("9");
  });

  it("couples target radio bands and modes bidirectionally (Airband<->AM, WX/GMRS<->FM, DMR/DV<->amateur)", () => {
    const fmAmAirSpec: TargetRadioSpec = {
      ...SAMPLE_SPEC,
      supportedBands: ["2m", "70cm", "GMRS", "Airband", "WX"],
      supportedModes: ["FM", "AM", "DMR"],
    };
    expect(normalizeSupportedModes(["FM", "ANALOG", "DMR", "DIGITAL", "D-STAR"])).toEqual(["FM", "DV", "DMR"]);
    // Non-aviation default omits AM when Airband is unselected
    expect(defaultModesForRadio(fmAmAirSpec, ["2m", "70cm", "WX"], "ROUTE_CORRIDOR")).toEqual(["FM", "DMR"]);

    // Deselecting FM when DIGITAL/DMR is selected keeps DMR active and removes WX/GMRS
    const dm32StyleSpec: TargetRadioSpec = {
      ...fmAmAirSpec,
      supportedModes: ["FM", "AM", "DMR", "ANALOG", "DIGITAL"],
    };
    const fmOffDmrOnly = reconcileBandsAndModes({
      spec: dm32StyleSpec,
      bands: ["2m", "70cm", "WX"],
      modes: ["DMR", "DIGITAL"],
      changed: { kind: "mode", value: "FM", checked: false },
    });
    expect(fmOffDmrOnly.modes).toEqual(["DMR"]);
    expect(fmOffDmrOnly.bands).toEqual(["2m", "70cm"]);

    // Filtering out WX band or FM mode excludes CALL and WX channels cleanly
    const dmrOnlyAssembled = SequenceOrganizer.assemble({
      codeplugName: "DMR Only Filter Test",
      sequenceKeys: ["TEMPLATE:calling_channels", "ROUTE_PLAN", "TEMPLATE:noaa_wx_channels"],
      primaryChannels: [
        createRadioChannel({ name: "Tyler DMR", rxFreq: 444.85, txFreq: 449.85, mode: "DMR", colorCode: 1 }),
        createRadioChannel({ name: "Tyler FM", rxFreq: 147.2, txFreq: 147.8, mode: "FM" }),
      ],
      targetSpec: dm32StyleSpec,
      allowedBands: ["2m", "70cm"],
      allowedModes: ["DMR"],
    });
    expect(dmrOnlyAssembled.channels).toHaveLength(1);
    expect(dmrOnlyAssembled.channels[0].mode).toBe("DMR");
    expect(dmrOnlyAssembled.channels.some((c) => c.specialType === "CALLING" || c.specialType === "WX")).toBe(false);

    // Filtering out WX band (keeping FM) hides WX channels while keeping FM channels
    const noWxAssembled = SequenceOrganizer.assemble({
      codeplugName: "No WX Filter Test",
      sequenceKeys: ["TEMPLATE:calling_channels", "TEMPLATE:noaa_wx_channels"],
      primaryChannels: [],
      targetSpec: dm32StyleSpec,
      allowedBands: ["2m", "70cm"],
      allowedModes: ["FM"],
    });
    expect(noWxAssembled.channels.some((c) => c.specialType === "WX")).toBe(false);
    expect(noWxAssembled.channels.some((c) => c.specialType === "CALLING")).toBe(true);

    // Selecting Airband auto-selects AM
    const airOn = reconcileBandsAndModes({
      spec: fmAmAirSpec,
      bands: ["2m", "70cm", "Airband", "WX"],
      modes: ["FM", "DMR"],
      changed: { kind: "band", value: "Airband", checked: true },
    });
    expect(airOn.bands).toContain("Airband");
    expect(airOn.modes).toContain("AM");

    // Deselecting Airband on FM+AM rig auto-deselects AM
    const airOff = reconcileBandsAndModes({
      spec: fmAmAirSpec,
      bands: ["2m", "70cm", "WX"],
      modes: ["FM", "DMR", "AM"],
      changed: { kind: "band", value: "Airband", checked: false },
    });
    expect(airOff.bands).not.toContain("Airband");
    expect(airOff.modes).not.toContain("AM");

    // Selecting AM auto-selects Airband on FM+AM Airband rig
    const amOn = reconcileBandsAndModes({
      spec: fmAmAirSpec,
      bands: ["2m", "70cm", "WX"],
      modes: ["FM", "DMR", "AM"],
      changed: { kind: "mode", value: "AM", checked: true },
    });
    expect(amOn.bands).toContain("Airband");
    expect(amOn.modes).toContain("AM");

    // Deselecting AM auto-deselects Airband
    const amOff = reconcileBandsAndModes({
      spec: fmAmAirSpec,
      bands: ["2m", "70cm", "Airband", "WX"],
      modes: ["FM", "DMR"],
      changed: { kind: "mode", value: "AM", checked: false },
    });
    expect(amOff.bands).not.toContain("Airband");

    // Deselecting FM auto-deselects WX and GMRS (FM-only bands)
    const fmOff = reconcileBandsAndModes({
      spec: fmAmAirSpec,
      bands: ["2m", "70cm", "GMRS", "WX"],
      modes: ["DMR"],
      changed: { kind: "mode", value: "FM", checked: false },
    });
    expect(fmOff.bands).toEqual(["2m", "70cm"]);
    expect(fmOff.modes).toEqual(["DMR"]);

    // Selecting WX auto-selects FM
    const wxOn = reconcileBandsAndModes({
      spec: fmAmAirSpec,
      bands: ["2m", "70cm", "WX"],
      modes: ["DMR"],
      changed: { kind: "band", value: "WX", checked: true },
    });
    expect(wxOn.modes).toContain("FM");

    // Unchecking all amateur bands auto-deselects DMR
    const noHam = reconcileBandsAndModes({
      spec: fmAmAirSpec,
      bands: ["WX"],
      modes: ["FM", "DMR"],
      changed: { kind: "band", value: "2m", checked: false },
    });
    expect(noHam.modes).toEqual(["FM"]);

    // Selecting DMR when only WX is active auto-adds compatible amateur bands
    const dmrOn = reconcileBandsAndModes({
      spec: fmAmAirSpec,
      bands: ["WX"],
      modes: ["FM", "DMR"],
      changed: { kind: "mode", value: "DMR", checked: true },
    });
    expect(dmrOn.bands).toContain("2m");
    expect(dmrOn.bands).toContain("70cm");

    // All-mode D-STAR rig (IC-9700): DV/SSB/CW coupling & consistency pass without change hint
    const ic9700Spec: TargetRadioSpec = {
      ...SAMPLE_SPEC,
      supportedBands: ["2m", "70cm", "23cm"],
      supportedModes: ["FM", "AM", "SSB", "CW", "DV", "ANALOG"],
    };
    expect(defaultModesForRadio(ic9700Spec, ["2m", "70cm", "23cm"], "PROXIMITY_SEARCH")).toEqual([
      "FM",
      "DV",
      "AM",
      "SSB",
      "CW",
    ]);
    const dvOn = reconcileBandsAndModes({
      spec: ic9700Spec,
      bands: [],
      modes: ["DV"],
      changed: { kind: "mode", value: "DV", checked: true },
    });
    expect(dvOn.bands).toEqual(["2m", "70cm", "23cm"]);
    expect(dvOn.modes).toEqual(["DV"]);

    const ssbOn = reconcileBandsAndModes({
      spec: ic9700Spec,
      bands: [],
      modes: ["SSB"],
      changed: { kind: "mode", value: "SSB", checked: true },
    });
    expect(ssbOn.bands).toEqual(["2m", "70cm", "23cm"]);

    // Consistency pass without changed hint and empty fallback safety
    const consistent = reconcileBandsAndModes({
      spec: fmAmAirSpec,
      bands: ["Airband", "WX"],
      modes: ["FM"],
    });
    expect(consistent.bands).toContain("Airband");
    expect(consistent.modes).toContain("AM");

    const emptySafe = reconcileBandsAndModes({
      spec: fmAmAirSpec,
      bands: [],
      modes: [],
      changed: { kind: "mode", value: "FM", checked: false },
    });
    expect(emptySafe.bands.length).toBeGreaterThan(0);
    expect(emptySafe.modes.length).toBeGreaterThan(0);
  });
});
