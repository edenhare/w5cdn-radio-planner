/**
 * @file tests/e2e/ui_e2e.mjs — End-to-end Playwright browser test suite verifying all manual test plan actions and 100% of UI DOM elements.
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
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { startTestServer } = require("../../dist/main/testServer.js");

/**
 * Handles run asynchronously.
 */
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
    assert.equal(
      await page.evaluate(() => ({
        builderActive: document.getElementById("btnToggleBuilder")?.classList.contains("active"),
        mapActive: document.getElementById("btnToggleMap")?.classList.contains("active"),
        summaryActive: document.getElementById("btnToggleSummary")?.classList.contains("active"),
      })).then((r) => r.builderActive || r.mapActive || r.summaryActive),
      false,
      "Builder, Map, and Summary rail buttons should not appear selected (blue/active) on startup",
    );

    // 1. Assemble Route Corridor plan via builder button
    await page.click("#btnAssemblePlan");
    await page.waitForSelector("#activePlanWorkspace:not(.hidden)", { timeout: 10000 });
    const rowCount = await page.locator("#channelsTbody tr").count();
    assert.ok(rowCount > 5, `Expected >5 channels assembled, got ${rowCount}`);
    const memText = (await page.locator("#memoryChannelPill").textContent()).trim();
    assert.ok(
      memText.includes(`${rowCount} /`),
      `Expected memoryChannelPill to show ${rowCount} channels, got ${memText}`,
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

    // Verify Save as Template from Active Plan header
    await page.click("#btnPlanSaveTemplate");
    await page.waitForSelector("#saveRecipeAsTemplateBackdrop:not(.hidden)");
    assert.equal(await page.locator("#saveTplName").inputValue(), "Custom_Corridor_Name");
    assert.equal(await page.locator("#saveTplId").inputValue(), "custom_corridor_name");
    await page.fill("#saveTplName", "Custom Corridor Template");
    assert.equal(await page.locator("#saveTplId").inputValue(), "custom_corridor_template");
    await page.click("#btnConfirmSaveAsTemplate");
    await page.waitForSelector("#saveRecipeAsTemplateBackdrop", { state: "hidden" });
    const tplPickerHasSaved = await page.locator('#addTemplateSelect option[value="TEMPLATE:custom_corridor_template"]').count();
    assert.equal(tplPickerHasSaved, 1, "Saved template from active plan should appear in Plan Builder template picker");

    // Verify Save as Template from Saved Recipes Drawer
    await page.click("#btnToggleRecipes");
    await page.waitForSelector("#recipesDrawerBackdrop:not(.hidden)");
    const saveFromRecipeBtn = page.locator('#recipesList [data-recipe-action="save-template"]').first();
    assert.ok(await saveFromRecipeBtn.isVisible(), "Saved recipe card should expose '→ Template' button");
    await saveFromRecipeBtn.click();
    await page.waitForSelector("#saveRecipeAsTemplateBackdrop:not(.hidden)");
    await page.fill("#saveTplName", "Saved Recipe Snapshot");
    await page.click("#btnConfirmSaveAsTemplate");
    await page.waitForSelector("#saveRecipeAsTemplateBackdrop", { state: "hidden" });
    const tplPickerHasRecipeSnap = await page.locator('#addTemplateSelect option[value="TEMPLATE:saved_recipe_snapshot"]').count();
    assert.equal(tplPickerHasRecipeSnap, 1, "Saved template from Saved Recipes drawer should appear in template picker");
    await page.click("#btnCloseRecipesDrawer");
    await page.waitForSelector("#recipesDrawerBackdrop", { state: "hidden" });

    // 2. Verify Export Format label, no filename input in planner export row, unified radio list, and decoupled Export Format selection
    assert.equal(await page.locator("#exportFilenameInput").count(), 0, "Planner export row should not render a filename text input");
    const exportFmtLabel = await page.locator('label[for="exportProgrammerSelect"]').textContent();
    assert.equal(exportFmtLabel?.trim(), "Export Format", "Export Format selector must have a visible label");
    const radioOptionTexts = await page.locator("#targetRadioSelect option").allTextContents();
    assert.ok(
      radioOptionTexts.every((t) => !/\((RT Systems|CHIRP)\)/i.test(t)),
      `Target Radio Hardware list should not contain programmer-variant duplicates: ${radioOptionTexts.join(", ")}`,
    );

    // Choose CHIRP export format, switch Target Radio Hardware to a DMR radio, and confirm Export Format stays decoupled
    await page.selectOption("#exportProgrammerSelect", "CHIRP");
    await page.waitForSelector("#exportChirpModeWrap:not(.hidden)");
    assert.equal(
      await page.locator("#chkExportChirpDeviceSpecific").isChecked(),
      true,
      "Radio-Specific CHIRP toggle should default to checked",
    );
    await page.selectOption("#targetRadioSelect", "btech_dmr6x2");
    await page.waitForTimeout(400);
    assert.equal(
      await page.locator("#exportProgrammerSelect").inputValue(),
      "CHIRP",
      "Switching Target Radio Hardware must NOT overwrite the user's selected Export Format",
    );
    await page.selectOption("#exportProgrammerSelect", "RT_SYSTEMS");
    await page.waitForSelector("#exportChirpModeWrap.hidden", { state: "attached" });
    await page.selectOption("#exportProgrammerSelect", "CHIRP");
    await page.waitForSelector("#exportChirpModeWrap:not(.hidden)");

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
    await page.click("#btnReportViewFull");
    await page.waitForTimeout(100);
    // Open Multi-Page Print Preview modal and verify Coverage Map + Colored Range Rings + Page X of Y footers
    await page.click("#btnReportPrint");
    await page.waitForSelector("#printPreviewBackdrop:not(.hidden)");
    const ppSheetsCount = await page.locator("#printPreviewPages > .print-sheet").count();
    assert.ok(ppSheetsCount >= 2, `Expected multi-page Print Preview (>= 2 sheets), got ${ppSheetsCount}`);
    const pageLabels = await page.locator("#printPreviewPages .print-page-number").allTextContents();
    assert.equal(pageLabels[0]?.trim(), `Page 1 of ${ppSheetsCount}`, "First print sheet must show Page 1 of N");
    assert.equal(
      pageLabels[ppSheetsCount - 1]?.trim(),
      `Page ${ppSheetsCount} of ${ppSheetsCount}`,
      "Last print sheet must show Page N of N",
    );
    assert.equal(
      await page.locator("#printPreviewPages .print-coverage-svg").count(),
      1,
      "Print Preview with Coverage Map enabled should render the vector SVG map on Page 1",
    );
    const ringStrokes = await page
      .locator("#printPreviewPages .map-range-ring")
      .evaluateAll((els) => els.map((e) => e.getAttribute("stroke")));
    assert.ok(ringStrokes.length >= 2, `Expected multiple repeater range rings on Print Preview map, got ${ringStrokes.length}`);
    assert.ok(
      new Set(ringStrokes).size >= 2,
      `Expected distinct range ring colors on Print Preview map, got ${ringStrokes.join(", ")}`,
    );
    assert.equal(await page.locator("#printPreviewPages .print-map-legend").count(), 1, "Coverage map must include color legend");

    // Switch ring colors to By RF Band and confirm SVG updates cleanly
    await page.selectOption("#ppRingColorSelect", "band");
    await page.waitForTimeout(120);
    assert.ok(
      (await page.locator("#printPreviewPages .map-range-ring").count()) >= 2,
      "Band-colored range rings should remain plotted on the Coverage Map",
    );

    // Toggle Coverage Map off -> Page 1 becomes channel listing with updated Page 1 of M footer
    await page.uncheck("#chkPpIncludeMap");
    await page.waitForTimeout(150);
    assert.equal(await page.locator("#printPreviewPages .print-coverage-svg").count(), 0, "Unchecking Coverage Map should remove map page");
    const sheetsNoMap = await page.locator("#printPreviewPages > .print-sheet").count();
    assert.ok(
      sheetsNoMap >= 1 && sheetsNoMap <= ppSheetsCount,
      `Unchecking Coverage Map should keep valid paginated sheets (withMap=${ppSheetsCount}, withoutMap=${sheetsNoMap})`,
    );
    assert.equal(
      (await page.locator("#printPreviewPages .print-page-number").first().textContent())?.trim(),
      `Page 1 of ${sheetsNoMap}`,
      "Re-paginated preview must update Page 1 of M footer",
    );

    // Switch to Pocket Reference Card inside Print Preview -> verify portrait & pocket card layout
    await page.selectOption("#ppViewSelect", "pocket");
    await page.waitForTimeout(150);
    assert.equal(await page.locator("#ppOrientationSelect").inputValue(), "portrait", "Pocket view should default to portrait");
    assert.ok((await page.locator("#printPreviewPages .print-card-pocket").count()) >= 1, "Pocket view should render pocket card sheets");
    await page.click('#printPreviewBackdrop [data-close-modal="printPreviewBackdrop"]');
    await page.waitForSelector("#printPreviewBackdrop", { state: "hidden" });

    // Switch to the 3rd Channel Listing offering: Route Strip Map (Segments) — Map on left, Channel # & Location on right
    await page.click("#btnReportViewStripMap");
    await page.waitForSelector("#reportStripMapPane:not(.hidden)");
    assert.equal(
      await page.locator("#reportTextPane.hidden").count(),
      1,
      "Plain-text textarea pane should hide while Route Strip Map tab is active",
    );
    await page.selectOption("#stripSplitModeSelect", "50");
    await page.waitForTimeout(150);
    const stripSegOptCount = await page.locator("#stripSegmentSelect option").count();
    assert.ok(stripSegOptCount >= 3, `Route Strip Map at 50-mi split should populate >= 2 segments plus All (found ${stripSegOptCount})`);
    assert.ok(
      (await page.locator("#reportStripMapStage .strip-map-card").count()) >= 1,
      "Route Strip Map stage should render segment card(s)",
    );
    assert.ok(
      (await page.locator("#reportStripMapStage .strip-map-svg-col .print-coverage-svg").count()) >= 1,
      "Route Strip Map card should render coverage SVG on the left",
    );
    assert.ok(
      (await page.locator("#reportStripMapStage .strip-map-svg-col .map-route-line").count()) >= 1,
      "Route Strip Map SVG must plot the actual route polyline from activePlan.map_data",
    );
    assert.ok(
      (await page.locator("#reportStripMapStage .strip-map-svg-col .map-osm-tile").count()) >= 1,
      "Route Strip Map SVG should render OpenStreetMap basemap tiles by default",
    );
    await page.uncheck("#chkStripShowBasemap");
    await page.waitForTimeout(100);
    assert.equal(
      await page.locator("#reportStripMapStage .strip-map-svg-col .map-osm-tile").count(),
      0,
      "Unchecking Street Map should hide OSM basemap tiles",
    );
    await page.check("#chkStripShowBasemap");
    await page.waitForTimeout(100);
    assert.ok(
      (await page.locator("#reportStripMapStage .strip-map-svg-col .map-osm-tile").count()) >= 1,
      "Re-checking Street Map should restore OSM basemap tiles",
    );
    assert.ok(
      (await page.locator("#reportStripMapStage .strip-map-list-col .strip-map-table").count()) >= 1,
      "Route Strip Map card should render Channel # & Location table on the right",
    );
    // Select Segment 1 via Next button -> renders exactly 1 card, and Print Preview inherits strip_map view
    await page.click("#btnStripSegNext");
    await page.waitForTimeout(120);
    assert.equal(
      await page.locator("#reportStripMapStage .strip-map-card").count(),
      1,
      "Selecting a single segment should display only that segment card",
    );
    await page.click("#btnReportPrint");
    await page.waitForSelector("#printPreviewBackdrop:not(.hidden)");
    assert.equal(
      await page.locator("#ppViewSelect").inputValue(),
      "strip_map",
      "Opening Print Preview from Route Strip Map tab should preselect strip_map format",
    );
    assert.equal(
      await page.locator("#printPreviewPages > .print-sheet.print-sheet-strip").count(),
      1,
      "Print Preview should honor the single selected route segment",
    );
    await page.selectOption("#ppStripSegmentSelect", "all");
    await page.waitForTimeout(150);
    assert.ok(
      (await page.locator("#printPreviewPages > .print-sheet").count()) >= 1,
      "Switching Print Preview segment filter to All Segments should render all strip map sheets",
    );

    // Real Chromium visual overflow verification: render a dense 42-repeater corridor in Print Preview
    // across both Landscape & Portrait and verify every strip-map table fits strictly above the page footer.
    const stripOverflowAudit = await page.evaluate(() => {
      const routeCoords = [];
      for (let i = 0; i <= 120; i += 1) {
        routeCoords.push([32.0 + (4.35 * i) / 120, -96.0]);
      }
      const channels = Array.from({ length: 42 }, (_, idx) => ({
        number: idx + 1,
        name: `Metro Rpt ${idx + 1}`,
        callsign: `W5M${String(idx + 1).padStart(2, "0")}`,
        rxFreq: 146.5 + idx * 0.015,
        txFreq: 145.9 + idx * 0.015,
        offset: 0.6,
        offsetDir: "-",
        mode: "FM",
        band: "2m",
        toneMode: "Tone",
        ctcss: "110.9",
        city: `Metro City ${idx + 1}`,
        state: "TX",
        lat: 32.02 + (2.08 * idx) / 41,
        lon: -96.0,
      }));
      const mapData = {
        route_coords: routeCoords,
        waypoints: [
          { lat: 32.0, lon: -96.0, name: "Start Metro, TX" },
          { lat: 36.35, lon: -96.0, name: "End Point, KS" },
        ],
        channels,
      };
      const report = {
        name: "Dense Corridor Overflow Audit",
        mode: "ROUTE_CORRIDOR",
        radio: "AnyTone AT-D890UV",
        operator: "W5CDN",
        generated_at: "2026-12-30T14:00:00Z",
        channels,
      };

      const container = document.getElementById("printPreviewPages");
      const prevHtml = container.innerHTML;
      const prevTransform = container.style.transform;
      container.style.transform = "none";

      const results = [];
      for (const orientation of ["landscape", "portrait"]) {
        const doc = window.W5cdnPrintPreview.buildReportPrintDocument(report, mapData, {
          view: "strip_map",
          splitMode: "150",
          selectedSegment: "all",
          orientation,
          pageSize: "Letter",
          density: "standard",
          showBasemap: false,
        });
        container.innerHTML = doc.previewHtml;
        const contCount = container.querySelectorAll(".print-sheet-strip-cont").length;
        const sheets = Array.from(container.querySelectorAll(".print-sheet.print-sheet-strip"));
        const allClipIds = Array.from(document.querySelectorAll("clipPath[id]")).map((el) => el.id);
        const duplicateClipIds = allClipIds.length - new Set(allClipIds).size;
        let visibleRouteLines = 0;
        let maxOverflowPx = -999;
        for (const sheet of sheets) {
          const routeLine = sheet.querySelector(".map-route-line");
          if (routeLine) {
            const r = routeLine.getBoundingClientRect();
            if (r.width > 0 || r.height > 0) visibleRouteLines += 1;
          }
          const footer = sheet.querySelector(".print-sheet-footer");
          const table = sheet.querySelector(".strip-map-table");
          if (footer && table) {
            const overflow = table.getBoundingClientRect().bottom - footer.getBoundingClientRect().top;
            if (overflow > maxOverflowPx) maxOverflowPx = overflow;
          }
        }
        results.push({
          orientation,
          pageCount: doc.pageCount,
          segmentCount: doc.segmentCount,
          autoReducedCount: doc.autoReducedCount,
          contCount,
          duplicateClipIds,
          visibleRouteLines,
          maxOverflowPx: Number(maxOverflowPx.toFixed(1)),
        });
      }

      container.innerHTML = prevHtml;
      container.style.transform = prevTransform;
      return results;
    });
    for (const res of stripOverflowAudit) {
      assert.equal(
        res.duplicateClipIds,
        0,
        `Dense ${res.orientation} strip map had ${res.duplicateClipIds} duplicate SVG clipPath IDs`,
      );
      assert.equal(
        res.visibleRouteLines,
        res.segmentCount,
        `Every ${res.orientation} strip map segment must render a visible route polyline (${res.visibleRouteLines}/${res.segmentCount})`,
      );
      assert.equal(
        res.contCount,
        0,
        `Dense ${res.orientation} strip map should auto-reduce distance with zero continuation pages`,
      );
      assert.equal(
        res.pageCount,
        res.segmentCount,
        `Dense ${res.orientation} strip map should fit 1 segment per page`,
      );
      assert.ok(
        res.autoReducedCount >= 2,
        `Dense ${res.orientation} strip map should report auto-reduced segments, got ${res.autoReducedCount}`,
      );
      assert.ok(
        res.maxOverflowPx <= 2,
        `Dense ${res.orientation} strip map table overflowed into footer by ${res.maxOverflowPx}px`,
      );
    }

    await page.click('#printPreviewBackdrop [data-close-modal="printPreviewBackdrop"]');
    await page.waitForSelector("#printPreviewBackdrop", { state: "hidden" });

    await page.click('#planReportBackdrop [data-close-modal="planReportBackdrop"]');

    // 4. Open Preset Templates window and Radios & Specs window (two-pane manager windows, not dock panels)
    assert.equal(await page.locator("#panelTemplates").count(), 0, "Templates should not be a dock panel");
    assert.equal(await page.locator("#panelRadios").count(), 0, "Radios should not be a dock panel");

    await page.click("#btnToggleTemplates");
    await page.waitForSelector("#templateEditorBackdrop:not(.hidden)");
    assert.ok(await page.locator("#templatesList").isVisible(), "Templates list pane missing in window");
    assert.ok(await page.locator("#templateEditorForm").isVisible(), "Template editor pane missing in window");
    const tplCardCount = await page.locator("#templatesList .mgr-card").count();
    assert.ok(tplCardCount >= 3, `Expected >=3 template cards, got ${tplCardCount}`);
    assert.equal(
      await page.locator('#templatesList [data-tpl-action="export"]').count(),
      0,
      "Template cards should not render YAML export buttons",
    );
    assert.equal(
      await page.locator('#templatesList [data-tpl-action="delete"]').count(),
      tplCardCount,
      "Every template card should have a Delete button",
    );

    // 4a. Verify DMR channel fields inside the Preset Template Editor (add DMR row, mode switch, save & reload)
    await page.click("#btnNewTemplate");
    await page.fill("#tplEditId", "e2e_dmr_template");
    await page.fill("#tplEditName", "E2E DMR Template");
    await page.fill("#tplEditTag", "DMR");
    await page.fill("#tplEditDesc", "Playwright DMR template fields verification");

    // Default first row is FM -> switching Mode to DMR opens DMR fields & locks analog tone
    const firstRow = page.locator("#tplEditorTbody tr.tpl-sheet-row").first();
    const firstDetail = page.locator("#tplEditorTbody tr.tpl-sheet-detail-row").first();
    assert.ok(await firstDetail.evaluate((el) => el.classList.contains("hidden")), "FM row detail strip should start collapsed");
    await firstRow.locator('[data-f="mode"]').selectOption("DMR");
    assert.ok(!(await firstDetail.evaluate((el) => el.classList.contains("hidden"))), "Switching row mode to DMR should auto-expand DMR fields");
    assert.ok(await firstRow.locator('[data-f="toneMode"]').isDisabled(), "Analog Tone should be disabled for DMR rows");
    await firstRow.locator('[data-f="name"]').fill("W5ETX TX");
    await firstRow.locator('[data-f="rxFreq"]').fill("444.85000");
    await firstRow.locator('[data-f="offsetDir"]').selectOption("+");
    await firstRow.locator('[data-f="offset"]').fill("5.000");
    await firstDetail.locator('[data-f="colorCode"]').fill("3");
    await firstDetail.locator('[data-f="timeSlot"]').selectOption("1");
    await firstDetail.locator('[data-f="dmrId"]').fill("3148");
    await firstDetail.locator('[data-f="contact"]').fill("Texas Statewide");
    await firstDetail.locator('[data-f="dmrRepeaterId"]').fill("314801");
    await firstDetail.locator('[data-f="rxGroupList"]').fill("W5ETX TS1");
    await firstRow.locator('[data-f="zoneName"]').fill("East TX DMR");
    await firstDetail.locator('[data-f="callsign"]').fill("W5ETX");

    // Click "+ Add DMR Channel" button and test auto-Private for Parrot 9990
    await page.click("#btnTplAddDmrRow");
    const secondRow = page.locator("#tplEditorTbody tr.tpl-sheet-row").nth(1);
    const secondDetail = page.locator("#tplEditorTbody tr.tpl-sheet-detail-row").nth(1);
    assert.equal(await secondRow.locator('[data-f="mode"]').inputValue(), "DMR");
    assert.ok(!(await secondDetail.evaluate((el) => el.classList.contains("hidden"))), "+ Add DMR Channel should show DMR fields immediately");
    await secondRow.locator('[data-f="name"]').fill("Parrot Test");
    await secondDetail.locator('[data-f="timeSlot"]').selectOption("2");
    await secondDetail.locator('[data-f="dmrId"]').fill("9990");
    await secondDetail.locator('[data-f="dmrId"]').dispatchEvent("change");
    assert.equal(await secondDetail.locator('[data-f="dmrCallType"]').inputValue(), "Private");
    assert.equal(await secondDetail.locator('[data-f="contact"]').inputValue(), "Parrot");

    // Save template and verify all DMR fields round-trip on reload
    await page.click('#templateEditorForm button[type="submit"]');
    await page.waitForSelector('#templatesList [data-tpl-id="e2e_dmr_template"]');
    await page.click('#templatesList [data-tpl-id="e2e_dmr_template"] [data-tpl-action="edit"]');
    const reloadedFirstRow = page.locator("#tplEditorTbody tr.tpl-sheet-row").first();
    const reloadedFirstDetail = page.locator("#tplEditorTbody tr.tpl-sheet-detail-row").first();
    assert.equal(await reloadedFirstDetail.locator('[data-f="colorCode"]').inputValue(), "3");
    assert.equal(await reloadedFirstDetail.locator('[data-f="timeSlot"]').inputValue(), "1");
    assert.equal(await reloadedFirstDetail.locator('[data-f="dmrId"]').inputValue(), "3148");
    assert.equal(await reloadedFirstDetail.locator('[data-f="contact"]').inputValue(), "Texas Statewide");
    assert.equal(await reloadedFirstDetail.locator('[data-f="dmrRepeaterId"]').inputValue(), "314801");
    assert.equal(await reloadedFirstDetail.locator('[data-f="rxGroupList"]').inputValue(), "W5ETX TS1");
    assert.equal(await reloadedFirstRow.locator('[data-f="zoneName"]').inputValue(), "East TX DMR");
    assert.equal(await reloadedFirstDetail.locator('[data-f="callsign"]').inputValue(), "W5ETX");
    assert.equal(await reloadedFirstDetail.locator('[data-f="bandwidth"]').inputValue(), "12.5KHz");

    // Verify all 7 Template Editor UX upgrades on a fresh analog repeater template:
    // 1. Hide/show template list sidebar widens the editor
    await page.click("#btnTplToggleSidebar");
    assert.ok(
      await page.locator("#tplWindowSplit").evaluate((el) => el.classList.contains("sidebar-hidden")),
      "Clicking Hide List should collapse the template sidebar",
    );
    assert.equal(
      await page.locator("#templatesList").isVisible(),
      false,
      "Templates list should be hidden while sidebar is collapsed",
    );
    await page.click("#btnTplToggleSidebar");
    assert.equal(
      await page.locator("#templatesList").isVisible(),
      true,
      "Clicking Show List should restore the template sidebar",
    );

    // 2. Tone value dropdown (CTCSS/DCS), auto duplex+offset on RX blur, power+tone reuse,
    //    bottom "+ Add Channel Row" button, Enter key creates new row, and empty lines auto-delete on save
    await page.click("#btnNewTemplate");
    await page.fill("#tplEditId", "e2e_ux_template");
    await page.fill("#tplEditName", "E2E UX Template");
    const defaultZoneLabelTxt = (await page.locator("#tplDefaultZoneLabel").textContent()) || "";
    assert.ok(
      defaultZoneLabelTxt.includes("applies to any Zone/Bank-enabled radio"),
      `Template Default Zone label should be radio-agnostic, got: ${defaultZoneLabelTxt}`,
    );
    await page.fill("#tplDefaultZone", "ETX Skywarn");
    await page.click("#btnTplApplyDefaultZone");

    const uxRow1 = page.locator("#tplEditorTbody tr.tpl-sheet-row").first();
    assert.equal(
      await uxRow1.locator('[data-f="zoneName"]').inputValue(),
      "ETX Skywarn",
      "Apply to All should populate row 1 Zone/Bank from template default",
    );
    await uxRow1.locator('[data-f="name"]').fill("Tyler 2m");
    await uxRow1.locator('[data-f="rxFreq"]').fill("147.200");
    await uxRow1.locator('[data-f="rxFreq"]').blur();
    assert.equal(await uxRow1.locator('[data-f="offsetDir"]').inputValue(), "+", "147.200 MHz should auto-set + offset");
    assert.equal(await uxRow1.locator('[data-f="offset"]').inputValue(), "0.600", "147.200 MHz should auto-set 0.600 offset");

    // Tone Value is a <select> dropdown populated with standard CTCSS tones and DCS codes
    const toneValTag = await uxRow1.locator('[data-f="toneVal"]').evaluate((el) => el.tagName);
    assert.equal(toneValTag, "SELECT", "Template Editor Tone Value should be a <select> dropdown");
    await uxRow1.locator('[data-f="power"]').selectOption("Mid");
    await uxRow1.locator('[data-f="toneMode"]').selectOption("Tone");
    assert.equal(await uxRow1.locator('[data-f="toneVal"]').isDisabled(), false, "Tone Value dropdown should enable for Tone mode");
    await uxRow1.locator('[data-f="toneVal"]').selectOption("136.5");

    // Click bottom "+ Add Channel Row" -> inherits Power (Mid), Tone Mode (Tone), Tone Value (136.5),
    // and highlights & focuses the newly added row
    await page.click("#btnTplAddRowBottom");
    assert.equal(await page.locator("#tplEditorTbody tr.tpl-sheet-row").count(), 2, "Bottom Add button should append row 2");
    const uxRow2 = page.locator("#tplEditorTbody tr.tpl-sheet-row").nth(1);
    assert.ok(
      await uxRow2.evaluate((el) => el.classList.contains("sheet-row-active")),
      "Newly added template channel row should be highlighted as .sheet-row-active",
    );
    assert.ok(
      await uxRow2.locator('[data-f="name"]').evaluate((el) => document.activeElement === el),
      "Newly added template channel row should focus its Name input",
    );
    assert.equal(await uxRow2.locator('[data-f="power"]').inputValue(), "Mid", "New row should inherit Power from previous row");
    assert.equal(await uxRow2.locator('[data-f="toneMode"]').inputValue(), "Tone", "New row should inherit Tone Mode from previous row");
    assert.equal(await uxRow2.locator('[data-f="toneVal"]').inputValue(), "136.5", "New row should inherit Tone Value from previous row");
    assert.equal(await uxRow2.locator('[data-f="zoneName"]').inputValue(), "ETX Skywarn", "New row should inherit Zone/Bank from previous row");

    // Fill 70cm repeater frequency -> blur auto-sets + 5.000, switch to DCS dropdown, press Enter to create row 3
    await uxRow2.locator('[data-f="name"]').fill("Tyler UHF");
    await uxRow2.locator('[data-f="rxFreq"]').fill("444.200");
    await uxRow2.locator('[data-f="rxFreq"]').blur();
    assert.equal(await uxRow2.locator('[data-f="offsetDir"]').inputValue(), "+", "444.200 MHz should auto-set + offset");
    assert.equal(await uxRow2.locator('[data-f="offset"]').inputValue(), "5.000", "444.200 MHz should auto-set 5.000 offset");
    await uxRow2.locator('[data-f="toneMode"]').selectOption("DCS");
    await uxRow2.locator('[data-f="toneVal"]').selectOption("047");
    await uxRow2.locator('[data-f="comment"]').focus();
    await page.keyboard.press("Enter");

    assert.equal(await page.locator("#tplEditorTbody tr.tpl-sheet-row").count(), 3, "Pressing Enter in a row should create row 3");
    const uxRow3 = page.locator("#tplEditorTbody tr.tpl-sheet-row").nth(2);
    assert.equal(await uxRow3.locator('[data-f="power"]').inputValue(), "Mid", "Enter-created row should inherit Power");
    assert.equal(await uxRow3.locator('[data-f="toneMode"]').inputValue(), "DCS", "Enter-created row should inherit DCS Tone Mode");
    assert.equal(await uxRow3.locator('[data-f="toneVal"]').inputValue(), "047", "Enter-created row should inherit DCS code 047");

    // Leave row 3 empty (and add another empty row 4), then Save -> empty rows must be deleted before saving
    await page.click("#btnTplAddRowBottom");
    assert.equal(await page.locator("#tplEditorTbody tr.tpl-sheet-row").count(), 4);
    await page.click('#templateEditorForm button[type="submit"]');
    await page.waitForSelector('#templatesList [data-tpl-id="e2e_ux_template"]');
    await page.click('#templatesList [data-tpl-id="e2e_ux_template"] [data-tpl-action="edit"]');
    assert.equal(
      await page.locator("#tplEditorTbody tr.tpl-sheet-row").count(),
      2,
      "Empty rows should be automatically deleted before saving the template",
    );
    assert.equal(
      await page.locator("#tplEditorTbody tr.tpl-sheet-row").first().locator('[data-f="toneVal"]').inputValue(),
      "136.5",
      "Saved CTCSS tone 136.5 should round-trip in the dropdown",
    );
    assert.equal(
      await page.locator("#tplEditorTbody tr.tpl-sheet-row").nth(1).locator('[data-f="toneVal"]').inputValue(),
      "047",
      "Saved DCS code 047 should round-trip in the dropdown",
    );

    await page.click('#templateEditorBackdrop .modal-header [data-close-modal="templateEditorBackdrop"]');
    await page.waitForSelector("#templateEditorBackdrop", { state: "hidden" });

    await page.click("#btnToggleRadios");
    await page.waitForSelector("#radioEditorBackdrop:not(.hidden)");
    assert.ok(await page.locator("#btnImportRadioYaml").isVisible(), "Import YAML button missing");
    const radioCardCount = await page.locator("#radiosList .mgr-card").count();
    assert.ok(radioCardCount >= 8, `Expected >=8 radio cards, got ${radioCardCount}`);
    assert.equal(
      await page.locator('#radiosList [data-radio-action="export"]').count(),
      0,
      "Radio cards should not render YAML export buttons",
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

    // 5. Switch theme via Preferences modal, test RepeaterBook API Key button, DMR & D-STAR/DV views, QRZ Configuration Required pill & hand-edit config section
    assert.equal(await page.locator("#apiStatusPill").count(), 0, "RepeaterBook pill should be removed from main display");
    assert.equal(await page.isVisible("#lookupSourcePill"), true, "Expected Configuration Required pill when QRZ is unconfigured");
    assert.equal((await page.locator("#lookupSourcePill").textContent()).trim(), "Configuration Required");
    await page.click("#lookupSourcePill");
    await page.waitForSelector("#prefsModalBackdrop:not(.hidden)");
    assert.equal(
      await page.evaluate(() => !document.getElementById("prefTabQrz").classList.contains("hidden")),
      true,
      "Clicking Configuration Required pill should open Preferences on the dedicated QRZ Lookup view",
    );
    assert.equal(await page.isVisible("#prefLookupCacheTtl"), true, "Lookup Cache TTL should be in the QRZ Lookup view");
    assert.equal((await page.locator("#qrzStatusPill").textContent()).trim(), "Unverified");
    const qrzModalRect = await page.$eval("#prefsModalBackdrop .modal", (el) => {
      const r = el.getBoundingClientRect();
      return { width: Math.round(r.width), height: Math.round(r.height) };
    });
    await page.click('[data-pref-tab="appearance"]');
    const appearanceModalRect = await page.$eval("#prefsModalBackdrop .modal", (el) => {
      const r = el.getBoundingClientRect();
      return { width: Math.round(r.width), height: Math.round(r.height) };
    });
    assert.equal(appearanceModalRect.width, qrzModalRect.width, "Preferences modal width must stay constant across views");
    assert.equal(appearanceModalRect.height, qrzModalRect.height, "Preferences modal height must stay constant across views");
    await page.click("#btnCancelPrefs");
    await page.waitForSelector("#prefsModalBackdrop", { state: "hidden" });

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
    await page.click('[data-pref-tab="dmr"]');
    assert.equal(await page.isVisible("#prefDmrId"), true, "DMR view should display Primary 7-Digit DMR ID");
    assert.equal(await page.isVisible("#prefRadioIdUser"), true, "DMR view should display RadioID.net Username");
    assert.equal(await page.isVisible("#prefAutoExpandDmr"), true, "DMR view should display Auto-Expand DMR checkbox");
    assert.equal(await page.isVisible("#prefBmKey"), true, "DMR view should display BrandMeister API Key input");
    assert.equal(await page.isVisible("#prefTgifKey"), true, "DMR view should display TGIF Network API Key input");
    assert.equal(await page.isVisible("#prefBmDmrId"), true, "DMR view should display BrandMeister DMR ID + ESSID input");
    assert.equal(await page.isVisible("#prefTgifDmrId"), true, "DMR view should display TGIF DMR ID + ESSID input");
    // Advanced sections start collapsed to reduce clutter and reveal fields when expanded
    assert.equal(await page.isVisible("#prefDmrOverridesFile"), false, "Advanced DMR profiles file should start collapsed");
    await page.click("#prefDmrAdvancedZonesDetails > summary");
    assert.equal(await page.isVisible("#prefDmrOverridesFile"), true, "DMR view should display custom repeater profiles YAML input when expanded");
    await page.click('[data-pref-tab="dstar"]');
    assert.equal(await page.isVisible("#prefDstarUrcall"), true, "D-STAR / DV view should display Default URCALL");
    await page.click('[data-pref-tab="api"]');
    assert.equal((await page.locator('[data-pref-tab="api"]').textContent()).trim(), "RepeaterBook");
    await page.waitForSelector("#btnTestRbKey");
    await page.fill("#prefRbKey", "test-repeaterbook-token");
    await page.click("#btnTestRbKey");
    await page.waitForSelector("#rbTestBanner.ok");
    await page.click('[data-pref-tab="backup"]');
    await page.waitForSelector("#btnReloadConfigs");
    await page.click('#prefsForm button[type="submit"]');
    await page.waitForSelector("#prefsModalBackdrop", { state: "hidden" });

    // Verify clicking #rpVersionPill opens Preferences directly to the Updates view
    await page.click("#rpVersionPill");
    await page.waitForSelector("#prefsModalBackdrop:not(.hidden)");
    const updatesTabVisible = await page.evaluate(
      () => !document.getElementById("prefTabUpdates").classList.contains("hidden"),
    );
    assert.ok(updatesTabVisible, "Clicking #rpVersionPill should open Preferences directly to Updates");
    assert.equal(
      await page.locator("#prefUpdateCheckInterval").inputValue(),
      "4",
      "Default automatic update check interval should be 4 hours",
    );
    await page.selectOption("#prefUpdateCheckInterval", "12");
    await page.click('#prefsForm button[type="submit"]');
    await page.waitForSelector("#prefsModalBackdrop", { state: "hidden" });
    await page.click("#rpVersionPill");
    await page.waitForSelector("#prefsModalBackdrop:not(.hidden)");
    assert.equal(
      await page.locator("#prefUpdateCheckInterval").inputValue(),
      "12",
      "Saved automatic update check interval should persist at 12 hours",
    );
    const scheduleMetaTxt = await page.locator("#updateScheduleMeta").textContent();
    assert.ok(
      scheduleMetaTxt && scheduleMetaTxt.includes("every 12 hours"),
      `Expected schedule meta to report every 12 hours, got: ${scheduleMetaTxt}`,
    );
    // Verify switching to Manual only (0) persists and displays disabled status cleanly, then restore 4 hours
    await page.selectOption("#prefUpdateCheckInterval", "0");
    await page.click('#prefsForm button[type="submit"]');
    await page.waitForSelector("#prefsModalBackdrop", { state: "hidden" });
    await page.click("#rpVersionPill");
    await page.waitForSelector("#prefsModalBackdrop:not(.hidden)");
    assert.equal(
      await page.locator("#prefUpdateCheckInterval").inputValue(),
      "0",
      "Manual-only (0) update check interval should persist",
    );
    const manualMetaTxt = await page.locator("#updateScheduleMeta").textContent();
    assert.ok(
      manualMetaTxt && manualMetaTxt.includes("Automatic checks disabled (manual only)"),
      `Expected manual-only schedule meta, got: ${manualMetaTxt}`,
    );
    await page.selectOption("#prefUpdateCheckInterval", "4");
    await page.click('#prefsForm button[type="submit"]');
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
    await page.click("#btnAssemblePlan");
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

    // 9. Radial Proximity Search Mode & Saved Recipes Drawer (PLN-02, PLN-04)
    await page.click('[data-builder-mode="PROXIMITY_SEARCH"]');
    assert.equal(
      await page.locator("#channelsTbody tr").count(),
      0,
      "Switching to a new Proximity plan should clear the channel list immediately",
    );
    assert.equal(
      (await page.locator("#planTitle").textContent()).trim(),
      "Untitled Proximity (Draft)",
      "Switching to a new Proximity plan should display a temporary draft title at the top",
    );
    await page.fill("#inCenterLocation", "Dallas, TX");
    await page.fill("#inRadiusMiles", "45");
    await page.click("#btnAssemblePlan");
    await page.waitForFunction(() => document.getElementById("planModePill")?.textContent === "PROXIMITY_SEARCH");
    const proxSummaryText = await page.textContent("#summaryRowsList");
    assert.ok(proxSummaryText.includes("mi"), "Proximity search summary should render concentric distance rings");

    await page.click("#btnToggleRecipes");
    await page.waitForSelector("#recipesDrawerBackdrop:not(.hidden)");
    assert.ok((await page.textContent("#recipesList")).includes("Custom_Corridor_Name"), "Saved Recipes drawer should list Custom_Corridor_Name");
    await page.click("#btnCloseRecipesDrawer");
    await page.waitForSelector("#recipesDrawerBackdrop", { state: "hidden" });

    // 10. LCD Naming Format Live Switch, Inline Channel Editor, Channel Delete & Undo, DMR Expansion & CSV Export (CPG-02..CPG-06)
    await page.selectOption("#targetNamingSelect", "CALLSIGN_FREQ");
    await page.waitForTimeout(100);
    const sampleAfterSwitch = await page.textContent("#targetNamingSample");
    assert.ok(sampleAfterSwitch.length > 0, "Sample LCD badge should update when naming format changes");

    // Inline Channel Editor on slot #1
    await page.click('#channelsTbody tr >> nth=0 >> [data-row-action="edit"]');
    await page.waitForSelector("#editChannelBackdrop:not(.hidden)");
    // Verify Edit Channel Tone Value is a <select> dropdown and Zone/Bank uses the interactive Chip Picker
    const editToneTag = await page.locator("#editChToneVal").evaluate((el) => el.tagName);
    assert.equal(editToneTag, "SELECT", "Edit Channel Tone Value should be a <select> dropdown");
    await page.fill("#editChZoneNewInput", "Travel TX");
    await page.click("#btnEditChZoneAdd");
    await page.fill("#editChZoneNewInput", "Calling");
    await page.keyboard.press("Enter");
    assert.equal(
      await page.locator("#editChZoneChips .zone-chip").count(),
      2,
      "Edit Channel Zone/Bank chip picker should display 2 added chips without raw comma editing",
    );
    await page.click('#editChZoneChips [data-remove-zone="Calling"]');
    assert.equal(
      await page.locator("#editChZoneChips .zone-chip").count(),
      1,
      "Clicking × on a Zone/Bank chip should remove only that chip",
    );
    await page.fill("#editChComment", "E2E Edited Channel Note");
    await page.click('#editChannelForm button[type="submit"]');
    await page.waitForSelector("#editChannelBackdrop", { state: "hidden" });
    // Re-open channel #1 to verify chip round-trip persistence
    await page.click('#channelsTbody tr >> nth=0 >> [data-row-action="edit"]');
    await page.waitForSelector("#editChannelBackdrop:not(.hidden)");
    assert.equal(
      await page.locator("#editChZoneName").inputValue(),
      "Travel TX",
      "Saved Zone/Bank chip should persist across reload",
    );
    await page.click('#editChannelBackdrop [data-close-modal="editChannelBackdrop"]');
    await page.waitForSelector("#editChannelBackdrop", { state: "hidden" });

    // Delete channel #1 and click Undo (Ctrl+Z / #btnUndoDelete)
    const countBeforeDel = await page.locator("#channelsTbody tr").count();
    await page.click('#channelsTbody tr >> nth=0 >> [data-row-action="delete"]');
    await page.waitForFunction((prev) => document.querySelectorAll("#channelsTbody tr").length === prev - 1, countBeforeDel);
    await page.click("#btnUndoDelete");
    await page.waitForFunction((prev) => document.querySelectorAll("#channelsTbody tr").length === prev, countBeforeDel);

    // Verify Net Logger repeater preset JSON export & Net Logger JSON template import (STE-05)
    const nlPresetResp = await fetch(`${srv.url}/api/codeplug/channels/1/net-logger-preset`);
    assert.equal(nlPresetResp.status, 200);
    const nlPresetJson = await nlPresetResp.json();
    assert.equal(nlPresetJson.slot, 1);
    assert.ok(nlPresetJson.preset.frequency, "Net Logger preset export should include frequency");

    const nlImportResp = await fetch(`${srv.url}/api/templates/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "net_logger_imported_e2e",
        name: "Net Logger Imported E2E",
        tagText: "NETLOG",
        tagColor: "#10b981",
        filename: "net-defaults.json",
        content: JSON.stringify([
          { net_type: "ARES", frequency: "146.940", band: "2m", mode: "FM", tone: "136.5 Hz" },
        ]),
      }),
    });
    assert.equal(nlImportResp.status, 200);

    // Verify CHIRP & RT Systems CSV Codeplug Export (CPG-06)
    for (const fmt of ["CHIRP", "RT_SYSTEMS"]) {
      const expResp = await fetch(`${srv.url}/api/codeplug/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ programmer_type: fmt, filename: `e2e_${fmt.toLowerCase()}.csv` }),
      });
      assert.equal(expResp.status, 200, `${fmt} CSV export should return 200`);
      const csvText = await expResp.text();
      assert.ok(csvText.split("\n").length > 2, `${fmt} CSV export should contain header and channel rows`);
    }

    // 11. 5-Zone Panels Modal, All 9 Themes, Shared Suite Config Save, Backup ZIP & Keyboard Shortcuts (DOCK-01, THM-01, STE-03, BAK-01, A11Y-01)
    await page.click("#btnRailPanels");
    await page.waitForSelector("#panelsModalBackdrop:not(.hidden)");
    await page.click('[data-layout-preset="mapFocus"]');
    assert.equal(await page.$eval("#dockTop", (el) => el.classList.contains("hidden")), false, "Map Focus preset should dock Coverage Map to Top zone");
    await page.click('[data-layout-preset="studio"]');
    await page.click('[data-close-modal="panelsModalBackdrop"]');
    await page.waitForSelector("#panelsModalBackdrop", { state: "hidden" });

    await page.click("#btnOpenPrefs");
    await page.waitForSelector("#prefsModalBackdrop:not(.hidden)");
    const allThemes = [
      "daylight",
      "paper-warm",
      "eoc-light",
      "sky-breeze",
      "high-contrast",
      "shack-dark",
      "night-red",
      "amber-crt",
      "forest-eoc",
    ];
    for (const t of allThemes) {
      await page.click(`[data-theme-pick="${t}"]`);
      assert.equal(await page.getAttribute("html", "data-theme"), t, `Theme card should preview ${t}`);
    }

    await page.click('[data-pref-tab="operator"]');
    await page.fill("#prefCallsign", "W5CDN");
    await page.fill("#prefOperatorName", "Eden Hare");
    await page.fill("#prefOperatorQth", "TYLER, TX");
    await page.fill("#prefHomeGrid", "EM22");
    await page.fill("#prefHomeCounty", "Smith");
    await page.fill("#prefHomeState", "TX");
    await page.click('[data-pref-tab="planner"]');
    await page.fill("#prefDefaultCorridorWidth", "30");
    await page.fill("#prefDefaultProximityRadius", "45");
    await page.click('#prefsForm button[type="submit"]');
    await page.waitForSelector("#prefsModalBackdrop", { state: "hidden" });

    // Verify Backup ZIP export endpoint
    const backupResp = await fetch(`${srv.url}/api/backup/export`);
    assert.equal(backupResp.status, 200, "Backup ZIP export endpoint should return 200");
    const backupBuf = await backupResp.arrayBuffer();
    assert.ok(backupBuf.byteLength > 100, "Backup ZIP payload should be non-empty");

    // Keyboard shortcuts modal
    await page.click("#btnShortcuts");
    await page.waitForSelector("#shortcutsBackdrop:not(.hidden)");
    assert.equal(await page.isVisible("#btnHelpReportBug"), true, "Help modal should include Report Bug on GitHub button");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#shortcutsBackdrop", { state: "hidden" });

    // Persistent error acknowledgement dialog
    await page.evaluate(() => window.showErrorDialog("Planner Error", "RadioPlanner error detail for copy test", "Codeplug"));
    await page.waitForSelector("#errorAlertBackdrop:not(.hidden)");
    assert.equal((await page.textContent("#errorAlertMessage"))?.trim(), "RadioPlanner error detail for copy test");
    assert.equal(await page.isVisible("#btnErrorCopy"), true, "Error dialog should show Copy Error button");
    assert.equal(await page.isVisible("#btnErrorReportBug"), true, "Error dialog should show Report Bug on GitHub button");
    await page.click("#btnErrorDismiss");
    await page.waitForSelector("#errorAlertBackdrop", { state: "hidden" });

    // 12. Verify Left-Rail Sibling Tools Launcher (0, 1, and 2 installed sibling apps) (STE-01, STE-02)
    assert.equal(
      await page.evaluate(() => Boolean(document.querySelector(".topbar #suiteAppSwitcher, .topbar .suite-switcher"))),
      false,
      "Topbar must not contain any suite switcher",
    );
    assert.equal(
      await page.evaluate(() => {
        const sw = document.getElementById("suiteAppSwitcher");
        const nav = document.querySelector(".nav-rail");
        const helpBtn = document.getElementById("btnShortcuts");
        return Boolean(
          sw &&
          nav &&
          helpBtn &&
          nav.contains(sw) &&
          (sw.compareDocumentPosition(helpBtn) & Node.DOCUMENT_POSITION_FOLLOWING),
        );
      }),
      true,
      "Sibling tools launcher must live in the left rail just above Help/Prefs",
    );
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
    const twoAppLabels = await page.locator("#suiteAppSwitcher [data-suite-launch] .rail-label").evaluateAll((els) =>
      els.map((e) => (e.textContent || "").trim()),
    );
    assert.deepEqual(twoAppIds, ["Net-Logger", "NTS"], "Planner left rail must order sibling apps as Logger, NTS");
    assert.deepEqual(twoAppLabels, ["Logger", "NTS"], "Planner left rail labels must be Logger, NTS");

    // 13. Exhaustive UI Element & Interactive Control Audit (every [id] in index.html & every $(...) in app.js)
    const htmlSource = fs.readFileSync(path.resolve("src", "static", "index.html"), "utf8");
    const appJsSource = fs.readFileSync(path.resolve("src", "static", "app.js"), "utf8");
    const htmlIds = [...htmlSource.matchAll(/\s+id="([^"]+)"/g)].map((m) => m[1]);
    const jsIds = [...appJsSource.matchAll(/\$\("([^"]+)"\)/g)]
      .map((m) => m[1])
      .filter((id) => id !== "chkTargetGmrsStd" && id !== "hiddenPrintFrame" && id !== "btnPlanWeather");
    const allExpectedIds = [...new Set([...htmlIds, ...jsIds])];

    const uiAudit = await page.evaluate((expectedIds) => {
      const missingIds = expectedIds.filter((id) => !document.getElementById(id));
      const interactiveEls = Array.from(
        document.querySelectorAll("button, input, select, textarea, details, [role='tab'], [role='dialog']")
      );
      const unlabeledButtons = Array.from(document.querySelectorAll("button")).filter((btn) => {
        const txt = (btn.textContent || "").trim();
        const title = (btn.getAttribute("title") || "").trim();
        const aria = (btn.getAttribute("aria-label") || "").trim();
        return !txt && !title && !aria;
      });
      return {
        checkedIds: expectedIds.length,
        missingIds,
        interactiveCount: interactiveEls.length,
        unlabeledButtons: unlabeledButtons.map((b) => b.id || b.className || b.outerHTML.slice(0, 60)),
      };
    }, allExpectedIds);

    assert.ok(uiAudit.checkedIds >= 150, `Expected >= 150 unique UI element IDs, checked ${uiAudit.checkedIds}`);
    assert.deepEqual(uiAudit.missingIds, [], `Missing DOM element IDs: ${uiAudit.missingIds.join(", ")}`);
    assert.ok(uiAudit.interactiveCount >= 180, `Expected >= 180 interactive UI controls, found ${uiAudit.interactiveCount}`);
    assert.deepEqual(uiAudit.unlabeledButtons, [], `Unlabeled buttons found: ${uiAudit.unlabeledButtons.join(", ")}`);

    // Exercise secret show/hide toggles across RepeaterBook, DMR & QRZ views
    await page.click("#btnOpenPrefs");
    await page.waitForSelector("#prefsModalBackdrop:not(.hidden)");
    await page.click('[data-pref-tab="api"]');
    await page.click('[data-toggle-secret="prefRbKey"]');
    assert.equal(await page.getAttribute("#prefRbKey", "type"), "text", "Secret toggle should reveal #prefRbKey");
    await page.click('[data-toggle-secret="prefRbKey"]');
    assert.equal(await page.getAttribute("#prefRbKey", "type"), "password", "Secret toggle should hide #prefRbKey");
    await page.click('[data-pref-tab="dmr"]');
    await page.click('[data-toggle-secret="prefRadioIdKey"]');
    assert.equal(await page.getAttribute("#prefRadioIdKey", "type"), "text", "Secret toggle should reveal #prefRadioIdKey");
    await page.click('[data-toggle-secret="prefRadioIdKey"]');
    assert.equal(await page.getAttribute("#prefRadioIdKey", "type"), "password", "Secret toggle should hide #prefRadioIdKey");
    await page.click('[data-toggle-secret="prefBmKey"]');
    assert.equal(await page.getAttribute("#prefBmKey", "type"), "text", "Secret toggle should reveal #prefBmKey");
    await page.click('[data-toggle-secret="prefBmKey"]');
    assert.equal(await page.getAttribute("#prefBmKey", "type"), "password", "Secret toggle should hide #prefBmKey");
    await page.click('[data-toggle-secret="prefTgifKey"]');
    assert.equal(await page.getAttribute("#prefTgifKey", "type"), "text", "Secret toggle should reveal #prefTgifKey");
    await page.click('[data-toggle-secret="prefTgifKey"]');
    assert.equal(await page.getAttribute("#prefTgifKey", "type"), "password", "Secret toggle should hide #prefTgifKey");
    await page.click('[data-pref-tab="qrz"]');
    await page.click('[data-toggle-secret="prefQrzPass"]');
    assert.equal(await page.getAttribute("#prefQrzPass", "type"), "text", "Secret toggle should reveal #prefQrzPass");
    await page.click('[data-toggle-secret="prefQrzPass"]');
    assert.equal(await page.getAttribute("#prefQrzPass", "type"), "password", "Secret toggle should hide #prefQrzPass");
    await page.click("#btnCancelPrefs");
    await page.waitForSelector("#prefsModalBackdrop", { state: "hidden" });

    // 14. Verify Levels 1+2+3 Dock Engine: Zone Resize + Persistence, Intra-Zone Splitter, and Drag-to-Dock/Reorder
    // Ensure Studio Default layout is active (Builder left, Map + Summary right)
    await page.click("#btnRailPanels");
    await page.waitForSelector("#panelsModalBackdrop:not(.hidden)");
    await page.click('[data-layout-preset="studio"]');
    await page.click('#panelsModalBackdrop [data-close-modal="panelsModalBackdrop"]');
    await page.waitForSelector("#panelsModalBackdrop", { state: "hidden" });

    // Level 1: Drag #resizerLeft right by +60px, verify CSS var & persistence, then double-click to reset
    const leftResizerBox = await page.locator("#resizerLeft").boundingBox();
    assert.ok(leftResizerBox, "#resizerLeft should be visible in Studio Default layout");
    const initialLeftWidth = await page.locator("#dockLeft").evaluate((el) => el.getBoundingClientRect().width);
    await page.mouse.move(leftResizerBox.x + leftResizerBox.width / 2, leftResizerBox.y + leftResizerBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(leftResizerBox.x + leftResizerBox.width / 2 + 60, leftResizerBox.y + leftResizerBox.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const resizedLeftWidth = await page.locator("#dockLeft").evaluate((el) => el.getBoundingClientRect().width);
    assert.ok(
      resizedLeftWidth > initialLeftWidth + 30,
      `Dragging #resizerLeft should widen #dockLeft (before=${initialLeftWidth}, after=${resizedLeftWidth})`,
    );
    const cfgAfterZoneResize = await page.evaluate(() => fetch("/api/config").then((r) => r.json()));
    assert.ok(
      Number(cfgAfterZoneResize?.preferences?.panel_layout?.zoneSizes?.left) > 200,
      "Dragged dockLeft width should persist in preferences.panel_layout.zoneSizes.left",
    );
    await page.locator("#resizerLeft").dblclick();
    await page.waitForTimeout(250);
    const cfgAfterZoneReset = await page.evaluate(() => fetch("/api/config").then((r) => r.json()));
    assert.equal(
      cfgAfterZoneReset?.preferences?.panel_layout?.zoneSizes?.left,
      undefined,
      "Double-clicking #resizerLeft should clear persisted left zone size",
    );

    // Level 3: Verify intra-zone splitter between #panelMap and #panelSummary inside #dockRight and drag it
    const rightSplitter = page.locator('#dockRight > .dock-panel-splitter[data-split-before="map"][data-split-after="summary"]');
    await rightSplitter.waitFor({ state: "visible" });
    const splitterBox = await rightSplitter.boundingBox();
    assert.ok(splitterBox, "Intra-zone splitter between Map and Summary should have a bounding box");
    await page.mouse.move(splitterBox.x + splitterBox.width / 2, splitterBox.y + splitterBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(splitterBox.x + splitterBox.width / 2, splitterBox.y + splitterBox.height / 2 + 50, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const mapFlexAfterSplit = await page.locator("#panelMap").evaluate((el) => Number(el.style.flexGrow || 1));
    const sumFlexAfterSplit = await page.locator("#panelSummary").evaluate((el) => Number(el.style.flexGrow || 1));
    assert.ok(
      mapFlexAfterSplit > sumFlexAfterSplit,
      `Dragging splitter down should grow Map relative to Summary (map=${mapFlexAfterSplit}, summary=${sumFlexAfterSplit})`,
    );
    await rightSplitter.dblclick();
    await page.waitForTimeout(250);

    // Level 2a: Drag #panelSummary header onto upper half of #panelMap to reorder inside #dockRight
    const summaryHeaderBox = await page.locator("#panelSummary > .dock-panel-header").boundingBox();
    const mapBox = await page.locator("#panelMap").boundingBox();
    assert.ok(summaryHeaderBox && mapBox, "Summary header and Map panel should be visible");
    await page.mouse.move(summaryHeaderBox.x + 28, summaryHeaderBox.y + summaryHeaderBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(mapBox.x + mapBox.width / 2, mapBox.y + 30, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const rightPanelOrder = await page.locator("#dockRight > .dock-panel").evaluateAll((els) => els.map((e) => e.id));
    assert.deepEqual(
      rightPanelOrder,
      ["panelSummary", "panelMap"],
      "Dragging Plan Summary header above Coverage Map should reorder panels inside #dockRight",
    );

    // Level 2b: Escape cancels an active panel drag cleanly without changing dock position
    const summaryHeaderForCancel = await page.locator("#panelSummary > .dock-panel-header").boundingBox();
    const stageBox = await page.locator("#cockpitStage").boundingBox();
    assert.ok(summaryHeaderForCancel && stageBox, "Summary header and cockpitStage should have bounding boxes");
    await page.mouse.move(summaryHeaderForCancel.x + 28, summaryHeaderForCancel.y + summaryHeaderForCancel.height / 2);
    await page.mouse.down();
    await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height - 28, { steps: 8 });
    await page.waitForSelector("#dockDropOverlay:not(.hidden)");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await page.waitForSelector("#dockDropOverlay.hidden", { state: "attached" });
    const rightPanelsAfterEsc = await page.locator("#dockRight > .dock-panel").evaluateAll((els) => els.map((e) => e.id));
    assert.deepEqual(
      rightPanelsAfterEsc,
      ["panelSummary", "panelMap"],
      "Pressing Escape during panel drag must cancel without moving the panel",
    );

    // Level 3b: Collapsing a panel via header button hides the intra-zone splitter (and doesn't trigger drag); expanding restores it
    await page.click('[data-collapse-panel="panelSummary"]');
    await page.waitForTimeout(150);
    assert.equal(
      await page.locator("#dockRight > .dock-panel-splitter").count(),
      0,
      "Collapsing a sibling panel should hide the intra-zone splitter",
    );
    await page.click('[data-collapse-panel="panelSummary"]');
    await page.waitForTimeout(150);
    assert.equal(
      await page.locator("#dockRight > .dock-panel-splitter").count(),
      1,
      "Expanding the sibling panel should restore the intra-zone splitter",
    );

    // Level 2c: Drag #panelSummary header onto the bottom edge drop zone to dock it into #dockBottom
    const summaryHeaderAfterReorder = await page.locator("#panelSummary > .dock-panel-header").boundingBox();
    assert.ok(summaryHeaderAfterReorder, "Summary header should have a bounding box");
    await page.mouse.move(summaryHeaderAfterReorder.x + 28, summaryHeaderAfterReorder.y + summaryHeaderAfterReorder.height / 2);
    await page.mouse.down();
    await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height - 28, { steps: 10 });
    await page.waitForSelector('#dockDropOverlay:not(.hidden) [data-drop-zone="bottom"].active');
    await page.mouse.up();
    await page.waitForTimeout(250);
    const bottomPanels = await page.locator("#dockBottom > .dock-panel").evaluateAll((els) => els.map((e) => e.id));
    assert.deepEqual(bottomPanels, ["panelSummary"], "Dropping Plan Summary on bottom edge should dock it in #dockBottom");

    // Level 1b + 3c: Dock #panelMap into #dockBottom too -> verify horizontal zone resizer (#resizerBottom) & vertical sibling splitter
    await page.click('#panelMap [data-panel-dock="map:bottom"]');
    await page.waitForTimeout(250);
    const bottomSplitterV = page.locator("#dockBottom > .dock-panel-splitter.dock-panel-splitter-v");
    await bottomSplitterV.waitFor({ state: "visible" });
    const bSplitBox = await bottomSplitterV.boundingBox();
    assert.ok(bSplitBox, "Side-by-side panels in #dockBottom should render a vertical splitter");
    await page.mouse.move(bSplitBox.x + bSplitBox.width / 2, bSplitBox.y + bSplitBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(bSplitBox.x + bSplitBox.width / 2 + 55, bSplitBox.y + bSplitBox.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);

    const bottomResizerBox = await page.locator("#resizerBottom").boundingBox();
    assert.ok(bottomResizerBox, "#resizerBottom should be visible when #dockBottom has panels");
    await page.mouse.move(bottomResizerBox.x + bottomResizerBox.width / 2, bottomResizerBox.y + bottomResizerBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(bottomResizerBox.x + bottomResizerBox.width / 2, bottomResizerBox.y + bottomResizerBox.height / 2 - 45, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);

    // Reload persistence: verify custom zone size, panel order, and split ratio survive a full page reload
    const persistedBeforeReload = await page.evaluate(() => fetch("/api/config").then((r) => r.json()));
    const savedBottomH = persistedBeforeReload?.preferences?.panel_layout?.zoneSizes?.bottom;
    assert.ok(Number(savedBottomH) > 100, "Dragged #dockBottom height should persist before reload");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#dockBottom:not(.hidden)");
    const bottomPanelsAfterReload = await page.locator("#dockBottom > .dock-panel").evaluateAll((els) => els.map((e) => e.id));
    assert.deepEqual(
      bottomPanelsAfterReload,
      ["panelSummary", "panelMap"],
      "Dock zone assignment and sibling panel order must persist across page reload",
    );
    const restoredBottomVar = await page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--dock-bottom-h").trim(),
    );
    assert.equal(restoredBottomVar, `${savedBottomH}px`, "Persisted --dock-bottom-h CSS variable must be restored on reload");

    // Reset Sizes button in Panels modal clears zoneSizes and split ratios cleanly
    await page.click("#btnRailPanels");
    await page.waitForSelector("#panelsModalBackdrop:not(.hidden)");
    await page.click("#btnResetDockSizes");
    await page.waitForTimeout(250);
    const cfgAfterResetBtn = await page.evaluate(() => fetch("/api/config").then((r) => r.json()));
    assert.equal(
      cfgAfterResetBtn?.preferences?.panel_layout?.zoneSizes,
      undefined,
      "#btnResetDockSizes should clear persisted zoneSizes",
    );
    assert.equal(
      cfgAfterResetBtn?.preferences?.panel_layout?.map?.sizeRatio,
      undefined,
      "#btnResetDockSizes should clear persisted panel sizeRatio",
    );
    await page.click('[data-layout-preset="studio"]');
    await page.click('#panelsModalBackdrop [data-close-modal="panelsModalBackdrop"]');
    await page.waitForSelector("#panelsModalBackdrop", { state: "hidden" });

    // 15. Verify DMR Studio -> Hotspot Talkgroup Builder (+ Essentials, Bulk Paste, Build -> My Hotspot Zone)
    await page.click("#btnToggleDmrStudio");
    await page.waitForSelector("#dmrStudioBackdrop:not(.hidden)");
    await page.click('#dmrStudioBackdrop [data-dmr-tab="hotspot"]');
    await page.waitForSelector("#dmrViewHotspot:not(.hidden)");
    await page.click("#btnDmrHsAddEssentials");
    await page.waitForTimeout(120);
    assert.equal(
      await page.locator("#dmrHsTgsTbody tr[data-hs-tg-row]").count(),
      6,
      "Clicking + Essentials should add 6 essential hotspot talkgroups",
    );
    await page.click("#btnDmrHsToggleBulk");
    await page.waitForSelector("#dmrHsBulkWrap:not(.hidden)");
    await page.fill("#dmrHsBulkInput", "3148, Texas Statewide, BrandMeister, 2, Group\n31665, TGIF Main, TGIF, 2, Group");
    await page.click("#btnDmrHsBulkApply");
    await page.waitForSelector("#dmrHsBulkWrap.hidden", { state: "attached" });
    assert.equal(
      await page.locator("#dmrHsTgsTbody tr[data-hs-tg-row]").count(),
      8,
      "Bulk paste should merge 2 custom talkgroups into the hotspot builder list",
    );
    assert.equal(
      (await page.locator("#dmrHsTgCountPill").textContent())?.trim(),
      "8 enabled / 8 total",
      "Hotspot TG count pill should display 8 enabled / 8 total",
    );

    // Verify Hotspot Talkgroup Builder sorting (TG ID ascending + Name ascending)
    await page.selectOption("#dmrHsSortSelect", "tg_asc");
    await page.waitForTimeout(80);
    const tgIdsAsc = await page.locator("#dmrHsTgsTbody tr[data-hs-tg-row] .hs-tg-id").evaluateAll((els) =>
      els.map((el) => Number(el.value)),
    );
    assert.deepEqual(
      tgIdsAsc,
      [...tgIdsAsc].sort((a, b) => a - b),
      `Sort by TG ID ascending should order talkgroups low->high, got ${JSON.stringify(tgIdsAsc)}`,
    );

    // Verify manual Move Down / Move Up swaps rows and highlights the moved row
    const firstBefore = tgIdsAsc[0];
    const secondBefore = tgIdsAsc[1];
    await page.locator("#dmrHsTgsTbody tr[data-hs-tg-row]").first().locator(".hs-tg-down").click();
    await page.waitForTimeout(60);
    const tgIdsAfterDown = await page.locator("#dmrHsTgsTbody tr[data-hs-tg-row] .hs-tg-id").evaluateAll((els) =>
      els.map((el) => Number(el.value)),
    );
    assert.equal(tgIdsAfterDown[0], secondBefore, "Move Down should swap row 0 with row 1");
    assert.equal(tgIdsAfterDown[1], firstBefore, "Move Down should place former row 0 at row 1");
    assert.ok(
      await page.locator("#dmrHsTgsTbody tr[data-hs-tg-row]").nth(1).evaluate((el) => el.classList.contains("sheet-row-active")),
      "Moved hotspot talkgroup row should stay highlighted as .sheet-row-active",
    );

    // Verify bottom "+ Add Talkgroup" button appends a visible, highlighted, focused draft row (and Build ignores blank draft)
    await page.click("#btnDmrHsAddRowBottom");
    await page.waitForTimeout(60);
    assert.equal(
      await page.locator("#dmrHsTgsTbody tr[data-hs-tg-row]").count(),
      9,
      "Bottom + Add Talkgroup button should append a new row",
    );
    const hsLastRow = page.locator("#dmrHsTgsTbody tr[data-hs-tg-row]").last();
    assert.ok(
      await hsLastRow.evaluate((el) => el.classList.contains("sheet-row-active")),
      "Newly added hotspot talkgroup row should be highlighted as .sheet-row-active",
    );
    assert.ok(
      await hsLastRow.locator(".hs-tg-id").evaluate((el) => document.activeElement === el),
      "Newly added hotspot talkgroup row should focus its TG ID input",
    );
    // Clean up blank draft row before build
    await hsLastRow.locator(".hs-tg-del").click();
    await page.waitForTimeout(60);

    // Verify custom Hotspot Zone Name & Callsign inputs update labels live and persist on build
    await page.fill("#dmrHsZoneName", "OpenSpot 4");
    await page.fill("#dmrHsCallsign", "W5CDN-HS");
    await page.waitForTimeout(60);
    const hsBuildBtnText = (await page.locator("#btnDmrHsBuildApply").textContent()) || "";
    assert.ok(
      hsBuildBtnText.includes("OpenSpot 4"),
      `Build button should dynamically reflect custom hotspot zone name, got: ${hsBuildBtnText}`,
    );

    await page.click("#btnDmrHsBuildApply");
    await page.waitForSelector("#dmrHotspotResultCard:not(.hidden)");
    const hsBuildSummary = (await page.locator("#dmrHotspotResultSummary").textContent()) || "";
    assert.ok(hsBuildSummary.includes("Built 8 talkgroup(s)"), `Expected hotspot build summary for 8 talkgroups, got: ${hsBuildSummary}`);
    assert.ok(hsBuildSummary.includes('Zone "OpenSpot 4"'), `Expected custom zone name in build summary, got: ${hsBuildSummary}`);
    assert.ok(hsBuildSummary.includes("Callsign W5CDN-HS"), `Expected custom callsign in build summary, got: ${hsBuildSummary}`);
    await page.click('#dmrStudioBackdrop [data-close-modal="dmrStudioBackdrop"]');
    await page.waitForSelector("#dmrStudioBackdrop", { state: "hidden" });

    // 16. Verify left-rail notification-style badges are removed and busy indicators cleanly reset
    assert.equal(
      await page.locator(".nav-rail .rail-badge").count(),
      0,
      "Left navigation rail should have no notification-style count badges",
    );
    assert.ok(
      await page.locator("#appBusyPill.hidden").count(),
      "Topbar busy pill should be hidden when idle",
    );
    assert.ok(
      await page.locator("#channelBusyOverlay.hidden").count(),
      "Channel busy overlay should be hidden when idle",
    );
    assert.equal(
      await page.evaluate(() => document.body.classList.contains("app-busy")),
      false,
      "body.app-busy should be cleared after async work finishes",
    );

    console.log(
      `PLAYWRIGHT_E2E_OK rows=${rowCount} theme=${activeTheme} checkedIds=${uiAudit.checkedIds} interactive=${uiAudit.interactiveCount}`
    );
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
