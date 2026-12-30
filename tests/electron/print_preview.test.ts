/**
 * @file tests/electron/print_preview.test.ts — Automated tests for multi-page Print Preview, Page X of Y pagination, and vector SVG Route & Repeater Coverage Map.
 * @project W5CDN RadioPlanner (w5cdn-radio-planner)
 * @author Eden Blackfoot-Hare (Eden Hare), W5CDN
 * @copyright Copyright (C) 2026 Eden Blackfoot-Hare (Eden Hare), W5CDN. All rights reserved.
 * @license GPL-3.0-only
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { resolveStaticDir } from "../../src/electron/main/paths";
import { ApiRouter } from "../../src/electron/main/router";
import { WebWorkspace } from "../../src/electron/main/workspace";

interface PrintPreviewGlobal {
  REPEATER_RING_PALETTE: string[];
  BAND_RING_COLORS: Record<string, string>;
  haversineMiles: (lat1: number, lon1: number, lat2: number, lon2: number) => number;
  paginateItems: <T>(items: T[], rowsPerPage: number, firstPageRows?: number) => T[][];
  computeRowsPerPage: (opts?: Record<string, unknown>) => { perPage: number; firstPage: number };
  computeStripMapMaxRows: (opts?: Record<string, unknown>) => number;
  computeRouteSegments: (
    mapData: Record<string, unknown> | null,
    channels: Array<Record<string, unknown>>,
    opts?: Record<string, unknown>,
  ) => Array<{
    index: number;
    totalSegments: number;
    title: string;
    shortLabel: string;
    startMile: number;
    endMile: number;
    spanMiles?: number;
    autoReduced?: boolean;
    route_coords: number[][];
    channels: Array<Record<string, unknown>>;
  }>;
  buildCoverageMapSvg: (
    mapData: Record<string, unknown>,
    channels: Array<Record<string, unknown>>,
    opts?: Record<string, unknown>,
  ) => {
    hasGeo: boolean;
    siteCount: number;
    tileCount?: number;
    zoom?: number;
    svgHtml: string;
    legendHtml: string;
    ringSummary: string;
  };
  buildReportPrintDocument: (
    report: Record<string, unknown>,
    mapData: Record<string, unknown> | null,
    opts?: Record<string, unknown>,
  ) => {
    pageCount: number;
    hasMapPage: boolean;
    segmentCount?: number;
    totalSegments?: number;
    autoReducedCount?: number;
    maxRowsPerSegment?: number;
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
    expect((res.tileCount || 0)).toBeGreaterThanOrEqual(2);
    expect(res.svgHtml).toContain("print-coverage-svg");
    expect(res.svgHtml).toContain("map-osm-tile");
    expect(res.svgHtml).toContain("/api/map/tile/");
    expect(res.svgHtml).toContain("© OpenStreetMap contributors");
    expect(res.svgHtml).toContain("map-route-line");

    const noBasemapRes = pp.buildCoverageMapSvg(mapData, channels, { showBasemap: false });
    expect(noBasemapRes.tileCount).toBe(0);
    expect(noBasemapRes.svgHtml).not.toContain("map-osm-tile");
    expect(noBasemapRes.svgHtml).not.toContain("© OpenStreetMap contributors");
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

  it("slices routes into selectable distance or waypoint-leg segments and builds side-by-side Route Strip Map documents", () => {
    const pp = loadPrintPreviewInSandbox();
    // ~415-mile northeast route (roughly Tyler TX -> Little Rock AR -> Memphis TN)
    const routeCoords = [
      [32.35, -95.3],
      [33.42, -94.04],
      [34.74, -92.29],
      [35.15, -90.05],
    ];
    const waypoints = [
      { lat: 32.35, lon: -95.3, name: "Tyler, TX" },
      { lat: 34.74, lon: -92.29, name: "Little Rock, AR" },
      { lat: 35.15, lon: -90.05, name: "Memphis, TN" },
    ];
    const channels = [
      { number: 1, name: "Tyler 7.20", callsign: "W5ETX", rxFreq: 147.2, txFreq: 147.8, offset: 0.6, offsetDir: "+", mode: "FM", band: "2m", toneMode: "Tone", ctcss: "136.5", city: "Tyler", state: "TX", lat: 32.36, lon: -95.28 },
      { number: 2, name: "Texarkana", callsign: "W5TXK", rxFreq: 146.94, txFreq: 146.34, offset: 0.6, offsetDir: "-", mode: "FM", band: "2m", toneMode: "Tone", ctcss: "110.9", city: "Texarkana", state: "TX", lat: 33.43, lon: -94.05 },
      { number: 3, name: "LitRock 444", callsign: "W5DI", rxFreq: 444.2, txFreq: 449.2, offset: 5.0, offsetDir: "+", mode: "FM", band: "70cm", toneMode: "Tone", ctcss: "114.8", city: "Little Rock", state: "AR", lat: 34.75, lon: -92.3 },
      { number: 4, name: "Memphis 2m", callsign: "W4BS", rxFreq: 146.82, txFreq: 146.22, offset: 0.6, offsetDir: "-", mode: "FM", band: "2m", toneMode: "Tone", ctcss: "107.2", city: "Memphis", state: "TN", lat: 35.14, lon: -90.04 },
    ];
    const mapData = { route_coords: routeCoords, waypoints, channels };
    const report = {
      name: "Tyler to Memphis",
      mode: "ROUTE_CORRIDOR",
      scope_label: "All Channels (4)",
      radio: "Baofeng 5RM",
      radio_id: "baofeng_5rm",
      operator: "W5CDN",
      generated_at: "2026-12-29T18:00:00Z",
      channels,
    };

    // Distance split (150 mi chunks) -> 3 segments covering ~360-400 mi
    const distSegs = pp.computeRouteSegments(mapData, channels, { splitMode: "150", distanceUnit: "MILES" });
    expect(distSegs.length).toBeGreaterThanOrEqual(2);
    expect(distSegs[0].route_coords.length).toBeGreaterThanOrEqual(2);
    expect(distSegs[0].channels.some((c) => c.number === 1)).toBe(true);
    expect(distSegs[distSegs.length - 1].channels.some((c) => c.number === 4)).toBe(true);

    // Waypoint legs split -> 2 named legs (Tyler -> Little Rock, Little Rock -> Memphis)
    const legSegs = pp.computeRouteSegments(mapData, channels, { splitMode: "legs", distanceUnit: "MILES" });
    expect(legSegs).toHaveLength(2);
    expect(legSegs[0].title).toContain("Tyler");
    expect(legSegs[0].title).toContain("Little Rock");
    expect(legSegs[1].title).toContain("Little Rock");
    expect(legSegs[1].title).toContain("Memphis");

    // Overview split -> 1 segment containing all 4 repeaters
    const overviewSegs = pp.computeRouteSegments(mapData, channels, { splitMode: "overview" });
    expect(overviewSegs).toHaveLength(1);
    expect(overviewSegs[0].channels).toHaveLength(4);

    // Full Strip Map print document (all legs -> 2 pages, Map left + Channel # & Location right)
    const allLegsDoc = pp.buildReportPrintDocument(report, mapData, {
      view: "strip_map",
      splitMode: "legs",
      selectedSegment: "all",
      orientation: "landscape",
      pageSize: "Letter",
      showRangeRings: true,
      ringColorMode: "repeater",
    });
    expect(allLegsDoc.pageCount).toBe(2);
    expect(allLegsDoc.segmentCount).toBe(2);
    expect(allLegsDoc.previewHtml).toContain("strip-map-layout");
    expect(allLegsDoc.previewHtml).toContain("strip-map-svg-col");
    expect(allLegsDoc.previewHtml).toContain("strip-map-list-col");
    expect(allLegsDoc.previewHtml).toContain("strip-map-table");
    expect(allLegsDoc.previewHtml).toContain("map-range-ring");
    expect(allLegsDoc.previewHtml).toContain("Page 1 of 2");
    expect(allLegsDoc.previewHtml).toContain("Page 2 of 2");

    // Single user-selected segment -> 1 page only
    const singleSegDoc = pp.buildReportPrintDocument(report, mapData, {
      view: "strip_map",
      splitMode: "legs",
      selectedSegment: 1,
      orientation: "landscape",
      pageSize: "Letter",
    });
    expect(singleSegDoc.pageCount).toBe(1);
    expect(singleSegDoc.segmentCount).toBe(1);
    expect(singleSegDoc.previewHtml).toContain("Memphis");
    expect(singleSegDoc.previewHtml).toContain("Page 1 of 1");
  });

  it("automatically reduces Strip Map segment distances when repeaters would overflow a single printed page", () => {
    const pp = loadPrintPreviewInSandbox();
    // Build a straight ~300-mile north-south route (lat 32.0 -> 36.35 at lon -96.0, ~69 mi/deg)
    const routeCoords: number[][] = [];
    for (let i = 0; i <= 120; i += 1) {
      routeCoords.push([32.0 + (4.35 * i) / 120, -96.0]);
    }
    const waypoints = [
      { lat: 32.0, lon: -96.0, name: "South Metro, TX" },
      { lat: 34.175, lon: -96.0, name: "Midway, OK" },
      { lat: 36.35, lon: -96.0, name: "North End, KS" },
    ];

    // Pack 42 repeaters densely across the first ~145 miles (lat 32.02..34.10) + 6 sparse repeaters in miles 155..295
    const channels: Array<Record<string, unknown>> = [];
    for (let i = 1; i <= 42; i += 1) {
      const lat = 32.02 + (2.08 * (i - 1)) / 41;
      channels.push({
        number: i,
        name: `Metro ${i}`,
        callsign: `W5M${String(i).padStart(2, "0")}`,
        rxFreq: 146.5 + i * 0.015,
        txFreq: 145.9 + i * 0.015,
        offset: 0.6,
        offsetDir: "-",
        mode: "FM",
        band: "2m",
        toneMode: "Tone",
        ctcss: "110.9",
        city: `MetroCity ${i}`,
        state: "TX",
        lat,
        lon: -96.0 + (i % 2 === 0 ? 0.02 : -0.02),
      });
    }
    for (let j = 1; j <= 6; j += 1) {
      const lat = 34.28 + (2.0 * (j - 1)) / 5;
      channels.push({
        number: 42 + j,
        name: `Rural ${j}`,
        callsign: `W5R${j}`,
        rxFreq: 444.0 + j * 0.05,
        txFreq: 449.0 + j * 0.05,
        offset: 5.0,
        offsetDir: "+",
        mode: "FM",
        band: "70cm",
        toneMode: "Tone",
        ctcss: "136.5",
        city: `RuralTown ${j}`,
        state: "OK",
        lat,
        lon: -96.0,
      });
    }

    const mapData = { route_coords: routeCoords, waypoints, channels };
    const report = {
      name: "Dense Corridor Auto-Fit",
      mode: "ROUTE_CORRIDOR",
      scope_label: "All Channels (48)",
      radio: "AnyTone AT-D890UV",
      radio_id: "anytone_atd890uv",
      operator: "W5CDN",
      generated_at: "2026-12-30T14:00:00Z",
      channels,
    };

    // 1. Landscape Letter Standard (max 15 rows/page) with 150-mi split:
    //    Dense 0-150 mi segment is automatically reduced into shorter sub-segments so EVERY segment fits on 1 page.
    const maxLand = pp.computeStripMapMaxRows({ orientation: "landscape", pageSize: "Letter", density: "standard" });
    expect(maxLand).toBe(15);
    const segsLand = pp.computeRouteSegments(mapData, channels, {
      splitMode: "150",
      orientation: "landscape",
      pageSize: "Letter",
      density: "standard",
      maxRowsPerSegment: maxLand,
    });
    expect(segsLand.length).toBeGreaterThanOrEqual(4);
    for (const seg of segsLand) {
      expect(seg.channels.length).toBeLessThanOrEqual(maxLand);
    }
    // Dense sub-segments were reduced (< 150 mi) and flagged autoReduced; sparse trailing rural segment stayed ~150 mi intact
    expect(segsLand.some((s) => s.autoReduced && (s.spanMiles || 0) < 100)).toBe(true);
    expect(segsLand[segsLand.length - 1].autoReduced).toBe(false);
    // Every single repeater on the route is covered with zero dropped channels
    const coveredNums = new Set(segsLand.flatMap((s) => s.channels.map((c) => Number(c.number))));
    expect(coveredNums.size).toBe(48);

    const landDoc = pp.buildReportPrintDocument(report, mapData, {
      view: "strip_map",
      splitMode: "150",
      selectedSegment: "all",
      orientation: "landscape",
      pageSize: "Letter",
      density: "standard",
    });
    expect(landDoc.pageCount).toBe(landDoc.segmentCount);
    expect(landDoc.previewHtml).not.toContain("print-sheet-strip-cont");
    expect((landDoc.autoReducedCount || 0)).toBeGreaterThanOrEqual(2);
    expect(landDoc.previewHtml).toContain("auto-fit to 1 page");

    // 2. Portrait Letter Standard (max 12 rows/page) reduces distances even further so portrait ALSO fits 1 page/segment
    const portDoc = pp.buildReportPrintDocument(report, mapData, {
      view: "strip_map",
      splitMode: "150",
      selectedSegment: "all",
      orientation: "portrait",
      pageSize: "Letter",
      density: "standard",
    });
    expect(portDoc.pageCount).toBe(portDoc.segmentCount);
    expect(portDoc.segmentCount).toBeGreaterThan(landDoc.segmentCount || 0);
    expect(portDoc.previewHtml).not.toContain("print-sheet-strip-cont");

    // 3. Waypoint Legs mode labels auto-split dense legs as Part 1/N .. Part N/N
    const legSegs = pp.computeRouteSegments(mapData, channels, {
      splitMode: "legs",
      orientation: "landscape",
      pageSize: "Letter",
      density: "standard",
    });
    expect(legSegs.some((s) => s.title.includes("(Part 1/"))).toBe(true);
    for (const seg of legSegs) {
      expect(seg.channels.length).toBeLessThanOrEqual(maxLand);
    }

    // 4. Co-located tower edge case (25 channels on identical lat/lon) terminates cleanly and drops zero channels
    const colocated = Array.from({ length: 25 }, (_, i) => ({
      number: i + 1,
      name: `TowerTG ${i + 1}`,
      callsign: "W5TWR",
      rxFreq: 444.5,
      txFreq: 449.5,
      offset: 5.0,
      offsetDir: "+",
      mode: "DMR",
      band: "70cm",
      colorCode: 1,
      timeSlot: 1,
      city: "Downtown",
      state: "TX",
      lat: 33.0,
      lon: -96.0,
    }));
    const colocatedDoc = pp.buildReportPrintDocument(
      { ...report, channels: colocated },
      { route_coords: routeCoords, waypoints, channels: colocated },
      { view: "strip_map", splitMode: "150", orientation: "landscape", pageSize: "Letter", density: "standard" },
    );
    expect(colocatedDoc.pageCount).toBeGreaterThanOrEqual(2);
    expect(colocatedDoc.previewHtml).toContain("TowerTG 1");
    expect(colocatedDoc.previewHtml).toContain("TowerTG 25");

    // 5. Full A4 vs. Letter & Density row-budget matrix + ultra-dense <10 mi sub-segments (miles & km precision)
    expect(pp.computeStripMapMaxRows({ orientation: "landscape", pageSize: "Letter", density: "compact" })).toBe(19);
    expect(pp.computeStripMapMaxRows({ orientation: "landscape", pageSize: "Letter", density: "standard" })).toBe(15);
    expect(pp.computeStripMapMaxRows({ orientation: "landscape", pageSize: "Letter", density: "large" })).toBe(11);
    expect(pp.computeStripMapMaxRows({ orientation: "landscape", pageSize: "A4", density: "standard" })).toBe(14);
    expect(pp.computeStripMapMaxRows({ orientation: "portrait", pageSize: "Letter", density: "standard" })).toBe(11);
    expect(pp.computeStripMapMaxRows({ orientation: "portrait", pageSize: "A4", density: "standard" })).toBe(13);
    expect(pp.computeStripMapMaxRows({ orientation: "portrait", pageSize: "Letter", density: "large" })).toBe(8);

    // 12-mile dense urban route with 30 repeaters -> sub-10-mile segments use 1-decimal precision (no colliding rounded labels)
    const shortRoute: number[][] = [];
    for (let i = 0; i <= 40; i += 1) {
      shortRoute.push([32.7 + (0.174 * i) / 40, -96.8]);
    }
    const shortChannels = Array.from({ length: 30 }, (_, i) => ({
      number: i + 1,
      name: `DFW ${i + 1}`,
      callsign: `W5D${String(i + 1).padStart(2, "0")}`,
      rxFreq: 444.0 + i * 0.025,
      txFreq: 449.0 + i * 0.025,
      offset: 5.0,
      offsetDir: "+",
      mode: "FM",
      band: "70cm",
      toneMode: "Tone",
      ctcss: "110.9",
      city: `Dallas ${i + 1}`,
      state: "TX",
      lat: 32.702 + (0.17 * i) / 29,
      lon: -96.8,
    }));
    const shortMap = {
      route_coords: shortRoute,
      waypoints: [
        { lat: 32.7, lon: -96.8, name: "South Dallas, TX" },
        { lat: 32.874, lon: -96.8, name: "North Dallas, TX" },
      ],
      channels: shortChannels,
    };

    const a4LandDoc = pp.buildReportPrintDocument(
      { ...report, channels: shortChannels },
      shortMap,
      {
        view: "strip_map",
        splitMode: "50",
        orientation: "landscape",
        pageSize: "A4",
        density: "standard",
        distanceUnit: "MILES",
      },
    );
    expect(a4LandDoc.pageCount).toBe(a4LandDoc.segmentCount);
    expect(a4LandDoc.previewHtml).not.toContain("print-sheet-strip-cont");
    expect((a4LandDoc.autoReducedCount || 0)).toBeGreaterThanOrEqual(2);

    const kmSegs = pp.computeRouteSegments(shortMap, shortChannels, {
      splitMode: "50",
      orientation: "portrait",
      pageSize: "A4",
      density: "large",
      distanceUnit: "KILOMETERS",
    });
    expect(kmSegs.length).toBeGreaterThanOrEqual(3);
    const kmTitles = kmSegs.map((s) => s.title);
    expect(new Set(kmTitles).size).toBe(kmSegs.length);
    expect(kmSegs.every((s) => s.title.includes(" km"))).toBe(true);
    // Confirm start and end labels on each sub-10-mile segment never collide identically
    for (const seg of kmSegs) {
      const m = seg.title.match(/\(([^–]+)–([^)]+)\)/);
      expect(m).not.toBeNull();
      expect(m![1].trim()).not.toBe(m![2].trim());
    }

    // 6. East-west route segments with identical latitude bounds must generate strictly unique clipPath IDs
    //    and always render both the active segment route line and full-route context line (plus waypoint fallback).
    const ewRoute = Array.from({ length: 60 }, (_, i) => [32.5, -97.0 + (6.0 * i) / 59]);
    const ewChannels = Array.from({ length: 8 }, (_, i) => ({
      number: i + 1,
      name: `I20 ${i + 1}`,
      callsign: `W5EW${i + 1}`,
      rxFreq: 146.7 + i * 0.02,
      txFreq: 146.1 + i * 0.02,
      offset: 0.6,
      offsetDir: "-",
      mode: "FM",
      band: "2m",
      city: `City ${i + 1}`,
      state: "TX",
      lat: 32.5,
      lon: -96.8 + (5.6 * i) / 7,
    }));
    const ewDoc = pp.buildReportPrintDocument(
      { ...report, channels: ewChannels },
      { route_coords: ewRoute, waypoints: [{ lat: 32.5, lon: -97.0, name: "West" }, { lat: 32.5, lon: -91.0, name: "East" }], channels: ewChannels },
      { view: "strip_map", splitMode: "100", orientation: "landscape", pageSize: "Letter" },
    );
    const clipIds = [...ewDoc.previewHtml.matchAll(/<clipPath id="([^"]+)"/g)].map((m) => m[1]);
    expect(clipIds.length).toBeGreaterThanOrEqual(3);
    expect(new Set(clipIds).size).toBe(clipIds.length);
    const routeLines = [...ewDoc.previewHtml.matchAll(/class="map-route-line"/g)];
    expect(routeLines.length).toBe(clipIds.length);
    expect(ewDoc.previewHtml).toContain('class="map-route-context"');

    // Waypoint-only fallback (when route_coords is empty) still renders a route polyline
    const wpFallback = pp.buildCoverageMapSvg(
      {
        route_coords: [],
        waypoints: [
          { lat: 32.35, lon: -95.3, name: "Tyler, TX" },
          { lat: 32.78, lon: -96.8, name: "Dallas, TX" },
        ],
        channels: ewChannels.slice(0, 2),
      },
      ewChannels.slice(0, 2),
      { showBasemap: false },
    );
    expect(wpFallback.svgHtml).toContain('class="map-route-line"');
  });

  it("proxies, disk-caches, and validates OpenStreetMap tiles via GET /api/map/tile/:z/:x/:y.png", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp_osm_tiles_"));
    const fakePng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC",
      "base64",
    );
    try {
      const wsOnline = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: false });
      const routerOnline = new ApiRouter(wsOnline, "0.8.9");
      let fetchCalls = 0;
      let seenUa = "";
      routerOnline.tileFetchFn = async (input: string | URL | Request, init?: RequestInit) => {
        fetchCalls += 1;
        seenUa = String((init?.headers as Record<string, string> | undefined)?.["User-Agent"] || "");
        expect(String(input)).toBe("https://tile.openstreetmap.org/8/60/103.png");
        return new Response(new Uint8Array(fakePng), { status: 200, headers: { "Content-Type": "image/png" } });
      };

      // 1st request fetches from OSM and caches on disk
      const r1 = await routerOnline.handle({
        method: "GET",
        pathname: "/api/map/tile/8/60/103.png",
        query: new URLSearchParams(),
      });
      expect(r1.status).toBe(200);
      expect(r1.headers["Content-Type"]).toBe("image/png");
      expect(Buffer.isBuffer(r1.body) && r1.body.equals(fakePng)).toBe(true);
      expect(fetchCalls).toBe(1);
      expect(seenUa).toContain("W5CDN-RadioPlanner/");

      // 2nd request hits local disk cache without re-fetching OSM
      const r2 = await routerOnline.handle({
        method: "GET",
        pathname: "/api/map/tile/8/60/103.png",
        query: new URLSearchParams(),
      });
      expect(r2.status).toBe(200);
      expect(Buffer.isBuffer(r2.body) && r2.body.equals(fakePng)).toBe(true);
      expect(fetchCalls).toBe(1);

      // Invalid tile coordinates return 400
      const rBad = await routerOnline.handle({
        method: "GET",
        pathname: "/api/map/tile/2/99/99.png",
        query: new URLSearchParams(),
      });
      expect(rBad.status).toBe(400);

      // Offline mode gracefully returns a valid PNG fallback with 200 OK
      const wsOffline = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const routerOffline = new ApiRouter(wsOffline, "0.8.9");
      const rOff = await routerOffline.handle({
        method: "GET",
        pathname: "/api/map/tile/7/30/51.png",
        query: new URLSearchParams(),
      });
      expect(rOff.status).toBe(200);
      expect(rOff.headers["Content-Type"]).toBe("image/png");
      expect(Buffer.isBuffer(rOff.body) && rOff.body[0] === 0x89 && rOff.body[1] === 0x50).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
