import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { startTestServer } = require("../../dist/main/testServer.js");

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp_e2e_"));
  const srv = await startTestServer({ baseDir: tmpDir, offlineOnly: true });
  const browser = await chromium.launch({ headless: true });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(srv.url, { waitUntil: "networkidle" });
    await page.waitForSelector("#rpVersionPill");

    const title = await page.title();
    assert.ok(title.includes("RadioPlanner"), `Unexpected title: ${title}`);

    // 1. Assemble Route Corridor plan via topbar button
    await page.click("#btnTopAssemble");
    await page.waitForSelector("#activePlanWorkspace:not(.hidden)", { timeout: 10000 });
    const rowCount = await page.locator("#channelsTbody tr").count();
    assert.ok(rowCount > 5, `Expected >5 channels assembled, got ${rowCount}`);
    assert.equal(
      (await page.locator("#vfoBeacon").textContent()).trim(),
      "● FITS MEMORY",
      "Expected vfoBeacon to display ● FITS MEMORY when channels fit radio memory",
    );

    // Verify WX station locations are plotted on the map alongside 2m and 70cm repeaters
    const mapBands = await page.evaluate(async () => {
      const res = await fetch("/api/plan/current");
      const plan = await res.json();
      const mapCh = plan?.map_data?.channels || [];
      const bands = Array.from(new Set(mapCh.map((c) => c.band)));
      const wxMarkers = mapCh.filter((c) => c.band === "WX" && typeof c.lat === "number" && typeof c.lon === "number");
      return { bands, wxMarkerCount: wxMarkers.length };
    });
    assert.ok(mapBands.bands.includes("2m"), `Expected 2m markers on map, got ${mapBands.bands.join(",")}`);
    assert.ok(mapBands.bands.includes("70cm"), `Expected 70cm markers on map, got ${mapBands.bands.join(",")}`);
    assert.ok(
      mapBands.wxMarkerCount >= 2,
      `Expected >=2 NOAA WX transmitter station markers on map, got ${mapBands.wxMarkerCount}`,
    );

    // Verify collapsible panes in Plan Builder and Active Route Corridor panel
    await page.click('#paneCorridorRoute > summary');
    assert.equal(await page.locator("#paneCorridorRoute").getAttribute("open"), null, "paneCorridorRoute should collapse");
    await page.click('#paneCorridorRoute > summary');
    assert.notEqual(await page.locator("#paneCorridorRoute").getAttribute("open"), null, "paneCorridorRoute should re-open");

    await page.click('[data-toggle-pane="targetBarBody"]');
    assert.ok(await page.locator("#targetBarBody").evaluate((el) => el.classList.contains("hidden")), "targetBarBody should collapse");
    await page.click('[data-toggle-pane="targetBarBody"]');
    assert.ok(!(await page.locator("#targetBarBody").evaluate((el) => el.classList.contains("hidden"))), "targetBarBody should expand");

    // Verify double-clicking Target Radio Hardware & Band Telemetry header labels collapses/expands each pane
    await page.dblclick("#targetBar .pane-header-strip .section-label");
    assert.ok(
      await page.locator("#targetBarBody").evaluate((el) => el.classList.contains("hidden")),
      "Double-clicking Target Radio Hardware header should collapse targetBarBody",
    );
    await page.dblclick("#targetBar .pane-header-strip .section-label");
    assert.ok(
      !(await page.locator("#targetBarBody").evaluate((el) => el.classList.contains("hidden"))),
      "Double-clicking Target Radio Hardware header again should expand targetBarBody",
    );

    await page.dblclick("#logToolbar .pane-header-strip .section-label");
    assert.ok(
      await page.locator("#logToolbarBody").evaluate((el) => el.classList.contains("hidden")),
      "Double-clicking Band Telemetry header should collapse logToolbarBody",
    );
    await page.dblclick("#logToolbar .pane-header-strip .section-label");
    assert.ok(
      !(await page.locator("#logToolbarBody").evaluate((el) => el.classList.contains("hidden"))),
      "Double-clicking Band Telemetry header again should expand logToolbarBody",
    );

    // Verify dynamic channel filters (no "Repeaters" button, "Call" matches CALL tags, Wouxun KG-UV980P has no GMRS)
    const filterLabels = await page.locator("#channelTypeFilters [data-ch-filter]").allTextContents();
    assert.ok(!filterLabels.includes("Repeaters"), `Repeaters filter should not exist: ${filterLabels.join(",")}`);
    assert.ok(filterLabels.includes("Call"), `Expected Call filter button, got: ${filterLabels.join(",")}`);
    await page.click('#channelTypeFilters [data-ch-filter="CALL"]');
    const callPillTexts = await page.locator("#channelsTbody td.col-badges .pill:first-child").allTextContents();
    assert.ok(callPillTexts.length > 0 && callPillTexts.every((t) => t === "CALL"), `Expected all filtered rows to have CALL tag, got ${callPillTexts.join(",")}`);
    await page.click('#channelTypeFilters [data-ch-filter="ALL"]');

    // Verify every configured radio renders strictly its own supportedBands and only shows GMRS selectors if supported
    const allRadios = await page.evaluate(async () => {
      const res = await fetch("/api/radios");
      const data = await res.json();
      return data.radios || [];
    });
    assert.ok(allRadios.length >= 8, `Expected >=8 configured radios, got ${allRadios.length}`);
    for (const radio of allRadios) {
      await page.selectOption("#targetRadioSelect", radio.id);
      await page.waitForFunction(
        (expectedId) => {
          const sel = document.getElementById("targetRadioSelect");
          return sel && sel.value === expectedId;
        },
        radio.id,
      );
      await page.waitForTimeout(150);
      const renderedBands = await page.locator("#targetBandsRow [data-target-band]").evaluateAll((els) =>
        els.map((e) => e.getAttribute("data-target-band")),
      );
      const hasStdGmrs = (await page.locator("#chkTargetGmrsStd").count()) > 0;
      const expectsGmrs = radio.supportedBands.some((b) => String(b).toLowerCase() === "gmrs");
      assert.deepEqual(
        renderedBands,
        radio.supportedBands,
        `Radio ${radio.id} rendered bands [${renderedBands.join(",")}] instead of [${radio.supportedBands.join(",")}]`,
      );
      assert.equal(
        hasStdGmrs,
        expectsGmrs,
        `Radio ${radio.id} Std GMRS checkbox presence (${hasStdGmrs}) did not match GMRS support (${expectsGmrs})`,
      );
    }

    await page.selectOption("#targetRadioSelect", "wouxun_kg_uv980p");
    await page.waitForTimeout(300);
    const uv980pBands = await page.locator("#targetBandsRow [data-target-band]").evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-target-band")),
    );
    assert.ok(!uv980pBands.includes("GMRS"), `KG-UV980P should not list GMRS band: ${uv980pBands.join(",")}`);
    assert.equal(await page.locator("#chkTargetGmrsStd").count(), 0, "KG-UV980P should not render Std GMRS checkbox");

    // Verify Save Recipe modal edits plan name and description
    await page.click("#btnPlanSaveRecipe");
    await page.waitForSelector("#saveRecipeBackdrop:not(.hidden)");
    await page.fill("#saveRecName", "Custom_Corridor_Name");
    await page.fill("#saveRecDesc", "Custom corridor description from Save Recipe dialog");
    await page.click('#saveRecipeForm button[type="submit"]');
    await page.waitForSelector("#saveRecipeBackdrop", { state: "hidden" });
    assert.equal(await page.locator("#planTitle").textContent(), "Custom_Corridor_Name");

    // 2. Switch target radio live
    await page.selectOption("#targetRadioSelect", "btech_dmr6x2");
    await page.waitForTimeout(400);

    // 3. Open Channel Listing & Pocket Reference Card modal and switch between Full and Compact views
    assert.equal(
      (await page.locator("#btnPlanReport").textContent()).trim(),
      "Channel Listing",
      "Route planner action button should be labeled 'Channel Listing'",
    );
    await page.click("#btnPlanReport");
    await page.waitForSelector("#planReportBackdrop:not(.hidden)");
    assert.ok(await page.locator("#btnReportViewFull").isVisible(), "Full Channel Listing selector missing");
    assert.ok(await page.locator("#btnReportViewPocket").isVisible(), "Compact Pocket Reference Card selector missing");

    const reportText = await page.locator("#planReportText").inputValue();
    assert.ok(reportText.includes("RADIOPLANNER CODEPLUG REFERENCE CARD"), "Channel listing missing header");
    assert.ok(reportText.includes("RX (MHz)"), "Channel listing should include full frequency columns");

    await page.click("#btnReportViewPocket");
    const pocketText = await page.locator("#planReportText").inputValue();
    assert.ok(pocketText.includes("RADIOPLANNER CODEPLUG REFERENCE CARD"), "Pocket card missing header");
    assert.ok(pocketText.includes("CH  NAME"), "Pocket card missing CH/NAME header");
    assert.ok(pocketText.includes("LOCATION"), "Pocket card missing LOCATION header");
    assert.ok(!pocketText.includes("RX (MHz)"), "Pocket card should omit full listing columns like RX (MHz)");

    await page.click("#btnReportViewFull");
    const restoredFullText = await page.locator("#planReportText").inputValue();
    assert.ok(restoredFullText.includes("RX (MHz)"), "Switching back to Channel Listing should restore full listing");
    await page.click('#planReportBackdrop [data-close-modal="planReportBackdrop"]');

    // 4. Open Preset Templates window and Radios & Specs window (two-pane manager windows, not dock panels)
    assert.equal(await page.locator("#panelTemplates").count(), 0, "Templates should not be a dock panel");
    assert.equal(await page.locator("#panelRadios").count(), 0, "Radios should not be a dock panel");

    await page.click("#btnToggleTemplates");
    await page.waitForSelector("#templateEditorBackdrop:not(.hidden)");
    assert.ok(await page.locator("#templatesList").isVisible(), "Templates list pane missing in window");
    assert.ok(await page.locator("#templateEditorForm").isVisible(), "Template editor pane missing in window");
    await page.click('#templateEditorBackdrop .modal-header [data-close-modal="templateEditorBackdrop"]');
    await page.waitForSelector("#templateEditorBackdrop", { state: "hidden" });

    await page.click("#btnToggleRadios");
    await page.waitForSelector("#radioEditorBackdrop:not(.hidden)");
    assert.ok(await page.locator("#btnImportRadioYaml").isVisible(), "Import YAML button missing");
    const radioCardCount = await page.locator("#radiosList .mgr-card").count();
    assert.ok(radioCardCount >= 8, `Expected >=8 radio cards, got ${radioCardCount}`);
    assert.equal(
      await page.locator('#radiosList [data-radio-action="export"]').count(),
      radioCardCount,
      "Every radio card should have a YAML export button",
    );
    assert.equal(
      await page.locator('#radiosList [data-radio-action="delete"]').count(),
      radioCardCount,
      "Every radio card should have a Delete button",
    );

    // Create a custom radio with CPS column mappings inside the two-pane Radios & Specs window
    await page.click("#btnNewRadio");
    await page.fill("#radBrand", "AnyTone");
    await page.fill("#radModel", "CPS Test");
    await page.fill("#radId", "anytone_cps_test");
    await page.click("#btnRadMapLoadPreset");
    const mappedRowCount = await page.locator("#radColMapTbody tr.rad-map-row").count();
    assert.ok(mappedRowCount >= 8, `Expected starter CPS column mapping rows, got ${mappedRowCount}`);
    const mapPreview = await page.locator("#radColMapPreview").textContent();
    assert.ok(mapPreview.includes("Channel Number,Channel Name,Receive Frequency"), `Unexpected CPS preview: ${mapPreview}`);
    await page.click('#radioEditorForm button[type="submit"]');
    await page.waitForSelector('[data-radio-id="anytone_cps_test"]');
    const cpsCardText = await page.locator('[data-radio-id="anytone_cps_test"]').textContent();
    assert.ok(cpsCardText.includes("CPS cols"), `Expected CPS cols indicator on saved radio card, got: ${cpsCardText}`);
    await page.click('#radioEditorBackdrop .modal-header [data-close-modal="radioEditorBackdrop"]');
    await page.waitForSelector("#radioEditorBackdrop", { state: "hidden" });

    // 5. Switch theme via Preferences modal, test RepeaterBook API Key button & verify hand-edit config section
    assert.equal(
      (await page.locator("#apiStatusPill").textContent()).trim(),
      "REPEATERBOOK LIMITED",
      "Expected apiStatusPill to show REPEATERBOOK LIMITED before configuring API key",
    );
    await page.click("#btnOpenPrefs");
    await page.waitForSelector("#prefsModalBackdrop:not(.hidden)");
    const prefScrollCheck = await page.evaluate(() => {
      const body = document.querySelector("#prefsModalBackdrop .modal-body");
      const style = window.getComputedStyle(body);
      return { overflowY: style.overflowY, clientHeight: body.clientHeight };
    });
    assert.equal(prefScrollCheck.overflowY, "scroll", "Expected Preferences modal-body overflow-y: scroll");
    assert.ok(prefScrollCheck.clientHeight > 0, "Expected Preferences modal-body bounded height");
    await page.click('[data-theme-pick="amber-crt"]');
    await page.click('[data-pref-tab="api"]');
    await page.waitForSelector("#btnTestRbKey");
    await page.fill("#prefRbKey", "test-repeaterbook-token");
    await page.click("#btnTestRbKey");
    await page.waitForSelector("#rbTestBanner.ok");
    await page.click('[data-pref-tab="system"]');
    await page.waitForSelector("#btnReloadConfigs");
    await page.click('#prefsForm button[type="submit"]');
    await page.waitForSelector("#prefsModalBackdrop", { state: "hidden" });
    assert.equal(
      (await page.locator("#apiStatusPill").textContent()).trim(),
      "REPEATERBOOK API",
      "Expected apiStatusPill to show REPEATERBOOK API after configuring API key",
    );

    // Verify clicking #rpVersionPill opens Preferences directly to the Backup & Updates tab
    await page.click("#rpVersionPill");
    await page.waitForSelector("#prefsModalBackdrop:not(.hidden)");
    const systemTabVisible = await page.evaluate(
      () => !document.getElementById("prefTabSystem").classList.contains("hidden"),
    );
    assert.ok(systemTabVisible, "Clicking #rpVersionPill should open Preferences directly to Backup & Updates");
    await page.click("#btnCancelPrefs");
    await page.waitForSelector("#prefsModalBackdrop", { state: "hidden" });

    const activeTheme = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    assert.equal(activeTheme, "amber-crt", "Theme did not persist to amber-crt");

    // 6. Validate Sample LCD and panel objects stay inside panels across font sizes (11px..22px UI, 12px..26px LCD)
    for (const [uiSize, lcdSize] of [
      [11, 12],
      [14, 15],
      [18, 22],
      [22, 26],
    ]) {
      const layoutCheck = await page.evaluate(
        ([uSize, lSize]) => {
          const root = document.documentElement;
          root.style.setProperty("--font-size", `${uSize}px`);
          root.style.setProperty("--callsign-size", `${lSize}px`);

          const targetBar = document.getElementById("targetBar").getBoundingClientRect();
          const sampleLcd = document.getElementById("targetNamingSample").getBoundingClientRect();
          const mainPanel = document.querySelector("main.main").getBoundingClientRect();
          const builderPanel = document.getElementById("panelBuilder").getBoundingClientRect();
          const builderModeSeg = document
            .querySelector('#panelBuilder [aria-label="Operating Mode"]')
            .getBoundingClientRect();
          const accessGrid = document.querySelector("#builderAccessSection .access-grid").getBoundingClientRect();
          const summaryPanel = document.getElementById("panelSummary").getBoundingClientRect();
          const summaryBands = document.getElementById("summaryBandBreakdown").getBoundingClientRect();

          return {
            uSize,
            lSize,
            sampleFitsTargetBar:
              sampleLcd.right <= targetBar.right + 1 && sampleLcd.left >= targetBar.left - 1,
            targetBarFitsMain:
              targetBar.right <= mainPanel.right + 1 && targetBar.left >= mainPanel.left - 1,
            modeFitsBuilder:
              builderModeSeg.right <= builderPanel.right + 1 &&
              builderModeSeg.left >= builderPanel.left - 1,
            accessFitsBuilder:
              accessGrid.right <= builderPanel.right + 1 && accessGrid.left >= builderPanel.left - 1,
            bandsFitSummary:
              summaryBands.right <= summaryPanel.right + 1 &&
              summaryBands.left >= summaryPanel.left - 1,
          };
        },
        [uiSize, lcdSize],
      );

      assert.ok(
        layoutCheck.sampleFitsTargetBar,
        `Sample LCD overflowed targetBar at font=${uiSize}px lcd=${lcdSize}px: ${JSON.stringify(layoutCheck)}`,
      );
      assert.ok(
        layoutCheck.targetBarFitsMain,
        `targetBar overflowed main panel at font=${uiSize}px lcd=${lcdSize}px: ${JSON.stringify(layoutCheck)}`,
      );
      assert.ok(
        layoutCheck.modeFitsBuilder,
        `Operating mode buttons overflowed Plan Builder at font=${uiSize}px: ${JSON.stringify(layoutCheck)}`,
      );
      assert.ok(
        layoutCheck.accessFitsBuilder,
        `Access filter checkboxes overflowed Plan Builder at font=${uiSize}px: ${JSON.stringify(layoutCheck)}`,
      );
      assert.ok(
        layoutCheck.bandsFitSummary,
        `Band breakdown cards overflowed Plan Summary at font=${uiSize}px: ${JSON.stringify(layoutCheck)}`,
      );
    }

    assert.equal(pageErrors.length, 0, `Page errors detected: ${pageErrors.join("; ")}`);
    assert.equal(consoleErrors.length, 0, `Console errors detected: ${consoleErrors.join("; ")}`);

    // 7. Switch to Aviation Planner and verify comments identify airport and frequency name (ATIS, UNICOM, etc.)
    await page.click('[data-builder-mode="AVIATION_PLANNER"]');
    await page.fill("#inCenterLocation", "Tyler, TX");
    await page.click("#btnTopAssemble");
    await page.waitForFunction(() => document.getElementById("planModePill")?.textContent?.trim() === "AVIATION_PLANNER");
    const airLocTexts = await page.locator("#channelsTbody td.col-loc").allTextContents();
    assert.ok(
      airLocTexts.some((t) => t.includes("Tyler Pounds Regional Airport") && t.includes("ATIS")),
      `Expected aviation Location/Comment to include airport name and ATIS, got: ${airLocTexts.slice(0, 6).join(" | ")}`,
    );
    assert.ok(
      airLocTexts.some((t) => t.includes("Tyler Pounds Regional Airport") && t.includes("UNICOM")),
      `Expected aviation Location/Comment to include airport name and UNICOM, got: ${airLocTexts.slice(0, 6).join(" | ")}`,
    );

    // 8. Verify strict YAML validation rejects malformed radio YAML over HTTP API
    const badHttp = await fetch(`${srv.url}/api/radios/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "bad.yaml", yaml_text: "id: bad slug!\nmaxChannels: -1\n" }),
    });
    const badBody = await badHttp.json();
    assert.equal(badHttp.status, 400);
    assert.ok(String(badBody.detail).includes("schema validation"));

    // 9. Verify Smart Suite App Switcher (0, 1, and 2 installed sibling apps)
    const emptySuiteRoot = path.join(tmpDir, "empty-suite");
    fs.mkdirSync(emptySuiteRoot, { recursive: true });
    srv.router.setSuiteDiscoveryOptions({
      sharedDir: path.join(tmpDir, "empty-shared"),
      installRoots: [emptySuiteRoot],
      workspaceParentDir: emptySuiteRoot,
      includeDefaultInstallRoots: false,
    });
    await page.evaluate(() => window.refreshSuiteAppSwitcher());
    assert.ok(
      await page.evaluate(() => document.getElementById("suiteAppSwitcher").classList.contains("hidden")),
      "Suite switcher must be hidden when 0 other apps are installed",
    );

    const netLoggerExe = path.join(emptySuiteRoot, "NetLogger", "W5CDN Net Logger.exe");
    fs.mkdirSync(path.dirname(netLoggerExe), { recursive: true });
    fs.writeFileSync(netLoggerExe, "binary");
    await page.evaluate(() => window.refreshSuiteAppSwitcher());
    const oneAppIds = await page.locator("#suiteAppSwitcher [data-suite-launch]").evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-suite-launch")),
    );
    assert.deepEqual(oneAppIds, ["Net-Logger"], "Suite switcher must only show installed app (Net-Logger)");

    const ntsExe = path.join(emptySuiteRoot, "NTS", "W5CDN NTS Traffic Manager.exe");
    fs.mkdirSync(path.dirname(ntsExe), { recursive: true });
    fs.writeFileSync(ntsExe, "binary");
    await page.evaluate(() => window.refreshSuiteAppSwitcher());
    const twoAppIds = await page.locator("#suiteAppSwitcher [data-suite-launch]").evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-suite-launch")),
    );
    assert.deepEqual(twoAppIds, ["Net-Logger", "NTS"], "Suite switcher must show both installed sibling apps");

    console.log(`PLAYWRIGHT_E2E_OK rows=${rowCount} theme=${activeTheme}`);
  } finally {
    await browser.close();
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("PLAYWRIGHT_E2E_FAILED:", err);
  process.exit(1);
});
