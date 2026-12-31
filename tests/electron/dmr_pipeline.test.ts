/**
 * @file tests/electron/dmr_pipeline.test.ts — Comprehensive unit & integration tests for DMR Overrides, BrandMeister v2 / TGIF v1 clients, 3-tier waterfall, linked CPS exporters, and Hotspot Sync.
 * @project W5CDN RadioPlanner (w5cdn-radio-planner)
 * @author Eden Blackfoot-Hare (Eden Hare), W5CDN
 * @copyright Copyright (C) 2026 Eden Blackfoot-Hare (Eden Hare), W5CDN. All rights reserved.
 * @license GPL-3.0-only
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createConfigBackupZipBytes, restoreConfigBackupZipBytes } from "../../src/electron/main/backup";
import { buildGitHubBugReport, formatDiagnosticsDetails } from "../../src/electron/main/bugReport";
import {
  DmrOverridesManager,
  buildDmrCompositeKey,
  normalizeDmrRepeaterId,
  normalizeDmrTalkgroupEntry,
  serializeDmrOverridesToYaml,
  validateDmrOverrideEntry,
  validateDmrOverridesYaml,
} from "../../src/electron/main/dmrOverrides";
import {
  HOTSPOT_RX_GROUP_NAME,
  HOTSPOT_ZONE_NAME,
  applyDmrGatewayPrefix,
  buildCustomHotspotChannels,
  buildDmrArtifactsFromChannels,
  buildDmrFallbackNotice,
  buildFallbackHotspotChannels,
  buildRepeaterZoneName,
  buildRxGroupListName,
  collapseExpandedDmrRepeaters,
  expandDmrChannelsWithArtifacts,
  finalizeDmrZones,
  formatDmrResolutionSummaryTable,
  getEffectiveDmrLimits,
  isExplicitCustomDmrChannel,
  isHotspotChannel,
  isPrivateUtilityTalkgroup,
  isSimplexHotspotChannel,
  matchesDmrOverrideEntry,
  normalizeSimplexHotspotSlot,
  parseBulkHotspotTalkgroupsText,
  parseFallbackDmrTalkgroups,
  renderZoneNameTemplate,
  resolveDmrRepeater,
  resolveDmrZoneName,
  resolveTalkgroupCallType,
  stripDmrExpansionComment,
  syncHotspotChannels,
} from "../../src/electron/main/engines/dmrPlanner";
import {
  applyProximityZoneGrouping,
  applyZoneBankRule,
  assignManualZoneBank,
  computeProximityRingBounds,
  formatChannelZones,
  formatOverflowGroupName,
  getRadioZoneBankProfile,
  parseChannelZones,
  resolveChannelGroupName,
  summarizeZoneBankGroups,
  truncateGroupName,
} from "../../src/electron/main/engines/zonesBanks";
import {
  BTECH_ANALOG_ADDRESS_COLUMNS,
  BTECH_DIGITAL_ADDRESS_COLUMNS,
  BTECH_DMR6X2_CHANNEL_COLUMNS,
  BTECH_RADIO_ID_COLUMNS,
  BTECH_RX_GROUP_COLUMNS,
  BTECH_SCAN_LIST_COLUMNS,
  BTECH_TALKGROUP_COLUMNS,
  BTECH_ZONE_COLUMNS,
  RT_SYSTEMS_DMR6X2_MEMORY_COLUMNS,
  RT_SYSTEMS_GROUP_LIST_MAX_CONTACTS,
  RT_SYSTEMS_RADIO_ID_COLUMNS,
  RT_SYSTEMS_TALKGROUP_COLUMNS,
  RT_SYSTEMS_ZONE_MAX_CHANNELS,
  buildDmrRadioIdTable,
  createDmrCpsBundleZipBytes,
  exportBtechDmr6x2ChannelsCsv,
  exportCodeplugCsv,
  exportCustomCpsCsv,
  exportDmrCpsBundle,
  exportGenericCsv,
  exportOpenGd77ChannelsCsv,
  exportRtSystemsCsv,
  exportRtSystemsDmrMemoriesCsv,
  formatRtSystemsCtcss,
  formatRtSystemsDcsPolarity,
  formatRtSystemsToneMode,
  formatRtSystemsZoneChannelRef,
  isRtSystemsDmr6x2Spec,
  resolveCsvLineEnding,
} from "../../src/electron/main/exporters";
import {
  getCacheDir,
  getDmrOverridesFile,
  getExportsDir,
  getPlatformUserCacheDir,
  getSourceCacheDir,
} from "../../src/electron/main/paths";
import { ActivePlanSessionState } from "../../src/electron/main/workspace";
import {
  BrandMeisterClient,
  TgifClient,
  describeFetchError,
  fetchWithTransientRetry,
  normalizeBearerToken,
  normalizeBrandMeisterTalkgroups,
  normalizeTgifStaticTalkgroups,
} from "../../src/electron/main/providers/dmrNetworks";
import { RadioIdProvider, parseRadioIdRepeatersJson } from "../../src/electron/main/providers/radioId";
import { CallsignLookupService } from "../../src/electron/main/providers/callsignLookup";
import { RepeaterBookProvider, normalizeRepeaterRecord } from "../../src/electron/main/providers/repeaterbook";
import {
  INTERNET_CONNECTIVITY_PROBE_URL,
  type ServiceId,
  buildConfigHelp,
  diagnoseServiceFailure,
  getServiceHelpSpec,
  probeTargetConnectivity,
} from "../../src/electron/main/providers/serviceDiagnostics";
import { ApiRouter, formatChannelReportToneDigital } from "../../src/electron/main/router";
import { WebWorkspace } from "../../src/electron/main/workspace";
import { STATE_NAME_TO_ABBR, abbreviateStateName } from "../../src/electron/shared/sanitize";
import {
  TargetRadioSpec,
  createRadioChannel,
  radioChannelToTemplateItem,
  templateFileToRadioChannels,
} from "../../src/electron/shared/types";
import {
  DEFAULT_CHANNEL_TABLE_COLUMNS,
  defaultApiTokens,
  defaultUserPreferences,
  normalizeApiTokens,
  normalizeUserPreferences,
  sanitizeChannelTableColumns,
  validateRadioSpec,
  validateRecipe,
  validateTemplateFile,
} from "../../src/electron/shared/yamlDiagnostics";

function makeDmrSpec(overrides?: Partial<TargetRadioSpec>): TargetRadioSpec {
  return {
    id: "btech_dmr6x2",
    brand: "BTECH",
    model: "DMR-6X2",
    description: "Dual Band DMR",
    startChannel: 1,
    maxChannels: 4000,
    maxNameLength: 16,
    allowDots: true,
    allowSpaces: true,
    allowedSpecialChars: " -_./+",
    supportedBands: ["2m", "70cm"],
    supportedModes: ["FM", "DMR"],
    programmerType: "RT_SYSTEMS",
    columns: [
      "Channel Number",
      "Receive Frequency",
      "Transmit Frequency",
      "Channel Type",
      "Transmit Power",
      "Bandwidth",
      "Contact",
      "Contact Call Type",
      "Contact TG/DMR ID",
      "Radio ID",
      "Color Code",
      "Slot",
      "Rx Group List",
      "Channel Name",
      "Comment",
    ],
    ...overrides,
  };
}

function jsonHttpResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("DMR Pipeline — Overrides, BrandMeister v2, TGIF v1, Waterfall, CPS Export & Hotspot Sync", () => {
  let tmpDir: string;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp_dmr_test_"));
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // ─── Step 0: Paths, Prefs, Tokens & RepeaterBook DMR ID extraction ────────
  describe("Paths, Preferences, Tokens & RepeaterBook DMR ID Parsing", () => {
    it("resolves getDmrOverridesFile safely for default, relative, traversal, and absolute paths", () => {
      expect(getDmrOverridesFile(tmpDir)).toBe(path.join(tmpDir, "dmr_overrides.yaml"));
      expect(getDmrOverridesFile(tmpDir, "custom/my_dmr.yaml")).toBe(path.join(tmpDir, "custom", "my_dmr.yaml"));
      expect(getDmrOverridesFile(tmpDir, "../../etc/passwd")).toBe(path.join(tmpDir, "dmr_overrides.yaml"));
      const absTarget = path.join(tmpDir, "abs_overrides.yaml");
      expect(getDmrOverridesFile(tmpDir, absTarget)).toBe(absTarget);
    });

    it("resolves OS-native platform cache paths, RADIO_PLANNER_CACHE_DIR & cache_dir overrides, per-source subdirs, and .gitignore safety net", () => {
      // OS-native user cache paths (platformdirs semantics)
      expect(
        getPlatformUserCacheDir("w5cdn-radio-planner", "win32", { LOCALAPPDATA: "C:\\Users\\Test\\AppData\\Local" }),
      ).toBe(path.join("C:\\Users\\Test\\AppData\\Local", "w5cdn-radio-planner", "Cache"));
      expect(
        getPlatformUserCacheDir("w5cdn-radio-planner", "linux", { XDG_CACHE_HOME: "/tmp/xdg-cache" }),
      ).toBe(path.join("/tmp/xdg-cache", "w5cdn-radio-planner"));
      expect(getPlatformUserCacheDir("w5cdn-radio-planner", "linux", {})).toContain(
        path.join(".cache", "w5cdn-radio-planner"),
      );
      expect(getPlatformUserCacheDir("w5cdn-radio-planner", "darwin", {})).toContain(
        path.join("Library", "Caches", "w5cdn-radio-planner"),
      );

      // Preference cacheDir override & per-source cache directories
      const customCache = path.join(tmpDir, "custom_cache_root");
      expect(getCacheDir(tmpDir, customCache)).toBe(customCache);
      const bmDir = getSourceCacheDir("brandmeister", tmpDir, customCache);
      const rbDir = getSourceCacheDir("repeaterbook", tmpDir, customCache);
      const ridDir = getSourceCacheDir("radioid", tmpDir, customCache);
      expect(bmDir).toBe(path.join(customCache, "brandmeister"));
      expect(rbDir).toBe(path.join(customCache, "repeaterbook"));
      expect(ridDir).toBe(path.join(customCache, "radioid"));
      expect(fs.existsSync(bmDir)).toBe(true);
      expect(fs.existsSync(rbDir)).toBe(true);
      expect(fs.existsSync(ridDir)).toBe(true);

      // RADIO_PLANNER_CACHE_DIR env var takes highest precedence
      const prevEnv = process.env.RADIO_PLANNER_CACHE_DIR;
      const envCache = path.join(tmpDir, "env_cache_root");
      try {
        process.env.RADIO_PLANNER_CACHE_DIR = envCache;
        expect(getCacheDir(tmpDir, customCache)).toBe(envCache);
      } finally {
        if (prevEnv === undefined) delete process.env.RADIO_PLANNER_CACHE_DIR;
        else process.env.RADIO_PLANNER_CACHE_DIR = prevEnv;
      }

      // .gitignore safety net includes cache/
      const gitignore = fs.readFileSync(path.resolve(process.cwd(), ".gitignore"), "utf-8");
      expect(gitignore).toMatch(/^cache\/$/m);
    });

    it("normalizes new DMR preference defaults and API token fields", () => {
      const defPrefs = defaultUserPreferences();
      expect(defPrefs.dmrOverridesFile).toBe("dmr_overrides.yaml");
      expect(defPrefs.hotspotNetwork).toBe("BRANDMEISTER");
      expect(defPrefs.hotspotFreqMhz).toBe(438.8);
      expect(defPrefs.hotspotColorCode).toBe(1);

      const normPrefs = normalizeUserPreferences({
        dmrOverridesFile: "local_dmr.yaml",
        hotspotDmrId: "314800101",
        bmHotspotDmrId: "322490101",
        tgifHotspotDmrId: "322490102",
        hotspotNetwork: "tgif",
        hotspotFreqMhz: 439.125,
        hotspotColorCode: 7,
      });
      expect(normPrefs.dmrOverridesFile).toBe("local_dmr.yaml");
      expect(normPrefs.hotspotDmrId).toBe("314800101");
      expect(normPrefs.bmHotspotDmrId).toBe("322490101");
      expect(normPrefs.tgifHotspotDmrId).toBe("322490102");
      expect(normPrefs.hotspotNetwork).toBe("TGIF");
      expect(normPrefs.hotspotFreqMhz).toBe(439.125);
      expect(normPrefs.hotspotColorCode).toBe(7);

      // Legacy hotspotDmrId falls back into bmHotspotDmrId when bmHotspotDmrId is omitted
      const legacyPrefs = normalizeUserPreferences({ hotspotDmrId: "314800199" });
      expect(legacyPrefs.bmHotspotDmrId).toBe("314800199");

      const defTokens = defaultApiTokens();
      expect(defTokens.brandMeisterApiKey).toBeNull();
      expect(defTokens.tgifApiKey).toBeNull();

      const normTokens = normalizeApiTokens({
        brandMeisterApiKey: "eyJ.bm.jwt",
        tgifApiKey: "tgif-token-123",
      });
      expect(normTokens.brandMeisterApiKey).toBe("eyJ.bm.jwt");
      expect(normTokens.tgifApiKey).toBe("tgif-token-123");
    });

    it("extracts DMR ID and Color Code (including alternate keys & Notes fallback) and clears analog tone on DMR", () => {
      const ch = normalizeRepeaterRecord(
        {
          Callsign: "W5ETX",
          Frequency: "444.8500",
          "Input Freq": "449.8500",
          PL: "136.5",
          DMR: "Yes",
          "DMR Color Code": "1",
          "DMR ID": "314801",
          "Nearest City": "Tyler",
          State: "TX",
          Lat: "32.35",
          Long: "-95.30",
        },
        0,
      );
      expect(ch).not.toBeNull();
      expect(ch!.mode).toBe("DMR");
      expect(ch!.colorCode).toBe(1);
      expect(ch!.toneMode).toBe("None");
      expect(ch!.ctcss).toBe("None");
      expect(ch!.dmrRepeaterId).toBe("314801");

      // Alternate Color Code field & Notes CC fallback
      const chAlt = normalizeRepeaterRecord(
        {
          Callsign: "K5DMR",
          Frequency: "443.1000",
          "Input Freq": "448.1000",
          DMR: "Yes",
          "Color Code": "7",
        },
        1,
      );
      expect(chAlt!.mode).toBe("DMR");
      expect(chAlt!.colorCode).toBe(7);

      const chNotes = normalizeRepeaterRecord(
        {
          Callsign: "N5CC",
          Frequency: "442.5000",
          "Input Freq": "447.5000",
          DMR: "Yes",
          Notes: "BrandMeister repeater CC 4 TS1 Statewide",
        },
        2,
      );
      expect(chNotes!.mode).toBe("DMR");
      expect(chNotes!.colorCode).toBe(4);

      const analogCh = normalizeRepeaterRecord(
        {
          Callsign: "W5FM",
          Frequency: "146.9400",
          "Input Freq": "146.3400",
          "FM Analog": "Yes",
          "DMR ID": "314801",
        },
        3,
      );
      expect(analogCh!.dmrRepeaterId).toBeNull();
    });
  });

  // ─── Step 1: Local Repeater Override File Loader & Manager ────────────────
  describe("Step 1: Local DMR Repeater Override YAML Loader & Manager", () => {
    it("builds composite keys, normalizes IDs and talkgroups, and validates YAML formats", () => {
      expect(buildDmrCompositeKey(444.85, " w5etx ")).toBe("444.8500_W5ETX");
      expect(normalizeDmrRepeaterId("314801")).toBe("314801");
      expect(normalizeDmrRepeaterId("abc")).toBeUndefined();

      const tgDefault = normalizeDmrTalkgroupEntry({ tg: 3148, name: "Texas", ts: 1 });
      expect(tgDefault).toEqual({ tg: 3148, name: "Texas", ts: 1, static: true, call_type: "Group" });

      const tgPrivate = normalizeDmrTalkgroupEntry({
        tg: 9990,
        name: "Parrot",
        ts: 2,
        static: false,
        call_type: "Private",
      });
      expect(tgPrivate).toEqual({ tg: 9990, name: "Parrot", ts: 2, static: false, call_type: "Private" });

      expect(() => normalizeDmrTalkgroupEntry({ tg: 0, name: "Bad", ts: 1 })).toThrow();
      expect(() => normalizeDmrTalkgroupEntry({ tg: 9, name: "BadTS", ts: 3 })).toThrow();

      // Keyed YAML format (primary 6-digit ID + composite key fallback)
      const keyedYaml = `
repeaters:
  "314801":
    callsign: W5ETX
    output_freq: 444.85
    offset: 5.0
    color_code: 1
    network: BrandMeister
    talkgroups:
      - tg: 3148
        name: Texas Statewide
        ts: 1
        static: true
      - tg: 9990
        name: Parrot
        ts: 2
        static: false
        call_type: Private
  "442.8500_N5ETX":
    offset: 5.0
    color_code: 2
    network: c-Bridge
    talkgroups:
      - tg: 31488
        name: East TX Local
        ts: 2
        static: true
`;
      const parsedMap = validateDmrOverridesYaml(keyedYaml, "dmr_overrides.yaml");
      expect(parsedMap).toHaveLength(2);
      expect(parsedMap[0].id).toBe("314801");
      expect(parsedMap[0].talkgroups[0].call_type).toBe("Group");
      expect(parsedMap[0].talkgroups[1].call_type).toBe("Private");
      expect(parsedMap[1].id).toBeUndefined();
      expect(parsedMap[1].callsign).toBe("N5ETX");
      expect(parsedMap[1].output_freq).toBe(442.85);

      // List format
      const listYaml = `
overrides:
  - id: "312201"
    callsign: W5LA
    output_freq: 444.1
    offset: 5
    color_code: 1
    network: TGIF
    talkgroups:
      - tg: 31665
        name: TGIF Main
        ts: 2
        static: true
`;
      const parsedList = validateDmrOverridesYaml(listYaml);
      expect(parsedList).toHaveLength(1);
      expect(parsedList[0].id).toBe("312201");
      expect(validateDmrOverridesYaml("   ")).toEqual([]);

      // Validation errors
      expect(() => validateDmrOverrideEntry({ output_freq: 444.0, talkgroups: [{ tg: 9, name: "L", ts: 2 }] })).toThrow();
      expect(() => validateDmrOverrideEntry({ callsign: "W5X", output_freq: 444.0, talkgroups: [] })).toThrow();
    });

    it("supports DmrOverridesManager CRUD, primary ID lookup, composite key fallback, and YAML export/import", () => {
      const mgr = new DmrOverridesManager(tmpDir, "dmr_overrides.yaml");
      expect(mgr.listEntries()).toEqual([]);

      mgr.upsertEntry({
        id: "314801",
        callsign: "W5ETX",
        output_freq: 444.85,
        offset: 5.0,
        color_code: 1,
        network: "BrandMeister",
        talkgroups: [{ tg: 3148, name: "Texas", ts: 1, static: true, call_type: "Group" }],
      });
      mgr.upsertEntry({
        callsign: "N5ETX",
        output_freq: 442.85,
        offset: 5.0,
        color_code: 2,
        network: "c-Bridge",
        talkgroups: [{ tg: 31488, name: "ETX Local", ts: 2, static: true, call_type: "Group" }],
      });

      expect(mgr.listEntries()).toHaveLength(2);
      expect(mgr.findMatch("314801", 999.0, "OTHER")?.callsign).toBe("W5ETX");
      expect(mgr.findMatch(null, 442.85, "n5etx")?.network).toBe("c-Bridge");
      expect(mgr.findMatch("999999", 440.0, "NOBODY")).toBeNull();

      // Export & round-trip serialization
      const exported = mgr.exportYaml();
      expect(exported.filename).toBe("dmr_overrides.yaml");
      expect(exported.yaml).toContain("314801");
      expect(exported.yaml).toContain("442.8500_N5ETX");
      expect(serializeDmrOverridesToYaml(mgr.listEntries())).toContain("W5ETX");

      // Reload from disk
      const mgr2 = new DmrOverridesManager(tmpDir, "dmr_overrides.yaml");
      expect(mgr2.listEntries()).toHaveLength(2);

      // Import replace & merge
      const imported = mgr2.importYaml(
        `repeaters:\n  "310001":\n    callsign: K5NEW\n    output_freq: 443.1\n    offset: 5\n    color_code: 3\n    network: Local\n    talkgroups:\n      - tg: 9\n        name: Local 9\n        ts: 2\n        static: true\n`,
        "import.yaml",
        "replace",
      );
      expect(imported).toHaveLength(1);
      expect(mgr2.listEntries()).toHaveLength(1);
      expect(mgr2.deleteEntry("310001")).toBe(true);
      expect(mgr2.deleteEntry("310001")).toBe(false);

      // Switch path
      mgr2.setConfiguredPath("alt_overrides.yaml");
      expect(mgr2.getFilePath()).toBe(path.join(tmpDir, "alt_overrides.yaml"));
      expect(mgr2.listEntries()).toEqual([]);
    });
  });

  // ─── Step 2: BrandMeister API v2 & TGIF v1 Clients ────────────────────────
  describe("Step 2: BrandMeister API v2 & TGIF Static Talkgroups API v1 Clients", () => {
    it("normalizes bearer tokens and BrandMeister / TGIF response payloads", () => {
      expect(normalizeBearerToken("  Bearer eyJabc123  ")).toBe("eyJabc123");
      expect(normalizeBearerToken("raw-token")).toBe("raw-token");
      expect(normalizeBearerToken("   ")).toBeNull();

      const bmTgs = normalizeBrandMeisterTalkgroups([
        { talkgroup: 3148, slot: 1, name: "Texas" },
        { talkgroup: "3148", slot: 1, name: "Duplicate" },
        { group: 3100, slot: 0 },
      ]);
      expect(bmTgs).toHaveLength(2);
      expect(bmTgs[0]).toEqual({ talkgroup: 3148, slot: 1, name: "Texas", static: true });
      expect(bmTgs[1]).toEqual({ talkgroup: 3100, slot: 0, name: "TG 3100", static: true });

      const tgif = normalizeTgifStaticTalkgroups("3148001", {
        supports_ts1: false,
        supports_ts2: true,
        talkgroups: [
          { slot: 2, talkgroup: 31665 },
          { slot: 2, talkgroup: 31665 },
          { slot: 1, talkgroup: 4500, name: "TGIF Net" },
        ],
      });
      expect(tgif.supports_ts1).toBe(false);
      expect(tgif.supports_ts2).toBe(true);
      expect(tgif.talkgroups).toHaveLength(2);
      expect(tgif.talkgroups[0]).toEqual({ slot: 2, talkgroup: 31665 });
    });

    it("handles BrandMeister public GET, Bearer JWT auth, clean 404 -> null, and 24-hour disk cache TTL", async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        if (url.endsWith("/device/314801/talkgroup")) {
          expect(headers.Authorization).toBeUndefined();
          return jsonHttpResponse([
            { talkgroup: 3148, slot: 1, name: "Texas Statewide" },
            { talkgroup: 9, slot: 2, name: "Local 9" },
          ]);
        }
        if (url.endsWith("/device/314800101/talkgroup")) {
          expect(headers.Authorization).toBe("Bearer bm-jwt-token");
          return jsonHttpResponse([{ talkgroup: 3100, slot: 0, name: "USA" }]);
        }
        if (url.endsWith("/device/314801")) {
          return jsonHttpResponse({
            callsign: "W5ETX",
            rx: 444.85,
            tx: 449.85,
            colorcode: 1,
            city: "Tyler",
            description: "Tyler DMR",
          });
        }
        if (url.endsWith("/device/999404/talkgroup")) {
          return jsonHttpResponse({ error: "Not found" }, 404);
        }
        return jsonHttpResponse({}, 500);
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const cacheDir = path.join(tmpDir, "cache");
      const bmPublic = new BrandMeisterClient({ cacheDir });

      // 1. Public read-only fetch (no Authorization header)
      const now = 1_700_000_000_000;
      const tgs1 = await bmPublic.fetchDeviceTalkgroups("314801", { nowMs: now });
      expect(tgs1).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 2. Cache hit within 24h TTL -> does NOT hammer BM API
      const tgsCached = await bmPublic.fetchDeviceTalkgroups("314801", { nowMs: now + 60_000 });
      expect(tgsCached).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 3. Cache expiry after 24h TTL -> refetches
      const tgsRefetched = await bmPublic.fetchDeviceTalkgroups("314801", { nowMs: now + 25 * 3600 * 1000 });
      expect(tgsRefetched).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // 4. HTTP 404 returns null cleanly without throwing (and caches the 404)
      const notFound = await bmPublic.fetchDeviceTalkgroups("999404", { nowMs: now });
      expect(notFound).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const notFoundCached = await bmPublic.fetchDeviceTalkgroups("999404", { nowMs: now + 1000 });
      expect(notFoundCached).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(3);

      // 5. Device metadata endpoint
      const meta = await bmPublic.fetchDeviceMetadata("314801");
      expect(meta?.callsign).toBe("W5ETX");
      expect(meta?.colorCode).toBe(1);

      // 6. Authenticated hotspot lookup with Bearer JWT
      const bmAuth = new BrandMeisterClient({ cacheDir, apiKey: "bm-jwt-token" });
      expect(bmAuth.buildHeaders().Authorization).toBe("Bearer bm-jwt-token");
      const hsTgs = await bmAuth.fetchDeviceTalkgroups("314800101", { forceRefresh: true });
      expect(hsTgs).toEqual([{ talkgroup: 3100, slot: 0, name: "USA", static: true }]);

      // 7. Offline mode returns null cleanly
      const bmOffline = new BrandMeisterClient({ offlineOnly: true });
      expect(await bmOffline.fetchDeviceTalkgroups("314801")).toBeNull();
      expect(await bmOffline.fetchDeviceMetadata("314801")).toBeNull();
    });

    it("queries TGIF Static Talkgroups API v1 with Bearer auth and handles errors cleanly", async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        if (headers.Authorization !== "Bearer tgif-secret") {
          return jsonHttpResponse({ error: "Unauthorized" }, 401);
        }
        if (url.endsWith("/static-talkgroups/3148001")) {
          return jsonHttpResponse({
            supports_ts1: false,
            supports_ts2: true,
            talkgroups: [{ slot: 2, talkgroup: 31665 }],
          });
        }
        return jsonHttpResponse({ error: "Device offline" }, 404);
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const tgif = new TgifClient({ apiKey: "tgif-secret" });
      const res = await tgif.fetchStaticTalkgroups("3148001");
      expect(res.supports_ts2).toBe(true);
      expect(res.talkgroups).toEqual([{ slot: 2, talkgroup: 31665 }]);

      await expect(tgif.fetchStaticTalkgroups("999999")).rejects.toThrow(/not found|offline/i);
      await expect(tgif.fetchStaticTalkgroups("")).rejects.toThrow(/device DMR ID/i);

      const noKey = new TgifClient({ apiKey: null });
      await expect(noKey.fetchStaticTalkgroups("3148001")).rejects.toThrow(/not configured/i);

      const badKey = new TgifClient({ apiKey: "wrong-key" });
      await expect(badKey.fetchStaticTalkgroups("3148001")).rejects.toThrow(/rejected/i);

      const offlineTgif = new TgifClient({ apiKey: "tgif-secret", offlineOnly: true });
      await expect(offlineTgif.fetchStaticTalkgroups("3148001")).rejects.toThrow(/offline/i);
    });
  });

  // ─── Step 3, 4 & 6: 3-Tier Waterfall, Deduplication, Zones & Hotspot Sync ─
  describe("Steps 3, 4 & 6: Resolution Waterfall, Contact Deduplication, Zones, RX Groups & Hotspot Sync", () => {
    it("enforces override precedence (YAML override beats BM API and skips fetch)", async () => {
      const overrides = new DmrOverridesManager(tmpDir, "dmr_overrides.yaml");
      overrides.upsertEntry({
        id: "314801",
        callsign: "W5ETX",
        output_freq: 444.85,
        offset: 5.0,
        color_code: 3,
        network: "c-Bridge Override",
        talkgroups: [
          { tg: 31488, name: "East TX Override", ts: 1, static: true, call_type: "Group" },
          { tg: 9, name: "Local 9", ts: 2, static: true, call_type: "Group" },
        ],
      });

      const fetchSpy = vi.fn(async () =>
        jsonHttpResponse([{ talkgroup: 3100, slot: 1, name: "Should Not Be Used" }]),
      );
      globalThis.fetch = fetchSpy as unknown as typeof fetch;

      const bmClient = new BrandMeisterClient({ cacheDir: path.join(tmpDir, "cache") });
      const ch = createRadioChannel({
        name: "Tyler DMR",
        callsign: "W5ETX",
        rxFreq: 444.85,
        txFreq: 449.85,
        offset: 5.0,
        offsetDir: "+",
        mode: "DMR",
        colorCode: 1,
        dmrRepeaterId: "314801",
      });

      const resolved = await resolveDmrRepeater(ch, {
        overrides,
        bmClient,
        fallbackTalkgroups: parseFallbackDmrTalkgroups(),
      });

      expect(resolved.source).toBe("OVERRIDE");
      expect(resolved.status).toBe("VERIFIED");
      expect(resolved.colorCode).toBe(3);
      expect(resolved.talkgroups.map((t) => t.tg)).toEqual([31488, 9]);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("handles BM 404 fallback behavior and UNVERIFIED_NON_BM flagging", async () => {
      globalThis.fetch = vi.fn(async () => jsonHttpResponse({ error: "not found" }, 404)) as unknown as typeof fetch;

      const overrides = new DmrOverridesManager(tmpDir, "dmr_overrides.yaml");
      const bmClient = new BrandMeisterClient({ cacheDir: path.join(tmpDir, "cache") });
      const ch = createRadioChannel({
        name: "Longview DMR",
        callsign: "N5ETX",
        rxFreq: 442.85,
        txFreq: 447.85,
        offset: 5.0,
        offsetDir: "+",
        mode: "DMR",
        colorCode: 2,
        dmrRepeaterId: "319404",
      });

      const resolved = await resolveDmrRepeater(ch, {
        overrides,
        bmClient,
        fallbackTalkgroups: parseFallbackDmrTalkgroups("Local 9=9:2,Parrot=9990:2"),
      });

      expect(resolved.source).toBe("FALLBACK");
      expect(resolved.status).toBe("UNVERIFIED_NON_BM");
      expect(resolved.talkgroups.map((t) => t.tg)).toEqual([9, 9990]);
      expect(resolved.talkgroups[1].call_type).toBe("Private");
    });

    it("deduplicates Talkgroup Contacts across multiple repeaters, sets Private on 9990/4000, builds Zones & RX Group Lists", async () => {
      expect(isPrivateUtilityTalkgroup(9990)).toBe(true);
      expect(isPrivateUtilityTalkgroup(4000)).toBe(true);
      expect(isPrivateUtilityTalkgroup(3100)).toBe(false);
      expect(resolveTalkgroupCallType(9990)).toBe("Private");
      expect(resolveTalkgroupCallType(9990, "Group")).toBe("Group");
      expect(resolveTalkgroupCallType(3100, "Private")).toBe("Private");
      expect(resolveTalkgroupCallType(3100)).toBe("Group");
      expect(buildRepeaterZoneName({ callsign: "W5ETX", city: "Tyler", rxFreq: 444.85, name: "Tyler" })).toBe("W5ETX 444.85");
      expect(buildRxGroupListName("W5ETX", 2)).toBe("W5ETX TS2");

      const overrides = new DmrOverridesManager(tmpDir, "dmr_overrides.yaml");
      overrides.upsertEntry({
        id: "314801",
        callsign: "W5ETX",
        output_freq: 444.85,
        offset: 5.0,
        color_code: 1,
        network: "BrandMeister",
        talkgroups: [
          { tg: 3148, name: "Texas Statewide", ts: 1, static: true, call_type: "Group" },
          { tg: 9, name: "Local 9", ts: 2, static: true, call_type: "Group" },
          { tg: 9990, name: "Parrot", ts: 2, static: false, call_type: "Private" },
        ],
      });

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/314802/talkgroup")) {
          return jsonHttpResponse([
            { talkgroup: 3148, slot: 1, name: "Texas Statewide" }, // Duplicate TG across repeater #2
            { talkgroup: 3100, slot: 1, name: "USA Nationwide" },
            { talkgroup: 9, slot: 2, name: "Local 9" }, // Duplicate TG across repeater #2
          ]);
        }
        return jsonHttpResponse({}, 404);
      }) as unknown as typeof fetch;

      const bmClient = new BrandMeisterClient({ cacheDir: path.join(tmpDir, "cache") });
      const spec = makeDmrSpec();
      const channels = [
        createRadioChannel({ name: "Call 2m", rxFreq: 146.52, txFreq: 146.52, mode: "FM" }),
        createRadioChannel({
          name: "Tyler DMR",
          callsign: "W5ETX",
          city: "Tyler",
          rxFreq: 444.85,
          txFreq: 449.85,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          colorCode: 1,
          dmrRepeaterId: "314801",
        }),
        createRadioChannel({
          name: "Kilgore DMR",
          callsign: "W5KIL",
          city: "Kilgore",
          rxFreq: 443.4,
          txFreq: 448.4,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          colorCode: 1,
          dmrRepeaterId: "314802",
        }),
        createRadioChannel({
          name: "Unknown DMR",
          callsign: "K5UNK",
          city: "Lindale",
          rxFreq: 444.2,
          txFreq: 449.2,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          colorCode: 4,
          dmrRepeaterId: null,
        }),
      ];

      const res = await expandDmrChannelsWithArtifacts(channels, {
        overrides,
        bmClient,
        defaultTalkgroupsSpec: "Local 9=9:2,Parrot=9990:2",
        primaryDmrId: "3148999",
        radioSpec: spec,
      });

      expect(res.expandedRepeaterCount).toBe(3);
      expect(res.unverifiedCount).toBe(1);
      // 1 FM + 3 (W5ETX) + 3 (W5KIL) + 2 (K5UNK fallback) = 9 channels
      expect(res.channels).toHaveLength(9);

      // Every expanded DMR channel inherits primaryDmrId
      const dmrChs = res.channels.filter((c) => c.mode === "DMR");
      expect(dmrChs.every((c) => c.radioId === "3148999")).toBe(true);

      // Deduplicated Talkgroup Contacts: 9, 3100, 3148, plus standard utility Private Calls 4000 Disconnect & 9990 Parrot
      const contactIds = res.artifacts.contacts.map((c) => c.id);
      expect(contactIds).toEqual([9, 3100, 3148, 4000, 9990]);
      expect(res.artifacts.contacts.find((c) => c.id === 4000)).toEqual({
        id: 4000,
        name: "Disconnect",
        callType: "Private",
      });
      expect(res.artifacts.contacts.find((c) => c.id === 9990)?.callType).toBe("Private");
      expect(res.artifacts.contacts.find((c) => c.id === 3148)?.callType).toBe("Group");

      // Zones: 3 repeaters -> 3 zones
      expect(res.artifacts.zones.map((z) => z.name)).toEqual(["W5ETX 444.85", "W5KIL 443.40", "K5UNK 444.20"]);
      // 1-to-1 RX Group Lists: every Group Call talkgroup has a matching RX Group List with the same name & only that 1 contact
      expect(res.artifacts.rxGroupLists.some((g) => g.name === "Texas Statewide" && g.contacts.length === 1 && g.contacts[0] === "Texas Statewide")).toBe(true);
      expect(res.artifacts.rxGroupLists.some((g) => g.name === "Local 9" && g.contacts.length === 1 && g.contacts[0] === "Local 9")).toBe(true);
      expect(res.artifacts.rxGroupLists.every((g) => g.contacts.length === 1 && g.contacts[0] === g.name)).toBe(true);
      expect(res.artifacts.rxGroupLists.some((g) => g.contacts.includes("Parrot") || g.contacts.includes("Disconnect"))).toBe(false);

      // Summary table includes all 3 sources & UNVERIFIED_NON_BM manual review hint
      const summary = formatDmrResolutionSummaryTable(res.artifacts.resolutions);
      expect(summary).toContain("OVERRIDE");
      expect(summary).toContain("BRANDMEISTER");
      expect(summary).toContain("FALLBACK");
      expect(summary).toContain("UNVERIFIED_NON_BM");
      expect(summary).toContain("444.2000_K5UNK");
      expect(formatDmrResolutionSummaryTable([])).toContain("No DMR repeaters");

      // buildDmrArtifactsFromChannels standalone consistency
      const rebuilt = buildDmrArtifactsFromChannels(res.channels, res.artifacts.resolutions, spec);
      expect(rebuilt.contacts).toEqual(res.artifacts.contacts);

      // Analog-only codeplugs do not inject DMR utility contacts
      const analogOnly = buildDmrArtifactsFromChannels([res.channels[0]!], [], spec);
      expect(analogOnly.contacts).toEqual([]);
      expect(analogOnly.rxGroupLists).toEqual([]);
    });

    it("normalizes simplex hotspot slot (0 -> 2, 1 -> 2) and syncs BrandMeister & TGIF into My Hotspot zone", async () => {
      expect(normalizeSimplexHotspotSlot(0)).toBe(2);
      expect(normalizeSimplexHotspotSlot(1)).toBe(2);
      expect(normalizeSimplexHotspotSlot(2)).toBe(2);
      expect(normalizeSimplexHotspotSlot(null)).toBe(2);

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const parsed = new URL(String(input));
        if (parsed.hostname === "api.brandmeister.network" && parsed.pathname === "/v2/device/314800101/talkgroup") {
          return jsonHttpResponse([
            { talkgroup: 3148, slot: 0, name: "Texas Statewide" },
            { talkgroup: 9990, slot: 0, name: "Parrot" },
          ]);
        }
        if (parsed.hostname === "api.tgif.network" && parsed.pathname === "/v1/static-talkgroups/314800102") {
          return jsonHttpResponse({
            supports_ts1: false,
            supports_ts2: true,
            talkgroups: [
              { slot: 1, talkgroup: 31665 },
              { slot: 2, talkgroup: 4500 },
            ],
          });
        }
        return jsonHttpResponse({}, 404);
      }) as unknown as typeof fetch;

      const bmClient = new BrandMeisterClient({ cacheDir: path.join(tmpDir, "cache"), apiKey: "bm-jwt" });
      const tgifClient = new TgifClient({ apiKey: "tgif-token" });
      const spec = makeDmrSpec();

      const bmSync = await syncHotspotChannels({
        network: "BRANDMEISTER",
        hotspotDmrId: "314800101",
        freqMhz: 438.8,
        colorCode: 1,
        primaryDmrId: "3148001",
        bmClient,
        tgifClient,
        bmApiKey: "bm-jwt",
        radioSpec: spec,
      });
      expect(bmSync.zoneName).toBe(HOTSPOT_ZONE_NAME);
      expect(bmSync.channels).toHaveLength(2);
      // Simplex slot 0 from BM MUST be forced to Time Slot 2!
      expect(bmSync.channels.every((c) => c.timeSlot === 2)).toBe(true);
      expect(bmSync.channels.every((c) => c.rxFreq === 438.8 && c.txFreq === 438.8 && c.offset === 0)).toBe(true);
      expect(bmSync.channels.every((c) => c.zoneName === HOTSPOT_ZONE_NAME)).toBe(true);
      // 1-to-1 RX Group List: Group Call channel matches its talkgroup contact name; Private Call (Parrot 9990) has null
      expect(bmSync.channels.find((c) => c.dmrId === "3148")?.rxGroupList).toBe("Texas Statewide");
      expect(bmSync.channels.find((c) => c.dmrId === "9990")?.rxGroupList).toBeNull();
      expect(bmSync.contacts.find((c) => c.id === 9990)?.callType).toBe("Private");

      const tgifSync = await syncHotspotChannels({
        network: "TGIF",
        hotspotDmrId: "314800102",
        freqMhz: 439.25,
        colorCode: 2,
        primaryDmrId: "3148001",
        bmClient,
        tgifClient,
        tgifApiKey: "tgif-token",
        radioSpec: spec,
      });
      expect(tgifSync.zoneName).toBe(HOTSPOT_ZONE_NAME);
      expect(tgifSync.channels).toHaveLength(2);
      expect(tgifSync.channels.every((c) => c.timeSlot === 2)).toBe(true);
      expect(tgifSync.channels[0].dmrId).toBe("31665");

      // Error branches: missing ID, 404 BM hotspot, empty TG list
      await expect(
        syncHotspotChannels({
          network: "BRANDMEISTER",
          hotspotDmrId: "",
          freqMhz: 438.8,
          colorCode: 1,
          bmClient,
          tgifClient,
        }),
      ).rejects.toThrow(/Hotspot DMR ID is required/i);

      await expect(
        syncHotspotChannels({
          network: "BRANDMEISTER",
          hotspotDmrId: "999404",
          freqMhz: 438.8,
          colorCode: 1,
          bmClient,
          tgifClient,
        }),
      ).rejects.toThrow(/not found/i);

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/device/314800199/talkgroup")) return jsonHttpResponse([]);
        if (url.endsWith("/device/314800199")) {
          return jsonHttpResponse({ callsign: "W5CDN", rx: 431.15, tx: 431.15, colorcode: 1 });
        }
        return jsonHttpResponse([], 200);
      }) as unknown as typeof fetch;
      await expect(
        syncHotspotChannels({
          network: "BRANDMEISTER",
          hotspotDmrId: "314800199",
          freqMhz: 438.8,
          colorCode: 1,
          bmClient,
          tgifClient,
        }),
      ).rejects.toThrow(/0 static talkgroups/i);

      // When useFallbackIfEmpty=true, populates My Hotspot with fallback talkgroups on TS2
      const fallbackHs = await syncHotspotChannels({
        network: "BRANDMEISTER",
        hotspotDmrId: "314800199",
        freqMhz: 431.15,
        colorCode: 1,
        primaryDmrId: "3224901",
        bmClient,
        tgifClient,
        useFallbackIfEmpty: true,
        defaultTalkgroupsSpec: "Local 9=9:2,Parrot=9990:2,Statewide=3148:1",
        radioSpec: spec,
      });
      expect(fallbackHs.channels).toHaveLength(3);
      expect(fallbackHs.channels.every((c) => c.timeSlot === 2 && c.zoneName === HOTSPOT_ZONE_NAME)).toBe(true);
      expect(fallbackHs.channels.map((c) => c.dmrId)).toEqual(["9", "9990", "3148"]);
    });
  });

  // ─── Step 5: Linked CPS Exporters (BTECH/RT Systems & OpenGD77) ──────────
  describe("Step 5: Linked DMR CPS Exporters (BTECH/RT Systems & OpenGD77)", () => {
    it("exports linked BTECH/RT Systems & OpenGD77 CSV bundles and ZIP archive without user.csv", async () => {
      const spec = makeDmrSpec();
      const channels = [
        createRadioChannel({
          number: 1,
          name: "Tyler Texas",
          callsign: "W5ETX",
          rxFreq: 444.85,
          txFreq: 449.85,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          bandwidth: "12.5KHz",
          colorCode: 1,
          timeSlot: 1,
          dmrId: "3148",
          contact: "Texas Statewide",
          dmrCallType: "Group",
          dmrRepeaterId: "314801",
          rxGroupList: "W5ETX TS1",
          zoneName: "W5ETX 444.85",
          radioId: "3148001",
        }),
        createRadioChannel({
          number: 2,
          name: "Tyler Parrot",
          callsign: "W5ETX",
          rxFreq: 444.85,
          txFreq: 449.85,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          bandwidth: "12.5KHz",
          colorCode: 1,
          timeSlot: 2,
          dmrId: "9990",
          contact: "Parrot",
          dmrCallType: "Private",
          dmrRepeaterId: "314801",
          rxGroupList: "W5ETX TS2",
          zoneName: "W5ETX 444.85",
          radioId: "3148001",
        }),
        createRadioChannel({
          number: 3,
          name: "Kilgore Texas",
          callsign: "W5KIL",
          rxFreq: 443.4,
          txFreq: 448.4,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          bandwidth: "12.5KHz",
          colorCode: 1,
          timeSlot: 1,
          dmrId: "3148",
          contact: "Texas Statewide",
          dmrCallType: "Group",
          dmrRepeaterId: "314802",
          rxGroupList: "W5KIL TS1",
          zoneName: "W5KIL 443.40",
          radioId: "3148001",
        }),
      ];

      // RT Systems channel CSV reflects Private Call, Radio ID, and 1-to-1 per-talkgroup Rx Group List
      const rtCsv = exportRtSystemsCsv(channels, spec);
      expect(rtCsv).toContain("Private Call");
      expect(rtCsv).toContain("3148001");
      expect(rtCsv).toContain("Slot 1,Texas Statewide,Tyler Texas");
      expect(rtCsv).toContain("Slot 2,None,Tyler Parrot");

      // Custom CPS column mappings support all new DMR CIR fields
      const customSpec = makeDmrSpec({
        programmerType: "VENDOR_CPS",
        columnMappings: [
          { header: "Name", source: "name" },
          { header: "CallType", source: "dmrCallType" },
          { header: "RxGrp", source: "rxGroupList" },
          { header: "Zone", source: "zoneName" },
          { header: "RadioID", source: "radioId" },
          { header: "RptID", source: "dmrRepeaterId" },
        ],
      });
      const customCsv = exportCustomCpsCsv(channels, customSpec);
      expect(customCsv).toContain("Group Call,Texas Statewide,W5ETX 444.85,3148001,314801");
      expect(customCsv).toContain("Private Call,,W5ETX 444.85,3148001,314801");

      // Linked BTECH CPS bundle
      const btechBundle = exportDmrCpsBundle(channels, spec, {
        format: "BTECH_CPS",
        baseFilename: "east_tx_dmr",
      });
      expect(btechBundle.files.map((f) => f.role)).toEqual([
        "radio_id",
        "talkgroups",
        "rx_groups",
        "channels",
        "zones",
        "scan_list",
        "analog_address",
        "digital_address",
      ]);
      expect(btechBundle.files.some((f) => f.filename.toLowerCase().includes("user"))).toBe(false);
      const btechRadioIdFile = btechBundle.files.find((f) => f.role === "radio_id")!;
      expect(btechRadioIdFile.csvContent).toContain('"No.","Radio ID","Name"');
      expect(btechRadioIdFile.csvContent).toContain('"1","3148001","My Radio"');
      const tgFile = btechBundle.files.find((f) => f.role === "talkgroups")!;
      // TG 3148 used twice -> 3 unique rows (3148 Texas Statewide, 4000 Disconnect utility, 9990 Parrot)
      expect(tgFile.rowCount).toBe(3);
      expect(tgFile.csvContent).toContain('"3148","Texas Statewide","Group Call"');
      expect(tgFile.csvContent).toContain('"4000","Disconnect","Private Call"');
      expect(tgFile.csvContent).toContain('"9990","Parrot","Private Call"');
      const btechRxFile = btechBundle.files.find((f) => f.role === "rx_groups")!;
      expect(btechRxFile.csvContent).toContain('"Texas Statewide","Texas Statewide"');
      expect(btechRxFile.csvContent).not.toContain("Parrot");
      expect(btechRxFile.csvContent).not.toContain("Disconnect");
      const btechChFile = btechBundle.files.find((f) => f.role === "channels")!;
      const parrotRow = btechChFile.csvContent.split(/\r?\n/).find((l) => l.includes('"Tyler Parrot"'))!;
      // Private-Call-only TS2 slot falls back to "None" RX Group List instead of dangling "W5ETX TS2"
      expect(parrotRow).not.toContain('"W5ETX TS2"');
      expect(parrotRow).toContain('"None"');
      const zonesFile = btechBundle.files.find((f) => f.role === "zones")!;
      expect(zonesFile.csvContent).toContain('"W5ETX 444.85","Tyler Texas|Tyler Parrot"');

      // OpenGD77 CPS bundle
      const ogdChannels = exportOpenGd77ChannelsCsv(channels, spec);
      expect(ogdChannels).toContain("Channel Number,Channel Name,Channel Type");
      expect(ogdChannels).toContain("Tyler Texas,Digital,444.85000,449.85000,12.5,1,1,Texas Statewide,Texas Statewide,3148001");
      expect(ogdChannels).toContain("Tyler Parrot,Digital,444.85000,449.85000,12.5,1,2,Parrot,None,3148001");

      const ogdBundle = exportDmrCpsBundle(channels, spec, { format: "OPENGD77" });
      expect(ogdBundle.files.map((f) => f.filename)).toEqual(["Channels.csv", "Contacts.csv", "TG_Lists.csv", "Zones.csv"]);
      const ogdContactsCsv = ogdBundle.files.find((f) => f.filename === "Contacts.csv")!.csvContent;
      expect(ogdContactsCsv).toContain("Parrot,9990,Private,Disabled");
      expect(ogdContactsCsv).toContain("Disconnect,4000,Private,Disabled");
      const ogdTgListsCsv = ogdBundle.files.find((f) => f.filename === "TG_Lists.csv")!.csvContent;
      expect(ogdTgListsCsv).toContain("Texas Statewide,Texas Statewide");
      expect(ogdTgListsCsv).not.toContain("Parrot");
      expect(ogdTgListsCsv).not.toContain("Disconnect");
      const ogdBundleChCsv = ogdBundle.files.find((f) => f.filename === "Channels.csv")!.csvContent;
      expect(ogdBundleChCsv).toContain("Tyler Parrot,Digital,444.85000,449.85000,12.5,1,2,Parrot,None,3148001");

      // ZIP archive creation (clean native CSV filenames without long plan/path prefixes)
      const zipBytes = await createDmrCpsBundleZipBytes(btechBundle);
      const zip = await JSZip.loadAsync(zipBytes);
      expect(Object.keys(zip.files)).toContain("radioid.csv");
      expect(Object.keys(zip.files)).toContain("talkgroups.csv");
      expect(Object.keys(zip.files)).toContain("rxgroups.csv");
      expect(Object.keys(zip.files)).toContain("channel.csv");
      expect(Object.keys(zip.files)).toContain("zones.csv");
      expect(Object.keys(zip.files)).toContain("scanlist.csv");
      expect(Object.keys(zip.files)).toContain("analog_address.csv");
      expect(Object.keys(zip.files)).toContain("digital_address.csv");
      expect(Object.keys(zip.files)).toContain("README_FIRST.txt");
      expect(Object.keys(zip.files)).not.toContain("dmr_resolution_summary.txt");
    });
  });

  // ─── End-to-End Router, Backup & Session Integration ──────────────────────
  describe("ApiRouter DMR Endpoints, Session Persistence & Backup Integration", () => {
    it("exercises all /api/dmr/* endpoints, /api/codeplug/expand-dmr, /api/codeplug/export-dmr-bundle, and backup restore", async () => {
      const workspace = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const router = new ApiRouter(workspace, "0.6.3");

      const call = async (method: string, pathname: string, body?: unknown) => {
        const res = await router.handle({
          method,
          pathname,
          query: new URLSearchParams(),
          bodyText: body !== undefined ? JSON.stringify(body) : undefined,
        });
        return res;
      };

      // Save DMR prefs + BM/TGIF API keys
      const prefRes = await call("PUT", "/api/preferences", {
        primaryDmrId: "3148001",
        dmrOverridesFile: "dmr_overrides.yaml",
        hotspotDmrId: "314800101",
        hotspotNetwork: "BRANDMEISTER",
        hotspotFreqMhz: 438.8,
        hotspotColorCode: 1,
        brandMeisterApiKey: "bm-jwt-secret",
        tgifApiKey: "tgif-bearer-secret",
      });
      expect(prefRes.status).toBe(200);
      const prefJson = JSON.parse(String(prefRes.body));
      expect(prefJson.preferences.dmrOverridesFile).toBe("dmr_overrides.yaml");
      expect(prefJson.preferences.hotspotDmrId).toBe("314800101");

      // Upsert a local DMR override via POST /api/dmr/overrides
      const ovSave = await call("POST", "/api/dmr/overrides", {
        entry: {
          callsign: "W5ETX",
          output_freq: 444.85,
          offset: 5.0,
          color_code: 1,
          network: "BrandMeister",
          talkgroups: [
            { tg: 3148, name: "Texas Statewide", ts: 1, static: true, call_type: "Group" },
            { tg: 9, name: "Local 9", ts: 2, static: true, call_type: "Group" },
          ],
        },
      });
      expect(ovSave.status).toBe(200);
      expect(JSON.parse(String(ovSave.body)).overrides).toHaveLength(1);

      // List & export overrides YAML
      const ovList = await call("GET", "/api/dmr/overrides");
      expect(ovList.status).toBe(200);
      expect(JSON.parse(String(ovList.body)).overrides).toHaveLength(1);

      const ovExp = await call("GET", "/api/dmr/overrides/export");
      expect(ovExp.status).toBe(200);
      expect(String(ovExp.body)).toContain("444.8500_W5ETX");

      // Import overrides YAML
      const ovImp = await call("POST", "/api/dmr/overrides/import", {
        yaml_text: String(ovExp.body),
        filename: "dmr_overrides.yaml",
        mode: "merge",
      });
      expect(ovImp.status).toBe(200);
      expect(JSON.parse(String(ovImp.body)).count).toBe(1);

      // Backup & restore preserves dmr_overrides.yaml
      const backupZip = await createConfigBackupZipBytes(workspace, { includeTokens: false });
      const bZipParsed = await JSZip.loadAsync(backupZip);
      expect(Object.keys(bZipParsed.files)).toContain("dmr_overrides.yaml");
      const restoreRes = await restoreConfigBackupZipBytes(workspace, backupZip);
      expect(restoreRes.files).toContain("dmr_overrides.yaml");

      // Mock fetch BEFORE plan generation so tests never hit live external APIs (404 falls back to offline datasets; 200 for hotspot)
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/314800101/talkgroup")) {
          return jsonHttpResponse([{ talkgroup: 3100, slot: 0, name: "USA Nationwide" }]);
        }
        return jsonHttpResponse({}, 404);
      }) as unknown as typeof fetch;

      // Generate a route corridor plan on BTECH DMR-6X2 (includes offline DMR repeaters like W5ETX 444.85)
      const gen = await call("POST", "/api/plan/generate", {
        mode: "ROUTE_CORRIDOR",
        waypoints: ["Tyler, TX", "Shreveport, LA"],
        corridor_width: 25,
        radio_id: "btech_dmr6x2",
      });
      expect(gen.status).toBe(200);

      // Expand DMR using 3-tier waterfall
      const expDmr = await call("POST", "/api/codeplug/expand-dmr");
      expect(expDmr.status).toBe(200);
      const expJson = JSON.parse(String(expDmr.body));
      expect(expJson.dmr_artifacts.resolutions.some((r: { source: string }) => r.source === "OVERRIDE")).toBe(true);
      expect(expJson.dmr_artifacts.resolutions.some((r: { status: string }) => r.status === "UNVERIFIED_NON_BM")).toBe(true);
      const fallbackNotice = (expJson.notices || []).find(
        (n: { action?: string }) => n.action === "dmr_fallback_guide",
      );
      expect(fallbackNotice).toBeDefined();
      expect(fallbackNotice.level).toBe("info");
      expect(fallbackNotice.message).toContain("used your default talkgroups");
      expect(fallbackNotice.message).not.toContain("UNVERIFIED_NON_BM");
      expect(fallbackNotice.actionLabel).toBe("Details & How to Customize");

      // Direct unit checks for buildDmrFallbackNotice helper
      expect(buildDmrFallbackNotice(0, 3)).toBeNull();
      const singleNotice = buildDmrFallbackNotice(1, 4);
      expect(singleNotice?.level).toBe("info");
      expect(singleNotice?.message).toContain("1 of 4 DMR repeater used your default talkgroups");
      expect(singleNotice?.action).toBe("dmr_fallback_guide");
      const allNotice = buildDmrFallbackNotice(4, 4);
      expect(allNotice?.message).toContain("4 DMR repeaters used your default talkgroups");

      // GET /api/dmr/artifacts & report include summary table
      const artRes = await call("GET", "/api/dmr/artifacts");
      expect(artRes.status).toBe(200);
      expect(JSON.parse(String(artRes.body)).artifacts.summaryTableText).toContain("DMR Repeater Resolution Summary");

      const reportRes = await call("GET", "/api/codeplug/report");
      expect(reportRes.status).toBe(200);
      expect(JSON.parse(String(reportRes.body)).text).toContain("DMR Repeater Resolution Summary");

      // Export linked DMR CPS bundle (JSON + ZIP)
      const bundleJsonRes = await call("POST", "/api/codeplug/export-dmr-bundle", {
        format: "BTECH_CPS",
        filename: "route_dmr",
      });
      expect(bundleJsonRes.status).toBe(200);
      expect(JSON.parse(String(bundleJsonRes.body)).files).toHaveLength(8);

      const bundleZipRes = await call("POST", "/api/codeplug/export-dmr-bundle", {
        format: "OPENGD77",
        filename: "route_dmr",
        download_zip: true,
      });
      expect(bundleZipRes.status).toBe(200);
      expect(bundleZipRes.headers["Content-Type"]).toBe("application/zip");
      expect(Buffer.isBuffer(bundleZipRes.body)).toBe(true);

      // Sync Hotspot (BrandMeister slot 0 -> TS2 into My Hotspot zone)
      const hsRes = await call("POST", "/api/dmr/sync-hotspot", {
        network: "BRANDMEISTER",
        hotspot_dmr_id: "314800101",
        freq_mhz: 438.8,
        color_code: 1,
      });
      expect(hsRes.status).toBe(200);
      const hsJson = JSON.parse(String(hsRes.body));
      expect(hsJson.hotspot_sync.zone_name).toBe("My Hotspot");
      const hsChannels = hsJson.codeplug.channels.filter((c: { zoneName?: string }) => c.zoneName === "My Hotspot");
      expect(hsChannels).toHaveLength(1);
      expect(hsChannels[0].timeSlot).toBe(2);

      // Delete override endpoint
      const delRes = await call("DELETE", "/api/dmr/overrides/444.8500_W5ETX");
      expect(delRes.status).toBe(200);
      expect(JSON.parse(String(delRes.body)).overrides).toHaveLength(0);
    });

    it("supports standalone POST /api/dmr/sync-hotspot when no plan is currently active", async () => {
      const workspace = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const router = new ApiRouter(workspace, "0.6.3");

      await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ tgifApiKey: "tgif-secret-key", primaryDmrId: "3148001" }),
      });

      globalThis.fetch = vi.fn(async () =>
        jsonHttpResponse({
          supports_ts1: false,
          supports_ts2: true,
          talkgroups: [{ slot: 2, talkgroup: 31665 }],
        }),
      ) as unknown as typeof fetch;

      const res = await router.handle({
        method: "POST",
        pathname: "/api/dmr/sync-hotspot",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          network: "TGIF",
          hotspot_dmr_id: "314800105",
          freq_mhz: 439.1,
          color_code: 1,
        }),
      });
      expect(res.status).toBe(200);
      const body = JSON.parse(String(res.body));
      expect(body.active).toBe(true);
      expect(body.codeplug.name).toBe("My Hotspot");
      expect(body.codeplug.channels[0].timeSlot).toBe(2);
      expect(body.codeplug.channels[0].dmrId).toBe("31665");
    });

    it("enforces Zone Name Resolution Order (CLI/Route > Repeater Override > Global Strategy), merges matching names, and splits overflow zones without clipping suffixes", async () => {
      // 1. Validate radio.dmr.limits & recipe.dmr_zone YAML parsing
      const parsedSpec = validateRadioSpec({
        id: "test_dmr_ht",
        brand: "Test",
        model: "HT-1",
        maxChannels: 500,
        maxNameLength: 16,
        supportedBands: ["70cm"],
        supportedModes: ["DMR"],
        dmr: { limits: { max_zone_name_len: 12, max_channels_per_zone: 3 } },
      });
      expect(getEffectiveDmrLimits(parsedSpec)).toEqual({ max_zone_name_len: 12, max_channels_per_zone: 3 });

      const parsedRecipe = validateRecipe({
        mode: "ROUTE_CORRIDOR",
        name: "I-20 DMR",
        corridor: { waypoints: ["Tyler, TX", "Dallas, TX"], corridor_width_miles: 25 },
        dmr_zone: "Trip DMR",
      });
      expect(parsedRecipe.dmr_zone).toBe("Trip DMR");

      // 2. Unit test resolveDmrZoneName & renderZoneNameTemplate precedence
      expect(renderZoneNameTemplate("{city}, {state}", { city: "Tyler", state: "TX", callsign: "W5ETX", freq: 444.85 })).toBe("Tyler, TX");
      expect(
        resolveDmrZoneName({
          routeZoneOverride: "Trip DMR",
          repeaterZoneOverride: "East TX DMR",
          zoneStrategy: "single",
          defaultZoneName: "Default",
        }),
      ).toBe("Trip DMR");
      expect(
        resolveDmrZoneName({
          repeaterZoneOverride: "East TX DMR",
          zoneStrategy: "single",
          defaultZoneName: "Default",
        }),
      ).toBe("East TX DMR");
      expect(
        resolveDmrZoneName({
          zoneStrategy: "single",
          defaultZoneName: "My Single Zone",
        }),
      ).toBe("My Single Zone");
      expect(
        resolveDmrZoneName({
          zoneStrategy: "per_network",
          network: "c-Bridge",
        }),
      ).toBe("c-Bridge");

      // 3. Merging two repeaters with matching zone_name + multi-network per-TG override
      const overrides = new DmrOverridesManager(tmpDir, "dmr_overrides.yaml");
      overrides.upsertEntry({
        id: "314801",
        callsign: "W5ETX",
        output_freq: 444.85,
        offset: 5.0,
        color_code: 1,
        network: "BrandMeister",
        zone_name: "East TX DMR",
        talkgroups: [
          { tg: 3148, name: "TX Wide", ts: 1, static: true, call_type: "Group", network: "BrandMeister" },
          { tg: 31665, name: "TGIF Club", ts: 2, static: true, call_type: "Group", network: "TGIF" },
        ],
      });
      overrides.upsertEntry({
        id: "314802",
        callsign: "W5KIL",
        output_freq: 443.4,
        offset: 5.0,
        color_code: 1,
        network: "c-Bridge",
        zone_name: "East TX DMR",
        talkgroups: [
          { tg: 31488, name: "ETX Net", ts: 1, static: true, call_type: "Group", network: "c-Bridge" },
          { tg: 9, name: "Local 9", ts: 2, static: true, call_type: "Group", network: "c-Bridge" },
        ],
      });

      const bmClient = new BrandMeisterClient({ cacheDir: path.join(tmpDir, "cache"), offlineOnly: true });
      const rptChannels = [
        createRadioChannel({ name: "W5ETX", callsign: "W5ETX", city: "Tyler", state: "TX", rxFreq: 444.85, txFreq: 449.85, offset: 5, offsetDir: "+", mode: "DMR", colorCode: 1, dmrRepeaterId: "314801" }),
        createRadioChannel({ name: "W5KIL", callsign: "W5KIL", city: "Kilgore", state: "TX", rxFreq: 443.4, txFreq: 448.4, offset: 5, offsetDir: "+", mode: "DMR", colorCode: 1, dmrRepeaterId: "314802" }),
      ];

      // With max_channels_per_zone: 16 -> both repeaters merge into ONE zone "East TX DMR" (4 channels)
      const largeSpec = makeDmrSpec({ dmr: { limits: { max_zone_name_len: 16, max_channels_per_zone: 16 } } });
      const mergedRes = await expandDmrChannelsWithArtifacts(rptChannels, {
        overrides,
        bmClient,
        radioSpec: largeSpec,
        zoneStrategy: "per_repeater",
      });
      expect(mergedRes.artifacts.zones).toHaveLength(1);
      expect(mergedRes.artifacts.zones[0].name).toBe("East TX DMR");
      expect(mergedRes.artifacts.zones[0].channels).toHaveLength(4);
      // Verify per-talkgroup network preserved on expanded channels
      expect(mergedRes.channels.find((c) => c.dmrId === "31665")?.dmrNetwork).toBe("TGIF");
      expect(mergedRes.channels.find((c) => c.dmrId === "3148")?.dmrNetwork).toBe("BrandMeister");

      // With routeZoneOverride = "Very Long Trip DMR Zone" and limits { max_zone_name_len: 12, max_channels_per_zone: 3 }
      // 4 channels -> split into 2 overflow zones of 3 + 1 channels, each <= 12 chars with suffix intact ("Very Long 1", "Very Long 2")
      const overflowRes = await expandDmrChannelsWithArtifacts(rptChannels, {
        overrides,
        bmClient,
        radioSpec: parsedSpec,
        routeZoneOverride: "Very Long Trip DMR Zone",
      });
      expect(overflowRes.artifacts.zones).toHaveLength(2);
      expect(overflowRes.artifacts.zones[0].name).toBe("Very Long 1");
      expect(overflowRes.artifacts.zones[1].name).toBe("Very Long 2");
      expect(overflowRes.artifacts.zones[0].name.length).toBeLessThanOrEqual(12);
      expect(overflowRes.artifacts.zones[1].name.length).toBeLessThanOrEqual(12);
      expect(overflowRes.artifacts.zones[0].channels).toHaveLength(3);
      expect(overflowRes.artifacts.zones[1].channels).toHaveLength(1);
      expect(overflowRes.channels[0].zoneName).toBe("Very Long 1");
      expect(overflowRes.channels[3].zoneName).toBe("Very Long 2");

      // Direct finalizeDmrZones check with per_network strategy when no overrides set zone_name
      const netSpec = makeDmrSpec({ dmr: { limits: { max_zone_name_len: 10, max_channels_per_zone: 2 } } });
      const netChannels = [
        createRadioChannel({ name: "CH1", rxFreq: 444.85, mode: "DMR", zoneName: "BrandMeister" }),
        createRadioChannel({ name: "CH2", rxFreq: 444.85, mode: "DMR", zoneName: "BrandMeister" }),
        createRadioChannel({ name: "CH3", rxFreq: 444.85, mode: "DMR", zoneName: "BrandMeister" }),
      ];
      const fin = finalizeDmrZones(netChannels, netSpec);
      expect(fin.zones.map((z) => z.name)).toEqual(["BrandMei 1", "BrandMei 2"]);
      expect(fin.zones.every((z) => z.name.length <= 10)).toBe(true);
    });

    it("supports DMRGateway tg_prefix, duplex hotspot RF, default Low power, and multi-network hotspot merging", async () => {
      expect(applyDmrGatewayPrefix(31665, "TGIF", { TGIF: "7" })).toBe(731665);
      expect(applyDmrGatewayPrefix(3148, "BrandMeister", { TGIF: "7" })).toBe(3148);
      expect(applyDmrGatewayPrefix(31665, "TGIF", undefined, "7")).toBe(731665);
      expect(applyDmrGatewayPrefix(16777215, "TGIF", { TGIF: "99" })).toBe(16777215); // 24-bit guard

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const parsed = new URL(String(input));
        if (parsed.hostname === "api.brandmeister.network" && parsed.pathname === "/v2/device/314800101/talkgroup") {
          return jsonHttpResponse([{ talkgroup: 3148, slot: 1, name: "Texas" }]);
        }
        if (parsed.hostname === "api.tgif.network" && parsed.pathname === "/v1/static-talkgroups/314800101") {
          return jsonHttpResponse({
            supports_ts1: true,
            supports_ts2: true,
            talkgroups: [{ slot: 2, talkgroup: 31665 }],
          });
        }
        return jsonHttpResponse({}, 404);
      }) as unknown as typeof fetch;

      const bmClient = new BrandMeisterClient({ cacheDir: path.join(tmpDir, "cache"), apiKey: "bm-jwt" });
      const tgifClient = new TgifClient({ apiKey: "tgif-token" });

      // Duplex hotspot preserves TS1 & separate RX/TX frequencies + default Low power + DMRGateway prefix
      const duplexRes = await syncHotspotChannels({
        network: "BRANDMEISTER",
        hotspotDmrId: "314800101",
        rxFreqMhz: 439.2,
        txFreqMhz: 434.2,
        mode: "duplex",
        colorCode: 2,
        bmClient,
        tgifClient,
        bmApiKey: "bm-jwt",
      });
      expect(duplexRes.mode).toBe("duplex");
      expect(duplexRes.power).toBe("Low");
      expect(duplexRes.channels[0].timeSlot).toBe(1);
      expect(duplexRes.channels[0].rxFreq).toBe(439.2);
      expect(duplexRes.channels[0].txFreq).toBe(434.2);
      expect(duplexRes.channels[0].offsetDir).toBe("-");
      expect(duplexRes.channels[0].offset).toBe(5);
      expect(duplexRes.channels[0].power).toBe("Low");

      // Router multi-network merge (BM + TGIF with prefix "7" both inside My Hotspot)
      const workspace = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const router = new ApiRouter(workspace, "0.6.3");
      await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          brandMeisterApiKey: "bm-jwt",
          tgifApiKey: "tgif-token",
          hotspotDmrId: "314800101",
          hotspotMode: "simplex",
          hotspotPower: "Low",
          hotspotNetworkPrefixes: { TGIF: "7" },
        }),
      });
      await router.handle({
        method: "POST",
        pathname: "/api/dmr/sync-hotspot",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ network: "BRANDMEISTER", hotspot_dmr_id: "314800101", rx_freq: 438.8, mode: "simplex" }),
      });
      const mergedHs = await router.handle({
        method: "POST",
        pathname: "/api/dmr/sync-hotspot",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          network: "TGIF",
          hotspot_dmr_id: "314800101",
          rx_freq: 438.8,
          mode: "simplex",
          append: true,
        }),
      });
      expect(mergedHs.status).toBe(200);
      const mergedBody = JSON.parse(String(mergedHs.body));
      const hsIds = mergedBody.codeplug.channels.map((c: { dmrId: string }) => c.dmrId);
      expect(hsIds).toContain("3148");
      expect(hsIds).toContain("731665"); // DMRGateway prefix "7" applied!
    });

    it("tests and persists verification status pills for RepeaterBook, RadioID.net, BrandMeister (v2 authenticated getRepeater), and TGIF with separate ESSIDs", async () => {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        if (url.endsWith("api.brandmeister.network/v2/device/322490101/action/getRepeater")) {
          if (headers.Authorization === "Bearer good-bm-jwt") return jsonHttpResponse({ status: "ok" }, 200);
          if (headers.Authorization === "Bearer forbidden-bm-jwt") return jsonHttpResponse({ message: "Forbidden" }, 403);
          return jsonHttpResponse({ message: "Unauthenticated." }, 401);
        }
        const parsed = new URL(url);
        if (parsed.hostname === "api.brandmeister.network" && parsed.pathname === "/v2/device/322490101") {
          return jsonHttpResponse({ callsign: "W5CDN", rx: 431.15, tx: 431.15, colorcode: 1 }, 200);
        }
        if (parsed.hostname === "api.tgif.network" && parsed.pathname === "/v1/static-talkgroups/322490102") {
          return headers.Authorization === "Bearer good-tgif-key"
            ? jsonHttpResponse({ supports_ts1: false, supports_ts2: true, talkgroups: [{ slot: 2, talkgroup: 31665 }] }, 200)
            : jsonHttpResponse({ error: "Forbidden" }, 403);
        }
        if (parsed.hostname === "radioid.net" && parsed.pathname.startsWith("/api/dmr/user")) {
          return jsonHttpResponse({ results: [{ callsign: "W5CDN", id: 3148001 }] }, 200);
        }
        if (parsed.hostname === "www.repeaterbook.com" || parsed.hostname === "repeaterbook.com") {
          return jsonHttpResponse({ count: 1, results: [{ Callsign: "W5ETX" }] }, 200);
        }
        return jsonHttpResponse({}, 404);
      }) as unknown as typeof fetch;

      // Direct provider tests (BrandMeister verified authenticated endpoint /action/getRepeater)
      const bmClient = new BrandMeisterClient({ apiKey: "good-bm-jwt" });
      const bmOk = await bmClient.testApiKey("322490101");
      expect(bmOk.ok).toBe(true);
      expect(bmOk.message).toContain("W5CDN");
      expect((await bmClient.testApiKey("322490101", "bad-jwt")).ok).toBe(false);
      expect((await bmClient.testApiKey("322490101", "forbidden-bm-jwt")).ok).toBe(false);
      expect((await bmClient.testApiKey("999404", "good-bm-jwt")).ok).toBe(false);
      expect((await bmClient.testApiKey("", "good-bm-jwt")).ok).toBe(false);
      expect((await bmClient.testApiKey("322490101", "")).ok).toBe(false);

      const tgifClient = new TgifClient({ apiKey: "good-tgif-key" });
      expect((await tgifClient.testApiKey("322490102")).ok).toBe(true);
      expect((await tgifClient.testApiKey("322490102", "bad-key")).ok).toBe(false);
      expect((await tgifClient.testApiKey("")).ok).toBe(false);
      expect((await tgifClient.testApiKey("322490102", "")).ok).toBe(false);

      const ridProvider = new RadioIdProvider(false);
      const ridTest = await ridProvider.testConnection("W5CDN", "rid-key");
      expect(ridTest.ok).toBe(true);
      expect(ridTest.dmrId).toBe("3148001");

      // Router endpoints + separate bmHotspotDmrId & tgifHotspotDmrId persistence & reset on credential change
      const workspace = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const router = new ApiRouter(workspace, "0.6.3");
      const post = async (p: string, body: unknown) => {
        const res = await router.handle({
          method: "POST",
          pathname: p,
          query: new URLSearchParams(),
          bodyText: JSON.stringify(body),
        });
        return JSON.parse(String(res.body));
      };

      await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          repeaterBookApiKey: "rb-good-key",
          radioIdUsername: "W5CDN",
          brandMeisterApiKey: "good-bm-jwt",
          bmHotspotDmrId: "322490101",
          tgifApiKey: "good-tgif-key",
          tgifHotspotDmrId: "322490102",
        }),
      });

      expect((await post("/api/preferences/test-repeaterbook", {})).repeaterBookStatus).toBe("verified");
      expect((await post("/api/preferences/test-radioid", {})).radioIdStatus).toBe("verified");
      expect((await post("/api/preferences/test-brandmeister", {})).brandMeisterStatus).toBe("verified");
      expect((await post("/api/preferences/test-tgif", {})).tgifStatus).toBe("verified");

      // Reload & confirm all 4 verified statuses + independent ESSIDs persisted
      const prefsAfter = JSON.parse(
        String(
          (
            await router.handle({
              method: "GET",
              pathname: "/api/preferences",
              query: new URLSearchParams(),
            })
          ).body,
        ),
      ).preferences;
      expect(prefsAfter.repeaterBookStatus).toBe("verified");
      expect(prefsAfter.radioIdStatus).toBe("verified");
      expect(prefsAfter.brandMeisterStatus).toBe("verified");
      expect(prefsAfter.tgifStatus).toBe("verified");
      expect(prefsAfter.bmHotspotDmrId).toBe("322490101");
      expect(prefsAfter.tgifHotspotDmrId).toBe("322490102");

      // PATCH /api/codeplug/channels/:slot edits DMR Color Code, Time Slot, Repeater ID, TG ID & Contact
      await post("/api/plan/generate", {
        mode: "ROUTE_CORRIDOR",
        waypoints: ["Tyler, TX", "Shreveport, LA"],
        corridor_width: 25,
        radio_id: "btech_dmr6x2",
      });
      const patchRes = await router.handle({
        method: "PATCH",
        pathname: "/api/codeplug/channels/1",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          name: "DMR Edit",
          mode: "DMR",
          toneMode: "Tone",
          ctcss: "100.0",
          colorCode: 6,
          timeSlot: 2,
          dmrRepeaterId: "314801",
          dmrId: "3148",
          contact: "Texas Statewide",
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchedCh = JSON.parse(String(patchRes.body)).codeplug.channels[0];
      expect(patchedCh.mode).toBe("DMR");
      expect(patchedCh.colorCode).toBe(6);
      expect(patchedCh.timeSlot).toBe(2);
      expect(patchedCh.dmrRepeaterId).toBe("314801");
      expect(patchedCh.dmrId).toBe("3148");
      expect(patchedCh.contact).toBe("Texas Statewide");
      expect(patchedCh.toneMode).toBe("None");
      expect(patchedCh.ctcss).toBe("None");

      // Changing a key resets its status to "unverified"
      const resetRes = JSON.parse(
        String(
          (
            await router.handle({
              method: "PUT",
              pathname: "/api/preferences",
              query: new URLSearchParams(),
              bodyText: JSON.stringify({ brandMeisterApiKey: "different-bm-jwt", clearTgifApiKey: true }),
            })
          ).body,
        ),
      ).preferences;
      expect(resetRes.brandMeisterStatus).toBe("unverified");
      expect(resetRes.tgifStatus).toBe("unverified");
    });

    it("caches per-repeater BrandMeister JSONs (24h), RadioID datasets (7-day TTL + sync-users), and updates source cache dirs via cacheDir pref", async () => {
      const bmCacheDir = path.join(tmpDir, "cache", "brandmeister");
      const bmClient = new BrandMeisterClient({ cacheDir: bmCacheDir });
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/device/314801/talkgroup")) {
          return jsonHttpResponse([{ talkgroup: 3148, slot: 1, name: "Texas" }]);
        }
        if (url.endsWith("/user.csv")) {
          return new Response("RADIO_ID,CALLSIGN\n3148001,W5CDN\n", { status: 200 });
        }
        if (url.endsWith("/rptrs.json")) {
          return jsonHttpResponse({ rptrs: [{ id: 314801, callsign: "W5ETX" }] });
        }
        if (url.endsWith("/cbridge_rptr.csv")) {
          return new Response("id,callsign\n314802,N5ETX\n", { status: 200 });
        }
        return jsonHttpResponse({}, 404);
      }) as unknown as typeof fetch;

      await bmClient.fetchDeviceTalkgroups("314801");
      const perRptFile = bmClient.getRepeaterCachePath("314801");
      expect(perRptFile).toBe(path.join(bmCacheDir, "314801.json"));
      expect(fs.existsSync(perRptFile!)).toBe(true);

      const newBmDir = path.join(tmpDir, "moved_bm_cache");
      bmClient.setCacheDir(newBmDir);
      expect(bmClient.getRepeaterCachePath("314801")).toBe(path.join(newBmDir, "314801.json"));

      // RadioID 7-day cache + syncUsers()
      const ridDir = path.join(tmpDir, "cache", "radioid");
      const rid = new RadioIdProvider(false, ridDir);
      const now = Date.now();
      const firstSync = await rid.syncUsers({ nowMs: now });
      expect(firstSync.ok).toBe(true);
      expect(firstSync.downloaded).toEqual(["user.csv", "rptrs.json", "cbridge_rptr.csv"]);
      expect(rid.isCacheFileFresh("user.csv", now + 1000)).toBe(true);
      expect(rid.isCacheFileFresh("user.csv", now + 8 * 24 * 60 * 60 * 1000)).toBe(false);

      // Within 7-day TTL -> skips all 3 files unless forceRefresh is true
      const secondSync = await rid.syncUsers({ nowMs: now + 60_000 });
      expect(secondSync.skippedFresh).toEqual(["user.csv", "rptrs.json", "cbridge_rptr.csv"]);
      expect(secondSync.downloaded).toEqual([]);

      const forcedSync = await rid.syncUsers({ forceRefresh: true, nowMs: now + 60_000 });
      expect(forcedSync.downloaded).toEqual(["user.csv", "rptrs.json", "cbridge_rptr.csv"]);

      // Router PUT /api/preferences with cacheDir + GET /api/cache/status + POST /api/dmr/sync-users
      const workspace = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const router = new ApiRouter(workspace, "0.6.3");
      const customRoot = path.join(tmpDir, "override_cache_drive");
      const putRes = await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ cacheDir: customRoot }),
      });
      expect(putRes.status).toBe(200);
      expect(JSON.parse(String(putRes.body)).preferences.effectiveCacheDir).toBe(customRoot);

      const syncUsersRes = await router.handle({
        method: "POST",
        pathname: "/api/dmr/sync-users",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ force: true }),
      });
      expect(syncUsersRes.status).toBe(200);
      expect(JSON.parse(String(syncUsersRes.body)).downloaded).toHaveLength(3);

      const statusRes = await router.handle({
        method: "GET",
        pathname: "/api/cache/status",
        query: new URLSearchParams(),
      });
      expect(statusRes.status).toBe(200);
      const st = JSON.parse(String(statusRes.body));
      expect(st.cache_root).toBe(customRoot);
      expect(st.brandmeister_dir).toBe(path.join(customRoot, "brandmeister"));
      expect(st.repeaterbook_dir).toBe(path.join(customRoot, "repeaterbook"));
      expect(st.radioid_dir).toBe(path.join(customRoot, "radioid"));
      expect(st.radioid_files.every((f: { exists: boolean; fresh: boolean }) => f.exists && f.fresh)).toBe(true);
    });

    it("unwraps fetch cause codes, retries transient DNS errors, populates diagnostic URL/help on API failures, and includes Technical Details in bug reports", async () => {
      // 1. describeFetchError covers DNS, timeout, refused, TLS, and generic errors
      const dnsErr = Object.assign(new TypeError("fetch failed"), {
        cause: { code: "ENOTFOUND", hostname: "api.brandmeister.network", message: "getaddrinfo ENOTFOUND api.brandmeister.network" },
      });
      const dnsDesc = describeFetchError(dnsErr, "https://api.brandmeister.network/v2/device/322490101/action/getRepeater");
      expect(dnsDesc.code).toBe("ENOTFOUND");
      expect(dnsDesc.isTransient).toBe(true);
      expect(dnsDesc.summary).toContain("DNS lookup failed for api.brandmeister.network");
      expect(dnsDesc.help).toContain("DNS");

      const timeoutDesc = describeFetchError(Object.assign(new Error("The operation timed out"), { name: "TimeoutError" }), "https://api.tgif.network/v1/test");
      expect(timeoutDesc.isTransient).toBe(true);
      expect(timeoutDesc.summary).toContain("timed out");

      const refusedDesc = describeFetchError(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }), "https://api.tgif.network/v1/test");
      expect(refusedDesc.isTransient).toBe(false);
      expect(refusedDesc.summary).toContain("ECONNREFUSED");

      const certDesc = describeFetchError(Object.assign(new TypeError("fetch failed"), { cause: { code: "CERT_HAS_EXPIRED" } }), "https://api.brandmeister.network");
      expect(certDesc.summary).toContain("TLS/SSL");

      // 2. fetchWithTransientRetry retries once on transient ENOTFOUND and succeeds on attempt 2
      let attempts = 0;
      globalThis.fetch = vi.fn(async () => {
        attempts += 1;
        if (attempts === 1) throw dnsErr;
        return jsonHttpResponse({ ok: true }, 200);
      }) as unknown as typeof fetch;
      const retriedRes = await fetchWithTransientRetry("https://api.brandmeister.network/v2/test", { method: "GET" }, 1, 1);
      expect(retriedRes.status).toBe(200);
      expect(attempts).toBe(2);

      // 3. Persistent DNS error surfaces exact URL, errorCause, and troubleshooting help across all providers
      globalThis.fetch = vi.fn(async () => {
        throw dnsErr;
      }) as unknown as typeof fetch;

      const bmRes = await new BrandMeisterClient({ apiKey: "jwt" }).testApiKey("322490101");
      expect(bmRes.ok).toBe(false);
      expect(bmRes.url).toBe("https://api.brandmeister.network/v2/device/322490101/action/getRepeater");
      expect(bmRes.method).toBe("GET");
      expect(bmRes.errorCause).toContain("ENOTFOUND");
      expect(bmRes.help).toContain("DNS");

      const tgifRes = await new TgifClient({ apiKey: "tok" }).testApiKey("322490102");
      expect(tgifRes.ok).toBe(false);
      expect(tgifRes.url).toBe("https://api.tgif.network/v1/static-talkgroups/322490102");
      expect(tgifRes.errorCause).toContain("ENOTFOUND");
      expect(tgifRes.help).toBeTruthy();

      const ridRes = await new RadioIdProvider(false).testConnection("W5CDN");
      expect(ridRes.ok).toBe(false);
      expect(ridRes.url).toBe("https://radioid.net/api/dmr/user/?callsign=W5CDN");
      expect(ridRes.errorCause).toContain("ENOTFOUND");

      const rbRes = await new RepeaterBookProvider({ cacheDir: path.join(tmpDir, "rb"), offlineOnly: false }).testApiKey("rb-key");
      expect(rbRes.ok).toBe(false);
      expect(rbRes.url).toContain("repeaterbook.com/api/export.php");
      expect(rbRes.errorCause).toContain("ENOTFOUND");

      const qrzRes = await new CallsignLookupService("W5CDN", "secretpass").testQrzLogin();
      expect(qrzRes.ok).toBe(false);
      expect(qrzRes.url).toBe("https://xmldata.qrz.com/xml/current/");
      expect(qrzRes.errorCause).toContain("ENOTFOUND");
      expect(qrzRes.help).toBeTruthy();

      // 4. formatDiagnosticsDetails & buildGitHubBugReport include Technical Details and redact secrets
      const formatted = formatDiagnosticsDetails({
        url: "https://api.brandmeister.network/v2/device/322490101/action/getRepeater?token=supersecret",
        httpStatus: 502,
        errorCause: "ENOTFOUND",
      });
      expect(formatted).toContain("api.brandmeister.network");
      expect(formatted).toContain("[REDACTED]");
      expect(formatted).not.toContain("supersecret");

      const report = buildGitHubBugReport({
        appName: "W5CDN RadioPlanner",
        appVersion: "0.6.3",
        errorMessage: bmRes.message,
        context: "Preferences -> DMR -> BrandMeister",
        details: { url: bmRes.url, method: bmRes.method, errorCause: bmRes.errorCause },
      });
      expect(report.markdown).toContain("### Technical Details");
      expect(report.markdown).toContain("https://api.brandmeister.network/v2/device/322490101/action/getRepeater");
      expect(report.url).toContain("Technical%20Details");

      // Router POST /api/diagnostics/bug-report forwards details
      const workspace = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router = new ApiRouter(workspace, "0.6.3");
      const diagResp = await router.handle({
        method: "POST",
        pathname: "/api/diagnostics/bug-report",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          title: "BM unreachable",
          error: bmRes.message,
          context: "BrandMeister Key Test",
          details: { url: bmRes.url, method: "GET", errorCause: "ENOTFOUND" },
        }),
      });
      expect(diagResp.status).toBe(200);
      expect(JSON.parse(String(diagResp.body)).markdown).toContain("api.brandmeister.network/v2/device/322490101/action/getRepeater");
    });

    it("automatically downloads/caches RadioID.net rptrs.json (7-day TTL) and enriches DMR repeaters missing Color Code or DMR ID", async () => {
      const sampleRptrs = [
        {
          id: 314855,
          callsign: "K5VZC",
          frequency: "442.22500",
          color_code: 3,
          offset: "+5.000",
          ipsc_network: "BrandMeister",
          city: "Canton",
          state: "Texas",
        },
        {
          id: 314899,
          callsign: "W5ETX",
          frequency: "444.85000",
          color_code: 1,
          offset: "+5.000",
          ipsc_network: "c-Bridge",
          city: "Tyler",
          state: "Texas",
        },
      ];
      expect(parseRadioIdRepeatersJson(sampleRptrs)).toHaveLength(2);
      expect(parseRadioIdRepeatersJson({ rptrs: sampleRptrs })).toHaveLength(2);

      const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith("/rptrs.json")) {
          return jsonHttpResponse(sampleRptrs);
        }
        return jsonHttpResponse({}, 404);
      });
      globalThis.fetch = fetchSpy as unknown as typeof fetch;

      const ridDir = path.join(tmpDir, "cache", "radioid");
      const rid = new RadioIdProvider(false, ridDir);

      // DMR repeater from RepeaterBook missing CC and DMR ID (e.g. Canton K5VZC)
      const incompleteChannels = [
        createRadioChannel({
          name: "Canton 442.23",
          callsign: "K5VZC",
          rxFreq: 442.225,
          txFreq: 447.225,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          colorCode: null,
          dmrRepeaterId: null,
        }),
        createRadioChannel({
          name: "Tyler FM",
          callsign: "W5FM",
          rxFreq: 146.94,
          txFreq: 146.34,
          mode: "FM",
        }),
      ];

      const enriched = await rid.enrichDmrChannels(incompleteChannels);
      expect(enriched.downloadedCache).toBe(true);
      expect(enriched.enrichedCount).toBe(1);
      expect(enriched.channels[0].colorCode).toBe(3);
      expect(enriched.channels[0].dmrRepeaterId).toBe("314855");
      expect(enriched.channels[0].dmrNetwork).toBe("BrandMeister");
      expect(fs.existsSync(path.join(ridDir, "rptrs.json"))).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Subsequent lookup uses fresh local cache without re-fetching
      const matchById = rid.findRepeaterMatch("314899", null, null);
      expect(matchById?.callsign).toBe("W5ETX");
      expect(matchById?.colorCode).toBe(1);
      const cachedAgain = await rid.ensureRepeatersCached();
      expect(cachedAgain.ok).toBe(true);
      expect(cachedAgain.downloaded).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("sanitizes & persists channelTableColumns preferences and generates accurate scoped channel listings for DMR/D-STAR/FM/AM", async () => {
      // 1. sanitizeChannelTableColumns clamps widths & prevents hiding all columns
      const clamped = sanitizeChannelTableColumns({
        tx: { visible: false, width: 10 },
        loc: { visible: true, width: 9999 },
        power: { visible: true, width: 85 },
      });
      expect(clamped.tx).toEqual({ visible: false, width: 44 });
      expect(clamped.loc).toEqual({ visible: true, width: 600 });
      expect(clamped.power).toEqual({ visible: true, width: 85 });

      const allFalseInput: Record<string, { visible: boolean; width: number }> = {};
      for (const k of Object.keys(DEFAULT_CHANNEL_TABLE_COLUMNS)) {
        allFalseInput[k] = { visible: false, width: 100 };
      }
      const guarded = sanitizeChannelTableColumns(allFalseInput);
      expect(guarded.lcd.visible).toBe(true);
      expect(guarded.rx.visible).toBe(true);

      // 2. formatChannelReportToneDigital formats DMR, D-STAR, FM Tone/DCS/CSQ, and AM accurately
      expect(
        formatChannelReportToneDigital(
          createRadioChannel({ name: "DMR", rxFreq: 444.85, mode: "DMR", colorCode: 3, timeSlot: 2, dmrId: "3148" }),
        ),
      ).toBe("CC 3 TS2 TG 3148");
      expect(
        formatChannelReportToneDigital(
          createRadioChannel({ name: "DV", rxFreq: 444.1, mode: "DV", rpt1Call: "W5ETX  B", urcall: "CQCQCQ" }),
        ),
      ).toBe("W5ETX  B / CQCQCQ");
      expect(
        formatChannelReportToneDigital(
          createRadioChannel({ name: "FM", rxFreq: 147.2, mode: "FM", toneMode: "Tone", ctcss: "136.5" }),
        ),
      ).toBe("Tone 136.5");
      expect(
        formatChannelReportToneDigital(
          createRadioChannel({ name: "DCS", rxFreq: 444.5, mode: "FM", toneMode: "DCS", dcs: "023" }),
        ),
      ).toBe("DCS 023");
      expect(
        formatChannelReportToneDigital(createRadioChannel({ name: "AIR", rxFreq: 118.4, mode: "AM" })),
      ).toBe("AM");
      expect(
        formatChannelReportToneDigital(createRadioChannel({ name: "SIMP", rxFreq: 146.52, mode: "FM" })),
      ).toBe("CSQ");

      // 3. Router persists channelTableColumns & scopes GET /api/codeplug/report?slots=...&scope=selected
      const workspace = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router = new ApiRouter(workspace, "0.6.3");

      const putCols = await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          channelTableColumns: {
            power: { visible: true, width: 90 },
            zone: { visible: true, width: 150 },
            dup: { visible: false, width: 100 },
          },
        }),
      });
      expect(putCols.status).toBe(200);
      const savedCols = JSON.parse(String(putCols.body)).preferences.channelTableColumns;
      expect(savedCols.power).toEqual({ visible: true, width: 90 });
      expect(savedCols.zone).toEqual({ visible: true, width: 150 });
      expect(savedCols.dup.visible).toBe(false);

      await router.handle({
        method: "POST",
        pathname: "/api/plan/generate",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          mode: "ROUTE_CORRIDOR",
          waypoints: ["Tyler, TX", "Shreveport, LA"],
          corridor_width: 25,
          radio_id: "btech_dmr6x2",
        }),
      });
      // Edit slot #1 to a DMR channel with CC 5 TS2 TG 3148
      await router.handle({
        method: "PATCH",
        pathname: "/api/codeplug/channels/1",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          name: "Tyler DMR",
          mode: "DMR",
          colorCode: 5,
          timeSlot: 2,
          dmrId: "3148",
          contact: "Texas Statewide",
        }),
      });

      const scopedReportRes = await router.handle({
        method: "GET",
        pathname: "/api/codeplug/report",
        query: new URLSearchParams({ slots: "1,2", scope: "selected" }),
      });
      expect(scopedReportRes.status).toBe(200);
      const rep = JSON.parse(String(scopedReportRes.body));
      expect(rep.scope).toBe("selected");
      expect(rep.channels).toHaveLength(2);
      expect(rep.kpis.total_channels).toBe(2);
      expect(rep.text).toContain("CC 5 TS2 TG 3148");
      expect(rep.text).toContain("TX (MHz)");
      expect(rep.text).toContain("Selected Channels (2 of");
    });

    it("diagnoses target outages vs transient hiccups vs real config errors with specific instructions, links, and preserves verified status on transient outages", async () => {
      // 1. All 7 services have curated specs with https:// help links and fallback notes
      const allServices: ServiceId[] = ["brandmeister", "tgif", "radioid", "repeaterbook", "qrz", "nws", "github"];
      for (const svc of allServices) {
        const spec = getServiceHelpSpec(svc);
        expect(spec.serviceName.length).toBeGreaterThan(2);
        expect(spec.healthProbeUrl.startsWith("https://")).toBe(true);
        expect(spec.fallbackNote.length).toBeGreaterThan(10);
        expect(spec.docsLinks.length).toBeGreaterThan(0);
        expect(spec.docsLinks.every((l) => l.url.startsWith("https://"))).toBe(true);
      }

      // 2. buildConfigHelp covers specific service+reason scenarios with actionable steps & links
      expect(buildConfigHelp("brandmeister", "401").helpSteps.join(" ")).toContain("SelfCare");
      expect(buildConfigHelp("brandmeister", "missing_key").helpLinks[0].url).toContain("brandmeister.network");
      expect(buildConfigHelp("brandmeister", "missing_id").helpSteps[0]).toContain("9-digit");
      expect(buildConfigHelp("brandmeister", "403", { deviceId: "322490101" }).helpSteps[0]).toContain("322490101");
      expect(buildConfigHelp("brandmeister", "404", { deviceId: "322490101" }).helpSteps[0]).toContain("322490101");
      expect(buildConfigHelp("tgif", "401", { deviceId: "322490102" }).helpSteps.join(" ")).toContain("NOT your hotspot's DMR security password");
      expect(buildConfigHelp("tgif", "missing_key").helpLinks[0].url).toContain("tgif.network");
      expect(buildConfigHelp("tgif", "missing_id").helpSteps[0]).toContain("TGIF");
      expect(buildConfigHelp("tgif", "404", { deviceId: "322490102" }).helpSteps[0]).toContain("322490102");
      expect(buildConfigHelp("repeaterbook", "ua_mismatch", { userAgent: "MyApp/1.0" }).helpSteps.join(" ")).toContain("MyApp/1.0");
      expect(buildConfigHelp("repeaterbook", "missing_key").helpLinks[0].url).toContain("repeaterbook.com");
      expect(buildConfigHelp("radioid", "401").helpLinks[0].url).toContain("radioid.net");
      expect(buildConfigHelp("qrz", "missing").helpLinks[0].url).toContain("qrz.com");
      expect(buildConfigHelp("qrz", "auth_failed").helpSteps.join(" ")).toContain("Callook.info");
      expect(buildConfigHelp("nws", "error").helpLinks[0].url).toContain("weather.gov");
      expect(buildConfigHelp("github", "error").helpLinks[0].url).toContain("github.com");

      // 3. probeTargetConnectivity & diagnoseServiceFailure distinguish all 5 failure categories
      const dnsErr = Object.assign(new TypeError("fetch failed"), {
        cause: { code: "ENOTFOUND", hostname: "api.brandmeister.network" },
      });

      // (a) Target down while internet (1.1.1.1) is online -> transient_target_outage
      const targetOutageFetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === INTERNET_CONNECTIVITY_PROBE_URL) return new Response("ok", { status: 200 });
        throw dnsErr;
      }) as unknown as typeof fetch;
      const probeOutage = await probeTargetConnectivity("brandmeister", { fetchFn: targetOutageFetch });
      expect(probeOutage.targetStatus).toBe("unreachable");
      expect(probeOutage.internetReachable).toBe(true);
      const diagOutage = await diagnoseServiceFailure({
        serviceId: "brandmeister",
        url: "https://api.brandmeister.network/v2/device/322490101/action/getRepeater",
        error: dnsErr,
        fetchFn: targetOutageFetch,
      });
      expect(diagOutage.category).toBe("transient_target_outage");
      expect(diagOutage.isTransient).toBe(true);
      expect(diagOutage.canContinueWithoutService).toBe(true);
      expect(diagOutage.diagnosisSummary).toContain("internet connection is online");

      // (b) Target recovers on follow-up probe -> transient_hiccup
      const hiccupFetch = vi.fn(async () => jsonHttpResponse({ id: 3100 }, 200)) as unknown as typeof fetch;
      const diagHiccup = await diagnoseServiceFailure({
        serviceId: "brandmeister",
        error: dnsErr,
        fetchFn: hiccupFetch,
      });
      expect(diagHiccup.category).toBe("transient_hiccup");
      expect(diagHiccup.isTransient).toBe(true);
      expect(diagHiccup.targetStatus).toBe("reachable");

      // (c) Both target and internet unreachable -> transient_offline
      const offlineFetch = vi.fn(async () => {
        throw dnsErr;
      }) as unknown as typeof fetch;
      const diagOffline = await diagnoseServiceFailure({
        serviceId: "tgif",
        error: dnsErr,
        fetchFn: offlineFetch,
      });
      expect(diagOffline.category).toBe("transient_offline");
      expect(diagOffline.isTransient).toBe(true);
      expect(diagOffline.internetReachable).toBe(false);

      // (d) HTTP 503 & 429 -> transient_target_outage without needing extra probes
      const diag503 = await diagnoseServiceFailure({ serviceId: "repeaterbook", httpStatus: 503 });
      expect(diag503.category).toBe("transient_target_outage");
      expect(diag503.isTransient).toBe(true);
      const diag429 = await diagnoseServiceFailure({ serviceId: "repeaterbook", httpStatus: 429 });
      expect(diag429.category).toBe("transient_target_outage");
      expect(diag429.diagnosisSummary).toContain("rate-limiting");

      // (e) HTTP 401, missing key, & TLS cert error -> config_error (user error, NOT transient and NOT an app bug!)
      const diag401 = await diagnoseServiceFailure({ serviceId: "brandmeister", httpStatus: 401 });
      expect(diag401.category).toBe("config_error");
      expect(diag401.isTransient).toBe(false);
      expect(diag401.isUserError).toBe(true);

      const diagMissingTgif = await diagnoseServiceFailure({ serviceId: "tgif", errorCode: "missing_key" });
      expect(diagMissingTgif.category).toBe("config_error");
      expect(diagMissingTgif.isTransient).toBe(false);
      expect(diagMissingTgif.isUserError).toBe(true);
      expect(diagMissingTgif.diagnosisSummary).toContain("requires configuration");
      expect(diagMissingTgif.helpLinks[0].url).toContain("tgif.network");

      const certErr = Object.assign(new TypeError("fetch failed"), { cause: { code: "CERT_HAS_EXPIRED" } });
      const diagCert = await diagnoseServiceFailure({ serviceId: "brandmeister", error: certErr });
      expect(diagCert.category).toBe("config_error");
      expect(diagCert.isTransient).toBe(false);
      expect(diagCert.isUserError).toBe(true);

      // 4. Router preserves previously "verified" status pill when a transient remote outage occurs
      const workspace = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const router = new ApiRouter(workspace, "0.6.3");
      await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ brandMeisterApiKey: "good-jwt", bmHotspotDmrId: "322490101" }),
      });
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/action/getRepeater")) return jsonHttpResponse({ ok: true }, 200);
        return jsonHttpResponse({ callsign: "W5CDN" }, 200);
      }) as unknown as typeof fetch;
      const okRes = JSON.parse(
        String(
          (
            await router.handle({
              method: "POST",
              pathname: "/api/preferences/test-brandmeister",
              query: new URLSearchParams(),
              bodyText: "{}",
            })
          ).body,
        ),
      );
      expect(okRes.brandMeisterStatus).toBe("verified");

      // Simulate transient BrandMeister outage while internet is online
      globalThis.fetch = targetOutageFetch;
      const outageRes = JSON.parse(
        String(
          (
            await router.handle({
              method: "POST",
              pathname: "/api/preferences/test-brandmeister",
              query: new URLSearchParams(),
              bodyText: "{}",
            })
          ).body,
        ),
      );
      expect(outageRes.ok).toBe(false);
      expect(outageRes.diagnostic.isTransient).toBe(true);
      expect(outageRes.diagnostic.category).toBe("transient_target_outage");
      // Verified status MUST NOT be overwritten to "invalid" during a remote outage!
      expect(outageRes.brandMeisterStatus).toBe("verified");

      // NWS alerts offline returns transient diagnostic
      const offlineWs = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const offlineRouter = new ApiRouter(offlineWs, "0.6.3");
      const nwsResp = JSON.parse(
        String(
          (
            await offlineRouter.handle({
              method: "GET",
              pathname: "/api/nws/plan-alerts",
              query: new URLSearchParams({ states: "TX" }),
            })
          ).body,
        ),
      );
      expect(nwsResp.online).toBe(false);
      expect(nwsResp.diagnostic.isTransient).toBe(true);
      expect(nwsResp.diagnostic.serviceId).toBe("nws");

      // Target Radio bar include_calling toggle & DMR-only mode filtering hide CALL and WX channels cleanly
      await offlineRouter.handle({
        method: "POST",
        pathname: "/api/plan/generate",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          mode: "ROUTE_CORRIDOR",
          waypoints: ["Tyler, TX", "Shreveport, LA"],
          corridor_width: 25,
          radio_id: "btech_dmr6x2",
        }),
      });
      const callOff = JSON.parse(
        String(
          (
            await offlineRouter.handle({
              method: "POST",
              pathname: "/api/codeplug/update",
              query: new URLSearchParams(),
              bodyText: JSON.stringify({
                radio_id: "btech_dmr6x2",
                bands: ["2m", "70cm", "WX"],
                modes: ["FM", "DMR"],
                include_calling: false,
              }),
            })
          ).body,
        ),
      );
      expect(callOff.codeplug.channels.some((c: { specialType?: string }) => c.specialType === "CALLING")).toBe(false);

      const dmrOnlyUpd = JSON.parse(
        String(
          (
            await offlineRouter.handle({
              method: "POST",
              pathname: "/api/codeplug/update",
              query: new URLSearchParams(),
              bodyText: JSON.stringify({
                radio_id: "btech_dmr6x2",
                bands: ["2m", "70cm", "WX"],
                modes: ["DMR"],
                changed: { kind: "mode", value: "FM", checked: false },
                include_calling: true,
              }),
            })
          ).body,
        ),
      );
      expect(dmrOnlyUpd.recipe.radio_target.modes).toEqual(["DMR"]);
      expect(dmrOnlyUpd.codeplug.channels.every((c: { mode: string }) => c.mode === "DMR")).toBe(true);
      expect(dmrOnlyUpd.codeplug.channels.some((c: { specialType?: string }) => c.specialType === "CALLING" || c.specialType === "WX")).toBe(false);
    });

    it("deduplicates re-expanded DMR repeaters, auto-applies saved profiles, syncs sequence blocks live, and organizes radio-aware Zones & Banks", async () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      // 1. Unit tests for zonesBanks.ts pure helpers
      const dmrSpec = ws.radioMgr.getRadio("btech_dmr6x2");
      const bankSpec = ws.radioMgr.getRadio("icom_ic9700");
      const dmrProf = getRadioZoneBankProfile(dmrSpec);
      const bankProf = getRadioZoneBankProfile(bankSpec);
      expect(dmrProf.kind).toBe("zone");
      expect(dmrProf.label).toBe("Zone");
      expect(dmrProf.maxNameLength).toBe(16);
      expect(bankProf.kind).toBe("bank");
      expect(bankProf.label).toBe("Bank");
      expect(bankProf.supportsSplitBandBanks).toBe(true);

      expect(truncateGroupName("Very Long Zone Name Beyond 16 Chars", 16)).toBe("Very Long Zone N");
      expect(formatOverflowGroupName("East Texas DMR Zone", 2, 16)).toBe("East Texas DMR 2");
      expect(formatOverflowGroupName("X", 1, 1)).toBe("1");

      const sampleChannels = [
        createRadioChannel({ number: 1, name: "2m Call", rxFreq: 146.52, mode: "FM", specialType: "CALLING" }),
        createRadioChannel({ number: 2, name: "NOAA WX1", rxFreq: 162.55, mode: "FM", specialType: "WX" }),
        createRadioChannel({
          number: 3,
          name: "W5ETX",
          callsign: "W5ETX",
          rxFreq: 444.5,
          mode: "DMR",
          city: "Tyler",
          state: "TX",
          dmrNetwork: "BrandMeister",
          specialType: "REPEATERS",
        }),
        createRadioChannel({
          number: 4,
          name: "KTYR ATIS",
          callsign: "KTYR",
          rxFreq: 126.475,
          mode: "AM",
          specialType: "AVIATION",
        }),
        createRadioChannel({
          number: 5,
          name: "D-STAR Rpt",
          callsign: "W5DTR",
          rxFreq: 147.12,
          mode: "DV",
          city: "Dallas",
          state: "TX",
          specialType: "REPEATERS",
        }),
      ];
      expect(resolveChannelGroupName(sampleChannels[0], "BY_BAND")).toBe("2m");
      expect(resolveChannelGroupName(sampleChannels[1], "BY_BAND")).toBe("Weather");
      expect(resolveChannelGroupName(sampleChannels[2], "BY_MODE")).toBe("DMR Digital");
      expect(resolveChannelGroupName(sampleChannels[3], "BY_MODE")).toBe("AM Airband");
      expect(resolveChannelGroupName(sampleChannels[4], "BY_MODE")).toBe("D-STAR");
      expect(resolveChannelGroupName(sampleChannels[0], "BY_BLOCK")).toBe("Calling");
      expect(resolveChannelGroupName(sampleChannels[2], "BY_LOCATION")).toBe("Tyler TX");
      expect(resolveChannelGroupName(sampleChannels[2], "BY_REPEATER")).toBe("W5ETX");
      expect(resolveChannelGroupName(sampleChannels[2], "BY_NETWORK")).toBe("BrandMeister");
      expect(resolveChannelGroupName(sampleChannels[4], "BY_NETWORK")).toBe("D-STAR");
      expect(resolveChannelGroupName(sampleChannels[0], "SINGLE", "Road Trip")).toBe("Road Trip");
      expect(resolveChannelGroupName(sampleChannels[0], "CLEAR")).toBe("");

      // Overflow splitting with small cap + targetSlots subset filtering
      const tinyZoneSpec = { ...dmrSpec, dmr: { limits: { max_zone_name_len: 10, max_channels_per_zone: 2 } } };
      const bySingle = applyZoneBankRule(sampleChannels, "SINGLE", {
        radioSpec: tinyZoneSpec,
        customName: "LongTripZone",
      });
      expect(bySingle.groups.map((g) => g.name)).toEqual(["LongTrip 1", "LongTrip 2", "LongTrip 3"]);
      expect(bySingle.groups.every((g) => g.name.length <= 10)).toBe(true);

      const subsetRule = applyZoneBankRule(sampleChannels, "BY_BAND", {
        radioSpec: dmrSpec,
        targetSlots: [1, 2],
      });
      expect(subsetRule.affectedCount).toBe(2);
      expect(subsetRule.channels[0].zoneName).toBe("2m");
      expect(subsetRule.channels[1].zoneName).toBe("Weather");
      expect(subsetRule.channels[2].zoneName).toBeNull();

      // Manual assign + rename + clear
      const manualRes = assignManualZoneBank(sampleChannels, {
        slots: [1, 2],
        zoneName: "Emergency",
        radioSpec: dmrSpec,
      });
      expect(manualRes.affectedCount).toBe(2);
      expect(summarizeZoneBankGroups(manualRes.channels)).toEqual([{ name: "Emergency", count: 2, slots: [1, 2] }]);
      const renamedRes = assignManualZoneBank(manualRes.channels, {
        renameFrom: "Emergency",
        zoneName: "EMCOMM",
        radioSpec: dmrSpec,
      });
      expect(renamedRes.groups).toEqual([{ name: "EMCOMM", count: 2, slots: [1, 2] }]);
      const clearedRule = applyZoneBankRule(renamedRes.channels, "CLEAR", { radioSpec: dmrSpec });
      expect(clearedRule.groups).toEqual([]);

      // 2. Unit tests for stripDmrExpansionComment, collapseExpandedDmrRepeaters, and matchesDmrOverrideEntry
      expect(stripDmrExpansionComment("Club Rpt | DMR TG 9 (Local 9) TS2 [Local/FALLBACK] [UNVERIFIED_NON_BM]")).toBe(
        "Club Rpt",
      );
      expect(stripDmrExpansionComment("DMR TG 3148 (Texas) TS1 [BrandMeister/BRANDMEISTER]")).toBe("");
      const expandedDupes = [
        createRadioChannel({
          number: 1,
          name: "W5TST L9",
          callsign: "W5TST",
          rxFreq: 444.775,
          mode: "DMR",
          dmrRepeaterId: "314877",
          dmrId: "9",
          comment: "East TX | DMR TG 9 (Local 9) TS2 [Local/FALLBACK]",
        }),
        createRadioChannel({
          number: 2,
          name: "W5TST TX",
          callsign: "W5TST",
          rxFreq: 444.775,
          mode: "DMR",
          dmrRepeaterId: "314877",
          dmrId: "3148",
          comment: "East TX | DMR TG 3148 (Texas) TS1 [Local/FALLBACK]",
        }),
        createRadioChannel({
          number: 3,
          name: "HS Local",
          callsign: "HS0101",
          rxFreq: 438.8,
          mode: "DMR",
          zoneName: HOTSPOT_ZONE_NAME,
        }),
      ];
      const collapsed = collapseExpandedDmrRepeaters(expandedDupes);
      expect(collapsed).toHaveLength(2);
      expect(collapsed[0].comment).toBe("East TX");
      expect(collapsed[1].zoneName).toBe(HOTSPOT_ZONE_NAME);
      expect(matchesDmrOverrideEntry(expandedDupes[0], { id: "314877", callsign: "W5TST", output_freq: 444.775 })).toBe(
        true,
      );
      expect(matchesDmrOverrideEntry(expandedDupes[0], { callsign: "W5TST", output_freq: 444.775 })).toBe(true);
      expect(matchesDmrOverrideEntry(expandedDupes[2], { callsign: "HS0101", output_freq: 438.8 })).toBe(false);

      // 3. End-to-end router tests: sequence_order live update, auto-apply DMR profile, and /api/codeplug/assign-zones + PATCH zoneName
      const apiRouter = new ApiRouter(ws, "0.6.3");
      const callApi = (method: string, pathname: string, body?: unknown) =>
        apiRouter.handle({
          method,
          pathname,
          query: new URLSearchParams(),
          bodyText: body !== undefined ? JSON.stringify(body) : "",
        });

      const genRes = await callApi("POST", "/api/plan/generate", {
        mode: "ROUTE_CORRIDOR",
        waypoints: ["Tyler, TX", "Shreveport, LA"],
        corridor_width: 25,
        radio_id: "btech_dmr6x2",
      });
      expect(genRes.status).toBe(200);
      const genJson = JSON.parse(String(genRes.body));
      expect(genJson.zone_bank_profile.kind).toBe("zone");
      expect(genJson.codeplug.channels.some((c: { specialType?: string }) => c.specialType === "WX")).toBe(true);

      // Live sequence-block removal: remove TEMPLATE:noaa_wx_channels -> WX channels vanish immediately
      const seqWithoutWx = (genJson.recipe.sequence_order as string[]).filter((k) => k !== "TEMPLATE:noaa_wx_channels");
      const rmWxRes = await callApi("POST", "/api/codeplug/update", {
        radio_id: "btech_dmr6x2",
        sequence_order: seqWithoutWx,
      });
      expect(rmWxRes.status).toBe(200);
      const rmWxJson = JSON.parse(String(rmWxRes.body));
      expect(rmWxJson.codeplug.channels.some((c: { specialType?: string }) => c.specialType === "WX")).toBe(false);
      expect(rmWxJson.can_undo).toBe(true);

      // Live sequence-block addition: re-add TEMPLATE:noaa_wx_channels -> WX channels return immediately
      const addWxRes = await callApi("POST", "/api/codeplug/update", {
        radio_id: "btech_dmr6x2",
        sequence_order: [...seqWithoutWx, "TEMPLATE:noaa_wx_channels"],
      });
      expect(addWxRes.status).toBe(200);
      const addWxJson = JSON.parse(String(addWxRes.body));
      expect(addWxJson.codeplug.channels.some((c: { specialType?: string }) => c.specialType === "WX")).toBe(true);

      // Inject an unverified DMR repeater, expand (falls back), then save a custom profile -> auto-applies & clears fallback!
      ws.session.codeplug!.channels.push(
        createRadioChannel({
          number: ws.session.codeplug!.channels.length + 1,
          name: "W5FALL",
          callsign: "W5FALL",
          rxFreq: 444.9125,
          txFreq: 449.9125,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          colorCode: 3,
          dmrRepeaterId: "319901",
          specialType: "REPEATERS",
        }),
      );
      globalThis.fetch = vi.fn(async () => jsonHttpResponse({}, 404)) as unknown as typeof fetch;
      const firstExp = JSON.parse(String((await callApi("POST", "/api/codeplug/expand-dmr", {})).body));
      const fallbackRows = firstExp.codeplug.channels.filter((c: { callsign?: string }) => c.callsign === "W5FALL");
      expect(fallbackRows.length).toBeGreaterThan(0);
      expect(fallbackRows[0].dmrResolutionSource).toBe("FALLBACK");
      expect(fallbackRows[0].dmrResolutionStatus).toBe("UNVERIFIED_NON_BM");

      // Saving custom profile auto-applies to active plan without duplicating fallback rows
      const saveProfRes = await callApi("POST", "/api/dmr/overrides", {
        entry: {
          id: "319901",
          callsign: "W5FALL",
          output_freq: 444.9125,
          offset: 5.0,
          color_code: 3,
          network: "c-Bridge",
          zone_name: "East TX DMR",
          talkgroups: [
            { tg: 3148, name: "Texas Statewide", ts: 1, static: true, call_type: "Group", network: "c-Bridge" },
            { tg: 9, name: "Local 9", ts: 2, static: true, call_type: "Group", network: "c-Bridge" },
          ],
        },
      });
      expect(saveProfRes.status).toBe(200);
      const saveProfJson = JSON.parse(String(saveProfRes.body));
      expect(saveProfJson.applied_to_plan).toBe(true);
      const updatedRows = saveProfJson.active_plan.codeplug.channels.filter(
        (c: { callsign?: string }) => c.callsign === "W5FALL",
      );
      expect(updatedRows).toHaveLength(2);
      expect(updatedRows.every((c: { dmrResolutionSource?: string }) => c.dmrResolutionSource === "OVERRIDE")).toBe(true);
      expect(updatedRows.every((c: { zoneName?: string }) => c.zoneName === "East TX DMR")).toBe(true);

      // Assign zones via rule, manual slots, rename, inline PATCH zoneName, and error cases
      const assignRuleRes = await callApi("POST", "/api/codeplug/assign-zones", { rule: "BY_BAND" });
      expect(assignRuleRes.status).toBe(200);
      const assignRuleJson = JSON.parse(String(assignRuleRes.body));
      expect(assignRuleJson.zone_bank_groups.length).toBeGreaterThan(0);

      const assignManualRes = await callApi("POST", "/api/codeplug/assign-zones", {
        slots: [1],
        zone_name: "Fav Priority",
      });
      expect(assignManualRes.status).toBe(200);
      expect(JSON.parse(String(assignManualRes.body)).codeplug.channels[0].zoneName).toBe("Fav Priority");

      const renameRes = await callApi("POST", "/api/codeplug/assign-zones", {
        rename_from: "Fav Priority",
        zone_name: "Top Priority",
      });
      expect(renameRes.status).toBe(200);
      expect(JSON.parse(String(renameRes.body)).codeplug.channels[0].zoneName).toBe("Top Priority");

      const patchZoneRes = await callApi("PATCH", "/api/codeplug/channels/1", { zoneName: "Inline Zone" });
      expect(patchZoneRes.status).toBe(200);
      expect(JSON.parse(String(patchZoneRes.body)).codeplug.channels[0].zoneName).toBe("Inline Zone");

      const badRuleRes = await callApi("POST", "/api/codeplug/assign-zones", { rule: "NOT_A_RULE" });
      expect(badRuleRes.status).toBe(400);
      const emptyAssignRes = await callApi("POST", "/api/codeplug/assign-zones", {});
      expect(emptyAssignRes.status).toBe(400);

      // 4. autoExpandDmr preference persists and automatically expands DMR channels on plan generation
      const prefSaveRes = await callApi("PUT", "/api/preferences", { autoExpandDmr: true });
      expect(prefSaveRes.status).toBe(200);
      expect(JSON.parse(String(prefSaveRes.body)).preferences.autoExpandDmr).toBe(true);
      const autoExpGenRes = await callApi("POST", "/api/plan/generate", {
        mode: "ROUTE_CORRIDOR",
        waypoints: ["Tyler, TX", "Shreveport, LA"],
        corridor_width: 25,
        radio_id: "btech_dmr6x2",
      });
      expect(autoExpGenRes.status).toBe(200);
      const autoExpJson = JSON.parse(String(autoExpGenRes.body));
      expect(autoExpJson.can_undo).toBe(false);
      const dmrAfterAuto = autoExpJson.codeplug.channels.filter((c: { mode: string }) => c.mode === "DMR");
      if (dmrAfterAuto.length > 0) {
        expect(dmrAfterAuto.every((c: { dmrResolutionSource?: string }) => Boolean(c.dmrResolutionSource))).toBe(true);
        expect(autoExpJson.dmr_artifacts?.resolutions?.length).toBeGreaterThan(0);
      }

      // 5. buildFallbackHotspotChannels + autoIncludeHotspot preference + MY_HOTSPOT live sequence block ordering
      const fbHsSimplex = buildFallbackHotspotChannels({
        network: "TGIF",
        hotspotDmrId: "322490102",
        rxFreqMhz: 438.8,
        mode: "simplex",
        power: "Low",
        colorCode: 2,
        tgPrefix: "7",
        defaultTalkgroupsSpec: "Local 9=9:2,Statewide=3148:1",
      });
      expect(fbHsSimplex).toHaveLength(2);
      expect(fbHsSimplex.every((c) => c.zoneName === HOTSPOT_ZONE_NAME && c.timeSlot === 2 && c.power === "Low")).toBe(true);
      expect(fbHsSimplex[1].dmrId).toBe("73148");

      const fbHsDuplex = buildFallbackHotspotChannels({
        network: "BRANDMEISTER",
        rxFreqMhz: 438.8,
        txFreqMhz: 433.8,
        mode: "duplex",
        defaultTalkgroupsSpec: "Local 9=9:2,Statewide=3148:1",
      });
      expect(fbHsDuplex[0].timeSlot).toBe(2);
      expect(fbHsDuplex[1].timeSlot).toBe(1);
      expect(fbHsDuplex[0].offsetDir).toBe("-");

      // Enable autoIncludeHotspot and generate a DMR plan -> My Hotspot channels automatically included
      const hsPrefRes = await callApi("PUT", "/api/preferences", {
        autoIncludeHotspot: true,
        autoExpandDmr: false,
        hotspotRxFreqMhz: 438.8,
        hotspotMode: "simplex",
        hotspotColorCode: 1,
      });
      expect(hsPrefRes.status).toBe(200);
      expect(JSON.parse(String(hsPrefRes.body)).preferences.autoIncludeHotspot).toBe(true);

      const hsPlanJson = JSON.parse(
        String(
          (
            await callApi("POST", "/api/plan/generate", {
              mode: "ROUTE_CORRIDOR",
              waypoints: ["Tyler, TX", "Shreveport, LA"],
              corridor_width: 25,
              radio_id: "btech_dmr6x2",
            })
          ).body,
        ),
      );
      expect(hsPlanJson.recipe.sequence_order).toContain("MY_HOTSPOT");
      const hsRows = hsPlanJson.codeplug.channels.filter((c: { zoneName?: string }) => c.zoneName === HOTSPOT_ZONE_NAME);
      expect(hsRows.length).toBeGreaterThanOrEqual(2);
      expect(hsRows.every((c: { name: string }) => !c.name.startsWith("HS "))).toBe(true);

      // Drag MY_HOTSPOT to index 0 via live sequence_order update -> hotspot channels move to slot #1
      const hsFirstSeq = ["MY_HOTSPOT", ...(hsPlanJson.recipe.sequence_order as string[]).filter((k) => k !== "MY_HOTSPOT")];
      const hsFirstJson = JSON.parse(
        String(
          (
            await callApi("POST", "/api/codeplug/update", {
              radio_id: "btech_dmr6x2",
              sequence_order: hsFirstSeq,
            })
          ).body,
        ),
      );
      expect(hsFirstJson.codeplug.channels[0].zoneName).toBe(HOTSPOT_ZONE_NAME);

      // Remove MY_HOTSPOT live -> hotspot channels disappear immediately
      const noHsSeq = hsFirstSeq.filter((k) => k !== "MY_HOTSPOT");
      const noHsJson = JSON.parse(
        String(
          (
            await callApi("POST", "/api/codeplug/update", {
              radio_id: "btech_dmr6x2",
              sequence_order: noHsSeq,
            })
          ).body,
        ),
      );
      expect(noHsJson.codeplug.channels.some((c: { zoneName?: string }) => c.zoneName === HOTSPOT_ZONE_NAME)).toBe(false);

      // Re-insert MY_HOTSPOT live when hotspot_channels cache is empty -> resolves on the fly and re-adds
      ws.session.hotspot_channels = [];
      const reAddHsJson = JSON.parse(
        String(
          (
            await callApi("POST", "/api/codeplug/update", {
              radio_id: "btech_dmr6x2",
              sequence_order: [...noHsSeq, "MY_HOTSPOT"],
            })
          ).body,
        ),
      );
      expect(reAddHsJson.codeplug.channels.some((c: { zoneName?: string }) => c.zoneName === HOTSPOT_ZONE_NAME)).toBe(true);

      // Verify hotspot_channels persists across ActivePlanSessionState serialization & reload, plus getExportsDir()
      const persistedSession = ws.session.toPersistedDict();
      const reloadedSession = ActivePlanSessionState.fromPersistedDict(persistedSession);
      expect(reloadedSession.hotspot_channels.length).toBeGreaterThanOrEqual(2);
      expect(getExportsDir(tmpDir)).toContain("exports");

      // 6. Non-DMR channels with assigned Zones/Banks export cleanly into Linked Zones.csv, RT Systems Bank, and Generic CSV
      const mixedChannels = [
        createRadioChannel({
          number: 1,
          name: "2m Call",
          rxFreq: 146.52,
          mode: "FM",
          specialType: "CALLING",
          zoneName: "Calling",
        }),
        createRadioChannel({
          number: 2,
          name: "NOAA WX1",
          rxFreq: 162.55,
          mode: "FM",
          specialType: "WX",
          zoneName: "Weather",
        }),
        createRadioChannel({
          number: 3,
          name: "W5ETX L9",
          callsign: "W5ETX",
          rxFreq: 444.5,
          mode: "DMR",
          colorCode: 1,
          timeSlot: 2,
          dmrId: "9",
          contact: "Local 9",
          zoneName: "East TX DMR",
        }),
      ];
      const btechBundle = exportDmrCpsBundle(mixedChannels, dmrSpec, { format: "BTECH_CPS", baseFilename: "mixed" });
      const btechZonesCsv = btechBundle.files.find((f) => f.role === "zones")!.csvContent;
      expect(btechZonesCsv).toContain("Calling");
      expect(btechZonesCsv).toContain("Weather");
      expect(btechZonesCsv).toContain("East TX DMR");

      const og77Bundle = exportDmrCpsBundle(mixedChannels, dmrSpec, { format: "OPENGD77", baseFilename: "mixed" });
      const og77ZonesCsv = og77Bundle.files.find((f) => f.role === "zones")!.csvContent;
      expect(og77ZonesCsv).toContain("Calling");
      expect(og77ZonesCsv).toContain("Weather");

      const rtBankCsv = exportRtSystemsCsv(mixedChannels, bankSpec);
      expect(rtBankCsv.split("\n")[0]).toContain("Bank");
      expect(rtBankCsv).toContain("Calling");
      expect(rtBankCsv).toContain("Weather");

      const genZoneCsv = exportGenericCsv(mixedChannels, bankSpec);
      expect(genZoneCsv.split("\n")[0]).toContain("Zone / Bank");
      expect(genZoneCsv).toContain("Calling");

      // 7. Auto-hotspot notices distinguish DNS failures, HTTP 401 API key errors, HTTP 404 bad ESSID, and 0 static TGs
      const liveWs = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const liveRouter = new ApiRouter(liveWs, "0.6.3");
      const callLive = (method: string, pathname: string, body?: unknown) =>
        liveRouter.handle({
          method,
          pathname,
          query: new URLSearchParams(),
          bodyText: body !== undefined ? JSON.stringify(body) : "",
        });
      await callLive("PUT", "/api/preferences", {
        autoIncludeHotspot: true,
        autoExpandDmr: false,
        bmHotspotDmrId: "322490101",
        brandMeisterApiKey: "test-jwt",
      });
      // (a) DNS ENOTFOUND
      globalThis.fetch = vi.fn(async () => {
        const err = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
        throw err;
      }) as unknown as typeof fetch;
      const dnsPlan = JSON.parse(
        String(
          (
            await callLive("POST", "/api/plan/generate", {
              mode: "PROXIMITY_SEARCH",
              center_location: "Tyler, TX",
              radius_miles: 25,
              radio_id: "btech_dmr6x2",
            })
          ).body,
        ),
      );
      expect(dnsPlan.notices.some((n: { message: string }) => n.message.includes("DNS lookup failed") && n.message.includes("ENOTFOUND"))).toBe(true);

      // (b) HTTP 401 API key rejected
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (new URL(String(input)).hostname === "api.brandmeister.network") return jsonHttpResponse({}, 401);
        return jsonHttpResponse({ results: [] }, 200);
      }) as unknown as typeof fetch;
      const authPlan = JSON.parse(
        String(
          (
            await callLive("POST", "/api/plan/generate", {
              mode: "PROXIMITY_SEARCH",
              center_location: "Tyler, TX",
              radius_miles: 25,
              radio_id: "btech_dmr6x2",
            })
          ).body,
        ),
      );
      const authNotice = authPlan.notices.find((n: { message: string }) => n.message.includes("rejected your API key"));
      expect(authNotice).toBeDefined();
      expect(authNotice.level).toBe("warning");

      // (c) Reachable with 0 static talkgroups
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (new URL(String(input)).hostname === "api.brandmeister.network") return jsonHttpResponse([], 200);
        return jsonHttpResponse({ results: [] }, 200);
      }) as unknown as typeof fetch;
      const emptyTgPlan = JSON.parse(
        String(
          (
            await callLive("POST", "/api/plan/generate", {
              mode: "PROXIMITY_SEARCH",
              center_location: "Tyler, TX",
              radius_miles: 25,
              radio_id: "btech_dmr6x2",
            })
          ).body,
        ),
      );
      expect(emptyTgPlan.notices.some((n: { message: string }) => n.message.includes("0 static talkgroups configured"))).toBe(true);

      // 8. Multi-zone / multi-bank membership: parseChannelZones, formatChannelZones, append/remove/rename, Zones.csv & router API
      expect(parseChannelZones("Calling, East TX; calling, ", 16)).toEqual(["Calling", "East TX"]);
      expect(formatChannelZones(["Calling", "East TX"], 16)).toBe("Calling, East TX");
      expect(formatChannelZones([], 16)).toBeNull();

      // Append rule on top of existing zones preserves both zones per channel
      const firstBand = applyZoneBankRule(sampleChannels, "BY_BAND", { radioSpec: dmrSpec });
      const appendedTrip = applyZoneBankRule(firstBand.channels, "SINGLE", {
        radioSpec: dmrSpec,
        customName: "Road Trip",
        targetSlots: [1, 2],
        mode: "append",
      });
      expect(appendedTrip.channels[0].zoneName).toBe("2m, Road Trip");
      expect(appendedTrip.channels[1].zoneName).toBe("Weather, Road Trip");
      expect(appendedTrip.channels[2].zoneName).toBe("70cm");
      expect(appendedTrip.groups.find((g) => g.name === "Road Trip")?.slots).toEqual([1, 2]);
      expect(appendedTrip.groups.find((g) => g.name === "2m")?.slots).toEqual([1, 5]);

      // Manual append, remove, and rename preserve other zones on multi-zone channels
      const addedFav = assignManualZoneBank(appendedTrip.channels, {
        slots: [1],
        zoneName: "Favorites",
        mode: "append",
        radioSpec: dmrSpec,
      });
      expect(addedFav.channels[0].zoneName).toBe("2m, Road Trip, Favorites");
      const removedTrip = assignManualZoneBank(addedFav.channels, {
        slots: [1],
        zoneName: "Road Trip",
        mode: "remove",
        radioSpec: dmrSpec,
      });
      expect(removedTrip.channels[0].zoneName).toBe("2m, Favorites");
      const renamedFav = assignManualZoneBank(removedTrip.channels, {
        renameFrom: "Favorites",
        zoneName: "Top Favs",
        radioSpec: dmrSpec,
      });
      expect(renamedFav.channels[0].zoneName).toBe("2m, Top Favs");

      // Multi-zone channel exports into EVERY zone in BTECH & OpenGD77 Zones.csv while keeping 1 row in Channels.csv
      const multiZoneCh = [
        createRadioChannel({
          number: 1,
          name: "2m Call",
          rxFreq: 146.52,
          mode: "FM",
          specialType: "CALLING",
          zoneName: "Calling, Road Trip",
        }),
      ];
      const mzBundle = exportDmrCpsBundle(multiZoneCh, dmrSpec, { format: "BTECH_CPS", baseFilename: "mz" });
      expect(mzBundle.files.find((f) => f.role === "channels")!.rowCount).toBe(1);
      const mzZonesCsv = mzBundle.files.find((f) => f.role === "zones")!.csvContent;
      expect(mzZonesCsv).toContain("Calling");
      expect(mzZonesCsv).toContain("Road Trip");
      expect(mzBundle.artifacts.zones.map((z) => z.name)).toEqual(["Calling", "Road Trip"]);

      // Router API: append + remove + inline PATCH multi-zone
      const apiAppendRes = JSON.parse(
        String((await callApi("POST", "/api/codeplug/assign-zones", { slots: [1], zone_name: "Travel", mode: "append" })).body),
      );
      expect(apiAppendRes.codeplug.channels[0].zoneName).toContain("Travel");
      const apiPatchMulti = JSON.parse(
        String((await callApi("PATCH", "/api/codeplug/channels/1", { zoneName: "Alpha, Beta" })).body),
      );
      expect(apiPatchMulti.codeplug.channels[0].zoneName).toBe("Alpha, Beta");
      const apiRemoveOne = JSON.parse(
        String((await callApi("POST", "/api/codeplug/assign-zones", { slots: [1], zone_name: "Alpha", mode: "remove" })).body),
      );
      expect(apiRemoveOne.codeplug.channels[0].zoneName).toBe("Beta");

      // 9. Regression tests for BTECH DMR-6X2 CPS CSV format (Channel Name, D-Digital/A-Analog, numeric Slot 1/2, Contact, Receive Group List + 4-col RX Groups)
      const btechChannels = [
        createRadioChannel({
          number: 1,
          name: "Tyler FM",
          callsign: "W5ETX",
          rxFreq: 147.2,
          txFreq: 147.8,
          offset: 0.6,
          offsetDir: "+",
          mode: "FM",
          toneMode: "Tone",
          ctcss: "136.5",
          zoneName: "2m FM",
        }),
        createRadioChannel({
          number: 2,
          name: "W5DMR TX",
          callsign: "W5DMR",
          rxFreq: 444.5,
          txFreq: 449.5,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          colorCode: 3,
          timeSlot: 1,
          dmrId: "3148",
          contact: "Texas Statewide",
          dmrCallType: "Group",
          rxGroupList: "W5DMR TS1",
          zoneName: "East TX DMR",
        }),
        createRadioChannel({
          number: 3,
          name: "W5DMR Parrot",
          callsign: "W5DMR",
          rxFreq: 444.5,
          txFreq: 449.5,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          colorCode: 3,
          timeSlot: 2,
          dmrId: "9990",
          contact: "Parrot",
          dmrCallType: "Private",
          rxGroupList: "W5DMR TS2",
          zoneName: "East TX DMR",
        }),
      ];
      const btechCsv = exportBtechDmr6x2ChannelsCsv(btechChannels, dmrSpec);
      expect(btechCsv.endsWith("\r\n")).toBe(true);
      expect(btechCsv.replace(/\r\n/g, "")).not.toContain("\n");
      const btechLines = btechCsv.trim().split("\r\n");
      const parseQuotedRow = (line: string) =>
        line.split('","').map((cell) => cell.replace(/^"/, "").replace(/"$/, ""));
      const hdr = parseQuotedRow(btechLines[0]);
      expect(hdr.slice(0, 5)).toEqual([
        "No.",
        "Channel Name",
        "Receive Frequency",
        "Transmit Frequency",
        "Channel Type",
      ]);
      expect(hdr).toEqual([...BTECH_DMR6X2_CHANNEL_COLUMNS]);

      const fmRow = Object.fromEntries(hdr.map((k, i) => [k, parseQuotedRow(btechLines[1])[i]]));
      expect(fmRow["Channel Name"]).toBe("Tyler FM");
      expect(fmRow["Channel Type"]).toBe("A-Analog");
      expect(fmRow["Band Width"]).toBe("25K");
      expect(fmRow["CTCSS/DCS Encode"]).toBe("136.5");
      expect(fmRow["CTCSS/DCS Decode"]).toBe("Off");
      expect(fmRow["Contact"]).toBe("");
      expect(fmRow["Contact Call Type"]).toBe("");
      expect(fmRow["Radio ID"]).toBe("");
      expect(fmRow["Receive Group List"]).toBe("None");
      expect(fmRow["Exclude Channel From Roaming"]).toBe("Off");
      expect(fmRow["Custom CTCSS"]).toBe("131.8");
      expect(fmRow["2TONE Decode"]).toBe("1");

      const dmrTs1Row = Object.fromEntries(hdr.map((k, i) => [k, parseQuotedRow(btechLines[2])[i]]));
      expect(dmrTs1Row["Channel Name"]).toBe("W5DMR TX");
      expect(dmrTs1Row["Channel Type"]).toBe("D-Digital");
      expect(dmrTs1Row["Band Width"]).toBe("12.5K");
      expect(dmrTs1Row["Slot"]).toBe("1");
      expect(dmrTs1Row["Color Code"]).toBe("3");
      expect(dmrTs1Row["Contact"]).toBe("Texas Statewide");
      expect(dmrTs1Row["Contact Call Type"]).toBe("Group Call");
      expect(dmrTs1Row["Busy channel Lock-Out/TX Permit"]).toBe("Same Color Code");
      expect(dmrTs1Row["Receive Group List"]).toBe("Texas Statewide");
      expect(dmrTs1Row["Extend Encryption Type"]).toBe("Normal Encryption");
      expect(dmrTs1Row["AES Digital Encryption"]).toBe("0");
      expect(dmrTs1Row["DigiAprsUpDate1"]).toBe("0");

      const dmrTs2Row = Object.fromEntries(hdr.map((k, i) => [k, parseQuotedRow(btechLines[3])[i]]));
      expect(dmrTs2Row["Channel Name"]).toBe("W5DMR Parrot");
      expect(dmrTs2Row["Channel Type"]).toBe("D-Digital");
      expect(dmrTs2Row["Slot"]).toBe("2");
      expect(dmrTs2Row["Contact"]).toBe("Parrot");
      expect(dmrTs2Row["Contact Call Type"]).toBe("Private Call");
      expect(dmrTs2Row["Receive Group List"]).toBe("None");

      // Load btech_dmr6x2 radio config and verify declarative dmr.cpsFiles for all 8 BTECH DMR-6X2 Factory CPS CSVs
      const cpsSpec = ws.radioMgr.getRadio("btech_dmr6x2")!;
      expect(cpsSpec).toBeTruthy();
      expect(() => ws.radioMgr.getRadio("btech_dmr6x2_cps")).toThrow();
      expect(cpsSpec.programmerType).toBe("VENDOR_CPS");
      expect(cpsSpec.csvLineEnding).toBe("CRLF");
      expect(cpsSpec.dmr?.cpsFiles?.channel?.columns).toEqual([...BTECH_DMR6X2_CHANNEL_COLUMNS]);
      expect(cpsSpec.dmr?.cpsFiles?.rx_groups?.columns).toEqual([...BTECH_RX_GROUP_COLUMNS]);
      expect(cpsSpec.dmr?.cpsFiles?.zones?.columns).toEqual([...BTECH_ZONE_COLUMNS]);
      expect(cpsSpec.dmr?.cpsFiles?.scan_list?.columns).toEqual([...BTECH_SCAN_LIST_COLUMNS]);
      expect(cpsSpec.dmr?.cpsFiles?.analog_address?.columns).toEqual([...BTECH_ANALOG_ADDRESS_COLUMNS]);
      expect(cpsSpec.dmr?.cpsFiles?.digital_address?.columns).toEqual([...BTECH_DIGITAL_ADDRESS_COLUMNS]);

      // Linked BTECH_CPS bundle exports all 8 exact BTECH DMR-6X2 CPS CSVs with clean native filenames
      const fullBtechBundle = exportDmrCpsBundle(btechChannels, cpsSpec, {
        format: "BTECH_CPS",
        baseFilename: "6x2_test_btech_cps.zip",
        primaryDmrId: "3224901",
        radioIdName: "W5CDN",
      });
      expect(fullBtechBundle.files.map((f) => f.role)).toEqual([
        "radio_id",
        "talkgroups",
        "rx_groups",
        "channels",
        "zones",
        "scan_list",
        "analog_address",
        "digital_address",
      ]);
      expect(fullBtechBundle.files.map((f) => f.filename)).toEqual([
        "radioid.csv",
        "talkgroups.csv",
        "rxgroups.csv",
        "channel.csv",
        "zones.csv",
        "scanlist.csv",
        "analog_address.csv",
        "digital_address.csv",
      ]);

      // Every BTECH CPS CSV must use Windows CRLF (\r\n) line endings with zero bare LF (\n)
      for (const file of fullBtechBundle.files) {
        expect(file.csvContent.endsWith("\r\n")).toBe(true);
        expect(file.csvContent.replace(/\r\n/g, "")).not.toContain("\n");
      }

      const btechRidLines = fullBtechBundle.files.find((f) => f.role === "radio_id")!.csvContent.trim().split("\r\n");
      expect(parseQuotedRow(btechRidLines[0])).toEqual([...BTECH_RADIO_ID_COLUMNS]);
      expect(parseQuotedRow(btechRidLines[1])).toEqual(["1", "3224901", "W5CDN"]);

      const btechTgLines = fullBtechBundle.files.find((f) => f.role === "talkgroups")!.csvContent.trim().split("\r\n");
      expect(parseQuotedRow(btechTgLines[0])).toEqual([...BTECH_TALKGROUP_COLUMNS]);
      expect(btechTgLines.some((l) => l.includes('"4000","Disconnect","Private Call"'))).toBe(true);
      expect(btechTgLines.some((l) => l.includes('"9990","Parrot","Private Call"'))).toBe(true);

      const btechChCsv = fullBtechBundle.files.find((f) => f.role === "channels")!.csvContent;
      expect(parseQuotedRow(btechChCsv.trim().split("\r\n")[0])).toEqual([...BTECH_DMR6X2_CHANNEL_COLUMNS]);
      expect(btechChCsv).toContain('"W5CDN"');

      const rxCsv = fullBtechBundle.files.find((f) => f.role === "rx_groups")!.csvContent;
      const rxLines = rxCsv.trim().split("\r\n");
      expect(parseQuotedRow(rxLines[0])).toEqual([...BTECH_RX_GROUP_COLUMNS]);
      expect(rxCsv).toContain('"1","Texas Statewide","Texas Statewide"');
      // Private Call contacts (Parrot 9990, Disconnect 4000) are excluded from RX Group Lists
      expect(rxCsv).not.toContain("Parrot");
      expect(rxCsv).not.toContain("Disconnect");

      const zCsv = fullBtechBundle.files.find((f) => f.role === "zones")!.csvContent;
      expect(parseQuotedRow(zCsv.trim().split("\r\n")[0])).toEqual([...BTECH_ZONE_COLUMNS]);
      expect(zCsv).toContain('"2m FM","Tyler FM","Tyler FM","Tyler FM"');
      expect(zCsv).toContain('"East TX DMR","W5DMR TX|W5DMR Parrot","W5DMR TX","W5DMR Parrot"');

      const scanCsv = fullBtechBundle.files.find((f) => f.role === "scan_list")!.csvContent;
      expect(parseQuotedRow(scanCsv.trim().split("\r\n")[0])).toEqual([...BTECH_SCAN_LIST_COLUMNS]);
      expect(scanCsv).toContain('"East TX DMR","W5DMR TX|W5DMR Parrot","Off"');

      const analogAddrCsv = fullBtechBundle.files.find((f) => f.role === "analog_address")!.csvContent;
      expect(parseQuotedRow(analogAddrCsv.trim().split("\r\n")[0])).toEqual([...BTECH_ANALOG_ADDRESS_COLUMNS]);

      const digitalAddrCsv = fullBtechBundle.files.find((f) => f.role === "digital_address")!.csvContent;
      const digitalAddrLines = digitalAddrCsv.trim().split("\r\n");
      expect(digitalAddrLines).toHaveLength(1); // Header-only: no RadioID user.csv contacts
      expect(parseQuotedRow(digitalAddrLines[0])).toEqual([...BTECH_DIGITAL_ADDRESS_COLUMNS]);

      const btechZipBuf = await createDmrCpsBundleZipBytes(fullBtechBundle);
      const JSZipBtech = (await import("jszip")).default;
      const loadedBtechZip = await JSZipBtech.loadAsync(btechZipBuf);
      expect(await loadedBtechZip.file("README_FIRST.txt")!.async("string")).toContain("1. Radio ID List");

      const ridTable = buildDmrRadioIdTable(btechChannels, { primaryDmrId: "3224901", radioIdName: "W5CDN", radioIdComment: "Op" });
      expect(ridTable.primaryRadioIdName).toBe("W5CDN");
      expect(ridTable.rows[0]).toEqual({ radioId: "3224901", name: "W5CDN", comment: "Op" });

      // Standalone Vendor CPS export on btech_dmr6x2_cps routes through exportBtechDmr6x2ChannelsCsv (including DCS tones)
      const dcsCh = createRadioChannel({
        number: 1,
        name: "DCS Rpt",
        rxFreq: 146.94,
        txFreq: 146.34,
        mode: "FM",
        toneMode: "DCS",
        dcs: "023",
        rxDcs: "023",
      });
      const customBtechCsv = exportCustomCpsCsv([dcsCh], cpsSpec);
      expect(customBtechCsv).toContain('"D023N"');
      expect(customBtechCsv).toContain('"A-Analog"');
    }, 15_000);

    it("exports native 5-CSV RT Systems DMR-6X2 Programmer bundle (Radio ID, Talk Groups, 32-contact Group Lists, 53-col Memories, Zones)", async () => {
      // Helper unit checks
      expect(formatRtSystemsCtcss(null)).toBe("100.0 Hz");
      expect(formatRtSystemsCtcss("None")).toBe("100.0 Hz");
      expect(formatRtSystemsCtcss("136.5")).toBe("136.5 Hz");
      expect(formatRtSystemsCtcss("141.3 Hz")).toBe("141.3 Hz");

      expect(formatRtSystemsDcsPolarity("NN")).toBe("Both N");
      expect(formatRtSystemsDcsPolarity("NR")).toBe("TN-RR");
      expect(formatRtSystemsDcsPolarity("RN")).toBe("TR-RN");
      expect(formatRtSystemsDcsPolarity("RR")).toBe("Both R");

      expect(formatRtSystemsToneMode("Tone", true)).toBe("None");
      expect(formatRtSystemsToneMode("Tone", false)).toBe("Tone");
      expect(formatRtSystemsToneMode("TSQL", false)).toBe("T Sql");
      expect(formatRtSystemsToneMode("DCS", false)).toBe("DCS");
      expect(formatRtSystemsToneMode("None", false)).toBe("None");

      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const cpsSpec = ws.radioMgr.getRadio("btech_dmr6x2")!;
      const rtSpec: TargetRadioSpec = {
        ...cpsSpec,
        id: "custom_rt_dmr",
        model: "DMR-6X2 (Custom RT Systems)",
        programmerType: "RT_SYSTEMS",
        csvLineEnding: undefined,
        columns: [...RT_SYSTEMS_DMR6X2_MEMORY_COLUMNS],
        dmr: {
          limits: { max_zone_name_len: 16, max_channels_per_zone: 32 },
          cpsFiles: {
            radio_id: { filename: "radio_id.csv", columns: [...RT_SYSTEMS_RADIO_ID_COLUMNS] },
            talkgroups: { filename: "talkgroups.csv", columns: [...RT_SYSTEMS_TALKGROUP_COLUMNS] },
            rx_groups: {
              filename: "group_lists.csv",
              columns: ["Name", ...Array.from({ length: RT_SYSTEMS_GROUP_LIST_MAX_CONTACTS }, (_, i) => `Contact ${i + 1}`)],
            },
            channel: { filename: "memories.csv", columns: [...RT_SYSTEMS_DMR6X2_MEMORY_COLUMNS] },
            zones: {
              filename: "zones.csv",
              columns: [
                "Name",
                "A Channel",
                "B Channel",
                ...Array.from({ length: RT_SYSTEMS_ZONE_MAX_CHANNELS }, (_, i) => `Channel ${i + 1}`),
              ],
            },
          },
        },
      };
      expect(rtSpec.programmerType).toBe("RT_SYSTEMS");
      expect(isRtSystemsDmr6x2Spec(rtSpec)).toBe(true);
      expect(isRtSystemsDmr6x2Spec(cpsSpec)).toBe(false);
      expect(
        isRtSystemsDmr6x2Spec({
          ...cpsSpec,
          id: "custom_rt_dmr",
          columns: ["Channel Number", "Repeater Slot", "Talk Group", "Group List"],
        }),
      ).toBe(true);

      const rtChannels = [
        createRadioChannel({
          number: 1,
          name: "Tyler FM",
          callsign: "W5ETX",
          rxFreq: 147.2,
          txFreq: 147.8,
          offset: 0.6,
          offsetDir: "+",
          mode: "FM",
          toneMode: "Tone",
          ctcss: "136.5",
          dcsPolarity: "NR",
          power: "High",
          zoneName: "2m FM",
        }),
        createRadioChannel({
          number: 2,
          name: "W5DMR TX",
          callsign: "W5DMR",
          rxFreq: 444.5,
          txFreq: 449.5,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          colorCode: 3,
          timeSlot: 1,
          dmrId: "3148",
          contact: "Texas Statewide",
          dmrCallType: "Group",
          rxGroupList: "W5DMR TS1",
          radioId: "3224901",
          zoneName: "East TX DMR",
        }),
        createRadioChannel({
          number: 3,
          name: "My HS Parrot",
          callsign: "W5CDN",
          rxFreq: 438.875,
          txFreq: 438.875,
          offset: 0,
          offsetDir: "off",
          mode: "DIGITAL",
          colorCode: 1,
          timeSlot: 2,
          dmrId: "9990",
          contact: "Parrot",
          dmrCallType: "Private",
          rxGroupList: "My Hotspot",
          radioId: "3224999",
          power: "Low",
          zoneName: "My Hotspot",
        }),
      ];

      // 1. Standalone exportRtSystemsCsv / exportCodeplugCsv routes to 53-column RT Systems DMR Memories
      const singleCsv = exportCodeplugCsv(rtChannels, rtSpec, "RT_SYSTEMS", { radioIdName: "W5CDN" });
      const directCsv = exportRtSystemsDmrMemoriesCsv(rtChannels, rtSpec, { radioIdName: "W5CDN" });
      expect(singleCsv).toBe(directCsv);
      const singleLines = singleCsv.trim().split("\n");
      const memHdr = singleLines[0].split(",");
      expect(memHdr).toEqual([...RT_SYSTEMS_DMR6X2_MEMORY_COLUMNS]);

      const fmRow = Object.fromEntries(memHdr.map((k, i) => [k, singleLines[1].split(",")[i]]));
      expect(fmRow["Name"]).toBe("Tyler FM");
      expect(fmRow["Operating Mode"]).toBe("Analog");
      expect(fmRow["Bandwidth"]).toBe("25 Khz");
      expect(fmRow["Offset Direction"]).toBe("Plus");
      expect(fmRow["Offset Frequency"]).toBe("0.60000");
      expect(fmRow["Tone Mode"]).toBe("Tone");
      expect(fmRow["CTCSS"]).toBe("136.5 Hz");
      expect(fmRow["DCS Polarity"]).toBe("TN-RR");
      expect(fmRow["Radio ID"]).toBe("W5CDN");
      expect(fmRow["Talk Group"]).toBe("");
      expect(fmRow["Group List"]).toBe("None");

      const dmrRptRow = Object.fromEntries(memHdr.map((k, i) => [k, singleLines[2].split(",")[i]]));
      expect(dmrRptRow["Name"]).toBe("W5DMR TX");
      expect(dmrRptRow["Operating Mode"]).toBe("Digital");
      expect(dmrRptRow["Bandwidth"]).toBe("12.5 kHz");
      expect(dmrRptRow["Tone Mode"]).toBe("None");
      expect(dmrRptRow["Color Code"]).toBe("3");
      expect(dmrRptRow["Repeater Slot"]).toBe("1");
      expect(dmrRptRow["Radio ID"]).toBe("W5CDN");
      expect(dmrRptRow["Talk Group"]).toBe("Texas Statewide");
      expect(dmrRptRow["Group List"]).toBe("Texas Statewide");
      expect(dmrRptRow["DMR Mode"]).toBe("Repeater");

      const hsRow = Object.fromEntries(memHdr.map((k, i) => [k, singleLines[3].split(",")[i]]));
      expect(hsRow["Name"]).toBe("My HS Parrot");
      expect(hsRow["Operating Mode"]).toBe("Digital");
      expect(hsRow["Offset Direction"]).toBe("Simplex");
      expect(hsRow["Offset Frequency"]).toBe("");
      expect(hsRow["Repeater Slot"]).toBe("2");
      expect(hsRow["Talk Group"]).toBe("Parrot");
      expect(hsRow["Group List"]).toBe("None");
      expect(hsRow["DMR Mode"]).toBe("Simplex");
      expect(hsRow["Tx Power"]).toBe("Low");

      // 2. Full 5-CSV RT_SYSTEMS bundle (including secondary Radio ID + 32-contact Group List cap)
      const manyTgChannels = [
        ...rtChannels,
        ...Array.from({ length: 35 }, (_, idx) =>
          createRadioChannel({
            number: idx + 4,
            name: `BigGrp ${idx + 1}`,
            callsign: "K5BIG",
            rxFreq: 444.9,
            txFreq: 449.9,
            offset: 5.0,
            offsetDir: "+",
            mode: "DMR",
            colorCode: 1,
            timeSlot: 2,
            dmrId: String(40000 + idx),
            contact: `TG ${40000 + idx}`,
            rxGroupList: "BigGroup35",
            zoneName: "BigZone",
          }),
        ),
      ];
      const rtBundle = exportDmrCpsBundle(manyTgChannels, rtSpec, {
        format: "RT_SYSTEMS",
        baseFilename: "tx_dmr_rt",
        primaryDmrId: "3224901",
        radioIdName: "W5CDN",
        radioIdComment: "Eden Hare",
      });
      expect(rtBundle.format).toBe("RT_SYSTEMS");
      expect(rtBundle.files.map((f) => f.role)).toEqual(["radio_id", "talkgroups", "rx_groups", "channels", "zones"]);

      // Radio ID CSV
      const radioIdCsv = rtBundle.files.find((f) => f.role === "radio_id")!.csvContent;
      const ridLines = radioIdCsv.trim().split("\n");
      expect(ridLines[0].split(",")).toEqual([...RT_SYSTEMS_RADIO_ID_COLUMNS]);
      expect(ridLines[1]).toBe("3224901,W5CDN,Eden Hare");
      expect(ridLines[2]).toBe("3224999,Radio 4999,");

      // Talk Groups CSV (exact 9 RT Systems columns)
      const tgCsv = rtBundle.files.find((f) => f.role === "talkgroups")!.csvContent;
      const tgLines = tgCsv.trim().split("\n");
      expect(tgLines[0].split(",")).toEqual([...RT_SYSTEMS_TALKGROUP_COLUMNS]);
      expect(tgCsv).toContain("3148,Texas Statewide,Group Call,Off,,,,,");
      expect(tgCsv).toContain("9990,Parrot,Private Call,Off,,,,,");

      // Group Lists CSV (Name + Contact 1..Contact 32, 1-to-1 per-talkgroup RX Group List with identical name & 1 contact)
      const glCsv = rtBundle.files.find((f) => f.role === "rx_groups")!.csvContent;
      const glLines = glCsv.trim().split("\n");
      const glHdr = glLines[0].split(",");
      expect(glHdr.length).toBe(1 + RT_SYSTEMS_GROUP_LIST_MAX_CONTACTS);
      expect(glHdr[0]).toBe("Name");
      expect(glHdr[1]).toBe("Contact 1");
      expect(glHdr[32]).toBe("Contact 32");
      const tg40031GrpRow = glLines.find((l) => l.startsWith("TG 40031,"))!;
      expect(tg40031GrpRow.split(",").length).toBe(33);
      expect(tg40031GrpRow.split(",").slice(0, 3)).toEqual(["TG 40031", "TG 40031", ""]);
      expect(glLines.some((l) => l.startsWith("Texas Statewide,Texas Statewide,"))).toBe(true);

      // Memories CSV maps secondary numeric Radio ID to its Name in Radio ID CSV
      const memCsv = rtBundle.files.find((f) => f.role === "channels")!.csvContent;
      const memRow3 = Object.fromEntries(memHdr.map((k, i) => [k, memCsv.trim().split("\n")[3].split(",")[i]]));
      expect(memRow3["Radio ID"]).toBe("Radio 4999");

      // Zones CSV (Name, A Channel, B Channel, Channel 1..Channel 32 with "<rxFreq> <Name>" format & auto 32-ch overflow split)
      const zonesCsv = rtBundle.files.find((f) => f.role === "zones")!.csvContent;
      const zLines = zonesCsv.trim().split("\n");
      const zHdr = zLines[0].split(",");
      expect(zHdr.length).toBe(3 + RT_SYSTEMS_ZONE_MAX_CHANNELS);
      expect(zHdr.slice(0, 5)).toEqual(["Name", "A Channel", "B Channel", "Channel 1", "Channel 2"]);
      expect(zHdr[34]).toBe("Channel 32");
      expect(zonesCsv).toContain("East TX DMR,W5DMR TX,W5DMR TX,444.50000 W5DMR TX,");
      // 35 channels in "BigZone" automatically overflow-split into "BigZone 1" (32 ch) and "BigZone 2" (3 ch)
      expect(zonesCsv).toContain("BigZone 1,BigGrp 1,BigGrp 2,444.90000 BigGrp 1,444.90000 BigGrp 2,");
      expect(zonesCsv).toContain("BigZone 2,BigGrp 33,BigGrp 34,444.90000 BigGrp 33,444.90000 BigGrp 34,");
      expect(formatRtSystemsZoneChannelRef("MissingChan", new Map())).toBe("MissingChan");
      expect(formatRtSystemsZoneChannelRef("", new Map())).toBe("");

      // ZIP includes RT Systems 5-step import instructions
      const zipBuf = await createDmrCpsBundleZipBytes(rtBundle);
      expect(zipBuf.length).toBeGreaterThan(200);
      const JSZipMod = (await import("jszip")).default;
      const loadedZip = await JSZipMod.loadAsync(zipBuf);
      expect(Object.keys(loadedZip.files)).toEqual(
        expect.arrayContaining([
          "radio_id.csv",
          "talkgroups.csv",
          "group_lists.csv",
          "memories.csv",
          "zones.csv",
          "README_FIRST.txt",
        ]),
      );
      const summaryTxt = await loadedZip.file("README_FIRST.txt")!.async("string");
      expect(summaryTxt).toContain("RT Systems DMR-6X2 Import Workflow");

      // Simplex hotspot TS2 guard: even if hotspotMode="duplex" has rx===tx, or a simplex hotspot
      // belongs to multiple zones or carries a stale "My Hotspot TS1" group, it is ALWAYS forced to TS2 / "My Hotspot TS2"
      const sameFreqDuplexHs = buildFallbackHotspotChannels({
        network: "BRANDMEISTER",
        hotspotDmrId: "322490101",
        rxFreqMhz: 438.8,
        txFreqMhz: 438.8,
        mode: "duplex",
        defaultTalkgroupsSpec: "TS1 TG 91 Worldwide, TS2 TG 9 Local",
        radioSpec: rtSpec,
      });
      expect(sameFreqDuplexHs.every((c) => c.timeSlot === 2)).toBe(true);
      expect(sameFreqDuplexHs.every((c) => c.rxGroupList === c.contact)).toBe(true);

      const staleTs1Hotspot = createRadioChannel({
        number: 1,
        name: "Worldwide",
        callsign: "HS0101",
        rxFreq: 438.8,
        txFreq: 438.8,
        offset: 0,
        offsetDir: "off",
        mode: "DMR",
        colorCode: 1,
        timeSlot: 1,
        dmrId: "91",
        contact: "Worldwide",
        rxGroupList: "My Hotspot TS1",
        zoneName: "My Hotspot; Local",
        comment: "BrandMeister Hotspot 322490101",
      });
      expect(isHotspotChannel(staleTs1Hotspot)).toBe(true);
      expect(isSimplexHotspotChannel(staleTs1Hotspot)).toBe(true);
      const staleBundle = exportDmrCpsBundle([staleTs1Hotspot], rtSpec, { format: "RT_SYSTEMS" });
      expect(staleBundle.files.find((f) => f.role === "rx_groups")!.csvContent).toContain("Worldwide,Worldwide,");
      expect(staleBundle.files.find((f) => f.role === "rx_groups")!.csvContent).not.toContain("My Hotspot TS1");
      expect(staleBundle.files.find((f) => f.role === "channels")!.csvContent).toContain(",2,My Radio,Worldwide,Worldwide,");

      // 1-to-1 per-talkgroup Group Lists (every distinct Group Call talkgroup gets its own 1-contact RX Group List with matching name)
      const caseDupChannels = [
        createRadioChannel({
          number: 1,
          name: "W5DMR TG1",
          rxFreq: 444.5,
          txFreq: 449.5,
          mode: "DMR",
          colorCode: 1,
          timeSlot: 1,
          dmrId: "3148",
          contact: "Texas",
          rxGroupList: "W5DMR TS1",
        }),
        createRadioChannel({
          number: 2,
          name: "W5DMR TG2",
          rxFreq: 444.5,
          txFreq: 449.5,
          mode: "DMR",
          colorCode: 1,
          timeSlot: 1,
          dmrId: "3100",
          contact: "USA",
          rxGroupList: "w5dmr ts1",
        }),
      ];
      const dedupBundle = exportDmrCpsBundle(caseDupChannels, rtSpec, { format: "RT_SYSTEMS" });
      expect(dedupBundle.artifacts.rxGroupLists).toHaveLength(2);
      expect(dedupBundle.artifacts.rxGroupLists[0]).toEqual({ name: "Texas", contacts: ["Texas"], contactIds: [3148] });
      expect(dedupBundle.artifacts.rxGroupLists[1]).toEqual({ name: "USA", contacts: ["USA"], contactIds: [3100] });

      // 3. Router defaults to RT_SYSTEMS for btech_dmr6x2 and wires user prefs (callsign + primaryDmrId)
      const router = new ApiRouter(ws, "0.7.0");
      ws.prefsMgr.savePreferences({
        ...ws.prefsMgr.preferences,
        callsign: "W5CDN",
        operatorName: "Eden",
        primaryDmrId: "3224901",
      });
      ws.session.radio_spec = rtSpec;
      ws.session.codeplug = { name: "Test RT Plan", channels: rtChannels };
      const rBundleRes = await router.handle({
        method: "POST",
        pathname: "/api/codeplug/export-dmr-bundle",
        bodyText: JSON.stringify({ filename: "router_rt_dmr" }),
      });
      expect(rBundleRes.status).toBe(200);
      const rBundleBody = JSON.parse(String(rBundleRes.body));
      expect(rBundleBody.format).toBe("RT_SYSTEMS");
      expect(rBundleBody.files).toHaveLength(5);
      expect(rBundleBody.files.find((f: { role: string }) => f.role === "radio_id").csvContent).toContain("3224901,W5CDN,Eden");

      const rSingleRes = await router.handle({
        method: "POST",
        pathname: "/api/codeplug/export",
        bodyText: JSON.stringify({ filename: "router_rt_single.csv", programmer_type: "RT_SYSTEMS" }),
      });
      expect(rSingleRes.status).toBe(200);
      expect(String(rSingleRes.body)).toContain("Operating Mode,Bandwidth,Name");
      expect(String(rSingleRes.body)).toContain(",W5CDN,Texas Statewide,Texas Statewide,");

      // 4. Radio Editor POST /api/radios persists multi-file dmr.cpsFiles and custom bundle subsets drive ZIP contents
      expect(Object.keys(rtSpec.dmr?.cpsFiles || {})).toEqual(["radio_id", "talkgroups", "rx_groups", "channel", "zones"]);
      const saveCustomMultiRes = await router.handle({
        method: "POST",
        pathname: "/api/radios",
        bodyText: JSON.stringify({
          id: "custom_multi_cps",
          brand: "BTECH",
          model: "Custom 4-File CPS",
          programmerType: "VENDOR_CPS",
          maxChannels: 2000,
          maxNameLength: 16,
          supportedBands: ["2m", "70cm"],
          supportedModes: ["FM", "DMR"],
          dmr: {
            limits: { max_zone_name_len: 16, max_channels_per_zone: 64 },
            cpsFiles: {
              radio_id: { filename: "radioid.CSV", columns: ["No.", "Radio ID", "Name"] },
              talkgroups: { filename: "talkgroups.CSV", columns: ["No.", "Radio ID", "Name", "Call Type", "Call Alert"] },
              channel: { filename: "channel.CSV", columns: [...BTECH_DMR6X2_CHANNEL_COLUMNS] },
              zones: { filename: "zones.CSV", columns: ["No.", "Zone Name", "Zone Channel Member", "A Channel", "B Channel"] },
            },
          },
        }),
      });
      expect(saveCustomMultiRes.status).toBe(200);
      const savedMultiSpec = ws.radioMgr.getRadio("custom_multi_cps")!;
      expect(Object.keys(savedMultiSpec.dmr?.cpsFiles || {})).toEqual(["radio_id", "talkgroups", "channel", "zones"]);
      const customSubsetBundle = exportDmrCpsBundle(rtChannels, savedMultiSpec, { format: "BTECH_CPS", baseFilename: "subset" });
      expect(customSubsetBundle.files.map((f) => f.role)).toEqual(["radio_id", "talkgroups", "channels", "zones"]);
    });

    it("supports per-radio csvLineEnding and global Preferences CSV line-ending override across all exporters", async () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router = new ApiRouter(ws, "0.7.0");
      const callApi = async (method: string, pathname: string, body?: unknown) =>
        router.handle({
          method,
          pathname,
          query: new URLSearchParams(),
          bodyText: body !== undefined ? JSON.stringify(body) : undefined,
        });

      const btechCpsSpec = ws.radioMgr.getRadio("btech_dmr6x2")!;
      const rtSpec = ws.radioMgr.getRadio("wouxun_kg_uv980p")!;
      expect(btechCpsSpec.csvLineEnding).toBe("CRLF");

      // Precedence: explicit override > radio spec > format default
      expect(resolveCsvLineEnding({ spec: btechCpsSpec, formatType: "BTECH_CPS" })).toBe("\r\n");
      expect(resolveCsvLineEnding({ spec: btechCpsSpec, formatType: "BTECH_CPS", lineEnding: "LF" })).toBe("\n");
      expect(resolveCsvLineEnding({ spec: rtSpec, formatType: "RT_SYSTEMS" })).toBe("\n");
      expect(resolveCsvLineEnding({ spec: rtSpec, formatType: "RT_SYSTEMS", lineEnding: "CRLF" })).toBe("\r\n");
      expect(resolveCsvLineEnding({ spec: { ...rtSpec, csvLineEnding: "CRLF" }, formatType: "CHIRP" })).toBe("\r\n");
      expect(resolveCsvLineEnding({ spec: { ...rtSpec, csvLineEnding: "CRLF" }, formatType: "CHIRP", lineEnding: "LF" })).toBe("\n");

      // YAML schema validation & preferences normalization
      const validSpec = validateRadioSpec({
        id: "test_crlf_radio",
        brand: "Test",
        model: "CRLF-1",
        programmerType: "RT_SYSTEMS",
        csvLineEnding: "crlf",
      });
      expect(validSpec.csvLineEnding).toBe("CRLF");
      const autoSpec = validateRadioSpec({
        id: "test_auto_radio",
        brand: "Test",
        model: "AUTO-1",
        programmerType: "CHIRP",
        csvLineEnding: "AUTO",
      });
      expect(autoSpec.csvLineEnding).toBeUndefined();
      let badLeErr: unknown = null;
      try {
        validateRadioSpec({
          id: "test_bad_le",
          brand: "Test",
          model: "BAD-1",
          csvLineEnding: "CR",
        });
      } catch (err) {
        badLeErr = err;
      }
      expect(badLeErr).toBeInstanceOf(Error);
      expect(String((badLeErr as { issues?: string[] })?.issues?.join(" ") ?? "")).toMatch(/csvLineEnding/i);

      expect(defaultUserPreferences().csvLineEnding).toBe("AUTO");
      expect(normalizeUserPreferences({ csvLineEnding: "crlf" }).csvLineEnding).toBe("CRLF");
      expect(normalizeUserPreferences({ csvLineEnding: "lf" }).csvLineEnding).toBe("LF");
      expect(normalizeUserPreferences({ csvLineEnding: "invalid" }).csvLineEnding).toBe("AUTO");

      // Direct exporter overrides (RT Systems / CHIRP / Generic / OpenGD77 / BTECH bundle)
      const sampleCh = [
        createRadioChannel({
          number: 1,
          name: "W5ETX",
          rxFreq: 147.2,
          txFreq: 147.8,
          offset: 0.6,
          offsetDir: "+",
          mode: "FM",
          zoneName: "2m FM",
        }),
      ];
      const rtCrlf = exportCodeplugCsv(sampleCh, rtSpec, "RT_SYSTEMS", { lineEnding: "CRLF" });
      expect(rtCrlf.endsWith("\r\n")).toBe(true);
      expect(rtCrlf.replace(/\r\n/g, "")).not.toContain("\n");

      const chirpCrlf = exportCodeplugCsv(sampleCh, { ...rtSpec, csvLineEnding: "CRLF" }, "CHIRP");
      expect(chirpCrlf.endsWith("\r\n")).toBe(true);
      expect(chirpCrlf.replace(/\r\n/g, "")).not.toContain("\n");

      const btechLfOverride = exportDmrCpsBundle(sampleCh, btechCpsSpec, {
        format: "BTECH_CPS",
        baseFilename: "lf_override",
        lineEnding: "LF",
      });
      for (const f of btechLfOverride.files) {
        expect(f.csvContent).not.toContain("\r\n");
        expect(f.csvContent.endsWith("\n")).toBe(true);
      }

      // Radio Manager API persistence of csvLineEnding (CRLF -> AUTO)
      const saveRadRes = await callApi("POST", "/api/radios", {
        id: "custom_crlf_radio",
        brand: "AnyTone",
        model: "AT-D878UV",
        programmerType: "CHIRP",
        csvLineEnding: "CRLF",
        maxChannels: 4000,
        maxNameLength: 16,
        supportedBands: ["2m", "70cm"],
        supportedModes: ["FM", "DMR"],
      });
      expect(saveRadRes.status).toBe(200);
      expect(ws.radioMgr.getRadio("custom_crlf_radio")?.csvLineEnding).toBe("CRLF");

      // Generate a plan on that radio & verify /api/codeplug/export honors per-radio CRLF when pref is AUTO
      const genRes = await callApi("POST", "/api/plan/generate", {
        mode: "PROXIMITY_SEARCH",
        center_location: "Tyler, TX",
        radius_miles: 25,
        radio_id: "custom_crlf_radio",
      });
      expect(genRes.status).toBe(200);

      const expAutoRes = await callApi("POST", "/api/codeplug/export", {
        programmer_type: "CHIRP",
        filename: "auto_radio_crlf.csv",
      });
      expect(expAutoRes.status).toBe(200);
      expect(String(expAutoRes.body).endsWith("\r\n")).toBe(true);
      expect(String(expAutoRes.body).replace(/\r\n/g, "")).not.toContain("\n");

      // Preferences global override to LF overrides per-radio CRLF
      const prefLfRes = await callApi("PUT", "/api/preferences", { csvLineEnding: "LF" });
      expect(prefLfRes.status).toBe(200);
      expect(JSON.parse(String(prefLfRes.body)).preferences.csvLineEnding).toBe("LF");

      const expLfRes = await callApi("POST", "/api/codeplug/export", {
        programmer_type: "CHIRP",
        filename: "global_lf.csv",
      });
      expect(expLfRes.status).toBe(200);
      expect(String(expLfRes.body)).not.toContain("\r\n");
      expect(String(expLfRes.body).endsWith("\n")).toBe(true);

      // Reset radio back to AUTO clears csvLineEnding
      const resetRadRes = await callApi("POST", "/api/radios", {
        id: "custom_crlf_radio",
        brand: "AnyTone",
        model: "AT-D878UV",
        programmerType: "CHIRP",
        csvLineEnding: "AUTO",
        maxChannels: 4000,
        maxNameLength: 16,
        supportedBands: ["2m", "70cm"],
        supportedModes: ["FM", "DMR"],
      });
      expect(resetRadRes.status).toBe(200);
      expect(ws.radioMgr.getRadio("custom_crlf_radio")?.csvLineEnding).toBeUndefined();
    });

    it("exports native 8-CSV Baofeng DM-32UV Factory CPS bundle (unquoted CRLF matching CPS exports)", () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const dm32Spec = ws.radioMgr.getRadio("baofeng_dm32uv")!;
      expect(dm32Spec.programmerType).toBe("VENDOR_CPS");
      expect(dm32Spec.csvLineEnding).toBe("CRLF");
      expect(Object.keys(dm32Spec.dmr?.cpsFiles || {})).toEqual([
        "radio_id",
        "talkgroups",
        "rx_groups",
        "channel",
        "zones",
        "scan_list",
        "analog_address",
        "digital_address",
      ]);

      const dm32Channels = [
        createRadioChannel({
          number: 1,
          name: "Tyler FM",
          rxFreq: 147.2,
          txFreq: 147.8,
          offset: 0.6,
          offsetDir: "+",
          mode: "FM",
          toneMode: "Tone",
          ctcss: "136.5",
          power: "High",
          zoneName: "2m FM",
        }),
        createRadioChannel({
          number: 2,
          name: "W5DMR TX",
          callsign: "W5DMR",
          rxFreq: 444.5,
          txFreq: 449.5,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          colorCode: 3,
          timeSlot: 1,
          dmrId: "3148",
          contact: "Texas Statewide",
          dmrCallType: "Group",
          rxGroupList: "W5DMR TS1",
          radioId: "3224901",
          zoneName: "East TX DMR",
        }),
        createRadioChannel({
          number: 3,
          name: "W5DMR Parrot",
          callsign: "W5DMR",
          rxFreq: 444.5,
          txFreq: 449.5,
          offset: 5.0,
          offsetDir: "+",
          mode: "DMR",
          colorCode: 3,
          timeSlot: 2,
          dmrId: "9990",
          contact: "Parrot",
          dmrCallType: "Private",
          rxGroupList: "W5DMR TS2",
          radioId: "3224901",
          zoneName: "East TX DMR",
        }),
      ];

      const bundle = exportDmrCpsBundle(dm32Channels, dm32Spec, {
        format: "BTECH_CPS",
        baseFilename: "tyler_dm32",
        primaryDmrId: "3224901",
        radioIdName: "W5CDN",
      });
      expect(bundle.files.map((f) => f.filename)).toEqual([
        "radioid.csv",
        "tg.csv",
        "rxgroups.csv",
        "channels.csv",
        "zones.csv",
        "scan.csv",
        "analog-contacts.csv",
        "digital-contacts.csv",
      ]);

      // Every DM-32UV CSV uses Windows CRLF (\r\n), zero bare LF, and unquoted standard CSV headers
      for (const file of bundle.files) {
        expect(file.csvContent.endsWith("\r\n")).toBe(true);
        expect(file.csvContent.replace(/\r\n/g, "")).not.toContain("\n");
        expect(file.csvContent.startsWith("No.,")).toBe(true);
      }

      const ridLines = bundle.files.find((f) => f.role === "radio_id")!.csvContent.trim().split("\r\n");
      expect(ridLines[0]).toBe("No.,Radio ID,Radio Name");
      expect(ridLines[1]).toBe("1,3224901,W5CDN");

      const tgLines = bundle.files.find((f) => f.role === "talkgroups")!.csvContent.trim().split("\r\n");
      expect(tgLines[0]).toBe("No.,Name,ID,Type");
      expect(tgLines).toContain("1,Texas Statewide,3148,Group Call");
      expect(tgLines).toContain("2,Disconnect,4000,Private Call");
      expect(tgLines).toContain("3,Parrot,9990,Private Call");

      const rxLines = bundle.files.find((f) => f.role === "rx_groups")!.csvContent.trim().split("\r\n");
      expect(rxLines[0]).toBe("No.,RX Group Name,Contact Members");
      expect(rxLines).toContain("1,Texas Statewide,Texas Statewide");
      // Private Calls are excluded from rxgroups.csv, and Parrot channel's RX Group List falls back cleanly to None
      expect(rxLines.join("\n")).not.toContain("Parrot");
      expect(rxLines.join("\n")).not.toContain("Disconnect");

      const chLines = bundle.files.find((f) => f.role === "channels")!.csvContent.trim().split("\r\n");
      const chCols = chLines[0].split(",");
      expect(chCols).toHaveLength(40);
      const fmRow = Object.fromEntries(chCols.map((k, i) => [k, chLines[1].split(",")[i]]));
      expect(fmRow["Channel Type"]).toBe("Analog");
      expect(fmRow["Color Code"]).toBe("0");
      expect(fmRow["APRS Report Type"]).toBe("Off");
      expect(fmRow["APRS Receive"]).toBe("0");
      expect(fmRow["DMR ID"]).toBe("W5CDN");

      const dmrRow = Object.fromEntries(chCols.map((k, i) => [k, chLines[2].split(",")[i]]));
      expect(dmrRow["Channel Type"]).toBe("Digital");
      expect(dmrRow["TX Contact"]).toBe("Texas Statewide");
      expect(dmrRow["RX Group List"]).toBe("Texas Statewide");
      expect(dmrRow["Color Code"]).toBe("3");
      expect(dmrRow["Time Slot"]).toBe("Slot 1");
      expect(dmrRow["DMR ID"]).toBe("W5CDN");
      expect(dmrRow["APRS Report Type"]).toBe("Off");
      expect(dmrRow["APRS Receive"]).toBe("0");

      const zoneLines = bundle.files.find((f) => f.role === "zones")!.csvContent.trim().split("\r\n");
      expect(zoneLines[0]).toBe("No.,Zone Name,Channel Members");
      expect(zoneLines).toContain("1,2m FM,Tyler FM");
      expect(zoneLines).toContain("2,East TX DMR,W5DMR TX|W5DMR Parrot");

      const scanLines = bundle.files.find((f) => f.role === "scan_list")!.csvContent.trim().split("\r\n");
      expect(scanLines[0]).toBe(
        "No.,Scan Name,CTC Scan Mode,Scan Tx Mode,Hang Time,Priority Channel 1,Priority Channel 2,Designed Channel,Priority Sweep Time,Talkback,Channel Members",
      );
      expect(scanLines).toContain(
        "2,East TX DMR,Detection CTC,Current Channel,3.0,None,None,W5DMR TX,500,0,W5DMR TX|W5DMR Parrot|",
      );

      const analogLines = bundle.files.find((f) => f.role === "analog_address")!.csvContent.trim().split("\r\n");
      expect(analogLines).toEqual(["No.,Analog Contacts,ID"]);

      const digitalLines = bundle.files.find((f) => f.role === "digital_address")!.csvContent.trim().split("\r\n");
      expect(digitalLines).toEqual(["No.,ID,Repeater,Name,City,Province,Country,Remark,Type,Alert Call"]);
    });

    it("inherits built-in multi-file dmr.cpsFiles, csvLineEnding, and fixed DM-32UV mappings when loading legacy user overrides", async () => {
      const userRadiosDir = path.join(tmpDir, "radios");
      fs.mkdirSync(userRadiosDir, { recursive: true });
      // Simulate a pre-v0.7.2 user-edited baofeng_dm32uv.yaml (e.g. GMRS removed, no dmr block, legacy DMR ID mapping)
      const legacyYaml = [
        "id: baofeng_dm32uv",
        "brand: Baofeng",
        "model: DM-32UV",
        "startChannel: 1",
        "maxChannels: 4000",
        "maxNameLength: 16",
        "programmerType: VENDOR_CPS",
        "supportedBands:",
        "  - 2m",
        "  - 70cm",
        "  - Airband",
        "  - WX",
        "supportedModes:",
        "  - FM",
        "  - AM",
        "  - DMR",
        "columnMappings:",
        "  - header: No.",
        "    source: number",
        "  - header: Channel Name",
        "    source: name",
        "  - header: RX Group List",
        "    source: static",
        "    defaultValue: None",
        "  - header: DMR ID",
        "    source: dmrId",
        "    defaultValue: None",
        "",
      ].join("\n");
      fs.writeFileSync(path.join(userRadiosDir, "baofeng_dm32uv.yaml"), legacyYaml, "utf-8");

      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const merged = ws.radioMgr.getRadio("baofeng_dm32uv")!;

      // User's custom supportedBands (without GMRS) are preserved
      expect(merged.supportedBands).toEqual(["2m", "70cm", "Airband", "WX"]);
      // Built-in multi-file CPS schema, DMR limits, CRLF, and fixed DM-32UV columnMappings are inherited
      expect(merged.csvLineEnding).toBe("CRLF");
      expect(merged.dmr?.limits).toEqual({ max_zone_name_len: 16, max_channels_per_zone: 64 });
      expect(Object.keys(merged.dmr?.cpsFiles || {})).toEqual([
        "radio_id",
        "talkgroups",
        "rx_groups",
        "channel",
        "zones",
        "scan_list",
        "analog_address",
        "digital_address",
      ]);
      expect(merged.columnMappings?.find((m) => m.header === "DMR ID")?.source).toBe("radioId");
      expect(merged.columnMappings?.find((m) => m.header === "RX Group List")?.source).toBe("rxGroupList");

      // Bundle export produces all 8 clean-named CRLF CSVs with resolved DMR ID and RX Group List
      const ch = createRadioChannel({
        number: 1,
        name: "W5DMR TX",
        callsign: "W5DMR",
        rxFreq: 444.5,
        txFreq: 449.5,
        offset: 5.0,
        offsetDir: "+",
        mode: "DMR",
        colorCode: 3,
        timeSlot: 1,
        dmrId: "3148",
        contact: "Texas Statewide",
        dmrCallType: "Group",
        rxGroupList: "W5DMR TS1",
        radioId: "3224901",
        zoneName: "East TX DMR",
      });
      const bundle = exportDmrCpsBundle([ch], merged, {
        format: "BTECH_CPS",
        primaryDmrId: "3224901",
        radioIdName: "W5CDN",
      });
      expect(bundle.files.map((f) => f.filename)).toEqual([
        "radioid.csv",
        "tg.csv",
        "rxgroups.csv",
        "channels.csv",
        "zones.csv",
        "scan.csv",
        "analog-contacts.csv",
        "digital-contacts.csv",
      ]);
      const chCsv = bundle.files.find((f) => f.role === "channels")!.csvContent;
      expect(chCsv).toContain("Texas Statewide,Texas Statewide");
      expect(chCsv).toContain("W5CDN");

      const dm32Zip = await JSZip.loadAsync(await createDmrCpsBundleZipBytes(bundle));
      expect(Object.keys(dm32Zip.files)).toContain("README_FIRST.txt");
      const dm32Readme = await dm32Zip.file("README_FIRST.txt")!.async("string");
      expect(dm32Readme).toContain("1. Radio ID List            <- radioid.csv");
      expect(dm32Readme).toContain("2. Talk Groups              <- tg.csv");
      expect(dm32Readme).toContain("3. Receive Group Call List  <- rxgroups.csv");
      expect(dm32Readme).toContain("4. Channel                  <- channels.csv");
      expect(dm32Readme).toContain("5. Zone                     <- zones.csv");
      expect(dm32Readme).toContain("6. Scan List (optional)     <- scan.csv");

      // If a user explicitly switches programmerType (e.g. CHIRP), VENDOR_CPS cpsFiles are NOT injected
      const chirpOverride = legacyYaml.replace("programmerType: VENDOR_CPS", "programmerType: CHIRP");
      fs.writeFileSync(path.join(userRadiosDir, "baofeng_dm32uv.yaml"), chirpOverride, "utf-8");
      ws.radioMgr.reload();
      const chirpSpec = ws.radioMgr.getRadio("baofeng_dm32uv")!;
      expect(chirpSpec.programmerType).toBe("CHIRP");
      expect(chirpSpec.dmr?.cpsFiles).toBeUndefined();
    });

    it("automatically assigns one Zone or Bank per Proximity ring on supporting radios and preserves ring zones across DMR expansion", async () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router = new ApiRouter(ws, "0.7.3");
      const callApi = async (method: string, pathname: string, body?: unknown) =>
        router.handle({
          method,
          pathname,
          query: new URLSearchParams(),
          bodyText: body ? JSON.stringify(body) : "",
        });

      // 1. Proximity search on a Zone radio (Baofeng DM-32UV) creates per-ring Zones automatically
      const dm32Res = await callApi("POST", "/api/plan/generate", {
        mode: "PROXIMITY_SEARCH",
        center_location: "Tyler, TX",
        radius_miles: 50,
        radio_id: "baofeng_dm32uv",
      });
      expect(dm32Res.status).toBe(200);
      const dm32Plan = JSON.parse(String(dm32Res.body));
      expect(dm32Plan.zone_bank_profile.kind).toBe("zone");
      expect(dm32Plan.zone_bank_profile.supportsZonesOrBanks).toBe(true);
      const dm32GroupNames: string[] = dm32Plan.zone_bank_groups.map((g: { name: string }) => g.name);
      expect(dm32GroupNames.some((n) => /^Ring 1 0-13mi/.test(n))).toBe(true);
      // Every non-template repeater channel belongs to a Ring zone
      const repeaterChs = dm32Plan.codeplug.channels.filter(
        (c: { specialType?: string; zoneName?: string | null; lat?: number | null }) =>
          c.lat !== null && c.specialType !== "WX" && c.specialType !== "CALLING",
      );
      expect(repeaterChs.length).toBeGreaterThan(0);
      for (const ch of repeaterChs) {
        expect(String(ch.zoneName || "")).toMatch(/^Ring [1-4] \d+-\d+mi/);
      }

      // Export DM-32UV ZIP and verify zones.csv contains the Ring zones and README_FIRST.txt is included
      const zipRes = await callApi("POST", "/api/codeplug/export-dmr-bundle", {
        format: "BTECH_CPS",
        filename: "tyler_prox",
        download_zip: true,
      });
      expect(zipRes.status).toBe(200);
      const zip = await JSZip.loadAsync(zipRes.body as Buffer);
      expect(Object.keys(zip.files)).toContain("README_FIRST.txt");
      const zonesCsv = await zip.file("zones.csv")!.async("string");
      expect(zonesCsv).toContain("Ring 1 0-13mi");

      // Expand DMR on the Proximity plan and verify expanded DMR repeaters preserve their Ring zone
      const expRes = await callApi("POST", "/api/codeplug/expand-dmr", {});
      expect(expRes.status).toBe(200);
      const expPlan = JSON.parse(String(expRes.body));
      const dmrChs = expPlan.codeplug.channels.filter(
        (c: { mode?: string; zoneName?: string | null }) =>
          String(c.mode || "").toUpperCase() === "DMR" && c.zoneName !== "My Hotspot",
      );
      for (const ch of dmrChs) {
        expect(String(ch.zoneName || "")).toMatch(/^Ring [1-4] \d+-\d+mi/);
      }

      // 2. Proximity search on a Bank radio (Icom IC-9700 RT Systems) creates per-ring Banks & exports Bank column
      const icRes = await callApi("POST", "/api/plan/generate", {
        mode: "PROXIMITY_SEARCH",
        center_location: "Tyler, TX",
        radius_miles: 50,
        radio_id: "icom_ic9700",
      });
      expect(icRes.status).toBe(200);
      const icPlan = JSON.parse(String(icRes.body));
      expect(icPlan.zone_bank_profile.kind).toBe("bank");
      expect(icPlan.zone_bank_profile.supportsZonesOrBanks).toBe(true);
      expect(icPlan.zone_bank_groups.some((g: { name: string }) => /^Ring 1 0-13mi/.test(g.name))).toBe(true);
      const rtCsvRes = await callApi("POST", "/api/codeplug/export", {
        programmer_type: "RT_SYSTEMS",
        filename: "ic9700_prox.csv",
      });
      expect(rtCsvRes.status).toBe(200);
      expect(String(rtCsvRes.body)).toContain(",Bank");
      expect(String(rtCsvRes.body)).toContain("Ring 1 0-13mi");

      // 3. Pure CHIRP radio without banks/zones (AnyTone AT-778UV) stays clean, and switching Target Radio to DM-32UV assigns Ring zones
      const chirpRes = await callApi("POST", "/api/plan/generate", {
        mode: "PROXIMITY_SEARCH",
        center_location: "Tyler, TX",
        radius_miles: 50,
        radio_id: "anytone_at778uv",
      });
      expect(chirpRes.status).toBe(200);
      const chirpPlan = JSON.parse(String(chirpRes.body));
      expect(chirpPlan.zone_bank_profile.supportsZonesOrBanks).toBe(false);
      expect(chirpPlan.zone_bank_groups).toEqual([]);

      const switchRes = await callApi("POST", "/api/codeplug/update", {
        radio_id: "baofeng_dm32uv",
        radio_changed: true,
      });
      expect(switchRes.status).toBe(200);
      const switchedPlan = JSON.parse(String(switchRes.body));
      expect(switchedPlan.zone_bank_groups.some((g: { name: string }) => /^Ring 1 0-13mi/.test(g.name))).toBe(true);

      // 4. Re-applying BY_RING explicitly via POST /api/codeplug/assign-zones also works
      const zbRes = await callApi("POST", "/api/codeplug/assign-zones", { rule: "BY_RING" });
      expect(zbRes.status).toBe(200);
      const zbPlan = JSON.parse(String(zbRes.body));
      expect(zbPlan.zone_bank_groups.some((g: { name: string }) => /^Ring 1 0-13mi/.test(g.name))).toBe(true);
    });

    it("supports Proximity By City zone grouping combining analog and digital channels per city and preserving across DMR expansion & recipes", async () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router = new ApiRouter(ws, "0.7.3");
      const callApi = async (method: string, pathname: string, body?: unknown) =>
        router.handle({
          method,
          pathname,
          query: new URLSearchParams(),
          bodyText: body ? JSON.stringify(body) : "",
        });

      const res = await callApi("POST", "/api/plan/generate", {
        mode: "PROXIMITY_SEARCH",
        center_location: "Tyler, TX",
        radius_miles: 50,
        radio_id: "baofeng_dm32uv",
        proximity_zone_grouping: "BY_CITY",
      });
      expect(res.status).toBe(200);
      const plan = JSON.parse(String(res.body));
      expect(plan.recipe.proximity.zone_grouping).toBe("BY_CITY");

      // Both analog FM and digital DMR repeaters in Tyler belong to the same "Tyler TX" zone
      const tylerChs = plan.codeplug.channels.filter(
        (c: { zoneName?: string | null }) => c.zoneName === "Tyler TX",
      );
      expect(tylerChs.length).toBeGreaterThan(0);
      expect(tylerChs.some((c: { mode?: string }) => String(c.mode || "").toUpperCase() === "FM")).toBe(true);
      expect(tylerChs.some((c: { mode?: string }) => String(c.mode || "").toUpperCase() === "DMR")).toBe(true);

      // Expand DMR and verify expanded DMR channels stay in their city zone ("Tyler TX") rather than per-repeater zones
      const expRes = await callApi("POST", "/api/codeplug/expand-dmr", {});
      expect(expRes.status).toBe(200);
      const expPlan = JSON.parse(String(expRes.body));
      const tylerDmrAfter = expPlan.codeplug.channels.filter(
        (c: { mode?: string; city?: string | null; zoneName?: string | null }) =>
          String(c.mode || "").toUpperCase() === "DMR" && String(c.city || "").toLowerCase() === "tyler",
      );
      expect(tylerDmrAfter.length).toBeGreaterThan(1);
      for (const ch of tylerDmrAfter) {
        expect(ch.zoneName).toBe("Tyler TX");
      }

      // Exported DM-32UV zones.csv groups both analog and digital channels under Tyler TX
      const zipRes = await callApi("POST", "/api/codeplug/export-dmr-bundle", {
        format: "BTECH_CPS",
        filename: "tyler_city_prox",
        download_zip: true,
      });
      expect(zipRes.status).toBe(200);
      const zip = await JSZip.loadAsync(zipRes.body as Buffer);
      const zonesCsv = await zip.file("zones.csv")!.async("string");
      expect(zonesCsv).toContain("Tyler TX,");

      // Switching Target Radio preserves BY_CITY grouping
      const swRes = await callApi("POST", "/api/codeplug/update", {
        radio_id: "btech_dmr6x2",
        radio_changed: true,
      });
      expect(swRes.status).toBe(200);
      const swPlan = JSON.parse(String(swRes.body));
      expect(swPlan.recipe.proximity.zone_grouping).toBe("BY_CITY");
      expect(swPlan.zone_bank_groups.some((g: { name: string }) => g.name === "Tyler TX")).toBe(true);

      // Saving and reloading recipe YAML preserves proximity.zone_grouping = BY_CITY
      const saveRes = await callApi("POST", "/api/recipes/save", { name: "tyler_by_city" });
      expect(saveRes.status).toBe(200);
      const saveBody = JSON.parse(String(saveRes.body));
      const reloaded = ws.recipeMgr.getRecipe(saveBody.filename);
      expect(reloaded.recipe.proximity?.zone_grouping).toBe("BY_CITY");
    });

    it("exports native 7-CSV AnyTone AT-D890UV Factory CPS bundle matching exact 77-col Channel, 4-col RX Group, 12-col Zone, and 18-col Scan List schemas", async () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const spec890 = ws.radioMgr.getRadio("anytone_atd890uv")!;
      expect(spec890.brand).toBe("AnyTone");
      expect(spec890.model).toBe("AT-D890UV");
      expect(spec890.programmerType).toBe("VENDOR_CPS");
      expect(spec890.csvLineEnding).toBe("CRLF");
      expect(spec890.supportedBands).toEqual(["2m", "1.25m", "70cm", "Airband", "WX"]);
      expect(spec890.supportedModes).toContain("AM");
      expect(spec890.supportedModes).toContain("DMR");
      expect(spec890.dmr?.cpsFiles?.channel?.columns).toHaveLength(77);
      // Exact trailing space preserved on "Zone Hide "
      expect(spec890.dmr?.cpsFiles?.zones?.columns?.[11]).toBe("Zone Hide ");

      const channels = [
        createRadioChannel({
          number: 1,
          name: "W5DMR TX",
          callsign: "W5DMR",
          rxFreq: 444.85,
          txFreq: 449.85,
          offsetDir: "+",
          offset: 5.0,
          mode: "DMR",
          power: "High",
          bandwidth: "12.5 kHz",
          colorCode: 2,
          timeSlot: 1,
          dmrId: "3148",
          contact: "Texas Statewide",
          dmrCallType: "Group",
          rxGroupList: "W5DMR TS1",
          radioId: "3224901",
          zoneName: "East TX DMR",
        }),
        createRadioChannel({
          number: 2,
          name: "Hotspot TX",
          callsign: "W5CDN",
          rxFreq: 438.8,
          txFreq: 438.8,
          offsetDir: "off",
          offset: 0,
          mode: "DMR",
          power: "Low",
          bandwidth: "12.5 kHz",
          colorCode: 1,
          timeSlot: 2,
          dmrId: "3148",
          contact: "Texas Statewide",
          dmrCallType: "Group",
          rxGroupList: "Hotspot RX",
          radioId: "3224901",
          zoneName: "My Hotspot",
          specialType: "DMR_HOTSPOT",
        }),
        createRadioChannel({
          number: 3,
          name: "TYR Tower",
          callsign: "KTYR",
          rxFreq: 120.1,
          txFreq: 120.1,
          offsetDir: "off",
          offset: 0,
          mode: "AM",
          power: "Low",
          bandwidth: "25 kHz",
          zoneName: "Airband",
          specialType: "AVIATION",
        }),
      ];

      const bundle = exportDmrCpsBundle(channels, spec890, {
        format: "BTECH_CPS",
        primaryDmrId: "3224901",
        radioIdName: "W5CDN",
      });

      expect(bundle.files.map((f) => f.filename)).toEqual([
        "radioid.csv",
        "talkgroups.csv",
        "rxgroups.csv",
        "channel.csv",
        "zones.csv",
        "scanlist.csv",
        "digital_address.csv",
      ]);

      // Every AT-D890UV CPS CSV uses Windows CRLF (\r\n) with zero bare LF
      for (const file of bundle.files) {
        expect(file.csvContent.endsWith("\r\n")).toBe(true);
        expect(file.csvContent.replace(/\r\n/g, "")).not.toContain("\n");
      }

      const parseQuotedRow = (line: string): string[] =>
        line
          .replace(/^"/, "")
          .replace(/"$/, "")
          .split('","');

      // 1. Radio ID
      const ridLines = bundle.files.find((f) => f.role === "radio_id")!.csvContent.trim().split("\r\n");
      expect(ridLines[0]).toBe('"No.","Radio ID","Name"');
      expect(ridLines[1]).toBe('"1","3224901","W5CDN"');

      // 2. Talk Groups (includes standard 4000 Disconnect & 9990 Parrot utility Private Calls)
      const tgLines = bundle.files.find((f) => f.role === "talkgroups")!.csvContent.trim().split("\r\n");
      expect(tgLines[0]).toBe('"No.","Radio ID","Name","Call Type","Call Alert"');
      expect(tgLines.some((l) => l.includes('"3148","Texas Statewide","Group Call","None"'))).toBe(true);
      expect(tgLines.some((l) => l.includes('"4000","Disconnect","Private Call","None"'))).toBe(true);
      expect(tgLines.some((l) => l.includes('"9990","Parrot","Private Call","None"'))).toBe(true);

      // 3. RX Groups (4 columns including Contact TG/DMR ID — 1-to-1 per talkgroup, deduplicated across repeater & hotspot)
      const rxLines = bundle.files.find((f) => f.role === "rx_groups")!.csvContent.trim().split("\r\n");
      expect(rxLines[0]).toBe('"No.","Group Name","Contact","Contact TG/DMR ID"');
      expect(rxLines).toHaveLength(2);
      expect(rxLines[1]).toBe('"1","Texas Statewide","Texas Statewide","3148"');

      // 4. Channels (exact 77-column header verbatim from AT-D890UV CPS export)
      const chLines = bundle.files.find((f) => f.role === "channels")!.csvContent.trim().split("\r\n");
      const chHeader = parseQuotedRow(chLines[0]);
      expect(chHeader).toHaveLength(77);
      expect(chHeader[9]).toBe("Contact/Talk Group");
      expect(chHeader[10]).toBe("Contact/Talk Group Call Type");
      expect(chHeader[11]).toBe("Contact/Talk Group TG/DMR ID");
      expect(chHeader[20]).toBe("RX Color Code");
      expect(chHeader[76]).toBe("txcc");

      const rptRow = parseQuotedRow(chLines[1]);
      expect(rptRow).toHaveLength(77);
      const rptByCol = Object.fromEntries(chHeader.map((h, i) => [h, rptRow[i]]));
      expect(rptByCol["Channel Type"]).toBe("D-Digital");
      expect(rptByCol["Contact/Talk Group"]).toBe("Texas Statewide");
      expect(rptByCol["Contact/Talk Group Call Type"]).toBe("Group Call");
      expect(rptByCol["Contact/Talk Group TG/DMR ID"]).toBe("3148");
      expect(rptByCol["Radio ID"]).toBe("W5CDN");
      expect(rptByCol["Busy Lock/TX Permit"]).toBe("Same Color Code");
      expect(rptByCol["RX Color Code"]).toBe("2");
      expect(rptByCol["txcc"]).toBe("2");
      expect(rptByCol["Slot"]).toBe("1");
      expect(rptByCol["Receive Group List"]).toBe("Texas Statewide");
      expect(rptByCol["PTT Prohibit"]).toBe("Off");
      expect(rptByCol["AES Digital Encryption"]).toBe("Normal Encryption");
      expect(rptByCol["Custom CTCSS"]).toBe("251.1");
      expect(rptByCol["2TONE Decode"]).toBe("0");
      expect(rptByCol["Exclude channel from roaming"]).toBe("0");
      expect(rptByCol["DMR MODE"]).toBe("1"); // Repeater

      const hsRow = parseQuotedRow(chLines[2]);
      const hsByCol = Object.fromEntries(chHeader.map((h, i) => [h, hsRow[i]]));
      expect(hsByCol["DMR MODE"]).toBe("0"); // Simplex hotspot
      expect(hsByCol["Busy Lock/TX Permit"]).toBe("Always");
      expect(hsByCol["RX Color Code"]).toBe("1");
      expect(hsByCol["txcc"]).toBe("1");

      const airRow = parseQuotedRow(chLines[3]);
      const airByCol = Object.fromEntries(chHeader.map((h, i) => [h, airRow[i]]));
      expect(airByCol["Channel Type"]).toBe("A-Analog");
      expect(airByCol["PTT Prohibit"]).toBe("On"); // RX-only Airband

      // 5. Zones (exact 12-column header including trailing space on "Zone Hide ")
      const zoneLines = bundle.files.find((f) => f.role === "zones")!.csvContent.trim().split("\r\n");
      expect(zoneLines[0]).toBe(
        '"No.","Zone Name","Zone Channel Member","Zone Channel Member RX Frequency","Zone Channel Member TX Frequency","A Channel","A Channel RX Frequency","A Channel TX Frequency","B Channel","B Channel RX Frequency","B Channel TX Frequency","Zone Hide "',
      );
      expect(zoneLines[1]).toBe(
        '"1","East TX DMR","W5DMR TX","444.85000","449.85000","W5DMR TX","444.85000","449.85000","W5DMR TX","444.85000","449.85000","0"',
      );

      // 6. Scan List (exact 18-column header with RX/TX frequencies)
      const scanLines = bundle.files.find((f) => f.role === "scan_list")!.csvContent.trim().split("\r\n");
      expect(scanLines[0]).toBe(
        '"No.","Scan List Name","Scan Channel Member","Scan Channel Member RX Frequency","Scan Channel Member TX Frequency","Scan Mode","Priority Channel Select","Priority Channel 1","Priority Channel 1 RX Frequency","Priority Channel 1 TX Frequency","Priority Channel 2","Priority Channel 2 RX Frequency","Priority Channel 2 TX Frequency","Revert Channel","Look Back Time A[s]","Look Back Time B[s]","Dropout Delay Time[s]","Dwell Time[s]"',
      );
      const scanRow = parseQuotedRow(scanLines[1]);
      expect(scanRow).toHaveLength(18);
      expect(scanRow[1]).toBe("East TX DMR");
      expect(scanRow[2]).toBe("W5DMR TX");
      expect(scanRow[3]).toBe("444.85000");
      expect(scanRow[4]).toBe("449.85000");

      // 7. Digital Contact List header template
      const digiLines = bundle.files.find((f) => f.role === "digital_address")!.csvContent.trim().split("\r\n");
      expect(digiLines).toHaveLength(1);
      expect(digiLines[0]).toBe('"No.","Radio ID","Callsign","Name","City","State","Country","Remarks","Call Type","Call Alert"');

      // ZIP archive includes README_FIRST.txt with Factory CPS import order
      const zipBuf = await createDmrCpsBundleZipBytes(bundle);
      const zip = await JSZip.loadAsync(zipBuf);
      expect(Object.keys(zip.files)).toContain("README_FIRST.txt");
      expect(await zip.file("README_FIRST.txt")!.async("string")).toContain("1. Radio ID List");
    });

    it("exports native 5-CSV RT Systems ATD890 (AnyTone AT-D890UV) and DMR-6X2 bundles from unified hardware profiles", async () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const listedIds = ws.radioMgr.listRadios().map((r) => r.id);
      expect(listedIds).toContain("anytone_atd890uv");
      expect(listedIds).toContain("btech_dmr6x2");
      expect(listedIds).not.toContain("anytone_atd890uv_rt_systems");
      expect(listedIds).not.toContain("btech_dmr6x2_rt_systems");
      expect(listedIds).not.toContain("icom_ic9700_chirp");

      // Legacy programmer-variant IDs still resolve cleanly via alias to the unified hardware profile
      const specRt = ws.radioMgr.getRadio("anytone_atd890uv_rt_systems")!;
      expect(specRt.id).toBe("anytone_atd890uv");
      expect(specRt.brand).toBe("AnyTone");
      expect(specRt.model).toBe("AT-D890UV");
      expect(specRt.csvLineEnding).toBe("CRLF");
      expect(specRt.supportedBands).toEqual(["2m", "1.25m", "70cm", "Airband", "WX"]);

      const channels = [
        createRadioChannel({
          number: 1,
          name: "W5DMR TX",
          callsign: "W5DMR",
          rxFreq: 444.85,
          txFreq: 449.85,
          offsetDir: "+",
          offset: 5.0,
          mode: "DMR",
          power: "High",
          bandwidth: "12.5 kHz",
          colorCode: 2,
          timeSlot: 1,
          dmrId: "3148",
          contact: "Texas Statewide",
          dmrCallType: "Group",
          rxGroupList: "W5DMR TS1",
          radioId: "3224901",
          zoneName: "East TX DMR",
        }),
        createRadioChannel({
          number: 2,
          name: "Hotspot TX",
          callsign: "W5CDN",
          rxFreq: 438.8,
          txFreq: 438.8,
          offsetDir: "off",
          offset: 0,
          mode: "DMR",
          power: "Low",
          bandwidth: "12.5 kHz",
          colorCode: 1,
          timeSlot: 2,
          dmrId: "3148",
          contact: "Texas Statewide",
          dmrCallType: "Group",
          rxGroupList: "Hotspot RX",
          radioId: "3224901",
          zoneName: "My Hotspot",
          specialType: "DMR_HOTSPOT",
        }),
        createRadioChannel({
          number: 3,
          name: "TYR Tower",
          callsign: "KTYR",
          rxFreq: 120.1,
          txFreq: 120.1,
          offsetDir: "off",
          offset: 0,
          mode: "AM",
          power: "Low",
          bandwidth: "25 kHz",
          zoneName: "Airband",
          specialType: "AVIATION",
        }),
      ];

      const bundle = exportDmrCpsBundle(channels, specRt, {
        format: "RT_SYSTEMS",
        primaryDmrId: "3224901",
        radioIdName: "W5CDN",
      });

      expect(bundle.files.map((f) => f.filename)).toEqual([
        "radio_id.csv",
        "talkgroups.csv",
        "group_lists.csv",
        "memories.csv",
        "zones.csv",
      ]);

      // Exact 10-column AT-D890UV RT Systems Talk Groups CSV (starts with Channel Number)
      const tgLines = bundle.files.find((f) => f.role === "talkgroups")!.csvContent.trim().split("\r\n");
      expect(tgLines[0]).toBe("Channel Number,Call ID,Name,Call Type,Call Rx Tone,Callsign,City,State,Country,Remarks");
      expect(tgLines.some((l) => l.startsWith("1,3148,Texas Statewide,Group Call,Off,"))).toBe(true);
      expect(tgLines.some((l) => l.includes(",4000,Disconnect,Private Call,Off,"))).toBe(true);
      expect(tgLines.some((l) => l.includes(",9990,Parrot,Private Call,Off,"))).toBe(true);

      // Exact 53-column AT-D890UV RT Systems Memories CSV
      const memLines = bundle.files.find((f) => f.role === "channels")!.csvContent.trim().split("\r\n");
      const memHeader = memLines[0].split(",");
      expect(memHeader).toHaveLength(53);
      expect(memLines[0]).toBe(
        "Channel Number,Receive Frequency,Transmit Frequency,Correct Frequency,Offset Frequency,Offset Direction,Operating Mode,Bandwidth,Name,Tone Mode,CTCSS,Rx CTCSS,DCS,Rx DCS,DCS Polarity,Squelch Mode,Tx Power,Busy Lockout,Optional Signal,DTMF ID,2 Tone,2 Tone Decode,QDC1200,5 Tone,PTTID,Offset Reverse,Compander,Scan List,Auto Scan,Admit Criteria,RX ColorCode,TX ColorCode,Repeater Slot,Slot Suit,Radio ID,Talk Group,Group List,DataACK Disable,Call Confirmation,SMS Confirmation,Ranging,Encryption,Exclude Roaming,Lone Worker,DMR Mode,Talk Around,Send Alias,DMR CRC Ignore,SMS Forbid,Tx Interrupt,APRS Rx,APRS Channel,Comment",
      );

      const rptCols = memLines[1].split(",");
      const rptByCol = Object.fromEntries(memHeader.map((h, i) => [h, rptCols[i]]));
      expect(rptByCol["Operating Mode"]).toBe("Digital");
      expect(rptByCol["Bandwidth"]).toBe("12.5 kHz");
      expect(rptByCol["Admit Criteria"]).toBe("Same Color Code");
      expect(rptByCol["RX ColorCode"]).toBe("2");
      expect(rptByCol["TX ColorCode"]).toBe("2");
      expect(rptByCol["Repeater Slot"]).toBe("1");
      expect(rptByCol["Slot Suit"]).toBe("Off");
      expect(rptByCol["Radio ID"]).toBe("W5CDN");
      expect(rptByCol["Talk Group"]).toBe("Texas Statewide");
      expect(rptByCol["Group List"]).toBe("Texas Statewide");
      expect(rptByCol["Encryption"]).toBe("None");
      expect(rptByCol["DMR Mode"]).toBe("Repeater");
      expect(rptByCol["DMR CRC Ignore"]).toBe("Off");
      expect(rptByCol["SMS Forbid"]).toBe("Off");
      expect(rptByCol["Tx Interrupt"]).toBe("Off");

      const hsCols = memLines[2].split(",");
      const hsByCol = Object.fromEntries(memHeader.map((h, i) => [h, hsCols[i]]));
      expect(hsByCol["DMR Mode"]).toBe("Simplex");
      expect(hsByCol["Admit Criteria"]).toBe("Always");
      expect(hsByCol["RX ColorCode"]).toBe("1");
      expect(hsByCol["TX ColorCode"]).toBe("1");

      const airCols = memLines[3].split(",");
      const airByCol = Object.fromEntries(memHeader.map((h, i) => [h, airCols[i]]));
      expect(airByCol["Operating Mode"]).toBe("AM");
      expect(airByCol["Bandwidth"]).toBe("25 kHz");

      // README_FIRST.txt displays AT-D890UV RT Systems import workflow
      const zipBuf = await createDmrCpsBundleZipBytes(bundle);
      const zip = await JSZip.loadAsync(zipBuf);
      const readme = await zip.file("README_FIRST.txt")!.async("string");
      expect(readme).toContain("RT Systems AnyTone AT-D890UV (ATD890) Import Workflow:");
      expect(readme).toContain("talkgroups.csv");
      expect(readme).toContain("memories.csv");

      // Unified anytone_atd890uv with RT_SYSTEMS format produces exact AT-D890UV RT Systems CSVs (both bundle and single CSV)
      const specCps = ws.radioMgr.getRadio("anytone_atd890uv")!;
      const bundleFromCps = exportDmrCpsBundle(channels, specCps, {
        format: "RT_SYSTEMS",
        primaryDmrId: "3224901",
        radioIdName: "W5CDN",
      });
      expect(bundleFromCps.files.find((f) => f.role === "talkgroups")!.csvContent.trim().split("\r\n")[0]).toBe(
        "Channel Number,Call ID,Name,Call Type,Call Rx Tone,Callsign,City,State,Country,Remarks",
      );
      expect(bundleFromCps.files.find((f) => f.role === "channels")!.csvContent.trim().split("\r\n")[0]).toBe(
        memLines[0],
      );
      expect(exportCodeplugCsv(channels, specCps, "RT_SYSTEMS").trim().split("\r\n")[0]).toBe(memLines[0]);

      // Unified BTECH DMR-6X2 profile (and legacy alias) exports exact 5-CSV RT Systems DMR-6X2 bundle
      const spec6x2Rt = ws.radioMgr.getRadio("btech_dmr6x2_rt_systems")!;
      expect(spec6x2Rt.id).toBe("btech_dmr6x2");
      expect(spec6x2Rt.brand).toBe("BTECH");
      expect(spec6x2Rt.model).toBe("DMR-6X2");
      const bundle6x2Rt = exportDmrCpsBundle(channels.slice(0, 2), spec6x2Rt, {
        format: "RT_SYSTEMS",
        primaryDmrId: "3224901",
        radioIdName: "W5CDN",
      });
      expect(bundle6x2Rt.files.map((f) => f.filename)).toEqual([
        "radio_id.csv",
        "talkgroups.csv",
        "group_lists.csv",
        "memories.csv",
        "zones.csv",
      ]);
      expect(bundle6x2Rt.files.find((f) => f.role === "talkgroups")!.csvContent.trim().split("\r\n")[0]).toBe(
        "Call ID,Name,Call Type,Call Rx Tone,Callsign,City,State,Country,Remarks",
      );
      expect(bundle6x2Rt.files.find((f) => f.role === "channels")!.csvContent.trim().split("\r\n")[0]).toBe(
        RT_SYSTEMS_DMR6X2_MEMORY_COLUMNS.join(","),
      );
      expect(exportCodeplugCsv(channels.slice(0, 2), spec6x2Rt, "RT_SYSTEMS").trim().split("\r\n")[0]).toBe(
        RT_SYSTEMS_DMR6X2_MEMORY_COLUMNS.join(","),
      );
    });

    it("creates both Ring + City zones in Proximity mode (default) and per-City / Route+City zones in Route Corridor mode", async () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router = new ApiRouter(ws, "0.8.2");
      const callApi = async (method: string, pathname: string, body?: unknown) =>
        router.handle({
          method,
          pathname,
          query: new URLSearchParams(),
          bodyText: body ? JSON.stringify(body) : "",
        });

      // 1. Proximity default (BY_RING_AND_CITY) on AnyTone AT-D890UV puts every repeater in BOTH its Ring zone AND its City zone
      const proxRes = await callApi("POST", "/api/plan/generate", {
        mode: "PROXIMITY_SEARCH",
        center_location: "Tyler, TX",
        radius_miles: 50,
        radio_id: "anytone_atd890uv",
      });
      expect(proxRes.status).toBe(200);
      const proxPlan = JSON.parse(String(proxRes.body));
      expect(proxPlan.recipe.proximity.zone_grouping).toBe("BY_RING_AND_CITY");
      const proxGroups: string[] = proxPlan.zone_bank_groups.map((g: { name: string }) => g.name);
      expect(proxGroups.some((n) => /^Ring 1 0-13mi/.test(n))).toBe(true);
      expect(proxGroups).toContain("Tyler TX");
      expect(proxGroups).toContain("Longview TX");

      const tylerProxChs = proxPlan.codeplug.channels.filter(
        (c: { city?: string | null; specialType?: string }) =>
          String(c.city || "").toLowerCase() === "tyler" && c.specialType !== "WX" && c.specialType !== "CALLING",
      );
      expect(tylerProxChs.length).toBeGreaterThan(0);
      for (const ch of tylerProxChs) {
        const zones = String(ch.zoneName || "").split(/,\s*/);
        expect(zones.some((z) => /^Ring [1-4] \d+-\d+mi/.test(z))).toBe(true);
        expect(zones).toContain("Tyler TX");
      }

      // Expand DMR on Proximity BY_RING_AND_CITY -> expanded DMR channels keep BOTH Ring and City zones in zones.csv
      const proxExp = await callApi("POST", "/api/codeplug/expand-dmr", {});
      expect(proxExp.status).toBe(200);
      const proxZipRes = await callApi("POST", "/api/codeplug/export-dmr-bundle", {
        format: "BTECH_CPS",
        filename: "tyler_ring_city",
        download_zip: true,
      });
      expect(proxZipRes.status).toBe(200);
      const proxZip = await JSZip.loadAsync(proxZipRes.body as Buffer);
      const proxZonesCsv = await proxZip.file("zones.csv")!.async("string");
      expect(proxZonesCsv).toContain('"Ring 1 0-13mi"');
      expect(proxZonesCsv).toContain('"Tyler TX"');

      // 2. Route Corridor default (BY_CITY) creates one Zone per city along the route and preserves across DMR expansion & recipes
      const corrRes = await callApi("POST", "/api/plan/generate", {
        mode: "ROUTE_CORRIDOR",
        waypoints: ["Tyler, TX", "Shreveport, LA"],
        corridor_width: 25,
        radio_id: "anytone_atd890uv",
      });
      expect(corrRes.status).toBe(200);
      const corrPlan = JSON.parse(String(corrRes.body));
      expect(corrPlan.recipe.corridor.zone_grouping).toBe("BY_CITY");
      const corrGroups: string[] = corrPlan.zone_bank_groups.map((g: { name: string }) => g.name);
      expect(corrGroups).toContain("Tyler TX");
      expect(corrGroups).toContain("Longview TX");

      // Expand DMR on Route Corridor BY_CITY -> expanded DMR channels stay in their City zone
      const corrExp = await callApi("POST", "/api/codeplug/expand-dmr", {});
      expect(corrExp.status).toBe(200);
      const corrExpPlan = JSON.parse(String(corrExp.body));
      const tylerCorrDmr = corrExpPlan.codeplug.channels.filter(
        (c: { mode?: string; city?: string | null }) =>
          String(c.mode || "").toUpperCase() === "DMR" && String(c.city || "").toLowerCase() === "tyler",
      );
      expect(tylerCorrDmr.length).toBeGreaterThan(1);
      for (const ch of tylerCorrDmr) {
        expect(ch.zoneName).toBe("Tyler TX");
      }

      // 3. Route Corridor BY_ROUTE_AND_CITY creates both a corridor-wide zone AND per-city zones
      const bothCorrRes = await callApi("POST", "/api/plan/generate", {
        mode: "ROUTE_CORRIDOR",
        waypoints: ["Tyler, TX", "Shreveport, LA"],
        corridor_width: 25,
        corridor_zone_grouping: "BY_ROUTE_AND_CITY",
        radio_id: "anytone_atd890uv",
      });
      expect(bothCorrRes.status).toBe(200);
      const bothCorrPlan = JSON.parse(String(bothCorrRes.body));
      expect(bothCorrPlan.recipe.corridor.zone_grouping).toBe("BY_ROUTE_AND_CITY");
      const bothGroups: string[] = bothCorrPlan.zone_bank_groups.map((g: { name: string }) => g.name);
      expect(bothGroups).toContain("Tyler-Shreveport");
      expect(bothGroups).toContain("Tyler TX");
      expect(bothGroups).toContain("Longview TX");

      // Save and reload recipe YAML preserves corridor.zone_grouping = BY_ROUTE_AND_CITY
      const saveRes = await callApi("POST", "/api/recipes/save", { name: "i20_route_and_city" });
      expect(saveRes.status).toBe(200);
      const saveBody = JSON.parse(String(saveRes.body));
      const reloaded = ws.recipeMgr.getRecipe(saveBody.filename);
      expect(reloaded.recipe.corridor?.zone_grouping).toBe("BY_ROUTE_AND_CITY");

      // 4. Route Corridor NONE leaves channels ungrouped
      const noneCorrRes = await callApi("POST", "/api/plan/generate", {
        mode: "ROUTE_CORRIDOR",
        waypoints: ["Tyler, TX", "Shreveport, LA"],
        corridor_width: 25,
        corridor_zone_grouping: "NONE",
        radio_id: "anytone_atd890uv",
      });
      expect(noneCorrRes.status).toBe(200);
      const noneCorrPlan = JSON.parse(String(noneCorrRes.body));
      expect(noneCorrPlan.recipe.corridor.zone_grouping).toBe("NONE");
      expect(noneCorrPlan.zone_bank_groups).toEqual([]);
    });

    it("saves, validates, round-trips, assembles, and exports DMR channels authored in Preset Templates", async () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router = new ApiRouter(ws, "0.8.3");
      const callApi = async (method: string, pathname: string, body?: unknown) =>
        router.handle({
          method,
          pathname,
          query: new URLSearchParams(),
          bodyText: body ? JSON.stringify(body) : "",
        });

      // 1. Save a Preset Template containing explicit DMR channels + an analog FM channel
      const saveRes = await callApi("POST", "/api/templates", {
        id: "east_tx_dmr_tpl",
        name: "East TX DMR Channels",
        tagText: "DMR",
        tagColorHex: "#a78bfa",
        description: "Local DMR repeater and simplex channels",
        channels: [
          {
            name: "W5ETX TX SW",
            callsign: "W5ETX",
            rxFreq: 444.85,
            offsetDir: "+",
            offset: 5.0,
            mode: "DMR",
            power: "High",
            toneMode: "Tone", // should be forced to None on DMR
            toneVal: "100.0",
            colorCode: 2,
            timeSlot: 1,
            dmrId: "3148",
            contact: "Texas Statewide",
            dmrCallType: "Group",
            dmrRepeaterId: "314801",
            rxGroupList: "W5ETX TS1",
            zoneName: "East TX DMR",
            comment: "Primary TX Statewide",
          },
          {
            name: "W5ETX Parrot",
            callsign: "W5ETX",
            rxFreq: 444.85,
            offsetDir: "+",
            offset: 5.0,
            mode: "DMR",
            power: "Mid",
            colorCode: 2,
            timeSlot: 2,
            dmrId: "9990",
            contact: "Parrot",
            zoneName: "East TX DMR",
            comment: "Echo test",
          },
          {
            name: "DMR Simplex",
            rxFreq: 441.0,
            offsetDir: "off",
            offset: 0,
            mode: "DMR",
            power: "Low",
            colorCode: 1,
            timeSlot: 1,
            dmrId: "99",
            contact: "Simplex 99",
            dmrCallType: "Group",
            zoneName: "DMR Simplex",
            comment: "UHF DMR simplex",
          },
          {
            name: "2m Analog",
            rxFreq: 146.52,
            offsetDir: "off",
            offset: 0,
            mode: "FM",
            power: "High",
            colorCode: 5, // stale DMR metadata should NOT persist onto FM rows
            timeSlot: 2,
            zoneName: "Calling",
            comment: "Analog simplex",
          },
        ],
      });
      expect(saveRes.status).toBe(200);
      const savePayload = JSON.parse(String(saveRes.body));
      const savedTpl = savePayload.templates.find((t: { id: string }) => t.id === "east_tx_dmr_tpl");
      expect(savedTpl).toBeDefined();
      expect(savedTpl.channels).toHaveLength(4);

      // Verify DMR fields persisted cleanly and analog tone was cleared
      const ch0 = savedTpl.channels[0];
      expect(ch0.mode).toBe("DMR");
      expect(ch0.bandwidth).toBe("12.5KHz");
      expect(ch0.toneMode).toBe("None");
      expect(ch0.colorCode).toBe(2);
      expect(ch0.timeSlot).toBe(1);
      expect(ch0.dmrId).toBe("3148");
      expect(ch0.contact).toBe("Texas Statewide");
      expect(ch0.dmrCallType).toBe("Group");
      expect(ch0.dmrRepeaterId).toBe("314801");
      expect(ch0.rxGroupList).toBe("W5ETX TS1");
      expect(ch0.zoneName).toBe("East TX DMR");
      expect(ch0.callsign).toBe("W5ETX");

      // Utility TG 9990 auto-defaults to Private call type
      const ch1 = savedTpl.channels[1];
      expect(ch1.dmrCallType).toBe("Private");
      expect(ch1.timeSlot).toBe(2);

      // Analog FM row must not carry stale DMR colorCode/timeSlot
      const ch3 = savedTpl.channels[3];
      expect(ch3.mode).toBe("FM");
      expect(ch3.bandwidth).toBe("25KHz");
      expect(ch3.colorCode).toBeUndefined();
      expect(ch3.timeSlot).toBeUndefined();
      expect(ch3.zoneName).toBe("Calling");

      // 2. Reject invalid DMR Color Code (>15) and invalid Time Slot (3)
      const badCcRes = await callApi("POST", "/api/templates", {
        id: "bad_dmr_cc",
        name: "Bad CC",
        channels: [{ name: "Bad", rxFreq: 444.85, mode: "DMR", colorCode: 16, timeSlot: 1 }],
      });
      expect(badCcRes.status).toBe(400);
      const badTsRes = await callApi("POST", "/api/templates", {
        id: "bad_dmr_ts",
        name: "Bad TS",
        channels: [{ name: "Bad", rxFreq: 444.85, mode: "DMR", colorCode: 1, timeSlot: 3 }],
      });
      expect(badTsRes.status).toBe(400);

      // 3. YAML export + strict validateTemplateFile + templateFileToRadioChannels + radioChannelToTemplateItem round-trip
      const exported = ws.templateMgr.exportTemplateYaml("east_tx_dmr_tpl");
      expect(exported.yaml).toContain("dmrRepeaterId: \"314801\"");
      expect(exported.yaml).toContain("rxGroupList: W5ETX TS1");
      expect(exported.yaml).toContain("zoneName: East TX DMR");
      const loadedTpl = ws.templateMgr.getTemplate("east_tx_dmr_tpl");
      const radioChs = templateFileToRadioChannels(loadedTpl);
      expect(isExplicitCustomDmrChannel(radioChs[0])).toBe(true);
      expect(radioChs[0].dmrRepeaterId).toBe("314801");
      expect(radioChs[0].rxGroupList).toBe("W5ETX TS1");
      expect(radioChs[0].dmrCallType).toBe("Group");
      expect(radioChs[0].zoneName).toBe("East TX DMR");
      expect(radioChs[1].dmrCallType).toBe("Private");
      const roundTripItem = radioChannelToTemplateItem(radioChs[0]);
      expect(roundTripItem.dmrRepeaterId).toBe("314801");
      expect(roundTripItem.dmrCallType).toBe("Group");
      expect(roundTripItem.rxGroupList).toBe("W5ETX TS1");
      expect(roundTripItem.zoneName).toBe("East TX DMR");

      // 4. CSV template import preserves DMR columns
      const csvTpl = validateTemplateFile({
        id: "csv_dmr_import",
        name: "CSV DMR Import",
        rawCsvContent: [
          "Name,RX Frequency,TX Frequency,Mode,Power,Color Code,Time Slot,Talkgroup,Contact,Call Type,RX Group List,Zone,Callsign",
          "Local DMR,444.85000,449.85000,DMR,High,3,Slot 2,3148,TX Statewide,Group Call,Local TS2,Local DMR,W5ETX",
        ].join("\n"),
      });
      expect(csvTpl.channels).toHaveLength(1);
      expect(csvTpl.channels[0].mode).toBe("DMR");
      expect(csvTpl.channels[0].bandwidth).toBe("12.5KHz");
      expect(csvTpl.channels[0].colorCode).toBe(3);
      expect(csvTpl.channels[0].timeSlot).toBe(2);
      expect(csvTpl.channels[0].dmrId).toBe("3148");
      expect(csvTpl.channels[0].contact).toBe("TX Statewide");
      expect(csvTpl.channels[0].dmrCallType).toBe("Group");
      expect(csvTpl.channels[0].rxGroupList).toBe("Local TS2");
      expect(csvTpl.channels[0].zoneName).toBe("Local DMR");

      // 5. Assemble a plan containing the custom DMR template with autoExpandDmr enabled -> explicit custom DMR template channels stay intact & build DMR artifacts
      await callApi("POST", "/api/preferences", { autoExpandDmr: true, primaryDmrId: "3224901" });
      const planRes = await callApi("POST", "/api/plan/generate", {
        mode: "PROXIMITY_SEARCH",
        center_location: "Tyler, TX",
        radius_miles: 25,
        name: "My DMR Templates",
        radio_id: "btech_dmr6x2",
        sequence_order: ["TEMPLATE:east_tx_dmr_tpl"],
      });
      expect(planRes.status).toBe(200);
      const plan = JSON.parse(String(planRes.body));
      expect(plan.codeplug.channels).toHaveLength(4);
      expect(plan.codeplug.channels[0].dmrId).toBe("3148");
      expect(plan.codeplug.channels[0].colorCode).toBe(2);
      expect(plan.codeplug.channels[0].timeSlot).toBe(1);
      expect(plan.codeplug.channels[0].rxGroupList).toBe("W5ETX TS1");
      expect(plan.codeplug.channels[0].zoneName).toBe("East TX DMR");
      expect(plan.dmr_artifacts).toBeTruthy();
      expect(plan.dmr_artifacts.contacts.some((c: { id: number }) => c.id === 3148)).toBe(true);
      expect(plan.dmr_artifacts.contacts.some((c: { id: number }) => c.id === 99)).toBe(true);
      expect(plan.dmr_artifacts.rxGroupLists.some((g: { name: string; contacts: string[] }) => g.name === "Texas Statewide" && g.contacts.length === 1 && g.contacts[0] === "Texas Statewide")).toBe(true);
      expect(plan.dmr_artifacts.zones.some((z: { name: string }) => z.name === "East TX DMR")).toBe(true);

      // Manual Expand DMR must also preserve explicit custom template DMR channels
      const expRes = await callApi("POST", "/api/codeplug/expand-dmr", {});
      expect(expRes.status).toBe(200);
      const expPlan = JSON.parse(String(expRes.body));
      expect(expPlan.codeplug.channels).toHaveLength(4);
      expect(expPlan.codeplug.channels[0].dmrId).toBe("3148");
    });

    it("shortens full state names to 2-letter postal abbreviations in Zone/Bank grouping and exposes per-provider cache status", async () => {
      // 1. abbreviateStateName covers all 50 US states, DC, territories & Canadian provinces
      expect(Object.keys(STATE_NAME_TO_ABBR).length).toBeGreaterThanOrEqual(65);
      expect(abbreviateStateName("Texas")).toBe("TX");
      expect(abbreviateStateName("TEXAS")).toBe("TX");
      expect(abbreviateStateName("Louisiana")).toBe("LA");
      expect(abbreviateStateName("North Carolina")).toBe("NC");
      expect(abbreviateStateName("District of Columbia")).toBe("DC");
      expect(abbreviateStateName("British Columbia")).toBe("BC");
      expect(abbreviateStateName("Puerto Rico")).toBe("PR");
      expect(abbreviateStateName("tx")).toBe("TX");

      // 2. BY_LOCATION Zone/Bank grouping & DMR zone templates shorten full state names (e.g. TEXAS -> TX)
      const tylerTx = createRadioChannel({
        number: 1,
        name: "W5ETX",
        rxFreq: 147.2,
        city: "Tyler",
        state: "TEXAS",
      });
      const shreveportLa = createRadioChannel({
        number: 2,
        name: "W5SHV",
        rxFreq: 146.76,
        city: "Shreveport",
        state: "Louisiana",
      });
      const raleighNc = createRadioChannel({
        number: 3,
        name: "W4RAL",
        rxFreq: 146.64,
        city: "Raleigh",
        state: "North Carolina",
      });
      expect(resolveChannelGroupName(tylerTx, "BY_LOCATION", null, 16)).toBe("Tyler TX");
      expect(resolveChannelGroupName(shreveportLa, "BY_LOCATION", null, 16)).toBe("Shreveport LA");
      expect(resolveChannelGroupName(raleighNc, "BY_LOCATION", null, 16)).toBe("Raleigh NC");
      expect(renderZoneNameTemplate("{city} {state}", { city: "Tyler", state: "TEXAS" })).toBe("Tyler TX");
      expect(renderZoneNameTemplate("{city} {state}", { city: "Austin", state: "Texas" })).toBe("Austin TX");

      // 3. GET /api/cache/status reports per-provider files (RadioID, BrandMeister, RepeaterBook) and TTLs
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router = new ApiRouter(ws, "0.8.3");
      const bmDir = ws.bmClient.cacheDir!;
      fs.mkdirSync(bmDir, { recursive: true });
      fs.writeFileSync(
        path.join(bmDir, "314801.json"),
        JSON.stringify({
          fetchedAt: Date.now() - 2 * 60 * 60 * 1000,
          found: true,
          talkgroups: [{ talkgroup: 3148, slot: 1, static: true, name: "Texas Statewide" }],
        }),
        "utf-8",
      );
      const statusRes = await router.handle({
        method: "GET",
        pathname: "/api/cache/status",
        query: new URLSearchParams(),
        bodyText: "",
      });
      expect(statusRes.status).toBe(200);
      const status = JSON.parse(String(statusRes.body));
      expect(Array.isArray(status.radioid_files)).toBe(true);
      expect(status.radioid_files.map((f: { filename: string }) => f.filename)).toEqual([
        "user.csv",
        "rptrs.json",
        "cbridge_rptr.csv",
      ]);
      expect(Array.isArray(status.brandmeister_files)).toBe(true);
      expect(status.brandmeister_files).toHaveLength(1);
      expect(status.brandmeister_files[0].repeaterId).toBe("314801");
      expect(status.brandmeister_files[0].fresh).toBe(true);
      expect(status.brandmeister_files[0].talkgroupCount).toBe(1);
      expect(status.ttls).toEqual({
        repeaterbook_days: ws.prefsMgr.preferences.repeaterMaxAgeDays || 30,
        radioid_days: 7,
        brandmeister_hours: 24,
        callsign_lookup_days: ws.prefsMgr.preferences.lookupCacheTtlDays || 30,
      });
    });

    it("supports full Hotspot Talkgroup Builder: bulk parsing, DMRGateway prefixes, BM/TGIF pull+merge, standalone & active-plan builds, and auto-include", async () => {
      // 1. Bulk parser handles CSV, =, :, and space-separated syntax with auto-Private on 9990/4000
      const parsed = parseBulkHotspotTalkgroupsText(
        [
          "# comment ignored",
          "3148, Texas Statewide, BrandMeister, 1, Group",
          "31665 = TGIF Main : TGIF : 2",
          "9990 Parrot",
          "4000 Disconnect Private",
        ].join("\n"),
      );
      expect(parsed).toHaveLength(4);
      expect(parsed[0]).toEqual({ tg: 3148, name: "Texas Statewide", network: "BrandMeister", ts: 1, call_type: "Group", enabled: true });
      expect(parsed[1]).toEqual({ tg: 31665, name: "TGIF Main", network: "TGIF", ts: 2, call_type: "Group", enabled: true });
      expect(parsed[2].call_type).toBe("Private");
      expect(parsed[3].call_type).toBe("Private");

      // 2. buildCustomHotspotChannels applies DMRGateway prefixes, simplex TS2 enforcement, duplex TS1/TS2, and enabled filter
      const simplexCh = buildCustomHotspotChannels({
        talkgroups: [
          ...parsed,
          { tg: 91, name: "Disabled WW", network: "BrandMeister", ts: 2, call_type: "Group", enabled: false },
        ],
        rxFreqMhz: 438.8,
        mode: "simplex",
        power: "Low",
        colorCode: 1,
        networkPrefixes: { TGIF: "4" },
      });
      expect(simplexCh).toHaveLength(4);
      expect(simplexCh[0].name).toBe("Texas Statewide");
      expect(simplexCh[0].name.startsWith("HS ")).toBe(false);
      expect(simplexCh[1].name).toBe("TGIF Main");
      expect(simplexCh[0].timeSlot).toBe(2); // Simplex forces TS2 even when entry had TS1
      expect(simplexCh[0].dmrId).toBe("3148");
      expect(simplexCh[0].rxGroupList).toBe("Texas Statewide");
      expect(simplexCh[1].dmrId).toBe("431665"); // TGIF prefix "4" applied automatically
      expect(simplexCh[1].rxGroupList).toBe("TGIF Main");
      expect(simplexCh[2].dmrCallType).toBe("Private");
      expect(simplexCh[2].rxGroupList).toBeNull();

      const duplexCh = buildCustomHotspotChannels({
        talkgroups: parsed,
        rxFreqMhz: 438.8,
        txFreqMhz: 433.8,
        mode: "duplex",
        power: "Low",
        colorCode: 3,
      });
      expect(duplexCh[0].timeSlot).toBe(1);
      expect(duplexCh[0].rxGroupList).toBe("Texas Statewide");
      expect(duplexCh[0].offsetDir).toBe("-");
      expect(duplexCh[0].offset).toBe(5);

      // 3. API Router save, disk reload, BM pull+merge, standalone build, and auto-include integration
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const router = new ApiRouter(ws, "0.8.10");

      // Configure hotspot RF settings & DMRGateway prefix
      await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          bmHotspotDmrId: "314899901",
          hotspotRxFreqMhz: 438.8,
          hotspotMode: "simplex",
          hotspotColorCode: 2,
          hotspotPower: "Low",
          hotspotNetworkPrefixes: { TGIF: "4" },
          autoIncludeHotspot: true,
        }),
      });

      // Save custom talkgroups via /api/dmr/hotspot-talkgroups/save
      const saveRes = await router.handle({
        method: "POST",
        pathname: "/api/dmr/hotspot-talkgroups/save",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ talkgroups: parsed }),
      });
      expect(saveRes.status).toBe(200);
      expect(JSON.parse(String(saveRes.body)).count).toBe(4);

      // Pull & merge static talkgroups from BrandMeister without losing custom TGIF/dynamic entries
      globalThis.fetch = vi.fn(async () =>
        jsonHttpResponse(
          [
            { talkgroup: 3100, slot: 2, static: true },
            { talkgroup: 3148, slot: 2, static: true }, // duplicate of existing Texas TG
          ],
          200,
        ),
      ) as unknown as typeof fetch;

      const impRes = await router.handle({
        method: "POST",
        pathname: "/api/dmr/hotspot-talkgroups/import",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ network: "BRANDMEISTER" }),
      });
      expect(impRes.status).toBe(200);
      const impBody = JSON.parse(String(impRes.body));
      expect(impBody.added_count).toBe(1); // Only 3100 is new; 3148 deduplicated
      expect(impBody.total_count).toBe(5);

      // Reload workspace from disk and confirm hotspotTalkgroups persisted
      const wsReloaded = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      expect(wsReloaded.prefsMgr.preferences.hotspotTalkgroups).toHaveLength(5);

      // Build standalone My Hotspot plan
      const buildRes = await router.handle({
        method: "POST",
        pathname: "/api/dmr/hotspot-talkgroups/build",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({ standalone: true, radio_id: "btech_dmr6x2" }),
      });
      expect(buildRes.status).toBe(200);
      const built = JSON.parse(String(buildRes.body));
      expect(built.hotspot_build.channel_count).toBe(5);
      expect(built.codeplug.channels).toHaveLength(5);
      expect(built.codeplug.channels.every((c: { zoneName: string }) => c.zoneName === HOTSPOT_ZONE_NAME)).toBe(true);
      expect(built.codeplug.channels.some((c: { dmrId: string }) => c.dmrId === "431665")).toBe(true);
      expect(built.dmr_artifacts.contacts.length).toBeGreaterThanOrEqual(5);

      // Verify autoIncludeHotspot on a fresh route/proximity plan automatically uses our saved custom talkgroups
      const routerOffline = new ApiRouter(wsReloaded, "0.8.10");
      const genRes = await routerOffline.handle({
        method: "POST",
        pathname: "/api/plan/generate",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          mode: "PROXIMITY_SEARCH",
          center_location: "Tyler, TX",
          radius_miles: 25,
          radio_id: "btech_dmr6x2",
        }),
      });
      expect(genRes.status).toBe(200);
      const genBody = JSON.parse(String(genRes.body));
      const myHsCh = genBody.codeplug.channels.filter((c: { zoneName: string }) => c.zoneName === HOTSPOT_ZONE_NAME);
      expect(myHsCh).toHaveLength(5);
      expect(myHsCh.some((c: { dmrId: string }) => c.dmrId === "431665")).toBe(true);
    });

    it("enforces 1-to-1 per-talkgroup RX Group Lists across single-file and multi-file RT Systems and CPS exports", () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const at890Spec = ws.radioMgr.getRadio("anytone_atd890uv")!;
      const btechSpec = ws.radioMgr.getRadio("btech_dmr6x2")!;
      const dm32Spec = ws.radioMgr.getRadio("baofeng_dm32uv")!;

      // Mix of Group Call with blank rxGroupList, Group Call with legacy timeslot rxGroupList, and Private Call 9990
      const channels: RadioChannel[] = [
        createRadioChannel({
          number: 1,
          name: "W5DMR TX",
          rxFreq: 444.85,
          txFreq: 449.85,
          mode: "DMR",
          colorCode: 2,
          timeSlot: 1,
          dmrId: "3148",
          contact: "Texas Statewide",
          dmrCallType: "Group",
          rxGroupList: null, // blank from template
          zoneName: "East TX",
        }),
        createRadioChannel({
          number: 2,
          name: "W5DMR NA",
          rxFreq: 444.85,
          txFreq: 449.85,
          mode: "DMR",
          colorCode: 2,
          timeSlot: 1,
          dmrId: "93",
          contact: "North America",
          dmrCallType: "Group",
          rxGroupList: "W5DMR TS1", // legacy timeslot RX group should be normalized 1:1
          zoneName: "East TX",
        }),
        createRadioChannel({
          number: 3,
          name: "Parrot",
          rxFreq: 438.8,
          txFreq: 438.8,
          mode: "DMR",
          colorCode: 1,
          timeSlot: 2,
          dmrId: "9990",
          contact: "Parrot",
          dmrCallType: "Private",
          rxGroupList: "My Hotspot TS2", // Private Call must emit None
          zoneName: "My Hotspot",
        }),
      ];

      // 1. Single-file RT Systems CSV (AT-D890UV & DMR-6X2)
      for (const spec of [at890Spec, btechSpec]) {
        const rtCsv = exportCodeplugCsv(channels, spec, "RT_SYSTEMS");
        const lines = rtCsv.trim().split(/\r?\n/);
        const header = lines[0].split(",");
        const tgIdx = header.indexOf("Talk Group");
        const grpIdx = header.indexOf("Group List");
        expect(tgIdx).toBeGreaterThan(-1);
        expect(grpIdx).toBeGreaterThan(-1);
        const row1 = lines[1].split(",");
        const row2 = lines[2].split(",");
        const row3 = lines[3].split(",");
        expect(row1[tgIdx]).toBe("Texas Statewide");
        expect(row1[grpIdx]).toBe("Texas Statewide");
        expect(row2[tgIdx]).toBe("North America");
        expect(row2[grpIdx]).toBe("North America");
        expect(row3[tgIdx]).toBe("Parrot");
        expect(row3[grpIdx]).toBe("None");
      }

      // 2. Single-file Factory CPS CSV (AnyTone AT-D890UV & BTECH DMR-6X2)
      for (const spec of [at890Spec, btechSpec]) {
        const cpsCsv = exportCodeplugCsv(channels, spec, "VENDOR_CPS");
        const lines = cpsCsv.trim().split(/\r?\n/);
        const parseQ = (l: string) => l.replace(/^"/, "").replace(/"$/, "").split('","');
        const header = parseQ(lines[0]);
        const rxIdx = header.indexOf("Receive Group List");
        expect(rxIdx).toBeGreaterThan(-1);
        expect(parseQ(lines[1])[rxIdx]).toBe("Texas Statewide");
        expect(parseQ(lines[2])[rxIdx]).toBe("North America");
        expect(parseQ(lines[3])[rxIdx]).toBe("None");
      }

      // 3. Single-file Factory CPS CSV (Baofeng DM-32UV custom columnMappings)
      const dm32Csv = exportCodeplugCsv(channels, dm32Spec, "VENDOR_CPS");
      const dm32Lines = dm32Csv.trim().split(/\r?\n/);
      const dm32Header = dm32Lines[0].split(",");
      const dm32TxIdx = dm32Header.indexOf("TX Contact");
      const dm32RxIdx = dm32Header.indexOf("RX Group List");
      expect(dm32Lines[1].split(",")[dm32TxIdx]).toBe("Texas Statewide");
      expect(dm32Lines[1].split(",")[dm32RxIdx]).toBe("Texas Statewide");
      expect(dm32Lines[2].split(",")[dm32TxIdx]).toBe("North America");
      expect(dm32Lines[2].split(",")[dm32RxIdx]).toBe("North America");
      expect(dm32Lines[3].split(",")[dm32RxIdx]).toBe("None");

      // 4. Single-file OpenGD77 CPS CSV
      const ogCsv = exportOpenGd77ChannelsCsv(channels, btechSpec);
      const ogLines = ogCsv.trim().split(/\r?\n/);
      const ogHeader = ogLines[0].split(",");
      const ogTgIdx = ogHeader.indexOf("TG List");
      expect(ogLines[1].split(",")[ogTgIdx]).toBe("Texas Statewide");
      expect(ogLines[2].split(",")[ogTgIdx]).toBe("North America");
      expect(ogLines[3].split(",")[ogTgIdx]).toBe("None");

      // 5. Multi-file bundles: RT Systems, AnyTone/BTECH/DM-32UV CPS, OpenGD77
      for (const [spec, fmt] of [
        [at890Spec, "RT_SYSTEMS"],
        [btechSpec, "RT_SYSTEMS"],
        [at890Spec, "BTECH_CPS"],
        [dm32Spec, "BTECH_CPS"],
        [btechSpec, "OPENGD77"],
      ] as const) {
        const bundle = exportDmrCpsBundle(channels, spec, { format: fmt });
        expect(bundle.artifacts.rxGroupLists.map((g) => ({ name: g.name, contacts: g.contacts }))).toEqual([
          { name: "Texas Statewide", contacts: ["Texas Statewide"] },
          { name: "North America", contacts: ["North America"] },
        ]);
      }
    });

    it("supports custom Hotspot Zone Name and Hotspot Callsign across preferences, builder, fallback, and zone renaming", async () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router = new ApiRouter(ws, "0.8.15");

      // 1. Update Preferences with custom hotspotZoneName and hotspotCallsign
      const prefRes = await router.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          hotspotZoneName: "W5CDN Shack",
          hotspotCallsign: "w5cdn-hs",
          autoIncludeHotspot: true,
        }),
      });
      expect(prefRes.status).toBe(200);
      const prefBody = JSON.parse(String(prefRes.body));
      expect(prefBody.preferences.hotspotZoneName).toBe("W5CDN Shack");
      expect(prefBody.preferences.hotspotCallsign).toBe("W5CDN-HS");

      // Confirm persistence across workspace reload
      const wsReloaded = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      expect(wsReloaded.prefsMgr.preferences.hotspotZoneName).toBe("W5CDN Shack");
      expect(wsReloaded.prefsMgr.preferences.hotspotCallsign).toBe("W5CDN-HS");

      // 2. Fallback hotspot builder uses custom zone & callsign
      const fallbackChs = buildFallbackHotspotChannels({
        zoneName: "W5CDN Shack",
        callsign: "W5CDN-HS",
      });
      expect(fallbackChs.length).toBeGreaterThan(0);
      expect(fallbackChs.every((c) => c.zoneName === "W5CDN Shack")).toBe(true);
      expect(fallbackChs.every((c) => c.callsign === "W5CDN-HS")).toBe(true);

      // 3. Standalone Hotspot Builder build uses custom zone & callsign
      const router2 = new ApiRouter(wsReloaded, "0.8.15");
      const buildRes = await router2.handle({
        method: "POST",
        pathname: "/api/dmr/hotspot-talkgroups/build",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          standalone: true,
          radio_id: "anytone_atd890uv",
          talkgroups: [
            { tg: 3148, name: "Texas Statewide", network: "BrandMeister", ts: 2, call_type: "Group", enabled: true },
            { tg: 9990, name: "Parrot", network: "BrandMeister", ts: 2, call_type: "Private", enabled: true },
          ],
        }),
      });
      expect(buildRes.status).toBe(200);
      const built = JSON.parse(String(buildRes.body));
      expect(built.hotspot_build.zone_name).toBe("W5CDN Shack");
      expect(built.hotspot_build.callsign).toBe("W5CDN-HS");
      expect(built.codeplug.name).toBe("W5CDN Shack");
      expect(built.codeplug.channels).toHaveLength(2);
      expect(built.codeplug.channels.every((c: { zoneName: string }) => c.zoneName === "W5CDN Shack")).toBe(true);
      expect(built.codeplug.channels.every((c: { callsign: string }) => c.callsign === "W5CDN-HS")).toBe(true);

      // 4. Renaming hotspot zone directly via Hotspot Builder replaces old hotspot channels without leaving duplicates
      const renameRes = await router2.handle({
        method: "POST",
        pathname: "/api/dmr/hotspot-talkgroups/build",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          standalone: false,
          hotspotZoneName: "OpenSpot 4",
          hotspotCallsign: "W5CDN",
          talkgroups: [
            { tg: 3148, name: "Texas Statewide", network: "BrandMeister", ts: 2, call_type: "Group", enabled: true },
          ],
        }),
      });
      expect(renameRes.status).toBe(200);
      const renamed = JSON.parse(String(renameRes.body));
      expect(renamed.preferences.hotspotZoneName).toBe("OpenSpot 4");
      expect(renamed.preferences.hotspotCallsign).toBe("W5CDN");
      expect(renamed.hotspot_build.zone_name).toBe("OpenSpot 4");
      expect(renamed.hotspot_build.callsign).toBe("W5CDN");
      expect(renamed.codeplug.channels).toHaveLength(1);
      expect(renamed.codeplug.channels[0].zoneName).toBe("OpenSpot 4");
      expect(renamed.codeplug.channels[0].callsign).toBe("W5CDN");
    });

    it("separates Analog and DMR repeaters into distinct city zones alongside Proximity Rings while always isolating Hotspot in its own zone", () => {
      const ws = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const at890Spec = ws.radioMgr.getRadio("anytone_atd890uv")!;
      const proxCtx = {
        centerLat: 32.3513,
        centerLon: -95.3011,
        radiusMiles: 50,
        rings: computeProximityRingBounds(50),
      };

      const mixedChannels: RadioChannel[] = [
        createRadioChannel({
          number: 1,
          name: "Tyler FM",
          callsign: "W5TYL",
          rxFreq: 146.96,
          txFreq: 146.36,
          mode: "FM",
          city: "Tyler",
          state: "Texas",
          lat: 32.35,
          lon: -95.3,
        }),
        createRadioChannel({
          number: 2,
          name: "Tyler DMR",
          callsign: "W5DMR",
          rxFreq: 444.85,
          txFreq: 449.85,
          mode: "DMR",
          colorCode: 1,
          timeSlot: 1,
          dmrId: "3148",
          contact: "Texas Statewide",
          city: "Tyler",
          state: "Texas",
          lat: 32.36,
          lon: -95.31,
        }),
        createRadioChannel({
          number: 3,
          name: "Shreveport DMR",
          callsign: "W5SHV",
          rxFreq: 444.5,
          txFreq: 449.5,
          mode: "DMR",
          colorCode: 2,
          timeSlot: 1,
          dmrId: "3122",
          contact: "Louisiana",
          city: "Shreveport",
          state: "Louisiana",
          lat: 32.525,
          lon: -93.75,
        }),
        createRadioChannel({
          number: 4,
          name: "Texas Statewide",
          callsign: "W5CDN-HS",
          rxFreq: 438.8,
          txFreq: 438.8,
          mode: "DMR",
          colorCode: 1,
          timeSlot: 2,
          dmrId: "3148",
          contact: "Texas Statewide",
          zoneName: "OpenSpot 4",
          comment: "BrandMeister Hotspot 322490101 (simplex, Low) TG 3148 (Texas Statewide) TS2 [Group]",
        }),
      ];

      // 1. BY_RING_AND_CITY_SPLIT_DMR puts Analog in Ring + "Tyler TX", DMR in Ring + "Tyler TX DMR" / "Shreveport DMR", and keeps Hotspot strictly in "OpenSpot 4"
      const splitRingRes = applyProximityZoneGrouping(mixedChannels, "BY_RING_AND_CITY_SPLIT_DMR", {
        radioSpec: at890Spec,
        proximity: proxCtx,
        hotspotZoneName: "OpenSpot 4",
      });
      const byNum = new Map(splitRingRes.channels.map((c) => [c.number, parseChannelZones(c.zoneName)]));
      expect(byNum.get(1)).toEqual(["Ring 1 0-13mi", "Tyler TX"]);
      expect(byNum.get(2)).toEqual(["Ring 1 0-13mi", "Tyler TX DMR"]);
      expect(byNum.get(3)).toEqual(["Ring 4 38-50mi", "Shreveport DMR"]);
      expect(byNum.get(4)).toEqual(["OpenSpot 4"]);

      // 2. BY_CITY_SPLIT_DMR separates Analog and DMR city zones without rings while preserving Hotspot
      const splitCityRes = applyProximityZoneGrouping(mixedChannels, "BY_CITY_SPLIT_DMR", {
        radioSpec: at890Spec,
        proximity: proxCtx,
        hotspotZoneName: "OpenSpot 4",
      });
      expect(parseChannelZones(splitCityRes.channels[0].zoneName)).toEqual(["Tyler TX"]);
      expect(parseChannelZones(splitCityRes.channels[1].zoneName)).toEqual(["Tyler TX DMR"]);
      expect(parseChannelZones(splitCityRes.channels[2].zoneName)).toEqual(["Shreveport DMR"]);
      expect(parseChannelZones(splitCityRes.channels[3].zoneName)).toEqual(["OpenSpot 4"]);

      // 3. Every Zone/Bank Organizer rule keeps Hotspot isolated exclusively in its own zone
      for (const rule of ["BY_BAND", "BY_MODE", "BY_BLOCK", "BY_LOCATION", "BY_LOCATION_SPLIT_DMR", "BY_NETWORK", "SINGLE"] as const) {
        const res = applyZoneBankRule(mixedChannels, rule, {
          radioSpec: at890Spec,
          customName: "Trip",
          hotspotZoneName: "OpenSpot 4",
        });
        expect(parseChannelZones(res.channels[3].zoneName)).toEqual(["OpenSpot 4"]);
      }
    });
  });
});
