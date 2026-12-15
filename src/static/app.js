/**
 * @file src/static/app.js — Cockpit UI renderer controller managing the 5-zone dockable workspace, modals, tables, and live telemetry.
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
(() => {
  "use strict";

  const UI_FONTS = {
    system: '"Segoe UI", "Ubuntu", "Cantarell", "Noto Sans", system-ui, -apple-system, BlinkMacSystemFont, "Liberation Sans", sans-serif',
    humanist: '"Calibri", "Ubuntu", "Cantarell", "Trebuchet MS", "Liberation Sans", "DejaVu Sans", sans-serif',
    geometric: '"Verdana", "DejaVu Sans", "Liberation Sans", "Tahoma", "Segoe UI", sans-serif',
    serif: '"Georgia", "Liberation Serif", "DejaVu Serif", "Cambria", "Times New Roman", serif',
    mono: '"Cascadia Mono", "JetBrains Mono", "Ubuntu Mono", "Liberation Mono", "DejaVu Sans Mono", "Consolas", monospace',
  };

  const MONO_FONTS = {
    cascadia: '"Cascadia Mono", "JetBrains Mono", "Ubuntu Mono", "DejaVu Sans Mono", "Consolas", monospace',
    consolas: '"Consolas", "Liberation Mono", "DejaVu Sans Mono", "Lucida Console", monospace',
    courier: '"Courier New", "Liberation Mono", "DejaVu Sans Mono", Courier, monospace',
  };

  const DEFAULT_PANEL_LAYOUT = {
    builder: { visible: true, position: "left" },
    map: { visible: true, position: "right" },
    summary: { visible: true, position: "right" },
    footer: { visible: true },
  };

  const LAYOUT_PRESETS = {
    studio: {
      builder: { visible: true, position: "left" },
      map: { visible: true, position: "right" },
      summary: { visible: true, position: "right" },
      footer: { visible: true },
    },
    mapFocus: {
      builder: { visible: false, position: "left" },
      map: { visible: true, position: "top" },
      summary: { visible: true, position: "right" },
      footer: { visible: true },
    },
    codeplug: {
      builder: { visible: false, position: "left" },
      map: { visible: false, position: "right" },
      summary: { visible: false, position: "right" },
      footer: { visible: true },
    },
  };

  const DOCKABLE_PANELS = {
    builder: "panelBuilder",
    map: "panelMap",
    summary: "panelSummary",
  };

  const DOCK_ZONES = {
    left: "dockLeft",
    right: "dockRight",
    top: "dockTop",
    bottom: "dockBottom",
  };

  const DOCK_RESIZERS = {
    left: "resizerLeft",
    right: "resizerRight",
    top: "resizerTop",
    bottom: "resizerBottom",
  };

  const VALID_DOCK_POSITIONS = ["left", "right", "top", "bottom"];

  const BAND_PALETTE = {
    "10m": "#f97316",
    "6m": "#ec4899",
    "2m": "#10b981",
    "1.25m": "#14b8a6",
    "70cm": "#a855f7",
    "23cm": "#06b6d4",
    GMRS: "#eab308",
    Airband: "#6366f1",
    WX: "#38bdf8",
    Other: "#94a3b8",
  };

  /**
   * Gets band color.
   * @param band — band input parameter.
   */
  function getBandColor(band) {
    if (BAND_PALETTE[band]) return BAND_PALETTE[band];
    const low = String(band || "").trim().toLowerCase();
    for (const [key, color] of Object.entries(BAND_PALETTE)) {
      if (key.toLowerCase() === low) return color;
    }
    return "#10b981";
  }

  const DEFAULT_CIR_EXPORT_FIELDS = [
    { key: "number", label: "Channel Number / Slot" },
    { key: "name", label: "LCD Channel Name" },
    { key: "rxFreq", label: "RX Frequency (MHz)" },
    { key: "txFreq", label: "TX Frequency (MHz)" },
    { key: "offset", label: "Offset Frequency (MHz)" },
    { key: "offsetDir", label: "Offset Direction (+ / - / off)" },
    { key: "mode", label: "Operating Mode (FM/AM/DMR)" },
    { key: "channelType", label: "Channel Type (Analog/Digital)" },
    { key: "power", label: "TX Power (High/Mid/Low)" },
    { key: "toneMode", label: "Tone Mode (None/Tone/TSQL/DCS)" },
    { key: "ctcss", label: "TX CTCSS Tone" },
    { key: "rxCtcss", label: "RX CTCSS Tone" },
    { key: "dcs", label: "TX DCS Code" },
    { key: "rxDcs", label: "RX DCS Code" },
    { key: "dcsPolarity", label: "DCS Polarity (NN/NR/RN/RR)" },
    { key: "txTone", label: "Unified TX Tone / DCS" },
    { key: "rxTone", label: "Unified RX Tone / DCS" },
    { key: "bandwidth", label: "Bandwidth (25KHz/12.5KHz)" },
    { key: "callsign", label: "Callsign / Ident" },
    { key: "city", label: "City" },
    { key: "state", label: "State" },
    { key: "lat", label: "Latitude" },
    { key: "lon", label: "Longitude" },
    { key: "colorCode", label: "DMR Color Code" },
    { key: "timeSlot", label: "DMR Time Slot" },
    { key: "dmrId", label: "DMR Talkgroup / ID" },
    { key: "contact", label: "DMR Contact" },
    { key: "comment", label: "Comment / Notes" },
    { key: "static", label: "(Static / Fixed Value)" },
  ];

  const PRIMARY_SEQ_META = {
    ROUTE_CORRIDOR: { key: "ROUTE_PLAN", title: "Highway Route Corridor Repeaters", badge: "PRIMARY" },
    PROXIMITY_SEARCH: { key: "PROXIMITY_PLAN", title: "Radial Proximity Ring Repeaters", badge: "PRIMARY" },
    AVIATION_PLANNER: { key: "AVIATION_BLOCK", title: "Local Airport Aviation Channels", badge: "PRIMARY" },
  };

  const $ = (id) => document.getElementById(id);

  /**
   * Sanitizes panel layout.
   * @param raw — raw input parameter.
   */
  function sanitizePanelLayout(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const out = {};
    for (const key of Object.keys(DEFAULT_PANEL_LAYOUT)) {
      const def = DEFAULT_PANEL_LAYOUT[key];
      const item = src[key] && typeof src[key] === "object" ? src[key] : {};
      const entry = { visible: typeof item.visible === "boolean" ? item.visible : def.visible };
      if ("position" in def) {
        const pos = String(item.position || def.position).toLowerCase();
        entry.position = VALID_DOCK_POSITIONS.includes(pos) ? pos : def.position;
      }
      out[key] = entry;
    }
    return out;
  }

  const state = {
    prefs: {
      callsign: "N0CALL",
      operatorName: "Radio Operator",
      primaryDmrId: "",
      distanceUnit: "MILES",
      defaultRadioId: "",
      channelNamingFormat: "CITY_FREQ",
      repeaterAccess: ["OPEN"],
      repeaterMaxAgeDays: 30,
      webPort: 8000,
      theme: "shack-dark",
      ui_font: "system",
      mono_font: "cascadia",
      font_size: 14,
      lcd_font_size: 15,
      panel_layout: sanitizePanelLayout(DEFAULT_PANEL_LAYOUT),
      repeaterBookApiKeySet: false,
      repeaterBookUserAgent: "",
      defaultRepeaterBookUserAgent: "W5CDN-RadioPlanner/0.6.2 (Amateur Radio Codeplug Studio)",
      radioIdUsername: "",
      radioIdApiKeySet: false,
      qrzUsername: "",
      qrzConfigured: false,
      qrzStatus: "unverified",
      qrzVerified: false,
      has_api_key: false,
    },
    appVersion: "0.2.0",
    installMode: "source",
    updateInfo: null,
    nwsBriefingText: "",
    draftTheme: "shack-dark",
    radios: [],
    templates: [],
    recipes: [],
    cachedStates: [],
    cirExportFields: DEFAULT_CIR_EXPORT_FIELDS,
    activePlan: null,
    activeReport: null,
    reportView: "full",
    reportDrafts: { full: "", pocket: "" },
    builderMode: "ROUTE_CORRIDOR",
    waypoints: ["Tyler, TX", "Shreveport, LA", "Jackson, MS"],
    sequenceOrder: ["TEMPLATE:calling_channels", "ROUTE_PLAN", "TEMPLATE:noaa_wx_channels"],
    loadedRecipeFile: null,
    loadedRecipeName: "",
    loadedRecipeDescription: "",
    channelFilter: "ALL",
    bandFilter: "ALL",
    searchQuery: "",
    selectedSlot: null,
    checkedSlots: new Set(),
    lastCheckedSlot: null,
    leafletMap: null,
    leafletOverlayGroup: null,
    leafletChannelGroup: null,
    markerBySlot: new Map(),
    draggedEl: null,
    editingTemplateId: null,
    editingRadioId: null,
    lastExportSplitRadioId: null,
  };

  // -------------------------------------------------------------------------
  // Helpers: API, Escaping, Toasts, Clocks
  // -------------------------------------------------------------------------
  async function api(path, options = {}) {
    const opts = {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    };
    const resp = await fetch(path, opts);
    if (resp.status === 204) return null;
    const contentType = resp.headers.get("content-type") || "";
    const isJson = contentType.includes("application/json");
    const body = isJson ? await resp.json() : await resp.text();
    if (!resp.ok) {
      const msg =
        body && body.detail
          ? typeof body.detail === "string"
            ? body.detail
            : JSON.stringify(body.detail)
          : `HTTP ${resp.status}`;
      throw new Error(msg);
    }
    return body;
  }

  /**
   * Escapes special HTML characters (`&`, `<`, `>`, `"`) for safe DOM interpolation.
   * @param str — str input parameter.
   */
  function escHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  let lastErrorDialogState = { title: "Error", message: "", context: "" };

  /**
   * Shows a persistent error dialog requiring user acknowledgement, with Copy and GitHub Bug Report actions.
   */
  function showErrorDialog(title, message, context = "") {
    const cleanMsg = String(message ?? "An unexpected error occurred.").trim();
    lastErrorDialogState = {
      title: String(title || "Error"),
      message: cleanMsg,
      context: String(context || ""),
    };
    if ($("errorAlertTitle")) $("errorAlertTitle").textContent = lastErrorDialogState.title;
    if ($("errorAlertMessage")) $("errorAlertMessage").textContent = cleanMsg;
    if ($("btnErrorCopy")) $("btnErrorCopy").textContent = "Copy Error";
    $("errorAlertBackdrop")?.classList.remove("hidden");
    $("btnErrorDismiss")?.focus();
  }

  function dismissErrorDialog() {
    $("errorAlertBackdrop")?.classList.add("hidden");
  }

  async function openGitHubBugReport(opts = {}) {
    try {
      const res = await api("/api/diagnostics/bug-report", {
        method: "POST",
        body: JSON.stringify({
          title: opts.title || "",
          error: opts.error || "",
          context: opts.context || "",
        }),
      });
      if (res?.url && /^https?:\/\/\S+$/i.test(res.url)) {
        window.open(res.url, "_blank", "noopener,noreferrer");
        return res;
      }
    } catch {
      window.open("https://github.com/edenhare/w5cdn-radio-planner/issues/new", "_blank", "noopener,noreferrer");
    }
    return null;
  }

  /**
   * Handles toast. Errors open the persistent error acknowledgement dialog instead of auto-dismissing.
   * @param message — message input parameter.
   * @param type — type input parameter.
   */
  function toast(message, type = "info") {
    if (type === "error") {
      showErrorDialog("Error", message);
      return;
    }
    const stack = $("toastStack");
    if (!stack) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s";
      setTimeout(() => el.remove(), 260);
    }, 3000);
  }

  /**
   * Updates clocks.
   */
  function updateClocks() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    $("clockUtc").textContent = `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}Z`;
    const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    $("clockDate").textContent = `${pad(now.getUTCDate())} ${months[now.getUTCMonth()]}`;
    $("clockLocal").textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  }

  /**
   * Handles download text file asynchronously.
   * @param filename — filename input parameter.
   * @param content — content input parameter.
   * @param mime — mime input parameter.
   */
  async function downloadTextFile(filename, content, mime = "text/plain;charset=utf-8") {
    if (window.desktopApi && typeof window.desktopApi.saveTextFile === "function") {
      try {
        const res = await window.desktopApi.saveTextFile(filename, content);
        if (res && res.saved) return true;
        if (res && res.cancelled) return false;
      } catch {
        // fallback to browser download below
      }
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  // -------------------------------------------------------------------------
  // Theme, Fonts & 5-Zone Dockable Panel Engine (1:1 with w5cdn-net-logger)
  // -------------------------------------------------------------------------
  function invalidateMapSoon() {
    if (state.leafletMap) {
      setTimeout(() => state.leafletMap && state.leafletMap.invalidateSize(), 100);
    }
  }

  /**
   * Syncs panels modal controls.
   * @param layout — layout input parameter.
   */
  function syncPanelsModalControls(layout) {
    const clean = sanitizePanelLayout(layout);
    document.querySelectorAll("[data-panel-vis]").forEach((chk) => {
      const key = chk.dataset.panelVis;
      if (clean[key]) chk.checked = Boolean(clean[key].visible);
    });
    document.querySelectorAll("[data-set-panel-pos]").forEach((btn) => {
      const [key, pos] = (btn.dataset.setPanelPos || "").split(":");
      if (clean[key]) btn.classList.toggle("active", clean[key].position === pos);
    });
  }

  /**
   * Applys panel layout.
   * @param layout — layout input parameter.
   */
  function applyPanelLayout(layout) {
    const clean = sanitizePanelLayout(layout);

    for (const [key, panelDomId] of Object.entries(DOCKABLE_PANELS)) {
      const panelEl = $(panelDomId);
      const cfg = clean[key];
      if (!panelEl || !cfg) continue;
      const zoneEl = $(DOCK_ZONES[cfg.position] || "dockRight");
      if (zoneEl && panelEl.parentElement !== zoneEl) {
        zoneEl.appendChild(panelEl);
      }
      panelEl.classList.toggle("hidden", !cfg.visible);
    }

    for (const [zoneKey, zoneDomId] of Object.entries(DOCK_ZONES)) {
      const zoneEl = $(zoneDomId);
      if (!zoneEl) continue;
      const hasVisible = Boolean(zoneEl.querySelector(".dock-panel:not(.hidden)"));
      zoneEl.classList.toggle("hidden", !hasVisible);
      const resizerEl = $(DOCK_RESIZERS[zoneKey]);
      if (resizerEl) resizerEl.classList.toggle("hidden", !hasVisible);
    }

    document.querySelectorAll("[data-panel-dock]").forEach((btn) => {
      const [key, pos] = (btn.dataset.panelDock || "").split(":");
      if (clean[key]) btn.classList.toggle("active", clean[key].position === pos);
    });

    $("btnToggleBuilder")?.classList.remove("active");
    $("btnToggleMap")?.classList.remove("active");
    $("btnToggleSummary")?.classList.remove("active");
    $("btnToggleBuilder")?.setAttribute("aria-pressed", String(Boolean(clean.builder.visible)));
    $("btnToggleMap")?.setAttribute("aria-pressed", String(Boolean(clean.map.visible)));
    $("btnToggleSummary")?.setAttribute("aria-pressed", String(Boolean(clean.summary.visible)));

    $("shortcutFooter")?.classList.toggle("hidden", !clean.footer.visible);

    syncPanelsModalControls(clean);
    if (clean.map.visible) invalidateMapSoon();
  }

  /**
   * Saves panel layout asynchronously.
   * @param nextLayout — next layout input parameter.
   * @param quiet — quiet input parameter.
   */
  async function savePanelLayout(nextLayout, quiet = true) {
    const clean = sanitizePanelLayout(nextLayout);
    state.prefs.panel_layout = clean;
    applyPanelLayout(clean);

    try {
      const cached = JSON.parse(localStorage.getItem("rp_visual_prefs") || "{}") || {};
      cached.panel_layout = clean;
      localStorage.setItem("rp_visual_prefs", JSON.stringify(cached));
    } catch {
      // ignore storage errors
    }

    try {
      const resp = await api("/api/preferences", {
        method: "PUT",
        body: JSON.stringify({ panelLayout: clean }),
      });
      if (resp && resp.preferences) {
        state.prefs = { ...state.prefs, ...resp.preferences };
      }
      if (!quiet) toast("Panel layout saved", "success");
    } catch (err) {
      toast(`Layout save error: ${err.message}`, "error");
    }
  }

  /**
   * Toggles panel.
   * @param panelKey — panel key input parameter.
   * @param forceVisible — force visible input parameter.
   */
  function togglePanel(panelKey, forceVisible = null) {
    const next = sanitizePanelLayout(state.prefs.panel_layout);
    if (!next[panelKey]) return;
    const willShow = forceVisible === null ? !next[panelKey].visible : Boolean(forceVisible);
    next[panelKey] = { ...next[panelKey], visible: willShow };
    savePanelLayout(next, true);
  }

  /**
   * Handles move panel.
   * @param panelKey — panel key input parameter.
   * @param position — position input parameter.
   * @param ensureVisible — ensure visible input parameter.
   */
  function movePanel(panelKey, position, ensureVisible = false) {
    if (!VALID_DOCK_POSITIONS.includes(position)) return;
    const next = sanitizePanelLayout(state.prefs.panel_layout);
    if (!next[panelKey] || !("position" in next[panelKey])) return;
    next[panelKey] = {
      ...next[panelKey],
      position,
      ...(ensureVisible ? { visible: true } : {}),
    };
    savePanelLayout(next, true);
  }

  /**
   * Applys layout preset.
   * @param presetName — preset name input parameter.
   */
  function applyLayoutPreset(presetName) {
    const preset = LAYOUT_PRESETS[presetName];
    if (!preset) return;
    savePanelLayout(preset, false);
  }

  /**
   * Applys visual prefs.
   * @param p — p input parameter.
   */
  function applyVisualPrefs(p) {
    const root = document.documentElement;
    root.setAttribute("data-theme", p.theme || "shack-dark");
    root.style.setProperty("--font-sans", UI_FONTS[p.ui_font] || UI_FONTS.system);
    root.style.setProperty("--font-mono", MONO_FONTS[p.mono_font] || MONO_FONTS.cascadia);
    root.style.setProperty("--font-size", `${Number(p.font_size) || 14}px`);
    root.style.setProperty("--callsign-size", `${Number(p.lcd_font_size) || 15}px`);
    if (p.panel_layout) applyPanelLayout(p.panel_layout);
  }

  /**
   * Applys saved prefs.
   * @param prefs — prefs input parameter.
   */
  function applySavedPrefs(prefs) {
    const nextLayout = sanitizePanelLayout(prefs.panel_layout || state.prefs.panel_layout);
    state.prefs = { ...state.prefs, ...prefs, panel_layout: nextLayout };
    applyVisualPrefs(state.prefs);

    try {
      localStorage.setItem(
        "rp_visual_prefs",
        JSON.stringify({
          theme: state.prefs.theme,
          ui_font: state.prefs.ui_font,
          mono_font: state.prefs.mono_font,
          font_size: state.prefs.font_size,
          lcd_font_size: state.prefs.lcd_font_size,
          panel_layout: state.prefs.panel_layout,
        })
      );
    } catch {
      // ignore storage errors
    }

    let storedProxLoc = "";
    try {
      storedProxLoc = (localStorage.getItem("rp_last_proximity_location") || "").trim();
    } catch {
      // ignore storage errors
    }
    const preferredProxLoc = (state.prefs.lastProximityLocation || "").trim() || storedProxLoc || (state.prefs.operatorQth || "").trim() || "Dallas, TX";
    if (!state.loadedRecipeFile) {
      if ($("inCenterLocation") && (!$("inCenterLocation").value.trim() || $("inCenterLocation").value.trim() === "Dallas, TX")) {
        $("inCenterLocation").value = preferredProxLoc;
      }
      if (!state.activePlan?.active) {
        if ($("inCorridorWidth") && state.prefs.defaultCorridorWidthMiles) {
          $("inCorridorWidth").value = String(state.prefs.defaultCorridorWidthMiles);
        }
        if ($("inRadiusMiles") && state.prefs.defaultProximityRadiusMiles) {
          $("inRadiusMiles").value = String(state.prefs.defaultProximityRadiusMiles);
        }
      }
    }
    updateLookupSourcePill();
  }

  /**
   * Shows the red Configuration Required topbar pill whenever QRZ is unconfigured or invalid.
   */
  function updateLookupSourcePill() {
    const pill = $("lookupSourcePill");
    if (!pill) return;
    const needsConfig = !state.prefs.qrzConfigured || state.prefs.qrzStatus === "invalid";
    if (needsConfig) {
      pill.textContent = "Configuration Required";
      pill.classList.add("config-required");
      pill.classList.remove("hidden");
    } else {
      pill.classList.add("hidden");
      pill.classList.remove("config-required");
    }
  }

  /**
   * Renders the QRZ verification status pill next to Test QRZ Login.
   * @param status — "verified", "unverified", or "invalid".
   */
  function renderQrzStatusPill(status) {
    const pill = $("qrzStatusPill");
    if (!pill) return;
    pill.classList.remove("verified", "unverified", "failed");
    if (status === "verified") {
      pill.textContent = "Verified";
      pill.classList.add("verified");
    } else if (status === "invalid" || status === "failed") {
      pill.textContent = "Invalid";
      pill.classList.add("failed");
    } else {
      pill.textContent = "Unverified";
      pill.classList.add("unverified");
    }
  }

  // Flash-free localStorage visual bootstrap
  try {
    const cachedVisual = JSON.parse(localStorage.getItem("rp_visual_prefs") || "null");
    if (cachedVisual) {
      if (cachedVisual.panel_layout) {
        state.prefs.panel_layout = sanitizePanelLayout(cachedVisual.panel_layout);
      }
      applyVisualPrefs(cachedVisual);
    }
  } catch {
    // ignore invalid cache
  }

  // -------------------------------------------------------------------------
  // Plan Builder Panel (Modes, Waypoints, Sequence Blocks, Geolocation)
  // -------------------------------------------------------------------------
  function defaultSequenceForMode(mode) {
    if (mode === "AVIATION_PLANNER") return ["AVIATION_BLOCK", "TEMPLATE:noaa_wx_channels"];
    if (mode === "PROXIMITY_SEARCH") return ["TEMPLATE:calling_channels", "PROXIMITY_PLAN", "TEMPLATE:noaa_wx_channels"];
    return ["TEMPLATE:calling_channels", "ROUTE_PLAN", "TEMPLATE:noaa_wx_channels"];
  }

  /**
   * Sets builder mode.
   * @param mode — mode input parameter.
   * @param keepSequence — keep sequence input parameter.
   */
  function setBuilderMode(mode, keepSequence = false) {
    const upper = String(mode || "ROUTE_CORRIDOR").toUpperCase();
    state.builderMode = ["ROUTE_CORRIDOR", "PROXIMITY_SEARCH", "AVIATION_PLANNER"].includes(upper)
      ? upper
      : "ROUTE_CORRIDOR";

    document.querySelectorAll("[data-builder-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.builderMode === state.builderMode);
    });

    const isCorridor = state.builderMode === "ROUTE_CORRIDOR";
    const isAviation = state.builderMode === "AVIATION_PLANNER";
    $("builderCorridorSection").classList.toggle("hidden", !isCorridor);
    $("builderRadialSection").classList.toggle("hidden", isCorridor);
    $("builderAccessSection").classList.toggle("hidden", isAviation);
    $("radialSimplexWrap").classList.toggle("hidden", isAviation);
    $("lblCenterLocation").textContent = isAviation ? "Target City or Airport" : "Center Location / City";

    if (!keepSequence) {
      const primMeta = PRIMARY_SEQ_META[state.builderMode];
      const hasAnyPrim = state.sequenceOrder.some((k) => ["ROUTE_PLAN", "PROXIMITY_PLAN", "AVIATION_BLOCK"].includes(k));
      if (hasAnyPrim) {
        state.sequenceOrder = state.sequenceOrder.map((k) =>
          ["ROUTE_PLAN", "PROXIMITY_PLAN", "AVIATION_BLOCK"].includes(k) ? primMeta.key : k
        );
      } else {
        state.sequenceOrder = defaultSequenceForMode(state.builderMode);
      }
      if (isAviation && $("inRadiusMiles").value === "50") {
        $("inRadiusMiles").value = "35";
        if ($("inCenterLocation").value === "Dallas, TX") $("inCenterLocation").value = "Tyler, TX";
      } else if (!isAviation && !isCorridor && $("inRadiusMiles").value === "35") {
        $("inRadiusMiles").value = "50";
      }
    }
    renderSequenceList();
  }

  /**
   * Renders waypoints list.
   */
  function renderWaypointsList() {
    const list = $("waypointsList");
    list.innerHTML = state.waypoints
      .map(
        (wp, idx) => `
      <div class="drag-row" draggable="true" data-wp-idx="${idx}">
        <span class="drag-handle" title="Drag to reorder">☰</span>
        <input type="text" class="input input-sm" data-wp-input="${idx}" value="${escHtml(wp)}" placeholder="City, ST (e.g. Tyler, TX)" required />
        <button type="button" class="btn btn-ghost btn-xs" data-wp-remove="${idx}" title="Remove stop">✕</button>
      </div>`
      )
      .join("");
  }

  /**
   * Syncs waypoints from DOM.
   */
  function syncWaypointsFromDom() {
    const inputs = Array.from($("waypointsList").querySelectorAll("[data-wp-input]"));
    state.waypoints = inputs.map((el) => el.value);
  }

  /**
   * Renders sequence list.
   */
  function renderSequenceList() {
    const list = $("sequenceList");
    const primMeta = PRIMARY_SEQ_META[state.builderMode];
    list.innerHTML = state.sequenceOrder
      .map((key, idx) => {
        const isPrimary = ["ROUTE_PLAN", "PROXIMITY_PLAN", "AVIATION_BLOCK"].includes(key);
        let title = key;
        let badge = "TPL";
        if (isPrimary) {
          title = primMeta.title;
          badge = primMeta.badge;
        } else if (key.startsWith("TEMPLATE:")) {
          const tplId = key.slice(9);
          const tpl = state.templates.find((t) => t.id === tplId);
          title = tpl ? tpl.name : `Template (${tplId})`;
          badge = tpl ? tpl.tagText : "TPL";
        }
        return `
        <div class="drag-row" draggable="true" data-seq-key="${escHtml(key)}" data-seq-idx="${idx}">
          <span class="drag-handle" title="Drag to reorder">☰</span>
          <span class="seq-row-label">${escHtml(title)}</span>
          <span class="pill ${isPrimary ? "pill-emerald" : "pill-cyan"} mono">${escHtml(badge)}</span>
          ${isPrimary ? "" : `<button type="button" class="btn btn-ghost btn-xs" data-seq-remove="${idx}" title="Remove block">✕</button>`}
        </div>`;
      })
      .join("");
  }

  /**
   * Syncs sequence from DOM.
   */
  function syncSequenceFromDom() {
    const rows = Array.from($("sequenceList").querySelectorAll("[data-seq-key]"));
    state.sequenceOrder = rows.map((el) => el.dataset.seqKey);
  }

  /**
   * Renders template picker.
   */
  function renderTemplatePicker() {
    const sel = $("addTemplateSelect");
    if (!sel) return;
    sel.innerHTML = state.templates
      .map((t) => `<option value="TEMPLATE:${escHtml(t.id)}">+ ${escHtml(t.name)} [${escHtml(t.tagText)}]</option>`)
      .join("");
  }

  /**
   * Binds drag sort.
   * @param containerEl — container el input parameter.
   * @param onOrderChanged — on order changed input parameter.
   */
  function bindDragSort(containerEl, onOrderChanged) {
    containerEl.addEventListener("dragstart", (e) => {
      const row = e.target.closest(".drag-row");
      if (!row) return;
      state.draggedEl = row;
      row.classList.add("dragging");
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });
    containerEl.addEventListener("dragend", () => {
      if (state.draggedEl) {
        state.draggedEl.classList.remove("dragging");
        state.draggedEl = null;
        onOrderChanged();
      }
    });
    containerEl.addEventListener("dragover", (e) => {
      e.preventDefault();
      const target = e.target.closest(".drag-row");
      if (!state.draggedEl || !target || state.draggedEl === target || target.parentElement !== containerEl) return;
      const rect = target.getBoundingClientRect();
      const after = e.clientY - rect.top > rect.height / 2;
      containerEl.insertBefore(state.draggedEl, after ? target.nextSibling : target);
    });
  }

  /**
   * Detects current location asynchronously.
   */
  async function detectCurrentLocation() {
    const btn = $("btnUseCurrentLocation");
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = "⏳ Locating...";
    const resolveViaServer = async (url) => {
      try {
        const res = await api(url);
        if (res && res.ok && res.location) {
          $("inCenterLocation").value = res.location;
          try {
            localStorage.setItem("rp_last_proximity_location", res.location);
          } catch {
            // ignore
          }
          toast(`Detected location: ${res.location}`, "success");
          return true;
        }
      } catch {
        // fallback below
      }
      return false;
    };

    const done = () => {
      btn.disabled = false;
      btn.textContent = orig;
    };

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const ok = await resolveViaServer(`/api/geolocate?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}`);
          if (!ok) await resolveViaServer("/api/geolocate");
          done();
        },
        async () => {
          const ok = await resolveViaServer("/api/geolocate");
          if (!ok) toast("Could not detect current location automatically", "error");
          done();
        },
        { timeout: 4000 }
      );
    } else {
      const ok = await resolveViaServer("/api/geolocate");
      if (!ok) toast("Could not detect current location automatically", "error");
      done();
    }
  }

  /**
   * Handles assemble plan asynchronously.
   */
  async function assemblePlan() {
    syncWaypointsFromDom();
    syncSequenceFromDom();
    const btn = $("btnAssemblePlan");
    if (btn) btn.disabled = true;

    const accessOpts = Array.from(document.querySelectorAll("[data-access-opt]:checked")).map(
      (el) => el.dataset.accessOpt
    );

    const payload = {
      mode: state.builderMode,
      plan_name: state.loadedRecipeName || "",
      plan_description: state.loadedRecipeDescription || "",
      waypoints: state.waypoints.map((w) => w.trim()).filter(Boolean),
      corridor_width: Number($("inCorridorWidth").value) || 25,
      center_location: $("inCenterLocation").value.trim() || "Dallas, TX",
      radius_miles: Number($("inRadiusMiles").value) || 50,
      include_simplex:
        state.builderMode === "ROUTE_CORRIDOR" ? $("chkCorridorSimplex").checked : $("chkRadialSimplex").checked,
      repeater_access: accessOpts.length ? accessOpts : ["OPEN"],
      sequence_order: state.sequenceOrder,
      radio_id: state.activePlan?.radio_spec?.id || state.prefs.defaultRadioId || null,
    };

    try {
      const result = await api("/api/plan/generate", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (state.builderMode === "PROXIMITY_SEARCH" && payload.center_location) {
        state.prefs.lastProximityLocation = payload.center_location;
        try {
          localStorage.setItem("rp_last_proximity_location", payload.center_location);
        } catch {
          // ignore
        }
      }
      state.checkedSlots.clear();
      state.selectedSlot = null;
      state.channelFilter = "ALL";
      state.bandFilter = "ALL";
      renderActivePlan(result);
      toast(result.message || "Plan assembled", "success");
    } catch (err) {
      toast(`Plan assembly failed: ${err.message}`, "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // -------------------------------------------------------------------------
  // Active Plan, Target Radio Controls, Channel Table & Undo Delete
  // -------------------------------------------------------------------------
  function renderActivePlan(plan) {
    state.activePlan = plan && plan.active ? plan : null;
    const hasPlan = Boolean(state.activePlan);

    $("emptyWorkspace").classList.toggle("hidden", hasPlan);
    $("activePlanWorkspace").classList.toggle("hidden", !hasPlan);

    if (!hasPlan) {
      $("footerStatus").textContent = "RadioPlanner Cockpit • Ready";
      $("summaryMetricBadge").textContent = "No Plan";
      $("summaryRowsList").innerHTML = `<div class="mgr-card-sub">Assemble a plan to view stops, rings, and band distribution.</div>`;
      $("summaryBandBreakdown").innerHTML = "";
      $("summaryStatesLine").textContent = "";
      $("mapSubtitle").textContent = "Ready";
      clearMapLayers();
      return;
    }

    const { recipe, codeplug, radio_spec: spec, summary, notices, map_data: mapData } = state.activePlan;

    // Header
    $("planTitle").textContent = codeplug.name;
    $("planModePill").textContent = recipe.mode;
    const expandDstarBtn = $("btnPlanExpandDstar");
    if (expandDstarBtn) {
      const supportsDv =
        (spec.supportedModes || []).some((m) => String(m).toUpperCase() === "DV") ||
        (codeplug.channels || []).some((c) => String(c.mode || "").toUpperCase() === "DV");
      expandDstarBtn.classList.toggle("hidden", !supportsDv);
    }

    // Export controls
    $("exportProgrammerSelect").value = recipe.radio_target.programmer_format || spec.programmerType || "CHIRP";
    $("exportFilenameInput").value = state.activePlan.default_export_filename || "codeplug.csv";
    const hasBandBanks = Boolean(spec.bandMemoryBanks && Object.keys(spec.bandMemoryBanks).length > 0);
    if (state.lastExportSplitRadioId !== spec.id) {
      state.lastExportSplitRadioId = spec.id;
      const splitChk = $("chkExportSplitByBand");
      if (splitChk) splitChk.checked = hasBandBanks;
    }
    syncExportSplitByBandUi();

    // Notices
    const noticesWrap = $("planNoticesWrap");
    if (notices && notices.length) {
      noticesWrap.classList.remove("hidden");
      noticesWrap.innerHTML = notices
        .map(
          (n) => `
        <div class="notice-banner ${n.level === "error" ? "error" : ""}">
          <span>⚠ ${escHtml(n.message)}</span>
        </div>`
        )
        .join("");
    } else {
      noticesWrap.classList.add("hidden");
      noticesWrap.innerHTML = "";
    }

    // Target Radio Dropdown
    $("targetRadioSelect").innerHTML = state.radios
      .map(
        (r) =>
          `<option value="${escHtml(r.id)}" ${r.id === spec.id ? "selected" : ""}>${escHtml(r.brand)} ${escHtml(r.model)} (${r.maxChannels} ch, ${r.maxNameLength}c LCD)</option>`
      )
      .join("");

    // Naming Format Dropdown & Sample Preview
    const previews = state.activePlan.naming_previews || [];
    const curNaming = recipe.radio_target.naming_format || "CITY_FREQ";
    $("lcdColHeader").textContent = `LCD Name (${spec.maxNameLength}c)`;
    $("targetNamingSelect").innerHTML = previews
      .map(
        (p) =>
          `<option value="${escHtml(p.code)}" ${p.code === curNaming ? "selected" : ""}>${escHtml(p.label)} ("${escHtml(p.sample)}")</option>`
      )
      .join("");
    const activePrev = previews.find((p) => p.code === curNaming) || previews[0];
    $("targetNamingSample").textContent = activePrev ? activePrev.sample : "";

    // Band Checkboxes + Optional Standard GMRS Toggle (strictly limited to radio's supportedBands)
    const latestRadioSpec = state.radios.find((r) => r.id === spec.id);
    const effectiveSupportedBands = [];
    const seenBandKeys = new Set();
    for (const rawBand of (latestRadioSpec?.supportedBands || spec.supportedBands || [])) {
      const band = String(rawBand || "").trim();
      const key = band.toLowerCase();
      if (!band || seenBandKeys.has(key)) continue;
      seenBandKeys.add(key);
      effectiveSupportedBands.push(band);
    }
    const activeBandsLower = new Set(
      (recipe.radio_target.bands || []).map((b) => String(b || "").trim().toLowerCase())
    );
    const hasGmrsCapable = seenBandKeys.has("gmrs");
    const hasGmrsStd = hasGmrsCapable && (recipe.sequence_order || []).includes("TEMPLATE:gmrs_channels");
    let bandsHtml = `<span class="section-label">Bands:</span>`;
    bandsHtml += effectiveSupportedBands
      .map((band) => {
        const checked = activeBandsLower.has(band.toLowerCase());
        const dotColor = getBandColor(band);
        return `
        <label class="band-chip-label ${checked ? "active" : ""}">
          <input type="checkbox" data-target-band="${escHtml(band)}" ${checked ? "checked" : ""} />
          <span class="band-dot" style="background:${dotColor};"></span>
          <span>${escHtml(band)}</span>
        </label>`;
      })
      .join("");
    if (hasGmrsCapable) {
      bandsHtml += `
        <label class="band-chip-label ${hasGmrsStd ? "active" : ""}" style="margin-left:auto;" title="Include 30 official FCC GMRS channels (Ch 1-22 &amp; 15R-22R)">
          <input type="checkbox" id="chkTargetGmrsStd" ${hasGmrsStd ? "checked" : ""} />
          <span>Std GMRS (30 ch)</span>
        </label>`;
    }
    $("targetBandsRow").innerHTML = bandsHtml;

    // Mode Checkboxes directly beneath Bands (coupled with compatible bands)
    const modesRowEl = $("targetModesRow");
    if (modesRowEl) {
      const modeOrder = ["FM", "DV", "DMR", "AM", "SSB", "CW"];
      const modeLabels = { DV: "DV (D-STAR)" };
      const rawModes = [
        ...(latestRadioSpec?.supportedModes || spec.supportedModes || []),
        ...(recipe.mode === "AVIATION_PLANNER" ? ["AM"] : []),
      ];
      const normSet = new Set();
      for (const rm of rawModes) {
        const up = String(rm || "").trim().toUpperCase();
        if (!up) continue;
        if (up === "ANALOG") normSet.add("FM");
        else if (up === "D-STAR" || up === "DSTAR") normSet.add("DV");
        else normSet.add(up);
      }
      if (normSet.size === 0) normSet.add("FM");
      const effectiveSupportedModes = [];
      for (const m of modeOrder) {
        if (normSet.has(m)) {
          effectiveSupportedModes.push(m);
          normSet.delete(m);
        }
      }
      for (const extra of normSet) effectiveSupportedModes.push(extra);

      const activeModesUpper = new Set(
        (recipe.radio_target.modes || []).map((m) => {
          const up = String(m || "").trim().toUpperCase();
          if (up === "ANALOG") return "FM";
          if (up === "D-STAR" || up === "DSTAR") return "DV";
          return up;
        })
      );
      let modesHtml = `<span class="section-label">Modes:</span>`;
      modesHtml += effectiveSupportedModes
        .map((m) => {
          const checked = activeModesUpper.has(m);
          const lbl = modeLabels[m] || m;
          return `
          <label class="band-chip-label ${checked ? "active" : ""}">
            <input type="checkbox" data-target-mode="${escHtml(m)}" ${checked ? "checked" : ""} />
            <span>${escHtml(lbl)}</span>
          </label>`;
        })
        .join("");
      modesRowEl.innerHTML = modesHtml;
    }

    // Undo button state
    const canUndo = Boolean(state.activePlan.can_undo);
    $("btnUndoDelete").disabled = !canUndo;
    $("undoCountBadge").textContent = canUndo ? `(${state.activePlan.undo_count})` : "";

    // Summary Panel
    renderSummaryPanel(summary || {});

    // Map Panel
    renderMapData(mapData || {}, summary?.subtitle || "");

    // KPIs & Channels Table
    renderBandKpiStrip();
    renderChannelsTable();

    // Footer status
    const statesStr = summary?.states?.length ? ` • ${summary.states.join(", ")}` : "";
    $("footerStatus").textContent = `${spec.brand} ${spec.model} • ${codeplug.total_channels}/${spec.maxChannels} ch${statesStr}`;
  }

  /**
   * Renders summary panel.
   * @param summary — summary input parameter.
   */
  function renderSummaryPanel(summary) {
    $("summaryTitle").textContent = summary.title || "Plan Summary";
    $("summaryMetricBadge").textContent = summary.metric_badge || "Active";
    const rows = summary.rows || [];
    $("summaryRowsList").innerHTML = rows.length
      ? rows
          .map(
            (r, idx) => `
          <div class="summary-row-item">
            <span style="display:flex; align-items:center; gap:6px; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
              ${r.color ? `<span class="band-dot" style="background:${escHtml(r.color)};"></span>` : ""}
              <span>${idx + 1}. ${escHtml(r.label)}</span>
            </span>
            <span class="mono freq-rx">${escHtml(r.value)}</span>
          </div>`
          )
          .join("")
      : `<div class="mgr-card-sub">No route or ring rows available.</div>`;

    const bandCounts = summary.band_counts || {};
    $("summaryBandBreakdown").innerHTML = Object.entries(bandCounts)
      .map(
        ([band, count]) => `
        <div class="summary-band-card">
          <span style="display:flex; align-items:center; gap:6px; font-weight:700;">
            <span class="band-dot" style="background:${BAND_PALETTE[band] || "#10b981"};"></span>
            <span>${escHtml(band)}</span>
          </span>
          <strong class="mono">${count}</strong>
        </div>`
      )
      .join("");

    $("summaryStatesLine").textContent = summary.states?.length
      ? `State Datasets: ${summary.states.join(", ")}`
      : "";
  }

  /**
   * Handles channel type tag.
   * @param ch — ch input parameter.
   */
  function channelTypeTag(ch) {
    if (ch.specialType === "CALLING" || /\bCALL\b/i.test(String(ch.name || ""))) return "CALL";
    if (ch.specialType === "WX" || ch.band === "WX") return "WX";
    if (ch.specialType === "AVIATION" || ch.band === "Airband") return "AIR";
    return ch.band || "Other";
  }

  /**
   * Renders band KPI strip.
   */
  function renderBandKpiStrip() {
    const strip = $("bandKpiStrip");
    if (!state.activePlan) {
      strip.innerHTML = "";
      return;
    }
    const channels = state.activePlan.codeplug.channels || [];
    const bandCounts = state.activePlan.summary?.band_counts || {};
    let html = `<button type="button" class="stat-chip ${state.bandFilter === "ALL" ? "active" : ""}" data-kpi-band="ALL">Total <strong>${channels.length}</strong></button>`;
    for (const [band, count] of Object.entries(bandCounts)) {
      if (count > 0 || state.bandFilter === band) {
        html += `<button type="button" class="stat-chip ${state.bandFilter === band ? "active" : ""}" data-kpi-band="${escHtml(band)}">
          <span class="band-dot" style="background:${BAND_PALETTE[band] || "#10b981"};"></span>
          ${escHtml(band)} <strong>${count}</strong>
        </button>`;
      }
    }
    strip.innerHTML = html;
    renderChannelTypeFilterButtons();
  }

  /**
   * Renders channel type filter buttons.
   */
  function renderChannelTypeFilterButtons() {
    const container = $("channelTypeFilters");
    if (!container) return;
    const channels = state.activePlan?.codeplug?.channels || [];
    const tagsPresent = new Set();
    let hasSimplex = false;
    let hasDmr = false;
    let hasDstar = false;
    const modesPresent = new Set();

    for (const ch of channels) {
      tagsPresent.add(channelTypeTag(ch));
      if (ch.is_simplex) hasSimplex = true;
      const m = String(ch.mode || "FM").toUpperCase();
      modesPresent.add(m);
      if (m === "DMR") hasDmr = true;
      if (m === "DV" || m === "D-STAR" || m === "DSTAR") hasDstar = true;
    }

    const filterDefs = [{ key: "ALL", label: "All", show: true }];
    for (const [tag, label] of [
      ["CALL", "Call"],
      ["WX", "WX"],
      ["AIR", "Air"],
    ]) {
      if (tagsPresent.has(tag) || state.channelFilter === tag) {
        filterDefs.push({ key: tag, label, show: true });
      }
    }
    if (hasSimplex || state.channelFilter === "SIMPLEX") {
      filterDefs.push({ key: "SIMPLEX", label: "Simplex", show: true });
    }
    if (hasDmr || state.channelFilter === "DMR") {
      filterDefs.push({ key: "DMR", label: "DMR", show: true });
    }
    if (hasDstar || state.channelFilter === "DSTAR") {
      filterDefs.push({ key: "DSTAR", label: "D-STAR", show: true });
    }

    if (!filterDefs.some((d) => d.key === state.channelFilter)) {
      state.channelFilter = "ALL";
    }

    container.innerHTML = filterDefs
      .map(
        (d) =>
          `<button type="button" class="filter-btn ${state.channelFilter === d.key ? "active" : ""}" data-ch-filter="${escHtml(d.key)}">${escHtml(d.label)}</button>`,
      )
      .join("");
  }

  /**
   * Gets filtered channels.
   */
  function getFilteredChannels() {
    if (!state.activePlan) return [];
    const q = state.searchQuery.trim().toLowerCase();
    return (state.activePlan.codeplug.channels || []).filter((ch) => {
      if (state.bandFilter !== "ALL" && ch.band !== state.bandFilter) return false;
      const typeTag = channelTypeTag(ch);
      if (state.channelFilter === "CALL" && typeTag !== "CALL") return false;
      if (state.channelFilter === "WX" && typeTag !== "WX") return false;
      if (state.channelFilter === "AIR" && typeTag !== "AIR") return false;
      if (state.channelFilter === "SIMPLEX" && !ch.is_simplex) return false;
      if (state.channelFilter === "DMR" && String(ch.mode || "").toUpperCase() !== "DMR") return false;
      if (state.channelFilter === "DSTAR" && !["DV", "D-STAR", "DSTAR"].includes(String(ch.mode || "").toUpperCase())) return false;
      if (q) {
        const hay = `${ch.number} ${ch.name} ${ch.callsign || ""} ${ch.rxFreq} ${ch.city || ""} ${ch.state || ""} ${ch.urcall || ""} ${ch.rpt1Call || ""} ${ch.rpt2Call || ""} ${ch.comment || ""} ${ch.band} ${typeTag} ${ch.mode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  /**
   * Updates selected count UI.
   */
  function updateSelectedCountUi() {
    const count = state.checkedSlots.size;
    $("selectedCount").textContent = String(count);
    $("btnDeleteSelected").disabled = count === 0;
  }

  /**
   * Updates the memory channel usage pill in Band Telemetry & Channel Filters.
   * Turns amber at >= 80% capacity and red at >= 95% capacity.
   * @param visibleCount — currently displayed (filtered) channel count.
   */
  function updateMemoryChannelPill(visibleCount) {
    const pill = $("memoryChannelPill");
    if (!pill || !state.activePlan) return;
    const spec = state.activePlan.radio_spec || {};
    const maxCh = Math.max(1, Number(spec.maxChannels) || 999);
    const totalCh = (state.activePlan.codeplug?.channels || []).length;
    const pct = (visibleCount / maxCh) * 100;
    const pctRounded = Math.round(pct);

    pill.classList.remove("pill-emerald", "pill-amber", "pill-rose");
    if (pct >= 95) {
      pill.classList.add("pill-rose");
    } else if (pct >= 80) {
      pill.classList.add("pill-amber");
    } else {
      pill.classList.add("pill-emerald");
    }

    const prefix = visibleCount > maxCh ? "⚠ MEM " : "MEM ";
    pill.textContent = `${prefix}${visibleCount} / ${maxCh} (${pctRounded}%)`;
    const filterNote = visibleCount !== totalCh ? ` (${totalCh} assembled before filters)` : "";
    pill.title = `${spec.brand || ""} ${spec.model || ""} memory usage: ${visibleCount} of ${maxCh} slots (${pct.toFixed(1)}%)${filterNote}. Amber at 80%, red at 95%.`;
  }

  /**
   * Renders channels table.
   */
  function renderChannelsTable() {
    const tbody = $("channelsTbody");
    const rows = getFilteredChannels();
    updateMemoryChannelPill(rows.length);

    document.querySelectorAll("[data-ch-filter]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.chFilter === state.channelFilter);
    });

    if (!rows.length) {
      tbody.innerHTML = "";
      $("tableEmpty").classList.remove("hidden");
      $("selectAllChannels").checked = false;
      updateSelectedCountUi();
      return;
    }

    $("tableEmpty").classList.add("hidden");
    const allVisibleChecked = rows.every((ch) => state.checkedSlots.has(ch.number));
    $("selectAllChannels").checked = allVisibleChecked;

    tbody.innerHTML = rows
      .map((ch) => {
        const isSelected = state.selectedSlot === ch.number;
        const isChecked = state.checkedSlots.has(ch.number);
        const typeTag = channelTypeTag(ch);
        let typePill = `<span class="pill pill-emerald">${escHtml(ch.band)}</span>`;
        if (typeTag === "CALL") typePill = `<span class="pill pill-amber">CALL</span>`;
        else if (typeTag === "WX") typePill = `<span class="pill pill-cyan">WX</span>`;
        else if (typeTag === "AIR") typePill = `<span class="pill pill-violet">AIR</span>`;

        const dupText = ch.is_simplex ? "Simplex" : `${ch.offsetDir} ${Number(ch.offset).toFixed(3)}`;
        let toneText = "-";
        if (String(ch.mode || "").toUpperCase() === "DV") {
          toneText = ch.rpt1Call || ch.urcall || "D-STAR";
        } else if (["Tone", "TSQL"].includes(ch.toneMode) && ch.ctcss && ch.ctcss !== "None") {
          toneText = `${ch.toneMode} ${ch.ctcss}`;
        } else if (["DCS", "DTCS"].includes(ch.toneMode) && ch.dcs && ch.dcs !== "None") {
          toneText = `DCS ${ch.dcs}`;
        }
        const locText =
          (ch.specialType === "AVIATION" || ch.band === "Airband") && ch.comment
            ? ch.comment
            : ch.city && ch.state
              ? `${ch.city}, ${ch.state}`
              : ch.city || ch.comment || "-";
        const hasCoords = Boolean(ch.lat && ch.lon);

        return `
        <tr data-slot="${ch.number}" class="${isSelected ? "selected" : ""}">
          <td class="col-chk">
            <input type="checkbox" class="ch-row-chk" data-chk-slot="${ch.number}" ${isChecked ? "checked" : ""} aria-label="Select slot ${ch.number}" />
          </td>
          <td class="col-slot mono">${ch.number}</td>
          <td class="col-badges">${typePill} <span class="pill mono">${escHtml(ch.mode)}</span></td>
          <td class="col-lcd"><span class="lcd-badge">${escHtml(ch.name)}</span></td>
          <td class="col-call mono">${escHtml(ch.callsign || "-")}</td>
          <td class="col-freq mono freq-rx">${Number(ch.rxFreq).toFixed(5)}</td>
          <td class="col-freq mono freq-tx">${Number(ch.txFreq).toFixed(5)}</td>
          <td class="col-dup mono">${escHtml(dupText)}</td>
          <td class="col-tone mono">${escHtml(toneText)}</td>
          <td class="col-loc" title="${escHtml(locText)}">${escHtml(locText)}</td>
          <td class="col-act">
            <div class="row-actions">
              <button type="button" class="btn btn-ghost btn-xs" data-row-action="edit" title="Edit channel (E)">Edit</button>
              <button type="button" class="btn btn-ghost btn-xs" data-row-action="net-logger" title="Copy W5CDN Net Logger repeater preset JSON">NetLog</button>
              ${hasCoords ? `<button type="button" class="btn btn-ghost btn-xs" data-row-action="locate" title="Locate on map (L)">📍</button>` : ""}
              <button type="button" class="btn btn-ghost btn-xs" data-row-action="delete" title="Delete channel (Del)">✕</button>
            </div>
          </td>
        </tr>`;
      })
      .join("");
    updateSelectedCountUi();
  }

  /**
   * Updates the selected row highlight in-place without rebuilding tbody DOM,
   * preserving native double-click targeting on rows.
   */
  function syncSelectedChannelRow() {
    const tbody = $("channelsTbody");
    if (!tbody) return;
    const selected = state.selectedSlot;
    tbody.querySelectorAll("tr[data-slot]").forEach((row) => {
      row.classList.toggle("selected", selected !== null && Number(row.dataset.slot) === selected);
    });
  }

  /**
   * Updates codeplug target asynchronously.
   * @param radioChanged — radio changed input parameter.
   */
  async function updateCodeplugTarget(radioChanged = false, changed = null) {
    if (!state.activePlan) return;
    const radioId = $("targetRadioSelect").value;
    const namingFormat = $("targetNamingSelect").value;
    const bands = Array.from(document.querySelectorAll("[data-target-band]:checked")).map(
      (el) => el.dataset.targetBand
    );
    const modes = Array.from(document.querySelectorAll("[data-target-mode]:checked")).map(
      (el) => el.dataset.targetMode
    );
    const gmrsChk = $("chkTargetGmrsStd");
    const includeGmrsStd = gmrsChk ? gmrsChk.checked : false;

    try {
      const updated = await api("/api/codeplug/update", {
        method: "POST",
        body: JSON.stringify({
          radio_id: radioId,
          naming_format: namingFormat,
          bands,
          modes,
          changed,
          include_gmrs_std: includeGmrsStd,
          radio_changed: radioChanged,
        }),
      });
      state.checkedSlots.clear();
      renderActivePlan(updated);
      toast(updated.message || "Target radio updated", "success");
    } catch (err) {
      toast(`Update failed: ${err.message}`, "error");
    }
  }

  /**
   * Deletes slots asynchronously.
   * @param slots — slots input parameter.
   */
  async function deleteSlots(slots) {
    if (!slots.length) return;
    try {
      const updated = await api("/api/codeplug/delete-channels", {
        method: "POST",
        body: JSON.stringify({ slots }),
      });
      state.checkedSlots.clear();
      state.selectedSlot = null;
      renderActivePlan(updated);
      toast(updated.message || "Channels deleted", "success");
    } catch (err) {
      toast(`Delete failed: ${err.message}`, "error");
    }
  }

  /**
   * Handles undo last channel change asynchronously.
   */
  async function undoLastChannelChange() {
    if (!state.activePlan || !state.activePlan.can_undo) return;
    try {
      const updated = await api("/api/codeplug/undo-delete", { method: "POST" });
      state.checkedSlots.clear();
      renderActivePlan(updated);
      toast(updated.message || "Undone", "success");
    } catch (err) {
      toast(`Undo failed: ${err.message}`, "error");
    }
  }

  /**
   * Handles expand DMR talkgroups asynchronously.
   */
  async function expandDmrTalkgroups() {
    if (!state.activePlan) return;
    try {
      const updated = await api("/api/codeplug/expand-dmr", { method: "POST" });
      renderActivePlan(updated);
      toast(updated.message || "DMR talkgroups expanded", "success");
    } catch (err) {
      toast(`DMR expansion failed: ${err.message}`, "error");
    }
  }

  /**
   * Expands D-STAR (DV) channels across the operator's configured reflector/command presets.
   */
  async function expandDstarPresets() {
    if (!state.activePlan) return;
    try {
      const updated = await api("/api/codeplug/expand-dstar", { method: "POST" });
      renderActivePlan(updated);
      toast(updated.message || "D-STAR presets expanded", "success");
    } catch (err) {
      toast(`D-STAR expansion failed: ${err.message}`, "error");
    }
  }

  /**
   * Syncs Export button label/tooltip with the Split by Band toggle.
   */
  function syncExportSplitByBandUi() {
    const splitChk = $("chkExportSplitByBand");
    const btn = $("btnPlanExportCsv");
    if (!btn) return;
    const isSplit = Boolean(splitChk && splitChk.checked);
    btn.textContent = isSplit ? "⬇ Export Band CSVs" : "⬇ Export CSV";
    btn.title = isSplit
      ? "Download separate 1..N CSV files per RF band (for radios with per-band memory tabs) & save to ./exports/"
      : "Download CSV & save to ./exports/";
  }

  /**
   * Exports active CSV (or one consecutively numbered CSV per band when Split by Band is checked).
   */
  async function exportActiveCsv() {
    if (!state.activePlan) return;
    const programmer = $("exportProgrammerSelect").value;
    const filename = $("exportFilenameInput").value.trim() || "codeplug.csv";
    const splitByBand = Boolean($("chkExportSplitByBand")?.checked);

    try {
      if (splitByBand) {
        const res = await api("/api/codeplug/export-by-band", {
          method: "POST",
          body: JSON.stringify({ programmer_type: programmer, filename }),
        });
        const files = Array.isArray(res.files) ? res.files : [];
        if (!files.length) throw new Error("No band CSV files were generated.");

        const truncatedNotes = files
          .filter((f) => Number(f.truncatedCount || 0) > 0)
          .map((f) => `${f.band} (+${f.truncatedCount} over ${f.maxChannels}-ch bank)`);

        if (window.desktopApi && typeof window.desktopApi.saveTextFilesToFolder === "function") {
          const saveRes = await window.desktopApi.saveTextFilesToFolder(
            files.map((f) => ({ filename: f.filename, content: f.csvContent })),
            res.saved_dir || undefined
          );
          if (saveRes && saveRes.saved) {
            toast(`${res.message} → ${saveRes.dir}`, "success");
          } else if (saveRes && saveRes.cancelled) {
            toast(
              res.saved_dir
                ? `Folder save cancelled (archive copies saved to ${res.saved_dir})`
                : "Band CSV export cancelled",
              "info"
            );
          } else {
            throw new Error(saveRes?.error || "Failed to write band CSV files");
          }
        } else {
          for (let i = 0; i < files.length; i += 1) {
            const f = files[i];
            if (i > 0) await new Promise((resolve) => setTimeout(resolve, 150));
            await downloadTextFile(f.filename, f.csvContent, "text/csv;charset=utf-8");
          }
          toast(`${res.message} & saved to ./exports/`, "success");
        }
        if (truncatedNotes.length) {
          toast(`Per-band bank cap reached: ${truncatedNotes.join(", ")}`, "warning");
        }
        return;
      }

      const resp = await fetch("/api/codeplug/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ programmer_type: programmer, filename }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: `HTTP ${resp.status}` }));
        throw new Error(err.detail || `HTTP ${resp.status}`);
      }
      const csvText = await resp.text();
      const outName = filename.toLowerCase().endsWith(".csv") ? filename : `${filename}.csv`;
      const saved = await downloadTextFile(outName, csvText, "text/csv;charset=utf-8");
      if (saved) {
        toast(`Exported ${outName} (${programmer}) & saved to ./exports/`, "success");
      }
    } catch (err) {
      toast(`Export failed: ${err.message}`, "error");
    }
  }

  // -------------------------------------------------------------------------
  // Inline Channel Editor Modal
  // -------------------------------------------------------------------------
  function updateEditChannelNameCounter() {
    const maxLen = state.activePlan?.radio_spec?.maxNameLength || 8;
    const len = $("editChName").value.length;
    const el = $("editChNameCount");
    el.textContent = `${len} / ${maxLen}`;
    el.style.color = len > maxLen ? "var(--accent-rose-text)" : "var(--text-muted)";
  }

  /**
   * Syncs edit channel controls.
   */
  function syncEditChannelControls() {
    const dir = $("editChOffsetDir").value;
    const offInput = $("editChOffset");
    if (dir === "off") {
      offInput.value = "0.000";
      offInput.readOnly = true;
    } else {
      offInput.readOnly = false;
      if (Number(offInput.value || 0) === 0) {
        const rx = Number($("editChRx").value || 146.52);
        offInput.value = rx >= 1240 ? "20.000" : rx >= 420 && rx <= 470 ? "5.000" : "0.600";
      }
    }

    const tm = $("editChToneMode").value;
    const tv = $("editChToneVal");
    if (tm === "None") {
      tv.value = "None";
      tv.readOnly = true;
    } else {
      tv.readOnly = false;
      if (!tv.value || tv.value === "None") {
        tv.value = tm === "DCS" ? "023" : "100.0";
      }
    }

    const dstarSection = $("editChDstarSection");
    if (dstarSection) {
      const isDv = String($("editChMode").value || "").toUpperCase() === "DV";
      dstarSection.classList.toggle("hidden", !isDv);
      if (isDv) {
        const prefUr = (state.prefs && state.prefs.defaultDstarUrcall) || "CQCQCQ";
        const prefRpt2Mode = (state.prefs && state.prefs.defaultDstarRpt2Mode) || "GATEWAY";
        if ($("editChUrcall") && !$("editChUrcall").value.trim()) {
          $("editChUrcall").value = prefUr;
        }
        const rawCall = ($("editChCallsign").value || "").trim().toUpperCase().split(/[\s/]+/)[0] || "";
        const base = rawCall.replace(/[^A-Z0-9-]/g, "").slice(0, 7);
        if (base) {
          const rx = Number($("editChRx").value || 146.52);
          const mod = rx >= 1240 && rx <= 1300 ? "A" : rx >= 420 && rx <= 450 ? "B" : "C";
          if ($("editChRpt1") && !$("editChRpt1").value.trim()) {
            $("editChRpt1").value = `${base.padEnd(7, " ")}${mod}`;
          }
          if ($("editChRpt2") && !$("editChRpt2").value.trim() && prefRpt2Mode !== "LOCAL") {
            $("editChRpt2").value = `${base.padEnd(7, " ")}G`;
          }
        }
        renderEditDstarPresetChips();
      }
    }
  }

  /**
   * Renders clickable D-STAR URCALL quick-preset chips inside the Edit Channel modal.
   */
  function renderEditDstarPresetChips() {
    const wrap = $("editChDstarPresetChips");
    if (!wrap) return;
    const presets =
      Array.isArray(state.prefs?.dstarPresets) && state.prefs.dstarPresets.length
        ? state.prefs.dstarPresets
        : [
            { label: "Use Reflector", urcall: "CQCQCQ" },
            { label: "Info", urcall: "       I" },
            { label: "Echo", urcall: "       E" },
            { label: "Unlink", urcall: "       U" },
            { label: "REF030C", urcall: "REF030CL" },
            { label: "REF001C", urcall: "REF001CL" },
          ];
    wrap.innerHTML = presets
      .map(
        (p) =>
          `<button type="button" class="dstar-preset-chip mono" data-dstar-urcall="${escHtml(p.urcall)}" title="Set URCALL to '${escHtml(p.urcall)}'">${escHtml(p.label)} (${escHtml(p.urcall.trim())})</button>`
      )
      .join("");
  }

  /**
   * Opens edit channel modal.
   * @param slot — slot input parameter.
   */
  function openEditChannelModal(slot) {
    if (!state.activePlan) return;
    const ch = (state.activePlan.codeplug.channels || []).find((c) => c.number === slot);
    if (!ch) return;
    const maxLen = state.activePlan.radio_spec.maxNameLength || 8;

    $("editChannelTitle").textContent = `Edit Channel — Slot #${ch.number}`;
    $("editChSlot").value = String(ch.number);
    $("editChName").value = ch.name || "";
    $("editChName").maxLength = maxLen;
    $("editChCallsign").value = ch.callsign || "";
    $("editChRx").value = Number(ch.rxFreq).toFixed(5);
    $("editChOffsetDir").value = ch.is_simplex ? "off" : ch.offsetDir || "off";
    $("editChOffset").value = ch.is_simplex ? "0.000" : Number(ch.offset || 0).toFixed(3);
    $("editChMode").value = ch.mode || "FM";
    $("editChPower").value = ch.power || "High";
    $("editChToneMode").value = ch.toneMode || "None";
    $("editChToneVal").value =
      ch.toneMode === "DCS" || ch.toneMode === "DTCS"
        ? ch.dcs || "023"
        : ch.toneMode === "Tone" || ch.toneMode === "TSQL"
          ? ch.ctcss || "88.5"
          : "None";
    $("editChCity").value = ch.city || "";
    $("editChState").value = ch.state || "";
    if ($("editChUrcall")) $("editChUrcall").value = ch.urcall || "";
    if ($("editChRpt1")) $("editChRpt1").value = ch.rpt1Call || "";
    if ($("editChRpt2")) $("editChRpt2").value = ch.rpt2Call || "";
    if ($("editChDvSquelch")) {
      $("editChDvSquelch").value =
        ch.dvSquelch === "Code" || ch.dvSquelch === "Off"
          ? ch.dvSquelch
          : ch.dvCode && ch.dvCode > 0
            ? "Code"
            : state.prefs?.defaultDstarDigitalSquelch || "Off";
    }
    if ($("editChDvCode")) {
      $("editChDvCode").value =
        ch.dvCode !== null && ch.dvCode !== undefined
          ? String(ch.dvCode)
          : String(state.prefs?.defaultDstarDvCode ?? 0);
    }
    $("editChComment").value = ch.comment || "";

    updateEditChannelNameCounter();
    syncEditChannelControls();
    $("editChannelBackdrop").classList.remove("hidden");
    $("editChName").focus();
    $("editChName").select();
  }

  // -------------------------------------------------------------------------
  // Printable Channel Listing & Compact Pocket Reference Card Modal
  // -------------------------------------------------------------------------
  function formatPocketLocation(ch) {
    if ((ch.specialType === "AVIATION" || ch.band === "Airband") && ch.comment) return ch.comment;
    if (ch.city && ch.state) return `${ch.city}, ${ch.state}`;
    if (ch.city) return ch.city;
    const cleaned = String(ch.comment || "")
      .replace(/^\[[^\]]+\]\s*/, "")
      .replace(/\s+\d+(?:\.\d+)?\s*MHz\b.*$/i, "")
      .trim();
    return cleaned || "-";
  }

  /**
   * Handles populate print card.
   * @param report — report input parameter.
   * @param view — view input parameter.
   */
  function populatePrintCard(report, view = "full") {
    if (!report) return;
    if (view === "pocket") {
      const pocketRowsHtml = (report.channels || [])
        .map(
          (ch) => `
          <tr>
            <td class="mono">${ch.number}</td>
            <td class="mono"><strong>${escHtml(ch.name)}</strong></td>
            <td>${escHtml(formatPocketLocation(ch))}</td>
          </tr>`
        )
        .join("");

      $("printCardContainer").innerHTML = `
        <div class="print-card-pocket">
          <div class="print-card-header">
            <h3>RADIOPLANNER CODEPLUG REFERENCE CARD — ${escHtml(report.name)}</h3>
            <div class="mono" style="font-size:7.5pt;">
              Target Radio: ${escHtml(report.radio)} (${escHtml(report.radio_id || "")})<br/>
              Generated: ${escHtml(report.generated_at)} | Operator: ${escHtml(report.operator)}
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
            <tbody>${pocketRowsHtml}</tbody>
          </table>
        </div>
      `;
      return;
    }

    const rowsHtml = (report.channels || [])
      .map((ch) => {
        const dup = ch.is_simplex ? "Simplex" : `${ch.offsetDir}${Number(ch.offset).toFixed(3)}`;
        const tone =
          ["Tone", "TSQL"].includes(ch.toneMode) && ch.ctcss !== "None"
            ? `${ch.toneMode} ${ch.ctcss}`
            : ["DCS", "DTCS"].includes(ch.toneMode) && ch.dcs !== "None"
              ? `DCS ${ch.dcs}`
              : "CSQ";
        const loc =
          (ch.specialType === "AVIATION" || ch.band === "Airband") && ch.comment
            ? ch.comment
            : ch.city && ch.state
              ? `${ch.city}, ${ch.state}`
              : ch.city || ch.comment || "-";
        return `
          <tr>
            <td class="mono">${ch.number}</td>
            <td class="mono"><strong>${escHtml(ch.name)}</strong></td>
            <td class="mono">${escHtml(ch.callsign || "-")}</td>
            <td class="mono">${Number(ch.rxFreq).toFixed(4)}</td>
            <td class="mono">${escHtml(dup)}</td>
            <td class="mono">${escHtml(tone)}</td>
            <td class="mono">${escHtml(ch.mode)}</td>
            <td>${escHtml(loc)}</td>
          </tr>`;
      })
      .join("");

    $("printCardContainer").innerHTML = `
      <div class="print-card-header">
        <h2 style="margin:0 0 4px 0;">RadioPlanner Channel Listing — ${escHtml(report.name)}</h2>
        <div class="mono" style="font-size:9pt;">
          Target: ${escHtml(report.radio)} | Mode: ${escHtml(report.mode)} | Operator: ${escHtml(report.operator)} | Generated: ${escHtml(report.generated_at)}
        </div>
        ${report.coverage ? `<div style="font-size:9pt; margin-top:2px;">Coverage: ${escHtml(report.coverage)}</div>` : ""}
      </div>
      <table class="print-card-table">
        <thead>
          <tr>
            <th>Ch</th>
            <th>LCD Name</th>
            <th>Callsign</th>
            <th>RX (MHz)</th>
            <th>Duplex</th>
            <th>Tone / DCS</th>
            <th>Mode</th>
            <th>Location / Notes</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  /**
   * Sets report view.
   * @param view — view input parameter.
   * @param preserveCurrentDraft — preserve current draft input parameter.
   */
  function setReportView(view, preserveCurrentDraft = true) {
    const nextView = view === "pocket" ? "pocket" : "full";
    if (preserveCurrentDraft && state.activeReport) {
      state.reportDrafts[state.reportView] = $("planReportText").value;
    }
    state.reportView = nextView;
    document.querySelectorAll("[data-report-view]").forEach((btn) => {
      const active = btn.dataset.reportView === nextView;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    const labelEl = $("planReportTextLabel");
    if (labelEl) {
      labelEl.textContent =
        nextView === "pocket"
          ? "Pocket Reference Card (Compact — Editable Before Copying or Saving)"
          : "Channel Listing (Full — Editable Before Copying or Saving)";
    }
    const printBtn = $("btnReportPrint");
    if (printBtn) {
      printBtn.textContent = nextView === "pocket" ? "Print Pocket Card" : "Print Channel Listing";
    }
    $("planReportText").value = state.reportDrafts[nextView] || "";
    populatePrintCard(state.activeReport, nextView);
  }

  /**
   * Opens plan report modal asynchronously.
   */
  async function openPlanReportModal() {
    if (!state.activePlan) return;
    try {
      const report = await api("/api/codeplug/report");
      state.activeReport = report;
      state.reportDrafts = {
        full: report.text || "",
        pocket: report.pocket_text || "",
      };
      $("planReportTitle").textContent = `Channel Listing & Pocket Reference Card — ${report.name}`;
      $("reportModePill").textContent = report.mode;
      $("reportMetaStrip").innerHTML = `
        <span>Radio: <strong>${escHtml(report.radio)}</strong></span>
        <span>Programmer: <strong class="mono">${escHtml(report.programmer)}</strong></span>
        <span>LCD: <strong class="mono">${report.lcd_limit} chars</strong></span>
        <span>Operator: <strong class="mono">${escHtml(report.operator)}</strong></span>
        ${report.coverage ? `<span>Coverage: <strong>${escHtml(report.coverage)}</strong></span>` : ""}
      `;
      const k = report.kpis || {};
      $("reportKpiGrid").innerHTML = `
        <div class="report-kpi-card"><span class="report-kpi-label">Total Channels</span><span class="report-kpi-value">${k.total_channels ?? 0}</span></div>
        <div class="report-kpi-card"><span class="report-kpi-label">Memory Used</span><span class="report-kpi-value">${k.capacity_pct ?? 0}%</span></div>
        <div class="report-kpi-card"><span class="report-kpi-label">Repeaters</span><span class="report-kpi-value">${k.repeaters ?? 0}</span></div>
        <div class="report-kpi-card"><span class="report-kpi-label">Simplex</span><span class="report-kpi-value">${k.simplex ?? 0}</span></div>
        <div class="report-kpi-card"><span class="report-kpi-label">DMR</span><span class="report-kpi-value">${k.dmr ?? 0}</span></div>
        <div class="report-kpi-card"><span class="report-kpi-label">Active Bands</span><span class="report-kpi-value">${k.bands_active ?? 0}</span></div>
      `;
      setReportView(state.reportView || "full", false);
      $("planReportBackdrop").classList.remove("hidden");
    } catch (err) {
      toast(`Could not load report: ${err.message}`, "error");
    }
  }

  // -------------------------------------------------------------------------
  // Interactive Leaflet Coverage Map (Offline-Graceful + Spiderfying)
  // -------------------------------------------------------------------------
  function ensureLeafletMap() {
    if (state.leafletMap || typeof window.L === "undefined") return;
    const mapEl = $("planLeafletMap");
    if (!mapEl) return;
    const L = window.L;
    const map = L.map(mapEl).setView([32.35, -95.3], 6);

    const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    });
    const cartoDark = L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
      attribution: "&copy; OpenStreetMap &copy; CARTO",
      maxZoom: 19,
    });
    osm.addTo(map);
    L.control.layers({ "Highway / Street (OSM)": osm, "Dark Radar": cartoDark }).addTo(map);

    state.leafletMap = map;
    state.leafletOverlayGroup = L.layerGroup().addTo(map);
    state.leafletChannelGroup = L.layerGroup().addTo(map);

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => map.invalidateSize());
      ro.observe(mapEl);
    }
  }

  /**
   * Clears map layers.
   */
  function clearMapLayers() {
    if (state.leafletOverlayGroup) state.leafletOverlayGroup.clearLayers();
    if (state.leafletChannelGroup) state.leafletChannelGroup.clearLayers();
    state.markerBySlot.clear();
  }

  /**
   * Renders map data.
   * @param mapData — map data input parameter.
   * @param subtitle — subtitle input parameter.
   */
  function renderMapData(mapData, subtitle) {
    $("mapSubtitle").textContent = subtitle || "Active";
    ensureLeafletMap();
    if (!state.leafletMap || typeof window.L === "undefined") return;
    const L = window.L;

    clearMapLayers();
    const bounds = [];

    if (mapData.route_coords && mapData.route_coords.length >= 2) {
      L.polyline(mapData.route_coords, { color: "#22d3ee", weight: 4, opacity: 0.85 }).addTo(state.leafletOverlayGroup);
      mapData.route_coords.forEach((c) => bounds.push(c));
    }

    if (mapData.rings && mapData.center) {
      [...mapData.rings].reverse().forEach((rObj) => {
        const rMiles = typeof rObj === "object" ? rObj.end_mi : rObj;
        const rColor = (typeof rObj === "object" && rObj.color) || "#38bdf8";
        const circle = L.circle(mapData.center, {
          radius: rMiles * 1609.34,
          color: rColor,
          weight: 2.5,
          fillColor: rColor,
          fillOpacity: 0.06,
          dashArray: "6 4",
        }).addTo(state.leafletOverlayGroup);
        if (typeof rObj === "object" && rObj.index) {
          circle.bindTooltip(
            `<b>Ring ${rObj.index}</b> (${Number(rObj.start_mi).toFixed(0)}–${Number(rObj.end_mi).toFixed(0)} mi): ${rObj.count} ch`,
            { sticky: true }
          );
        }
      });
    }

    const wpSet = new Set();
    if (mapData.waypoints) {
      mapData.waypoints.forEach((wp, idx) => {
        bounds.push([wp.lat, wp.lon]);
        wpSet.add(`${Number(wp.lat).toFixed(3)},${Number(wp.lon).toFixed(3)}`);
        L.circleMarker([wp.lat, wp.lon], {
          radius: 7,
          fillColor: "#f59e0b",
          color: "#ffffff",
          weight: 2,
          fillOpacity: 1,
        })
          .addTo(state.leafletOverlayGroup)
          .bindPopup(`<b>Stop ${idx + 1}: ${escHtml(wp.name)}</b>`);
      });
    }

    const groups = {};
    const validChannels = (mapData.channels || []).filter((ch) => ch.lat && ch.lon);
    validChannels.forEach((ch) => {
      bounds.push([ch.lat, ch.lon]);
      const key = `${Number(ch.lat).toFixed(3)},${Number(ch.lon).toFixed(3)}`;
      if (!groups[key]) groups[key] = [];
      groups[key].push(ch);
    });

    Object.entries(groups).forEach(([key, group]) => {
      const overlapsWp = wpSet.has(key);
      const count = group.length;
      group.forEach((ch, idx) => {
        let plotLat = ch.lat;
        let plotLon = ch.lon;
        if (count > 1 || overlapsWp) {
          const ringNum = Math.floor(idx / 8) + 1;
          const itemsInRing = Math.min(8, count - (ringNum - 1) * 8);
          const angle = (2 * Math.PI * (idx % 8)) / Math.max(1, itemsInRing) + ringNum * 0.35;
          const radiusDeg = 0.014 * ringNum;
          const cosLat = Math.max(0.2, Math.cos((ch.lat * Math.PI) / 180));
          plotLat = ch.lat + radiusDeg * Math.sin(angle);
          plotLon = ch.lon + (radiusDeg / cosLat) * Math.cos(angle);
          L.polyline(
            [
              [ch.lat, ch.lon],
              [plotLat, plotLon],
            ],
            { color: "#94a3b8", weight: 1.2, opacity: 0.7, dashArray: "2 3" }
          ).addTo(state.leafletChannelGroup);
        }

        const color = ch.color || BAND_PALETTE[ch.band] || "#10b981";
        const marker = L.circleMarker([plotLat, plotLon], {
          radius: 6.5,
          fillColor: color,
          color: "#0f172a",
          weight: 1.5,
          fillOpacity: 0.95,
        }).addTo(state.leafletChannelGroup);

        marker.bindTooltip(
          `<b>#${ch.number} ${escHtml(ch.callsign || ch.name)}</b> (${Number(ch.rxFreq).toFixed(3)} MHz • ${escHtml(ch.band)})`,
          { direction: "top", offset: [0, -6] }
        );
        marker.bindPopup(
          `<div>
            <b>#${ch.number} ${escHtml(ch.name)}</b> <b>[${escHtml(ch.band)}]</b><br/>
            Callsign: <b>${escHtml(ch.callsign || "-")}</b> | RX: <b>${Number(ch.rxFreq).toFixed(4)} MHz</b> (${escHtml(ch.mode)})<br/>
            Tone: ${escHtml(ch.tone || "CSQ")} | ${escHtml(ch.location || "")}
          </div>`
        );
        state.markerBySlot.set(ch.number, marker);
      });
    });

    if (bounds.length >= 2) {
      state.leafletMap.fitBounds(bounds, { padding: [26, 26] });
    } else if (bounds.length === 1) {
      state.leafletMap.setView(bounds[0], 10);
    }
    invalidateMapSoon();
  }

  /**
   * Handles locate slot on map.
   * @param slot — slot input parameter.
   */
  function locateSlotOnMap(slot) {
    const marker = state.markerBySlot.get(slot);
    if (!marker || !state.leafletMap) {
      toast("This channel does not have map coordinates", "info");
      return;
    }
    if (!state.prefs.panel_layout?.map?.visible) {
      togglePanel("map", true);
    }
    const ll = marker.getLatLng();
    state.leafletMap.setView(ll, Math.max(state.leafletMap.getZoom(), 11));
    marker.openPopup();
  }

  // -------------------------------------------------------------------------
  // Saved Recipes Slide-Out Drawer
  // -------------------------------------------------------------------------
  function toggleRecipesDrawer(forceOpen = null) {
    const backdrop = $("recipesDrawerBackdrop");
    const isHidden = backdrop.classList.contains("hidden");
    const nextOpen = forceOpen === null ? isHidden : Boolean(forceOpen);
    backdrop.classList.toggle("hidden", !nextOpen);
    $("btnToggleRecipes").classList.toggle("active", nextOpen);
    if (nextOpen) {
      loadRecipes();
      setTimeout(() => $("recipesSearch").focus(), 40);
    }
  }

  /**
   * Loads recipes asynchronously.
   */
  async function loadRecipes() {
    try {
      const data = await api("/api/recipes");
      state.recipes = data.recipes || [];
      renderRecipesList();
    } catch (err) {
      toast(`Could not load recipes: ${err.message}`, "error");
    }
  }

  /**
   * Renders recipes list.
   */
  function renderRecipesList() {
    const q = $("recipesSearch").value.trim().toLowerCase();
    const filtered = state.recipes.filter((r) => {
      if (!q) return true;
      return `${r.name} ${r.filename} ${r.mode} ${r.description || ""}`.toLowerCase().includes(q);
    });
    $("recipeCountLabel").textContent = String(state.recipes.length);
    $("railRecipeBadge").textContent = String(state.recipes.length);

    if (!filtered.length) {
      $("recipesList").innerHTML = `<div class="table-empty">No saved recipes match your search.</div>`;
      return;
    }

    $("recipesList").innerHTML = filtered
      .map((item) => {
        let meta = "";
        if (item.mode === "ROUTE_CORRIDOR" && item.corridor) {
          meta = `${(item.corridor.waypoints || []).join(" → ")} (${item.corridor.corridor_width_miles} mi)`;
        } else if (item.mode === "PROXIMITY_SEARCH" && item.proximity) {
          meta = `${item.proximity.center_location} (${item.proximity.radius_miles} mi)`;
        } else if (item.mode === "AVIATION_PLANNER" && item.aviation) {
          meta = `${item.aviation.center_location} (${item.aviation.radius_miles} mi)`;
        }
        return `
        <div class="recipe-card ${state.loadedRecipeFile === item.filename ? "active" : ""}" data-recipe-file="${escHtml(item.filename)}">
          <div class="recipe-card-top">
            <span class="recipe-card-name" title="${escHtml(item.name)}">${escHtml(item.name)}</span>
            <span class="pill pill-blue mono">${escHtml(item.mode)}</span>
          </div>
          ${item.description ? `<div class="recipe-card-meta">${escHtml(item.description)}</div>` : ""}
          <div class="recipe-card-meta mono">${escHtml(meta || item.filename)}</div>
          <div class="recipe-card-actions">
            <button type="button" class="btn btn-primary btn-xs" data-recipe-action="load">▶ Load in Builder</button>
            <div class="plan-actions">
              <button type="button" class="btn btn-xs" data-recipe-action="save-template" title="Save this recipe's channels as a reusable Preset Template">→ Template</button>
              <button type="button" class="btn btn-xs" data-recipe-action="export" title="Export YAML copy for hand-editing">YAML</button>
              <button type="button" class="btn btn-danger btn-xs" data-recipe-action="delete">Delete</button>
            </div>
          </div>
        </div>`;
      })
      .join("");
  }

  /**
   * Applys recipe to builder.
   * @param filename — filename input parameter.
   * @param rec — rec input parameter.
   */
  function applyRecipeToBuilder(filename, rec) {
    state.loadedRecipeFile = filename;
    const mode = rec.mode === "PRESET_TEMPLATES" ? "ROUTE_CORRIDOR" : rec.mode;
    if (rec.corridor) {
      state.waypoints = rec.corridor.waypoints?.length ? [...rec.corridor.waypoints] : ["Tyler, TX", "Shreveport, LA"];
      $("inCorridorWidth").value = String(rec.corridor.corridor_width_miles ?? 25);
    }
    if (rec.proximity && mode === "PROXIMITY_SEARCH") {
      $("inCenterLocation").value = rec.proximity.center_location || "Dallas, TX";
      $("inRadiusMiles").value = String(rec.proximity.radius_miles ?? 50);
    }
    if (rec.aviation && mode === "AVIATION_PLANNER") {
      $("inCenterLocation").value = rec.aviation.center_location || "Tyler, TX";
      $("inRadiusMiles").value = String(rec.aviation.radius_miles ?? 35);
    }
    const simplex = rec.radio_target?.include_simplex !== false;
    $("chkCorridorSimplex").checked = simplex;
    $("chkRadialSimplex").checked = simplex;
    const acc = new Set(rec.radio_target?.repeater_access || ["OPEN"]);
    document.querySelectorAll("[data-access-opt]").forEach((cb) => {
      cb.checked = acc.has(cb.dataset.accessOpt);
    });
    state.loadedRecipeName = rec.name || "";
    state.loadedRecipeDescription = rec.description || "";
    state.sequenceOrder = rec.sequence_order?.length ? [...rec.sequence_order] : defaultSequenceForMode(mode);

    setBuilderMode(mode, true);
    renderWaypointsList();
    $("loadedRecipeText").textContent = `Loaded: ${filename}`;
    $("loadedRecipeBanner").classList.remove("hidden");
    if (!state.prefs.panel_layout?.builder?.visible) togglePanel("builder", true);
    toggleRecipesDrawer(false);
    toast(`Loaded recipe '${rec.name}' — click Assemble Plan & Map`, "success");
  }

  // -------------------------------------------------------------------------
  // Preset Templates Window & Inline Spreadsheet Editor
  // -------------------------------------------------------------------------
  function renderTemplatesPanel() {
    $("railTplBadge").textContent = String(state.templates.length);
    if ($("tplWindowCountPill")) {
      $("tplWindowCountPill").textContent = `${state.templates.length} template${state.templates.length === 1 ? "" : "s"}`;
    }
    renderTemplatePicker();
    const q = $("templatesSearch").value.trim().toLowerCase();
    const filtered = state.templates.filter((t) => {
      if (!q) return true;
      return `${t.name} ${t.id} ${t.tagText} ${t.description}`.toLowerCase().includes(q);
    });
    $("templatesList").innerHTML = filtered.length
      ? filtered
          .map(
            (t) => `
        <div class="mgr-card ${state.editingTemplateId === t.id ? "active" : ""}" data-tpl-id="${escHtml(t.id)}">
          <div class="mgr-card-head">
            <span class="mgr-card-title">${escHtml(t.name)}</span>
            <span class="pill pill-cyan mono">${escHtml(t.tagText)} • ${t.channelCount} ch</span>
          </div>
          <div class="mgr-card-sub">${escHtml(t.description || t.id)}</div>
          <div class="recipe-card-actions">
            <button type="button" class="btn btn-primary btn-xs" data-tpl-action="edit">Edit Channels</button>
            <div class="plan-actions">
              <button type="button" class="btn btn-xs" data-tpl-action="insert" title="Add this template block to the Plan Builder channel sequence">+ Sequence</button>
              <button type="button" class="btn btn-danger btn-xs" data-tpl-action="delete" title="Delete this template">Delete</button>
            </div>
          </div>
        </div>`
          )
          .join("")
      : `<div class="table-empty">No matching templates.</div>`;
  }

  /**
   * Creates tpl sheet row HTML.
   * @param ch — ch input parameter.
   */
  function createTplSheetRowHtml(ch = {}) {
    const offDir = ch.offsetDir || "off";
    const toneMode = ch.toneMode || "None";
    const modes = ["FM", "NFM", "AM", "DMR", "DV", "USB", "LSB", "CW"];
    const powers = ["High", "Mid", "Low"];
    const toneModes = ["None", "Tone", "TSQL", "DCS"];
    const extraMeta = {};
    for (const k of [
      "callsign",
      "city",
      "state",
      "lat",
      "lon",
      "colorCode",
      "timeSlot",
      "dmrId",
      "contact",
      "urcall",
      "rpt1Call",
      "rpt2Call",
      "dvSquelch",
      "dvCode",
    ]) {
      if (ch[k] !== undefined && ch[k] !== null && ch[k] !== "") {
        extraMeta[k] = ch[k];
      }
    }
    const metaAttr = Object.keys(extraMeta).length ? ` data-tpl-meta="${escHtml(JSON.stringify(extraMeta))}"` : "";
    return `
      <tr class="tpl-sheet-row"${metaAttr}>
        <td>
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-tpl-row="up" title="Move Up">▲</button>
            <button type="button" class="btn btn-ghost btn-xs" data-tpl-row="down" title="Move Down">▼</button>
          </div>
        </td>
        <td><input type="text" class="input input-sm mono" data-f="name" value="${escHtml(ch.name || "CH")}" required /></td>
        <td><input type="number" class="input input-sm mono" data-f="rxFreq" step="0.00001" value="${Number(ch.rxFreq ?? 146.52).toFixed(5)}" required /></td>
        <td>
          <select class="select select-sm" data-f="offsetDir">
            <option value="off" ${offDir === "off" ? "selected" : ""}>Simplex</option>
            <option value="+" ${offDir === "+" ? "selected" : ""}>+ Offset</option>
            <option value="-" ${offDir === "-" ? "selected" : ""}>- Offset</option>
          </select>
        </td>
        <td><input type="number" class="input input-sm mono" data-f="offset" step="0.005" value="${Number(ch.offset ?? 0).toFixed(3)}" ${offDir === "off" ? "readonly" : ""} /></td>
        <td>
          <select class="select select-sm" data-f="mode">
            ${modes.map((m) => `<option value="${m}" ${(ch.mode || "FM") === m ? "selected" : ""}>${m}</option>`).join("")}
          </select>
        </td>
        <td>
          <select class="select select-sm" data-f="power">
            ${powers.map((p) => `<option value="${p}" ${(ch.power || "High") === p ? "selected" : ""}>${p}</option>`).join("")}
          </select>
        </td>
        <td>
          <select class="select select-sm" data-f="toneMode">
            ${toneModes.map((tm) => `<option value="${tm}" ${toneMode === tm ? "selected" : ""}>${tm}</option>`).join("")}
          </select>
        </td>
        <td><input type="text" class="input input-sm mono" data-f="toneVal" list="standardTonesList" value="${escHtml(ch.toneVal || "None")}" ${toneMode === "None" ? "readonly" : ""} /></td>
        <td><input type="text" class="input input-sm" data-f="comment" value="${escHtml(ch.comment || "")}" /></td>
        <td><button type="button" class="btn btn-danger btn-xs" data-tpl-row="del" title="Remove row">✕</button></td>
      </tr>`;
  }

  /**
   * Handles populate template editor.
   * @param tpl — tpl input parameter.
   */
  function populateTemplateEditor(tpl = null) {
    state.editingTemplateId = tpl ? tpl.id : null;
    $("tplEditorTitle").textContent = tpl ? `Edit Template — ${tpl.name}` : "New Blank Preset Template";
    $("tplEditId").value = tpl ? tpl.id : "";
    $("tplEditId").readOnly = Boolean(tpl);
    $("tplEditName").value = tpl ? tpl.name : "";
    $("tplEditTag").value = tpl ? tpl.tagText : "CUSTOM";
    $("tplEditColor").value = tpl && tpl.tagColorHex ? tpl.tagColorHex : "#00BCD4";
    $("tplEditDesc").value = tpl ? tpl.description || "" : "";

    const channels = tpl && tpl.channels?.length
      ? tpl.channels
      : [{ name: "2m CALL", rxFreq: 146.52, offsetDir: "off", offset: 0, mode: "FM", power: "High", toneMode: "None", toneVal: "None", comment: "Simplex" }];
    $("tplEditorTbody").innerHTML = channels.map((c) => createTplSheetRowHtml(c)).join("");
    renderTemplatesPanel();
  }

  /**
   * Opens template editor modal.
   * @param tpl — tpl input parameter.
   */
  function openTemplateEditorModal(tpl = null) {
    populateTemplateEditor(tpl);
    $("templateEditorBackdrop").classList.remove("hidden");
    $("btnToggleTemplates")?.classList.add("active");
    if (!tpl) {
      $("tplEditId")?.focus();
    }
  }

  /**
   * Toggles templates window.
   * @param forceOpen — force open input parameter.
   */
  function toggleTemplatesWindow(forceOpen = null) {
    const backdrop = $("templateEditorBackdrop");
    if (!backdrop) return;
    const isOpen = !backdrop.classList.contains("hidden");
    const willOpen = forceOpen === null ? !isOpen : Boolean(forceOpen);
    if (!willOpen) {
      backdrop.classList.add("hidden");
      $("templateImportBackdrop")?.classList.add("hidden");
      $("btnToggleTemplates")?.classList.remove("active");
      return;
    }
    const existing =
      (state.editingTemplateId && state.templates.find((t) => t.id === state.editingTemplateId)) ||
      state.templates[0] ||
      null;
    populateTemplateEditor(existing);
    backdrop.classList.remove("hidden");
    $("btnToggleTemplates")?.classList.add("active");
  }

  // -------------------------------------------------------------------------
  // Radios & Hardware Specs Panel & Editor Modal (+ Custom CPS Column Mapping)
  // -------------------------------------------------------------------------
  function formatValueMapStr(valueMap) {
    if (!valueMap || typeof valueMap !== "object") return "";
    return Object.entries(valueMap)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
  }

  /**
   * Parses value map str.
   * @param raw — raw input parameter.
   */
  function parseValueMapStr(raw) {
    const out = {};
    for (const part of String(raw || "").split(",")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) out[k] = v;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  /**
   * Handles guess CIR field for header.
   * @param header — header input parameter.
   */
  function guessCirFieldForHeader(header) {
    const h = String(header || "").trim().toLowerCase();
    if (!h) return "static";
    if (/(^|[\s_-])(ch(annel)?\s*(no|num|number|#)|location|slot\s*#?)$/.test(h) || h === "no" || h === "no.") return "number";
    if (/channel\s*type|ch\s*type/.test(h)) return "channelType";
    if (/(channel|ch)\s*name|^name$|alpha|label/.test(h)) return "name";
    if (/(rx|receive|recv)\s*(freq|frequency)|^frequency$/.test(h)) return "rxFreq";
    if (/(tx|transmit)\s*(freq|frequency)/.test(h)) return "txFreq";
    if (/offset\s*dir|duplex|shift/.test(h)) return "offsetDir";
    if (/offset/.test(h)) return "offset";
    if (/bandwidth|band\s*width|bw/.test(h)) return "bandwidth";
    if (/mode/.test(h) && !/tone|cross/.test(h)) return "mode";
    if (/power|pwr/.test(h)) return "power";
    if (/tone\s*mode|^tone$/.test(h)) return "toneMode";
    if (/rx.*ctcss|ctcss.*dec|decode.*ctcss|ctone/.test(h)) return "rxCtcss";
    if (/ctcss|rtone|pl\s*tone/.test(h)) return "ctcss";
    if (/dcs\s*pol|dtcs\s*pol/.test(h)) return "dcsPolarity";
    if (/rx.*(dcs|dtcs)|(dcs|dtcs).*dec/.test(h)) return "rxDcs";
    if (/dcs|dtcs/.test(h)) return "dcs";
    if (/rx.*tone|decode/.test(h)) return "rxTone";
    if (/tx.*tone|encode/.test(h)) return "txTone";
    if (/color\s*code|^cc$/.test(h)) return "colorCode";
    if (/time\s*slot|^slot$|^ts$/.test(h)) return "timeSlot";
    if (/dmr\s*id|tg|talk\s*group/.test(h)) return "dmrId";
    if (/contact/.test(h)) return "contact";
    if (/callsign|call\s*sign/.test(h)) return "callsign";
    if (/^city$|municipality/.test(h)) return "city";
    if (/^state$/.test(h)) return "state";
    if (/^lat(itude)?$/.test(h)) return "lat";
    if (/^lon(g|gitude)?$/.test(h)) return "lon";
    if (/comment|notes?|remark/.test(h)) return "comment";
    return "static";
  }

  /**
   * Parses CSV header line.
   * @param line — line input parameter.
   */
  function parseCsvHeaderLine(line) {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out.filter(Boolean);
  }

  /**
   * Creates rad col map row HTML.
   * @param m — m input parameter.
   */
  function createRadColMapRowHtml(m = {}) {
    const fields = state.cirExportFields?.length ? state.cirExportFields : DEFAULT_CIR_EXPORT_FIELDS;
    const src = m.source || "static";
    return `
      <tr class="rad-map-row">
        <td>
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-rad-map-row="up" title="Move Up">▲</button>
            <button type="button" class="btn btn-ghost btn-xs" data-rad-map-row="down" title="Move Down">▼</button>
          </div>
        </td>
        <td><input type="text" class="input input-sm mono" data-mf="header" value="${escHtml(m.header || "")}" placeholder="e.g. RX Frequency" /></td>
        <td>
          <select class="select select-sm" data-mf="source">
            ${fields.map((f) => `<option value="${escHtml(f.key)}" ${src === f.key ? "selected" : ""}>${escHtml(f.label)}</option>`).join("")}
          </select>
        </td>
        <td><input type="text" class="input input-sm mono" data-mf="defaultValue" value="${escHtml(m.defaultValue ?? "")}" placeholder="Optional" /></td>
        <td><input type="text" class="input input-sm mono" data-mf="valueMap" value="${escHtml(formatValueMapStr(m.valueMap))}" placeholder="High=H, Mid=M, Low=L" /></td>
        <td><button type="button" class="btn btn-danger btn-xs" data-rad-map-row="del" title="Remove column">✕</button></td>
      </tr>`;
  }

  /**
   * Reads rad col map from DOM.
   */
  function readRadColMapFromDom() {
    const tbody = $("radColMapTbody");
    if (!tbody) return [];
    const out = [];
    for (const tr of tbody.querySelectorAll("tr.rad-map-row")) {
      const header = tr.querySelector('[data-mf="header"]')?.value.trim() || "";
      const source = tr.querySelector('[data-mf="source"]')?.value || "static";
      const defaultValue = tr.querySelector('[data-mf="defaultValue"]')?.value.trim() || "";
      const valueMap = parseValueMapStr(tr.querySelector('[data-mf="valueMap"]')?.value || "");
      if (!header) continue;
      const item = { header, source };
      if (defaultValue !== "") item.defaultValue = defaultValue;
      if (valueMap) item.valueMap = valueMap;
      out.push(item);
    }
    return out;
  }

  /**
   * Updates rad col map preview.
   */
  function updateRadColMapPreview() {
    const previewEl = $("radColMapPreview");
    if (!previewEl) return;
    const mappings = readRadColMapFromDom();
    if (mappings.length === 0) {
      previewEl.textContent = "No custom column mappings configured — export will use the selected programmer format's default columns.";
      return;
    }
    const maxName = Math.max(1, Math.min(32, Number($("radMaxName")?.value) || 8));
    const startSlot = Number($("radStart")?.value) === 0 ? 0 : 1;
    const sample = {
      number: String(startSlot),
      name: "Tyler 7.20".slice(0, maxName),
      rxFreq: "147.20000",
      txFreq: "147.80000",
      offset: "0.60000",
      offsetDir: "+",
      mode: "FM",
      channelType: "Analog",
      power: "High",
      toneMode: "Tone",
      ctcss: "136.5",
      rxCtcss: "",
      dcs: "",
      rxDcs: "",
      dcsPolarity: "NN",
      txTone: "136.5",
      rxTone: "",
      bandwidth: "25KHz",
      callsign: "W5ETX",
      city: "Tyler",
      state: "TX",
      lat: "32.35126",
      lon: "-95.30106",
      colorCode: "",
      timeSlot: "",
      dmrId: "",
      contact: "",
      comment: "Tyler, TX W5ETX Repeater",
    };
    const csvCell = (val) => {
      const s = String(val ?? "");
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headerRow = mappings.map((m) => csvCell(m.header)).join(",");
    const dataRow = mappings
      .map((m) => {
        let v = m.source === "static" ? (m.defaultValue ?? "") : (sample[m.source] ?? "");
        if (v === "" && m.defaultValue) v = m.defaultValue;
        if (m.valueMap) {
          if (Object.prototype.hasOwnProperty.call(m.valueMap, v)) {
            v = m.valueMap[v];
          } else {
            const low = v.toLowerCase();
            const found = Object.entries(m.valueMap).find(([k]) => k.toLowerCase() === low);
            if (found) v = found[1];
          }
        }
        if (v === "" && m.defaultValue) v = m.defaultValue;
        return csvCell(v);
      })
      .join(",");
    previewEl.textContent = `Preview (sample channel):\n${headerRow}\n${dataRow}`;
  }

  /**
   * Renders radios panel.
   */
  function renderRadiosPanel() {
    $("railRadioBadge").textContent = String(state.radios.length);
    if ($("radioWindowCountPill")) {
      $("radioWindowCountPill").textContent = `${state.radios.length} radio${state.radios.length === 1 ? "" : "s"}`;
    }
    const q = $("radiosSearch").value.trim().toLowerCase();
    const filtered = state.radios.filter((r) => {
      if (!q) return true;
      return `${r.brand} ${r.model} ${r.id} ${(r.supportedBands || []).join(" ")}`.toLowerCase().includes(q);
    });
    $("radiosList").innerHTML = filtered.length
      ? filtered
          .map(
            (r) => `
        <div class="mgr-card ${state.editingRadioId === r.id ? "active" : ""}" data-radio-id="${escHtml(r.id)}">
          <div class="mgr-card-head">
            <span class="mgr-card-title">${escHtml(r.brand)} ${escHtml(r.model)}</span>
            <span class="pill pill-emerald mono">${r.maxChannels} ch • ${r.maxNameLength}c</span>
          </div>
          <div class="mgr-card-sub mono">Start ${r.startChannel} • ${escHtml(r.programmerType)} • ${(r.supportedBands || []).join(", ")}${r.columnMappings?.length ? ` • ${r.columnMappings.length} CPS cols` : ""}</div>
          <div class="recipe-card-actions">
            <button type="button" class="btn btn-primary btn-xs" data-radio-action="edit">Edit Spec</button>
            <div class="plan-actions">
              ${state.activePlan ? `<button type="button" class="btn btn-xs" data-radio-action="target" title="Set this radio as the active codeplug target radio">Target</button>` : ""}
              <button type="button" class="btn btn-danger btn-xs" data-radio-action="delete" title="Delete this radio profile">Delete</button>
            </div>
          </div>
        </div>`
          )
          .join("")
      : `<div class="table-empty">No matching radio hardware models.</div>`;
  }

  /**
   * Handles populate radio editor.
   * @param spec — spec input parameter.
   */
  function populateRadioEditor(spec = null) {
    state.editingRadioId = spec ? spec.id : null;
    $("radioEditorTitle").textContent = spec ? `Edit Radio — ${spec.brand} ${spec.model}` : "Add Custom Radio Model";
    $("radBrand").value = spec ? spec.brand : "";
    $("radModel").value = spec ? spec.model : "";
    $("radId").value = spec ? spec.id : "";
    $("radDesc").value = spec ? spec.description || "" : "";
    $("radStart").value = String(spec ? spec.startChannel : 1);
    $("radMaxCh").value = String(spec ? spec.maxChannels : 128);
    $("radMaxName").value = String(spec ? spec.maxNameLength : 8);
    $("radProg").value = spec ? spec.programmerType : "RT_SYSTEMS";
    $("radBands").value = spec ? (spec.supportedBands || []).join(", ") : "2m, 70cm, WX";
    $("radModes").value = spec ? (spec.supportedModes || []).join(", ") : "FM, AM";
    $("radAllowDots").checked = spec ? Boolean(spec.allowDots) : true;
    $("radAllowSpaces").checked = spec ? Boolean(spec.allowSpaces) : true;
    const mappings = spec && Array.isArray(spec.columnMappings) ? spec.columnMappings : [];
    const tbody = $("radColMapTbody");
    if (tbody) {
      tbody.innerHTML = mappings.map((m) => createRadColMapRowHtml(m)).join("");
    }
    updateRadColMapPreview();
    renderRadiosPanel();
  }

  /**
   * Opens radio editor modal.
   * @param spec — spec input parameter.
   */
  function openRadioEditorModal(spec = null) {
    populateRadioEditor(spec);
    $("radioEditorBackdrop").classList.remove("hidden");
    $("btnToggleRadios")?.classList.add("active");
    if (!spec) {
      $("radBrand")?.focus();
    }
  }

  /**
   * Toggles radios window.
   * @param forceOpen — force open input parameter.
   */
  function toggleRadiosWindow(forceOpen = null) {
    const backdrop = $("radioEditorBackdrop");
    if (!backdrop) return;
    const isOpen = !backdrop.classList.contains("hidden");
    const willOpen = forceOpen === null ? !isOpen : Boolean(forceOpen);
    if (!willOpen) {
      backdrop.classList.add("hidden");
      $("btnToggleRadios")?.classList.remove("active");
      return;
    }
    const activeRadId = state.activePlan?.radio_spec?.id || state.prefs.defaultRadioId || "";
    const existing =
      (state.editingRadioId && state.radios.find((r) => r.id === state.editingRadioId)) ||
      (activeRadId && state.radios.find((r) => r.id === activeRadId)) ||
      state.radios[0] ||
      null;
    populateRadioEditor(existing);
    backdrop.classList.remove("hidden");
    $("btnToggleRadios")?.classList.add("active");
  }

  // -------------------------------------------------------------------------
  // Preferences Modal (9 Themes, Fonts, Operator, API Keys & State Cache)
  // -------------------------------------------------------------------------
  function setPrefTab(tabName) {
    const resolved = tabName === "system" ? "updates" : tabName;
    document.querySelectorAll("[data-pref-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.prefTab === resolved);
    });
    $("prefTabAppearance").classList.toggle("hidden", resolved !== "appearance");
    $("prefTabOperator").classList.toggle("hidden", resolved !== "operator");
    $("prefTabPlanner").classList.toggle("hidden", resolved !== "planner");
    $("prefTabDmr").classList.toggle("hidden", resolved !== "dmr");
    $("prefTabDstar").classList.toggle("hidden", resolved !== "dstar");
    $("prefTabQrz").classList.toggle("hidden", resolved !== "qrz");
    $("prefTabApi").classList.toggle("hidden", resolved !== "api");
    $("prefTabBackup").classList.toggle("hidden", resolved !== "backup");
    $("prefTabUpdates").classList.toggle("hidden", resolved !== "updates");
  }

  /**
   * Updates slider tip.
   * @param sliderEl — slider el input parameter.
   * @param tipEl — tip el input parameter.
   * @param valEl — val el input parameter.
   */
  function updateSliderTip(sliderEl, tipEl, valEl) {
    const val = Number(sliderEl.value);
    const min = Number(sliderEl.min);
    const max = Number(sliderEl.max);
    const pct = ((val - min) / Math.max(1, max - min)) * 100;
    tipEl.textContent = `${val}px`;
    tipEl.style.left = `${pct}%`;
    valEl.textContent = `${val}px`;
  }

  /**
   * Handles preview draft visuals.
   */
  function previewDraftVisuals() {
    applyVisualPrefs({
      theme: state.draftTheme,
      ui_font: $("prefUiFont").value,
      mono_font: $("prefMonoFont").value,
      font_size: Number($("prefFontSize").value),
      lcd_font_size: Number($("prefLcdSize").value),
    });
  }

  /**
   * Opens preferences modal.
   * @param tab — tab input parameter.
   */
  async function openPreferencesModal(tab = "appearance") {
    try {
      const fresh = await api("/api/preferences");
      if (fresh?.preferences) applySavedPrefs(fresh.preferences);
      if (Array.isArray(fresh?.cached_states)) state.cachedStates = fresh.cached_states;
    } catch {
      // fall back to in-memory prefs
    }
    state.draftTheme = state.prefs.theme || "shack-dark";
    document.querySelectorAll("[data-theme-pick]").forEach((card) => {
      card.classList.toggle("active", card.dataset.themePick === state.draftTheme);
    });
    $("prefUiFont").value = state.prefs.ui_font || "system";
    $("prefMonoFont").value = state.prefs.mono_font || "cascadia";
    $("prefFontSize").value = String(state.prefs.font_size || 14);
    $("prefLcdSize").value = String(state.prefs.lcd_font_size || 15);
    updateSliderTip($("prefFontSize"), $("prefFontSizeTip"), $("prefFontSizeVal"));
    updateSliderTip($("prefLcdSize"), $("prefLcdSizeTip"), $("prefLcdSizeVal"));

    $("prefCallsign").value = state.prefs.callsign || "N0CALL";
    $("prefOperatorName").value = state.prefs.operatorName || "Radio Operator";
    if ($("prefOperatorQth")) $("prefOperatorQth").value = state.prefs.operatorQth || "TYLER, TX";
    if ($("prefHomeGrid")) $("prefHomeGrid").value = state.prefs.homeGrid || "EM22";
    if ($("prefHomeCounty")) $("prefHomeCounty").value = state.prefs.homeCounty || "Smith";
    if ($("prefHomeState")) $("prefHomeState").value = state.prefs.homeState || "TX";
    if ($("prefLookupCacheTtl")) $("prefLookupCacheTtl").value = String(state.prefs.lookupCacheTtlDays || 30);
    $("prefDmrId").value = state.prefs.primaryDmrId || "";
    $("prefDefaultRadio").innerHTML =
      `<option value="">(None — Auto-Select)</option>` +
      state.radios
        .map(
          (r) =>
            `<option value="${escHtml(r.id)}" ${r.id === state.prefs.defaultRadioId ? "selected" : ""}>${escHtml(r.brand)} ${escHtml(r.model)} (${escHtml(r.id)})</option>`
        )
        .join("");
    $("prefNamingFormat").value = state.prefs.channelNamingFormat || "CITY_FREQ";
    $("prefDistanceUnit").value = state.prefs.distanceUnit || "MILES";
    $("prefCacheAge").value = String(state.prefs.repeaterMaxAgeDays || 30);
    if ($("prefDefaultCorridorWidth")) $("prefDefaultCorridorWidth").value = String(state.prefs.defaultCorridorWidthMiles || 25);
    if ($("prefDefaultProximityRadius")) $("prefDefaultProximityRadius").value = String(state.prefs.defaultProximityRadiusMiles || 50);
    if ($("prefDefaultDmrTgs")) $("prefDefaultDmrTgs").value = state.prefs.defaultDmrTalkgroups || "Local 9=9:2,Parrot=9990:2,Statewide=3148:1,USA Nationwide=3100:1,TAC 310=310:1";
    if ($("prefDstarUrcall")) $("prefDstarUrcall").value = state.prefs.defaultDstarUrcall || "CQCQCQ";
    if ($("prefDstarRpt2Mode")) $("prefDstarRpt2Mode").value = state.prefs.defaultDstarRpt2Mode || "GATEWAY";
    if ($("prefDstarDigitalSquelch")) $("prefDstarDigitalSquelch").value = state.prefs.defaultDstarDigitalSquelch || "Off";
    if ($("prefDstarDvCode")) $("prefDstarDvCode").value = String(state.prefs.defaultDstarDvCode ?? 0);
    if ($("prefDefaultDstarPresets")) {
      $("prefDefaultDstarPresets").value =
        state.prefs.defaultDstarPresets ||
        "Use Reflector=CQCQCQ,Info=       I,Echo=       E,Unlink=       U,REF030C=REF030CL,REF001C=REF001CL";
    }
    if ($("prefDefaultExportsDir")) $("prefDefaultExportsDir").value = state.prefs.defaultExportsDir || "";
    $("prefWebPort").value = String(state.prefs.webPort || 8000);

    $("prefRbKey").value = "";
    $("prefRbKeyStatus").textContent = state.prefs.repeaterBookApiKeySet ? "Configured" : "Not Set";
    if ($("prefRbUserAgent")) {
      $("prefRbUserAgent").value = state.prefs.repeaterBookUserAgent || "";
      if (state.prefs.defaultRepeaterBookUserAgent) {
        $("prefRbUserAgent").placeholder = `Default: ${state.prefs.defaultRepeaterBookUserAgent}`;
      }
    }
    $("prefClearRbKey").checked = false;
    $("rbTestBanner")?.classList.add("hidden");
    $("prefRadioIdUser").value = state.prefs.radioIdUsername || "";
    $("prefRadioIdKey").value = "";
    $("prefRadioIdKeyStatus").textContent = state.prefs.radioIdApiKeySet ? "Configured" : "Not Set";
    $("prefClearRadioIdKey").checked = false;
    $("prefQrzUser").value = state.prefs.qrzUsername || "";
    $("prefQrzPass").value = "";
    $("prefQrzStatus").textContent = state.prefs.qrzConfigured ? "Configured" : "Not Set";
    $("prefClearQrzPass").checked = false;
    renderQrzStatusPill(state.prefs.qrzStatus || (state.prefs.qrzVerified ? "verified" : "unverified"));
    $("qrzTestBanner").classList.add("hidden");
    renderUpdateState(state.updateInfo);
    if ($("configDirPath")) {
      $("configDirPath").textContent = state.prefs.config_dir || state.configDir || "(default config folder)";
    }
    if ($("btnOpenConfigFolder")) {
      $("btnOpenConfigFolder").classList.toggle(
        "hidden",
        !(window.desktopApi && typeof window.desktopApi.openDataFolder === "function")
      );
    }

    $("cachedStatesCount").textContent = String(state.cachedStates.length);
    $("cachedStatesList").innerHTML = state.cachedStates.length
      ? state.cachedStates
          .map(
            (st) => `
          <div class="summary-row-item">
            <span class="mono"><strong>${escHtml(st.state)}</strong> — ${escHtml(st.filename)}</span>
            <span class="mono freq-rx">${st.count} rpt (${escHtml(st.date)})</span>
          </div>`
          )
          .join("")
      : `<div class="mgr-card-sub">No cached state files on disk yet.</div>`;

    setPrefTab(tab);
    $("prefsModalBackdrop").classList.remove("hidden");
  }

  /**
   * Cancels preferences modal.
   */
  function cancelPreferencesModal() {
    applyVisualPrefs(state.prefs);
    $("prefsModalBackdrop").classList.add("hidden");
  }

  // -------------------------------------------------------------------------
  // Ham-Suite Extensions: Callsign Lookup, NWS Weather, Net Logger, Backup & Updates
  // -------------------------------------------------------------------------
  async function lookupCallsign(callsign) {
    const clean = String(callsign || "").trim().toUpperCase();
    if (!clean) {
      toast("Enter a callsign first", "error");
      return null;
    }
    try {
      return await api(`/api/lookup/${encodeURIComponent(clean)}`);
    } catch (err) {
      toast(`Lookup failed: ${err.message}`, "error");
      return null;
    }
  }

  /**
   * Handles copy channel net logger preset asynchronously.
   * @param slot — slot input parameter.
   */
  async function copyChannelNetLoggerPreset(slot) {
    try {
      const data = await api(`/api/codeplug/channels/${slot}/net-logger-preset`);
      const jsonText = JSON.stringify(data.preset, null, 2);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(jsonText);
        toast(`Copied Net Logger preset JSON for #${slot} (${data.preset.name})`, "success");
      } else {
        await downloadTextFile(`net_logger_preset_ch${slot}.json`, jsonText, "application/json;charset=utf-8");
        toast(`Saved Net Logger preset JSON for #${slot}`, "success");
      }
    } catch (err) {
      toast(`Net Logger preset export failed: ${err.message}`, "error");
    }
  }

  /**
   * Fetchs NWS plan alerts asynchronously.
   */
  async function fetchNwsPlanAlerts() {
    const listEl = $("nwsAlertsList");
    $("nwsMetaLine").textContent = "Querying api.weather.gov...";
    listEl.innerHTML = `<div class="table-empty">Loading active National Weather Service alerts...</div>`;
    try {
      const data = await api("/api/nws/plan-alerts");
      state.nwsBriefingText = data.briefing_text || "";
      const states = data.states || [];
      $("nwsStatesPill").textContent = states.length ? states.join(", ") : "NONE";
      if (!data.online) {
        $("nwsMetaLine").textContent = data.error || "Offline / NWS unreachable";
        listEl.innerHTML = `<div class="notice-banner warning">${escHtml(data.error || "Could not reach api.weather.gov.")}</div>`;
        return;
      }
      $("nwsMetaLine").textContent = `${data.count || 0} active alert(s) • Updated ${data.fetched_at || ""}`;
      if (!data.alerts || !data.alerts.length) {
        listEl.innerHTML = `<div class="nws-all-clear">✔ ALL CLEAR — No active NWS watches, warnings, or advisories for ${escHtml(states.join(", ") || "this area")}.</div>`;
        return;
      }
      listEl.innerHTML = data.alerts
        .map((a) => {
          const sevCls = `nws-sev-${String(a.severity || "unknown").toLowerCase()}`;
          return `
            <article class="nws-alert-card ${escHtml(sevCls)}">
              <div class="plan-header-row">
                <span class="nws-alert-title">${escHtml(a.event)}</span>
                <span class="pill mono">${escHtml(a.severity)}</span>
              </div>
              ${a.headline ? `<div class="nws-alert-meta">${escHtml(a.headline)}</div>` : ""}
              ${a.area ? `<div class="nws-alert-meta"><strong>Areas:</strong> ${escHtml(a.area)}</div>` : ""}
              ${a.expires ? `<div class="nws-alert-meta mono">Expires: ${escHtml(a.expires)}</div>` : ""}
              ${a.description ? `<div class="nws-alert-body">${escHtml(a.description)}</div>` : ""}
            </article>`;
        })
        .join("");
    } catch (err) {
      $("nwsMetaLine").textContent = `Error: ${err.message}`;
      listEl.innerHTML = `<div class="notice-banner warning">${escHtml(err.message)}</div>`;
    }
  }

  /**
   * Opens NWS weather modal.
   */
  function openNwsWeatherModal() {
    $("nwsAlertsBackdrop").classList.remove("hidden");
    fetchNwsPlanAlerts();
  }

  /**
   * Tests repeater book key asynchronously.
   */
  async function testRepeaterBookKey() {
    const banner = $("rbTestBanner");
    if (!banner) return;
    banner.className = "qrz-test-banner";
    banner.textContent = "Testing RepeaterBook REST API key...";
    banner.classList.remove("hidden");
    try {
      const uaInput = $("prefRbUserAgent");
      const res = await api("/api/preferences/test-repeaterbook", {
        method: "POST",
        body: JSON.stringify({
          repeaterBookApiKey: $("prefRbKey").value.trim() || null,
          repeaterBookUserAgent: uaInput ? uaInput.value.trim() : undefined,
        }),
      });
      banner.className = `qrz-test-banner ${res.ok ? "ok" : "err"}`;
      banner.textContent = res.message || (res.ok ? "RepeaterBook API key verified" : "RepeaterBook API key test failed");
    } catch (err) {
      banner.className = "qrz-test-banner err";
      banner.textContent = `RepeaterBook test failed: ${err.message}`;
    }
  }

  /**
   * Tests QRZ credentials asynchronously.
   */
  async function testQrzCredentials() {
    const banner = $("qrzTestBanner");
    banner.className = "qrz-test-banner";
    banner.textContent = "Testing QRZ XML login...";
    banner.classList.remove("hidden");

    const userVal = $("prefQrzUser").value.trim();
    const passVal = $("prefQrzPass").value.trim();
    const clearPass = $("prefClearQrzPass").checked;
    if (userVal !== (state.prefs.qrzUsername || "") || passVal || clearPass) {
      try {
        const saved = await api("/api/preferences", {
          method: "PUT",
          body: JSON.stringify({
            qrzUsername: userVal,
            ...(passVal && !clearPass ? { qrzPassword: passVal } : {}),
            clearQrzPassword: clearPass,
          }),
        });
        if (saved?.preferences) {
          applySavedPrefs(saved.preferences);
          $("prefQrzPass").value = "";
          $("prefQrzStatus").textContent = state.prefs.qrzConfigured ? "Configured" : "Not Set";
          $("prefClearQrzPass").checked = false;
        }
      } catch (err) {
        banner.className = "qrz-test-banner err";
        banner.textContent = `Could not save credentials: ${err.message}`;
        renderQrzStatusPill("invalid");
        return;
      }
    }

    try {
      const res = await api("/api/preferences/test-qrz", {
        method: "POST",
        body: JSON.stringify({}),
      });
      banner.className = `qrz-test-banner ${res.ok ? "ok" : "err"}`;
      banner.textContent = res.message || (res.ok ? "QRZ login OK" : "QRZ login failed");
      state.prefs.qrzVerified = Boolean(res.ok);
      state.prefs.qrzStatus = res.ok ? "verified" : "invalid";
      renderQrzStatusPill(state.prefs.qrzStatus);
      updateLookupSourcePill();
    } catch (err) {
      banner.className = "qrz-test-banner err";
      banner.textContent = `QRZ test failed: ${err.message}`;
      state.prefs.qrzVerified = false;
      state.prefs.qrzStatus = "invalid";
      renderQrzStatusPill("invalid");
      updateLookupSourcePill();
    }
  }

  /**
   * Handles download config backup asynchronously.
   */
  async function downloadConfigBackup() {
    const includeTokens = $("chkBackupIncludeTokens").checked;
    try {
      const resp = await fetch(`/api/backup/export?include_tokens=${includeTokens ? "true" : "false"}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const cd = resp.headers.get("content-disposition") || "";
      const match = cd.match(/filename="([^"]+)"/);
      const fname = match ? match[1] : "radioplanner_backup.zip";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`Downloaded backup archive ${fname}`, "success");
    } catch (err) {
      toast(`Backup export failed: ${err.message}`, "error");
    }
  }

  /**
   * Restores config backup asynchronously.
   * @param file — file input parameter.
   */
  async function restoreConfigBackup(file) {
    if (!file) return;
    if (!window.confirm(`Restore RadioPlanner configuration from "${file.name}"? A pre-restore snapshot will be saved automatically.`)) {
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const resp = await fetch("/api/backup/restore", {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body: buf,
      });
      const body = await resp.json();
      if (!resp.ok) throw new Error(body.detail || `HTTP ${resp.status}`);
      if (body.preferences) applySavedPrefs(body.preferences);
      if (body.radios) state.radios = body.radios;
      if (body.templates) state.templates = body.templates;
      if (body.recipes) state.recipes = body.recipes;
      renderTemplatesPanel();
      renderRadiosPanel();
      renderRecipesList();
      if (body.active_plan && body.active_plan.active) {
        renderActivePlan(body.active_plan);
      } else if (state.activePlan) {
        renderActivePlan(state.activePlan);
      }
      toast(body.message || "Configuration restored", "success");
    } catch (err) {
      toast(`Backup restore failed: ${err.message}`, "error");
    }
  }

  /**
   * Renders update state.
   * @param info — info input parameter.
   */
  function renderUpdateState(info) {
    state.updateInfo = info;
    const curVer = info?.current_version || state.appVersion || "0.2.1";
    const mode = info?.install_mode || state.installMode || "source";
    const modeLabel =
      {
        standalone: "STANDALONE",
        electron: "STANDALONE",
        git: "GIT CHECKOUT",
        source: "SOURCE ARCHIVE",
      }[mode] || String(mode).toUpperCase();

    if ($("updateVersionPill")) $("updateVersionPill").textContent = `v${curVer}`;

    const topVerEl = $("rpVersionPill");
    if (topVerEl) {
      const hasUpdate = Boolean(info && info.update_available);
      topVerEl.textContent = `v${curVer}`;
      topVerEl.classList.toggle("update-available", hasUpdate);
      topVerEl.classList.toggle("up-to-date", Boolean(info && !info.update_available));
      topVerEl.title = hasUpdate
        ? `W5CDN RadioPlanner v${curVer} — Update v${info.latest_version} available! Click to open Application Updates`
        : `Running W5CDN RadioPlanner v${curVer} (${modeLabel.toLowerCase()}) — click to check for updates`;
    }

    if (!info) return;
    $("updateStatusText").textContent = info.message || "Update status checked.";

    const link = $("updateReleaseLink");
    if (info.release_url) {
      link.href = info.release_url;
      link.classList.remove("hidden");
    } else {
      link.classList.add("hidden");
    }

    const notes = $("updateReleaseNotes");
    if (info.update_available && info.release_notes) {
      notes.textContent = info.release_notes;
      notes.classList.remove("hidden");
    } else {
      notes.textContent = "";
      notes.classList.add("hidden");
    }

    const canInstall = Boolean(info.update_available && info.can_self_update);
    const applyBtn = $("btnApplyUpdate");
    if (applyBtn) {
      applyBtn.classList.toggle("hidden", !canInstall);
      if (canInstall) {
        const verLabel = info.latest_version ? ` v${String(info.latest_version).replace(/^v/i, "")}` : "";
        applyBtn.textContent = `Download & Install${verLabel}`;
      }
    }

    const banner = $("btnUpdateBanner");
    if (banner) {
      if (info.update_available && info.latest_version) {
        banner.textContent = `Update ${info.latest_version} is available`;
        banner.classList.remove("hidden");
      } else {
        banner.classList.add("hidden");
      }
    }
  }

  /**
   * Opens updates in preferences.
   */
  function openUpdatesInPreferences() {
    openPreferencesModal("updates");
    if (state.updateInfo) {
      renderUpdateState(state.updateInfo);
    } else {
      checkAppUpdates(false);
    }
    const card = $("updateSectionCard");
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.classList.remove("update-card-highlight");
      void card.offsetWidth;
      card.classList.add("update-card-highlight");
      setTimeout(() => card.classList.remove("update-card-highlight"), 2200);
    }
    const applyBtn = $("btnApplyUpdate");
    if (applyBtn && !applyBtn.classList.contains("hidden") && !applyBtn.disabled) {
      applyBtn.focus({ preventScroll: true });
    } else {
      $("btnCheckUpdate")?.focus({ preventScroll: true });
    }
  }

  /**
   * Checks app updates asynchronously.
   * @param quiet — quiet input parameter.
   */
  async function checkAppUpdates(quiet = false) {
    const btn = $("btnCheckUpdate");
    if (btn && !quiet) {
      btn.disabled = true;
      btn.textContent = "Checking...";
    }
    if (!quiet) $("updateStatusText").textContent = "Checking GitHub Releases...";
    try {
      const info = await api("/api/update/check");
      renderUpdateState(info);
      if (!quiet) toast(info.message || "Update check complete", info.update_available ? "success" : "info");
    } catch (err) {
      if (!quiet) {
        $("updateStatusText").textContent = `Update check failed: ${err.message}`;
        toast(`Update check failed: ${err.message}`, "error");
      }
    } finally {
      if (btn && !quiet) {
        btn.disabled = false;
        btn.textContent = "Check for Updates";
      }
    }
  }

  function renderUpdateProgress(prog) {
    const wrap = $("updateProgressWrap");
    const bar = $("updateProgressBar");
    const meta = $("updateProgressMeta");
    if (!wrap || !bar || !meta) return;
    if (!prog || prog.stage === "idle") {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    const pct = typeof prog.percent === "number" ? Math.max(0, Math.min(100, prog.percent)) : (prog.stage === "installing" ? 100 : 12);
    bar.style.width = `${pct}%`;
    meta.textContent = prog.message || "Updating...";
    if (prog.message) $("updateStatusText").textContent = prog.message;
  }

  /**
   * Applys app update asynchronously.
   */
  async function applyAppUpdate() {
    const info = state.updateInfo;
    const mode = info?.install_mode || state.installMode || "source";
    const hasInstallerAsset = Boolean(info?.asset_url && info?.checksum_url);
    const useInstaller = mode === "standalone" || mode === "electron" || hasInstallerAsset;
    const targetVer = info?.latest_version ? `v${String(info.latest_version).replace(/^v/i, "")}` : "the latest version";
    const promptText = useInstaller
      ? `Download, SHA-256 verify, and install ${targetVer}?\n\nA backup (radioplanner.pre_update.bak) will be created automatically, and W5CDN RadioPlanner will install the update and restart.`
      : `Fast-forward this Git checkout to ${targetVer}?\n\nA backup (radioplanner.pre_update.bak) will be created automatically before pulling.`;
    if (!window.confirm(promptText)) {
      return;
    }
    const applyBtn = $("btnApplyUpdate");
    const checkBtn = $("btnCheckUpdate");
    if (applyBtn) {
      applyBtn.disabled = true;
      applyBtn.textContent = "Downloading...";
    }
    if (checkBtn) checkBtn.disabled = true;
    renderUpdateProgress({ stage: "checking", percent: 5, message: `Starting update to ${targetVer}...` });

    const pollTimer = setInterval(async () => {
      try {
        const p = await api("/api/update/progress");
        if (p && p.stage && p.stage !== "idle") {
          renderUpdateProgress(p);
          if (applyBtn) {
            if (p.stage === "downloading" && typeof p.percent === "number") {
              applyBtn.textContent = `Downloading ${p.percent}%...`;
            } else if (p.stage === "verifying") {
              applyBtn.textContent = "Verifying SHA-256...";
            } else if (p.stage === "backing_up") {
              applyBtn.textContent = "Backing up...";
            } else if (p.stage === "installing") {
              applyBtn.textContent = "Installing & Restarting...";
            }
          }
        }
      } catch {
        // ignore transient poll errors while closing
      }
    }, 250);

    try {
      const res = await api("/api/update/apply", { method: "POST" });
      $("updateStatusText").textContent = res.message || "Update applied. Restarting...";
      renderUpdateProgress({ stage: "installing", percent: 100, message: res.message || "Installing update and restarting..." });
      $("btnUpdateBanner")?.classList.add("hidden");
      $("rpVersionPill")?.classList.remove("update-available");
      $("rpVersionPill")?.classList.add("up-to-date");
      toast(res.message || "Update verified. Installing and restarting...", "success");
      if (applyBtn) {
        applyBtn.textContent = "Installing & Restarting...";
      }
    } catch (err) {
      renderUpdateProgress({ stage: "idle" });
      $("updateStatusText").textContent = `Update failed: ${err.message}`;
      toast(`Update failed: ${err.message}`, "error");
      if (applyBtn) {
        applyBtn.disabled = false;
        renderUpdateState(state.updateInfo);
      }
    } finally {
      clearInterval(pollTimer);
      if (checkBtn) checkBtn.disabled = false;
    }
  }

  // -------------------------------------------------------------------------
  // Modal Management & Keyboard Navigation Helpers
  // -------------------------------------------------------------------------
  const ALL_OVERLAY_IDS = [
    "panelsModalBackdrop",
    "prefsModalBackdrop",
    "editChannelBackdrop",
    "planReportBackdrop",
    "templateEditorBackdrop",
    "templateImportBackdrop",
    "radioEditorBackdrop",
    "saveRecipeBackdrop",
    "saveRecipeAsTemplateBackdrop",
    "nwsAlertsBackdrop",
    "shortcutsBackdrop",
    "recipesDrawerBackdrop",
  ];

  /**
   * Handles any overlay open.
   */
  function anyOverlayOpen() {
    return ALL_OVERLAY_IDS.some((id) => !$(id).classList.contains("hidden"));
  }

  /**
   * Closes all overlays.
   */
  function closeAllOverlays() {
    if (!$("prefsModalBackdrop").classList.contains("hidden")) {
      cancelPreferencesModal();
    }
    ALL_OVERLAY_IDS.forEach((id) => $(id).classList.add("hidden"));
    $("btnToggleRecipes")?.classList.remove("active");
    $("btnToggleTemplates")?.classList.remove("active");
    $("btnToggleRadios")?.classList.remove("active");
  }

  /**
   * Handles is typing element.
   * @param el — el input parameter.
   */
  function isTypingElement(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
  }

  /**
   * Handles move row selection.
   * @param delta — delta input parameter.
   */
  function moveRowSelection(delta) {
    const rows = getFilteredChannels();
    if (!rows.length) return;
    const idx = rows.findIndex((c) => c.number === state.selectedSlot);
    const nextIdx = idx === -1 ? (delta > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, idx + delta));
    state.selectedSlot = rows[nextIdx].number;
    syncSelectedChannelRow();
    const tr = document.querySelector(`tr[data-slot="${state.selectedSlot}"]`);
    if (tr) tr.scrollIntoView({ block: "nearest" });
  }

  // -------------------------------------------------------------------------
  // Dock Resizers (Drag-to-Resize 5-Zone Stage)
  // -------------------------------------------------------------------------
  function initDockResizers() {
    const stage = $("cockpitStage");
    document.querySelectorAll("[data-resize-zone]").forEach((handle) => {
      const zone = handle.dataset.resizeZone;
      let dragging = false;

      handle.addEventListener("pointerdown", (e) => {
        dragging = true;
        handle.classList.add("dragging");
        handle.setPointerCapture(e.pointerId);
      });

      handle.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const rect = stage.getBoundingClientRect();
        const root = document.documentElement;
        if (zone === "left") {
          const w = Math.max(220, Math.min(rect.width - 320, e.clientX - rect.left - 8));
          root.style.setProperty("--dock-left-w", `${Math.round(w)}px`);
        } else if (zone === "right") {
          const w = Math.max(220, Math.min(rect.width - 320, rect.right - e.clientX - 8));
          root.style.setProperty("--dock-right-w", `${Math.round(w)}px`);
        } else if (zone === "top") {
          const h = Math.max(120, Math.min(rect.height - 200, e.clientY - rect.top - 8));
          root.style.setProperty("--dock-top-h", `${Math.round(h)}px`);
        } else if (zone === "bottom") {
          const h = Math.max(120, Math.min(rect.height - 200, rect.bottom - e.clientY - 8));
          root.style.setProperty("--dock-bottom-h", `${Math.round(h)}px`);
        }
      });

      const stop = () => {
        if (!dragging) return;
        dragging = false;
        handle.classList.remove("dragging");
        invalidateMapSoon();
      };
      handle.addEventListener("pointerup", stop);
      handle.addEventListener("pointercancel", stop);
    });
  }

  // -------------------------------------------------------------------------
  // Event Wiring
  // -------------------------------------------------------------------------
  function bindEvents() {
    // Topbar
    $("rpVersionPill")?.addEventListener("click", openUpdatesInPreferences);
    $("rpVersionPill")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openUpdatesInPreferences();
      }
    });
    $("btnUpdateBanner").addEventListener("click", openUpdatesInPreferences);

    // Left Navigation Rail
    $("btnToggleRecipes").addEventListener("click", () => toggleRecipesDrawer());
    $("btnCloseRecipesDrawer").addEventListener("click", () => toggleRecipesDrawer(false));
    $("recipesDrawerBackdrop").addEventListener("click", (e) => {
      if (e.target === $("recipesDrawerBackdrop")) toggleRecipesDrawer(false);
    });
    $("btnNewPlan").addEventListener("click", () => {
      state.loadedRecipeFile = null;
      state.loadedRecipeName = "";
      state.loadedRecipeDescription = "";
      $("loadedRecipeBanner").classList.add("hidden");
      if (!state.prefs.panel_layout?.builder?.visible) togglePanel("builder", true);
      toast("Plan Builder reset for new plan");
    });
    $("btnToggleBuilder").addEventListener("click", () => togglePanel("builder"));
    $("btnToggleMap").addEventListener("click", () => togglePanel("map"));
    $("btnToggleSummary").addEventListener("click", () => togglePanel("summary"));
    $("btnToggleTemplates").addEventListener("click", () => toggleTemplatesWindow());
    $("btnToggleRadios").addEventListener("click", () => toggleRadiosWindow());
    $("btnRailPanels").addEventListener("click", () => $("panelsModalBackdrop").classList.remove("hidden"));
    $("btnShortcuts").addEventListener("click", () => $("shortcutsBackdrop").classList.remove("hidden"));
    $("btnOpenPrefs").addEventListener("click", () => openPreferencesModal("appearance"));

    // Empty Workspace Quick-Start Presets
    document.querySelectorAll("[data-quick-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setBuilderMode(btn.dataset.quickMode, false);
        if (!state.prefs.panel_layout?.builder?.visible) togglePanel("builder", true);
        assemblePlan();
      });
    });
    $("btnEmptyOpenRecipes").addEventListener("click", () => toggleRecipesDrawer(true));

    // Dock Panel 4-Way Move & Hide Buttons
    document.querySelectorAll("[data-panel-dock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [key, pos] = btn.dataset.panelDock.split(":");
        movePanel(key, pos, true);
      });
    });
    document.querySelectorAll("[data-panel-hide]").forEach((btn) => {
      btn.addEventListener("click", () => togglePanel(btn.dataset.panelHide, false));
    });

    // Collapsible Dock Panel Bodies & Center Stage Sub-Panes
    const savedCollapsed = (() => {
      try {
        return JSON.parse(localStorage.getItem("rp_collapsed_panes") || "{}") || {};
      } catch {
        return {};
      }
    })();

    const persistCollapsedState = () => {
      try {
        localStorage.setItem("rp_collapsed_panes", JSON.stringify(savedCollapsed));
      } catch {
        // ignore storage errors
      }
    };

    document.querySelectorAll("[data-collapse-panel]").forEach((btn) => {
      const panelId = btn.dataset.collapsePanel;
      const panelEl = $(panelId);
      if (!panelEl) return;
      const applyDockCollapse = (collapsed) => {
        panelEl.classList.toggle("pane-collapsed", collapsed);
        btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
        btn.textContent = collapsed ? "▸" : "▾";
        invalidateMapSoon();
      };
      if (savedCollapsed[`dock:${panelId}`] === true) {
        applyDockCollapse(true);
      }
      btn.addEventListener("click", () => {
        const nextCollapsed = !panelEl.classList.contains("pane-collapsed");
        savedCollapsed[`dock:${panelId}`] = nextCollapsed;
        persistCollapsedState();
        applyDockCollapse(nextCollapsed);
      });
    });

    document.querySelectorAll("[data-toggle-pane]").forEach((btn) => {
      const paneId = btn.dataset.togglePane;
      const paneEl = $(paneId);
      if (!paneEl) return;
      const isSpecs = paneId === "planSpecsLine";
      const applyPaneCollapse = (collapsed) => {
        paneEl.classList.toggle("hidden", collapsed);
        btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
        btn.textContent = isSpecs
          ? collapsed
            ? "▸ Specs"
            : "▾ Specs"
          : collapsed
            ? "▸ Expand"
            : "▾ Collapse";
      };
      if (savedCollapsed[`pane:${paneId}`] === true) {
        applyPaneCollapse(true);
      }
      const togglePane = () => {
        const nextCollapsed = !paneEl.classList.contains("hidden");
        savedCollapsed[`pane:${paneId}`] = nextCollapsed;
        persistCollapsedState();
        applyPaneCollapse(nextCollapsed);
      };
      btn.addEventListener("click", togglePane);
      const headerStrip = btn.closest(".pane-header-strip");
      if (headerStrip) {
        headerStrip.addEventListener("dblclick", (e) => {
          if (e.target.closest("button")) return;
          togglePane();
        });
      }
    });

    document.querySelectorAll("details.collapsible-pane[data-pane-key]").forEach((detailsEl) => {
      const key = `details:${detailsEl.dataset.paneKey}`;
      if (savedCollapsed[key] === true) {
        detailsEl.removeAttribute("open");
      }
      detailsEl.addEventListener("toggle", () => {
        savedCollapsed[key] = !detailsEl.open;
        persistCollapsedState();
      });
    });

    // Panels & Layout Modal
    document.querySelectorAll("[data-layout-preset]").forEach((btn) => {
      btn.addEventListener("click", () => applyLayoutPreset(btn.dataset.layoutPreset));
    });
    document.querySelectorAll("[data-panel-vis]").forEach((chk) => {
      chk.addEventListener("change", () => togglePanel(chk.dataset.panelVis, chk.checked));
    });
    document.querySelectorAll("[data-set-panel-pos]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [key, pos] = btn.dataset.setPanelPos.split(":");
        movePanel(key, pos, false);
      });
    });

    // Close Modal Buttons
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const modalId = btn.dataset.closeModal;
        $(modalId)?.classList.add("hidden");
        if (modalId === "templateEditorBackdrop") {
          $("templateImportBackdrop")?.classList.add("hidden");
          $("btnToggleTemplates")?.classList.remove("active");
        } else if (modalId === "radioEditorBackdrop") {
          $("btnToggleRadios")?.classList.remove("active");
        }
      });
    });

    // Builder Controls
    document.querySelectorAll("[data-builder-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setBuilderMode(btn.dataset.builderMode, false));
    });
    $("inCenterLocation")?.addEventListener("change", () => {
      const val = $("inCenterLocation").value.trim();
      if (val && state.builderMode === "PROXIMITY_SEARCH") {
        try {
          localStorage.setItem("rp_last_proximity_location", val);
        } catch {
          // ignore
        }
      }
    });
    $("btnResetBuilderDefaults").addEventListener("click", () => {
      state.loadedRecipeFile = null;
      state.loadedRecipeName = "";
      state.loadedRecipeDescription = "";
      $("loadedRecipeBanner").classList.add("hidden");
      state.waypoints = ["Tyler, TX", "Shreveport, LA", "Jackson, MS"];
      $("inCorridorWidth").value = String(state.prefs.defaultCorridorWidthMiles || 25);
      $("inCenterLocation").value = state.prefs.lastProximityLocation || state.prefs.operatorQth || "Dallas, TX";
      $("inRadiusMiles").value = String(state.prefs.defaultProximityRadiusMiles || 50);
      state.sequenceOrder = defaultSequenceForMode(state.builderMode);
      renderWaypointsList();
      renderSequenceList();
    });
    $("btnAddWaypoint").addEventListener("click", () => {
      syncWaypointsFromDom();
      state.waypoints.push("");
      renderWaypointsList();
      const inputs = $("waypointsList").querySelectorAll("[data-wp-input]");
      if (inputs.length) inputs[inputs.length - 1].focus();
    });
    $("btnReverseWaypoints").addEventListener("click", () => {
      syncWaypointsFromDom();
      state.waypoints.reverse();
      renderWaypointsList();
    });
    $("waypointsList").addEventListener("click", (e) => {
      const rem = e.target.closest("[data-wp-remove]");
      if (!rem) return;
      syncWaypointsFromDom();
      if (state.waypoints.length <= 2) {
        toast("At least 2 waypoints are required for a route corridor", "error");
        return;
      }
      state.waypoints.splice(Number(rem.dataset.wpRemove), 1);
      renderWaypointsList();
    });
    bindDragSort($("waypointsList"), () => {
      syncWaypointsFromDom();
      renderWaypointsList();
    });

    $("btnInsertTemplateBlock").addEventListener("click", () => {
      const val = $("addTemplateSelect").value;
      if (!val || state.sequenceOrder.includes(val)) return;
      state.sequenceOrder.push(val);
      renderSequenceList();
    });
    $("sequenceList").addEventListener("click", (e) => {
      const rem = e.target.closest("[data-seq-remove]");
      if (!rem) return;
      state.sequenceOrder.splice(Number(rem.dataset.seqRemove), 1);
      renderSequenceList();
    });
    bindDragSort($("sequenceList"), () => {
      syncSequenceFromDom();
      renderSequenceList();
    });

    $("btnUseCurrentLocation").addEventListener("click", detectCurrentLocation);
    $("plannerForm").addEventListener("submit", (e) => {
      e.preventDefault();
      assemblePlan();
    });

    // Live Target Radio / Naming / Bands / Modes Controls
    $("targetRadioSelect").addEventListener("change", () => updateCodeplugTarget(true));
    $("targetNamingSelect").addEventListener("change", () => updateCodeplugTarget(false));
    $("targetBandsRow").addEventListener("change", (e) => {
      const target = e.target;
      if (target && target.dataset && target.dataset.targetBand) {
        updateCodeplugTarget(false, { kind: "band", value: target.dataset.targetBand, checked: target.checked });
      } else if (target && target.id === "chkTargetGmrsStd") {
        updateCodeplugTarget(false, { kind: "band", value: "GMRS", checked: target.checked });
      } else {
        updateCodeplugTarget(false);
      }
    });
    $("targetModesRow")?.addEventListener("change", (e) => {
      const target = e.target;
      if (target && target.dataset && target.dataset.targetMode) {
        updateCodeplugTarget(false, { kind: "mode", value: target.dataset.targetMode, checked: target.checked });
      } else {
        updateCodeplugTarget(false);
      }
    });

    // Active Plan Actions
    $("btnPlanWeather")?.addEventListener("click", openNwsWeatherModal);
    $("btnPlanExpandDmr").addEventListener("click", expandDmrTalkgroups);
    $("btnPlanExpandDstar")?.addEventListener("click", expandDstarPresets);
    $("editChDstarPresetChips")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-dstar-urcall]");
      if (!btn || !$("editChUrcall")) return;
      $("editChUrcall").value = btn.dataset.dstarUrcall || "CQCQCQ";
      $("editChUrcall").focus();
    });
    $("btnPlanReport").addEventListener("click", openPlanReportModal);
    $("btnPlanExportCsv").addEventListener("click", exportActiveCsv);
    $("chkExportSplitByBand")?.addEventListener("change", syncExportSplitByBandUi);
    const openSaveRecipeModal = () => {
      if (!state.activePlan) {
        toast("Assemble a plan before saving a recipe", "error");
        return;
      }
      $("saveRecName").value = state.activePlan.recipe.name || "Saved_Plan";
      $("saveRecDesc").value = state.activePlan.recipe.description || "";
      $("saveRecipeBackdrop").classList.remove("hidden");
      $("saveRecName").focus();
      $("saveRecName").select();
    };
    $("btnPlanSaveRecipe").addEventListener("click", openSaveRecipeModal);
    $("btnDrawerSaveRecipe").addEventListener("click", openSaveRecipeModal);

    // Save Recipe / Active Plan as Preset Template Modal
    const slugifyTemplateId = (raw) =>
      String(raw || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 64);

    const defaultTagForMode = (mode) => {
      const up = String(mode || "").toUpperCase();
      if (up === "ROUTE_CORRIDOR") return "ROUTE";
      if (up === "PROXIMITY_SEARCH") return "PROX";
      if (up === "AVIATION_PLANNER") return "AIR";
      return "RECIPE";
    };

    const isEmbeddedTemplateCh = (ch) => {
      if (ch.specialType === "CALLING" || ch.specialType === "CUSTOM") return true;
      if ((ch.specialType === "WX" || ch.specialType === "GMRS") && (ch.lat === null || ch.lat === undefined) && (ch.lon === null || ch.lon === undefined)) {
        return true;
      }
      return false;
    };

    let saveTplIdTouched = false;
    const syncSaveTplOverwriteHint = () => {
      const slug = slugifyTemplateId($("saveTplId").value);
      const exists = Boolean(slug && state.templates.some((t) => t.id === slug));
      $("saveTplOverwriteHint").classList.toggle("hidden", !exists);
    };

    const openSaveAsTemplateModal = (savedRecipeItem = null) => {
      saveTplIdTouched = false;
      $("saveTplInsertSequence").checked = false;
      $("saveTplOpenEditor").checked = false;

      if (savedRecipeItem) {
        const defaultName = savedRecipeItem.name || savedRecipeItem.filename.replace(/\.(yaml|yml)$/i, "");
        $("saveTplSourceRecipe").value = savedRecipeItem.filename;
        $("saveTplSourceInfo").textContent = `Source: Saved Recipe (${savedRecipeItem.filename}) • Resolves channels on save`;
        $("saveTplName").value = defaultName;
        $("saveTplId").value = slugifyTemplateId(defaultName) || "recipe_template";
        $("saveTplTag").value = defaultTagForMode(savedRecipeItem.mode);
        $("saveTplColor").value = "#10b981";
        $("saveTplDesc").value = savedRecipeItem.description || `Saved from recipe ${savedRecipeItem.filename}`;
        $("saveTplScopePrimaryLabel").textContent = "Primary recipe channels only (excludes Calling, WX & template blocks)";
        $("saveTplScopeAllLabel").textContent = "All assembled channels (includes Calling, WX & template blocks)";
        const isPresetOnly = String(savedRecipeItem.mode || "").toUpperCase() === "PRESET_TEMPLATES";
        $("saveTplScopePrimary").checked = !isPresetOnly;
        $("saveTplScopeAll").checked = isPresetOnly;
      } else {
        if (!state.activePlan) {
          toast("Assemble a plan before saving as a template", "error");
          return;
        }
        const rec = state.activePlan.recipe || {};
        const channels = state.activePlan.codeplug?.channels || [];
        const totalCount = channels.length;
        const primaryCount = channels.filter((c) => !isEmbeddedTemplateCh(c)).length;
        const defaultName = rec.name || "Saved_Plan_Template";
        $("saveTplSourceRecipe").value = "";
        $("saveTplSourceInfo").textContent = `Source: Active Plan (${rec.mode || "PLAN"}) • ${primaryCount} primary / ${totalCount} total channels`;
        $("saveTplName").value = defaultName;
        $("saveTplId").value = slugifyTemplateId(defaultName) || "plan_template";
        $("saveTplTag").value = defaultTagForMode(rec.mode);
        $("saveTplColor").value = "#10b981";
        $("saveTplDesc").value = rec.description || state.activePlan.summary?.subtitle || "";
        $("saveTplScopePrimaryLabel").textContent = `Primary recipe channels only (${primaryCount} ch — excludes Calling, WX & template blocks)`;
        $("saveTplScopeAllLabel").textContent = `All assembled channels (${totalCount} ch — entire current codeplug)`;
        $("saveTplScopePrimary").checked = primaryCount > 0;
        $("saveTplScopeAll").checked = primaryCount === 0;
      }

      syncSaveTplOverwriteHint();
      $("saveRecipeAsTemplateBackdrop").classList.remove("hidden");
      $("saveTplName").focus();
      $("saveTplName").select();
    };

    $("btnPlanSaveTemplate").addEventListener("click", () => openSaveAsTemplateModal(null));
    $("saveTplName").addEventListener("input", () => {
      if (!saveTplIdTouched) {
        $("saveTplId").value = slugifyTemplateId($("saveTplName").value);
        syncSaveTplOverwriteHint();
      }
    });
    $("saveTplId").addEventListener("input", () => {
      saveTplIdTouched = true;
      syncSaveTplOverwriteHint();
    });
    $("saveRecipeAsTemplateForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const submitBtn = $("btnConfirmSaveAsTemplate");
      const prevText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = "Saving...";
      try {
        const sourceRecipe = $("saveTplSourceRecipe").value.trim();
        const scope = $("saveTplScopeAll").checked ? "all" : "primary";
        const payload = {
          id: slugifyTemplateId($("saveTplId").value.trim()),
          name: $("saveTplName").value.trim(),
          tagText: $("saveTplTag").value.trim().toUpperCase() || "RECIPE",
          tagColorHex: $("saveTplColor").value || "#10b981",
          description: $("saveTplDesc").value.trim(),
          scope,
        };
        const endpoint = sourceRecipe
          ? `/api/recipes/${encodeURIComponent(sourceRecipe)}/save-as-template`
          : "/api/plan/save-as-template";
        const res = await api(endpoint, {
          method: "POST",
          body: JSON.stringify(payload),
        });
        state.templates = res.templates || state.templates;
        renderTemplatesPanel();
        if ($("saveTplInsertSequence").checked && res.id) {
          const seqKey = `TEMPLATE:${res.id}`;
          if (!state.sequenceOrder.includes(seqKey)) {
            state.sequenceOrder.push(seqKey);
            renderSequenceList();
          }
        }
        $("saveRecipeAsTemplateBackdrop").classList.add("hidden");
        toast(res.message || `Saved template '${payload.name}'`, "success");
        if ($("saveTplOpenEditor").checked && res.id) {
          const savedTpl = state.templates.find((t) => t.id === res.id) || null;
          if (savedTpl) {
            toggleRecipesDrawer(false);
            openTemplateEditorModal(savedTpl);
          }
        }
      } catch (err) {
        toast(`Save as template failed: ${err.message}`, "error");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = prevText;
      }
    });
    $("saveRecipeForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const newName = $("saveRecName").value.trim();
        const newDesc = $("saveRecDesc").value.trim();
        const res = await api("/api/recipes/save", {
          method: "POST",
          body: JSON.stringify({
            name: newName,
            description: newDesc,
          }),
        });
        state.recipes = res.recipes || state.recipes;
        state.loadedRecipeName = newName;
        state.loadedRecipeDescription = newDesc;
        if (res.active_plan && res.active_plan.active) {
          renderActivePlan(res.active_plan);
        } else if (state.activePlan && newName) {
          state.activePlan.recipe.name = newName;
          state.activePlan.recipe.description = newDesc;
          state.activePlan.codeplug.name = newName;
          $("planTitle").textContent = newName;
        }
        renderRecipesList();
        $("saveRecipeBackdrop").classList.add("hidden");
        toast(res.message || "Recipe saved", "success");
      } catch (err) {
        toast(`Recipe save failed: ${err.message}`, "error");
      }
    });

    // Filter Toolbar, Band KPIs, Multi-Select Delete & Undo
    $("bandKpiStrip").addEventListener("click", (e) => {
      const chip = e.target.closest("[data-kpi-band]");
      if (!chip) return;
      state.bandFilter = chip.dataset.kpiBand;
      renderBandKpiStrip();
      renderChannelsTable();
    });
    $("channelTypeFilters")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ch-filter]");
      if (!btn) return;
      state.channelFilter = btn.dataset.chFilter;
      renderChannelTypeFilterButtons();
      renderChannelsTable();
    });
    $("searchChannels").addEventListener("input", () => {
      state.searchQuery = $("searchChannels").value;
      renderChannelsTable();
    });
    $("selectAllChannels").addEventListener("change", (e) => {
      const rows = getFilteredChannels();
      if (e.target.checked) rows.forEach((ch) => state.checkedSlots.add(ch.number));
      else rows.forEach((ch) => state.checkedSlots.delete(ch.number));
      renderChannelsTable();
    });
    $("btnDeleteSelected").addEventListener("click", () => deleteSlots(Array.from(state.checkedSlots)));
    $("btnUndoDelete").addEventListener("click", undoLastChannelChange);

    // Channel Table Interactions (Shift+Click Multi-Select, Row Selection, Edit, Locate, Delete)
    $("channelsTbody").addEventListener("click", (e) => {
      const tr = e.target.closest("tr[data-slot]");
      if (!tr) return;
      const slot = Number(tr.dataset.slot);

      const chk = e.target.closest("[data-chk-slot]");
      if (chk) {
        const rows = getFilteredChannels();
        if (e.shiftKey && state.lastCheckedSlot !== null && state.lastCheckedSlot !== slot) {
          const i1 = rows.findIndex((c) => c.number === state.lastCheckedSlot);
          const i2 = rows.findIndex((c) => c.number === slot);
          if (i1 !== -1 && i2 !== -1) {
            const [lo, hi] = [Math.min(i1, i2), Math.max(i1, i2)];
            for (let i = lo; i <= hi; i += 1) {
              if (chk.checked) state.checkedSlots.add(rows[i].number);
              else state.checkedSlots.delete(rows[i].number);
            }
          }
        } else {
          if (chk.checked) state.checkedSlots.add(slot);
          else state.checkedSlots.delete(slot);
        }
        state.lastCheckedSlot = slot;
        renderChannelsTable();
        return;
      }

      const act = e.target.closest("[data-row-action]");
      state.selectedSlot = slot;
      syncSelectedChannelRow();
      if (act) {
        const action = act.dataset.rowAction;
        if (action === "edit") openEditChannelModal(slot);
        else if (action === "net-logger") copyChannelNetLoggerPreset(slot);
        else if (action === "locate") locateSlotOnMap(slot);
        else if (action === "delete") deleteSlots([slot]);
        return;
      }
    });

    $("channelsTbody").addEventListener("dblclick", (e) => {
      const tr = e.target.closest("tr[data-slot]");
      if (tr && !e.target.closest("button, input, .col-chk")) {
        const slot = Number(tr.dataset.slot);
        state.selectedSlot = slot;
        syncSelectedChannelRow();
        openEditChannelModal(slot);
      }
    });

    // Inline Channel Editor Form
    $("editChName").addEventListener("input", updateEditChannelNameCounter);
    $("editChOffsetDir").addEventListener("change", syncEditChannelControls);
    $("editChToneMode").addEventListener("change", syncEditChannelControls);
    $("editChMode").addEventListener("change", syncEditChannelControls);
    $("btnEditLookupCall").addEventListener("click", async () => {
      const res = await lookupCallsign($("editChCallsign").value);
      if (res && res.found) {
        if (res.city && !$("editChCity").value.trim()) $("editChCity").value = res.city;
        if (res.state && !$("editChState").value.trim()) $("editChState").value = res.state;
        const note = `${res.name}${res.grid ? ` [${res.grid}]` : ""}`.trim();
        if (note && !$("editChComment").value.trim()) $("editChComment").value = note;
        toast(`Found ${res.callsign}: ${res.name} (${res.qth || res.source})`, "success");
      } else if (res) {
        toast(res.error || `Callsign ${res.callsign || ""} not found`, "error");
      }
    });
    $("editChannelForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const slot = Number($("editChSlot").value);
      const toneMode = $("editChToneMode").value;
      const toneVal = $("editChToneVal").value.trim();
      try {
        const updated = await api(`/api/codeplug/channels/${slot}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: $("editChName").value.trim(),
            callsign: $("editChCallsign").value.trim().toUpperCase(),
            rxFreq: Number($("editChRx").value),
            offsetDir: $("editChOffsetDir").value,
            offset: Number($("editChOffset").value || 0),
            mode: $("editChMode").value,
            power: $("editChPower").value,
            toneMode,
            ctcss: toneMode === "Tone" || toneMode === "TSQL" ? toneVal : "None",
            dcs: toneMode === "DCS" ? toneVal : "None",
            city: $("editChCity").value.trim(),
            state: $("editChState").value.trim().toUpperCase(),
            urcall: $("editChUrcall") ? $("editChUrcall").value.toUpperCase() : undefined,
            rpt1Call: $("editChRpt1") ? $("editChRpt1").value.toUpperCase() : undefined,
            rpt2Call: $("editChRpt2") ? $("editChRpt2").value.toUpperCase() : undefined,
            dvSquelch: $("editChDvSquelch") && $("editChMode").value === "DV" ? $("editChDvSquelch").value : undefined,
            dvCode: $("editChDvCode") && $("editChMode").value === "DV" ? Number($("editChDvCode").value || 0) : undefined,
            comment: $("editChComment").value.trim(),
          }),
        });
        $("editChannelBackdrop").classList.add("hidden");
        renderActivePlan(updated);
        toast(updated.message || `Updated slot #${slot}`, "success");
      } catch (err) {
        toast(`Channel update failed: ${err.message}`, "error");
      }
    });

    // Channel Listing & Pocket Reference Card Modal Actions
    document.querySelectorAll("[data-report-view]").forEach((btn) => {
      btn.addEventListener("click", () => setReportView(btn.dataset.reportView, true));
    });
    $("btnReportRefresh").addEventListener("click", openPlanReportModal);
    $("btnReportCopy").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($("planReportText").value);
        const label = state.reportView === "pocket" ? "Pocket reference card" : "Channel listing";
        toast(`${label} copied to clipboard`, "success");
      } catch {
        toast("Could not access clipboard", "error");
      }
    });
    $("btnReportSaveTxt").addEventListener("click", () => {
      const fname =
        state.reportView === "pocket"
          ? state.activeReport?.pocket_filename || "codeplug_pocket_card.txt"
          : state.activeReport?.filename || "codeplug_channel_listing.txt";
      downloadTextFile(fname, $("planReportText").value, "text/plain;charset=utf-8");
      toast(`Saved ${fname}`, "success");
    });
    $("btnReportPrint").addEventListener("click", () => {
      populatePrintCard(state.activeReport, state.reportView);
      window.print();
    });

    // Saved Recipes Drawer Actions
    $("recipesSearch").addEventListener("input", renderRecipesList);
    $("btnUploadRecipe").addEventListener("click", () => $("recipeUploadFile").click());
    $("recipeUploadFile").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const yamlText = await file.text();
        const res = await api("/api/recipes/upload", {
          method: "POST",
          body: JSON.stringify({ filename: file.name, yaml_text: yamlText }),
        });
        state.recipes = res.recipes || state.recipes;
        renderRecipesList();
        applyRecipeToBuilder(res.filename, res.recipe);
      } catch (err) {
        toast(`Recipe upload failed: ${err.message}`, "error");
      }
    });
    $("recipesList").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-recipe-action]");
      if (!btn) return;
      const card = btn.closest("[data-recipe-file]");
      const filename = card.dataset.recipeFile;
      if (btn.dataset.recipeAction === "load") {
        try {
          const res = await api(`/api/recipes/${encodeURIComponent(filename)}`);
          applyRecipeToBuilder(res.filename, res.recipe);
        } catch (err) {
          toast(`Load failed: ${err.message}`, "error");
        }
      } else if (btn.dataset.recipeAction === "save-template") {
        const recItem = state.recipes.find((r) => r.filename === filename);
        if (recItem) {
          openSaveAsTemplateModal(recItem);
        }
      } else if (btn.dataset.recipeAction === "export") {
        try {
          const resp = await fetch(`/api/recipes/${encodeURIComponent(filename)}/export`);
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const yamlText = await resp.text();
          const ok = await downloadTextFile(filename, yamlText, "application/x-yaml;charset=utf-8");
          if (ok) toast(`Exported recipe YAML: ${filename}`, "success");
        } catch (err) {
          toast(`Recipe YAML export failed: ${err.message}`, "error");
        }
      } else if (btn.dataset.recipeAction === "delete") {
        if (!window.confirm(`Delete saved recipe ${filename}?`)) return;
        try {
          const res = await api(`/api/recipes/${encodeURIComponent(filename)}`, { method: "DELETE" });
          state.recipes = res.recipes || [];
          renderRecipesList();
          toast(`Deleted ${filename}`, "success");
        } catch (err) {
          toast(`Delete failed: ${err.message}`, "error");
        }
      }
    });

    // Templates Window & Inline Spreadsheet Editor
    $("templatesSearch").addEventListener("input", renderTemplatesPanel);
    $("btnNewTemplate").addEventListener("click", () => openTemplateEditorModal(null));
    $("btnTplResetEditor")?.addEventListener("click", () => openTemplateEditorModal(null));
    $("btnImportTemplate").addEventListener("click", () => {
      $("tplImpId").value = "";
      $("tplImpName").value = "";
      $("tplImpTag").value = "CUSTOM";
      $("tplImpFile").value = "";
      $("templateImportBackdrop").classList.remove("hidden");
    });
    $("templatesList").addEventListener("click", async (e) => {
      const card = e.target.closest("[data-tpl-id]");
      if (!card) return;
      const tplId = card.dataset.tplId;
      const tpl = state.templates.find((t) => t.id === tplId);
      if (!tpl) return;
      const btn = e.target.closest("[data-tpl-action]");
      const action = btn ? btn.dataset.tplAction : "edit";
      if (action === "edit") populateTemplateEditor(tpl);
      else if (action === "export") {
        try {
          const resp = await fetch(`/api/templates/${encodeURIComponent(tpl.id)}/export`);
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const yamlText = await resp.text();
          const ok = await downloadTextFile(`${tpl.id}.yaml`, yamlText, "application/x-yaml;charset=utf-8");
          if (ok) toast(`Exported template YAML: ${tpl.id}.yaml`, "success");
        } catch (err) {
          toast(`Template YAML export failed: ${err.message}`, "error");
        }
      } else if (action === "insert") {
        const key = `TEMPLATE:${tpl.id}`;
        if (!state.sequenceOrder.includes(key)) {
          state.sequenceOrder.push(key);
          renderSequenceList();
          toast(`Inserted '${tpl.name}' into Plan Sequence`, "success");
        }
      } else if (action === "delete") {
        if (!window.confirm(`Delete template '${tpl.name}'?`)) return;
        try {
          const res = await api(`/api/templates/${encodeURIComponent(tpl.id)}`, { method: "DELETE" });
          state.templates = res.templates || [];
          const nextTpl =
            state.editingTemplateId === tpl.id
              ? state.templates[0] || null
              : state.templates.find((t) => t.id === state.editingTemplateId) || state.templates[0] || null;
          populateTemplateEditor(nextTpl);
          toast(`Deleted template ${tpl.id}`, "success");
        } catch (err) {
          toast(`Delete failed: ${err.message}`, "error");
        }
      }
    });

    $("btnTplAddRow").addEventListener("click", () => {
      const idx = $("tplEditorTbody").querySelectorAll("tr.tpl-sheet-row").length + 1;
      $("tplEditorTbody").insertAdjacentHTML("beforeend", createTplSheetRowHtml({ name: `CH ${idx}` }));
    });
    $("tplEditorTbody").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tpl-row]");
      if (!btn) return;
      const tr = btn.closest("tr.tpl-sheet-row");
      const tbody = $("tplEditorTbody");
      const act = btn.dataset.tplRow;
      if (act === "del") tr.remove();
      else if (act === "up" && tr.previousElementSibling) tbody.insertBefore(tr, tr.previousElementSibling);
      else if (act === "down" && tr.nextElementSibling) tbody.insertBefore(tr.nextElementSibling, tr);
    });
    $("tplEditorTbody").addEventListener("change", (e) => {
      const el = e.target;
      const tr = el.closest("tr.tpl-sheet-row");
      if (!tr) return;
      if (el.dataset.f === "offsetDir") {
        const off = tr.querySelector('[data-f="offset"]');
        if (el.value === "off") {
          off.value = "0.000";
          off.readOnly = true;
        } else {
          off.readOnly = false;
          if (Number(off.value || 0) === 0) {
            const rx = Number(tr.querySelector('[data-f="rxFreq"]').value || 146.52);
            off.value = rx >= 420 && rx <= 470 ? "5.000" : "0.600";
          }
        }
      } else if (el.dataset.f === "toneMode") {
        const tv = tr.querySelector('[data-f="toneVal"]');
        if (el.value === "None") {
          tv.value = "None";
          tv.readOnly = true;
        } else {
          tv.readOnly = false;
          if (!tv.value || tv.value === "None") tv.value = el.value === "DCS" ? "023" : "100.0";
        }
      }
    });
    $("templateEditorForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const rows = Array.from($("tplEditorTbody").querySelectorAll("tr.tpl-sheet-row")).map((tr) => {
        let extraMeta = {};
        if (tr.dataset.tplMeta) {
          try {
            extraMeta = JSON.parse(tr.dataset.tplMeta);
          } catch {
            extraMeta = {};
          }
        }
        return {
          ...extraMeta,
          name: tr.querySelector('[data-f="name"]').value.trim(),
          rxFreq: Number(tr.querySelector('[data-f="rxFreq"]').value),
          offsetDir: tr.querySelector('[data-f="offsetDir"]').value,
          offset: Number(tr.querySelector('[data-f="offset"]').value || 0),
          mode: tr.querySelector('[data-f="mode"]').value,
          power: tr.querySelector('[data-f="power"]').value,
          toneMode: tr.querySelector('[data-f="toneMode"]').value,
          toneVal: tr.querySelector('[data-f="toneVal"]').value.trim() || "None",
          comment: tr.querySelector('[data-f="comment"]').value.trim(),
        };
      });
      try {
        const savedId = $("tplEditId").value.trim();
        const res = await api("/api/templates", {
          method: "POST",
          body: JSON.stringify({
            id: savedId,
            name: $("tplEditName").value.trim(),
            tagText: $("tplEditTag").value.trim().toUpperCase(),
            tagColorHex: $("tplEditColor").value,
            description: $("tplEditDesc").value.trim(),
            channels: rows,
          }),
        });
        state.templates = res.templates || [];
        const savedTpl = state.templates.find((t) => t.id === savedId) || state.templates[0] || null;
        populateTemplateEditor(savedTpl);
        renderSequenceList();
        toast(res.message || "Template saved", "success");
      } catch (err) {
        toast(`Template save failed: ${err.message}`, "error");
      }
    });

    $("templateImportForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const file = $("tplImpFile").files?.[0];
      if (!file) return;
      try {
        const impId = $("tplImpId").value.trim();
        const content = await file.text();
        const res = await api("/api/templates/import", {
          method: "POST",
          body: JSON.stringify({
            id: impId,
            name: $("tplImpName").value.trim(),
            tagText: $("tplImpTag").value.trim().toUpperCase(),
            filename: file.name,
            content,
          }),
        });
        state.templates = res.templates || [];
        const importedTpl = state.templates.find((t) => t.id === impId) || state.templates[0] || null;
        populateTemplateEditor(importedTpl);
        $("templateImportBackdrop").classList.add("hidden");
        toast(res.message || "Template imported", "success");
      } catch (err) {
        toast(`Import failed: ${err.message}`, "error");
      }
    });

    // Radios Window & Inline Specification Editor
    $("radiosSearch").addEventListener("input", renderRadiosPanel);
    $("btnNewRadio").addEventListener("click", () => openRadioEditorModal(null));
    $("btnRadioResetEditor")?.addEventListener("click", () => openRadioEditorModal(null));
    $("btnImportRadioYaml")?.addEventListener("click", () => $("radioImportYamlFile")?.click());
    $("radioImportYamlFile")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const yamlText = await file.text();
        const res = await api("/api/radios/import", {
          method: "POST",
          body: JSON.stringify({ filename: file.name, yaml_text: yamlText }),
        });
        state.radios = res.radios || [];
        const importedId = res.radio?.id;
        const importedSpec = (importedId && state.radios.find((r) => r.id === importedId)) || state.radios[0] || null;
        populateRadioEditor(importedSpec);
        if (res.active_plan && res.active_plan.active) {
          renderActivePlan(res.active_plan);
        } else if (state.activePlan) {
          renderActivePlan(state.activePlan);
        }
        toast(res.message || `Imported radio profile from ${file.name}`, "success");
      } catch (err) {
        toast(`Radio YAML validation failed: ${err.message}`, "error");
      }
    });
    $("radiosList").addEventListener("click", async (e) => {
      const card = e.target.closest("[data-radio-id]");
      if (!card) return;
      const spec = state.radios.find((r) => r.id === card.dataset.radioId);
      if (!spec) return;
      const btn = e.target.closest("[data-radio-action]");
      const action = btn ? btn.dataset.radioAction : "edit";
      if (action === "edit") populateRadioEditor(spec);
      else if (action === "export") {
        try {
          const resp = await fetch(`/api/radios/${encodeURIComponent(spec.id)}/export`);
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const yamlText = await resp.text();
          const ok = await downloadTextFile(`${spec.id}.yaml`, yamlText, "application/x-yaml;charset=utf-8");
          if (ok) toast(`Exported radio profile YAML: ${spec.id}.yaml`, "success");
        } catch (err) {
          toast(`Radio YAML export failed: ${err.message}`, "error");
        }
      } else if (action === "target" && state.activePlan) {
        $("targetRadioSelect").value = spec.id;
        updateCodeplugTarget(true);
      } else if (action === "delete") {
        if (!window.confirm(`Delete radio '${spec.brand} ${spec.model}'?`)) return;
        try {
          const res = await api(`/api/radios/${encodeURIComponent(spec.id)}`, { method: "DELETE" });
          state.radios = res.radios || [];
          const nextRadio =
            state.editingRadioId === spec.id
              ? state.radios[0] || null
              : state.radios.find((r) => r.id === state.editingRadioId) || state.radios[0] || null;
          populateRadioEditor(nextRadio);
          if (res.active_plan && res.active_plan.active) {
            renderActivePlan(res.active_plan);
          } else if (state.activePlan) {
            renderActivePlan(state.activePlan);
          }
          toast(`Deleted radio ${spec.id}`, "success");
        } catch (err) {
          toast(`Delete failed: ${err.message}`, "error");
        }
      }
    });
    // Radio Editor Custom Output Column Mapping Controls
    $("btnRadMapAddRow")?.addEventListener("click", () => {
      $("radColMapTbody").insertAdjacentHTML("beforeend", createRadColMapRowHtml({ header: "", source: "static" }));
      updateRadColMapPreview();
    });
    $("btnRadMapClear")?.addEventListener("click", () => {
      $("radColMapTbody").innerHTML = "";
      updateRadColMapPreview();
    });
    $("btnRadMapLoadPreset")?.addEventListener("click", () => {
      const starter = [
        { header: "Channel Number", source: "number" },
        { header: "Channel Name", source: "name" },
        { header: "Receive Frequency", source: "rxFreq" },
        { header: "Transmit Frequency", source: "txFreq" },
        { header: "Operating Mode", source: "mode" },
        { header: "Tx Power", source: "power" },
        { header: "Tone Mode", source: "toneMode" },
        { header: "TX CTCSS", source: "ctcss", defaultValue: "None" },
        { header: "RX CTCSS", source: "rxCtcss", defaultValue: "None" },
        { header: "Comment", source: "comment" },
      ];
      $("radColMapTbody").innerHTML = starter.map((m) => createRadColMapRowHtml(m)).join("");
      $("radProg").value = "VENDOR_CPS";
      updateRadColMapPreview();
    });
    $("btnRadMapLoadDm32")?.addEventListener("click", () => {
      const dm32Spec = state.radios.find((r) => r.id === "baofeng_dm32uv");
      const dm32Preset = dm32Spec?.columnMappings?.length
        ? dm32Spec.columnMappings
        : [
            { header: "No.", source: "number", defaultValue: "1", valueMap: { "0": "1", "1": "1" } },
            { header: "Channel Name", source: "name", defaultValue: "CH 1", valueMap: { None: "CH 1", CH: "CH 1" } },
            { header: "Channel Type", source: "channelType", defaultValue: "Analog", valueMap: { Analog: "Analog", Digital: "Digital", FM: "Analog", NFM: "Analog", AM: "Analog", DMR: "Digital" } },
            { header: "RX Frequency[MHz]", source: "rxFreq", decimals: 5, defaultValue: "146.52000", valueMap: { "0": "146.52000", "0.00000": "146.52000" } },
            { header: "TX Frequency[MHz]", source: "txFreq", decimals: 5, defaultValue: "146.52000", valueMap: { "0": "146.52000", "0.00000": "146.52000" } },
            { header: "Power", source: "power", defaultValue: "High", valueMap: { High: "High", Mid: "Middle", Medium: "Middle", Low: "Low" } },
            { header: "Band Width", source: "bandwidth", defaultValue: "12.5KHz", valueMap: { "25KHz": "25KHz", "20KHz": "20KHz", "12.5KHz": "12.5KHz", Wide: "25KHz", Narrow: "12.5KHz" } },
            { header: "Scan List", source: "static", defaultValue: "None", valueMap: { None: "None", Off: "None", "1": "Scan List 1", "Scan List 1": "Scan List 1" } },
            { header: "TX Admit", source: "channelType", defaultValue: "Allow TX", valueMap: { Digital: "Always", Analog: "Allow TX", Always: "Always", "Allow TX": "Allow TX", "Channel Free": "Channel Free", "Color Code": "Color Code" } },
            { header: "Emergency System", source: "static", defaultValue: "None", valueMap: { None: "None", Off: "None", "1": "Emergency System 1" } },
            { header: "Squelch Level", source: "static", defaultValue: "3", valueMap: { Off: "0", "0": "0", "1": "1", "2": "2", Normal: "3", "3": "3", "4": "4", "5": "5", Tight: "9", "9": "9" } },
            { header: "APRS Report Type", source: "channelType", defaultValue: "Off", valueMap: { Digital: "Digital", Analog: "Off", Off: "Off", None: "Off" } },
            { header: "Forbid TX", source: "mode", defaultValue: "0", valueMap: { FM: "0", NFM: "0", DMR: "0", ANALOG: "0", DIGITAL: "0", AM: "1", Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "APRS Receive", source: "channelType", defaultValue: "0", valueMap: { Digital: "1", Analog: "0", Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Forbid Talkaround", source: "offsetDir", defaultValue: "0", valueMap: { off: "0", "+": "0", "-": "0", Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Auto Scan", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Lone Work", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Emergency Indicator", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Emergency ACK", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Analog APRS PTT Mode", source: "static", defaultValue: "0", valueMap: { Off: "0", "Start of TX": "1", "End of TX": "2", "0": "0", "1": "1", "2": "2" } },
            { header: "Digital APRS PTT Mode", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "TX Contact", source: "contact", defaultValue: "None", valueMap: { None: "None", Off: "None", "Local 9": "Local 9", TG9: "Local 9" } },
            { header: "RX Group List", source: "static", defaultValue: "None", valueMap: { None: "None", Off: "None", "1": "Group List 1" } },
            { header: "Color Code", source: "colorCode", defaultValue: "1", valueMap: { None: "0", "0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "10": "10", "11": "11", "12": "12", "13": "13", "14": "14", "15": "15" } },
            { header: "Time Slot", source: "timeSlot", defaultValue: "Slot 1", valueMap: { "1": "Slot 1", "2": "Slot 2", "Slot 1": "Slot 1", "Slot 2": "Slot 2", TS1: "Slot 1", TS2: "Slot 2" } },
            { header: "Encryption", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Encryption ID", source: "static", defaultValue: "None", valueMap: { None: "None", Off: "None", "1": "1" } },
            { header: "APRS Report Channel", source: "static", defaultValue: "1", valueMap: { "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8" } },
            { header: "Direct Dual Mode", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Private Confirm", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Short Data Confirm", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "DMR ID", source: "dmrId", defaultValue: "None", valueMap: { None: "None", Off: "None", "0": "None" } },
            { header: "CTC/DCS Decode", source: "rxTone", defaultValue: "None", valueMap: { None: "None", Off: "None", CSQ: "None" } },
            { header: "CTC/DCS Encode", source: "txTone", defaultValue: "None", valueMap: { None: "None", Off: "None", CSQ: "None" } },
            { header: "Scramble", source: "static", defaultValue: "None", valueMap: { None: "None", Off: "None", "0": "None" } },
            { header: "RX Squelch Mode", source: "toneMode", defaultValue: "Carrier/CTC", valueMap: { None: "Carrier/CTC", Tone: "Carrier/CTC", TSQL: "CTC/DCS", DCS: "CTC/DCS", "Carrier/CTC": "Carrier/CTC", "CTC/DCS": "CTC/DCS" } },
            { header: "Signaling Type", source: "static", defaultValue: "None", valueMap: { None: "None", Off: "None", DTMF: "DTMF", "2Tone": "2Tone", "5Tone": "5Tone" } },
            { header: "PTT ID", source: "static", defaultValue: "OFF", valueMap: { OFF: "OFF", Off: "OFF", None: "OFF", BOT: "BOT", EOT: "EOT", BOTH: "BOTH" } },
            { header: "VOX Function", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "PTT ID Display", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
          ];
      $("radColMapTbody").innerHTML = dm32Preset.map((m) => createRadColMapRowHtml(m)).join("");
      $("radProg").value = "VENDOR_CPS";
      updateRadColMapPreview();
    });
    $("btnRadMapImportCsv")?.addEventListener("click", () => $("radMapCsvFile")?.click());
    $("radMapCsvFile")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const firstLine = text.replace(/^\uFEFF/, "").split(/\r?\n/).find((l) => l.trim());
        if (!firstLine) {
          toast("CSV file is empty", "error");
          return;
        }
        const headers = parseCsvHeaderLine(firstLine);
        if (!headers.length) {
          toast("No CSV headers found", "error");
          return;
        }
        $("radColMapTbody").innerHTML = headers
          .map((h) => createRadColMapRowHtml({ header: h, source: guessCirFieldForHeader(h) }))
          .join("");
        $("radProg").value = "VENDOR_CPS";
        updateRadColMapPreview();
        toast(`Imported ${headers.length} CPS column headers from ${file.name}`, "success");
      } catch (err) {
        toast(`CSV header import failed: ${err.message}`, "error");
      }
    });
    $("radColMapTbody")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rad-map-row]");
      if (!btn) return;
      const tr = btn.closest("tr.rad-map-row");
      const tbody = $("radColMapTbody");
      const act = btn.dataset.radMapRow;
      if (act === "del") tr.remove();
      else if (act === "up" && tr.previousElementSibling) tbody.insertBefore(tr, tr.previousElementSibling);
      else if (act === "down" && tr.nextElementSibling) tbody.insertBefore(tr.nextElementSibling, tr);
      updateRadColMapPreview();
    });
    $("radColMapTbody")?.addEventListener("input", updateRadColMapPreview);
    $("radColMapTbody")?.addEventListener("change", updateRadColMapPreview);
    $("radStart")?.addEventListener("input", updateRadColMapPreview);
    $("radMaxName")?.addEventListener("input", updateRadColMapPreview);

    $("radioEditorForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const savedId = $("radId").value.trim();
        const res = await api("/api/radios", {
          method: "POST",
          body: JSON.stringify({
            id: savedId,
            brand: $("radBrand").value.trim(),
            model: $("radModel").value.trim(),
            description: $("radDesc").value.trim(),
            startChannel: Number($("radStart").value),
            maxChannels: Number($("radMaxCh").value),
            maxNameLength: Number($("radMaxName").value),
            programmerType: $("radProg").value,
            supportedBands: $("radBands").value.split(",").map((s) => s.trim()).filter(Boolean),
            supportedModes: $("radModes").value.split(",").map((s) => s.trim()).filter(Boolean),
            allowDots: $("radAllowDots").checked,
            allowSpaces: $("radAllowSpaces").checked,
            columnMappings: readRadColMapFromDom(),
          }),
        });
        state.radios = res.radios || [];
        const savedSpec = state.radios.find((r) => r.id === savedId) || state.radios[0] || null;
        populateRadioEditor(savedSpec);
        if (res.active_plan && res.active_plan.active) {
          renderActivePlan(res.active_plan);
        } else if (state.activePlan) {
          renderActivePlan(state.activePlan);
        }
        toast(res.message || "Radio saved", "success");
      } catch (err) {
        toast(`Radio save failed: ${err.message}`, "error");
      }
    });

    // Preferences Modal
    document.querySelectorAll("[data-pref-tab]").forEach((btn) => {
      btn.addEventListener("click", () => setPrefTab(btn.dataset.prefTab));
    });
    document.querySelectorAll("[data-theme-pick]").forEach((card) => {
      card.addEventListener("click", () => {
        state.draftTheme = card.dataset.themePick;
        document.querySelectorAll("[data-theme-pick]").forEach((c) => {
          c.classList.toggle("active", c.dataset.themePick === state.draftTheme);
        });
        previewDraftVisuals();
      });
    });
    $("prefUiFont").addEventListener("change", previewDraftVisuals);
    $("prefMonoFont").addEventListener("change", previewDraftVisuals);
    $("prefFontSize").addEventListener("input", () => {
      updateSliderTip($("prefFontSize"), $("prefFontSizeTip"), $("prefFontSizeVal"));
      previewDraftVisuals();
    });
    $("prefLcdSize").addEventListener("input", () => {
      updateSliderTip($("prefLcdSize"), $("prefLcdSizeTip"), $("prefLcdSizeVal"));
      previewDraftVisuals();
    });
    document.querySelectorAll("[data-toggle-secret]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = $(btn.dataset.toggleSecret);
        if (!input) return;
        const showing = input.type === "text";
        input.type = showing ? "password" : "text";
        btn.textContent = showing ? "Show" : "Hide";
        btn.setAttribute("aria-pressed", showing ? "false" : "true");
      });
    });
    $("btnCancelPrefs").addEventListener("click", cancelPreferencesModal);
    $("btnCancelPrefsTop").addEventListener("click", cancelPreferencesModal);
    $("prefsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api("/api/preferences", {
          method: "PUT",
          body: JSON.stringify({
            colorTheme: state.draftTheme,
            fontFamily: $("prefUiFont").value,
            monoFont: $("prefMonoFont").value,
            uiFontSize: Number($("prefFontSize").value),
            lcdFontSize: Number($("prefLcdSize").value),
            callsign: $("prefCallsign").value.trim(),
            operatorName: $("prefOperatorName").value.trim(),
            operatorQth: $("prefOperatorQth") ? $("prefOperatorQth").value.trim() : undefined,
            homeGrid: $("prefHomeGrid") ? $("prefHomeGrid").value.trim().toUpperCase() : undefined,
            homeCounty: $("prefHomeCounty") ? $("prefHomeCounty").value.trim() : undefined,
            homeState: $("prefHomeState") ? $("prefHomeState").value.trim().toUpperCase() : undefined,
            lookupCacheTtlDays: $("prefLookupCacheTtl") ? (Number($("prefLookupCacheTtl").value) || 30) : 30,
            primaryDmrId: $("prefDmrId").value.trim(),
            defaultRadioId: $("prefDefaultRadio").value,
            channelNamingFormat: $("prefNamingFormat").value,
            distanceUnit: $("prefDistanceUnit").value,
            repeaterMaxAgeDays: Number($("prefCacheAge").value) || 30,
            defaultCorridorWidthMiles: $("prefDefaultCorridorWidth") ? (Number($("prefDefaultCorridorWidth").value) || 25) : 25,
            defaultProximityRadiusMiles: $("prefDefaultProximityRadius") ? (Number($("prefDefaultProximityRadius").value) || 50) : 50,
            defaultDmrTalkgroups: $("prefDefaultDmrTgs") ? $("prefDefaultDmrTgs").value.trim() : undefined,
            defaultDstarUrcall: $("prefDstarUrcall") ? $("prefDstarUrcall").value.toUpperCase() : undefined,
            defaultDstarRpt2Mode: $("prefDstarRpt2Mode") ? $("prefDstarRpt2Mode").value : undefined,
            defaultDstarDigitalSquelch: $("prefDstarDigitalSquelch") ? $("prefDstarDigitalSquelch").value : undefined,
            defaultDstarDvCode: $("prefDstarDvCode") ? Number($("prefDstarDvCode").value || 0) : undefined,
            defaultDstarPresets: $("prefDefaultDstarPresets") ? $("prefDefaultDstarPresets").value : undefined,
            defaultExportsDir: $("prefDefaultExportsDir") ? $("prefDefaultExportsDir").value.trim() : undefined,
            webPort: Number($("prefWebPort").value) || 8000,
            repeaterBookApiKey: $("prefRbKey").value.trim() || null,
            repeaterBookUserAgent: $("prefRbUserAgent") ? $("prefRbUserAgent").value.trim() : "",
            clearRepeaterBookApiKey: $("prefClearRbKey").checked,
            radioIdUsername: $("prefRadioIdUser").value.trim(),
            radioIdApiKey: $("prefRadioIdKey").value.trim() || null,
            clearRadioIdApiKey: $("prefClearRadioIdKey").checked,
            qrzUsername: $("prefQrzUser").value.trim(),
            qrzPassword: $("prefQrzPass").value.trim() || null,
            clearQrzPassword: $("prefClearQrzPass").checked,
          }),
        });
        applySavedPrefs(res.preferences);
        state.cachedStates = res.cached_states || [];
        $("prefsModalBackdrop").classList.add("hidden");
        toast("Preferences saved", "success");
      } catch (err) {
        toast(`Failed to save preferences: ${err.message}`, "error");
      }
    });

    // Callsign Lookup, QRZ Test, NWS Weather, Backup & Updates Buttons
    $("btnPrefLookupCall").addEventListener("click", async () => {
      const res = await lookupCallsign($("prefCallsign").value);
      if (res && res.found) {
        if (res.callsign) $("prefCallsign").value = res.callsign;
        if (res.name) $("prefOperatorName").value = res.name;
        if ($("prefOperatorQth") && (res.city || res.state)) {
          $("prefOperatorQth").value = [res.city, res.state].filter(Boolean).join(", ");
        }
        if ($("prefHomeGrid") && res.grid) $("prefHomeGrid").value = res.grid;
        if ($("prefHomeState") && res.state) $("prefHomeState").value = res.state;
        toast(`Found ${res.callsign}: ${res.name} (${res.source.toUpperCase()})`, "success");
      } else if (res) {
        toast(res.error || `Callsign not found`, "error");
      }
    });
    $("btnErrorDismiss")?.addEventListener("click", dismissErrorDialog);
    $("btnErrorCloseTop")?.addEventListener("click", dismissErrorDialog);
    $("btnErrorCopy")?.addEventListener("click", async () => {
      try {
        let textToCopy = lastErrorDialogState.message;
        try {
          const rep = await api("/api/diagnostics/bug-report", {
            method: "POST",
            body: JSON.stringify({
              title: lastErrorDialogState.title,
              error: lastErrorDialogState.message,
              context: lastErrorDialogState.context,
            }),
          });
          if (rep?.markdown) textToCopy = rep.markdown;
        } catch {
          // fall back to raw message
        }
        await navigator.clipboard.writeText(textToCopy);
        $("btnErrorCopy").textContent = "Copied!";
        setTimeout(() => {
          if ($("btnErrorCopy")) $("btnErrorCopy").textContent = "Copy Error";
        }, 1800);
      } catch {
        $("btnErrorCopy").textContent = "Copy Failed";
      }
    });
    $("btnErrorReportBug")?.addEventListener("click", () => {
      void openGitHubBugReport({
        title: `Bug: ${lastErrorDialogState.message.split(/\r?\n/)[0].slice(0, 72)}`,
        error: lastErrorDialogState.message,
        context: lastErrorDialogState.context,
      });
    });
    $("btnHelpReportBug")?.addEventListener("click", () => {
      void openGitHubBugReport({ context: "Reported from Help dialog" });
    });

    $("btnTestRbKey")?.addEventListener("click", testRepeaterBookKey);
    $("btnTestQrz").addEventListener("click", testQrzCredentials);
    $("lookupSourcePill")?.addEventListener("click", () => openPreferencesModal("qrz"));
    const markQrzUnverified = () => renderQrzStatusPill("unverified");
    $("prefQrzUser")?.addEventListener("input", markQrzUnverified);
    $("prefQrzPass")?.addEventListener("input", markQrzUnverified);
    $("prefClearQrzPass")?.addEventListener("change", markQrzUnverified);
    window.addEventListener("focus", async () => {
      if (!$("prefsModalBackdrop")?.classList.contains("hidden")) return;
      try {
        const res = await api("/api/preferences");
        if (res?.preferences) applySavedPrefs(res.preferences);
      } catch {
        // ignore transient focus refresh errors
      }
    });
    $("btnDownloadBackup").addEventListener("click", downloadConfigBackup);
    $("btnOpenConfigFolder")?.addEventListener("click", async () => {
      if (window.desktopApi && typeof window.desktopApi.openDataFolder === "function") {
        const res = await window.desktopApi.openDataFolder();
        if (res && res.ok) toast(`Opened config folder: ${res.path || ""}`, "info");
        else toast(`Could not open config folder: ${res?.error || "unknown error"}`, "error");
      }
    });
    $("btnReloadConfigs")?.addEventListener("click", async () => {
      try {
        const res = await api("/api/workspace/reload", { method: "POST" });
        if (res.preferences) applySavedPrefs(res.preferences);
        if (res.radios) state.radios = res.radios;
        if (res.templates) state.templates = res.templates;
        if (res.recipes) state.recipes = res.recipes;
        renderTemplatesPanel();
        renderRadiosPanel();
        renderRecipesList();
        if (res.active_plan && res.active_plan.active) {
          renderActivePlan(res.active_plan);
        } else if (state.activePlan) {
          renderActivePlan(state.activePlan);
        }
        toast("Reloaded radios, templates, recipes & preferences from disk", "success");
      } catch (err) {
        toast(`Reload failed: ${err.message}`, "error");
      }
    });
    $("btnRestoreBackup").addEventListener("click", () => $("restoreBackupFile").click());
    $("restoreBackupFile").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) await restoreConfigBackup(file);
    });
    $("btnCheckUpdate").addEventListener("click", () => checkAppUpdates(false));
    $("btnApplyUpdate").addEventListener("click", applyAppUpdate);
    $("btnNwsRefresh").addEventListener("click", fetchNwsPlanAlerts);
    $("btnNwsCopy").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(state.nwsBriefingText || "");
        toast("NWS weather briefing copied to clipboard", "success");
      } catch {
        toast("Could not access clipboard", "error");
      }
    });

    // Notify local desktop/browser server when tab closes
    window.addEventListener("pagehide", () => {
      if (navigator.sendBeacon) {
        navigator.sendBeacon("/api/client/unload");
      }
    });

    // Backdrop click-to-close on non-form info modals
    ["panelsModalBackdrop", "planReportBackdrop", "nwsAlertsBackdrop", "shortcutsBackdrop"].forEach((id) => {
      $(id).addEventListener("click", (e) => {
        if (e.target === $(id)) $(id).classList.add("hidden");
      });
    });

    // Global Keyboard Shortcuts
    document.addEventListener("keydown", (e) => {
      const key = e.key;
      const lower = key.toLowerCase();

      if (key === "Escape") {
        if (!$("templateImportBackdrop").classList.contains("hidden")) {
          $("templateImportBackdrop").classList.add("hidden");
          return;
        }
        if (anyOverlayOpen()) {
          closeAllOverlays();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && key === "Enter" && !anyOverlayOpen()) {
        e.preventDefault();
        assemblePlan();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && lower === "z" && !isTypingElement(document.activeElement) && !anyOverlayOpen()) {
        if (state.activePlan?.can_undo) {
          e.preventDefault();
          undoLastChannelChange();
        }
        return;
      }

      if (key === "F1") {
        e.preventDefault();
        $("shortcutsBackdrop").classList.toggle("hidden");
        return;
      }

      if (e.altKey) {
        if (lower === "s") { e.preventDefault(); toggleRecipesDrawer(); return; }
        if (lower === "b") { e.preventDefault(); togglePanel("builder"); return; }
        if (lower === "m") { e.preventDefault(); togglePanel("map"); return; }
        if (lower === "u") { e.preventDefault(); togglePanel("summary"); return; }
        if (lower === "t") { e.preventDefault(); toggleTemplatesWindow(); return; }
        if (lower === "r") { e.preventDefault(); toggleRadiosWindow(); return; }
        if (lower === "l") { e.preventDefault(); $("panelsModalBackdrop").classList.toggle("hidden"); return; }
        if (lower === "n") { e.preventDefault(); $("btnNewPlan").click(); return; }
        if (key === ",") {
          e.preventDefault();
          if ($("prefsModalBackdrop").classList.contains("hidden")) openPreferencesModal("appearance");
          else cancelPreferencesModal();
          return;
        }
        if (lower === "f") {
          e.preventDefault();
          $("searchChannels").focus();
          $("searchChannels").select();
          return;
        }
      }

      if (anyOverlayOpen() || isTypingElement(document.activeElement)) return;

      if (key === "?") {
        e.preventDefault();
        $("shortcutsBackdrop").classList.remove("hidden");
        return;
      }
      if (key === "ArrowDown") { e.preventDefault(); moveRowSelection(1); return; }
      if (key === "ArrowUp") { e.preventDefault(); moveRowSelection(-1); return; }
      if (state.selectedSlot !== null && state.activePlan) {
        if (lower === "e") { e.preventDefault(); openEditChannelModal(state.selectedSlot); }
        else if (lower === "l") { e.preventDefault(); locateSlotOnMap(state.selectedSlot); }
        else if (key === "Delete") { e.preventDefault(); deleteSlots([state.selectedSlot]); }
      }
    });
  }

  const SUITE_RAIL_ORDER = ["Net-Logger", "NTS"];
  const SUITE_RAIL_META = {
    "Net-Logger": {
      label: "Logger",
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>',
    },
    NTS: {
      label: "NTS",
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16v12H4z"/><path d="M4 7l8 6 8-6"/></svg>',
    },
    RadioPlanner: {
      label: "Planner",
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4l-6 2v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/></svg>',
    },
  };

  /**
   * Refreshes the left-rail sibling tools launcher asynchronously.
   */
  async function refreshSuiteAppSwitcher() {
    const switcher = $("suiteAppSwitcher");
    if (!switcher) return;
    try {
      const res = await api("/api/suite/apps");
      const otherApps = Array.isArray(res?.otherApps) ? res.otherApps : [];
      if (!res?.visible || otherApps.length === 0) {
        switcher.classList.add("hidden");
        switcher.innerHTML = "";
        return;
      }
      const orderedApps = [...otherApps].sort((a, b) => {
        const ia = SUITE_RAIL_ORDER.indexOf(a.id);
        const ib = SUITE_RAIL_ORDER.indexOf(b.id);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
      switcher.classList.remove("hidden");
      switcher.innerHTML = orderedApps
        .map((app) => {
          const meta = SUITE_RAIL_META[app.id] || {
            label: app.shortLabel || app.id,
            icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5M10 14L19 5M19 13v6H5V5h6"/></svg>',
          };
          return `<button type="button" class="rail-btn rail-suite-btn" data-suite-launch="${escHtml(app.id)}" title="Launch ${escHtml(app.name)}">${meta.icon}<span class="rail-label">${escHtml(meta.label)}</span><span class="rail-suite-ext" aria-hidden="true">↗</span></button>`;
        })
        .join("");
      switcher.querySelectorAll("[data-suite-launch]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const targetId = btn.dataset.suiteLaunch;
          try {
            const launchRes = await api("/api/suite/launch", {
              method: "POST",
              body: JSON.stringify({ app_id: targetId }),
            });
            toast(launchRes?.detail || `Launched ${targetId}`, "success");
          } catch (err) {
            toast(err.message || `Failed to launch ${targetId}`, "error");
          }
        });
      });
    } catch {
      switcher.classList.add("hidden");
      switcher.innerHTML = "";
    }
  }

  window.refreshSuiteAppSwitcher = refreshSuiteAppSwitcher;
  window.showErrorDialog = showErrorDialog;

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------
  async function boot() {
    bindEvents();
    initDockResizers();
    updateClocks();
    setInterval(updateClocks, 1000);
    renderWaypointsList();

    try {
      await refreshSuiteAppSwitcher();
      const cfg = await api("/api/config");
      state.appVersion = cfg.version || "0.6.3";
      state.installMode = cfg.install_mode || "source";
      state.configDir = cfg.config_dir || "";
      if ($("rpVersionPill")) $("rpVersionPill").textContent = `v${state.appVersion}`;
      state.radios = cfg.radios || [];
      state.templates = cfg.templates || [];
      state.cachedStates = cfg.cached_states || [];
      if (Array.isArray(cfg.cir_export_fields) && cfg.cir_export_fields.length) {
        state.cirExportFields = cfg.cir_export_fields;
      }
      $("railRecipeBadge").textContent = String(cfg.recipes_count || 0);
      if (cfg.preferences) applySavedPrefs(cfg.preferences);
      renderTemplatesPanel();
      renderRadiosPanel();
      setBuilderMode("ROUTE_CORRIDOR", true);
      if (cfg.active_plan && cfg.active_plan.active) {
        renderActivePlan(cfg.active_plan);
      } else {
        ensureLeafletMap();
      }
      checkAppUpdates(true);
    } catch (err) {
      toast(`Startup error: ${err.message}`, "error");
    }
  }

  boot();
})();
