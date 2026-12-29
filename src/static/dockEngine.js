/**
 * @file src/static/dockEngine.js — Reusable 5-zone dockable panel engine for the W5CDN Amateur Radio Desktop Suite.
 * @project W5CDN RadioPlanner (w5cdn-radio-planner)
 * @author Eden Blackfoot-Hare (Eden Hare), W5CDN
 * @copyright Copyright (C) 2026 Eden Blackfoot-Hare (Eden Hare), W5CDN. All rights reserved.
 * @license GPL-3.0-only
 *
 * Provides:
 *   - Level 1: Outer zone drag-to-resize (left, right, top, bottom) with double-click reset & persistence
 *   - Level 2: Drag-and-drop panel headers across dock zones (with 4-edge drop overlay) & intra-zone reordering
 *   - Level 3: Intra-zone splitters between sibling panels sharing a dock zone, with double-click equalize & persistence
 *
 * Designed to be drop-in portable across W5CDN Suite apps (w5cdn-radio-planner, w5cdn-net-logger, etc.).
 */
(function (global) {
  "use strict";

  const VALID_DOCK_POSITIONS = ["left", "right", "top", "bottom"];
  const ZONE_CSS_VARS = {
    left: "--dock-left-w",
    right: "--dock-right-w",
    top: "--dock-top-h",
    bottom: "--dock-bottom-h",
  };
  const ZONE_LIMITS = {
    left: { min: 180, max: 900 },
    right: { min: 180, max: 900 },
    top: { min: 100, max: 650 },
    bottom: { min: 100, max: 650 },
  };
  const ZONE_LABELS = {
    left: "Dock Left",
    right: "Dock Right",
    top: "Dock Top",
    bottom: "Dock Bottom",
  };

  /**
   * Sanitizes a panel layout object against a given app's default layout contract.
   * Preserves optional `order`, `sizeRatio`, and `zoneSizes` while remaining backward-compatible.
   */
  function sanitizeLayout(raw, defaults) {
    const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const out = {};
    const defMap = defaults || {};

    for (const key of Object.keys(defMap)) {
      const def = defMap[key];
      const item = src[key] && typeof src[key] === "object" && !Array.isArray(src[key]) ? src[key] : {};
      const entry = {
        visible: typeof item.visible === "boolean" ? item.visible : Boolean(def.visible),
      };
      if ("position" in def) {
        const pos = String(item.position || def.position).trim().toLowerCase();
        entry.position = VALID_DOCK_POSITIONS.includes(pos) ? pos : def.position;
        if (typeof item.order === "number" && Number.isFinite(item.order)) {
          entry.order = Math.max(0, Math.min(99, Math.round(item.order)));
        }
        if (typeof item.sizeRatio === "number" && Number.isFinite(item.sizeRatio) && item.sizeRatio > 0) {
          entry.sizeRatio = Number(Math.max(0.15, Math.min(10, item.sizeRatio)).toFixed(3));
        }
      }
      out[key] = entry;
    }

    if (src.zoneSizes && typeof src.zoneSizes === "object" && !Array.isArray(src.zoneSizes)) {
      const cleanZones = {};
      for (const z of VALID_DOCK_POSITIONS) {
        const rawVal = src.zoneSizes[z];
        const num = Number(rawVal);
        if (rawVal !== undefined && rawVal !== null && Number.isFinite(num)) {
          const lim = ZONE_LIMITS[z];
          cleanZones[z] = Math.max(lim.min, Math.min(lim.max, Math.round(num)));
        }
      }
      if (Object.keys(cleanZones).length > 0) {
        out.zoneSizes = cleanZones;
      }
    }

    return out;
  }

  /**
   * Builds a serialization payload that explicitly nulls omitted optional keys so partial-merge
   * backends cleanly reset `order`, `sizeRatio`, and `zoneSizes` when desired.
   */
  function toPersistPayload(cleanLayout, defaults) {
    const payload = {};
    for (const key of Object.keys(defaults || {})) {
      const def = defaults[key];
      const item = cleanLayout[key] || { visible: Boolean(def.visible) };
      if ("position" in def) {
        payload[key] = {
          visible: Boolean(item.visible),
          position: item.position || def.position,
          order: typeof item.order === "number" ? item.order : null,
          sizeRatio: typeof item.sizeRatio === "number" ? item.sizeRatio : null,
        };
      } else {
        payload[key] = { visible: Boolean(item.visible) };
      }
    }
    payload.zoneSizes =
      cleanLayout.zoneSizes && Object.keys(cleanLayout.zoneSizes).length > 0 ? { ...cleanLayout.zoneSizes } : null;
    return payload;
  }

  /**
   * Creates a 5-zone dock engine bound to a workspace stage DOM.
   */
  function create(options) {
    const stageEl = options.stageEl;
    const panels = options.panels || {};
    const zones = options.zones || {};
    const resizers = options.resizers || {};
    const defaults = options.defaults || {};
    const getLayout = options.getLayout;
    const onCommitLayout = options.onCommitLayout;
    const onAfterLayout = options.onAfterLayout || (() => {});
    const onResizeTick = options.onResizeTick || (() => {});

    const panelKeys = Object.keys(panels);
    const defaultIndexByKey = {};
    panelKeys.forEach((k, idx) => {
      defaultIndexByKey[k] = idx;
    });

    let initialized = false;
    let dropOverlayEl = null;

    function byId(id) {
      return document.getElementById(id);
    }

    function currentSanitized() {
      return sanitizeLayout(getLayout ? getLayout() : defaults, defaults);
    }

    function applyZoneSizes(zoneSizes) {
      const root = document.documentElement;
      const zs = zoneSizes && typeof zoneSizes === "object" ? zoneSizes : {};
      for (const z of VALID_DOCK_POSITIONS) {
        const cssVar = ZONE_CSS_VARS[z];
        const val = zs[z];
        if (typeof val === "number" && Number.isFinite(val)) {
          root.style.setProperty(cssVar, `${Math.round(val)}px`);
        } else {
          root.style.removeProperty(cssVar);
        }
      }
    }

    function isVerticalZone(zoneKey) {
      return zoneKey === "left" || zoneKey === "right";
    }

    function commitNext(nextLayout, quiet = true) {
      const clean = sanitizeLayout(nextLayout, defaults);
      if (typeof onCommitLayout === "function") {
        onCommitLayout(clean, { quiet, payload: toPersistPayload(clean, defaults) });
      }
    }

    // -----------------------------------------------------------------------
    // Level 3: Intra-Zone Splitters Between Sibling Panels
    // -----------------------------------------------------------------------
    function buildSplittersForZone(zoneKey, zoneEl) {
      zoneEl.querySelectorAll(":scope > .dock-panel-splitter").forEach((el) => el.remove());
      const visiblePanels = Array.from(zoneEl.children).filter(
        (el) => el.classList.contains("dock-panel") && !el.classList.contains("hidden")
      );
      if (visiblePanels.length < 2) return;

      const vertical = isVerticalZone(zoneKey);
      for (let i = 0; i < visiblePanels.length - 1; i += 1) {
        const panelA = visiblePanels[i];
        const panelB = visiblePanels[i + 1];
        if (panelA.classList.contains("pane-collapsed") || panelB.classList.contains("pane-collapsed")) {
          continue;
        }
        const keyA = panelA.dataset.panelId || "";
        const keyB = panelB.dataset.panelId || "";
        if (!keyA || !keyB) continue;

        const splitter = document.createElement("div");
        splitter.className = `dock-panel-splitter ${vertical ? "dock-panel-splitter-h" : "dock-panel-splitter-v"}`;
        splitter.dataset.splitZone = zoneKey;
        splitter.dataset.splitBefore = keyA;
        splitter.dataset.splitAfter = keyB;
        splitter.setAttribute("role", "separator");
        splitter.setAttribute("aria-orientation", vertical ? "horizontal" : "vertical");
        splitter.title = "Drag to resize adjacent panels (double-click to equalize)";

        wirePanelSplitter(splitter, zoneKey, panelA, panelB, keyA, keyB, vertical);
        zoneEl.insertBefore(splitter, panelB);
      }
    }

    function wirePanelSplitter(splitter, zoneKey, panelA, panelB, keyA, keyB, vertical) {
      let dragging = false;
      let startPos = 0;
      let startSizeA = 0;
      let startSizeB = 0;
      let totalRatio = 2;
      let lastRatioA = null;
      let lastRatioB = null;

      splitter.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const rectA = panelA.getBoundingClientRect();
        const rectB = panelB.getBoundingClientRect();
        startSizeA = vertical ? rectA.height : rectA.width;
        startSizeB = vertical ? rectB.height : rectB.width;
        if (startSizeA + startSizeB < 40) return;

        const layout = currentSanitized();
        const ratioA = typeof layout[keyA]?.sizeRatio === "number" ? layout[keyA].sizeRatio : 1;
        const ratioB = typeof layout[keyB]?.sizeRatio === "number" ? layout[keyB].sizeRatio : 1;
        totalRatio = ratioA + ratioB;
        startPos = vertical ? e.clientY : e.clientX;
        dragging = true;
        lastRatioA = null;
        lastRatioB = null;
        splitter.classList.add("dragging");
        if (typeof splitter.setPointerCapture === "function") {
          try {
            splitter.setPointerCapture(e.pointerId);
          } catch {
            // ignore synthetic pointer events without active pointerId
          }
        }
      });

      splitter.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const delta = (vertical ? e.clientY : e.clientX) - startPos;
        const combinedPx = startSizeA + startSizeB;
        const minPx = Math.min(vertical ? 110 : 180, combinedPx * 0.35);
        const nextA = Math.max(minPx, Math.min(combinedPx - minPx, startSizeA + delta));
        const nextB = combinedPx - nextA;
        const fracA = nextA / combinedPx;
        const fracB = nextB / combinedPx;

        lastRatioA = Number(Math.max(0.15, Math.min(10, totalRatio * fracA)).toFixed(3));
        lastRatioB = Number(Math.max(0.15, Math.min(10, totalRatio * fracB)).toFixed(3));
        panelA.style.flexGrow = String(lastRatioA);
        panelB.style.flexGrow = String(lastRatioB);
        onResizeTick();
      });

      const stop = () => {
        if (!dragging) return;
        dragging = false;
        splitter.classList.remove("dragging");
        if (lastRatioA !== null && lastRatioB !== null) {
          const next = currentSanitized();
          if (next[keyA]) next[keyA] = { ...next[keyA], sizeRatio: lastRatioA };
          if (next[keyB]) next[keyB] = { ...next[keyB], sizeRatio: lastRatioB };
          commitNext(next, true);
        }
        onResizeTick();
      };

      splitter.addEventListener("pointerup", stop);
      splitter.addEventListener("pointercancel", stop);

      splitter.addEventListener("dblclick", (e) => {
        e.preventDefault();
        const next = currentSanitized();
        let changed = false;
        for (const k of panelKeys) {
          if (next[k]?.position === zoneKey && next[k]?.sizeRatio !== undefined) {
            const copy = { ...next[k] };
            delete copy.sizeRatio;
            next[k] = copy;
            changed = true;
          }
        }
        if (changed) {
          commitNext(next, true);
        } else {
          // Still reset inline flexGrow in case of unsaved edits
          panelA.style.flexGrow = "1";
          panelB.style.flexGrow = "1";
          onResizeTick();
        }
      });
    }

    function refreshSplitters() {
      for (const [zoneKey, zoneDomId] of Object.entries(zones)) {
        const zoneEl = byId(zoneDomId);
        if (zoneEl) buildSplittersForZone(zoneKey, zoneEl);
      }
    }

    // -----------------------------------------------------------------------
    // Apply Layout (Zone Sizes + Ordered Panel Mounting + Splitters)
    // -----------------------------------------------------------------------
    function applyLayout(layout) {
      const clean = sanitizeLayout(layout, defaults);
      applyZoneSizes(clean.zoneSizes);

      // Group panel keys by destination zone and sort by persisted order (fallback default index)
      const byZone = { left: [], right: [], top: [], bottom: [] };
      for (const key of panelKeys) {
        const cfg = clean[key];
        if (!cfg) continue;
        const pos = VALID_DOCK_POSITIONS.includes(cfg.position) ? cfg.position : "right";
        byZone[pos].push(key);
      }
      for (const z of VALID_DOCK_POSITIONS) {
        byZone[z].sort((a, b) => {
          const ordA = typeof clean[a]?.order === "number" ? clean[a].order : 100 + defaultIndexByKey[a];
          const ordB = typeof clean[b]?.order === "number" ? clean[b].order : 100 + defaultIndexByKey[b];
          if (ordA !== ordB) return ordA - ordB;
          return defaultIndexByKey[a] - defaultIndexByKey[b];
        });
      }

      for (const [zoneKey, zoneDomId] of Object.entries(zones)) {
        const zoneEl = byId(zoneDomId);
        if (!zoneEl) continue;
        const keysInZone = byZone[zoneKey] || [];
        for (const key of keysInZone) {
          const panelEl = byId(panels[key]);
          const cfg = clean[key];
          if (!panelEl || !cfg) continue;
          zoneEl.appendChild(panelEl);
          panelEl.classList.toggle("hidden", !cfg.visible);
          if (typeof cfg.sizeRatio === "number" && Number.isFinite(cfg.sizeRatio)) {
            panelEl.style.flexGrow = String(cfg.sizeRatio);
          } else {
            panelEl.style.removeProperty("flex-grow");
          }
        }
        const hasVisible = Boolean(zoneEl.querySelector(":scope > .dock-panel:not(.hidden)"));
        zoneEl.classList.toggle("hidden", !hasVisible);
        const resizerEl = byId(resizers[zoneKey]);
        if (resizerEl) resizerEl.classList.toggle("hidden", !hasVisible);
        buildSplittersForZone(zoneKey, zoneEl);
      }

      onAfterLayout(clean);
      return clean;
    }

    // -----------------------------------------------------------------------
    // Level 1: Outer Dock Zone Resizers (Drag + Persist + Double-Click Reset)
    // -----------------------------------------------------------------------
    function initZoneResizers() {
      if (!stageEl) return;
      document.querySelectorAll("[data-resize-zone]").forEach((handle) => {
        const zone = handle.dataset.resizeZone;
        if (!VALID_DOCK_POSITIONS.includes(zone)) return;
        let dragging = false;
        let lastSize = null;

        handle.addEventListener("pointerdown", (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          dragging = true;
          lastSize = null;
          handle.classList.add("dragging");
          if (typeof handle.setPointerCapture === "function") {
            try {
              handle.setPointerCapture(e.pointerId);
            } catch {
              // ignore synthetic pointer events
            }
          }
        });

        handle.addEventListener("pointermove", (e) => {
          if (!dragging) return;
          const rect = stageEl.getBoundingClientRect();
          const root = document.documentElement;
          const lim = ZONE_LIMITS[zone];
          let px = null;
          if (zone === "left") {
            px = Math.max(lim.min, Math.min(Math.min(lim.max, rect.width - 280), e.clientX - rect.left - 8));
          } else if (zone === "right") {
            px = Math.max(lim.min, Math.min(Math.min(lim.max, rect.width - 280), rect.right - e.clientX - 8));
          } else if (zone === "top") {
            px = Math.max(lim.min, Math.min(Math.min(lim.max, rect.height - 180), e.clientY - rect.top - 8));
          } else if (zone === "bottom") {
            px = Math.max(lim.min, Math.min(Math.min(lim.max, rect.height - 180), rect.bottom - e.clientY - 8));
          }
          if (px !== null && Number.isFinite(px)) {
            lastSize = Math.round(px);
            root.style.setProperty(ZONE_CSS_VARS[zone], `${lastSize}px`);
            onResizeTick();
          }
        });

        const stop = () => {
          if (!dragging) return;
          dragging = false;
          handle.classList.remove("dragging");
          if (lastSize !== null) {
            const next = currentSanitized();
            next.zoneSizes = { ...(next.zoneSizes || {}), [zone]: lastSize };
            commitNext(next, true);
          }
          onResizeTick();
        };

        handle.addEventListener("pointerup", stop);
        handle.addEventListener("pointercancel", stop);

        handle.addEventListener("dblclick", (e) => {
          e.preventDefault();
          const next = currentSanitized();
          if (next.zoneSizes && zone in next.zoneSizes) {
            const copy = { ...next.zoneSizes };
            delete copy[zone];
            if (Object.keys(copy).length > 0) next.zoneSizes = copy;
            else delete next.zoneSizes;
            commitNext(next, true);
          } else {
            document.documentElement.style.removeProperty(ZONE_CSS_VARS[zone]);
            onResizeTick();
          }
        });
      });
    }

    // -----------------------------------------------------------------------
    // Level 2: Drag-and-Drop Panel Headers Across Zones & Reorder in Zone
    // -----------------------------------------------------------------------
    function ensureDropOverlay() {
      if (dropOverlayEl && dropOverlayEl.isConnected) return dropOverlayEl;
      if (!stageEl) return null;
      const overlay = document.createElement("div");
      overlay.className = "dock-drop-overlay hidden";
      overlay.id = "dockDropOverlay";
      overlay.setAttribute("aria-hidden", "true");
      for (const zoneKey of VALID_DOCK_POSITIONS) {
        const strip = document.createElement("div");
        strip.className = `dock-drop-target dock-drop-${zoneKey}`;
        strip.dataset.dropZone = zoneKey;
        const badge = document.createElement("span");
        badge.className = "dock-drop-label";
        badge.textContent = ZONE_LABELS[zoneKey];
        strip.appendChild(badge);
        overlay.appendChild(strip);
      }
      stageEl.appendChild(overlay);
      dropOverlayEl = overlay;
      return overlay;
    }

    function clearDropIndicators() {
      if (dropOverlayEl) {
        dropOverlayEl.querySelectorAll(".dock-drop-target.active").forEach((el) => el.classList.remove("active"));
      }
      document
        .querySelectorAll(".dock-panel.dock-drop-before, .dock-panel.dock-drop-after, .dock-panel.dock-drop-before-h, .dock-panel.dock-drop-after-h")
        .forEach((el) => {
          el.classList.remove("dock-drop-before", "dock-drop-after", "dock-drop-before-h", "dock-drop-after-h");
        });
    }

    function hitTestDropTarget(clientX, clientY, draggedKey) {
      // 1. Check sibling visible dock panels first for intra-zone reorder or cross-zone insert
      for (const [zoneKey, zoneDomId] of Object.entries(zones)) {
        const zoneEl = byId(zoneDomId);
        if (!zoneEl || zoneEl.classList.contains("hidden")) continue;
        const siblings = Array.from(zoneEl.querySelectorAll(":scope > .dock-panel:not(.hidden)"));
        for (const sib of siblings) {
          const sibKey = sib.dataset.panelId || "";
          if (!sibKey || sibKey === draggedKey) continue;
          const r = sib.getBoundingClientRect();
          if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
            const vertical = isVerticalZone(zoneKey);
            const placement = vertical
              ? clientY < r.top + r.height / 2
                ? "before"
                : "after"
              : clientX < r.left + r.width / 2
                ? "before"
                : "after";
            return { kind: "sibling", zone: zoneKey, siblingKey: sibKey, siblingEl: sib, placement, vertical };
          }
        }
      }

      // 2. Otherwise check the 4 stage edge drop strips (handles empty/hidden zones like top & bottom!)
      if (dropOverlayEl) {
        const targets = dropOverlayEl.querySelectorAll(".dock-drop-target");
        for (const strip of targets) {
          const r = strip.getBoundingClientRect();
          if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
            return { kind: "zone", zone: strip.dataset.dropZone, targetEl: strip };
          }
        }
      }

      return null;
    }

    function applyPanelDrop(draggedKey, dropTarget) {
      if (!dropTarget || !VALID_DOCK_POSITIONS.includes(dropTarget.zone)) return;
      const next = currentSanitized();
      if (!next[draggedKey]) return;

      const prevZone = next[draggedKey].position;
      const destZone = dropTarget.zone;

      // Gather existing ordered panel keys in destination zone (excluding draggedKey)
      const destKeys = panelKeys
        .filter((k) => k !== draggedKey && next[k]?.position === destZone)
        .sort((a, b) => {
          const ordA = typeof next[a]?.order === "number" ? next[a].order : 100 + defaultIndexByKey[a];
          const ordB = typeof next[b]?.order === "number" ? next[b].order : 100 + defaultIndexByKey[b];
          if (ordA !== ordB) return ordA - ordB;
          return defaultIndexByKey[a] - defaultIndexByKey[b];
        });

      let insertIdx = destKeys.length;
      if (dropTarget.kind === "sibling" && dropTarget.siblingKey) {
        const sibIdx = destKeys.indexOf(dropTarget.siblingKey);
        if (sibIdx >= 0) {
          insertIdx = dropTarget.placement === "before" ? sibIdx : sibIdx + 1;
        }
      }
      destKeys.splice(insertIdx, 0, draggedKey);

      const movedItem = { ...next[draggedKey], position: destZone, visible: true };
      if (prevZone !== destZone) {
        delete movedItem.sizeRatio;
      }
      next[draggedKey] = movedItem;

      destKeys.forEach((k, idx) => {
        next[k] = { ...next[k], order: idx };
      });

      commitNext(next, true);
    }

    function initPanelHeaderDrag() {
      if (!stageEl) return;
      ensureDropOverlay();

      for (const [panelKey, panelDomId] of Object.entries(panels)) {
        const panelEl = byId(panelDomId);
        if (!panelEl) continue;
        const headerEl = panelEl.querySelector(":scope > .dock-panel-header");
        if (!headerEl) continue;

        headerEl.classList.add("dock-panel-draggable");
        if (!headerEl.title) {
          headerEl.title = "Drag header to move panel to another dock zone or reorder";
        }

        let pointerId = null;
        let startX = 0;
        let startY = 0;
        let activeDrag = false;
        let ghostEl = null;
        let currentDrop = null;

        const onKeyDown = (e) => {
          if (e.key === "Escape" && activeDrag) {
            cleanup(false);
          }
        };

        const cleanup = (commit) => {
          const dropToCommit = commit ? currentDrop : null;
          activeDrag = false;
          pointerId = null;
          currentDrop = null;
          clearDropIndicators();
          if (ghostEl) {
            ghostEl.remove();
            ghostEl = null;
          }
          panelEl.classList.remove("dock-panel-dragging");
          stageEl.classList.remove("dock-dragging-active");
          if (dropOverlayEl) dropOverlayEl.classList.add("hidden");
          window.removeEventListener("pointermove", onPointerMove);
          window.removeEventListener("pointerup", onPointerUp);
          window.removeEventListener("pointercancel", onPointerCancel);
          window.removeEventListener("keydown", onKeyDown);
          if (dropToCommit) {
            applyPanelDrop(panelKey, dropToCommit);
          }
        };

        const onPointerMove = (e) => {
          if (pointerId !== null && e.pointerId !== pointerId) return;
          const dx = e.clientX - startX;
          const dy = e.clientY - startY;
          if (!activeDrag) {
            if (Math.hypot(dx, dy) < 6) return;
            activeDrag = true;
            panelEl.classList.add("dock-panel-dragging");
            stageEl.classList.add("dock-dragging-active");
            if (dropOverlayEl) dropOverlayEl.classList.remove("hidden");

            const rawTitle =
              headerEl.querySelector(".sidebar-title, h2, .section-label")?.textContent ||
              panelEl.getAttribute("aria-label") ||
              panelKey;
            const titleText = rawTitle.replace(/⠿/g, "").trim() || panelKey;
            ghostEl = document.createElement("div");
            ghostEl.className = "dock-drag-ghost";
            ghostEl.textContent = titleText;
            document.body.appendChild(ghostEl);
          }

          if (ghostEl) {
            ghostEl.style.left = `${e.clientX + 14}px`;
            ghostEl.style.top = `${e.clientY + 14}px`;
          }

          clearDropIndicators();
          currentDrop = hitTestDropTarget(e.clientX, e.clientY, panelKey);
          if (currentDrop) {
            if (currentDrop.kind === "zone" && currentDrop.targetEl) {
              currentDrop.targetEl.classList.add("active");
            } else if (currentDrop.kind === "sibling" && currentDrop.siblingEl) {
              const cls = currentDrop.vertical
                ? currentDrop.placement === "before"
                  ? "dock-drop-before"
                  : "dock-drop-after"
                : currentDrop.placement === "before"
                  ? "dock-drop-before-h"
                  : "dock-drop-after-h";
              currentDrop.siblingEl.classList.add(cls);
            }
          }
        };

        const onPointerUp = (e) => {
          if (pointerId !== null && e.pointerId !== pointerId) return;
          cleanup(activeDrag);
        };

        const onPointerCancel = () => cleanup(false);

        headerEl.addEventListener("pointerdown", (e) => {
          if (e.button !== 0) return;
          if (e.target && e.target.closest("button, input, select, a, label, .dock-mini-group")) return;
          pointerId = e.pointerId;
          startX = e.clientX;
          startY = e.clientY;
          activeDrag = false;
          currentDrop = null;
          window.addEventListener("pointermove", onPointerMove);
          window.addEventListener("pointerup", onPointerUp);
          window.addEventListener("pointercancel", onPointerCancel);
          window.addEventListener("keydown", onKeyDown);
        });
      }
    }

    function resetSizes() {
      const next = currentSanitized();
      delete next.zoneSizes;
      for (const k of panelKeys) {
        if (next[k] && "sizeRatio" in next[k]) {
          const copy = { ...next[k] };
          delete copy.sizeRatio;
          next[k] = copy;
        }
      }
      commitNext(next, false);
    }

    function init() {
      if (initialized) return;
      initialized = true;
      initZoneResizers();
      initPanelHeaderDrag();
    }

    return {
      init,
      sanitizeLayout: (raw) => sanitizeLayout(raw, defaults),
      toPersistPayload: (clean) => toPersistPayload(clean, defaults),
      applyLayout,
      refreshSplitters,
      resetSizes,
    };
  }

  global.W5cdnDockEngine = {
    VALID_DOCK_POSITIONS,
    sanitizeLayout,
    toPersistPayload,
    create,
  };
})(window);
