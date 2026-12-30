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

  let nextMapClipSeq = 0;

  function escHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function haversineMiles(lat1, lon1, lat2, lon2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 3958.7613 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  }

  function computeCumulativeMiles(coords) {
    const cum = [0];
    for (let i = 1; i < coords.length; i += 1) {
      const d = haversineMiles(
        Number(coords[i - 1][0]),
        Number(coords[i - 1][1]),
        Number(coords[i][0]),
        Number(coords[i][1]),
      );
      cum.push(cum[i - 1] + (Number.isFinite(d) ? d : 0));
    }
    return cum;
  }

  function interpolatePointAtMile(coords, cumMiles, targetMi) {
    if (!coords.length) return null;
    if (targetMi <= 0) return [Number(coords[0][0]), Number(coords[0][1])];
    const lastIdx = coords.length - 1;
    if (targetMi >= cumMiles[lastIdx]) return [Number(coords[lastIdx][0]), Number(coords[lastIdx][1])];
    for (let i = 1; i <= lastIdx; i += 1) {
      if (cumMiles[i] >= targetMi) {
        const segLen = cumMiles[i] - cumMiles[i - 1];
        const t = segLen > 1e-6 ? (targetMi - cumMiles[i - 1]) / segLen : 0;
        const lat = Number(coords[i - 1][0]) + (Number(coords[i][0]) - Number(coords[i - 1][0])) * t;
        const lon = Number(coords[i - 1][1]) + (Number(coords[i][1]) - Number(coords[i - 1][1])) * t;
        return [lat, lon];
      }
    }
    return [Number(coords[lastIdx][0]), Number(coords[lastIdx][1])];
  }

  function normalizeRouteCoords(rawCoords, waypoints) {
    const out = [];
    if (Array.isArray(rawCoords)) {
      for (const p of rawCoords) {
        let lat = NaN;
        let lon = NaN;
        if (Array.isArray(p) && p.length >= 2) {
          lat = Number(p[0]);
          lon = Number(p[1]);
        } else if (p && typeof p === "object") {
          lat = Number(p.lat);
          lon = Number(p.lon ?? p.lng);
        }
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          out.push([lat, lon]);
        }
      }
    }
    if (out.length < 2 && Array.isArray(waypoints) && waypoints.length >= 2) {
      out.length = 0;
      for (const w of waypoints) {
        const lat = Number(w?.lat);
        const lon = Number(w?.lon ?? w?.lng);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          out.push([lat, lon]);
        }
      }
    }
    return out;
  }

  function slicePolylineByMiles(coords, cumMiles, startMi, endMi) {
    if (coords.length < 2) return [];
    const pts = [];
    const startPt = interpolatePointAtMile(coords, cumMiles, startMi);
    if (startPt) pts.push(startPt);
    for (let i = 0; i < coords.length; i += 1) {
      if (cumMiles[i] > startMi && cumMiles[i] < endMi) {
        pts.push([Number(coords[i][0]), Number(coords[i][1])]);
      }
    }
    const endPt = interpolatePointAtMile(coords, cumMiles, endMi);
    if (endPt) pts.push(endPt);
    return pts;
  }

  function formatDistLabel(miles, distanceUnit, precise = false) {
    const isKm = String(distanceUnit || "MILES").toUpperCase() === "KILOMETERS";
    const val = isKm ? miles * 1.60934 : miles;
    const numStr = precise ? Number(val.toFixed(1)).toString() : String(Math.round(val));
    return isKm ? `${numStr} km` : `${numStr} mi`;
  }

  /**
   * Computes the maximum number of repeater table rows that fit alongside the map
   * on a single printed Strip Map page without overflowing or clipping.
   */
  function computeStripMapMaxRows(opts) {
    const orientation = opts?.orientation === "portrait" ? "portrait" : "landscape";
    const pageSize = opts?.pageSize === "A4" ? "A4" : "Letter";
    const density = opts?.density === "compact" ? "compact" : opts?.density === "large" ? "large" : "standard";
    if (orientation === "portrait") {
      const base = density === "compact" ? 14 : density === "large" ? 8 : 11;
      return pageSize === "A4" ? base + 2 : base;
    }
    const base = density === "compact" ? 19 : density === "large" ? 11 : 15;
    return pageSize === "A4" ? Math.max(8, base - 1) : base;
  }

  /**
   * Divides a route (or coverage area) into user-selectable strip-map segments and assigns
   * serving geolocated repeaters/channels to each segment in travel order.
   *
   * When `autoFitPage` is enabled (default for segmented route modes), any segment whose
   * repeater list would overflow a single printed page is automatically reduced in distance
   * (recursive bisection + sparse-neighbor coalescing) so each segment's map and full
   * repeater list fit together on one page.
   */
  function computeRouteSegments(mapData, channels, opts) {
    const md = mapData && typeof mapData === "object" ? mapData : {};
    const chList = Array.isArray(channels) ? channels : [];
    const splitMode = String(opts?.splitMode || "150").toLowerCase();
    const distanceUnit = String(opts?.distanceUnit || "MILES").toUpperCase() === "KILOMETERS" ? "KILOMETERS" : "MILES";
    const ringRadiusMiles = opts?.ringRadiusMiles ?? "auto";
    const autoFitPage = opts?.autoFitPage !== false;
    const explicitMaxRows = Number(opts?.maxRowsPerSegment);
    const maxRowsPerSegment =
      Number.isFinite(explicitMaxRows) && explicitMaxRows >= 1
        ? Math.floor(explicitMaxRows)
        : computeStripMapMaxRows({
            orientation: opts?.orientation,
            pageSize: opts?.pageSize,
            density: opts?.density,
          });
    const minSegmentMiles =
      Number.isFinite(Number(opts?.minSegmentMiles)) && Number(opts.minSegmentMiles) > 0
        ? Math.max(0.25, Number(opts.minSegmentMiles))
        : 1;

    const waypoints = Array.isArray(md.waypoints)
      ? md.waypoints.filter((w) => w && Number.isFinite(Number(w.lat)) && Number.isFinite(Number(w.lon)))
      : [];
    const routeCoords = normalizeRouteCoords(md.route_coords, waypoints);

    // Attach fallback coords from mapData.channels when needed
    const mapCoordBySlot = new Map();
    if (Array.isArray(md.channels)) {
      for (const mc of md.channels) {
        if (mc && Number.isFinite(Number(mc.lat)) && Number.isFinite(Number(mc.lon))) {
          mapCoordBySlot.set(Number(mc.number), { lat: Number(mc.lat), lon: Number(mc.lon) });
        }
      }
    }

    const geoChannels = chList
      .map((ch) => {
        let lat = ch?.lat !== null && ch?.lat !== undefined ? Number(ch.lat) : NaN;
        let lon = ch?.lon !== null && ch?.lon !== undefined ? Number(ch.lon) : NaN;
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          const fb = mapCoordBySlot.get(Number(ch?.number));
          if (fb) {
            lat = fb.lat;
            lon = fb.lon;
          }
        }
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
        if (Math.abs(lat) < 0.001 && Math.abs(lon) < 0.001) return null;
        return { ...ch, lat, lon, band: resolveChannelBand(ch) };
      })
      .filter(Boolean);

    // Non-route plans (Proximity / Aviation) or explicit Full Overview mode -> single segment
    if (routeCoords.length < 2 || splitMode === "overview") {
      const cum = routeCoords.length >= 2 ? computeCumulativeMiles(routeCoords) : [0];
      const totalMi = cum[cum.length - 1] || 0;
      const title =
        routeCoords.length >= 2
          ? `Full Route Overview (${formatDistLabel(totalMi, distanceUnit)})`
          : "Coverage Area Overview";
      return [
        {
          index: 0,
          totalSegments: 1,
          title,
          shortLabel: routeCoords.length >= 2 ? `Overview (${formatDistLabel(totalMi, distanceUnit)})` : "Coverage Overview",
          startMile: 0,
          endMile: totalMi,
          spanMiles: totalMi,
          totalRouteMiles: totalMi,
          autoReduced: false,
          route_coords: routeCoords,
          waypoints,
          rings: md.rings || [],
          center: md.center || null,
          channels: geoChannels.map((ch) => ({ ...ch, routeMile: null })),
        },
      ];
    }

    const cumMiles = computeCumulativeMiles(routeCoords);
    const totalMiles = cumMiles[cumMiles.length - 1] || 0;

    // Sample route points for accurate sub-mile nearest-mile projection (up to ~1200 samples)
    const sampleStep = routeCoords.length > 1200 ? Math.ceil(routeCoords.length / 1200) : 1;
    const sampledRoute = [];
    for (let i = 0; i < routeCoords.length; i += sampleStep) {
      sampledRoute.push({ lat: Number(routeCoords[i][0]), lon: Number(routeCoords[i][1]), mile: cumMiles[i] });
    }
    const lastPt = routeCoords[routeCoords.length - 1];
    if (sampledRoute[sampledRoute.length - 1]?.mile !== totalMiles) {
      sampledRoute.push({ lat: Number(lastPt[0]), lon: Number(lastPt[1]), mile: totalMiles });
    }

    // Project each geolocated channel to its nearest milepost along the route
    const projectedChannels = geoChannels.map((ch) => {
      let bestDist = Infinity;
      let bestMile = 0;
      for (const sp of sampledRoute) {
        const d = haversineMiles(ch.lat, ch.lon, sp.lat, sp.lon);
        if (d < bestDist) {
          bestDist = d;
          bestMile = sp.mile;
        }
      }
      const exactMile = Math.max(0, Math.min(totalMiles, bestMile));
      return {
        ...ch,
        routeMileExact: exactMile,
        routeMile: Math.round(exactMile),
        distToRouteMi: bestDist,
        rangeMiles: resolveSiteRangeMiles(ch.band, ringRadiusMiles),
      };
    });

    // Build initial segment mile ranges: either by Waypoint Legs or by Distance chunks
    const rawRanges = [];
    if (splitMode === "legs" && waypoints.length >= 2) {
      const wpMiles = [];
      let searchStartIdx = 0;
      for (let wIdx = 0; wIdx < waypoints.length; wIdx += 1) {
        const wp = waypoints[wIdx];
        if (wIdx === 0) {
          wpMiles.push({ name: wp.name || "Start", mile: 0, lat: Number(wp.lat), lon: Number(wp.lon) });
          continue;
        }
        if (wIdx === waypoints.length - 1) {
          wpMiles.push({ name: wp.name || "End", mile: totalMiles, lat: Number(wp.lat), lon: Number(wp.lon) });
          continue;
        }
        let bestIdx = searchStartIdx;
        let bestD = Infinity;
        for (let i = searchStartIdx; i < routeCoords.length; i += 1) {
          const d = haversineMiles(Number(wp.lat), Number(wp.lon), Number(routeCoords[i][0]), Number(routeCoords[i][1]));
          if (d < bestD) {
            bestD = d;
            bestIdx = i;
          }
        }
        searchStartIdx = bestIdx;
        wpMiles.push({
          name: wp.name || `Stop ${wIdx + 1}`,
          mile: cumMiles[bestIdx],
          lat: Number(wp.lat),
          lon: Number(wp.lon),
        });
      }
      for (let i = 0; i < wpMiles.length - 1; i += 1) {
        const a = wpMiles[i];
        const b = wpMiles[i + 1];
        if (b.mile - a.mile < 1 && rawRanges.length > 0) continue;
        const fromName = String(a.name).split(",")[0].slice(0, 20);
        const toName = String(b.name).split(",")[0].slice(0, 20);
        rawRanges.push({
          startMile: a.mile,
          endMile: b.mile,
          legLabel: `${fromName} → ${toName}`,
          autoReduced: false,
        });
      }
    }

    if (rawRanges.length === 0) {
      const chunkMi = Math.max(25, Math.min(600, Number(splitMode) || 150));
      if (totalMiles <= chunkMi * 1.15) {
        rawRanges.push({ startMile: 0, endMile: totalMiles, legLabel: "", autoReduced: false });
      } else {
        let cur = 0;
        while (cur < totalMiles - 1) {
          let next = Math.min(totalMiles, cur + chunkMi);
          // Merge tiny trailing stub (<25% of chunk size) into current segment
          if (totalMiles - next > 0 && totalMiles - next < chunkMi * 0.25) {
            next = totalMiles;
          }
          rawRanges.push({ startMile: cur, endMile: next, legLabel: "", autoReduced: false });
          cur = next;
        }
      }
    }

    // Strict-partition primary channel lookup so every channel belongs to exactly one range
    const getPrimaryChannels = (startMi, endMi, isLast) =>
      projectedChannels.filter((ch) =>
        isLast ? ch.routeMileExact >= startMi && ch.routeMileExact <= endMi : ch.routeMileExact >= startMi && ch.routeMileExact < endMi,
      );

    // Automatically reduce distance for any overcrowded segment so repeater list + map fit on 1 page
    const splitRangeToFit = (rng, isLast, depth = 0) => {
      const primary = getPrimaryChannels(rng.startMile, rng.endMile, isLast);
      const span = rng.endMile - rng.startMile;
      if (primary.length <= maxRowsPerSegment || span <= minSegmentMiles || depth >= 14) {
        return [{ ...rng, _isLast: isLast }];
      }
      const desiredParts = Math.min(8, Math.max(2, Math.ceil(primary.length / maxRowsPerSegment)));
      const maxFeasibleParts = Math.max(2, Math.floor(span / minSegmentMiles));
      const parts = Math.min(desiredParts, maxFeasibleParts);
      const subSpan = span / parts;
      const out = [];
      for (let i = 0; i < parts; i += 1) {
        const subStart = i === 0 ? rng.startMile : rng.startMile + i * subSpan;
        const subEnd = i === parts - 1 ? rng.endMile : rng.startMile + (i + 1) * subSpan;
        const subIsLast = isLast && i === parts - 1;
        out.push(
          ...splitRangeToFit(
            { startMile: subStart, endMile: subEnd, legLabel: rng.legLabel, autoReduced: true },
            subIsLast,
            depth + 1,
          ),
        );
      }
      return out;
    };

    const fittedRanges = [];
    for (let rIdx = 0; rIdx < rawRanges.length; rIdx += 1) {
      const baseRng = rawRanges[rIdx];
      const isLastBase = rIdx === rawRanges.length - 1;
      if (!autoFitPage) {
        fittedRanges.push({ ...baseRng, _isLast: isLastBase });
        continue;
      }
      const parentSpan = baseRng.endMile - baseRng.startMile;
      const pieces = splitRangeToFit(baseRng, isLastBase, 0);

      // Coalesce adjacent sparse sub-segments within the same parent range to avoid wasted pages
      const merged = [];
      for (const piece of pieces) {
        if (merged.length === 0) {
          merged.push(piece);
          continue;
        }
        const prev = merged[merged.length - 1];
        const combinedSpan = piece.endMile - prev.startMile;
        const combinedPrimary = getPrimaryChannels(prev.startMile, piece.endMile, piece._isLast);
        if (combinedSpan <= parentSpan + 1e-6 && combinedPrimary.length <= maxRowsPerSegment) {
          prev.endMile = piece.endMile;
          prev._isLast = piece._isLast;
        } else {
          merged.push(piece);
        }
      }

      if (merged.length > 1) {
        merged.forEach((m, partIdx) => {
          m.autoReduced = true;
          if (baseRng.legLabel) {
            m.legLabel = `${baseRng.legLabel} (Part ${partIdx + 1}/${merged.length})`;
          }
        });
      }
      fittedRanges.push(...merged);
    }

    const totalSegs = fittedRanges.length;
    return fittedRanges.map((rng, idx) => {
      const segCoords = slicePolylineByMiles(routeCoords, cumMiles, rng.startMile, rng.endMile);
      const startPt = segCoords[0];
      const endPt = segCoords[segCoords.length - 1];
      const segSpan = Math.max(0, rng.endMile - rng.startMile);
      const usePreciseDist = segSpan < 10;

      // Include waypoints that fall within this segment (plus synthetic segment start/end mile markers)
      const segWaypoints = [];
      const wpProxThreshold = Math.min(15, Math.max(4, segSpan * 0.4));
      for (const wp of waypoints) {
        let minD = Infinity;
        for (let i = 0; i < segCoords.length; i += Math.max(1, Math.floor(segCoords.length / 40))) {
          const d = haversineMiles(Number(wp.lat), Number(wp.lon), segCoords[i][0], segCoords[i][1]);
          if (d < minD) minD = d;
        }
        if (minD <= wpProxThreshold) {
          segWaypoints.push(wp);
        }
      }
      if (segWaypoints.length === 0 && startPt && endPt) {
        segWaypoints.push(
          { lat: startPt[0], lon: startPt[1], name: formatDistLabel(rng.startMile, distanceUnit, usePreciseDist) },
          { lat: endPt[0], lon: endPt[1], name: formatDistLabel(rng.endMile, distanceUnit, usePreciseDist) },
        );
      }

      // Select primary channels strictly in this segment, then add boundary handoff channels
      // up to maxRowsPerSegment so handoff overlap never causes a segment to overflow a page.
      const primaryChannels = getPrimaryChannels(rng.startMile, rng.endMile, Boolean(rng._isLast));
      const primarySet = new Set(primaryChannels);
      const overlapCandidates = projectedChannels
        .filter((ch) => {
          if (primarySet.has(ch)) return false;
          const baseOverlap = Math.min(25, Math.max(12, ch.rangeMiles * 0.6));
          const overlapMi = autoFitPage ? Math.min(baseOverlap, Math.max(4, segSpan * 0.35)) : baseOverlap;
          return ch.routeMileExact >= rng.startMile - overlapMi && ch.routeMileExact <= rng.endMile + overlapMi;
        })
        .sort((a, b) => {
          const da = a.routeMileExact < rng.startMile ? rng.startMile - a.routeMileExact : a.routeMileExact - rng.endMile;
          const db = b.routeMileExact < rng.startMile ? rng.startMile - b.routeMileExact : b.routeMileExact - rng.endMile;
          if (da !== db) return da - db;
          return Number(a.number) - Number(b.number);
        });

      const remainingBudget = autoFitPage ? Math.max(0, maxRowsPerSegment - primaryChannels.length) : overlapCandidates.length;
      const segChannels = [...primaryChannels, ...overlapCandidates.slice(0, remainingBudget)].sort((a, b) => {
        if (a.routeMileExact !== b.routeMileExact) return a.routeMileExact - b.routeMileExact;
        return Number(a.number) - Number(b.number);
      });

      const rangeText = `${formatDistLabel(rng.startMile, distanceUnit, usePreciseDist)} – ${formatDistLabel(
        rng.endMile,
        distanceUnit,
        usePreciseDist,
      )}`;
      const title = rng.legLabel
        ? `Segment ${idx + 1} of ${totalSegs}: ${rng.legLabel} (${rangeText})`
        : `Segment ${idx + 1} of ${totalSegs} (${rangeText})`;
      const shortLabel = rng.legLabel
        ? `Seg ${idx + 1}: ${rng.legLabel} (${rangeText})`
        : `Segment ${idx + 1} (${rangeText})`;

      return {
        index: idx,
        totalSegments: totalSegs,
        title,
        shortLabel,
        startMile: rng.startMile,
        endMile: rng.endMile,
        spanMiles: segSpan,
        totalRouteMiles: totalMiles,
        autoReduced: Boolean(rng.autoReduced),
        route_coords: segCoords,
        full_route_coords: routeCoords,
        waypoints: segWaypoints,
        rings: [],
        center: null,
        channels: segChannels,
      };
    });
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

  function lonToTileX(lon, zoom) {
    return ((lon + 180) / 360) * Math.pow(2, zoom);
  }

  function latToTileY(lat, zoom) {
    const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
    const rad = (clamped * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, zoom);
  }

  function chooseOsmZoom(minLat, maxLat, minLon, maxLon, plotW, plotH) {
    for (let z = 13; z >= 3; z -= 1) {
      const wxMin = lonToTileX(minLon, z) * 256;
      const wxMax = lonToTileX(maxLon, z) * 256;
      const wyMin = latToTileY(maxLat, z) * 256;
      const wyMax = latToTileY(minLat, z) * 256;
      const wxSpan = Math.max(1, wxMax - wxMin);
      const wySpan = Math.max(1, wyMax - wyMin);
      const txCount = Math.floor(wxMax / 256) - Math.floor(wxMin / 256) + 1;
      const tyCount = Math.floor(wyMax / 256) - Math.floor(wyMin / 256) + 1;
      if (wxSpan <= plotW * 1.45 && wySpan <= plotH * 1.45 && txCount * tyCount <= 28) {
        return z;
      }
    }
    return 3;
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
    const showBasemap = opts?.showBasemap !== false;
    const tileUrlTemplate = String(opts?.tileUrlTemplate || "/api/map/tile/{z}/{x}/{y}.png");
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

    const waypoints = Array.isArray(md.waypoints)
      ? md.waypoints.filter((w) => w && Number.isFinite(Number(w.lat)) && Number.isFinite(Number(w.lon)))
      : [];
    const routeCoords = normalizeRouteCoords(md.route_coords, waypoints);
    const fullRouteCoords = normalizeRouteCoords(md.full_route_coords, []);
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
    const plotW = width - padX * 2;
    const plotH = height - padY * 2;

    // Web Mercator (EPSG:3857) projection aligned 1:1 with OpenStreetMap slippy tiles
    const zoom = chooseOsmZoom(minLat, maxLat, minLon, maxLon, plotW, plotH);
    const minWx = lonToTileX(minLon, zoom) * 256;
    const maxWx = lonToTileX(maxLon, zoom) * 256;
    const minWy = latToTileY(maxLat, zoom) * 256;
    const maxWy = latToTileY(minLat, zoom) * 256;
    const wxSpan = Math.max(1, maxWx - minWx);
    const wySpan = Math.max(1, maxWy - minWy);

    const scale = Math.min(plotW / wxSpan, plotH / wySpan);
    const usedW = wxSpan * scale;
    const usedH = wySpan * scale;
    const offsetX = padX + (plotW - usedW) / 2;
    const offsetY = padY + (plotH - usedH) / 2;

    const proj = (lat, lon) => ({
      x: offsetX + (lonToTileX(lon, zoom) * 256 - minWx) * scale,
      y: offsetY + (latToTileY(lat, zoom) * 256 - minWy) * scale,
    });

    const metersPerWorldPx = (156543.03392 * Math.cos((midLat * Math.PI) / 180)) / Math.pow(2, zoom);
    const pxPerMile = (1609.344 / Math.max(0.0001, metersPerWorldPx)) * scale;

    // Build OpenStreetMap slippy tile layer covering the full clipped map frame
    const tileParts = [];
    let tileCount = 0;
    if (showBasemap) {
      const maxTileIdx = Math.pow(2, zoom) - 1;
      const boxMinWx = minWx - (offsetX - padX) / scale;
      const boxMaxWx = minWx + (padX + plotW - offsetX) / scale;
      const boxMinWy = minWy - (offsetY - padY) / scale;
      const boxMaxWy = minWy + (padY + plotH - offsetY) / scale;
      const minTx = Math.max(0, Math.floor(boxMinWx / 256));
      const maxTx = Math.min(maxTileIdx, Math.floor(boxMaxWx / 256));
      const minTy = Math.max(0, Math.floor(boxMinWy / 256));
      const maxTy = Math.min(maxTileIdx, Math.floor(boxMaxWy / 256));
      const tilePx = 256 * scale;
      // Guard pathological tile counts
      if ((maxTx - minTx + 1) * (maxTy - minTy + 1) <= 48) {
        for (let ty = minTy; ty <= maxTy; ty += 1) {
          for (let tx = minTx; tx <= maxTx; tx += 1) {
            const x = offsetX + (tx * 256 - minWx) * scale;
            const y = offsetY + (ty * 256 - minWy) * scale;
            const href = tileUrlTemplate
              .replace("{z}", String(zoom))
              .replace("{x}", String(tx))
              .replace("{y}", String(ty));
            tileParts.push(
              `<image class="map-osm-tile" data-tile="${zoom}/${tx}/${ty}" href="${escHtml(href)}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${(tilePx + 0.75).toFixed(2)}" height="${(tilePx + 0.75).toFixed(2)}" preserveAspectRatio="none" />`
            );
            tileCount += 1;
          }
        }
      }
    }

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
          `<circle class="map-range-ring" data-site-ch="${escHtml(site.chBadge)}" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${rPx.toFixed(1)}" fill="${site.color}" fill-opacity="0.11" stroke="${site.color}" stroke-width="2.4" stroke-dasharray="6 3" />`
        );
      }
    }

    // Full-route context continuation (dashed subtle blue) + active segment route polyline (bold high-contrast cobalt blue)
    const buildProjectedPointsStr = (coords, maxPts = 260) => {
      if (!Array.isArray(coords) || coords.length < 2) return "";
      const step = coords.length > maxPts ? Math.ceil(coords.length / maxPts) : 1;
      const pts = [];
      for (let i = 0; i < coords.length; i += step) {
        const p = proj(Number(coords[i][0]), Number(coords[i][1]));
        pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
      }
      const lastCoord = coords[coords.length - 1];
      const lastPt = proj(Number(lastCoord[0]), Number(lastCoord[1]));
      pts.push(`${lastPt.x.toFixed(1)},${lastPt.y.toFixed(1)}`);
      return pts.join(" ");
    };

    const routeParts = [];
    if (fullRouteCoords.length >= 2 && fullRouteCoords.length !== routeCoords.length) {
      const fullPtsStr = buildProjectedPointsStr(fullRouteCoords, 360);
      if (fullPtsStr) {
        routeParts.push(
          `<polyline class="map-route-context-halo" points="${fullPtsStr}" fill="none" stroke="#ffffff" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round" opacity="0.72" />`
        );
        routeParts.push(
          `<polyline class="map-route-context" points="${fullPtsStr}" fill="none" stroke="#3b82f6" stroke-width="2.6" stroke-dasharray="7 5" stroke-linecap="round" stroke-linejoin="round" opacity="0.78" />`
        );
      }
    }
    if (routeCoords.length >= 2) {
      const ptsStr = buildProjectedPointsStr(routeCoords, 260);
      routeParts.push(
        `<polyline class="map-route-halo" points="${ptsStr}" fill="none" stroke="#ffffff" stroke-width="8.4" stroke-linecap="round" stroke-linejoin="round" />`
      );
      routeParts.push(
        `<polyline class="map-route-line" points="${ptsStr}" fill="none" stroke="#1d4ed8" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round" />`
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

    const osmAttribSvg =
      showBasemap && tileCount > 0
        ? `
      <g class="map-osm-attribution">
        <rect x="${width - padX - 146}" y="${height - padY - 19}" width="142" height="15" rx="3" fill="#ffffff" fill-opacity="0.86" stroke="#cbd5e1" stroke-width="0.8" />
        <text x="${width - padX - 75}" y="${height - padY - 8.5}" text-anchor="middle" font-size="8.2" fill="#334155" font-family="sans-serif">© OpenStreetMap contributors</text>
      </g>`
        : "";

    nextMapClipSeq += 1;
    const clipId = `mapClip_${nextMapClipSeq}_${width}_${height}_${zoom}`;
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
          ${tileParts.length > 0 ? `<g class="map-osm-tiles" opacity="0.85">${tileParts.join("")}</g>` : ""}
          ${proxRingParts.join("")}
          ${rangeRingParts.join("")}
          ${routeParts.join("")}
          ${wpParts.join("")}
          ${markerParts.join("")}
        </g>
        <rect x="${padX}" y="${padY}" width="${plotW}" height="${plotH}" fill="none" stroke="#94a3b8" stroke-width="1.2" />
        ${scaleBarSvg}
        ${northArrowSvg}
        ${osmAttribSvg}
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
      tileCount,
      zoom,
      sites,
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
        height: 3.5px;
        background: #1d4ed8;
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
      .strip-map-layout {
        display: grid;
        grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
        gap: 10px;
        align-items: start;
      }
      .strip-map-layout.strip-map-portrait {
        grid-template-columns: 1fr;
      }
      .strip-map-svg-col {
        min-width: 0;
      }
      .strip-map-svg-col .print-coverage-svg {
        max-height: ${orientation === "landscape" ? "6.2in" : "4.2in"};
      }
      .strip-map-list-col {
        min-width: 0;
      }
      .strip-map-table {
        width: 100%;
        border-collapse: collapse;
        font-size: ${density === "compact" ? "7.2pt" : density === "large" ? "8.8pt" : "7.9pt"};
        line-height: 1.24;
      }
      .strip-map-table th,
      .strip-map-table td {
        border: 1px solid #64748b;
        padding: ${density === "compact" ? "2px 4px" : density === "large" ? "3.5px 5px" : "2.5px 4px"};
        text-align: left;
        vertical-align: top;
      }
      .strip-map-table th {
        background: #f1f5f9;
        color: #0f172a;
        font-weight: 700;
      }
      .strip-map-table tbody tr:nth-child(even) {
        background: #f8fafc;
      }
      .strip-ch-cell {
        white-space: nowrap;
        font-weight: 700;
      }
      .strip-ch-sub {
        font-size: 0.88em;
        color: #475569;
      }
      .strip-empty-gap {
        padding: 12px;
        border: 1px dashed #94a3b8;
        border-radius: 4px;
        color: #475569;
        font-size: 8.5pt;
        background: #f8fafc;
      }
    `;
  }

  function formatChannelToneBrief(ch) {
    const modeUp = String(ch?.mode || "FM").toUpperCase();
    if (modeUp === "DMR") {
      const cc = ch.colorCode !== null && ch.colorCode !== undefined ? `CC${ch.colorCode}` : "DMR";
      const ts = ch.timeSlot ? ` TS${ch.timeSlot}` : "";
      return `${cc}${ts}`;
    }
    if (modeUp === "DV" || modeUp === "D-STAR" || modeUp === "DSTAR") return "D-STAR";
    if (["Tone", "TSQL"].includes(ch.toneMode) && ch.ctcss && ch.ctcss !== "None") return `${ch.ctcss}`;
    if (["DCS", "DTCS"].includes(ch.toneMode) && ch.dcs && ch.dcs !== "None") return `D${ch.dcs}`;
    return modeUp === "AM" ? "AM" : "CSQ";
  }

  /**
   * Renders a single Route Strip Map block (Map on left, Channel # & Location table on right)
   * used both inside the interactive Channel Listing modal and inside Print Preview / PDF pages.
   */
  function buildStripSegmentBlock(segment, opts) {
    const distanceUnit = String(opts?.distanceUnit || "MILES").toUpperCase() === "KILOMETERS" ? "KILOMETERS" : "MILES";
    const orientation = opts?.orientation === "portrait" ? "portrait" : "landscape";
    const mapRes = buildCoverageMapSvg(
      {
        route_coords: segment.route_coords,
        full_route_coords: segment.full_route_coords,
        waypoints: segment.waypoints,
        rings: segment.rings,
        center: segment.center,
        channels: segment.channels,
      },
      segment.channels,
      {
        ringColorMode: opts?.ringColorMode || "repeater",
        ringRadiusMiles: opts?.ringRadiusMiles ?? "auto",
        showRangeRings: opts?.showRangeRings !== false,
        showBasemap: opts?.showBasemap !== false,
        distanceUnit,
        width: orientation === "portrait" ? 720 : 660,
        height: orientation === "portrait" ? 390 : 470,
      },
    );

    // Map each channel slot number to its exact plotted site color so table dots match map rings 1:1
    const colorBySlot = new Map();
    if (Array.isArray(mapRes.sites)) {
      for (const s of mapRes.sites) {
        for (const sc of s.channels || []) {
          colorBySlot.set(Number(sc.number), s.color);
        }
      }
    }

    const rowLimit = opts?.maxRows ? Number(opts.maxRows) : Infinity;
    const rowsToRender = (segment.channels || []).slice(0, rowLimit);
    const overflowRows = (segment.channels || []).slice(rowLimit);

    const renderStripRow = (ch) => {
      const col = colorBySlot.get(Number(ch.number)) || "#0284c7";
      const locText = formatPocketLocation(ch);
      const mileBadge =
        typeof ch.routeMile === "number" && Number.isFinite(ch.routeMile) && segment.totalRouteMiles > 0
          ? ` <span class="strip-ch-sub mono">(~${escHtml(formatDistLabel(ch.routeMile, distanceUnit))})</span>`
          : "";
      const freqTone = `${Number(ch.rxFreq).toFixed(3)} ${formatChannelToneBrief(ch)}`;
      const callPart = ch.callsign ? ` · ${ch.callsign}` : "";
      return `
        <tr>
          <td class="strip-ch-cell mono">
            <span class="print-map-swatch" style="background:${col}; border-color:${col};"></span>
            ${ch.number}
          </td>
          <td>
            <div class="mono"><strong>${escHtml(ch.name)}</strong><span class="strip-ch-sub">${escHtml(callPart)}</span></div>
            <div class="strip-ch-sub mono">${escHtml(freqTone)}</div>
          </td>
          <td>${escHtml(locText)}${mileBadge}</td>
        </tr>`;
    };

    const tableHtml =
      rowsToRender.length > 0
        ? `
          <table class="strip-map-table">
            <thead>
              <tr>
                <th>Ch</th>
                <th>Channel / Freq</th>
                <th>Location</th>
              </tr>
            </thead>
            <tbody>${rowsToRender.map(renderStripRow).join("")}</tbody>
          </table>`
        : `<div class="strip-empty-gap">No geolocated repeaters serving this route segment (potential simplex / coverage gap).</div>`;

    const layoutCls = orientation === "portrait" ? "strip-map-layout strip-map-portrait" : "strip-map-layout";
    const bodyHtml = `
      <div class="${layoutCls}" data-segment-index="${segment.index}">
        <div class="strip-map-svg-col">
          ${mapRes.hasGeo ? mapRes.svgHtml : '<div class="strip-empty-gap">No geographic route or repeater coordinates available for this plan.</div>'}
        </div>
        <div class="strip-map-list-col">
          ${tableHtml}
        </div>
      </div>`;

    return {
      segment,
      bodyHtml,
      mapSiteCount: mapRes.siteCount || 0,
      hasGeo: mapRes.hasGeo,
      overflowRows,
      renderStripRow,
    };
  }

  /**
   * Builds a multi-page Route Strip Map print/PDF document (Map on left, Channel # & Location on right,
   * one segment per page with exact Page X of Y footers).
   */
  function buildStripMapPrintDocument(report, mapData, opts) {
    const orientation = opts?.orientation === "portrait" ? "portrait" : "landscape";
    const pageSize = opts?.pageSize === "A4" ? "A4" : "Letter";
    const density = opts?.density === "compact" ? "compact" : opts?.density === "large" ? "large" : "standard";
    const splitMode = opts?.splitMode || "150";
    const channels = Array.isArray(report?.channels) ? report.channels : [];

    const maxRightRows = computeStripMapMaxRows({ orientation, pageSize, density });

    const allSegments = computeRouteSegments(mapData, channels, {
      splitMode,
      ringRadiusMiles: opts?.ringRadiusMiles ?? "auto",
      distanceUnit: opts?.distanceUnit || "MILES",
      orientation,
      pageSize,
      density,
      maxRowsPerSegment: maxRightRows,
      autoFitPage: opts?.autoFitPage !== false,
    });

    const segSel = opts?.selectedSegment;
    const chosenSegments =
      segSel !== undefined && segSel !== null && segSel !== "all" && Number.isFinite(Number(segSel))
        ? allSegments.filter((s) => s.index === Number(segSel))
        : allSegments;
    const targetSegments = chosenSegments.length > 0 ? chosenSegments : allSegments;

    const builtEntries = [];
    for (const seg of targetSegments) {
      const blk = buildStripSegmentBlock(seg, {
        orientation,
        ringColorMode: opts?.ringColorMode || "repeater",
        ringRadiusMiles: opts?.ringRadiusMiles ?? "auto",
        showRangeRings: opts?.showRangeRings !== false,
        showBasemap: opts?.showBasemap !== false,
        distanceUnit: opts?.distanceUnit || "MILES",
        maxRows: maxRightRows,
      });
      builtEntries.push({ kind: "segment", seg, blk });
      if (blk.overflowRows.length > 0) {
        const contPerPage = density === "compact" ? 32 : density === "large" ? 18 : 24;
        const contChunks = paginateItems(blk.overflowRows, contPerPage, contPerPage);
        contChunks.forEach((chunk) => {
          builtEntries.push({ kind: "overflow", seg, blk, chunk });
        });
      }
    }

    const totalPages = builtEntries.length;
    const sheetClass = `print-sheet print-sheet-${pageSize.toLowerCase()} print-sheet-${orientation} print-density-${density}`;
    const footerLeft = `${report?.name || "Codeplug"} · ${report?.radio || ""} · ${report?.operator || ""}`;
    const metaLine = `Target: ${report?.radio || ""} | Mode: ${report?.mode || ""}${
      report?.scope_label ? ` | ${report.scope_label}` : ""
    } | Operator: ${report?.operator || ""} | Generated: ${report?.generated_at || ""}`;

    const sheets = builtEntries.map((entry, idx) => {
      const pageNum = idx + 1;
      const seg = entry.seg;
      const chWord = seg.channels.length === 1 ? "channel" : "channels";
      if (entry.kind === "segment") {
        return `
          <section class="${sheetClass} print-sheet-strip" data-page-number="${pageNum}" data-page-total="${totalPages}" data-segment-index="${seg.index}">
            <div class="print-sheet-body">
              <div class="print-card-header">
                <h2>Route Strip Map — ${escHtml(report?.name || "Codeplug")} · ${escHtml(seg.title)}</h2>
                <div class="mono print-card-meta">${escHtml(metaLine)} | ${seg.channels.length} ${chWord} on segment${seg.autoReduced ? " | auto-fit to 1 page" : ""}</div>
              </div>
              ${entry.blk.bodyHtml}
            </div>
            <footer class="print-sheet-footer">
              <span class="mono">${escHtml(footerLeft)}</span>
              <span class="print-page-number mono">Page ${pageNum} of ${totalPages}</span>
            </footer>
          </section>`;
      }
      return `
        <section class="${sheetClass} print-sheet-strip-cont" data-page-number="${pageNum}" data-page-total="${totalPages}" data-segment-index="${seg.index}">
          <div class="print-sheet-body">
            <div class="print-card-header-compact">
              <strong>${escHtml(seg.title)} (Continued)</strong>
              <span class="mono">${escHtml(report?.radio || "")}</span>
            </div>
            <table class="strip-map-table">
              <thead>
                <tr>
                  <th>Ch</th>
                  <th>Channel / Freq</th>
                  <th>Location</th>
                </tr>
              </thead>
              <tbody>${entry.chunk.map(entry.blk.renderStripRow).join("")}</tbody>
            </table>
          </div>
          <footer class="print-sheet-footer">
            <span class="mono">${escHtml(footerLeft)}</span>
            <span class="print-page-number mono">Page ${pageNum} of ${totalPages}</span>
          </footer>
        </section>`;
    });

    const previewHtml = sheets.join("\n");
    const standaloneCss = buildStandalonePrintCss({ orientation, pageSize, density });
    const standaloneHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Route Strip Map — ${escHtml(report?.name || "Codeplug")}</title>
  <style>${standaloneCss}</style>
</head>
<body>${previewHtml}</body>
</html>`;

    const autoReducedCount = targetSegments.filter((s) => s.autoReduced).length;
    return {
      pageCount: totalPages,
      hasMapPage: true,
      segmentCount: targetSegments.length,
      totalSegments: allSegments.length,
      autoReducedCount,
      maxRowsPerSegment: maxRightRows,
      mapSiteCount: targetSegments.reduce((acc, s) => acc + s.channels.length, 0),
      previewHtml,
      standaloneHtml,
      orientation,
      pageSize,
      density,
    };
  }

  /**
   * Builds paginated multi-page HTML sheets + standalone HTML document from a RadioPlanner report & mapData.
   */
  function buildReportPrintDocument(report, mapData, opts) {
    if (opts?.view === "strip_map") {
      return buildStripMapPrintDocument(report, mapData, opts);
    }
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
          showBasemap: opts?.showBasemap !== false,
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
    haversineMiles,
    paginateItems,
    computeRowsPerPage,
    computeStripMapMaxRows,
    computeRouteSegments,
    buildCoverageMapSvg,
    buildStripSegmentBlock,
    buildStripMapPrintDocument,
    buildReportPrintDocument,
    buildGenericPaginatedDocument,
    buildStandalonePrintCss,
    applyBrowserPrintFallback,
  };
})(window);
