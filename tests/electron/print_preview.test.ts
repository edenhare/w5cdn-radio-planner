/**
 * @file tests/electron/print_preview.test.ts — Automated tests for multi-page Print Preview, Page X of Y pagination, and vector SVG Route & Repeater Coverage Map.
 * @project W5CDN RadioPlanner (w5cdn-radio-planner)
 * @author Eden Blackfoot-Hare (Eden Hare), W5CDN
 * @copyright Copyright (C) 2026 Eden Blackfoot-Hare (Eden Hare), W5CDN. All rights reserved.
 * @license GPL-3.0-only
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { resolveStaticDir } from "../../src/electron/main/paths";

interface PrintPreviewGlobal {
  REPEATER_RING_PALETTE: string[];
  BAND_RING_COLORS: Record<string, string>;
  paginateItems: <T>(items: T[], rowsPerPage: number, firstPageRows?: number) => T[][];
  computeRowsPerPage: (opts?: Record<string, unknown>) => { perPage: number; firstPage: number };
  buildCoverageMapSvg: (
    mapData: Record<string, unknown>,
    channels: Array<Record<string, unknown>>,
    opts?: Record<string, unknown>,
  ) => { hasGeo: boolean; siteCount: number; svgHtml: string; legendHtml: string; ringSummary: string };
  buildReportPrintDocument: (
    report: Record<string, unknown>,
    mapData: Record<string, unknown> | null,
    opts?: Record<string, unknown>,
  ) => {
    pageCount: number;
    hasMapPage: boolean;
    mapSiteCount: number;
    previewHtml: string;
    standaloneHtml: string;
    orientation: string;
    pageSize: string;
  };
  buildGenericPaginatedDocument: (config: Record<string, unknown>) => {
    pageCount: number;
    previewHtml: string;
    standaloneHtml: string;
  };
}

function loadPrintPreviewInSandbox(): PrintPreviewGlobal {
  const staticDir = resolveStaticDir();
  const code = fs.readFileSync(path.join(staticDir, "printPreview.js"), "utf-8");
  const sandbox: Record<string, unknown> = { window: {} };
  sandbox.window = sandbox;
  vm.runInNewContext(code, sandbox, { filename: "printPreview.js" });
  return sandbox.W5cdnPrintPreview as PrintPreviewGlobal;
}

function makeSampleChannels(count: number): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (let i = 1; i <= count; i += 1) {
    const isU = i % 2 === 0;
    out.push({
      number: i,
      name: `RPT ${i}`,
      callsign: `W5RP${i}`,
      rxFreq: isU ? 444.0 + i * 0.025 : 146.5 + i * 0.02,
      txFreq: isU ? 449.0 + i * 0.025 : 145.9 + i * 0.02,
      offset: isU ? 5.0 : 0.6,
      offsetDir: isU ? "+" : "-",
      is_simplex: false,
      power: "High",
      toneMode: "Tone",
      ctcss: "136.5",
      dcs: "023",
      mode: "FM",
      band: isU ? "70cm" : "2m",
      city: `City ${i}`,
      state: "TX",
      lat: i <= 6 ? 32.35 + i * 0.12 : null,
      lon: i <= 6 ? -95.3 - i * 0.14 : null,
    });
  }
  return out;
}

describe("W5CDN Suite Print Preview, Multi-Page Numbering & Coverage Map SVG", () => {
  it("paginates channel lists deterministically with optional smaller first-page capacity", () => {
    const pp = loadPrintPreviewInSandbox();
    expect(pp.paginateItems([], 20)).toEqual([[]]);
    const chunks = pp.paginateItems(
      Array.from({ length: 50 }, (_, i) => i + 1),
      20,
      15,
    );
    expect(chunks.map((c) => c.length)).toEqual([15, 20, 15]);
  });

  it("renders a vector SVG Coverage Map with route polyline, waypoints, and distinct-color repeater range rings", () => {
    const pp = loadPrintPreviewInSandbox();
    const channels = makeSampleChannels(6);
    const mapData = {
      route_coords: [
        [32.35, -95.3],
        [32.65, -95.75],
        [33.1, -96.2],
      ],
      waypoints: [
        { lat: 32.35, lon: -95.3, name: "Tyler, TX" },
        { lat: 33.1, lon: -96.2, name: "Dallas, TX" },
      ],
      channels,
    };

    const res = pp.buildCoverageMapSvg(mapData, channels, {
      ringColorMode: "repeater",
      showRangeRings: true,
      ringRadiusMiles: "auto",
      distanceUnit: "MILES",
    });

    expect(res.hasGeo).toBe(true);
    expect(res.siteCount).toBe(6);
    expect(res.svgHtml).toContain("print-coverage-svg");
    expect(res.svgHtml).toContain("map-route-line");
    expect(res.svgHtml).toContain("map-waypoint");
    expect(res.svgHtml).toContain("map-north-arrow");
    expect(res.svgHtml).toContain("map-scale-bar");

    // Extract stroke colors of all .map-range-ring elements and confirm distinct per-repeater colors
    const ringColors = [...res.svgHtml.matchAll(/class="map-range-ring"[^>]*stroke="(#[0-9a-fA-F]{6})"/g)].map(
      (m) => m[1],
    );
    expect(ringColors).toHaveLength(6);
    expect(new Set(ringColors).size).toBe(6);
    expect(res.legendHtml).toContain("print-map-swatch");
    expect(res.legendHtml).toContain("W5RP1");
    expect(res.legendHtml).toContain("W5RP6");

    // Band color mode groups 2m and 70cm into their band colors, and KM distance unit formats scale bar in km
    const bandRes = pp.buildCoverageMapSvg(mapData, channels, {
      ringColorMode: "band",
      showRangeRings: true,
      ringRadiusMiles: 25,
      distanceUnit: "KILOMETERS",
    });
    const bandStrokeColors = [...bandRes.svgHtml.matchAll(/class="map-range-ring"[^>]*stroke="(#[0-9a-fA-F]{6})"/g)].map(
      (m) => m[1],
    );
    expect(new Set(bandStrokeColors)).toEqual(new Set([pp.BAND_RING_COLORS["2m"], pp.BAND_RING_COLORS["70cm"]]));
    expect(bandRes.svgHtml).toContain(" km<");

    // Disabling range rings removes .map-range-ring while preserving pins and route
    const noRingsRes = pp.buildCoverageMapSvg(mapData, channels, { showRangeRings: false });
    expect(noRingsRes.svgHtml).not.toContain("map-range-ring");
    expect(noRingsRes.svgHtml).toContain("map-repeater-pin");
    expect(noRingsRes.svgHtml).toContain("map-route-line");
  });

  it("builds multi-page Channel Listing & Pocket Reference documents with exact Page X of Y footers and standalone print HTML", () => {
    const pp = loadPrintPreviewInSandbox();
    const channels = makeSampleChannels(60);
    const report = {
      name: "Tyler to Dallas",
      mode: "ROUTE_CORRIDOR",
      scope_label: "All Channels (60)",
      radio: "Baofeng 5RM",
      radio_id: "baofeng_5rm",
      operator: "W5CDN",
      generated_at: "2026-12-29T16:00:00Z",
      coverage: "Tyler, TX -> Dallas, TX",
      channels,
    };
    const mapData = {
      route_coords: [
        [32.35, -95.3],
        [33.1, -96.2],
      ],
      waypoints: [
        { lat: 32.35, lon: -95.3, name: "Tyler, TX" },
        { lat: 33.1, lon: -96.2, name: "Dallas, TX" },
      ],
      channels,
    };

    // Full listing with Coverage Map: Page 1 = Map, Pages 2..N = channel tables, every page has Page X of N
    const withMap = pp.buildReportPrintDocument(report, mapData, {
      view: "full",
      includeMap: true,
      orientation: "landscape",
      pageSize: "Letter",
      density: "standard",
    });
    expect(withMap.hasMapPage).toBe(true);
    expect(withMap.pageCount).toBeGreaterThanOrEqual(4);
    for (let p = 1; p <= withMap.pageCount; p += 1) {
      expect(withMap.previewHtml).toContain(`Page ${p} of ${withMap.pageCount}`);
    }
    expect(withMap.standaloneHtml).toContain("<!DOCTYPE html>");
    expect(withMap.standaloneHtml).toContain("size: letter landscape;");
    expect(withMap.standaloneHtml).toContain("print-coverage-svg");

    // Full listing without map: 1 fewer page, no SVG map, still numbered Page 1 of M..Page M of M
    const withoutMap = pp.buildReportPrintDocument(report, mapData, {
      view: "full",
      includeMap: false,
      orientation: "portrait",
      pageSize: "A4",
      density: "compact",
    });
    expect(withoutMap.hasMapPage).toBe(false);
    expect(withoutMap.pageCount).toBeGreaterThanOrEqual(2);
    expect(withoutMap.previewHtml).not.toContain("print-coverage-svg");
    expect(withoutMap.standaloneHtml).toContain("size: A4 portrait;");
    for (let p = 1; p <= withoutMap.pageCount; p += 1) {
      expect(withoutMap.previewHtml).toContain(`Page ${p} of ${withoutMap.pageCount}`);
    }

    // Pocket Reference Card multi-page pagination
    const pocketDoc = pp.buildReportPrintDocument(report, mapData, {
      view: "pocket",
      orientation: "portrait",
      pageSize: "Letter",
      density: "standard",
    });
    expect(pocketDoc.hasMapPage).toBe(false);
    expect(pocketDoc.pageCount).toBe(2);
    expect(pocketDoc.previewHtml).toContain("Page 1 of 2");
    expect(pocketDoc.previewHtml).toContain("Page 2 of 2");

    // Suite-portable generic multi-page document builder (e.g. Net Logger / NTS)
    const genericDoc = pp.buildGenericPaginatedDocument({
      title: "W5CDN Net Log — ICS-214",
      orientation: "portrait",
      pageSize: "Letter",
      pages: [
        { headerHtml: "<h2>ICS-214 Page 1</h2>", bodyHtml: "<p>Check-ins 1-30</p>" },
        { headerHtml: "<h2>ICS-214 Page 2</h2>", bodyHtml: "<p>Check-ins 31-52</p>" },
      ],
    });
    expect(genericDoc.pageCount).toBe(2);
    expect(genericDoc.previewHtml).toContain("Page 1 of 2");
    expect(genericDoc.previewHtml).toContain("Page 2 of 2");
  });
});
