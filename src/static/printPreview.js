/**
 * @file src/static/printPreview.js — Reusable multi-page Print Preview, vector Coverage Map SVG, and PDF export engine for the W5CDN Amateur Radio Desktop Suite.
 * @project W5CDN RadioPlanner (w5cdn-radio-planner)
 * @author Eden Blackfoot-Hare (Eden Hare), W5CDN
 * @copyright Copyright (C) 2026 Eden Blackfoot-Hare (Eden Hare), W5CDN. All rights reserved.
 * @license GPL-3.0-only
 *
 * Provides:
 *   - Deterministic multi-page sheet pagination with repeating table headers and exact "Page X of Y" footers
 *   - Pure offline vector SVG Route & Repeater Coverage Map with distinct-color repeater range rings, waypoints, scale bar & legend
 *   - Interactive WYSIWYG Print Preview modal (Orientation, Paper Size, Density, Zoom, Map & Range Ring options)
 *   - Native Electron offscreen Print & Save-as-PDF integration with clean browser window.print() fallback
 *
 * Designed to be drop-in portable across W5CDN Suite apps (RadioPlanner, Net Logger, NTS).
 */
(function (global) {
  "use strict";

  const REPEATER_RING_PALETTE = [
    "#0284c7", // Sky Blue
    "#dc2626", // Crimson
    "#16a34a", // Emerald
    "#9333ea", // Purple
    "#ea580c", // Orange
    "#0d9488", // Teal
    "#ca8a04", // Amber Gold
    "#db2777", // Magenta
    "#2563eb", // Cobalt
    "#65a30d", // Olive Lime
    "#7c3aed", // Violet
    "#0891b2", // Cyan
  ];

  const BAND_RING_COLORS = {
    "10m": "#ea580c",
    "6m": "#db2777",
    "2m": "#16a34a",
    "1.25m": "#0d9488",
    "70cm": "#0284c7",
    "23cm": "#7c3aed",
    GMRS: "#ca8a04",
    Airband: "#9333ea",
    WX: "#dc2626",
  };

  const DEFAULT_BAND_RANGE_MILES = {
    "10m": 30,
    "6m": 28,
    "2m": 25,
    "1.25m": 20,
    "70cm": 18,
    "23cm": 12,
    GMRS: 20,
    Airband: 30,
    WX: 40,
  };

  function escHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * Splits an array of items into deterministic page chunks.
   * Supports an optional smaller first-page capacity (e.g. when Page 1 includes a larger header block).
   */
  function paginateItems(items, rowsPerPage, firstPageRows) {
    const list = Array.isArray(items) ? items : [];
    const perPage = Math.max(1, Math.round(Number(rowsPerPage) || 25));
    const firstCap = Math.max(1, Math.round(Number(firstPageRows) || perPage));
    if (list.length === 0) return [[]];
    const pages = [];
    let idx = 0;
    while (idx < list.length) {
      const cap = pages.length === 0 ? firstCap : perPage;
      pages.push(list.slice(idx, idx + cap));
      idx += cap;
    }
    return pages;
  }

  function computeRowsPerPage(opts) {
    const view = opts?.view === "pocket" ? "pocket" : "full";
    const orientation = opts?.orientation === "portrait" ? "portrait" : "landscape";
    const pageSize = opts?.pageSize === "A4" ? "A4" : "Letter";
    const density = opts?.density === "compact" ? "compact" : opts?.density === "large" ? "large" : "standard";
    const a4Bonus = pageSize === "A4" ? (orientation === "portrait" ? 3 : 1) : 0;

    if (view === "pocket") {
      const base = density === "compact" ? 42 : density === "large" ? 26 : 34;
      return { perPage: base + a4Bonus, firstPage: Math.max(12, base + a4Bonus - 2) };
    }
    if (orientation === "portrait") {
      const base = density === "compact" ? 44 : density === "large" ? 26 : 35;
      return { perPage: base + a4Bonus, firstPage: Math.max(14, base + a4Bonus - 3) };
    }
    const base = density === "compact" ? 30 : density === "large" ? 18 : 24;
    return { perPage: base + a4Bonus, firstPage: Math.max(10, base + a4Bonus - 3) };
  }

  function resolveChannelBand(ch) {
    if (ch?.band) return String(ch.band);
    const f = Number(ch?.rxFreq || 0);
    if (f >= 28 && f <= 29.7) return "10m";
    if (f >= 50 && f <= 54) return "6m";
    if (f >= 108 && f <= 137) return "Airband";
    if (f >= 144 && f <= 148) return "2m";
    if (f >= 162 && f <= 163) return "WX";
    if (f >= 219 && f <= 225) return "1.25m";
    if (f >= 420 && f <= 450) return "70cm";
    if (f >= 462 && f <= 468) return "GMRS";
    if (f >= 1240 && f <= 1300) return "23cm";
    return "2m";
  }

  function resolveSiteRangeMiles(siteBand, ringRadiusOpt) {
    if (ringRadiusOpt !== undefined && ringRadiusOpt !== null && ringRadiusOpt !== "auto") {
      const num = Number(ringRadiusOpt);
      if (Number.isFinite(num) && num > 0) return Math.max(2, Math.min(120, num));
    }
    return DEFAULT_BAND_RANGE_MILES[siteBand] || 22;
  }

  function formatChannelRangeLabel(channels) {
    const nums = channels
      .map((c) => Number(c.number))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);
    if (nums.length === 0) return "";
    if (nums.length === 1) return String(nums[0]);
    const contiguous = nums.every((n, i) => i === 0 || n === nums[i - 1] + 1);
    if (contiguous && nums.length >= 3) return `${nums[0]}-${nums[nums.length - 1]}`;
    if (nums.length <= 3) return nums.join(",");
    return `${nums[0]}..${nums[nums.length - 1]}`;
  }

  function pickNiceScaleMiles(targetMiles) {
    const steps = [1, 2, 5, 10, 15, 20, 25, 50, 75, 100, 150, 200, 250, 500];
    for (const s of steps) {
      if (s >= targetMiles) return s;
    }
    return 500;
  }

  /**
   * Generates a crisp, 100% offline vector SVG Coverage Map showing:
   *  - Route polyline & waypoint stops (or proximity radius rings)
   *  - Numbered repeater pins matching channel numbers
   *  - True-scale repeater range rings in distinct per-repeater (or per-band) colors
   *  - Coordinate graticule, North arrow, scale bar, and color-coded repeater legend HTML
   */
  function buildCoverageMapSvg(mapData, channels, opts) {
    const md = mapData && typeof mapData === "object" ? mapData : {};
    const chList = Array.isArray(channels) ? channels : [];
    const ringColorMode = opts?.ringColorMode === "band" ? "band" : "repeater";
    const showRangeRings = opts?.showRangeRings !== false;
    const distanceUnit = String(opts?.distanceUnit || "MILES").toUpperCase() === "KILOMETERS" ? "KILOMETERS" : "MILES";
    const width = Number(opts?.width) || 960;
    const height = Number(opts?.height) || 440;
    const padX = 54;
    const padY = 34;

    // Build lookup of mapData.channels by slot number so report channels always inherit coordinates
    const mapCoordBySlot = new Map();
    if (Array.isArray(md.channels)) {
      for (const mc of md.channels) {
        if (mc && Number.isFinite(Number(mc.lat)) && Number.isFinite(Number(mc.lon))) {
          mapCoordBySlot.set(Number(mc.number), { lat: Number(mc.lat), lon: Number(mc.lon), band: mc.band });
        }
      }
    }

    // Group geolocated channels by repeater tower site
    const siteMap = new Map();
    for (const ch of chList) {
      let lat = ch?.lat !== null && ch?.lat !== undefined ? Number(ch.lat) : NaN;
      let lon = ch?.lon !== null && ch?.lon !== undefined ? Number(ch.lon) : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        const fb = mapCoordBySlot.get(Number(ch?.number));
        if (fb) {
          lat = fb.lat;
          lon = fb.lon;
        }
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (Math.abs(lat) < 0.001 && Math.abs(lon) < 0.001) continue;

      const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
      let site = siteMap.get(key);
      if (!site) {
        const band = resolveChannelBand(ch);
        site = {
          key,
          lat,
          lon,
          band,
          channels: [],
          callsign: String(ch.callsign || ch.name || "").trim(),
          city: String(ch.city || "").trim(),
          state: String(ch.state || "").trim(),
        };
        siteMap.set(key, site);
      }
      site.channels.push(ch);
      if (!site.callsign && ch.callsign) site.callsign = String(ch.callsign).trim();
    }

    const sites = Array.from(siteMap.values()).sort((a, b) => {
      const minA = Math.min(...a.channels.map((c) => Number(c.number) || 9999));
      const minB = Math.min(...b.channels.map((c) => Number(c.number) || 9999));
      return minA - minB;
    });

    sites.forEach((site, idx) => {
      site.index = idx;
      site.chBadge = formatChannelRangeLabel(site.channels);
      site.rangeMiles = resolveSiteRangeMiles(site.band, opts?.ringRadiusMiles);
      site.color =
        ringColorMode === "band"
          ? BAND_RING_COLORS[site.band] || REPEATER_RING_PALETTE[idx % REPEATER_RING_PALETTE.length]
          : REPEATER_RING_PALETTE[idx % REPEATER_RING_PALETTE.length];
    });

    const routeCoords = Array.isArray(md.route_coords)
      ? md.route_coords.filter((p) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
      : [];
    const waypoints = Array.isArray(md.waypoints)
      ? md.waypoints.filter((w) => w && Number.isFinite(Number(w.lat)) && Number.isFinite(Number(w.lon)))
      : [];
    const proxRings =
      Array.isArray(md.rings) && Array.isArray(md.center) && md.center.length >= 2
        ? md.rings
        : [];

    const hasGeo = sites.length > 0 || routeCoords.length >= 2 || waypoints.length > 0 || proxRings.length > 0;
    if (!hasGeo) {
      return {
        hasGeo: false,
        siteCount: 0,
        svgHtml: "",
        legendHtml: "",
        ringSummary: "",
      };
    }

    // Compute geographic bounds including range rings so rings are never clipped
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;

    const extend = (lat, lon, padMiles = 0) => {
      const cosL = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
      const dLat = padMiles / 69.0;
      const dLon = padMiles / (69.0 * cosL);
      if (lat - dLat < minLat) minLat = lat - dLat;
      if (lat + dLat > maxLat) maxLat = lat + dLat;
      if (lon - dLon < minLon) minLon = lon - dLon;
      if (lon + dLon > maxLon) maxLon = lon + dLon;
    };

    routeCoords.forEach(([lat, lon]) => extend(Number(lat), Number(lon), 6));
    waypoints.forEach((wp) => extend(Number(wp.lat), Number(wp.lon), 8));
    if (proxRings.length > 0 && md.center) {
      const maxRingMi = Math.max(...proxRings.map((r) => (typeof r === "object" ? Number(r.end_mi || 0) : Number(r || 0))));
      extend(Number(md.center[0]), Number(md.center[1]), Math.max(10, maxRingMi * 1.05));
    }
    sites.forEach((s) => extend(s.lat, s.lon, showRangeRings ? s.rangeMiles * 1.08 : 6));

    // Guard single-point degenerate bounds
    if (maxLat - minLat < 0.15) {
      minLat -= 0.15;
      maxLat += 0.15;
    }
    if (maxLon - minLon < 0.15) {
      minLon -= 0.15;
      maxLon += 0.15;
    }

    const midLat = (minLat + maxLat) / 2;
    const cosLat = Math.max(0.2, Math.cos((midLat * Math.PI) / 180));
    const spanMilesY = (maxLat - minLat) * 69.0;
    const spanMilesX = (maxLon - minLon) * 69.0 * cosLat;

    const plotW = width - padX * 2;
    const plotH = height - padY * 2;
    const pxPerMile = Math.min(plotW / Math.max(1, spanMilesX), plotH / Math.max(1, spanMilesY));

    const usedW = spanMilesX * pxPerMile;
    const usedH = spanMilesY * pxPerMile;
    const offsetX = padX + (plotW - usedW) / 2;
    const offsetY = padY + (plotH - usedH) / 2;

    const proj = (lat, lon) => ({
      x: offsetX + (lon - minLon) * 69.0 * cosLat * pxPerMile,
      y: offsetY + (maxLat - lat) * 69.0 * pxPerMile,
    });

    // Subtle coordinate grid lines (4 vertical, 3 horizontal)
    const gridParts = [];
    for (let i = 0; i <= 4; i += 1) {
      const lon = minLon + ((maxLon - minLon) * i) / 4;
      const x = proj(midLat, lon).x;
      gridParts.push(
        `<line x1="${x.toFixed(1)}" y1="${padY}" x2="${x.toFixed(1)}" y2="${height - padY}" stroke="#e2e8f0" stroke-width="1" />`
      );
      const lonLbl = `${Math.abs(lon).toFixed(2)}°${lon >= 0 ? "E" : "W"}`;
      gridParts.push(
        `<text x="${x.toFixed(1)}" y="${height - padY + 14}" text-anchor="middle" font-size="9.5" fill="#64748b" font-family="monospace">${lonLbl}</text>`
      );
    }
    for (let j = 0; j <= 3; j += 1) {
      const lat = minLat + ((maxLat - minLat) * j) / 3;
      const y = proj(lat, minLon).y;
      gridParts.push(
        `<line x1="${padX}" y1="${y.toFixed(1)}" x2="${width - padX}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />`
      );
      const latLbl = `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? "N" : "S"}`;
      gridParts.push(
        `<text x="${padX - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="monospace">${latLbl}</text>`
      );
    }

    // Proximity search rings (if present)
    const proxRingParts = [];
    if (proxRings.length > 0 && md.center) {
      const cPt = proj(Number(md.center[0]), Number(md.center[1]));
      for (const rObj of [...proxRings].reverse()) {
        const rMi = typeof rObj === "object" ? Number(rObj.end_mi || 0) : Number(rObj || 0);
        if (!Number.isFinite(rMi) || rMi <= 0) continue;
        const rPx = rMi * pxPerMile;
        const rCol = (typeof rObj === "object" && rObj.color) || "#475569";
        proxRingParts.push(
          `<circle cx="${cPt.x.toFixed(1)}" cy="${cPt.y.toFixed(1)}" r="${rPx.toFixed(1)}" fill="${escHtml(rCol)}" fill-opacity="0.04" stroke="${escHtml(rCol)}" stroke-width="1.5" stroke-dasharray="8 4" />`
        );
        const rLbl = distanceUnit === "KILOMETERS" ? `${Math.round(rMi * 1.60934)} km` : `${Math.round(rMi)} mi`;
        proxRingParts.push(
          `<text x="${cPt.x.toFixed(1)}" y="${(cPt.y - rPx + 12).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#475569" font-family="sans-serif">${escHtml(rLbl)}</text>`
        );
      }
    }

    // Repeater range rings in distinct colors
    const rangeRingParts = [];
    if (showRangeRings) {
      for (const site of sites) {
        const pt = proj(site.lat, site.lon);
        const rPx = Math.max(8, site.rangeMiles * pxPerMile);
        rangeRingParts.push(
          `<circle class="map-range-ring" data-site-ch="${escHtml(site.chBadge)}" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${rPx.toFixed(1)}" fill="${site.color}" fill-opacity="0.09" stroke="${site.color}" stroke-width="2" stroke-dasharray="6 3" />`
        );
      }
    }

    // Route polyline with high-contrast halo casing
    const routeParts = [];
    if (routeCoords.length >= 2) {
      // Decimate very dense polylines gently for crisp lightweight SVG
      const maxPts = 260;
      const step = routeCoords.length > maxPts ? Math.ceil(routeCoords.length / maxPts) : 1;
      const pts = [];
      for (let i = 0; i < routeCoords.length; i += step) {
        const p = proj(Number(routeCoords[i][0]), Number(routeCoords[i][1]));
        pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
      }
      const lastCoord = routeCoords[routeCoords.length - 1];
      const lastPt = proj(Number(lastCoord[0]), Number(lastCoord[1]));
      pts.push(`${lastPt.x.toFixed(1)},${lastPt.y.toFixed(1)}`);
      const ptsStr = pts.join(" ");
      routeParts.push(
        `<polyline class="map-route-halo" points="${ptsStr}" fill="none" stroke="#ffffff" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" />`
      );
      routeParts.push(
        `<polyline class="map-route-line" points="${ptsStr}" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />`
      );
    }

    // Waypoint / Stop markers
    const wpParts = [];
    waypoints.forEach((wp, idx) => {
      const pt = proj(Number(wp.lat), Number(wp.lon));
      const shortName = String(wp.name || `Stop ${idx + 1}`).split(",")[0].slice(0, 22);
      const roleTag = idx === 0 ? "START" : idx === waypoints.length - 1 ? "END" : `S${idx + 1}`;
      wpParts.push(
        `<g class="map-waypoint">
          <polygon points="${pt.x.toFixed(1)},${(pt.y - 7).toFixed(1)} ${(pt.x + 7).toFixed(1)},${pt.y.toFixed(1)} ${pt.x.toFixed(1)},${(pt.y + 7).toFixed(1)} ${(pt.x - 7).toFixed(1)},${pt.y.toFixed(1)}" fill="#f59e0b" stroke="#0f172a" stroke-width="1.8" />
          <text x="${(pt.x + 10).toFixed(1)}" y="${(pt.y - 5).toFixed(1)}" font-size="10.5" font-weight="700" fill="#0f172a" stroke="#ffffff" stroke-width="3" paint-order="stroke" font-family="sans-serif">${escHtml(roleTag)}: ${escHtml(shortName)}</text>
        </g>`
      );
    });

    // Repeater site pins & numbered badges
    const markerParts = [];
    sites.forEach((site) => {
      const pt = proj(site.lat, site.lon);
      const badgeText = site.chBadge.length > 4 ? `${site.channels[0].number}+` : site.chBadge;
      const pinRadius = badgeText.length >= 3 ? 10.5 : 8.5;
      const labelMain = site.callsign || site.channels[0]?.name || `#${site.chBadge}`;
      markerParts.push(
        `<g class="map-repeater-pin" data-site-ch="${escHtml(site.chBadge)}">
          <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${pinRadius}" fill="${site.color}" stroke="#ffffff" stroke-width="2" />
          <text x="${pt.x.toFixed(1)}" y="${(pt.y + 3.2).toFixed(1)}" text-anchor="middle" font-size="${badgeText.length >= 3 ? "8" : "9"}" font-weight="700" fill="#ffffff" font-family="sans-serif">${escHtml(badgeText)}</text>
          <text x="${(pt.x + pinRadius + 3).toFixed(1)}" y="${(pt.y + 3.5).toFixed(1)}" font-size="9.5" font-weight="700" fill="#0f172a" stroke="#ffffff" stroke-width="2.8" paint-order="stroke" font-family="monospace">${escHtml(labelMain)}</text>
        </g>`
      );
    });

    // Calibrated Scale Bar (bottom-left inside map plot)
    const targetScalePx = 120;
    const rawScaleMiles = targetScalePx / Math.max(0.001, pxPerMile);
    const scaleMiles = pickNiceScaleMiles(rawScaleMiles);
    const scalePx = Math.max(36, Math.min(200, scaleMiles * pxPerMile));
    const scaleLabel =
      distanceUnit === "KILOMETERS"
        ? `${Math.round(scaleMiles * 1.60934)} km`
        : `${scaleMiles} mi`;
    const sbX = padX + 12;
    const sbY = height - padY - 14;
    const scaleBarSvg = `
      <g class="map-scale-bar">
        <rect x="${sbX - 6}" y="${sbY - 16}" width="${(scalePx + 14).toFixed(1)}" height="24" rx="4" fill="#ffffff" fill-opacity="0.9" stroke="#cbd5e1" stroke-width="1" />
        <line x1="${sbX}" y1="${sbY}" x2="${(sbX + scalePx).toFixed(1)}" y2="${sbY}" stroke="#0f172a" stroke-width="2.5" />
        <line x1="${sbX}" y1="${sbY - 4}" x2="${sbX}" y2="${sbY + 4}" stroke="#0f172a" stroke-width="2" />
        <line x1="${(sbX + scalePx).toFixed(1)}" y1="${sbY - 4}" x2="${(sbX + scalePx).toFixed(1)}" y2="${sbY + 4}" stroke="#0f172a" stroke-width="2" />
        <text x="${(sbX + scalePx / 2).toFixed(1)}" y="${sbY - 5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#0f172a" font-family="sans-serif">${escHtml(scaleLabel)}</text>
      </g>`;

    // North Arrow (top-right inside map plot)
    const naX = width - padX - 24;
    const naY = padY + 28;
    const northArrowSvg = `
      <g class="map-north-arrow">
        <circle cx="${naX}" cy="${naY}" r="16" fill="#ffffff" fill-opacity="0.9" stroke="#cbd5e1" stroke-width="1" />
        <polygon points="${naX},${naY - 11} ${naX + 5},${naY + 4} ${naX},${naY + 1} ${naX - 5},${naY + 4}" fill="#0f172a" />
        <text x="${naX}" y="${naY + 13}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#0f172a" font-family="sans-serif">N</text>
      </g>`;

    const clipId = `mapClip_${width}_${height}`;
    const svgHtml = `
      <svg class="print-coverage-svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Route and Repeater Coverage Map">
        <defs>
          <clipPath id="${clipId}">
            <rect x="${padX}" y="${padY}" width="${plotW}" height="${plotH}" />
          </clipPath>
        </defs>
        <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />
        <rect x="${padX}" y="${padY}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.2" />
        ${gridParts.join("")}
        <g clip-path="url(#${clipId})">
          ${proxRingParts.join("")}
          ${rangeRingParts.join("")}
          ${routeParts.join("")}
          ${wpParts.join("")}
          ${markerParts.join("")}
        </g>
        ${scaleBarSvg}
        ${northArrowSvg}
      </svg>`;

    // Build color-coded repeater legend matching the range rings on the map
    const maxLegendItems = 24;
    const shownSites = sites.slice(0, maxLegendItems);
    const legendRows = shownSites
      .map((s) => {
        const freq = s.channels[0] ? `${Number(s.channels[0].rxFreq).toFixed(3)} MHz` : "";
        const loc = s.city && s.state ? `${s.city}, ${s.state}` : s.city || "";
        const rngTxt =
          distanceUnit === "KILOMETERS"
            ? `${Math.round(s.rangeMiles * 1.60934)} km`
            : `${Math.round(s.rangeMiles)} mi`;
        return `
          <div class="print-map-legend-item">
            <span class="print-map-swatch" style="background:${s.color}; border-color:${s.color};"></span>
            <span class="mono"><strong>#${escHtml(s.chBadge)}</strong> ${escHtml(s.callsign || s.channels[0]?.name || "")}</span>
            <span class="print-map-legend-meta mono">${escHtml(freq)} · ${escHtml(s.band)}${showRangeRings ? ` · ${escHtml(rngTxt)} ring` : ""}${loc ? ` · ${escHtml(loc)}` : ""}</span>
          </div>`;
      })
      .join("");
    const overflowNote =
      sites.length > maxLegendItems
        ? `<div class="print-map-legend-note">+ ${sites.length - maxLegendItems} additional repeater site(s) plotted on map (see channel listing pages).</div>`
        : "";

    const ringSummary = showRangeRings
      ? `${sites.length} repeater site${sites.length === 1 ? "" : "s"} plotted with ${
          ringColorMode === "band" ? "band-colored" : "distinct-color"
        } range rings`
      : `${sites.length} repeater site${sites.length === 1 ? "" : "s"} plotted`;

    const legendHtml = `
      <div class="print-map-legend">
        <div class="print-map-legend-header">
          <strong>Map Legend</strong>
          <span>
            ${routeCoords.length >= 2 ? '<span class="print-legend-route-sample"></span> Route &nbsp;' : ""}
            ${waypoints.length > 0 ? '<span class="print-legend-wp-sample"></span> Waypoint &nbsp;' : ""}
            ${escHtml(ringSummary)}
          </span>
        </div>
        <div class="print-map-legend-grid">${legendRows}</div>
        ${overflowNote}
      </div>`;

    return {
      hasGeo: true,
      siteCount: sites.length,
      svgHtml,
      legendHtml,
      ringSummary,
    };
  }

  function formatPocketLocation(ch) {
    if (!ch) return "-";
    if ((ch.specialType === "AVIATION" || ch.band === "Airband") && ch.comment) return ch.comment;
    if (ch.city && ch.state) return `${ch.city}, ${ch.state}`;
    if (ch.city) return ch.city;
    return ch.comment || "-";
  }

  function renderFullChannelRow(ch) {
    const dup = ch.is_simplex ? "Simplex" : `${ch.offsetDir}${Number(ch.offset).toFixed(3)}`;
    const modeUp = String(ch.mode || "FM").toUpperCase();
    let tone = "CSQ";
    if (modeUp === "DMR") {
      const ccPart = ch.colorCode !== null && ch.colorCode !== undefined ? `CC ${ch.colorCode}` : "CC ?";
      const tsPart = ch.timeSlot ? ` TS${ch.timeSlot}` : "";
      const tgPart = ch.dmrId ? ` TG ${ch.dmrId}` : "";
      tone = `${ccPart}${tsPart}${tgPart}`;
    } else if (modeUp === "DV" || modeUp === "D-STAR" || modeUp === "DSTAR") {
      tone = [ch.rpt1Call?.trim(), ch.urcall?.trim()].filter(Boolean).join(" / ") || "D-STAR";
    } else if (["Tone", "TSQL"].includes(ch.toneMode) && ch.ctcss !== "None") {
      tone = `${ch.toneMode} ${ch.ctcss}`;
    } else if (["DCS", "DTCS"].includes(ch.toneMode) && ch.dcs !== "None") {
      tone = `DCS ${ch.dcs}`;
    } else if (modeUp === "AM") {
      tone = "AM";
    }
    const zoneContact = [ch.zoneName, ch.contact].filter(Boolean).join(" / ");
    const locBase =
      (ch.specialType === "AVIATION" || ch.band === "Airband") && ch.comment
        ? ch.comment
        : ch.city && ch.state
          ? `${ch.city}, ${ch.state}`
          : ch.city || ch.comment || "-";
    const loc = zoneContact ? `${zoneContact} — ${locBase}` : locBase;
    return `
      <tr>
        <td class="mono">${ch.number}</td>
        <td class="mono"><strong>${escHtml(ch.name)}</strong></td>
        <td class="mono">${escHtml(ch.callsign || "-")}</td>
        <td class="mono">${Number(ch.rxFreq).toFixed(4)}</td>
        <td class="mono">${Number(ch.txFreq).toFixed(4)}</td>
        <td class="mono">${escHtml(dup)}</td>
        <td class="mono">${escHtml(ch.power || "High")}</td>
        <td class="mono">${escHtml(tone)}</td>
        <td class="mono">${escHtml(ch.mode)}</td>
        <td>${escHtml(loc)}</td>
      </tr>`;
  }

  function renderPocketRow(ch) {
    return `
      <tr>
        <td class="mono">${ch.number}</td>
        <td class="mono"><strong>${escHtml(ch.name)}</strong></td>
        <td>${escHtml(formatPocketLocation(ch))}</td>
      </tr>`;
  }

  /**
   * Builds standalone CSS shared by the offscreen Electron print/PDF window and inline preview sheets.
   */
  function buildStandalonePrintCss(opts) {
    const orientation = opts?.orientation === "portrait" ? "portrait" : "landscape";
    const pageSize = opts?.pageSize === "A4" ? "A4" : "letter";
    const density = opts?.density === "compact" ? "compact" : opts?.density === "large" ? "large" : "standard";
    const tableFont = density === "compact" ? "7.5pt" : density === "large" ? "9.5pt" : "8.4pt";
    const cellPad = density === "compact" ? "2px 4px" : density === "large" ? "4px 6px" : "3px 5px";
    const sheetW = pageSize === "A4" ? (orientation === "landscape" ? "297mm" : "210mm") : orientation === "landscape" ? "11in" : "8.5in";
    const sheetH = pageSize === "A4" ? (orientation === "landscape" ? "210mm" : "297mm") : orientation === "landscape" ? "8.5in" : "11in";

    return `
      @page {
        size: ${pageSize} ${orientation};
        margin: 0;
      }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        color: #111827;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .mono { font-family: "Cascadia Code", Consolas, "Courier New", monospace; }
      .print-sheet {
        width: ${sheetW};
        min-height: ${sheetH};
        height: ${sheetH};
        padding: 0.42in 0.45in 0.38in;
        background: #ffffff;
        color: #111827;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        page-break-after: always;
        break-after: page;
        overflow: hidden;
      }
      .print-sheet:last-child {
        page-break-after: auto;
        break-after: auto;
      }
      .print-sheet-body {
        flex: 1 1 auto;
        min-height: 0;
      }
      .print-card-header {
        border-bottom: 2px solid #1e293b;
        padding-bottom: 5px;
        margin-bottom: 7px;
      }
      .print-card-header h2 {
        margin: 0 0 3px 0;
        font-size: 13pt;
        line-height: 1.2;
      }
      .print-card-header-compact {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        border-bottom: 1.5px solid #334155;
        padding-bottom: 4px;
        margin-bottom: 7px;
        font-size: 8.5pt;
      }
      .print-card-meta {
        font-size: 8.2pt;
        color: #334155;
      }
      .print-card-table {
        width: 100%;
        border-collapse: collapse;
        font-size: ${tableFont};
      }
      .print-card-table thead {
        display: table-header-group;
      }
      .print-card-table th {
        background: #f1f5f9;
        color: #0f172a;
        font-weight: 700;
      }
      .print-card-table th,
      .print-card-table td {
        border: 1px solid #64748b;
        padding: ${cellPad};
        text-align: left;
        vertical-align: top;
      }
      .print-card-table tbody tr:nth-child(even) {
        background: #f8fafc;
      }
      .print-sheet-footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        border-top: 1px solid #94a3b8;
        padding-top: 5px;
        margin-top: 8px;
        font-size: 8pt;
        color: #475569;
      }
      .print-page-number {
        font-weight: 700;
        color: #0f172a;
      }
      .print-coverage-svg {
        display: block;
        width: 100%;
        height: auto;
        max-height: ${orientation === "landscape" ? "4.65in" : "5.2in"};
      }
      .print-map-legend {
        margin-top: 8px;
        border: 1px solid #cbd5e1;
        border-radius: 4px;
        padding: 6px 8px;
        background: #f8fafc;
        font-size: 7.5pt;
      }
      .print-map-legend-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 5px;
        padding-bottom: 3px;
        border-bottom: 1px solid #cbd5e1;
        color: #0f172a;
      }
      .print-map-legend-grid {
        display: grid;
        grid-template-columns: repeat(${orientation === "landscape" ? 3 : 2}, minmax(0, 1fr));
        gap: 3px 10px;
      }
      .print-map-legend-item {
        display: flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .print-map-swatch {
        display: inline-block;
        width: 9px;
        height: 9px;
        border-radius: 50%;
        border: 1.5px solid #0f172a;
        flex: 0 0 auto;
      }
      .print-map-legend-meta {
        color: #475569;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .print-map-legend-note {
        margin-top: 4px;
        font-style: italic;
        color: #475569;
      }
      .print-legend-route-sample {
        display: inline-block;
        width: 14px;
        height: 3px;
        background: #0f172a;
        vertical-align: middle;
        margin-right: 2px;
      }
      .print-legend-wp-sample {
        display: inline-block;
        width: 8px;
        height: 8px;
        background: #f59e0b;
        border: 1px solid #0f172a;
        transform: rotate(45deg);
        vertical-align: middle;
        margin-right: 2px;
      }
      .print-card-pocket {
        width: 3.5in;
        border: 1.5px solid #0f172a;
        padding: 6px 7px;
      }
      .print-card-pocket .print-card-header {
        border-bottom: 1.5px solid #0f172a;
        padding-bottom: 4px;
        margin-bottom: 5px;
      }
      .print-card-pocket h3 {
        margin: 0 0 2px 0;
        font-size: 9pt;
        line-height: 1.2;
      }
      .print-card-pocket .print-card-table {
        font-size: 7.4pt;
      }
      .print-card-pocket .print-card-table th,
      .print-card-pocket .print-card-table td {
        padding: 2px 4px;
      }
    `;
  }

  /**
   * Builds paginated multi-page HTML sheets + standalone HTML document from a RadioPlanner report & mapData.
   */
  function buildReportPrintDocument(report, mapData, opts) {
    const view = opts?.view === "pocket" ? "pocket" : "full";
    const orientation = opts?.orientation === "portrait" ? "portrait" : "landscape";
    const pageSize = opts?.pageSize === "A4" ? "A4" : "Letter";
    const density = opts?.density === "compact" ? "compact" : opts?.density === "large" ? "large" : "standard";
    const includeMap = view === "full" && Boolean(opts?.includeMap);
    const channels = Array.isArray(report?.channels) ? report.channels : [];
    const { perPage, firstPage } = computeRowsPerPage({ view, orientation, pageSize, density });

    const mapResult = includeMap
      ? buildCoverageMapSvg(mapData, channels, {
          ringColorMode: opts?.ringColorMode || "repeater",
          ringRadiusMiles: opts?.ringRadiusMiles ?? "auto",
          showRangeRings: opts?.showRangeRings !== false,
          distanceUnit: opts?.distanceUnit || "MILES",
          width: orientation === "landscape" ? 980 : 720,
          height: orientation === "landscape" ? 430 : 440,
        })
      : { hasGeo: false, siteCount: 0, svgHtml: "", legendHtml: "", ringSummary: "" };

    const chunks = paginateItems(channels, perPage, mapResult.hasGeo ? perPage : firstPage);
    const totalPages = (mapResult.hasGeo ? 1 : 0) + chunks.length;

    const titleLine =
      view === "pocket"
        ? `RADIOPLANNER CODEPLUG REFERENCE CARD — ${report?.name || "Codeplug"}`
        : `RadioPlanner Channel Listing — ${report?.name || "Codeplug"}`;
    const metaLine = `Target: ${report?.radio || ""} | Mode: ${report?.mode || ""}${
      report?.scope_label ? ` | ${report.scope_label}` : ""
    } | Operator: ${report?.operator || ""} | Generated: ${report?.generated_at || ""}`;
    const footerLeft = `${report?.name || "Codeplug"} · ${report?.radio || ""} · ${report?.operator || ""}`;

    const sheetClass = `print-sheet print-sheet-${pageSize.toLowerCase()} print-sheet-${orientation} print-density-${density}`;
    const sheets = [];
    let pageNum = 0;

    // Optional Page 1: Route & Repeater Coverage Map
    if (mapResult.hasGeo) {
      pageNum += 1;
      sheets.push(`
        <section class="${sheetClass} print-sheet-map" data-page-number="${pageNum}" data-page-total="${totalPages}">
          <div class="print-sheet-body">
            <div class="print-card-header">
              <h2>${escHtml(titleLine)} — Coverage Map</h2>
              <div class="mono print-card-meta">${escHtml(metaLine)}</div>
              ${report?.coverage ? `<div class="print-card-meta" style="margin-top:2px;">Coverage: ${escHtml(report.coverage)}</div>` : ""}
            </div>
            ${mapResult.svgHtml}
            ${mapResult.legendHtml}
          </div>
          <footer class="print-sheet-footer">
            <span class="mono">${escHtml(footerLeft)}</span>
            <span class="print-page-number mono">Page ${pageNum} of ${totalPages}</span>
          </footer>
        </section>`);
    }

    // Channel Listing or Pocket Card Pages
    chunks.forEach((chunk, chunkIdx) => {
      pageNum += 1;
      const isFirstTablePage = chunkIdx === 0 && !mapResult.hasGeo;
      if (view === "pocket") {
        const pocketRows = chunk.map(renderPocketRow).join("");
        sheets.push(`
          <section class="${sheetClass}" data-page-number="${pageNum}" data-page-total="${totalPages}">
            <div class="print-sheet-body">
              <div class="print-card-pocket">
                <div class="print-card-header">
                  <h3>${escHtml(titleLine)}</h3>
                  <div class="mono" style="font-size:7.2pt;">
                    Target Radio: ${escHtml(report?.radio || "")} (${escHtml(report?.radio_id || "")})<br/>
                    Generated: ${escHtml(report?.generated_at || "")} | Operator: ${escHtml(report?.operator || "")} | Page ${pageNum} of ${totalPages}
                  </div>
                </div>
                <table class="print-card-table">
                  <thead>
                    <tr>
                      <th>CH</th>
                      <th>NAME</th>
                      <th>LOCATION</th>
                    </tr>
                  </thead>
                  <tbody>${pocketRows}</tbody>
                </table>
              </div>
            </div>
            <footer class="print-sheet-footer">
              <span class="mono">${escHtml(footerLeft)}</span>
              <span class="print-page-number mono">Page ${pageNum} of ${totalPages}</span>
            </footer>
          </section>`);
        return;
      }

      const headerBlock = isFirstTablePage
        ? `
          <div class="print-card-header">
            <h2>${escHtml(titleLine)}</h2>
            <div class="mono print-card-meta">${escHtml(metaLine)}</div>
            ${report?.coverage ? `<div class="print-card-meta" style="margin-top:2px;">Coverage: ${escHtml(report.coverage)}</div>` : ""}
          </div>`
        : `
          <div class="print-card-header-compact">
            <strong>${escHtml(titleLine)}</strong>
            <span class="mono">${escHtml(report?.radio || "")}${report?.scope_label ? ` · ${escHtml(report.scope_label)}` : ""}</span>
          </div>`;

      const rowsHtml = chunk.map(renderFullChannelRow).join("");
      sheets.push(`
        <section class="${sheetClass}" data-page-number="${pageNum}" data-page-total="${totalPages}">
          <div class="print-sheet-body">
            ${headerBlock}
            <table class="print-card-table">
              <thead>
                <tr>
                  <th>Ch</th>
                  <th>LCD Name</th>
                  <th>Callsign</th>
                  <th>RX (MHz)</th>
                  <th>TX (MHz)</th>
                  <th>Duplex</th>
                  <th>Pwr</th>
                  <th>Tone / CC / RPT</th>
                  <th>Mode</th>
                  <th>Zone / Location</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          <footer class="print-sheet-footer">
            <span class="mono">${escHtml(footerLeft)}</span>
            <span class="print-page-number mono">Page ${pageNum} of ${totalPages}</span>
          </footer>
        </section>`);
    });

    const previewHtml = sheets.join("\n");
    const standaloneCss = buildStandalonePrintCss({ orientation, pageSize, density });
    const standaloneHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escHtml(titleLine)}</title>
  <style>${standaloneCss}</style>
</head>
<body>${previewHtml}</body>
</html>`;

    return {
      pageCount: totalPages,
      hasMapPage: mapResult.hasGeo,
      mapSiteCount: mapResult.siteCount,
      previewHtml,
      standaloneHtml,
      orientation,
      pageSize,
      density,
    };
  }

  /**
   * Generic suite-portable document builder for other W5CDN apps (e.g. Net Logger ICS-214, NTS Radiograms).
   */
  function buildGenericPaginatedDocument(config) {
    const pages = Array.isArray(config?.pages) && config.pages.length > 0 ? config.pages : [{ bodyHtml: "" }];
    const orientation = config?.orientation === "portrait" ? "portrait" : "landscape";
    const pageSize = config?.pageSize === "A4" ? "A4" : "Letter";
    const density = config?.density === "compact" ? "compact" : config?.density === "large" ? "large" : "standard";
    const totalPages = pages.length;
    const sheetClass = `print-sheet print-sheet-${pageSize.toLowerCase()} print-sheet-${orientation} print-density-${density}`;
    const previewHtml = pages
      .map((p, idx) => {
        const pageNum = idx + 1;
        return `
          <section class="${sheetClass}" data-page-number="${pageNum}" data-page-total="${totalPages}">
            <div class="print-sheet-body">
              ${p.headerHtml || ""}
              ${p.bodyHtml || ""}
            </div>
            <footer class="print-sheet-footer">
              <span class="mono">${escHtml(p.footerLeft || config?.title || "")}</span>
              <span class="print-page-number mono">Page ${pageNum} of ${totalPages}</span>
            </footer>
          </section>`;
      })
      .join("\n");
    const standaloneCss = buildStandalonePrintCss({ orientation, pageSize, density });
    const standaloneHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escHtml(config?.title || "Print Preview")}</title>
  <style>${standaloneCss}</style>
</head>
<body>${previewHtml}</body>
</html>`;
    return { pageCount: totalPages, previewHtml, standaloneHtml, orientation, pageSize, density };
  }

  function applyBrowserPrintFallback(docResult, printContainerEl) {
    if (printContainerEl) {
      printContainerEl.innerHTML = docResult.previewHtml;
    }
    let pageStyle = document.getElementById("rpDynamicPrintPageStyle");
    if (!pageStyle) {
      pageStyle = document.createElement("style");
      pageStyle.id = "rpDynamicPrintPageStyle";
      document.head.appendChild(pageStyle);
    }
    const pageSizeCss = docResult.pageSize === "A4" ? "A4" : "letter";
    const orientCss = docResult.orientation === "portrait" ? "portrait" : "landscape";
    pageStyle.textContent = `@media print { @page { size: ${pageSizeCss} ${orientCss}; margin: 0; } }`;
    window.print();
  }

  global.W5cdnPrintPreview = {
    REPEATER_RING_PALETTE,
    BAND_RING_COLORS,
    DEFAULT_BAND_RANGE_MILES,
    paginateItems,
    computeRowsPerPage,
    buildCoverageMapSvg,
    buildReportPrintDocument,
    buildGenericPaginatedDocument,
    buildStandalonePrintCss,
    applyBrowserPrintFallback,
  };
})(window);
