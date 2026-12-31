/**
 * @file tests/electron/ui_integrity.test.ts — Automated test suite (ui_integrity.test.ts).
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
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { resolveStaticDir } from "../../src/electron/main/paths";

describe("UI Integrity & Offline Assets", () => {
  const staticDir = resolveStaticDir();

  it("contains index.html, styles.css, dockEngine.js, printPreview.js, app.js, and vendored offline Leaflet", () => {
    expect(fs.existsSync(path.join(staticDir, "index.html"))).toBe(true);
    expect(fs.existsSync(path.join(staticDir, "styles.css"))).toBe(true);
    expect(fs.existsSync(path.join(staticDir, "dockEngine.js"))).toBe(true);
    expect(fs.existsSync(path.join(staticDir, "printPreview.js"))).toBe(true);
    expect(fs.existsSync(path.join(staticDir, "app.js"))).toBe(true);
    expect(fs.existsSync(path.join(staticDir, "vendor", "leaflet", "leaflet.js"))).toBe(true);
    expect(fs.existsSync(path.join(staticDir, "vendor", "leaflet", "leaflet.css"))).toBe(true);
  });

  it("parses dockEngine.js, printPreview.js, and app.js cleanly with zero syntax errors and exposes hand-edit YAML hooks", () => {
    const dockJs = fs.readFileSync(path.join(staticDir, "dockEngine.js"), "utf-8");
    expect(() => new vm.Script(dockJs, { filename: "dockEngine.js" })).not.toThrow();
    expect(dockJs).toContain("W5cdnDockEngine");
    expect(dockJs).not.toMatch(/\beval\s*\(/);
    expect(dockJs).not.toMatch(/\bnew\s+Function\s*\(/);
    expect(dockJs).not.toMatch(/\bdocument\.write\s*\(/);

    const ppJs = fs.readFileSync(path.join(staticDir, "printPreview.js"), "utf-8");
    expect(() => new vm.Script(ppJs, { filename: "printPreview.js" })).not.toThrow();
    expect(ppJs).toContain("W5cdnPrintPreview");
    expect(ppJs).not.toMatch(/\beval\s*\(/);
    expect(ppJs).not.toMatch(/\bnew\s+Function\s*\(/);
    expect(ppJs).not.toMatch(/\bdocument\.write\s*\(/);

    const js = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");
    expect(() => new vm.Script(js, { filename: "app.js" })).not.toThrow();

    expect(js).toContain("window.desktopApi");
    expect(js).toContain("/api/radios/import");
    expect(js).toContain("/api/workspace/reload");
    expect(js).toContain("/api/plan/save-as-template");
    expect(js).toContain("/save-as-template");
  });

  it("includes all 9 W5CDN Suite cockpit themes and required hand-edit UI controls in index.html", () => {
    const html = fs.readFileSync(path.join(staticDir, "index.html"), "utf-8");
    const script = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");

    const ids = new Set<string>();
    const dupes: string[] = [];
    for (const m of html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)) {
      if (ids.has(m[1])) dupes.push(m[1]);
      ids.add(m[1]);
    }
    expect(dupes).toEqual([]);

    const dynamicIds = new Set<string>();
    for (const m of script.matchAll(/\.id\s*=\s*["']([A-Za-z0-9_-]+)["']/g)) {
      dynamicIds.add(m[1]);
    }
    for (const m of script.matchAll(/id="([A-Za-z0-9_-]+)"/g)) {
      dynamicIds.add(m[1]);
    }

    const missing: string[] = [];
    for (const m of script.matchAll(/(?:\$|getElementById)\(\s*["']([A-Za-z0-9_-]+)["']\s*\)(?!\s*\?\.)/g)) {
      if (!ids.has(m[1]) && !dynamicIds.has(m[1])) missing.push(m[1]);
    }
    expect([...new Set(missing)]).toEqual([]);

    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/(?:href|src)\s*=\s*["']\s*javascript:/i);
    expect(script).not.toMatch(/\beval\s*\(/);
    expect(script).not.toMatch(/\bnew\s+Function\s*\(/);
    expect(script).not.toMatch(/\bdocument\.write\s*\(/);

    const requiredIds = [
      "rpVersionPill",
      "btnResetDockSizes",
      "printPreviewBackdrop",
      "printPreviewPageBadge",
      "ppViewSelect",
      "chkPpIncludeMap",
      "chkPpShowRings",
      "ppRingColorSelect",
      "ppRingRadiusSelect",
      "ppOrientationSelect",
      "ppPageSizeSelect",
      "ppDensitySelect",
      "ppZoomSelect",
      "printPreviewPages",
      "btnPpSavePdf",
      "btnPpPrintNow",
      "btnReportViewStripMap",
      "reportTextPane",
      "reportStripMapPane",
      "stripSplitModeSelect",
      "stripSegmentSelect",
      "btnStripSegPrev",
      "btnStripSegNext",
      "chkStripShowBasemap",
      "chkStripShowRings",
      "chkPpShowBasemap",
      "stripRingColorSelect",
      "stripRingRadiusSelect",
      "reportStripMapStage",
      "ppStripControls",
      "ppStripSplitSelect",
      "ppStripSegmentSelect",
      "lookupSourcePill",
      "qrzStatusPill",
      "btnUpdateBanner",
      "prefUpdateCheckInterval",
      "updateScheduleMeta",
      "suiteAppSwitcher",
      "btnImportRadioYaml",
      "radioImportYamlFile",
      "btnOpenConfigFolder",
      "btnReloadConfigs",
      "configDirPath",
      "btnBrowseExportsDir",
      "prefCacheDir",
      "prefCacheDirWarning",
      "btnBrowseCacheDir",
      "prefEffectiveCacheDirHint",
      "prefChannelColumnsCard",
      "prefChannelColumnsList",
      "btnResetChannelColumns",
      "btnTableColumnsPrefs",
      "reportScopeSelect",
      "plannerForm",
      "targetRadioSelect",
      "targetModesRow",
      "memoryChannelPill",
      "chkExportSplitByBand",
      "exportChirpModeWrap",
      "chkExportChirpDeviceSpecific",
      "prefChirpExportMode",
      "btnPlanExpandDstar",
      "prefDstarUrcall",
      "prefDstarRpt2Mode",
      "prefDstarDigitalSquelch",
      "prefDstarDvCode",
      "prefDefaultDstarPresets",
      "prefBmKey",
      "prefBmKeyStatus",
      "prefClearBmKey",
      "btnTestBm",
      "bmStatusPill",
      "bmTestBanner",
      "prefTgifKey",
      "prefTgifKeyStatus",
      "prefClearTgifKey",
      "btnTestTgif",
      "tgifStatusPill",
      "tgifTestBanner",
      "btnTestRadioId",
      "radioIdStatusPill",
      "radioIdTestBanner",
      "rbStatusPill",
      "prefDmrOverridesFile",
      "prefDmrZoneStrategy",
      "prefDmrDefaultZone",
      "prefDmrZoneTemplate",
      "prefBmDmrId",
      "prefTgifDmrId",
      "prefHotspotNetwork",
      "prefHotspotMode",
      "prefHotspotFreq",
      "prefHotspotTxFreq",
      "prefHotspotPower",
      "prefHotspotCc",
      "prefHotspotPrefixes",
      "btnToggleDmrStudio",
      "appBusyPill",
      "channelBusyOverlay",
      "dmrStudioBackdrop",
      "dmrOverridesList",
      "dmrOverrideForm",
      "dmrOvZoneName",
      "dmrOvTgsTbody",
      "dmrViewOverrides",
      "dmrViewArtifacts",
      "dmrViewHotspot",
      "dmrRouteZoneOverride",
      "dmrSummaryTablePre",
      "dmrBundleFormatSelect",
      "btnDmrExportBundleZip",
      "dmrHotspotForm",
      "dmrHsNetwork",
      "dmrHsConfigSummary",
      "dmrHsUseFallback",
      "dmrHsAppend",
      "btnDmrOpenHotspotPrefs",
      "btnDmrHotspotEditPrefsFooter",
      "btnDmrSyncHotspot",
      "btnDmrHsImportNetwork",
      "dmrHsTgCountPill",
      "btnDmrHsAddRow",
      "btnDmrHsAddRowBottom",
      "dmrHsSortSelect",
      "btnDmrHsAddEssentials",
      "btnDmrHsToggleBulk",
      "btnDmrHsSaveList",
      "dmrHsBulkWrap",
      "dmrHsBulkInput",
      "btnDmrHsBulkApply",
      "dmrHsTgsTbody",
      "btnDmrHsBuildStandalone",
      "btnDmrHsBuildApply",
      "editChDmrSection",
      "editChColorCode",
      "editChTimeSlot",
      "editChDmrRepeaterId",
      "editChDmrId",
      "editChContact",
      "editChDvSquelch",
      "editChDstarPresetChips",
      "errorAlertBackdrop",
      "errorAlertMessage",
      "errorAlertHelpBox",
      "errorAlertHelpTitle",
      "errorAlertHelp",
      "errorAlertHelpSteps",
      "errorAlertHelpLinks",
      "errorAlertDetailsWrap",
      "errorAlertDetails",
      "errorAlertBugReportHint",
      "errorAlertBugActions",
      "serviceNoticeBackdrop",
      "serviceNoticeTitle",
      "serviceNoticeSummary",
      "serviceNoticeFallback",
      "serviceNoticeHelpTitle",
      "serviceNoticeHelpSteps",
      "serviceNoticeHelpLinks",
      "serviceNoticeTechDetails",
      "btnServiceNoticeContinue",
      "btnServiceNoticeRetry",
      "btnServiceNoticeReport",
      "btnPlanSaveTemplate",
      "saveRecipeAsTemplateBackdrop",
      "saveRecipeAsTemplateForm",
      "saveTplScopePrimary",
      "saveTplScopeAll",
      "channelsTbody",
      "planLeafletMap",
    ];
    for (const id of requiredIds) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('id="operatorCallBadge"');
    expect(html).not.toContain('id="apiStatusPill"');
    expect(html).not.toContain('id="updateModePill"');
    expect(html).toContain('class="prefs-nav"');
    expect(html).toContain('id="prefTabDmr"');
    expect(html).toContain('id="prefTabDstar"');
    expect(html).toContain('id="templateEditorBackdrop"');
    expect(html).toContain('id="tplWindowSplit"');
    expect(html).toContain('id="btnTplToggleSidebar"');
    expect(html).toContain('id="tplDefaultZone"');
    expect(html).toContain('id="btnTplApplyDefaultZone"');
    expect(html).toContain('id="tplZoneColHeader"');
    expect(html).toContain('id="btnTplAddRowBottom"');
    expect(html).toContain('id="btnTplAddDmrRow"');
    expect(html).toContain('id="btnTplAddDmrRowBottom"');
    expect(html).toContain('id="prefProviderCacheCard"');
    expect(html).toContain('id="prefProviderCacheList"');
    expect(html).toContain('id="btnRefreshProviderCaches"');
    expect(html).toContain('id="btnSyncRadioIdCache"');
    expect(html).toContain('id="radioEditorBackdrop"');
    expect(html).not.toContain('id="panelTemplates"');
    expect(html).not.toContain('id="panelRadios"');
    expect(html).not.toContain('id="vfoCluster"');
    expect(html).not.toContain('id="btnTopAssemble"');
    expect(html).not.toContain('id="btnOpenPanels"');

    const topbarMatch = /<header class="topbar">([\s\S]*?)<\/header>/i.exec(html);
    expect(topbarMatch).not.toBeNull();
    expect(topbarMatch![1]).not.toContain("suiteAppSwitcher");
    expect(topbarMatch![1]).not.toContain("suite-switcher");

    const navRailMatch = /<nav class="nav-rail"[\s\S]*?<\/nav>/i.exec(html);
    expect(navRailMatch).not.toBeNull();
    const switcherIdx = navRailMatch![0].indexOf('id="suiteAppSwitcher"');
    const helpIdx = navRailMatch![0].indexOf('id="btnShortcuts"');
    expect(switcherIdx).toBeGreaterThan(-1);
    expect(helpIdx).toBeGreaterThan(switcherIdx);

    const css = fs.readFileSync(path.join(staticDir, "styles.css"), "utf-8");
    for (const theme of [
      "shack-dark",
      "night-red",
      "amber-crt",
      "forest-eoc",
      "daylight",
      "paper-warm",
      "eoc-light",
      "sky-breeze",
      "high-contrast",
    ]) {
      expect(css).toContain(theme);
    }
  });

  it("allows OSM and CARTO Leaflet map tile hosts in Electron desktop CSP", () => {
    const mainTs = fs.readFileSync(path.resolve(staticDir, "..", "electron", "main", "main.ts"), "utf-8");
    expect(mainTs).toContain("https://tile.openstreetmap.org");
    expect(mainTs).toContain("https://*.basemaps.cartocdn.com");
  });

  it("ensures Linux launcher scripts exist and use LF line endings", () => {
    const rootDir = path.resolve(staticDir, "..", "..");
    for (const rel of ["start.sh", "scripts/install_linux_desktop.sh"]) {
      const p = path.join(rootDir, rel);
      expect(fs.existsSync(p), `Missing ${rel}`).toBe(true);
      const raw = fs.readFileSync(p, "utf-8");
      expect(raw.includes("\r\n"), `${rel} contains CRLF`).toBe(false);
    }
  });

  it("renders the Calling pill directly next to WX rather than right-aligned", () => {
    const appJs = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");
    const callingIdx = appJs.indexOf('id="chkTargetCalling"');
    expect(callingIdx).toBeGreaterThan(-1);
    const callingLabelSnippet = appJs.slice(Math.max(0, callingIdx - 220), callingIdx + 80);
    expect(callingLabelSnippet).not.toContain("margin-left:auto");
    expect(appJs).toContain('if (band.toLowerCase() === "wx")');
  });

  it("includes the informational DMR fallback dialog and calm info notice wiring", () => {
    const html = fs.readFileSync(path.join(staticDir, "index.html"), "utf-8");
    const css = fs.readFileSync(path.join(staticDir, "styles.css"), "utf-8");
    const appJs = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");
    for (const id of [
      "dmrFallbackModalBackdrop",
      "dmrFallbackSummary",
      "dmrFallbackStats",
      "dmrFallbackRepeaterList",
      "btnDmrFallbackOpenStudio",
      "btnDmrFallbackGotIt",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(css).toContain(".notice-banner.info");
    expect(appJs).toContain("function openDmrFallbackDialog");
    expect(appJs).toContain("function openDmrProfileEditorForResolution");
    expect(appJs).toContain('btn.dataset.noticeAction === "dmr_fallback_guide"');
  });

  it("includes radio-aware Zones/Banks organizer, Default TG row highlighting, and live sequence sync", () => {
    const html = fs.readFileSync(path.join(staticDir, "index.html"), "utf-8");
    const css = fs.readFileSync(path.join(staticDir, "styles.css"), "utf-8");
    const appJs = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");
    for (const id of [
      "zonesBanksModalBackdrop",
      "btnOpenZonesBanks",
      "btnAssignZoneSelected",
      "editChZoneName",
      "editChZoneChips",
      "editChZoneSelect",
      "editChZoneNewInput",
      "btnEditChZoneAdd",
      "activeZoneBankDatalist",
      "zbRuleSelect",
      "zbManualNameInput",
      "zbGroupsList",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(css).toContain(".row-dmr-fallback");
    expect(css).toContain(".dmr-default-tg-pill");
    expect(appJs).toContain("function syncBuilderSequenceToActivePlan");
    expect(appJs).toContain("function openDmrProfileEditorForSlot");
    expect(appJs).toContain("function openZonesBanksModal");
    expect(appJs).toContain("/api/codeplug/assign-zones");
  });

  it("includes UX simplifications: contextual bulk bar, profile-driven export row inside Target Radio section, collapsed Target summary, and collapsible DMR advanced prefs", () => {
    const html = fs.readFileSync(path.join(staticDir, "index.html"), "utf-8");
    const css = fs.readFileSync(path.join(staticDir, "styles.css"), "utf-8");
    const appJs = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");
    for (const id of [
      "bulkSelectionBar",
      "btnClearSelection",
      "targetBarCollapsedSummary",
      "prefAutoExpandDmr",
      "prefDmrHotspotDetails",
      "prefDmrAdvancedZonesDetails",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    // Export controls live inside #targetBarBody below #targetModesRow without redundant DMR_BUNDLE_* options
    const targetModesIdx = html.indexOf('id="targetModesRow"');
    const exportSelectIdx = html.indexOf('id="exportProgrammerSelect"');
    const logToolbarIdx = html.indexOf('id="logToolbar"');
    expect(targetModesIdx).toBeGreaterThan(-1);
    expect(exportSelectIdx).toBeGreaterThan(targetModesIdx);
    expect(exportSelectIdx).toBeLessThan(logToolbarIdx);
    expect(html).toContain('<label class="export-format-label" for="exportProgrammerSelect">Export Format</label>');
    expect(html).not.toContain('id="exportFilenameInput"');
    expect(html).not.toContain('value="DMR_BUNDLE_BTECH"');
    expect(html).not.toContain('value="DMR_BUNDLE_RT_SYSTEMS"');
    expect(html).not.toContain('value="DMR_BUNDLE_OPENGD77"');
    expect(css).toContain(".bulk-selection-bar");
    expect(css).toContain(".target-collapsed-summary");
    expect(css).toContain(".target-export-row");
    expect(css).toContain(".export-format-label");
    expect(css).toContain(".pref-details-card");
    expect(appJs).toContain("function updateTargetBarCollapsedSummary");
    expect(appJs).toContain("const isVendorMultiFile =");
    expect(appJs).not.toContain("lastExportRadioId");
    expect(appJs).toContain('expandDmrBtn.classList.toggle("hidden", !hasDmrChannels)');
  });

  it("keeps the sticky Actions column opaque on row hover so scrolled row text never bleeds through", () => {
    const css = fs.readFileSync(path.join(staticDir, "styles.css"), "utf-8");
    const hoverMatch = css.match(/table\.channels-table tbody tr:hover td\.col-act\s*\{[^}]*\}/);
    expect(hoverMatch, "Missing hover rule for sticky td.col-act").toBeTruthy();
    expect(hoverMatch![0]).toContain("var(--bg-hover)");
    expect(hoverMatch![0]).not.toContain("var(--row-hover)");
  });

  it("scales message, notice, toast, and dialog copy from the app root font size (1rem) with no fixed px sizes", () => {
    const css = fs.readFileSync(path.join(staticDir, "styles.css"), "utf-8");
    for (const selector of [
      ".notice-banner",
      ".toast",
      ".error-detail-box",
      ".error-help-text",
      ".error-help-steps",
      ".service-notice-banner",
      ".service-fallback-box",
      ".qrz-test-banner",
      ".dmr-fallback-hero",
      ".dmr-fallback-copy",
      ".dmr-fallback-reasons",
      ".dmr-fallback-row",
      ".shortcut-item",
    ]) {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = css.match(new RegExp(`^${escaped}\\s*\\{[^}]*\\}`, "m"));
      expect(match, `Missing CSS rule for ${selector}`).toBeTruthy();
      expect(match![0]).toContain("font-size: 1rem");
    }
    expect(css).toContain("pre, code {\n  font-size: inherit;");
    expect(css).toContain(".modal-body {\n  font-size: 1rem;");
  });

  it("exposes autoIncludeHotspot preference and built-in MY_HOTSPOT sequence block in builder UI", () => {
    const html = fs.readFileSync(path.join(staticDir, "index.html"), "utf-8");
    const appJs = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");
    expect(html).toContain('id="prefAutoIncludeHotspot"');
    expect(appJs).toContain('value="MY_HOTSPOT"');
    expect(appJs).toContain('key === "MY_HOTSPOT"');
    expect(appJs).toContain("state.prefs?.autoIncludeHotspot");
  });

  it("supports multi-zone/multi-bank Add (append) and Replace actions in the Organizer and Editor UI", () => {
    const html = fs.readFileSync(path.join(staticDir, "index.html"), "utf-8");
    const appJs = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");
    expect(html).toContain('id="zbRuleAppendChk"');
    expect(html).toContain('id="btnZbAddManual"');
    expect(appJs).toContain('mode: "append"');
    expect(appJs).toContain('mode: "replace"');
  });

  it("ensures all fields, dropdown options, lists, tables, and buttons follow the user-selected font and font size", () => {
    const css = fs.readFileSync(path.join(staticDir, "styles.css"), "utf-8");
    const html = fs.readFileSync(path.join(staticDir, "index.html"), "utf-8");
    // Global form control & dropdown popup rules inherit user-selected font family & root rem font size
    expect(css).toContain("button, input, select, option, optgroup, textarea, datalist {");
    expect(css).toContain("select option,\nselect optgroup {");
    expect(css).toContain("font-family: var(--font-sans);\n  font-size: var(--font-size);");
    expect(css).toContain(".input, .select, .textarea {\n  width: 100%;\n  font-family: var(--font-sans);\n  font-size: 1rem;");
    expect(css).toContain("select.mono option");
    // No hardcoded pixel font-size rules outside root variable defaults
    const pxFontMatches = css.match(/^\s*font-size:\s*[0-9.]+px\s*;/gm) || [];
    expect(pxFontMatches).toEqual([]);
    // No inline font-size overrides on toggle switches or report textarea
    expect(html).not.toMatch(/class="panel-toggle-switch"[^>]*font-size:/);
    expect(html).not.toMatch(/id="planReportText"[^>]*font-size:/);
  });

  it("exposes Multi-File CPS Export Bundle editor controls and auto-ZIP export handling in Radio Editor & Export bar", () => {
    const html = fs.readFileSync(path.join(staticDir, "index.html"), "utf-8");
    const css = fs.readFileSync(path.join(staticDir, "styles.css"), "utf-8");
    const appJs = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");
    for (const id of [
      "radCpsFilesSection",
      "radCpsFilesTbody",
      "btnRadCpsImportCsv",
      "btnRadCpsAddRow",
      "btnRadCpsClear",
      "radCsvLineEnding",
      "prefCsvLineEnding",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(appJs).toContain("function createRadCpsFileRowHtml");
    expect(appJs).toContain("function readRadCpsFilesFromDom");
    expect(appJs).toContain("const isVendorMultiFile =");
    expect(appJs).toContain("const isRtMultiFile =");
    expect(appJs).toContain("radCsvLineEnding");
    expect(appJs).toContain("prefCsvLineEnding");
    expect(html).toContain('id="inProximityZoneGrouping"');
    expect(html).toContain('value="BY_RING_AND_CITY_SPLIT_DMR"');
    expect(html).toContain('value="BY_CITY_SPLIT_DMR"');
    expect(html).toContain('value="BY_CITY"');
    expect(html).toContain('value="BY_RING"');
    expect(html).toContain('id="prefHotspotZoneName"');
    expect(html).toContain('id="prefHotspotCallsign"');
    expect(html).toContain('id="dmrHsZoneName"');
    expect(html).toContain('id="dmrHsCallsign"');
    expect(html).not.toContain('id="railRecipeBadge"');
    expect(html).not.toContain('id="railTplBadge"');
    expect(html).not.toContain('id="railRadioBadge"');
    expect(html).not.toContain('id="railDmrBadge"');
    expect(html).toContain('id="appBusyPill"');
    expect(html).toContain('id="channelBusyOverlay"');
    expect(css).toContain("body.app-busy");
    expect(css).toContain("@keyframes rfWavePulse");
    expect(appJs).toContain("proximity_zone_grouping");
  });
});
