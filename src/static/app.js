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

  const CHANNEL_TABLE_COL_DEFS = [
    { key: "slot", label: "Slot #", defaultVisible: true, defaultWidth: 58 },
    { key: "badges", label: "Type / Mode", defaultVisible: true, defaultWidth: 132 },
    { key: "lcd", label: "LCD Name", defaultVisible: true, defaultWidth: 158 },
    { key: "call", label: "Callsign", defaultVisible: true, defaultWidth: 96 },
    { key: "rx", label: "RX (MHz)", defaultVisible: true, defaultWidth: 104 },
    { key: "tx", label: "TX (MHz)", defaultVisible: true, defaultWidth: 104 },
    { key: "dup", label: "Duplex", defaultVisible: true, defaultWidth: 102 },
    { key: "tone", label: "Tone / CC", defaultVisible: true, defaultWidth: 132 },
    { key: "power", label: "TX Power", defaultVisible: false, defaultWidth: 72 },
    { key: "zone", label: "Zone / TG", defaultVisible: false, defaultWidth: 132 },
    { key: "loc", label: "Location / Comment", defaultVisible: true, defaultWidth: 220 },
  ];

  function defaultChannelTableColumns() {
    const out = {};
    for (const def of CHANNEL_TABLE_COL_DEFS) {
      out[def.key] = { visible: def.defaultVisible, width: def.defaultWidth };
    }
    return out;
  }

  function sanitizeChannelTableColumns(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const out = {};
    for (const def of CHANNEL_TABLE_COL_DEFS) {
      const item = src[def.key] && typeof src[def.key] === "object" ? src[def.key] : {};
      const visible = typeof item.visible === "boolean" ? item.visible : def.defaultVisible;
      const wNum = Number(item.width);
      const width = Number.isFinite(wNum) ? Math.max(44, Math.min(600, Math.round(wNum))) : def.defaultWidth;
      out[def.key] = { visible, width };
    }
    if (!CHANNEL_TABLE_COL_DEFS.some((d) => out[d.key].visible)) {
      out.lcd.visible = true;
      out.rx.visible = true;
    }
    return out;
  }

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

  // Reference-counted busy indicator (Radio Tower cursor + topbar pill + optional Channel List overlay)
  const appBusyStack = [];
  function renderAppBusyState() {
    const active = appBusyStack.length > 0;
    const top = active ? appBusyStack[appBusyStack.length - 1] : null;
    document.body.classList.toggle("app-busy", active);
    const pill = $("appBusyPill");
    if (pill) {
      pill.classList.toggle("hidden", !active);
      if (active && $("appBusyText")) {
        $("appBusyText").textContent = top.label;
      }
    }
    const overlay = $("channelBusyOverlay");
    const showOverlay = active && Boolean(top?.showChannelOverlay);
    if (overlay) {
      overlay.classList.toggle("hidden", !showOverlay);
      if (showOverlay) {
        if ($("channelBusyTitle")) $("channelBusyTitle").textContent = top.label;
        if ($("channelBusyDetail")) {
          $("channelBusyDetail").textContent = top.detail || "Compiling channels & updating workspace…";
        }
      }
    }
  }

  async function withAppBusy(label, fn, opts = {}) {
    const token = {
      label: label || "Working…",
      detail: opts.detail || "",
      showChannelOverlay: opts.showChannelOverlay !== false,
    };
    appBusyStack.push(token);
    renderAppBusyState();
    try {
      return await fn();
    } finally {
      const idx = appBusyStack.lastIndexOf(token);
      if (idx >= 0) appBusyStack.splice(idx, 1);
      renderAppBusyState();
    }
  }

  /**
   * Sanitizes panel layout (delegates to shared W5cdnDockEngine when loaded).
   * @param raw — raw input parameter.
   */
  function sanitizePanelLayout(raw) {
    if (window.W5cdnDockEngine && typeof window.W5cdnDockEngine.sanitizeLayout === "function") {
      return window.W5cdnDockEngine.sanitizeLayout(raw, DEFAULT_PANEL_LAYOUT);
    }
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

  let dockEngine = null;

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
      updateCheckIntervalHours: 4,
      webPort: 8000,
      theme: "shack-dark",
      ui_font: "system",
      mono_font: "cascadia",
      font_size: 14,
      lcd_font_size: 15,
      panel_layout: sanitizePanelLayout(DEFAULT_PANEL_LAYOUT),
      channelTableColumns: defaultChannelTableColumns(),
      repeaterBookApiKeySet: false,
      repeaterBookUserAgent: "",
      repeaterBookStatus: "unverified",
      defaultRepeaterBookUserAgent: "RepeaterBook Python Client/0.6.0 (+micael@jarniac.dev)",
      radioIdUsername: "",
      radioIdApiKeySet: false,
      radioIdStatus: "unverified",
      brandMeisterApiKeySet: false,
      brandMeisterStatus: "unverified",
      tgifApiKeySet: false,
      tgifStatus: "unverified",
      dmrOverridesFile: "dmr_overrides.yaml",
      dmrOverridesPath: "",
      dmrZoneStrategy: "per_repeater",
      dmrDefaultZoneName: "DMR Route",
      dmrZoneNameTemplate: "{callsign} {freq}",
      hotspotDmrId: "",
      bmHotspotDmrId: "",
      tgifHotspotDmrId: "",
      hotspotNetwork: "BRANDMEISTER",
      hotspotFreqMhz: 438.8,
      hotspotRxFreqMhz: 438.8,
      hotspotTxFreqMhz: 438.8,
      hotspotMode: "simplex",
      hotspotPower: "Low",
      hotspotColorCode: 1,
      hotspotNetworkPrefixes: {},
      qrzUsername: "",
      qrzConfigured: false,
      qrzStatus: "unverified",
      qrzVerified: false,
      has_api_key: false,
    },
    appVersion: "0.2.0",
    installMode: "source",
    updateInfo: null,
    updateCheckTimer: null,
    updateCheckInFlight: null,
    lastUpdateCheckAt: 0,
    nextUpdateCheckAt: null,
    lastNotifiedUpdateVersion: "",
    updateWakeListenersBound: false,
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
    reportScope: "all",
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
    dmrOverrides: [],
    dmrOverridesPath: "dmr_overrides.yaml",
    editingDmrOverrideKey: null,
    dmrStudioTab: "overrides",
    dmrArtifacts: null,
    selectedExportFormat: null,
    chirpModeUserOverride: null,
    lastExportSplitRadioId: null,
    skippedServices: new Set(),
  };

  // -------------------------------------------------------------------------
  // Helpers: API, Escaping, Toasts, Clocks
  // -------------------------------------------------------------------------
  let lastFailedApiDiag = { at: 0, details: null, help: "" };

  async function api(path, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const opts = {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    };
    let resp;
    try {
      resp = await fetch(path, opts);
    } catch (netErr) {
      const e = new Error(netErr?.message || "Local backend request failed");
      e.diagnosticDetails = {
        endpoint: path,
        method,
        errorCause: netErr?.message || String(netErr),
      };
      lastFailedApiDiag = { at: Date.now(), details: e.diagnosticDetails, help: "" };
      throw e;
    }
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
      const e = new Error(msg);
      const extraInfo = body && typeof body.info === "object" && body.info ? body.info : {};
      e.diagnosticDetails = {
        endpoint: path,
        method,
        httpStatus: resp.status,
        ...extraInfo,
      };
      if (typeof extraInfo.help === "string" && extraInfo.help.trim()) {
        e.helpText = extraInfo.help.trim();
      }
      lastFailedApiDiag = { at: Date.now(), details: e.diagnosticDetails, help: e.helpText || "" };
      throw e;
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

  let lastErrorDialogState = { title: "Error", message: "", context: "", help: "", details: null, diagnostic: null };
  let lastServiceNoticeState = {
    title: "Service Temporarily Unavailable",
    message: "",
    context: "",
    details: null,
    diagnostic: null,
    onRetry: null,
  };

  /**
   * Produces specific step-by-step instructions and clickable reference links for common
   * configuration or connectivity errors when structured diagnostic help was not supplied by the server.
   */
  function inferErrorHelp(message, details = null) {
    const hay = `${message || ""} ${details?.errorCause || ""} ${details?.url || ""} ${details?.endpoint || ""}`.toLowerCase();
    if (hay.includes("brandmeister")) {
      return {
        helpTitle: "How to fix BrandMeister (API v2) configuration",
        helpSteps: [
          "Open BrandMeister SelfCare → Profile Settings → API Keys and generate a fresh v2 API key (JWT).",
          "In Preferences → DMR → BrandMeister, enter your 9-digit DMR ID + ESSID (e.g., 322490101) and paste the v2 JWT — not your SelfCare password or hotspot DMR security password.",
          "Confirm your device appears under My Devices in SelfCare, then click Test BrandMeister Key.",
        ],
        helpLinks: [
          { label: "BrandMeister SelfCare (API Keys)", url: "https://brandmeister.network/?page=profile" },
          { label: "BrandMeister API v2 Docs", url: "https://api.brandmeister.network/api-docs" },
        ],
      };
    }
    if (hay.includes("tgif")) {
      return {
        helpTitle: "How to fix TGIF Network (API v1) configuration",
        helpSteps: [
          "Log in to the TGIF Network Dashboard and generate a Static Talkgroups API v1 Bearer token (this is separate from your hotspot's DMR security password).",
          "In Preferences → DMR → TGIF Network, verify the 9-digit TGIF DMR ID + ESSID matches the exact ESSID bound to that token.",
          "Confirm your hotspot is currently powered on, online on TGIF Network, and using TGIF secure hotspot authentication.",
        ],
        helpLinks: [
          { label: "TGIF Network Dashboard", url: "https://tgif.network/" },
          { label: "TGIF Network Help", url: "https://tgif.network/help.php" },
        ],
      };
    }
    if (hay.includes("repeaterbook")) {
      return {
        helpTitle: "How to fix RepeaterBook API configuration",
        helpSteps: [
          "Open Preferences → RepeaterBook and verify your RepeaterBook REST API token (X-RB-App-Token).",
          "Ensure the RepeaterBook User-Agent field matches the exact User-Agent registered for your RepeaterBook API app.",
          "If rate-limited, wait a minute before retrying — locally cached state repeater files remain usable offline.",
        ],
        helpLinks: [
          { label: "RepeaterBook API Docs", url: "https://www.repeaterbook.com/wiki/doku.php?id=api" },
          { label: "RepeaterBook Home", url: "https://www.repeaterbook.com/" },
        ],
      };
    }
    if (hay.includes("radioid")) {
      return {
        helpTitle: "How to fix RadioID.net configuration",
        helpSteps: [
          "Public RadioID.net lookups work without an API key — try clearing the optional RadioID.net API Key if authentication failed.",
          "Verify your Amateur Callsign is registered in the RadioID.net database.",
        ],
        helpLinks: [
          { label: "RadioID.net Database Search", url: "https://radioid.net/database/search" },
          { label: "RadioID.net Static Datasets", url: "https://radioid.net/static/" },
        ],
      };
    }
    if (hay.includes("qrz")) {
      return {
        helpTitle: "How to fix QRZ.com XML Lookup configuration",
        helpSteps: [
          "Open Preferences → QRZ Lookup and confirm your QRZ.com username (callsign) and password.",
          "Verify your account has an active QRZ XML Logbook Data subscription in QRZ Account Manager.",
          "US callsigns fall back to Callook.info automatically if you prefer to continue without QRZ.",
        ],
        helpLinks: [
          { label: "QRZ XML Logbook Data", url: "https://www.qrz.com/page/xml_data.html" },
          { label: "QRZ Account Manager", url: "https://www.qrz.com/manager" },
        ],
      };
    }
    if (hay.includes("0 static talkgroups") || hay.includes("no static talkgroups")) {
      return {
        helpTitle: "No static talkgroups configured on your hotspot",
        helpSteps: [
          "Add at least one static talkgroup to your hotspot in BrandMeister SelfCare or TGIF Dashboard, OR",
          "Check 'Use default talkgroups from Preferences if hotspot has 0 static TGs configured' in DMR Studio → Hotspot Sync to populate your My Hotspot zone immediately.",
        ],
        helpLinks: [
          { label: "BrandMeister SelfCare", url: "https://brandmeister.network/?page=profile" },
          { label: "TGIF Dashboard", url: "https://tgif.network/" },
        ],
      };
    }
    if (hay.includes("hotspot dmr id") || hay.includes("dmr id + essid")) {
      return {
        helpTitle: "Configure your 9-digit Hotspot DMR ID + ESSID",
        helpSteps: [
          "Open Preferences → DMR (Alt+,) and enter your 9-digit DMR ID + ESSID under the BrandMeister and/or TGIF section.",
          "Click Save Preferences, then retry.",
        ],
        helpLinks: [],
      };
    }
    if (hay.includes("yaml") || hay.includes("validation")) {
      return {
        helpTitle: "Fix YAML formatting or required fields",
        helpSteps: [
          "Check the line/field details shown in the error message above for indentation or missing required keys.",
          "Fix the YAML syntax (2-space indentation, valid numbers/callsigns) and retry saving or importing.",
        ],
        helpLinks: [],
      };
    }
    return {
      helpTitle: "Troubleshooting & Configuration Help",
      helpSteps: [
        "Verify your settings in Preferences (Alt+,) and double-check the input values for this action.",
        "If this appears to be a software defect, click 'Report Bug on GitHub ↗' to submit the pre-filled diagnostic details.",
      ],
      helpLinks: [
        { label: "RadioPlanner GitHub Issues", url: "https://github.com/edenhare/w5cdn-radio-planner/issues" },
      ],
    };
  }

  function renderStructuredHelp(titleEl, textEl, stepsEl, linksEl, helpSpec) {
    const title = helpSpec?.helpTitle || "Troubleshooting & Configuration Help";
    const steps = Array.isArray(helpSpec?.helpSteps) ? helpSpec.helpSteps.filter(Boolean) : [];
    const links = Array.isArray(helpSpec?.helpLinks)
      ? helpSpec.helpLinks.filter((l) => l && l.label && /^https:\/\//i.test(String(l.url || "")))
      : [];
    const fallbackText = typeof helpSpec?.helpText === "string" ? helpSpec.helpText.trim() : "";

    if (titleEl) titleEl.textContent = `💡 ${title}`;
    if (stepsEl) {
      if (steps.length > 0) {
        stepsEl.innerHTML = steps.map((s) => `<li>${escHtml(s)}</li>`).join("");
        stepsEl.classList.remove("hidden");
        if (textEl) {
          textEl.textContent = "";
          textEl.classList.add("hidden");
        }
      } else {
        stepsEl.innerHTML = "";
        stepsEl.classList.add("hidden");
        if (textEl) {
          textEl.textContent = fallbackText;
          textEl.classList.toggle("hidden", !fallbackText);
        }
      }
    } else if (textEl) {
      textEl.textContent = steps.length ? steps.map((s, i) => `${i + 1}. ${s}`).join("\n") : fallbackText;
    }

    if (linksEl) {
      if (links.length > 0) {
        linksEl.innerHTML = links
          .map(
            (l) =>
              `<a class="error-help-link" href="${escHtml(l.url)}" target="_blank" rel="noopener noreferrer">${escHtml(l.label)} ↗</a>`,
          )
          .join("");
        linksEl.classList.remove("hidden");
      } else {
        linksEl.innerHTML = "";
        linksEl.classList.add("hidden");
      }
    }
  }

  function formatErrorDetailsText(details, diagnostic = null) {
    if (!details && !diagnostic) return "";
    if (typeof details === "string") return details.trim();
    const lines = [];
    if (details?.method || details?.url) {
      lines.push(`Target URL: ${[details.method, details.url].filter(Boolean).join(" ")}`);
    }
    if (details?.endpoint) lines.push(`Local API: ${[details.method, details.endpoint].filter(Boolean).join(" ")}`);
    if (details?.httpStatus || details?.status) lines.push(`HTTP Status: ${details.httpStatus || details.status}`);
    if (details?.errorCode) lines.push(`Error Code: ${details.errorCode}`);
    if (details?.errorCause) lines.push(`Cause: ${details.errorCause}`);
    if (details?.userAgent) lines.push(`User-Agent: ${details.userAgent}`);
    if (diagnostic) {
      lines.push(`Diagnosis Category: ${diagnostic.category}`);
      if (diagnostic.probeUrl) lines.push(`Health Probe URL: ${diagnostic.probeUrl}`);
      if (diagnostic.targetStatus) {
        lines.push(
          `Target Reachability: ${diagnostic.targetStatus}${diagnostic.targetHttpStatus ? ` (HTTP ${diagnostic.targetHttpStatus})` : ""}`,
        );
      }
      if (diagnostic.internetReachable !== null && diagnostic.internetReachable !== undefined) {
        lines.push(`General Internet Check: ${diagnostic.internetReachable ? "Online" : "Offline / DNS interrupted"}`);
      }
    }
    if (details && typeof details === "object") {
      for (const [k, v] of Object.entries(details)) {
        if (["method", "url", "endpoint", "httpStatus", "status", "errorCode", "errorCause", "userAgent", "help", "diagnostic"].includes(k)) continue;
        if (v === undefined || v === null || v === "") continue;
        lines.push(`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
      }
    }
    return lines.join("\n");
  }

  /**
   * Shows the non-blocking Transient Service Notice dialog (Retry / Continue Without Service)
   * when pre-diagnostics indicate a target-side outage, rate limit, or transient network hiccup.
   */
  function showServiceNoticeDialog(opts = {}) {
    const diag = opts.diagnostic || {};
    const svcName = diag.serviceName || opts.serviceName || "Remote Service";
    const summaryText =
      diag.diagnosisSummary ||
      opts.message ||
      `${svcName} appears temporarily unreachable. You can retry or continue without it.`;
    const fallbackNote =
      diag.continueFallbackNote ||
      `You can continue working in RadioPlanner without ${svcName} using local and cached data.`;
    const detailsText = formatErrorDetailsText(opts.details || null, diag);

    lastServiceNoticeState = {
      title: opts.title || `${svcName} Temporarily Unavailable`,
      message: String(opts.message || summaryText),
      context: String(opts.context || ""),
      details: opts.details || null,
      diagnostic: diag,
      onRetry: typeof opts.onRetry === "function" ? opts.onRetry : null,
    };

    if ($("serviceNoticeTitle")) $("serviceNoticeTitle").textContent = lastServiceNoticeState.title;
    if ($("serviceNoticeSummary")) $("serviceNoticeSummary").textContent = summaryText;
    if ($("serviceNoticeFallback")) $("serviceNoticeFallback").textContent = fallbackNote;
    renderStructuredHelp(
      $("serviceNoticeHelpTitle"),
      null,
      $("serviceNoticeHelpSteps"),
      $("serviceNoticeHelpLinks"),
      {
        helpTitle: diag.helpTitle || `What you can do for ${svcName}`,
        helpSteps: diag.helpSteps,
        helpLinks: diag.helpLinks,
      },
    );
    if ($("serviceNoticeTechDetails")) $("serviceNoticeTechDetails").textContent = detailsText || lastServiceNoticeState.message;
    if ($("serviceNoticeTechDetailsWrap")) $("serviceNoticeTechDetailsWrap").open = false;
    if ($("btnServiceNoticeContinue")) {
      $("btnServiceNoticeContinue").textContent = `Continue Without ${svcName.split(" (")[0]}`;
    }
    if ($("btnServiceNoticeRetry")) {
      $("btnServiceNoticeRetry").classList.toggle("hidden", !lastServiceNoticeState.onRetry);
    }
    $("serviceNoticeBackdrop")?.classList.remove("hidden");
    ($("btnServiceNoticeContinue") || $("btnServiceNoticeRetry"))?.focus();
  }

  function dismissServiceNoticeDialog() {
    $("serviceNoticeBackdrop")?.classList.add("hidden");
  }

  /**
   * Identifies user input / missing configuration / credential errors so they render as
   * calm configuration guidance (without the app bug-report prompt) rather than an app error.
   */
  function isLikelyUserConfigError(message, details = null, diagnostic = null) {
    if (diagnostic?.isUserError === true || diagnostic?.category === "config_error") return true;
    const status = Number(details?.httpStatus ?? details?.status ?? 0);
    if (status === 400 || status === 401 || status === 403 || status === 404) return true;
    const low = String(message || "").toLowerCase();
    return (
      low.includes("no tgif network api key entered") ||
      low.includes("no brandmeister api key entered") ||
      low.includes("enter a repeaterbook api key") ||
      low.includes("enter your brandmeister dmr id") ||
      low.includes("enter your tgif dmr id") ||
      low.includes("enter your hotspot dmr id") ||
      low.includes("qrz credentials not configured") ||
      low.includes("is not configured in preferences") ||
      low.includes("enter a callsign first") ||
      low.includes("assemble a plan before") ||
      low.includes("at least 2 waypoints") ||
      low.includes("add at least one talkgroup") ||
      low.includes("csv file is empty") ||
      low.includes("no csv headers found") ||
      low.includes("0 static talkgroups") ||
      low.includes("no static talkgroups") ||
      low.includes("rejected the api") ||
      low.includes("rejected this request") ||
      low.includes("rejected credentials") ||
      low.includes("yaml validation failed")
    );
  }

  /**
   * Routes a service failure intelligently:
   * - Transient target outages / rate limits / DNS hiccups -> Service Notice dialog (Retry / Continue Without Service).
   * - User / configuration errors (missing key, wrong ESSID, 401/403/404, invalid input) -> Configuration Guidance dialog (no bug report prompt).
   * - Real application / unexpected errors -> Error Dialog (with Technical Details, Copy, Report Bug on GitHub).
   */
  function handleServiceFailure(opts = {}) {
    const diag = opts.diagnostic || opts.details?.diagnostic || null;
    if (diag && diag.isTransient) {
      showServiceNoticeDialog({
        title: opts.transientTitle || `${diag.serviceName || "Remote Service"} Temporarily Unavailable`,
        message: opts.message,
        context: opts.context,
        details: opts.details,
        diagnostic: diag,
        onRetry: opts.onRetry,
      });
      return;
    }
    const userErr = isLikelyUserConfigError(opts.message, opts.details, diag);
    const resolvedTitle = userErr
      ? (diag?.helpTitle || opts.userTitle || "Configuration Required")
      : (opts.title || "Error");
    showErrorDialog(resolvedTitle, opts.message, {
      context: opts.context,
      help: opts.help,
      details: opts.details,
      diagnostic: diag,
      isUserError: userErr,
    });
  }

  /**
   * Shows either a calm Configuration Guidance dialog (when `isUserError` is true — hiding the
   * bug-report prompt) or the red Error Dialog (for real application/unexpected errors) with
   * specific step-by-step instructions, clickable reference links, Technical Diagnostics, and GitHub Bug Report.
   */
  function showErrorDialog(title, message, contextOrOpts = "") {
    const opts =
      contextOrOpts && typeof contextOrOpts === "object"
        ? contextOrOpts
        : { context: String(contextOrOpts || "") };
    const cleanMsg = String(message ?? "An unexpected error occurred.").trim();
    const details = opts.details || null;
    const diag = opts.diagnostic || details?.diagnostic || null;
    const isUserError =
      opts.isUserError !== undefined
        ? Boolean(opts.isUserError)
        : isLikelyUserConfigError(cleanMsg, details, diag);
    const inferred = inferErrorHelp(cleanMsg, details);
    const helpSpec = diag && Array.isArray(diag.helpSteps) && diag.helpSteps.length > 0
      ? {
          helpTitle: diag.helpTitle || inferred.helpTitle,
          helpSteps: diag.helpSteps,
          helpLinks: diag.helpLinks && diag.helpLinks.length ? diag.helpLinks : inferred.helpLinks,
        }
      : {
          helpTitle: inferred.helpTitle,
          helpSteps: opts.help ? String(opts.help).split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : inferred.helpSteps,
          helpLinks: inferred.helpLinks,
        };
    const detailsText = isUserError ? "" : formatErrorDetailsText(details, diag);

    lastErrorDialogState = {
      title: String(isUserError && title === "Error" ? (helpSpec.helpTitle || "Configuration Required") : (title || "Error")),
      message: cleanMsg,
      context: String(opts.context || ""),
      help: helpSpec.helpSteps.join("\n"),
      details,
      diagnostic: diag,
      isUserError,
    };
    const modalEl = $("errorAlertBackdrop")?.querySelector(".error-alert-modal");
    if (modalEl) modalEl.classList.toggle("user-guidance", isUserError);
    if ($("errorAlertTitle")) $("errorAlertTitle").textContent = lastErrorDialogState.title;
    if ($("errorAlertMessage")) $("errorAlertMessage").textContent = cleanMsg;
    renderStructuredHelp(
      $("errorAlertHelpTitle"),
      $("errorAlertHelp"),
      $("errorAlertHelpSteps"),
      $("errorAlertHelpLinks"),
      helpSpec,
    );
    if ($("errorAlertHelpBox")) $("errorAlertHelpBox").classList.remove("hidden");
    if ($("errorAlertDetails")) $("errorAlertDetails").textContent = detailsText;
    if ($("errorAlertDetailsWrap")) $("errorAlertDetailsWrap").classList.toggle("hidden", !detailsText);
    if ($("errorAlertBugReportHint")) $("errorAlertBugReportHint").classList.toggle("hidden", isUserError);
    if ($("errorAlertBugActions")) $("errorAlertBugActions").classList.toggle("hidden", isUserError);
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
          details: opts.details || undefined,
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
   * Handles toast. Real errors open the Error Dialog; transient target/network outages open
   * the Service Notice dialog offering Retry or Continue Without Service.
   * @param message — message input parameter.
   * @param type — type input parameter.
   * @param errorOrOpts — optional Error object or `{ title, context, help, details, diagnostic, onRetry }`.
   */
  function toast(message, type = "info", errorOrOpts = null) {
    if (type === "error") {
      const isErr = errorOrOpts instanceof Error;
      const opts = isErr
        ? {
            help: errorOrOpts.helpText || "",
            details: errorOrOpts.diagnosticDetails || null,
            diagnostic: errorOrOpts.diagnosticDetails?.diagnostic || null,
          }
        : errorOrOpts && typeof errorOrOpts === "object"
          ? { ...errorOrOpts }
          : {};
      if (!opts.details && lastFailedApiDiag.details && Date.now() - lastFailedApiDiag.at < 2000) {
        opts.details = lastFailedApiDiag.details;
        if (!opts.help && lastFailedApiDiag.help) opts.help = lastFailedApiDiag.help;
        if (!opts.diagnostic && lastFailedApiDiag.details?.diagnostic) opts.diagnostic = lastFailedApiDiag.details.diagnostic;
      }
      handleServiceFailure({
        title: opts.title || "Error",
        message,
        context: opts.context,
        help: opts.help,
        details: opts.details,
        diagnostic: opts.diagnostic,
        onRetry: opts.onRetry,
      });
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

  function syncAfterPanelLayout(clean) {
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

  function ensureDockEngine() {
    if (dockEngine) return dockEngine;
    if (!window.W5cdnDockEngine || typeof window.W5cdnDockEngine.create !== "function") return null;
    dockEngine = window.W5cdnDockEngine.create({
      stageEl: $("cockpitStage"),
      panels: DOCKABLE_PANELS,
      zones: DOCK_ZONES,
      resizers: DOCK_RESIZERS,
      defaults: DEFAULT_PANEL_LAYOUT,
      getLayout: () => state.prefs.panel_layout,
      onCommitLayout: (nextLayout, opts) => {
        savePanelLayout(nextLayout, opts?.quiet ?? true);
      },
      onAfterLayout: (clean) => {
        syncAfterPanelLayout(clean);
      },
      onResizeTick: () => invalidateMapSoon(),
    });
    return dockEngine;
  }

  /**
   * Applys panel layout.
   * @param layout — layout input parameter.
   */
  function applyPanelLayout(layout) {
    const engine = ensureDockEngine();
    if (engine) {
      engine.applyLayout(layout);
      return;
    }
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
    syncAfterPanelLayout(clean);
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

    const persistPayload =
      window.W5cdnDockEngine && typeof window.W5cdnDockEngine.toPersistPayload === "function"
        ? window.W5cdnDockEngine.toPersistPayload(clean, DEFAULT_PANEL_LAYOUT)
        : clean;

    try {
      const resp = await api("/api/preferences", {
        method: "PUT",
        body: JSON.stringify({ panelLayout: persistPayload }),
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
    const nextCols = sanitizeChannelTableColumns(prefs.channelTableColumns || state.prefs.channelTableColumns);
    state.prefs = { ...state.prefs, ...prefs, panel_layout: nextLayout, channelTableColumns: nextCols };
    applyVisualPrefs(state.prefs);
    applyChannelTableColumns(nextCols);
    if (state.chirpModeUserOverride === null) {
      const chirpChk = $("chkExportChirpDeviceSpecific");
      if (chirpChk) {
        chirpChk.checked = (state.prefs.chirpExportMode || "DEVICE_SPECIFIC") !== "GENERIC";
      }
    }
    syncExportSplitByBandUi();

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
    schedulePeriodicUpdateChecks();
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
  /**
   * Updates any API verification status pill (QRZ, RepeaterBook, RadioID, BrandMeister, TGIF).
   * @param elementId — DOM element ID of the status pill.
   * @param status — "verified", "unverified", or "invalid".
   */
  function renderVerificationPill(elementId, status) {
    const pill = $(elementId);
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

  function renderQrzStatusPill(status) {
    renderVerificationPill("qrzStatusPill", status);
  }

  /**
   * Shows a clear lock/masked visual indicator inside API key and password inputs
   * when a secret is already saved on disk, instead of generic empty placeholder text.
   * @param inputId — DOM ID of the password input element.
   * @param statusId — DOM ID of the status label element.
   * @param isConfigured — whether a secret is currently stored.
   * @param defaultPlaceholder — fallback placeholder when no secret is stored.
   */
  function syncSecretFieldIndicator(inputId, statusId, isConfigured, defaultPlaceholder) {
    const input = $(inputId);
    const statusEl = $(statusId);
    const saved = Boolean(isConfigured);
    if (input) {
      input.value = "";
      input.placeholder = saved ? "🔒 •••••••••••• (Saved — type to replace)" : defaultPlaceholder;
      input.closest(".secret-input-wrap")?.classList.toggle("has-saved-secret", saved);
    }
    if (statusEl) {
      statusEl.textContent = saved ? "🔒 Saved" : "Not Set";
    }
  }

  function formatNetworkPrefixesStr(map) {
    if (!map || typeof map !== "object") return "";
    return Object.entries(map)
      .filter(([k, v]) => k && v)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
  }

  function parseNetworkPrefixesStr(raw) {
    const out = {};
    String(raw || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((part) => {
        const idx = part.indexOf("=");
        if (idx <= 0) return;
        const net = part.slice(0, idx).trim();
        const pref = part.slice(idx + 1).trim().replace(/\D+/g, "");
        if (net && pref) out[net] = pref;
      });
    return out;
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
    const base =
      mode === "PROXIMITY_SEARCH"
        ? ["TEMPLATE:calling_channels", "PROXIMITY_PLAN", "TEMPLATE:noaa_wx_channels"]
        : ["TEMPLATE:calling_channels", "ROUTE_PLAN", "TEMPLATE:noaa_wx_channels"];
    if (state.prefs?.autoIncludeHotspot) {
      base.push("MY_HOTSPOT");
    }
    return base;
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
    $("radialZoneGroupingWrap")?.classList.toggle("hidden", isAviation);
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
  function getHotspotZoneName() {
    const raw = (state.prefs?.hotspotZoneName || "").trim();
    return raw || "My Hotspot";
  }

  function updateHotspotZoneLabels(zoneOverride = null) {
    const zone = (zoneOverride !== null ? String(zoneOverride) : getHotspotZoneName()).trim() || "My Hotspot";
    if ($("prefAutoIncludeHotspotZoneCode")) $("prefAutoIncludeHotspotZoneCode").textContent = zone;
    if ($("dmrHsListTitle")) $("dmrHsListTitle").textContent = `${zone} Talkgroups`;
    if ($("dmrHsAppendLabelText")) {
      $("dmrHsAppendLabelText").textContent = `Merge with other networks in "${zone}" (multi-network WPSD DMRGateway)`;
    }
    if ($("btnDmrSyncHotspot") && !$("btnDmrSyncHotspot").disabled) {
      $("btnDmrSyncHotspot").textContent = `⟳ Direct Live Sync → ${zone} Zone`;
    }
    if ($("btnDmrHsBuildApply") && !$("btnDmrHsBuildApply").disabled) {
      $("btnDmrHsBuildApply").textContent = `✓ Build → ${zone} Zone`;
      $("btnDmrHsBuildApply").title = `Save list and build all enabled talkgroups into your active plan's "${zone}" zone`;
    }
  }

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
        } else if (key === "MY_HOTSPOT") {
          title = `Personal Hotspot (${getHotspotZoneName()})`;
          badge = "HOTSPOT";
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
    const hotspotOpt = `<option value="MY_HOTSPOT">+ Personal Hotspot (${escHtml(getHotspotZoneName())}) [HOTSPOT]</option>`;
    sel.innerHTML =
      hotspotOpt +
      state.templates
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
      corridor_zone_grouping: $("inCorridorZoneGrouping")?.value || "BY_CITY",
      center_location: $("inCenterLocation").value.trim() || "Dallas, TX",
      radius_miles: Number($("inRadiusMiles").value) || 50,
      proximity_zone_grouping: $("inProximityZoneGrouping")?.value || "BY_RING_AND_CITY_SPLIT_DMR",
      include_simplex:
        state.builderMode === "ROUTE_CORRIDOR" ? $("chkCorridorSimplex").checked : $("chkRadialSimplex").checked,
      repeater_access: accessOpts.length ? accessOpts : ["OPEN"],
      sequence_order: state.sequenceOrder,
      radio_id: state.activePlan?.radio_spec?.id || state.prefs.defaultRadioId || null,
    };

    try {
      await withAppBusy(
        "Assembling channels from recipe…",
        async () => {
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
        },
        {
          detail: "Querying repeaters, organizing zones & compiling memory list…",
          showChannelOverlay: true,
        },
      );
    } catch (err) {
      toast(`Plan assembly failed: ${err.message}`, "error", err);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // -------------------------------------------------------------------------
  // Active Plan, Target Radio Controls, Channel Table & Undo Delete
  // -------------------------------------------------------------------------
  const DRAFT_PLAN_TITLES = {
    ROUTE_CORRIDOR: "Untitled Route (Draft)",
    PROXIMITY_SEARCH: "Untitled Proximity (Draft)",
    AVIATION_PLANNER: "Untitled Aviation (Draft)",
  };

  /**
   * Clears the active channel list and displays a fresh temporary draft title
   * when starting a new route, proximity, or aviation plan.
   * @param mode — target builder mode.
   */
  function startFreshDraftPlan(mode = state.builderMode) {
    const upper = String(mode || state.builderMode || "ROUTE_CORRIDOR").toUpperCase();
    const draftTitle = DRAFT_PLAN_TITLES[upper] || "Untitled Plan (Draft)";
    state.loadedRecipeFile = null;
    state.loadedRecipeName = "";
    state.loadedRecipeDescription = "";
    state.activePlan = null;
    state.dmrArtifacts = null;
    state.checkedSlots.clear();
    state.selectedSlot = null;
    state.channelFilter = "ALL";
    state.bandFilter = "ALL";
    state.searchQuery = "";
    if ($("searchChannels")) $("searchChannels").value = "";
    $("loadedRecipeBanner")?.classList.add("hidden");
    $("emptyWorkspace")?.classList.add("hidden");
    $("activePlanWorkspace")?.classList.remove("hidden");
    if ($("planTitle")) $("planTitle").textContent = draftTitle;
    if ($("planModePill")) $("planModePill").textContent = "DRAFT";
    if ($("planNoticesWrap")) {
      $("planNoticesWrap").classList.add("hidden");
      $("planNoticesWrap").innerHTML = "";
    }
    if ($("channelsTbody")) $("channelsTbody").innerHTML = "";
    if ($("tableEmpty")) {
      $("tableEmpty").textContent = "New draft plan — configure your route or proximity settings in Plan Builder and click Assemble Plan & Map.";
      $("tableEmpty").classList.remove("hidden");
    }
    if ($("selectAllChannels")) $("selectAllChannels").checked = false;
    if ($("bandKpiStrip")) $("bandKpiStrip").innerHTML = "";
    if ($("memoryChannelPill")) $("memoryChannelPill").textContent = "MEM 0 / 0 (0%)";
    if ($("summaryMetricBadge")) $("summaryMetricBadge").textContent = "Draft";
    if ($("summaryRowsList")) {
      $("summaryRowsList").innerHTML = `<div class="mgr-card-sub">Click <strong>Assemble Plan &amp; Map</strong> to populate channels for <strong>${escHtml(draftTitle)}</strong>.</div>`;
    }
    if ($("summaryBandBreakdown")) $("summaryBandBreakdown").innerHTML = "";
    if ($("summaryStatesLine")) $("summaryStatesLine").textContent = "";
    if ($("mapSubtitle")) $("mapSubtitle").textContent = "Draft — ready to assemble";
    if ($("footerStatus")) $("footerStatus").textContent = `RadioPlanner Cockpit • ${draftTitle}`;
    updateSelectedCountUi();
    renderChannelTypeFilterButtons();
    clearMapLayers();
  }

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

    // Header — only show mode-specific expansion buttons when relevant channels exist
    $("planTitle").textContent = codeplug.name;
    $("planModePill").textContent = recipe.mode;
    const planChannels = codeplug.channels || [];
    const hasDmrChannels =
      planChannels.some((c) => String(c.mode || "").toUpperCase() === "DMR") ||
      Boolean(state.activePlan.dmr_artifacts?.resolutions?.length);
    const hasDvChannels = planChannels.some((c) => {
      const m = String(c.mode || "").toUpperCase();
      return m === "DV" || m === "D-STAR" || m === "DSTAR";
    });
    const expandDmrBtn = $("btnPlanExpandDmr");
    if (expandDmrBtn) {
      expandDmrBtn.classList.toggle("hidden", !hasDmrChannels);
    }
    const expandDstarBtn = $("btnPlanExpandDstar");
    if (expandDstarBtn) {
      expandDstarBtn.classList.toggle("hidden", !hasDvChannels);
    }

    // Export format selection is independent from Target Radio Hardware:
    // initialize once if unset, and never overwrite the user's selected Export Format on radio switch.
    const expSel = $("exportProgrammerSelect");
    if (expSel) {
      if (state.selectedExportFormat) {
        expSel.value = state.selectedExportFormat;
      } else if (!expSel.value) {
        expSel.value = recipe.radio_target.programmer_format || spec.programmerType || "CHIRP";
      }
      state.selectedExportFormat = expSel.value;
    }
    const hasBandBanks = Boolean(spec.bandMemoryBanks && Object.keys(spec.bandMemoryBanks).length > 0);
    if (state.lastExportSplitRadioId !== spec.id) {
      state.lastExportSplitRadioId = spec.id;
      const splitChk = $("chkExportSplitByBand");
      if (splitChk) splitChk.checked = hasBandBanks;
    }
    syncExportSplitByBandUi();
    updateTargetBarCollapsedSummary();

    // Keep Plan Builder sequence blocks synchronized with the active plan's sequence_order
    if (Array.isArray(recipe.sequence_order) && recipe.sequence_order.length > 0) {
      state.sequenceOrder = [...recipe.sequence_order];
      renderSequenceList();
    }

    // Sync radio-aware Zone vs. Bank labels and datalist
    const zbProfile = state.activePlan.zone_bank_profile || {
      kind: "zone",
      label: "Zone",
      pluralLabel: "Zones",
      maxNameLength: 16,
      maxChannelsPerGroup: 64,
    };
    const zbGroups = state.activePlan.zone_bank_groups || [];
    if ($("btnOpenZonesBanksLabel")) {
      $("btnOpenZonesBanksLabel").textContent = zbGroups.length
        ? `${zbProfile.pluralLabel} (${zbGroups.length})`
        : zbProfile.pluralLabel;
    }
    if ($("btnAssignZoneSelectedLabel")) {
      $("btnAssignZoneSelectedLabel").textContent = `Set ${zbProfile.label}`;
    }
    if ($("zoneColHeader")) {
      const colTh = $("zoneColHeader");
      const firstText = colTh.childNodes[0];
      if (firstText && firstText.nodeType === Node.TEXT_NODE) {
        firstText.nodeValue = `${zbProfile.label} / TG`;
      }
    }
    if ($("activeZoneBankDatalist")) {
      $("activeZoneBankDatalist").innerHTML = zbGroups
        .map((g) => `<option value="${escHtml(g.name)}"></option>`)
        .join("");
    }
    if (!$("zonesBanksModalBackdrop")?.classList.contains("hidden")) {
      renderZonesBanksModal();
    }

    // Notices
    const noticesWrap = $("planNoticesWrap");
    if (notices && notices.length) {
      noticesWrap.classList.remove("hidden");
      noticesWrap.innerHTML = notices
        .map((n, idx) => {
          const level = n.level === "error" ? "error" : n.level === "info" ? "info" : "";
          const icon = level === "info" ? "ℹ️" : "⚠";
          const actionBtn = n.action
            ? `<button type="button" class="btn btn-xs" data-notice-action="${escHtml(n.action)}">${escHtml(n.actionLabel || "Details")}</button>`
            : "";
          return `
        <div class="notice-banner ${level}" data-notice-idx="${idx}">
          <span>${icon} ${escHtml(n.message)}</span>
          <span class="notice-banner-actions">${actionBtn}<button type="button" class="btn btn-ghost btn-xs notice-banner-close" data-notice-dismiss="${idx}" aria-label="Dismiss notice" title="Dismiss notice">✕</button></span>
        </div>`;
        })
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
    const hasCallingTemplate = (recipe.sequence_order || []).some(
      (k) => k === "TEMPLATE:calling_channels" || k === "TEMPLATE:builtin_calling_channels"
    );
    const fmModeActive = (recipe.radio_target.modes || []).some((m) => ["FM", "ANALOG"].includes(String(m || "").toUpperCase()));
    const callingChipHtml = `
      <label class="band-chip-label ${hasCallingTemplate && fmModeActive ? "active" : ""}" title="Include or hide National Simplex Calling channels (CALL)">
        <input type="checkbox" id="chkTargetCalling" ${hasCallingTemplate ? "checked" : ""} />
        <span class="band-dot" style="background:${getBandColor("Other")};"></span>
        <span>Calling</span>
      </label>`;
    let callingInserted = false;
    let bandsHtml = `<span class="section-label">Bands:</span>`;
    bandsHtml += effectiveSupportedBands
      .map((band) => {
        const checked = activeBandsLower.has(band.toLowerCase());
        const dotColor = getBandColor(band);
        const chip = `
        <label class="band-chip-label ${checked ? "active" : ""}">
          <input type="checkbox" data-target-band="${escHtml(band)}" ${checked ? "checked" : ""} />
          <span class="band-dot" style="background:${dotColor};"></span>
          <span>${escHtml(band)}</span>
        </label>`;
        if (band.toLowerCase() === "wx") {
          callingInserted = true;
          return chip + callingChipHtml;
        }
        return chip;
      })
      .join("");
    if (!callingInserted) {
      bandsHtml += callingChipHtml;
    }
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
        else if (up === "DIGITAL") normSet.add("DMR");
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
          if (up === "DIGITAL") return "DMR";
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
  /**
   * Updates the 1-line summary shown in the Target Radio header when the Target Bar is collapsed.
   */
  function updateTargetBarCollapsedSummary() {
    const el = $("targetBarCollapsedSummary");
    const bodyEl = $("targetBarBody");
    if (!el) return;
    if (!state.activePlan || !state.activePlan.active) {
      el.textContent = "";
      el.classList.add("hidden");
      return;
    }
    const spec = state.activePlan.radio_spec || {};
    const rt = state.activePlan.recipe?.radio_target || {};
    const radioLabel = `${spec.brand || ""} ${spec.model || ""}`.trim();
    const bandsLabel = (rt.bands || []).join(", ");
    const modesLabel = (rt.modes || []).join(", ");
    const previews = state.activePlan.naming_previews || [];
    const curNaming = rt.naming_format || "CITY_FREQ";
    const namingObj = previews.find((p) => p.code === curNaming);
    const namingLabel = namingObj ? namingObj.label : curNaming;
    el.textContent = [radioLabel, bandsLabel, modesLabel, namingLabel].filter(Boolean).join(" • ");
    const isCollapsed = Boolean(bodyEl && bodyEl.classList.contains("hidden"));
    el.classList.toggle("hidden", !isCollapsed);
  }

  function updateSelectedCountUi() {
    const count = state.checkedSlots.size;
    $("selectedCount").textContent = String(count);
    $("btnDeleteSelected").disabled = count === 0;
    if ($("selectedZoneCount")) $("selectedZoneCount").textContent = String(count);
    if ($("btnAssignZoneSelected")) $("btnAssignZoneSelected").disabled = count === 0;
    if ($("bulkSelectionBar")) $("bulkSelectionBar").classList.toggle("hidden", count === 0);
    if (!$("zonesBanksModalBackdrop")?.classList.contains("hidden")) {
      renderZonesBanksModal();
    }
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
      $("tableEmpty").textContent = "No channels match this filter. Clear search or switch filter buttons above.";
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

        const modeUp = String(ch.mode || "FM").toUpperCase();
        let modePill = `<span class="pill mono">${escHtml(ch.mode || "FM")}</span>`;
        if (modeUp === "DMR") {
          modePill = `<span class="pill pill-violet mono" title="Digital Mobile Radio (DMR)">DMR</span>`;
        } else if (modeUp === "DV" || modeUp === "D-STAR" || modeUp === "DSTAR") {
          modePill = `<span class="pill pill-cyan mono" title="D-STAR Digital Voice">D-STAR</span>`;
        } else if (modeUp === "AM") {
          modePill = `<span class="pill pill-amber mono">AM</span>`;
        }

        const dupText = ch.is_simplex ? "Simplex" : `${ch.offsetDir} ${Number(ch.offset).toFixed(3)}`;
        let toneText = "-";
        if (modeUp === "DMR") {
          const ccStr = ch.colorCode !== null && ch.colorCode !== undefined ? `CC ${ch.colorCode}` : "CC ?";
          const tsStr = ch.timeSlot ? ` TS${ch.timeSlot}` : "";
          const tgStr = ch.dmrId ? ` · TG ${ch.dmrId}` : "";
          toneText = `${ccStr}${tsStr}${tgStr}`;
        } else if (modeUp === "DV") {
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
        const zoneTgText = [ch.zoneName, ch.contact].filter(Boolean).join(" / ") || (ch.dmrId ? `TG ${ch.dmrId}` : "-");
        const isDefaultTgFallback =
          modeUp === "DMR" &&
          (ch.dmrResolutionStatus === "UNVERIFIED_NON_BM" || ch.dmrResolutionSource === "FALLBACK");
        const defaultTgBadge = isDefaultTgFallback
          ? `<button type="button" class="dmr-default-tg-pill" data-dmr-customize-slot="${ch.number}" title="Using default fallback talkgroup (not on BrandMeister). Click to customize this repeater's profile.">Default TG ✎</button>`
          : "";
        const hasCoords = Boolean(ch.lat && ch.lon);

        return `
        <tr data-slot="${ch.number}" class="${isSelected ? "selected" : ""} ${isDefaultTgFallback ? "row-dmr-fallback" : ""}">
          <td class="col-chk">
            <input type="checkbox" class="ch-row-chk" data-chk-slot="${ch.number}" ${isChecked ? "checked" : ""} aria-label="Select slot ${ch.number}" />
          </td>
          <td class="col-slot mono" data-col="slot">${ch.number}</td>
          <td class="col-badges" data-col="badges">${typePill} ${modePill}</td>
          <td class="col-lcd" data-col="lcd"><span class="lcd-badge">${escHtml(ch.name)}</span></td>
          <td class="col-call mono" data-col="call">${escHtml(ch.callsign || "-")}</td>
          <td class="col-freq mono freq-rx" data-col="rx">${Number(ch.rxFreq).toFixed(5)}</td>
          <td class="col-freq mono freq-tx" data-col="tx">${Number(ch.txFreq).toFixed(5)}</td>
          <td class="col-dup mono" data-col="dup">${escHtml(dupText)}</td>
          <td class="col-tone mono" data-col="tone" title="${escHtml(toneText)}">${escHtml(toneText)}${defaultTgBadge}</td>
          <td class="col-power mono" data-col="power">${escHtml(ch.power || "High")}</td>
          <td class="col-zone mono" data-col="zone" title="${escHtml(zoneTgText)}">${escHtml(zoneTgText)}</td>
          <td class="col-loc" data-col="loc" title="${escHtml(locText)}">${escHtml(locText)}</td>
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
    applyChannelTableColumns(state.prefs.channelTableColumns);
    updateSelectedCountUi();
  }

  /**
   * Applies visibility and pixel widths from Preferences to the main Route / Proximity / Aviation channel table.
   */
  function applyChannelTableColumns(rawCols) {
    const cols = sanitizeChannelTableColumns(rawCols || state.prefs.channelTableColumns);
    const table = $("channelsTable");
    if (!table) return;
    let totalVisiblePx = 42 + 184; // checkbox + sticky Actions
    for (const def of CHANNEL_TABLE_COL_DEFS) {
      const cfg = cols[def.key];
      const hidden = !cfg.visible;
      if (!hidden) totalVisiblePx += cfg.width;
      const th = table.querySelector(`thead th[data-col="${def.key}"]`);
      if (th) {
        th.classList.toggle("col-hidden", hidden);
        th.style.width = hidden ? "" : `${cfg.width}px`;
      }
      table.querySelectorAll(`tbody td[data-col="${def.key}"]`).forEach((td) => {
        td.classList.toggle("col-hidden", hidden);
        td.style.width = hidden ? "" : `${cfg.width}px`;
      });
    }
    table.style.minWidth = `${Math.max(520, totalVisiblePx)}px`;
  }

  function renderPrefChannelColumnsEditor(rawCols) {
    const container = $("prefChannelColumnsList");
    if (!container) return;
    const cols = sanitizeChannelTableColumns(rawCols || state.prefs.channelTableColumns);
    container.innerHTML = CHANNEL_TABLE_COL_DEFS.map((def) => {
      const cfg = cols[def.key];
      return `
        <div class="pref-col-row" data-pref-col-row="${escHtml(def.key)}">
          <label>
            <input type="checkbox" data-pref-col-vis="${escHtml(def.key)}" ${cfg.visible ? "checked" : ""} />
            <span>${escHtml(def.label)}</span>
          </label>
          <span style="display:inline-flex; align-items:center; gap:4px;">
            <input type="number" class="input input-sm mono pref-col-width-input" data-pref-col-width="${escHtml(def.key)}" min="44" max="600" value="${cfg.width}" aria-label="${escHtml(def.label)} width (px)" />
            <span class="mono" style="font-size:0.8em; color:var(--text-muted);">px</span>
          </span>
        </div>`;
    }).join("");
  }

  function readPrefChannelColumnsFromDom() {
    const out = sanitizeChannelTableColumns(state.prefs.channelTableColumns);
    for (const def of CHANNEL_TABLE_COL_DEFS) {
      const visEl = document.querySelector(`[data-pref-col-vis="${def.key}"]`);
      const wEl = document.querySelector(`[data-pref-col-width="${def.key}"]`);
      if (visEl) out[def.key].visible = Boolean(visEl.checked);
      if (wEl) {
        const n = Number(wEl.value);
        if (Number.isFinite(n)) out[def.key].width = Math.max(44, Math.min(600, Math.round(n)));
      }
    }
    return sanitizeChannelTableColumns(out);
  }

  function initChannelColumnResizers() {
    const table = $("channelsTable");
    if (!table) return;
    table.querySelectorAll("[data-col-resize]").forEach((handle) => {
      const colKey = handle.dataset.colResize;
      let startX = 0;
      let startW = 100;
      let dragging = false;

      handle.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const def = CHANNEL_TABLE_COL_DEFS.find((d) => d.key === colKey);
        if (!def) return;
        const next = sanitizeChannelTableColumns(state.prefs.channelTableColumns);
        next[colKey].width = def.defaultWidth;
        state.prefs.channelTableColumns = next;
        applyChannelTableColumns(next);
        void api("/api/preferences", {
          method: "PUT",
          body: JSON.stringify({ channelTableColumns: next }),
        }).catch(() => {});
      });

      handle.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const th = handle.closest("th[data-col]");
        if (!th) return;
        dragging = true;
        startX = e.clientX;
        startW = Math.round(th.getBoundingClientRect().width) || state.prefs.channelTableColumns?.[colKey]?.width || 100;
        handle.classList.add("resizing");
        handle.setPointerCapture(e.pointerId);
      });

      handle.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const nextW = Math.max(44, Math.min(600, Math.round(startW + (e.clientX - startX))));
        const next = sanitizeChannelTableColumns(state.prefs.channelTableColumns);
        next[colKey].width = nextW;
        state.prefs.channelTableColumns = next;
        applyChannelTableColumns(next);
      });

      const finishResize = () => {
        if (!dragging) return;
        dragging = false;
        handle.classList.remove("resizing");
        const next = sanitizeChannelTableColumns(state.prefs.channelTableColumns);
        void api("/api/preferences", {
          method: "PUT",
          body: JSON.stringify({ channelTableColumns: next }),
        }).catch(() => {});
      };
      handle.addEventListener("pointerup", finishResize);
      handle.addEventListener("pointercancel", finishResize);
    });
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
    const callingChk = $("chkTargetCalling");
    const includeCalling = callingChk ? callingChk.checked : undefined;

    try {
      await withAppBusy(
        "Updating channel list…",
        async () => {
          const updated = await api("/api/codeplug/update", {
            method: "POST",
            body: JSON.stringify({
              radio_id: radioId,
              naming_format: namingFormat,
              bands,
              modes,
              changed,
              include_gmrs_std: includeGmrsStd,
              ...(includeCalling !== undefined ? { include_calling: includeCalling } : {}),
              radio_changed: radioChanged,
            }),
          });
          state.checkedSlots.clear();
          renderActivePlan(updated);
          toast(updated.message || "Target radio updated", "success");
        },
        {
          detail: "Applying target radio limits, bands, modes & zone grouping…",
          showChannelOverlay: true,
        },
      );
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
      await withAppBusy(
        "Expanding DMR talkgroups…",
        async () => {
          const routeZone = ($("dmrRouteZoneOverride")?.value || "").trim();
          const updated = await api("/api/codeplug/expand-dmr", {
            method: "POST",
            body: JSON.stringify(routeZone ? { dmr_zone: routeZone } : {}),
          });
          state.dmrArtifacts = updated.dmr_artifacts || updated.active_plan?.dmr_artifacts || null;
          renderActivePlan(updated);
          if (!$("dmrStudioBackdrop")?.classList.contains("hidden")) {
            renderDmrArtifactsView();
          }
          toast(updated.message || "DMR talkgroups expanded", "success");
          const fallbackCount = (state.dmrArtifacts?.resolutions || []).filter(
            (r) => r.status === "UNVERIFIED_NON_BM" || r.source === "FALLBACK"
          ).length;
          if (fallbackCount > 0) {
            openDmrFallbackDialog(state.dmrArtifacts);
          }
        },
        {
          detail: "Resolving BrandMeister, TGIF & saved profile talkgroups and RX groups…",
          showChannelOverlay: true,
        },
      );
    } catch (err) {
      toast(`DMR expansion failed: ${err.message}`, "error", err);
    }
  }

  /**
   * Expands D-STAR (DV) channels across the operator's configured reflector/command presets.
   */
  async function expandDstarPresets() {
    if (!state.activePlan) return;
    try {
      await withAppBusy(
        "Expanding D-STAR presets…",
        async () => {
          const updated = await api("/api/codeplug/expand-dstar", { method: "POST" });
          renderActivePlan(updated);
          toast(updated.message || "D-STAR presets expanded", "success");
        },
        {
          detail: "Generating D-STAR reflector & command channels…",
          showChannelOverlay: true,
        },
      );
    } catch (err) {
      toast(`D-STAR expansion failed: ${err.message}`, "error");
    }
  }

  /**
   * Builds a default suggested export filename for the Save File dialog based on the active
   * plan, radio model, and currently selected export format (user can edit it in the Save dialog).
   * @param programmer — selected export format key (CHIRP, RT_SYSTEMS, VENDOR_CPS, GENERIC_CSV, etc.).
   */
  function getDefaultExportFilename(programmer) {
    const raw = (state.activePlan?.default_export_filename || `${state.activePlan?.codeplug?.name || "codeplug"}.csv`).trim();
    const progSlug = String(programmer || "csv").trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_");
    const replaced = raw.replace(/-(?:chirp|rt_systems|vendor_cps|generic_csv|btech_cps|opengd77)(?=-\d{6}\.csv$)/i, `-${progSlug}`);
    return replaced || "codeplug.csv";
  }

  /**
   * Syncs Export button label/tooltip with the selected export format and Split by Band toggle.
   */
  function syncExportSplitByBandUi() {
    const splitChk = $("chkExportSplitByBand");
    const splitWrap = $("exportSplitBandWrap");
    const chirpWrap = $("exportChirpModeWrap");
    const chirpChk = $("chkExportChirpDeviceSpecific");
    const prog = $("exportProgrammerSelect")?.value || "";
    const btn = $("btnPlanExportCsv");
    if (!btn) return;
    const activeSpec = state.activePlan?.radio_spec || null;
    const cpsFileCount = activeSpec?.dmr?.cpsFiles ? Object.keys(activeSpec.dmr.cpsFiles).length : 0;
    const isVendorMultiFile = prog === "VENDOR_CPS" && cpsFileCount > 1;
    const isRtMultiFile = prog === "RT_SYSTEMS" && cpsFileCount > 1;
    const isMultiFileZip = isVendorMultiFile || isRtMultiFile;
    if (splitWrap) splitWrap.classList.toggle("hidden", isMultiFileZip);
    if (chirpWrap) {
      const isChirp = prog === "CHIRP";
      chirpWrap.classList.toggle("hidden", !isChirp);
      if (isChirp) {
        const radioName = activeSpec ? `${activeSpec.brand || ""} ${activeSpec.model || ""}`.trim() : "Target Radio";
        const hasChirpProfile = Boolean(activeSpec?.chirp);
        chirpWrap.title = hasChirpProfile
          ? `Tailor CHIRP CSV power levels, tuning steps, RX-only duplex, narrowband mode, and columns to ${radioName}. Uncheck for a universal 21-column generic CHIRP CSV.`
          : `${radioName} does not define custom CHIRP driver overrides; exports universal 21-column CHIRP CSV.`;
      }
    }
    if (isMultiFileZip) {
      const countLabel = `${isRtMultiFile ? 5 : cpsFileCount} CSVs`;
      const radioLabel = activeSpec ? `${activeSpec.brand || ""} ${activeSpec.model || ""}`.trim() : "Factory";
      btn.textContent = `⬇ Export ZIP (${countLabel})`;
      btn.title = isRtMultiFile
        ? `Download linked ${radioLabel} RT Systems ZIP bundle (${countLabel})`
        : `Download linked ${radioLabel} Factory CPS ZIP bundle (${countLabel})`;
      return;
    }
    const isSplit = Boolean(splitChk && splitChk.checked);
    const chirpTag =
      prog === "CHIRP"
        ? chirpChk && !chirpChk.checked
          ? "Generic CHIRP CSV"
          : "Radio-Specific CHIRP CSV"
        : "CSV";
    btn.textContent = isSplit ? "⬇ Export Band CSVs" : "⬇ Export CSV";
    btn.title = isSplit
      ? `Download separate 1..N ${chirpTag} files per RF band (for radios with per-band memory tabs) & save to ./exports/`
      : `Download ${chirpTag} & save to ./exports/`;
  }

  /**
   * Exports active CSV, per-band CSVs, or a linked multi-file CPS ZIP bundle directly from the Target Radio section.
   */
  async function exportActiveCsv() {
    if (!state.activePlan) return;
    const programmer = $("exportProgrammerSelect").value;
    const activeSpec = state.activePlan?.radio_spec || null;
    const cpsFileCount = activeSpec?.dmr?.cpsFiles ? Object.keys(activeSpec.dmr.cpsFiles).length : 0;
    const isVendorMultiFile = programmer === "VENDOR_CPS" && cpsFileCount > 1;
    const isRtMultiFile = programmer === "RT_SYSTEMS" && cpsFileCount > 1;
    if (isVendorMultiFile || isRtMultiFile) {
      await exportDmrCpsBundleZip(isRtMultiFile ? "RT_SYSTEMS" : "BTECH_CPS");
      return;
    }
    const filename = getDefaultExportFilename(programmer);
    const splitByBand = Boolean($("chkExportSplitByBand")?.checked);
    const chirpMode =
      programmer === "CHIRP"
        ? $("chkExportChirpDeviceSpecific")?.checked === false
          ? "GENERIC"
          : "DEVICE_SPECIFIC"
        : undefined;

    try {
      if (splitByBand) {
        const res = await api("/api/codeplug/export-by-band", {
          method: "POST",
          body: JSON.stringify({
            programmer_type: programmer,
            filename,
            ...(chirpMode ? { chirp_mode: chirpMode } : {}),
          }),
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
        body: JSON.stringify({
          programmer_type: programmer,
          filename,
          ...(chirpMode ? { chirp_mode: chirpMode } : {}),
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: `HTTP ${resp.status}` }));
        throw new Error(err.detail || `HTTP ${resp.status}`);
      }
      const csvText = await resp.text();
      const outName = filename.toLowerCase().endsWith(".csv") ? filename : `${filename}.csv`;
      const saved = await downloadTextFile(outName, csvText, "text/csv;charset=utf-8");
      if (saved) {
        const fmtLabel =
          programmer === "CHIRP"
            ? chirpMode === "GENERIC"
              ? "CHIRP · Generic"
              : "CHIRP · Radio-Specific"
            : programmer;
        toast(`Exported ${outName} (${fmtLabel}) & saved to ./exports/`, "success");
      }
    } catch (err) {
      toast(`Export failed: ${err.message}`, "error", err);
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

    const modeUp = String($("editChMode").value || "").toUpperCase();
    const isDmr = modeUp === "DMR";
    const isDv = modeUp === "DV";
    const isDigital = isDmr || isDv;
    const tmEl = $("editChToneMode");
    const tv = $("editChToneVal");
    if (isDigital) {
      tmEl.value = "None";
      tmEl.disabled = true;
      syncTplToneValSelect(tv, "None", "None");
    } else {
      tmEl.disabled = false;
      syncTplToneValSelect(tv, tmEl.value, tv?.value);
    }

    const dmrSection = $("editChDmrSection");
    if (dmrSection) {
      dmrSection.classList.toggle("hidden", !isDmr);
      if (isDmr && $("editChColorCode") && $("editChColorCode").value === "") {
        $("editChColorCode").value = "1";
      }
    }

    const dstarSection = $("editChDstarSection");
    if (dstarSection) {
      const isDv = modeUp === "DV";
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
   * Parses a comma-separated Zone/Bank string into unique trimmed names (preserving order).
   */
  function parseZoneChipList(raw) {
    const out = [];
    const seen = new Set();
    for (const part of String(raw || "").split(",")) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  }

  let editChZoneChipsState = [];

  function getActiveEditChannelZoneProfile() {
    return (
      state.activePlan?.zone_bank_profile || {
        kind: "zone",
        label: "Zone",
        pluralLabel: "Zones",
        maxNameLength: 16,
        supportsZonesOrBanks: true,
      }
    );
  }

  function renderEditChZonePicker() {
    const zbProf = getActiveEditChannelZoneProfile();
    const chipsEl = $("editChZoneChips");
    const hiddenEl = $("editChZoneName");
    const selectEl = $("editChZoneSelect");
    const newInputEl = $("editChZoneNewInput");
    const labelEl = $("editChZoneLabel");

    if (hiddenEl) {
      hiddenEl.value = editChZoneChipsState.join(", ");
    }
    if (labelEl) {
      labelEl.textContent = `${zbProf.pluralLabel || `${zbProf.label}s`} (Optional — max ${zbProf.maxNameLength} chars each)`;
    }
    if (newInputEl) {
      newInputEl.maxLength = zbProf.maxNameLength || 16;
      newInputEl.placeholder = `Or type new ${zbProf.label} name…`;
    }
    if (chipsEl) {
      if (editChZoneChipsState.length === 0) {
        chipsEl.innerHTML = `<span class="zone-chips-empty">No ${escHtml(zbProf.label)} assigned</span>`;
      } else {
        chipsEl.innerHTML = editChZoneChipsState
          .map(
            (name) =>
              `<span class="zone-chip mono">${escHtml(name)}<button type="button" class="zone-chip-remove" data-remove-zone="${escHtml(name)}" aria-label="Remove ${escHtml(name)}" title="Remove ${escHtml(name)}">×</button></span>`,
          )
          .join("");
      }
    }
    if (selectEl) {
      const groups = state.activePlan?.zone_bank_groups || [];
      const activeLower = new Set(editChZoneChipsState.map((z) => z.toLowerCase()));
      const available = groups.filter((g) => g && g.name && !activeLower.has(String(g.name).toLowerCase()));
      const opts = [
        `<option value="">${
          available.length > 0
            ? `+ Add existing ${escHtml(zbProf.label)}…`
            : groups.length > 0
              ? `All existing ${escHtml(zbProf.pluralLabel || `${zbProf.label}s`)} added`
              : `No existing ${escHtml(zbProf.pluralLabel || `${zbProf.label}s`)} yet`
        }</option>`,
        ...available.map(
          (g) => `<option value="${escHtml(g.name)}">${escHtml(g.name)} (${Number(g.count || 0)} ch)</option>`,
        ),
      ];
      selectEl.innerHTML = opts.join("");
      selectEl.value = "";
      selectEl.disabled = available.length === 0;
    }
  }

  function addEditChZoneNames(raw) {
    const zbProf = getActiveEditChannelZoneProfile();
    const maxLen = zbProf.maxNameLength || 16;
    const incoming = parseZoneChipList(raw);
    if (incoming.length === 0) return false;
    const existingLower = new Set(editChZoneChipsState.map((z) => z.toLowerCase()));
    let changed = false;
    for (const item of incoming) {
      const trimmed = item.slice(0, maxLen).trim();
      if (!trimmed) continue;
      if (!existingLower.has(trimmed.toLowerCase())) {
        editChZoneChipsState.push(trimmed);
        existingLower.add(trimmed.toLowerCase());
        changed = true;
      }
    }
    if (changed) renderEditChZonePicker();
    return changed;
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
    const initToneMode = ch.toneMode || "None";
    $("editChToneMode").value = initToneMode;
    const initToneVal =
      initToneMode === "DCS" || initToneMode === "DTCS"
        ? ch.dcs || "023"
        : initToneMode === "Tone" || initToneMode === "TSQL"
          ? ch.ctcss || "88.5"
          : "None";
    syncTplToneValSelect($("editChToneVal"), initToneMode === "DTCS" ? "DCS" : initToneMode, initToneVal);
    $("editChCity").value = ch.city || "";
    $("editChState").value = ch.state || "";
    if ($("editChColorCode")) {
      $("editChColorCode").value =
        ch.colorCode !== null && ch.colorCode !== undefined ? String(ch.colorCode) : "1";
    }
    if ($("editChTimeSlot")) {
      $("editChTimeSlot").value = Number(ch.timeSlot) === 2 ? "2" : "1";
    }
    if ($("editChDmrRepeaterId")) $("editChDmrRepeaterId").value = ch.dmrRepeaterId || "";
    if ($("editChDmrId")) $("editChDmrId").value = ch.dmrId || "";
    if ($("editChContact")) $("editChContact").value = ch.contact || "";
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
    editChZoneChipsState = parseZoneChipList(ch.zoneName || "");
    if ($("editChZoneNewInput")) $("editChZoneNewInput").value = "";
    renderEditChZonePicker();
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
   * Handles populate print card (paginated with Page X of Y footers via W5cdnPrintPreview).
   * @param report — report input parameter.
   * @param view — view input parameter.
   * @param overrides — optional print layout overrides.
   */
  function populatePrintCard(report, view = "full", overrides = {}) {
    if (!report) return null;
    if (window.W5cdnPrintPreview && typeof window.W5cdnPrintPreview.buildReportPrintDocument === "function") {
      const mapData = state.activePlan?.map_data || state.activePlan?.map || null;
      const doc = window.W5cdnPrintPreview.buildReportPrintDocument(report, mapData, {
        view,
        orientation: overrides.orientation || (view === "pocket" ? "portrait" : "landscape"),
        pageSize: overrides.pageSize || "Letter",
        density: overrides.density || "standard",
        includeMap: overrides.includeMap !== undefined ? overrides.includeMap : view === "full",
        showBasemap: overrides.showBasemap !== undefined ? overrides.showBasemap : true,
        showRangeRings: overrides.showRangeRings !== undefined ? overrides.showRangeRings : true,
        ringColorMode: overrides.ringColorMode || "repeater",
        ringRadiusMiles: overrides.ringRadiusMiles ?? "auto",
        splitMode: overrides.splitMode || "150",
        selectedSegment: overrides.selectedSegment ?? "all",
        distanceUnit: state.prefs.distanceUnit || "MILES",
      });
      if (!overrides.skipPrintContainer) {
        $("printCardContainer").innerHTML = doc.previewHtml;
      }
      return doc;
    }
    $("printCardContainer").textContent = report.text || "";
    return null;
  }

  let activePrintDoc = null;

  function applyPrintPreviewZoom() {
    const stage = $("printPreviewStage");
    const pagesEl = $("printPreviewPages");
    const zoomSel = $("ppZoomSelect");
    if (!stage || !pagesEl || !zoomSel) return;
    const firstSheet = pagesEl.querySelector(".print-sheet");
    if (!firstSheet) return;
    const mode = zoomSel.value || "fit";
    let scale = 1;
    if (mode === "fit") {
      const availW = Math.max(320, stage.clientWidth - 48);
      const sheetW = firstSheet.offsetWidth || 1056;
      scale = Math.min(1, Number((availW / sheetW).toFixed(3)));
    } else {
      const parsed = Number(mode);
      scale = Number.isFinite(parsed) && parsed > 0.2 ? parsed : 1;
    }
    pagesEl.style.transform = scale === 1 ? "" : `scale(${scale})`;
  }

  function populateSegmentSelect(selectEl, segments, preserveValue) {
    if (!selectEl) return "all";
    const opts = [
      `<option value="all">All Segments (${segments.length})</option>`,
      ...segments.map(
        (seg) =>
          `<option value="${seg.index}">${escHtml(seg.shortLabel)} — ${seg.channels.length} ch</option>`
      ),
    ];
    selectEl.innerHTML = opts.join("");
    const valid =
      preserveValue === "all" ||
      (Number.isFinite(Number(preserveValue)) && segments.some((s) => s.index === Number(preserveValue)));
    const nextVal = valid ? String(preserveValue) : "all";
    selectEl.value = nextVal;
    return nextVal;
  }

  function renderReportStripMap() {
    const stage = $("reportStripMapStage");
    if (!stage || !state.activeReport || !window.W5cdnPrintPreview?.computeRouteSegments) return;
    const splitMode = $("stripSplitModeSelect")?.value || "150";
    const showBasemap = $("chkStripShowBasemap") ? Boolean($("chkStripShowBasemap").checked) : true;
    const showRangeRings = Boolean($("chkStripShowRings")?.checked);
    const ringColorMode = $("stripRingColorSelect")?.value === "band" ? "band" : "repeater";
    const ringRadiusMiles = $("stripRingRadiusSelect")?.value || "auto";
    if ($("stripRingColorSelect")) $("stripRingColorSelect").disabled = !showRangeRings;
    if ($("stripRingRadiusSelect")) $("stripRingRadiusSelect").disabled = !showRangeRings;

    const stripMaxRows =
      typeof window.W5cdnPrintPreview.computeStripMapMaxRows === "function"
        ? window.W5cdnPrintPreview.computeStripMapMaxRows({
            orientation: "landscape",
            pageSize: "Letter",
            density: "standard",
          })
        : 18;
    const segments = window.W5cdnPrintPreview.computeRouteSegments(
      state.activePlan?.map_data || state.activePlan?.map || null,
      state.activeReport.channels || [],
      {
        splitMode,
        ringRadiusMiles,
        distanceUnit: state.prefs.distanceUnit || "MILES",
        orientation: "landscape",
        pageSize: "Letter",
        density: "standard",
        maxRowsPerSegment: stripMaxRows,
        autoFitPage: true,
      }
    );
    const prevSel = $("stripSegmentSelect")?.value || "all";
    const activeSel = populateSegmentSelect($("stripSegmentSelect"), segments, prevSel);

    const isSingle = activeSel !== "all" && Number.isFinite(Number(activeSel));
    const activeIdx = isSingle ? Number(activeSel) : -1;
    if ($("btnStripSegPrev")) $("btnStripSegPrev").disabled = segments.length <= 1 || (isSingle && activeIdx <= 0);
    if ($("btnStripSegNext")) {
      $("btnStripSegNext").disabled = segments.length <= 1 || (isSingle && activeIdx >= segments.length - 1);
    }

    const toShow = isSingle ? segments.filter((s) => s.index === activeIdx) : segments;
    stage.innerHTML = toShow
      .map((seg) => {
        const blk = window.W5cdnPrintPreview.buildStripSegmentBlock(seg, {
          orientation: "landscape",
          showBasemap,
          showRangeRings,
          ringColorMode,
          ringRadiusMiles,
          distanceUnit: state.prefs.distanceUnit || "MILES",
        });
        const chWord = seg.channels.length === 1 ? "channel" : "channels";
        const autoFitTag = seg.autoReduced
          ? ` <span class="strip-autofit-badge" title="Segment distance automatically reduced so repeater list and map fit on one printed page">auto-fit</span>`
          : "";
        return `
          <article class="strip-map-card" data-segment-index="${seg.index}" data-auto-reduced="${seg.autoReduced ? "true" : "false"}">
            <div class="strip-map-card-header">
              <strong>${escHtml(seg.title)}</strong>
              <span class="mono">${seg.channels.length} ${chWord}${autoFitTag}</span>
            </div>
            ${blk.bodyHtml}
          </article>`;
      })
      .join("");
  }

  function renderPrintPreviewModal() {
    if (!state.activeReport) return;
    const rawView = $("ppViewSelect")?.value || "full";
    const view = rawView === "pocket" ? "pocket" : rawView === "strip_map" ? "strip_map" : "full";
    const includeMapChk = $("chkPpIncludeMap");
    const includeMapWrap = $("ppIncludeMapWrap");
    const mapControls = $("ppMapControls");
    const stripControls = $("ppStripControls");
    const isFull = view === "full";
    const isStrip = view === "strip_map";
    if (includeMapWrap) includeMapWrap.classList.toggle("hidden", !isFull);
    if (stripControls) stripControls.classList.toggle("hidden", !isStrip);
    const includeMap = isFull && Boolean(includeMapChk?.checked);
    if (mapControls) mapControls.classList.toggle("hidden", !(includeMap || isStrip));

    const showBasemap = $("chkPpShowBasemap") ? Boolean($("chkPpShowBasemap").checked) : true;
    const showRangeRings = Boolean($("chkPpShowRings")?.checked);
    if ($("ppRingColorSelect")) $("ppRingColorSelect").disabled = !showRangeRings;
    if ($("ppRingRadiusSelect")) $("ppRingRadiusSelect").disabled = !showRangeRings;

    const orientation = $("ppOrientationSelect")?.value === "portrait" ? "portrait" : "landscape";
    const pageSize = $("ppPageSizeSelect")?.value === "A4" ? "A4" : "Letter";
    const density = $("ppDensitySelect")?.value || "standard";
    const ringColorMode = $("ppRingColorSelect")?.value === "band" ? "band" : "repeater";
    const ringRadiusMiles = $("ppRingRadiusSelect")?.value || "auto";
    const splitMode = $("ppStripSplitSelect")?.value || "150";

    let selectedSegment = "all";
    if (isStrip && window.W5cdnPrintPreview?.computeRouteSegments) {
      const ppMaxRows =
        typeof window.W5cdnPrintPreview.computeStripMapMaxRows === "function"
          ? window.W5cdnPrintPreview.computeStripMapMaxRows({ orientation, pageSize, density })
          : undefined;
      const segs = window.W5cdnPrintPreview.computeRouteSegments(
        state.activePlan?.map_data || state.activePlan?.map || null,
        state.activeReport.channels || [],
        {
          splitMode,
          ringRadiusMiles,
          distanceUnit: state.prefs.distanceUnit || "MILES",
          orientation,
          pageSize,
          density,
          maxRowsPerSegment: ppMaxRows,
          autoFitPage: true,
        }
      );
      selectedSegment = populateSegmentSelect($("ppStripSegmentSelect"), segs, $("ppStripSegmentSelect")?.value || "all");
    }

    activePrintDoc = populatePrintCard(state.activeReport, view, {
      orientation,
      pageSize,
      density,
      includeMap,
      showBasemap,
      showRangeRings,
      ringColorMode,
      ringRadiusMiles,
      splitMode,
      selectedSegment,
      skipPrintContainer: true,
    });

    if (!activePrintDoc) return;
    $("printPreviewPages").innerHTML = activePrintDoc.previewHtml;
    const pageWord = activePrintDoc.pageCount === 1 ? "page" : "pages";
    const autoFitNote = isStrip && activePrintDoc.autoReducedCount > 0 ? " · auto-fit" : "";
    const mapTag = isStrip
      ? ` · ${activePrintDoc.segmentCount || 1} segment${(activePrintDoc.segmentCount || 1) === 1 ? "" : "s"}${autoFitNote}`
      : activePrintDoc.hasMapPage
        ? ` · Map (${activePrintDoc.mapSiteCount} sites)`
        : "";
    if ($("printPreviewPageBadge")) {
      $("printPreviewPageBadge").textContent = `${activePrintDoc.pageCount} ${pageWord} · ${
        orientation === "landscape" ? "Landscape" : "Portrait"
      } ${pageSize}${mapTag}`;
    }
    requestAnimationFrame(applyPrintPreviewZoom);
  }

  function openPrintPreviewModal(initialView = null) {
    if (!state.activeReport) {
      toast("Generate or load a plan first", "warning");
      return;
    }
    const view =
      initialView === "pocket" || initialView === "full" || initialView === "strip_map"
        ? initialView
        : state.reportView || "full";
    if ($("ppViewSelect")) $("ppViewSelect").value = view;
    if ($("ppOrientationSelect")) $("ppOrientationSelect").value = view === "pocket" ? "portrait" : "landscape";
    if (view === "strip_map") {
      // Carry over the user's selected Route Strip Map controls seamlessly into Print Preview
      if ($("ppStripSplitSelect") && $("stripSplitModeSelect")) {
        $("ppStripSplitSelect").value = $("stripSplitModeSelect").value;
      }
      if ($("chkPpShowBasemap") && $("chkStripShowBasemap")) {
        $("chkPpShowBasemap").checked = $("chkStripShowBasemap").checked;
      }
      if ($("chkPpShowRings") && $("chkStripShowRings")) {
        $("chkPpShowRings").checked = $("chkStripShowRings").checked;
      }
      if ($("ppRingColorSelect") && $("stripRingColorSelect")) {
        $("ppRingColorSelect").value = $("stripRingColorSelect").value;
      }
      if ($("ppRingRadiusSelect") && $("stripRingRadiusSelect")) {
        $("ppRingRadiusSelect").value = $("stripRingRadiusSelect").value;
      }
      if ($("ppStripSegmentSelect") && $("stripSegmentSelect")) {
        $("ppStripSegmentSelect").innerHTML = $("stripSegmentSelect").innerHTML;
        $("ppStripSegmentSelect").value = $("stripSegmentSelect").value;
      }
    }
    if ($("chkPpIncludeMap")) {
      const activeMapData = state.activePlan?.map_data || state.activePlan?.map || null;
      const hasAnyGeo = Boolean(
        (activeMapData?.route_coords?.length || 0) >= 2 ||
          (activeMapData?.waypoints?.length || 0) > 0 ||
          (state.activeReport.channels || []).some((c) => Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lon)))
      );
      $("chkPpIncludeMap").checked = view === "full" && hasAnyGeo;
    }
    $("printPreviewBackdrop").classList.remove("hidden");
    renderPrintPreviewModal();
  }

  /**
   * Sets report view.
   * @param view — view input parameter.
   * @param preserveCurrentDraft — preserve current draft input parameter.
   */
  function setReportView(view, preserveCurrentDraft = true) {
    const nextView = view === "pocket" ? "pocket" : view === "strip_map" ? "strip_map" : "full";
    if (preserveCurrentDraft && state.activeReport && state.reportView !== "strip_map") {
      state.reportDrafts[state.reportView] = $("planReportText").value;
    }
    state.reportView = nextView;
    document.querySelectorAll("[data-report-view]").forEach((btn) => {
      const active = btn.dataset.reportView === nextView;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    const isStrip = nextView === "strip_map";
    $("reportTextPane")?.classList.toggle("hidden", isStrip);
    $("reportStripMapPane")?.classList.toggle("hidden", !isStrip);
    $("btnReportCopy")?.classList.toggle("hidden", isStrip);
    $("btnReportSaveTxt")?.classList.toggle("hidden", isStrip);

    const labelEl = $("planReportTextLabel");
    if (labelEl) {
      labelEl.textContent =
        nextView === "pocket"
          ? "Pocket Reference Card (Compact — Editable Before Copying or Saving)"
          : "Channel Listing (Full — Editable Before Copying or Saving)";
    }
    const printBtn = $("btnReportPrint");
    if (printBtn) {
      printBtn.textContent =
        nextView === "pocket"
          ? "Print Preview (Pocket)…"
          : nextView === "strip_map"
            ? "Print Preview (Strip Map)…"
            : "Print Preview…";
    }
    if (isStrip) {
      renderReportStripMap();
    } else {
      $("planReportText").value = state.reportDrafts[nextView] || "";
    }
    populatePrintCard(state.activeReport, nextView);
  }

  /**
   * Opens plan report modal asynchronously, honoring checked/selected rows or active filters when applicable.
   * @param requestedScope — optional override: "selected" | "filtered" | "all".
   */
  async function openPlanReportModal(requestedScope = null) {
    if (!state.activePlan) return;
    const allChannels = state.activePlan.codeplug?.channels || [];
    const filteredChannels = getFilteredChannels();
    const checkedArr = Array.from(state.checkedSlots).filter((slot) => allChannels.some((c) => c.number === slot));
    const isFiltered = filteredChannels.length !== allChannels.length;

    let scope = requestedScope;
    if (!scope) {
      if (checkedArr.length > 0) scope = "selected";
      else if (isFiltered) scope = "filtered";
      else scope = "all";
    }
    if (scope === "selected" && checkedArr.length === 0) scope = "all";
    if (scope === "filtered" && filteredChannels.length === 0) scope = "all";
    state.reportScope = scope;

    const scopeSel = $("reportScopeSelect");
    if (scopeSel) {
      const optSel = scopeSel.querySelector('option[value="selected"]');
      const optFilt = scopeSel.querySelector('option[value="filtered"]');
      const optAll = scopeSel.querySelector('option[value="all"]');
      if (optAll) optAll.textContent = `All Channels (${allChannels.length})`;
      if (optFilt) optFilt.textContent = `Filtered View (${filteredChannels.length})`;
      if (optSel) {
        optSel.textContent = `Selected Checked Rows (${checkedArr.length})`;
        optSel.disabled = checkedArr.length === 0;
      }
      scopeSel.value = scope;
    }

    const params = new URLSearchParams();
    if (scope === "selected" && checkedArr.length > 0) {
      params.set("slots", checkedArr.sort((a, b) => a - b).join(","));
      params.set("scope", "selected");
    } else if (scope === "filtered" && filteredChannels.length > 0 && filteredChannels.length < allChannels.length) {
      params.set("slots", filteredChannels.map((c) => c.number).join(","));
      params.set("scope", "filtered");
    }
    const reportUrl = params.toString() ? `/api/codeplug/report?${params.toString()}` : "/api/codeplug/report";

    try {
      const report = await api(reportUrl);
      state.activeReport = report;
      state.reportDrafts = {
        full: report.text || "",
        pocket: report.pocket_text || "",
      };
      $("planReportTitle").textContent = `Channel Listing & Pocket Reference Card — ${report.name}`;
      $("reportModePill").textContent = report.mode;
      $("reportMetaStrip").innerHTML = `
        <span>Radio: <strong>${escHtml(report.radio)}</strong></span>
        <span>Scope: <strong>${escHtml(report.scope_label || "All Channels")}</strong></span>
        <span>Programmer: <strong class="mono">${escHtml(report.programmer)}</strong></span>
        <span>LCD: <strong class="mono">${report.lcd_limit} chars</strong></span>
        <span>Operator: <strong class="mono">${escHtml(report.operator)}</strong></span>
        ${report.coverage ? `<span>Coverage: <strong>${escHtml(report.coverage)}</strong></span>` : ""}
      `;
      const k = report.kpis || {};
      $("reportKpiGrid").innerHTML = `
        <div class="report-kpi-card"><span class="report-kpi-label">Listed Channels</span><span class="report-kpi-value">${k.total_channels ?? 0}</span></div>
        <div class="report-kpi-card"><span class="report-kpi-label">Memory Used</span><span class="report-kpi-value">${k.capacity_pct ?? 0}%</span></div>
        <div class="report-kpi-card"><span class="report-kpi-label">Repeaters</span><span class="report-kpi-value">${k.repeaters ?? 0}</span></div>
        <div class="report-kpi-card"><span class="report-kpi-label">Simplex</span><span class="report-kpi-value">${k.simplex ?? 0}</span></div>
        <div class="report-kpi-card"><span class="report-kpi-label">DMR</span><span class="report-kpi-value">${k.dmr ?? 0}</span></div>
        <div class="report-kpi-card"><span class="report-kpi-label">Active Bands</span><span class="report-kpi-value">${k.bands_active ?? 0}</span></div>
      `;
      setReportView(state.reportView || "full", false);
      $("planReportBackdrop").classList.remove("hidden");
    } catch (err) {
      toast(`Could not load report: ${err.message}`, "error", err);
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
      if ($("inCorridorZoneGrouping")) {
        $("inCorridorZoneGrouping").value =
          rec.corridor.zone_grouping === "NONE" || rec.corridor.zone_grouping === "BY_ROUTE_AND_CITY"
            ? rec.corridor.zone_grouping
            : "BY_CITY";
      }
    }
    if (rec.proximity && mode === "PROXIMITY_SEARCH") {
      $("inCenterLocation").value = rec.proximity.center_location || "Dallas, TX";
      $("inRadiusMiles").value = String(rec.proximity.radius_miles ?? 50);
      if ($("inProximityZoneGrouping")) {
        const validProx = new Set([
          "BY_RING_AND_CITY_SPLIT_DMR",
          "BY_RING_AND_CITY",
          "BY_RING",
          "BY_CITY_SPLIT_DMR",
          "BY_CITY",
        ]);
        $("inProximityZoneGrouping").value = validProx.has(rec.proximity.zone_grouping)
          ? rec.proximity.zone_grouping
          : "BY_RING_AND_CITY_SPLIT_DMR";
      }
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
   * Highlights the active/selected row in any spreadsheet-style table editor, ensures it is
   * scrolled into view inside its scroll wrapper, and optionally focuses & selects its first input.
   */
  function activateSheetRow(tr, opts = {}) {
    if (!tr) return;
    let targetTr = tr;
    if (targetTr.classList.contains("tpl-sheet-detail-row")) {
      const prev = targetTr.previousElementSibling;
      if (prev && prev.classList.contains("tpl-sheet-row")) {
        targetTr = prev;
      }
    }
    const tbody = targetTr.parentElement;
    if (tbody) {
      tbody.querySelectorAll("tr.sheet-row-active").forEach((row) => {
        if (row !== targetTr) row.classList.remove("sheet-row-active");
      });
    }
    targetTr.classList.add("sheet-row-active");

    if (opts.scroll !== false) {
      targetTr.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    if (opts.focus) {
      const focusTarget =
        (opts.focusSelector && targetTr.querySelector(opts.focusSelector)) ||
        targetTr.querySelector("input:not([type='checkbox']):not([readonly]):not([disabled]), select:not([disabled])");
      if (focusTarget) {
        focusTarget.focus();
        if (typeof focusTarget.select === "function") {
          focusTarget.select();
        }
      }
    }
  }

  /**
   * Delegates click and focusin events on a spreadsheet <tbody> so whichever row the user is
   * editing stays visibly highlighted with .sheet-row-active.
   */
  function bindSheetRowSelection(tbody) {
    if (!tbody || tbody.dataset.sheetRowBound === "1") return;
    tbody.dataset.sheetRowBound = "1";
    const markFromEvent = (e) => {
      const tr = e.target?.closest?.("tr");
      if (!tr || tr.parentElement !== tbody) return;
      if (!tr.querySelector("input, select, button")) return;
      activateSheetRow(tr, { focus: false, scroll: false });
    };
    tbody.addEventListener("focusin", markFromEvent);
    tbody.addEventListener("click", markFromEvent);
  }

  /**
   * Returns the paired detail sub-row for a template spreadsheet channel row, if present.
   * @param tr — main channel row element.
   */
  function getTplDetailRow(tr) {
    if (!tr) return null;
    const next = tr.nextElementSibling;
    return next && next.classList.contains("tpl-sheet-detail-row") ? next : null;
  }

  /**
   * Standard EIA/TIA 50 CTCSS tones and 104 DCS codes for Template Editor tone dropdowns.
   */
  const STANDARD_CTCSS_TONES = [
    "67.0", "69.3", "71.9", "74.4", "77.0", "79.7", "82.5", "85.4", "88.5", "91.5",
    "94.8", "97.4", "100.0", "103.5", "107.2", "110.9", "114.8", "118.8", "123.0", "127.3",
    "131.8", "136.5", "141.3", "146.2", "151.4", "156.7", "159.8", "162.2", "165.5", "167.9",
    "171.3", "173.8", "177.3", "179.9", "183.5", "186.2", "189.9", "192.8", "196.6", "199.5",
    "203.5", "206.5", "210.7", "218.1", "225.7", "229.1", "233.6", "241.8", "250.3", "254.1",
  ];

  const STANDARD_DCS_CODES = [
    "023", "025", "026", "031", "032", "036", "043", "047", "051", "053", "054", "065", "071",
    "072", "073", "074", "114", "115", "116", "122", "125", "131", "132", "134", "143", "145",
    "152", "155", "156", "162", "165", "172", "174", "205", "212", "223", "225", "226", "243",
    "244", "245", "246", "251", "252", "255", "261", "263", "265", "266", "271", "274", "306",
    "311", "315", "325", "331", "332", "343", "346", "351", "356", "364", "365", "371", "411",
    "412", "413", "423", "431", "432", "445", "446", "452", "454", "455", "462", "464", "465",
    "466", "503", "506", "516", "523", "526", "532", "546", "565", "606", "612", "624", "627",
    "631", "632", "654", "662", "664", "703", "712", "723", "731", "732", "734", "743", "754",
  ];

  /**
   * Builds option HTML and resolves the active value for the Template Editor Tone Value dropdown.
   */
  function buildTplToneValOptions(toneMode, rawVal) {
    const mode = String(toneMode || "None");
    if (mode === "None") {
      return { options: ["None"], selected: "None" };
    }
    const baseList = mode === "DCS" ? STANDARD_DCS_CODES : STANDARD_CTCSS_TONES;
    const rawStr = String(rawVal ?? "").trim();
    let normalized = rawStr;
    if (mode === "DCS" && /^\d{1,3}$/.test(rawStr)) {
      normalized = rawStr.padStart(3, "0");
    } else if ((mode === "Tone" || mode === "TSQL") && /^\d+(?:\.\d+)?$/.test(rawStr)) {
      const asOneDec = Number(rawStr).toFixed(1);
      if (baseList.includes(asOneDec)) normalized = asOneDec;
    }
    const fallback = mode === "DCS" ? "023" : "100.0";
    const selected = normalized && normalized !== "None" ? normalized : fallback;
    const options = baseList.includes(selected) ? [...baseList] : [selected, ...baseList];
    return { options, selected };
  }

  /**
   * Updates a Template Editor Tone Value <select> element to match the active Tone Mode.
   */
  function syncTplToneValSelect(tvEl, toneMode, preferredVal) {
    if (!tvEl) return;
    const { options, selected } = buildTplToneValOptions(toneMode, preferredVal);
    tvEl.innerHTML = options
      .map((val) => `<option value="${escHtml(val)}"${val === selected ? " selected" : ""}>${escHtml(val)}</option>`)
      .join("");
    tvEl.value = selected;
    tvEl.disabled = String(toneMode || "None") === "None";
  }

  /**
   * Infers standard North American amateur / GMRS repeater duplex direction and offset (MHz)
   * from an RX frequency. Simplex sub-bands, NOAA WX, and Airband default to Simplex (off / 0).
   */
  function inferStandardDuplexOffset(rxFreqMhz) {
    const rx = Number(rxFreqMhz);
    if (!Number.isFinite(rx) || rx <= 0) {
      return { offsetDir: "off", offset: 0 };
    }
    // 10m FM repeaters (29.500 - 29.700 MHz, excluding 29.600 simplex calling)
    if (rx >= 29.5 && rx <= 29.7) {
      if (Math.abs(rx - 29.6) < 0.002) return { offsetDir: "off", offset: 0 };
      return { offsetDir: "-", offset: 0.1 };
    }
    // 6m FM repeaters
    if (rx >= 51.1 && rx < 52.5) return { offsetDir: "-", offset: 0.5 };
    if (rx >= 52.5 && rx < 53.0) return { offsetDir: "off", offset: 0 };
    if (rx >= 53.0 && rx <= 54.0) return { offsetDir: "-", offset: 1.0 };
    // 2m FM repeaters & simplex sub-bands
    if (rx >= 145.11 && rx < 145.5) return { offsetDir: "-", offset: 0.6 };
    if (rx >= 146.4 && rx < 146.6) return { offsetDir: "off", offset: 0 };
    if (rx >= 146.6 && rx < 147.0) return { offsetDir: "-", offset: 0.6 };
    if (rx >= 147.0 && rx < 147.4) return { offsetDir: "+", offset: 0.6 };
    if (rx >= 147.4 && rx < 147.6) return { offsetDir: "off", offset: 0 };
    if (rx >= 147.6 && rx <= 148.0) return { offsetDir: "-", offset: 0.6 };
    // 1.25m (220 MHz) FM repeaters
    if (rx >= 223.82 && rx <= 225.0) return { offsetDir: "-", offset: 1.6 };
    // 70cm (440 MHz) FM / DMR repeaters
    if (rx >= 440.0 && rx < 445.0) return { offsetDir: "+", offset: 5.0 };
    if (rx >= 445.0 && rx < 446.0) return { offsetDir: "-", offset: 5.0 };
    if (rx >= 446.0 && rx <= 446.2) return { offsetDir: "off", offset: 0 };
    if (rx > 446.2 && rx <= 450.0) return { offsetDir: "-", offset: 5.0 };
    // GMRS standard repeater outputs (462.550 .. 462.725 in 25 kHz steps) vs interstitial simplex
    if (rx >= 462.549 && rx <= 462.726) {
      const steps = (rx - 462.55) / 0.025;
      if (Math.abs(steps - Math.round(steps)) < 0.05) {
        return { offsetDir: "+", offset: 5.0 };
      }
      return { offsetDir: "off", offset: 0 };
    }
    // 23cm (1.2 GHz) repeaters
    if (rx >= 1270.0 && rx <= 1276.0) return { offsetDir: "+", offset: 12.0 };
    if (rx >= 1282.0 && rx <= 1295.0) {
      if (Math.abs(rx - 1294.5) < 0.005) return { offsetDir: "off", offset: 0 };
      return { offsetDir: "-", offset: 12.0 };
    }
    return { offsetDir: "off", offset: 0 };
  }

  /**
   * Auto-populates Duplex and Offset on a Template Editor row when its RX Frequency loses focus,
   * unless the user has explicitly customized the row's Duplex/Offset manually.
   */
  function applyAutoDuplexOffsetToTplRow(tr, opts = {}) {
    if (!tr) return;
    const rxEl = tr.querySelector('[data-f="rxFreq"]');
    const dirEl = tr.querySelector('[data-f="offsetDir"]');
    const offEl = tr.querySelector('[data-f="offset"]');
    if (!rxEl || !dirEl || !offEl) return;
    const raw = rxEl.value.trim();
    if (!raw) return;
    const rx = Number(raw);
    if (!Number.isFinite(rx) || rx <= 0) return;

    const formattedRx = rx.toFixed(5);
    rxEl.value = formattedRx;

    if (!opts.force && tr.dataset.manualOffset === "true") {
      return;
    }
    if (!opts.force && tr.dataset.lastAutoRx === formattedRx) {
      return;
    }

    const inferred = inferStandardDuplexOffset(rx);
    dirEl.value = inferred.offsetDir;
    offEl.value = inferred.offset.toFixed(3);
    offEl.readOnly = inferred.offsetDir === "off";
    tr.dataset.lastAutoRx = formattedRx;
  }

  /**
   * Resolves the active radio's Zone vs. Bank profile for the Template Editor so labels,
   * column headers, placeholders, and max lengths automatically match the selected radio.
   */
  function getActiveTemplateZoneBankProfile() {
    const selectedRadioId = $("targetRadioSelect")?.value || state.activePlan?.radio_spec?.id || state.prefs?.defaultRadioId || "";
    const radioObj = (state.radios || []).find((r) => r.id === selectedRadioId) || null;
    const prof = radioObj?.zone_bank_profile || state.activePlan?.zone_bank_profile || null;
    const radioLabel = radioObj ? `${radioObj.brand} ${radioObj.model}` : state.activePlan?.radio_spec ? `${state.activePlan.radio_spec.brand} ${state.activePlan.radio_spec.model}` : "";
    if (prof) {
      return {
        kind: prof.kind || "zone",
        label: prof.label || "Zone",
        pluralLabel: prof.pluralLabel || "Zones",
        maxNameLength: Number(prof.maxNameLength) || 16,
        supportsZonesOrBanks: prof.supportsZonesOrBanks !== false,
        radioLabel,
      };
    }
    return {
      kind: "zone",
      label: "Zone",
      pluralLabel: "Zones",
      maxNameLength: 16,
      supportsZonesOrBanks: true,
      radioLabel,
    };
  }

  /**
   * Updates Template Editor Zone/Bank labels so templates remain clearly radio-agnostic
   * across any Zone- or Bank-enabled radio.
   */
  function syncTemplateEditorZoneLabels() {
    const colHeader = $("tplZoneColHeader");
    const defaultLabel = $("tplDefaultZoneLabel");
    const defaultInput = $("tplDefaultZone");
    const applyBtn = $("btnTplApplyDefaultZone");

    if (colHeader) {
      colHeader.textContent = "Zone / Bank";
      colHeader.title = "Zone or Bank name — applies to any Zone/Bank-enabled radio";
    }
    if (defaultLabel) {
      defaultLabel.textContent = "Default Zone / Bank (Optional — applies to any Zone/Bank-enabled radio)";
    }
    if (defaultInput) {
      defaultInput.maxLength = 32;
      defaultInput.placeholder = "e.g. East TX Skywarn";
    }
    if (applyBtn) {
      applyBtn.title = "Apply this Zone / Bank to all channel rows";
    }
    $("tplEditorTbody")
      ?.querySelectorAll('input[data-f="zoneName"]')
      .forEach((inp) => {
        inp.placeholder = "Zone / Bank";
        inp.maxLength = 32;
      });
  }

  /**
   * Reads Power, Tone Mode/Value, and Zone/Bank from a preceding template row so newly added rows inherit them.
   */
  function getPreviousTplRowDefaults(anchorTr = null) {
    const fallbackZone = ($("tplDefaultZone")?.value || "").trim();
    let prev = anchorTr;
    if (!prev) {
      const rows = $("tplEditorTbody")?.querySelectorAll("tr.tpl-sheet-row");
      prev = rows && rows.length ? rows[rows.length - 1] : null;
    }
    if (!prev) {
      return { power: "High", toneMode: "None", toneVal: "None", zoneName: fallbackZone };
    }
    const power = prev.querySelector('[data-f="power"]')?.value || "High";
    const prevMode = String(prev.querySelector('[data-f="mode"]')?.value || "FM").toUpperCase();
    const isDigital = prevMode === "DMR" || prevMode === "DV";
    const toneMode = isDigital ? "None" : prev.querySelector('[data-f="toneMode"]')?.value || "None";
    const toneVal = isDigital || toneMode === "None" ? "None" : prev.querySelector('[data-f="toneVal"]')?.value || "None";
    const zoneName = (prev.querySelector('[data-f="zoneName"]')?.value || "").trim() || fallbackZone;
    return { power, toneMode, toneVal, zoneName };
  }

  /**
   * Returns true when a Template Editor row has no user-entered channel data (blank line to prune on save).
   * Note: inherited Power, Tone, and Zone/Bank alone do not prevent an otherwise blank row from pruning.
   */
  function isTplRowEmpty(tr) {
    if (!tr) return true;
    const name = (tr.querySelector('[data-f="name"]')?.value || "").trim();
    const rxRaw = (tr.querySelector('[data-f="rxFreq"]')?.value || "").trim();
    const rxNum = Number(rxRaw);
    const hasRx = rxRaw !== "" && Number.isFinite(rxNum) && rxNum > 0;
    const comment = (tr.querySelector('[data-f="comment"]')?.value || "").trim();
    const detailTr = getTplDetailRow(tr);
    const hasDetail = Boolean(
      detailTr &&
        [
          detailTr.querySelector('[data-f="callsign"]')?.value,
          detailTr.querySelector('[data-f="dmrId"]')?.value,
          detailTr.querySelector('[data-f="contact"]')?.value,
          detailTr.querySelector('[data-f="urcall"]')?.value,
          detailTr.querySelector('[data-f="rpt1Call"]')?.value,
          detailTr.querySelector('[data-f="rpt2Call"]')?.value,
        ].some((v) => String(v || "").trim() !== ""),
    );
    return !name && !hasRx && !comment && !hasDetail;
  }

  /**
   * Appends (or inserts after a given row) a blank Template Editor channel row inheriting
   * Power, Tone Mode/Value, and Zone/Bank from the previous row.
   */
  function appendTemplateChannelRow(opts = {}) {
    const tbody = $("tplEditorTbody");
    if (!tbody) return null;
    const inherited = getPreviousTplRowDefaults(opts.afterRow || null);
    const html = createTplSheetRowHtml({
      name: "",
      rxFreq: "",
      offsetDir: "off",
      offset: 0,
      mode: "FM",
      power: inherited.power,
      toneMode: inherited.toneMode,
      toneVal: inherited.toneVal,
      zoneName: inherited.zoneName,
      comment: "",
      ...(opts.overrides || {}),
    });
    let newRow = null;
    if (opts.afterRow) {
      const anchor = getTplDetailRow(opts.afterRow) || opts.afterRow;
      anchor.insertAdjacentHTML("afterend", html);
      let cursor = anchor.nextElementSibling;
      while (cursor && !cursor.classList.contains("tpl-sheet-row")) {
        cursor = cursor.nextElementSibling;
      }
      newRow = cursor;
    } else {
      tbody.insertAdjacentHTML("beforeend", html);
      const rows = tbody.querySelectorAll("tr.tpl-sheet-row");
      newRow = rows[rows.length - 1] || null;
    }
    if (newRow) {
      activateSheetRow(newRow, {
        focus: opts.focus !== false,
        focusSelector: '[data-f="name"]',
      });
    }
    return newRow;
  }

  /**
   * Appends a DMR channel row inheriting Power from the previous row.
   */
  function appendTemplateDmrRow() {
    const tbody = $("tplEditorTbody");
    if (!tbody) return null;
    const idx = tbody.querySelectorAll("tr.tpl-sheet-row").length + 1;
    const inherited = getPreviousTplRowDefaults(null);
    tbody.insertAdjacentHTML(
      "beforeend",
      createTplSheetRowHtml({
        name: `DMR ${idx}`,
        rxFreq: 444.0,
        offsetDir: "+",
        offset: 5.0,
        mode: "DMR",
        power: inherited.power,
        zoneName: inherited.zoneName,
        bandwidth: "12.5KHz",
        colorCode: 1,
        timeSlot: 1,
        dmrCallType: "Group",
      }),
    );
    const rows = tbody.querySelectorAll("tr.tpl-sheet-row");
    const newRow = rows[rows.length - 1] || null;
    if (newRow) {
      activateSheetRow(newRow, { focus: true, focusSelector: '[data-f="name"]' });
    }
    return newRow;
  }

  function syncTplRowModeUi(tr, opts = {}) {
    const modeSel = tr?.querySelector('[data-f="mode"]');
    if (!modeSel) return;
    const modeUp = String(modeSel.value || "FM").toUpperCase();
    const isDmr = modeUp === "DMR";
    const isDv = modeUp === "DV";
    const isDigital = isDmr || isDv;

    const tmEl = tr.querySelector('[data-f="toneMode"]');
    const tvEl = tr.querySelector('[data-f="toneVal"]');
    if (tmEl && tvEl) {
      if (isDigital) {
        tmEl.value = "None";
        tmEl.disabled = true;
        syncTplToneValSelect(tvEl, "None", "None");
      } else {
        tmEl.disabled = false;
        syncTplToneValSelect(tvEl, tmEl.value, tvEl.value);
      }
    }

    const detailTr = getTplDetailRow(tr);
    const toggleBtn = tr.querySelector('[data-tpl-row="details"]');
    if (!detailTr) return;

    const strip = detailTr.querySelector(".tpl-detail-strip");
    const badge = detailTr.querySelector(".tpl-detail-badge");
    const hint = detailTr.querySelector(".tpl-detail-hint");
    const dmrFields = detailTr.querySelectorAll(".tpl-detail-dmr-only");
    const dvFields = detailTr.querySelectorAll(".tpl-detail-dv-only");

    if (strip) {
      strip.classList.toggle("tpl-detail-strip-dmr", isDmr);
      strip.classList.toggle("tpl-detail-strip-dv", isDv);
    }
    if (badge) {
      badge.textContent = isDmr ? "DMR Channel Settings" : isDv ? "D-STAR (DV) Settings" : "Channel Details";
    }
    if (hint) {
      hint.textContent = isDmr
        ? "Set Color Code, Time Slot, and Talkgroup for explicit DMR channels (leave TG blank to auto-expand repeaters)"
        : isDv
          ? "Configure D-STAR URCALL, RPT1/RPT2, and optional Digital Squelch"
          : "Optional callsign, Zone / Bank assignment, and channel bandwidth";
    }
    dmrFields.forEach((el) => el.classList.toggle("hidden", !isDmr));
    dvFields.forEach((el) => el.classList.toggle("hidden", !isDv));

    if (opts.modeChanged) {
      const bwEl = detailTr.querySelector('[data-f="bandwidth"]');
      if (isDmr) {
        const ccEl = detailTr.querySelector('[data-f="colorCode"]');
        const tsEl = detailTr.querySelector('[data-f="timeSlot"]');
        const ctEl = detailTr.querySelector('[data-f="dmrCallType"]');
        if (ccEl && ccEl.value === "") ccEl.value = "1";
        if (tsEl && !tsEl.value) tsEl.value = "1";
        if (ctEl && !ctEl.value) ctEl.value = "Group";
        if (bwEl) bwEl.value = "12.5KHz";
        detailTr.classList.remove("hidden");
      } else if (isDv) {
        const urEl = detailTr.querySelector('[data-f="urcall"]');
        if (urEl && !urEl.value.trim()) {
          urEl.value = (state.prefs && state.prefs.defaultDstarUrcall) || "CQCQCQ";
        }
        detailTr.classList.remove("hidden");
      } else {
        if (bwEl) bwEl.value = modeUp === "NFM" ? "12.5KHz" : "25KHz";
        const hasExtra = Boolean(detailTr.querySelector('[data-f="callsign"]')?.value.trim());
        if (!hasExtra) {
          detailTr.classList.add("hidden");
        }
      }
    }

    const isExpanded = !detailTr.classList.contains("hidden");
    tr.classList.toggle("tpl-row-has-detail", isExpanded);
    if (toggleBtn) {
      toggleBtn.textContent = isDmr ? "DMR" : isDv ? "DV" : "⋯";
      toggleBtn.classList.toggle("active", isExpanded && !isDv);
      toggleBtn.classList.toggle("active-dv", isExpanded && isDv);
      toggleBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
    }
  }

  /**
   * Creates tpl sheet row HTML (main channel row + linked DMR / D-STAR / optional detail sub-row).
   * @param ch — ch input parameter.
   */
  function createTplSheetRowHtml(ch = {}) {
    const offDir = ch.offsetDir || "off";
    const modeVal = String(ch.mode || "FM").toUpperCase();
    const isDmr = modeVal === "DMR";
    const isDv = modeVal === "DV";
    const isDigital = isDmr || isDv;
    const toneMode = isDigital ? "None" : ch.toneMode || "None";
    const toneVal = isDigital ? "None" : ch.toneVal || "None";
    const modes = ["FM", "NFM", "AM", "DMR", "DV", "USB", "LSB", "CW"];
    const powers = ["High", "Mid", "Low"];
    const toneModes = ["None", "Tone", "TSQL", "DCS"];
    const bandwidthVal = ch.bandwidth || (isDmr || modeVal === "NFM" ? "12.5KHz" : "25KHz");
    const ccVal = ch.colorCode !== undefined && ch.colorCode !== null && ch.colorCode !== "" ? String(ch.colorCode) : "1";
    const tsVal = Number(ch.timeSlot) === 2 ? "2" : "1";
    const dmrIdVal = ch.dmrId !== undefined && ch.dmrId !== null ? String(ch.dmrId) : "";
    const inferredCallType =
      ch.dmrCallType === "Private" || ch.dmrCallType === "Group"
        ? ch.dmrCallType
        : dmrIdVal === "9990" || dmrIdVal === "4000"
          ? "Private"
          : "Group";
    const dvSquelchVal = ch.dvSquelch === "Code" ? "Code" : "Off";
    const dvCodeVal = ch.dvCode !== undefined && ch.dvCode !== null && ch.dvCode !== "" ? String(ch.dvCode) : "0";
    const showDetail = isDmr || isDv;

    const extraMeta = {};
    for (const k of ["city", "state", "lat", "lon", "dmrNetwork"]) {
      if (ch[k] !== undefined && ch[k] !== null && ch[k] !== "") {
        extraMeta[k] = ch[k];
      }
    }
    const metaAttr = Object.keys(extraMeta).length ? ` data-tpl-meta="${escHtml(JSON.stringify(extraMeta))}"` : "";
    const toggleLabel = isDmr ? "DMR" : isDv ? "DV" : "⋯";
    const toggleActiveClass = showDetail ? (isDv ? " active-dv" : " active") : "";
    const stripModeClass = isDmr ? " tpl-detail-strip-dmr" : isDv ? " tpl-detail-strip-dv" : "";
    const detailBadge = isDmr ? "DMR Channel Settings" : isDv ? "D-STAR (DV) Settings" : "Channel Details";
    const detailHint = isDmr
      ? "Set Color Code, Time Slot, and Talkgroup for explicit DMR channels (leave TG blank to auto-expand repeaters)"
      : isDv
        ? "Configure D-STAR URCALL, RPT1/RPT2, and optional Digital Squelch"
        : "Optional callsign, Zone / Bank assignment, and channel bandwidth";

    const hasRxVal = ch.rxFreq !== undefined && ch.rxFreq !== null && String(ch.rxFreq).trim() !== "" && Number.isFinite(Number(ch.rxFreq));
    const rxDisplay = hasRxVal ? Number(ch.rxFreq).toFixed(5) : "";
    const nameDisplay = ch.name !== undefined && ch.name !== null ? String(ch.name) : "";
    const toneChoice = buildTplToneValOptions(toneMode, toneVal);
    const toneValOptionsHtml = toneChoice.options
      .map((val) => `<option value="${escHtml(val)}" ${toneChoice.selected === val ? "selected" : ""}>${escHtml(val)}</option>`)
      .join("");
    const existingAutoAttr = hasRxVal ? ` data-last-auto-rx="${escHtml(rxDisplay)}"` : "";

    return `
      <tr class="tpl-sheet-row${showDetail ? " tpl-row-has-detail" : ""}"${metaAttr}${existingAutoAttr}>
        <td>
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-tpl-row="up" title="Move Up">▲</button>
            <button type="button" class="btn btn-ghost btn-xs" data-tpl-row="down" title="Move Down">▼</button>
            <button type="button" class="btn btn-ghost btn-xs mono tpl-row-toggle-btn${toggleActiveClass}" data-tpl-row="details" aria-expanded="${showDetail ? "true" : "false"}" title="Toggle DMR / D-STAR / Zone &amp; Callsign fields">${toggleLabel}</button>
          </div>
        </td>
        <td><input type="text" class="input input-sm mono" data-f="name" value="${escHtml(nameDisplay)}" placeholder="Channel name" /></td>
        <td><input type="number" class="input input-sm mono" data-f="rxFreq" step="0.00001" value="${escHtml(rxDisplay)}" placeholder="146.52000" /></td>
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
            ${modes.map((m) => `<option value="${m}" ${modeVal === m ? "selected" : ""}>${m}</option>`).join("")}
          </select>
        </td>
        <td>
          <select class="select select-sm" data-f="power">
            ${powers.map((p) => `<option value="${p}" ${(ch.power || "High") === p ? "selected" : ""}>${p}</option>`).join("")}
          </select>
        </td>
        <td>
          <select class="select select-sm" data-f="toneMode" ${isDigital ? "disabled" : ""}>
            ${toneModes.map((tm) => `<option value="${tm}" ${toneMode === tm ? "selected" : ""}>${tm}</option>`).join("")}
          </select>
        </td>
        <td>
          <select class="select select-sm mono" data-f="toneVal" ${isDigital || toneMode === "None" ? "disabled" : ""}>
            ${toneValOptionsHtml}
          </select>
        </td>
        <td><input type="text" class="input input-sm mono" data-f="zoneName" list="activeZoneBankDatalist" maxlength="32" value="${escHtml(ch.zoneName || "")}" placeholder="Zone / Bank" /></td>
        <td><input type="text" class="input input-sm" data-f="comment" value="${escHtml(ch.comment || "")}" /></td>
        <td><button type="button" class="btn btn-danger btn-xs" data-tpl-row="del" title="Remove row">✕</button></td>
      </tr>
      <tr class="tpl-sheet-detail-row${showDetail ? "" : " hidden"}">
        <td colspan="12">
          <div class="tpl-detail-strip${stripModeClass}">
            <div class="tpl-detail-header">
              <span class="tpl-detail-badge mono">${detailBadge}</span>
              <span class="tpl-detail-hint">${detailHint}</span>
            </div>
            <div class="tpl-detail-grid">
              <div class="tpl-detail-field tpl-detail-dmr-only${isDmr ? "" : " hidden"}">
                <label>Color Code (0–15)</label>
                <input type="number" class="input input-sm mono" data-f="colorCode" min="0" max="15" value="${escHtml(ccVal)}" />
              </div>
              <div class="tpl-detail-field tpl-detail-dmr-only${isDmr ? "" : " hidden"}">
                <label>Time Slot</label>
                <select class="select select-sm mono" data-f="timeSlot">
                  <option value="1" ${tsVal === "1" ? "selected" : ""}>TS1</option>
                  <option value="2" ${tsVal === "2" ? "selected" : ""}>TS2</option>
                </select>
              </div>
              <div class="tpl-detail-field tpl-detail-dmr-only${isDmr ? "" : " hidden"}">
                <label>TG / Contact ID</label>
                <input type="text" class="input input-sm mono" data-f="dmrId" value="${escHtml(dmrIdVal)}" placeholder="e.g. 3148" />
              </div>
              <div class="tpl-detail-field tpl-detail-dmr-only${isDmr ? "" : " hidden"}">
                <label>Contact Name</label>
                <input type="text" class="input input-sm" data-f="contact" value="${escHtml(ch.contact || "")}" placeholder="e.g. Texas Statewide" />
              </div>
              <div class="tpl-detail-field tpl-detail-dmr-only${isDmr ? "" : " hidden"}">
                <label>Call Type</label>
                <select class="select select-sm" data-f="dmrCallType">
                  <option value="Group" ${inferredCallType === "Group" ? "selected" : ""}>Group</option>
                  <option value="Private" ${inferredCallType === "Private" ? "selected" : ""}>Private</option>
                </select>
              </div>
              <div class="tpl-detail-field tpl-detail-dmr-only${isDmr ? "" : " hidden"}">
                <label>Repeater ID (Optional)</label>
                <input type="text" class="input input-sm mono" data-f="dmrRepeaterId" value="${escHtml(ch.dmrRepeaterId || "")}" placeholder="e.g. 314801" />
              </div>
              <div class="tpl-detail-field tpl-detail-dmr-only${isDmr ? "" : " hidden"}">
                <label>RX Group List</label>
                <input type="text" class="input input-sm" data-f="rxGroupList" value="${escHtml(ch.rxGroupList || "")}" placeholder="Auto (matches Talkgroup)" />
              </div>
              <div class="tpl-detail-field tpl-detail-dv-only${isDv ? "" : " hidden"}">
                <label>D-STAR URCALL</label>
                <input type="text" class="input input-sm mono" data-f="urcall" maxlength="8" value="${escHtml(ch.urcall || "")}" placeholder="CQCQCQ" style="text-transform:uppercase;" />
              </div>
              <div class="tpl-detail-field tpl-detail-dv-only${isDv ? "" : " hidden"}">
                <label>D-STAR RPT1</label>
                <input type="text" class="input input-sm mono" data-f="rpt1Call" maxlength="8" value="${escHtml(ch.rpt1Call || "")}" placeholder="W5ETX  C" style="text-transform:uppercase;" />
              </div>
              <div class="tpl-detail-field tpl-detail-dv-only${isDv ? "" : " hidden"}">
                <label>D-STAR RPT2</label>
                <input type="text" class="input input-sm mono" data-f="rpt2Call" maxlength="8" value="${escHtml(ch.rpt2Call || "")}" placeholder="W5ETX  G" style="text-transform:uppercase;" />
              </div>
              <div class="tpl-detail-field tpl-detail-dv-only${isDv ? "" : " hidden"}">
                <label>Digital Squelch</label>
                <select class="select select-sm" data-f="dvSquelch">
                  <option value="Off" ${dvSquelchVal === "Off" ? "selected" : ""}>Off</option>
                  <option value="Code" ${dvSquelchVal === "Code" ? "selected" : ""}>Code</option>
                </select>
              </div>
              <div class="tpl-detail-field tpl-detail-dv-only${isDv ? "" : " hidden"}">
                <label>DV Code (0–99)</label>
                <input type="number" class="input input-sm mono" data-f="dvCode" min="0" max="99" value="${escHtml(dvCodeVal)}" />
              </div>
              <div class="tpl-detail-field">
                <label>Callsign</label>
                <input type="text" class="input input-sm mono" data-f="callsign" value="${escHtml(ch.callsign || "")}" placeholder="e.g. W5ETX" style="text-transform:uppercase;" />
              </div>
              <div class="tpl-detail-field">
                <label>Bandwidth</label>
                <select class="select select-sm mono" data-f="bandwidth">
                  <option value="12.5KHz" ${bandwidthVal === "12.5KHz" ? "selected" : ""}>12.5KHz</option>
                  <option value="25KHz" ${bandwidthVal === "25KHz" ? "selected" : ""}>25KHz</option>
                </select>
              </div>
            </div>
          </div>
        </td>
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
    if ($("tplDefaultZone")) {
      const nonEmptyZones = Array.from(
        new Set(channels.map((c) => String(c.zoneName || "").trim()).filter(Boolean)),
      );
      $("tplDefaultZone").value =
        nonEmptyZones.length === 1 && channels.every((c) => String(c.zoneName || "").trim() === nonEmptyZones[0])
          ? nonEmptyZones[0]
          : "";
    }
    $("tplEditorTbody").innerHTML = channels.map((c) => createTplSheetRowHtml(c)).join("");
    syncTemplateEditorZoneLabels();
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
  const RAD_CPS_FILE_ROLES = [
    ["radio_id", "Radio ID List"],
    ["talkgroups", "Talk Groups"],
    ["rx_groups", "RX Group Lists"],
    ["channel", "Channels / Memories"],
    ["zones", "Zones"],
    ["scan_list", "Scan Lists"],
    ["analog_address", "Analog Address"],
    ["digital_address", "Digital Address"],
  ];

  function createRadCpsFileRowHtml(role = "channel", fileSpec = {}) {
    const optsHtml = RAD_CPS_FILE_ROLES.map(
      ([k, lbl]) => `<option value="${escHtml(k)}" ${role === k ? "selected" : ""}>${escHtml(lbl)}</option>`,
    ).join("");
    const colsStr = Array.isArray(fileSpec.columns) ? fileSpec.columns.join(", ") : "";
    return `
      <tr class="rad-cps-file-row">
        <td><select class="select select-sm rc-role">${optsHtml}</select></td>
        <td><input type="text" class="input input-sm mono rc-filename" value="${escHtml(fileSpec.filename || `${role}.csv`)}" placeholder="channel.CSV" /></td>
        <td><input type="text" class="input input-sm mono rc-columns" value="${escHtml(colsStr)}" placeholder="No., Channel Name, Receive Frequency, ..." /></td>
        <td><button type="button" class="btn btn-xs btn-danger" data-rc-act="del" title="Remove bundle file">×</button></td>
      </tr>`;
  }

  function readRadCpsFilesFromDom() {
    const out = {};
    document.querySelectorAll("#radCpsFilesTbody tr.rad-cps-file-row").forEach((tr) => {
      const role = tr.querySelector(".rc-role")?.value?.trim();
      const filename = tr.querySelector(".rc-filename")?.value?.trim();
      const colsRaw = tr.querySelector(".rc-columns")?.value || "";
      const columns = colsRaw
        .split(",")
        .map((c) => c.trim().replace(/^"|"$/g, ""))
        .filter(Boolean);
      if (!role || columns.length === 0) return;
      out[role] = filename ? { filename, columns } : { columns };
    });
    return out;
  }

  function guessCpsRoleFromFilename(filename) {
    const f = String(filename || "").toLowerCase();
    if (f.includes("radio")) return "radio_id";
    if (f.includes("talk") || f.includes("tg")) return "talkgroups";
    if (f.includes("rx") || f.includes("group")) return "rx_groups";
    if (f.includes("zone")) return "zones";
    if (f.includes("scan")) return "scan_list";
    if (f.includes("analog") || f.includes("analong")) return "analog_address";
    if (f.includes("digital")) return "digital_address";
    return "channel";
  }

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
    if ($("radCsvLineEnding")) $("radCsvLineEnding").value = spec && spec.csvLineEnding ? spec.csvLineEnding : "AUTO";
    $("radBands").value = spec ? (spec.supportedBands || []).join(", ") : "2m, 70cm, WX";
    $("radModes").value = spec ? (spec.supportedModes || []).join(", ") : "FM, AM";
    $("radAllowDots").checked = spec ? Boolean(spec.allowDots) : true;
    $("radAllowSpaces").checked = spec ? Boolean(spec.allowSpaces) : true;
    const mappings = spec && Array.isArray(spec.columnMappings) ? spec.columnMappings : [];
    const tbody = $("radColMapTbody");
    if (tbody) {
      tbody.innerHTML = mappings.map((m) => createRadColMapRowHtml(m)).join("");
    }
    const cpsTbody = $("radCpsFilesTbody");
    if (cpsTbody) {
      const cpsFiles = spec?.dmr?.cpsFiles && typeof spec.dmr.cpsFiles === "object" ? spec.dmr.cpsFiles : {};
      const entries = Object.entries(cpsFiles);
      cpsTbody.innerHTML = entries.map(([role, fSpec]) => createRadCpsFileRowHtml(role, fSpec)).join("");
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
    if ($("prefAutoExpandDmr")) $("prefAutoExpandDmr").checked = Boolean(state.prefs.autoExpandDmr);
    if ($("prefAutoIncludeHotspot")) $("prefAutoIncludeHotspot").checked = Boolean(state.prefs.autoIncludeHotspot);
    if ($("prefDmrOverridesFile")) $("prefDmrOverridesFile").value = state.prefs.dmrOverridesFile || "dmr_overrides.yaml";
    if ($("prefDmrZoneStrategy")) $("prefDmrZoneStrategy").value = state.prefs.dmrZoneStrategy || "per_repeater";
    if ($("prefDmrDefaultZone")) $("prefDmrDefaultZone").value = state.prefs.dmrDefaultZoneName || "DMR Route";
    if ($("prefDmrZoneTemplate")) $("prefDmrZoneTemplate").value = state.prefs.dmrZoneNameTemplate || "{callsign} {freq}";
    if ($("prefBmDmrId")) $("prefBmDmrId").value = state.prefs.bmHotspotDmrId || state.prefs.hotspotDmrId || "";
    if ($("prefTgifDmrId")) $("prefTgifDmrId").value = state.prefs.tgifHotspotDmrId || "";
    if ($("prefHotspotNetwork")) $("prefHotspotNetwork").value = state.prefs.hotspotNetwork || "BRANDMEISTER";
    if ($("prefHotspotMode")) $("prefHotspotMode").value = state.prefs.hotspotMode || "simplex";
    const hsRx = state.prefs.hotspotRxFreqMhz ?? state.prefs.hotspotFreqMhz ?? 438.8;
    const hsTx = state.prefs.hotspotMode === "duplex" ? (state.prefs.hotspotTxFreqMhz ?? hsRx) : hsRx;
    if ($("prefHotspotFreq")) $("prefHotspotFreq").value = String(hsRx);
    if ($("prefHotspotTxFreq")) {
      $("prefHotspotTxFreq").value = String(hsTx);
      $("prefHotspotTxFreq").disabled = (state.prefs.hotspotMode || "simplex") === "simplex";
    }
    if ($("prefHotspotZoneName")) $("prefHotspotZoneName").value = getHotspotZoneName();
    if ($("prefHotspotCallsign")) $("prefHotspotCallsign").value = (state.prefs.hotspotCallsign || "").trim();
    if ($("prefAutoIncludeHotspotZoneCode")) $("prefAutoIncludeHotspotZoneCode").textContent = getHotspotZoneName();
    if ($("prefHotspotPower")) $("prefHotspotPower").value = state.prefs.hotspotPower || "Low";
    if ($("prefHotspotCc")) $("prefHotspotCc").value = String(state.prefs.hotspotColorCode ?? 1);
    if ($("prefHotspotPrefixes")) $("prefHotspotPrefixes").value = formatNetworkPrefixesStr(state.prefs.hotspotNetworkPrefixes);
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
    if ($("prefCsvLineEnding")) $("prefCsvLineEnding").value = state.prefs.csvLineEnding || "AUTO";
    if ($("prefChirpExportMode")) $("prefChirpExportMode").value = state.prefs.chirpExportMode || "DEVICE_SPECIFIC";
    if ($("prefCacheDir")) $("prefCacheDir").value = state.prefs.cacheDir || "";
    if ($("prefEffectiveCacheDirHint")) {
      $("prefEffectiveCacheDirHint").textContent = `Active cache: ${state.prefs.effectiveCacheDir || "(OS user cache)"} (radioid/, brandmeister/, repeaterbook/)`;
    }
    const canPickDir = Boolean(window.desktopApi && typeof window.desktopApi.selectDirectory === "function");
    if ($("btnBrowseExportsDir")) $("btnBrowseExportsDir").classList.toggle("hidden", !canPickDir);
    if ($("btnBrowseCacheDir")) $("btnBrowseCacheDir").classList.toggle("hidden", !canPickDir);
    renderPrefChannelColumnsEditor(state.prefs.channelTableColumns);
    $("prefWebPort").value = String(state.prefs.webPort || 8000);
    if ($("prefUpdateCheckInterval")) {
      const intervalVal = String(getUpdateCheckIntervalHours());
      const sel = $("prefUpdateCheckInterval");
      if (!Array.from(sel.options).some((opt) => opt.value === intervalVal)) {
        const customOpt = document.createElement("option");
        customOpt.value = intervalVal;
        customOpt.textContent = `Every ${intervalVal} hours (custom)`;
        sel.appendChild(customOpt);
      }
      sel.value = intervalVal;
    }
    renderUpdateScheduleMeta();

    syncSecretFieldIndicator(
      "prefRbKey",
      "prefRbKeyStatus",
      state.prefs.repeaterBookApiKeySet,
      "Enter new key to save or update (e.g. rbuapp_...)"
    );
    if ($("prefRbUserAgent")) {
      $("prefRbUserAgent").value = state.prefs.repeaterBookUserAgent || "";
      if (state.prefs.defaultRepeaterBookUserAgent) {
        $("prefRbUserAgent").placeholder = `Default: ${state.prefs.defaultRepeaterBookUserAgent}`;
      }
    }
    $("prefClearRbKey").checked = false;
    $("rbTestBanner")?.classList.add("hidden");
    renderVerificationPill("rbStatusPill", state.prefs.repeaterBookStatus || "unverified");
    $("prefRadioIdUser").value = state.prefs.radioIdUsername || "";
    syncSecretFieldIndicator("prefRadioIdKey", "prefRadioIdKeyStatus", state.prefs.radioIdApiKeySet, "Enter new key to save");
    $("prefClearRadioIdKey").checked = false;
    $("radioIdTestBanner")?.classList.add("hidden");
    renderVerificationPill("radioIdStatusPill", state.prefs.radioIdStatus || "unverified");
    syncSecretFieldIndicator(
      "prefBmKey",
      "prefBmKeyStatus",
      state.prefs.brandMeisterApiKeySet,
      "Enter BrandMeister SelfCare v2 API key"
    );
    $("prefClearBmKey").checked = false;
    $("bmTestBanner")?.classList.add("hidden");
    renderVerificationPill("bmStatusPill", state.prefs.brandMeisterStatus || "unverified");
    syncSecretFieldIndicator(
      "prefTgifKey",
      "prefTgifKeyStatus",
      state.prefs.tgifApiKeySet,
      "Enter TGIF Static TG API token"
    );
    $("prefClearTgifKey").checked = false;
    $("tgifTestBanner")?.classList.add("hidden");
    renderVerificationPill("tgifStatusPill", state.prefs.tgifStatus || "unverified");
    document.querySelectorAll("[data-toggle-secret]").forEach((btn) => {
      const input = $(btn.dataset.toggleSecret);
      if (input) input.type = "password";
      btn.textContent = "Show";
      btn.setAttribute("aria-pressed", "false");
    });
    $("prefQrzUser").value = state.prefs.qrzUsername || "";
    syncSecretFieldIndicator("prefQrzPass", "prefQrzStatus", state.prefs.qrzConfigured, "Enter password to save");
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
    refreshProviderCacheStatus();
  }

  /**
   * Formats a byte count into a compact human-readable size string.
   */
  function formatCacheBytes(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${Math.round(n)} B`;
  }

  /**
   * Fetches `/api/cache/status` and renders cached files grouped by provider service
   * (RadioID.net, BrandMeister, RepeaterBook) inside Preferences -> General.
   */
  async function refreshProviderCacheStatus() {
    const listEl = $("prefProviderCacheList");
    if (!listEl) return;
    try {
      const data = await api("/api/cache/status");
      const ttls = data.ttls || {};
      const radioIdFiles = Array.isArray(data.radioid_files) ? data.radioid_files : [];
      const bmFiles = Array.isArray(data.brandmeister_files) ? data.brandmeister_files : [];
      const rbStates = Array.isArray(data.repeaterbook_states) ? data.repeaterbook_states : [];
      const rbMaxDays = Number(ttls.repeaterbook_days || state.prefs.repeaterMaxAgeDays || 30);

      const radioIdRows = radioIdFiles.length
        ? radioIdFiles
            .map((f) => {
              const statusCls = !f.exists ? "missing" : f.fresh ? "fresh" : "stale";
              const statusLbl = !f.exists ? "Not cached" : f.fresh ? "Fresh" : "Stale";
              const meta = f.exists
                ? `${formatCacheBytes(f.bytes)} • ${f.ageDays !== null ? `${f.ageDays}d old` : "cached"}`
                : "Downloads automatically when needed";
              return `
                <div class="summary-row-item">
                  <span class="mono">${escHtml(f.filename)}</span>
                  <span class="mono" style="display:flex; align-items:center; gap:6px;">
                    <span>${escHtml(meta)}</span>
                    <span class="provider-cache-status ${statusCls}">${statusLbl}</span>
                  </span>
                </div>`;
            })
            .join("")
        : `<div class="mgr-card-sub">No RadioID.net files tracked.</div>`;

      const bmRows = bmFiles.length
        ? bmFiles
            .map((f) => {
              const statusCls = f.fresh ? "fresh" : "stale";
              const statusLbl = f.fresh ? "Fresh" : "Stale";
              const detail = f.found ? `${f.talkgroupCount} TGs` : "Non-BM / 404";
              return `
                <div class="summary-row-item">
                  <span class="mono">${escHtml(f.filename)}</span>
                  <span class="mono" style="display:flex; align-items:center; gap:6px;">
                    <span>${escHtml(detail)} • ${formatCacheBytes(f.bytes)} • ${f.ageHours}h old</span>
                    <span class="provider-cache-status ${statusCls}">${statusLbl}</span>
                  </span>
                </div>`;
            })
            .join("")
        : `<div class="mgr-card-sub">No BrandMeister repeater files cached on disk yet.</div>`;

      const rbRows = rbStates.length
        ? rbStates
            .map((st) => {
              const isFresh = st.age_days === undefined || st.age_days === null || Number(st.age_days) <= rbMaxDays;
              const statusCls = isFresh ? "fresh" : "stale";
              const statusLbl = isFresh ? "Fresh" : "Stale";
              return `
                <div class="summary-row-item">
                  <span class="mono"><strong>${escHtml(st.state)}</strong> — ${escHtml(st.filename)}</span>
                  <span class="mono" style="display:flex; align-items:center; gap:6px;">
                    <span>${st.count} rpt (${escHtml(st.date)})</span>
                    <span class="provider-cache-status ${statusCls}">${statusLbl}</span>
                  </span>
                </div>`;
            })
            .join("")
        : `<div class="mgr-card-sub">No RepeaterBook state files cached on disk yet.</div>`;

      const radioIdCachedCnt = radioIdFiles.filter((f) => f.exists).length;
      listEl.innerHTML = `
        <div class="provider-cache-group" data-cache-provider="radioid">
          <div class="provider-cache-head">
            <span class="mgr-card-title">RadioID.net (${radioIdCachedCnt}/${radioIdFiles.length} cached)</span>
            <span class="pill pill-cyan mono">${Number(ttls.radioid_days || 7)}d TTL</span>
          </div>
          <div class="provider-cache-dir mono">${escHtml(data.radioid_dir || "--")}</div>
          <div class="provider-cache-items">${radioIdRows}</div>
        </div>
        <div class="provider-cache-group" data-cache-provider="brandmeister">
          <div class="provider-cache-head">
            <span class="mgr-card-title">BrandMeister (${bmFiles.length} repeater${bmFiles.length === 1 ? "" : "s"})</span>
            <span class="pill pill-violet mono">${Number(ttls.brandmeister_hours || 24)}h TTL</span>
          </div>
          <div class="provider-cache-dir mono">${escHtml(data.brandmeister_dir || "--")}</div>
          <div class="provider-cache-items">${bmRows}</div>
        </div>
        <div class="provider-cache-group" data-cache-provider="repeaterbook">
          <div class="provider-cache-head">
            <span class="mgr-card-title">RepeaterBook (${rbStates.length} state${rbStates.length === 1 ? "" : "s"})</span>
            <span class="pill pill-emerald mono">${rbMaxDays}d TTL</span>
          </div>
          <div class="provider-cache-dir mono">${escHtml(data.repeaterbook_dir || "--")}</div>
          <div class="provider-cache-items">${rbRows}</div>
        </div>`;

      if (Array.isArray(data.repeaterbook_states)) {
        state.cachedStates = data.repeaterbook_states;
        if ($("cachedStatesCount")) $("cachedStatesCount").textContent = String(state.cachedStates.length);
      }
    } catch (err) {
      listEl.innerHTML = `<div class="mgr-card-sub">Could not load cache status: ${escHtml(err.message)}</div>`;
    }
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
      toast(`Lookup failed: ${err.message}`, "error", err);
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
        const msg = data.error || "Could not reach api.weather.gov.";
        $("nwsMetaLine").textContent = msg;
        listEl.innerHTML = `<div class="notice-banner warning">${escHtml(msg)}</div>`;
        handleServiceFailure({
          title: "NWS Weather Alerts Unavailable",
          message: msg,
          context: "NWS Weather Alerts Modal (GET /api/nws/plan-alerts)",
          diagnostic: data.diagnostic || {
            serviceId: "nws",
            serviceName: "NWS Weather Alerts",
            category: "transient_target_outage",
            isTransient: true,
            canContinueWithoutService: true,
            continueFallbackNote: "You can continue without live NWS Alerts — NOAA Weather Radio frequencies are still included in your codeplug.",
          },
          details: {
            url: "https://api.weather.gov/alerts/active",
            method: "GET",
            endpoint: "/api/nws/plan-alerts",
            states: states.join(", ") || "none",
          },
          onRetry: fetchNwsPlanAlerts,
        });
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
      showErrorDialog("NWS Weather Alerts Error", err.message, {
        context: "NWS Weather Alerts Modal",
        details: err.diagnosticDetails || { endpoint: "/api/nws/plan-alerts", method: "GET" },
      });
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
      state.prefs.repeaterBookStatus = res.repeaterBookStatus || (res.ok ? "verified" : state.prefs.repeaterBookStatus || "unverified");
      renderVerificationPill("rbStatusPill", state.prefs.repeaterBookStatus);
      if (!res.ok) {
        handleServiceFailure({
          title: "RepeaterBook API Key Verification Failed",
          message: banner.textContent,
          context: "Preferences → RepeaterBook → Test RepeaterBook Key",
          help: res.help,
          diagnostic: res.diagnostic,
          details: {
            url: res.url,
            method: res.method || "GET",
            httpStatus: res.httpStatus,
            errorCode: res.errorCode,
            errorCause: res.errorCause,
            userAgent: res.userAgent,
          },
          onRetry: testRepeaterBookKey,
        });
      }
    } catch (err) {
      banner.className = "qrz-test-banner err";
      banner.textContent = `RepeaterBook test failed: ${err.message}`;
      showErrorDialog("RepeaterBook API Test Error", banner.textContent, {
        context: "Preferences → RepeaterBook → Test RepeaterBook Key",
        details: err.diagnosticDetails || { endpoint: "/api/preferences/test-repeaterbook", method: "POST" },
      });
    }
  }

  async function testRadioIdCredentials() {
    const banner = $("radioIdTestBanner");
    if (!banner) return;
    banner.className = "qrz-test-banner";
    banner.textContent = "Testing RadioID.net API...";
    banner.classList.remove("hidden");
    try {
      const res = await api("/api/preferences/test-radioid", {
        method: "POST",
        body: JSON.stringify({
          radioIdUsername: $("prefRadioIdUser")?.value.trim() || undefined,
          radioIdApiKey: $("prefRadioIdKey")?.value.trim() || null,
        }),
      });
      banner.className = `qrz-test-banner ${res.ok ? "ok" : "err"}`;
      banner.textContent = res.message || (res.ok ? "RadioID.net verified" : "RadioID.net test failed");
      state.prefs.radioIdStatus = res.radioIdStatus || (res.ok ? "verified" : state.prefs.radioIdStatus || "unverified");
      renderVerificationPill("radioIdStatusPill", state.prefs.radioIdStatus);
      if (!res.ok) {
        handleServiceFailure({
          title: "RadioID.net Verification Failed",
          message: banner.textContent,
          context: "Preferences → DMR → Test RadioID.net",
          help: res.help,
          diagnostic: res.diagnostic,
          details: {
            url: res.url,
            method: res.method || "GET",
            httpStatus: res.status,
            errorCause: res.errorCause,
          },
          onRetry: testRadioIdCredentials,
        });
      }
    } catch (err) {
      banner.className = "qrz-test-banner err";
      banner.textContent = `RadioID.net test failed: ${err.message}`;
      showErrorDialog("RadioID.net Test Error", banner.textContent, {
        context: "Preferences → DMR → Test RadioID.net",
        details: err.diagnosticDetails || { endpoint: "/api/preferences/test-radioid", method: "POST" },
      });
    }
  }

  async function testBrandMeisterKey() {
    const banner = $("bmTestBanner");
    if (!banner) return;
    banner.className = "qrz-test-banner";
    banner.textContent = "Testing BrandMeister API v2 key...";
    banner.classList.remove("hidden");
    try {
      const res = await api("/api/preferences/test-brandmeister", {
        method: "POST",
        body: JSON.stringify({
          brandMeisterApiKey: $("prefBmKey")?.value.trim() || null,
          bmHotspotDmrId: $("prefBmDmrId")?.value.trim() || undefined,
        }),
      });
      banner.className = `qrz-test-banner ${res.ok ? "ok" : "err"}`;
      banner.textContent = res.message || (res.ok ? "BrandMeister API key verified" : "BrandMeister key test failed");
      state.prefs.brandMeisterStatus = res.brandMeisterStatus || (res.ok ? "verified" : state.prefs.brandMeisterStatus || "unverified");
      renderVerificationPill("bmStatusPill", state.prefs.brandMeisterStatus);
      if (!res.ok) {
        handleServiceFailure({
          title: "BrandMeister API Key Verification Failed",
          message: banner.textContent,
          context: "Preferences → DMR → BrandMeister (API v2) → Test BrandMeister Key",
          help: res.help,
          diagnostic: res.diagnostic,
          details: {
            url: res.url,
            method: res.method || "GET",
            httpStatus: res.status,
            errorCause: res.errorCause,
          },
          onRetry: testBrandMeisterKey,
        });
      }
    } catch (err) {
      banner.className = "qrz-test-banner err";
      banner.textContent = `BrandMeister test failed: ${err.message}`;
      showErrorDialog("BrandMeister API Test Error", banner.textContent, {
        context: "Preferences → DMR → BrandMeister (API v2) → Test BrandMeister Key",
        details: err.diagnosticDetails || { endpoint: "/api/preferences/test-brandmeister", method: "POST" },
      });
    }
  }

  async function testTgifKey() {
    const banner = $("tgifTestBanner");
    if (!banner) return;
    banner.className = "qrz-test-banner";
    banner.textContent = "Testing TGIF Static Talkgroups API v1 key...";
    banner.classList.remove("hidden");
    try {
      const res = await api("/api/preferences/test-tgif", {
        method: "POST",
        body: JSON.stringify({
          tgifApiKey: $("prefTgifKey")?.value.trim() || null,
          tgifHotspotDmrId: $("prefTgifDmrId")?.value.trim() || undefined,
        }),
      });
      banner.className = `qrz-test-banner ${res.ok ? "ok" : "err"}`;
      banner.textContent = res.message || (res.ok ? "TGIF API key verified" : "TGIF key test failed");
      state.prefs.tgifStatus = res.tgifStatus || (res.ok ? "verified" : state.prefs.tgifStatus || "unverified");
      renderVerificationPill("tgifStatusPill", state.prefs.tgifStatus);
      if (!res.ok) {
        handleServiceFailure({
          title: "TGIF Network API Key Verification Failed",
          message: banner.textContent,
          context: "Preferences → DMR → TGIF Network (API v1) → Test TGIF Key",
          help: res.help,
          diagnostic: res.diagnostic,
          details: {
            url: res.url,
            method: res.method || "GET",
            httpStatus: res.status,
            errorCause: res.errorCause,
          },
          onRetry: testTgifKey,
        });
      }
    } catch (err) {
      banner.className = "qrz-test-banner err";
      banner.textContent = `TGIF test failed: ${err.message}`;
      showErrorDialog("TGIF API Test Error", banner.textContent, {
        context: "Preferences → DMR → TGIF Network (API v1) → Test TGIF Key",
        details: err.diagnosticDetails || { endpoint: "/api/preferences/test-tgif", method: "POST" },
      });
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
          syncSecretFieldIndicator("prefQrzPass", "prefQrzStatus", state.prefs.qrzConfigured, "Enter password to save");
          $("prefClearQrzPass").checked = false;
        }
      } catch (err) {
        banner.className = "qrz-test-banner err";
        banner.textContent = `Could not save credentials: ${err.message}`;
        renderQrzStatusPill("invalid");
        showErrorDialog("QRZ Credential Save Failed", banner.textContent, {
          context: "Preferences → QRZ Lookup → Save before Test",
          details: err.diagnosticDetails || { endpoint: "/api/preferences", method: "PUT" },
        });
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
      if (!res.ok) {
        handleServiceFailure({
          title: "QRZ XML Login Failed",
          message: banner.textContent,
          context: "Preferences → QRZ Lookup → Test QRZ Login",
          help: res.help,
          diagnostic: res.diagnostic,
          details: {
            url: res.url,
            method: res.method || "GET",
            httpStatus: res.status,
            errorCause: res.errorCause,
          },
          onRetry: testQrzCredentials,
        });
      }
    } catch (err) {
      banner.className = "qrz-test-banner err";
      banner.textContent = `QRZ test failed: ${err.message}`;
      state.prefs.qrzVerified = false;
      state.prefs.qrzStatus = "invalid";
      renderQrzStatusPill("invalid");
      updateLookupSourcePill();
      showErrorDialog("QRZ XML Login Error", banner.textContent, {
        context: "Preferences → QRZ Lookup → Test QRZ Login",
        details: err.diagnosticDetails || { endpoint: "/api/preferences/test-qrz", method: "POST" },
      });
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
   * Returns the normalized automatic update check interval in hours (0 = manual only).
   */
  function getUpdateCheckIntervalHours() {
    const raw = state.prefs?.updateCheckIntervalHours;
    const n = Number(raw);
    if (raw !== undefined && raw !== null && Number.isFinite(n) && n >= 0 && n <= 168) {
      return Math.round(n);
    }
    return 4;
  }

  /**
   * Updates the last-checked / next-check schedule metadata line in Preferences -> Updates.
   */
  function renderUpdateScheduleMeta() {
    const el = $("updateScheduleMeta");
    if (!el) return;
    const intervalHours = getUpdateCheckIntervalHours();
    const lastStr = state.lastUpdateCheckAt
      ? new Date(state.lastUpdateCheckAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "Not checked yet";
    if (intervalHours <= 0) {
      el.textContent = `Last checked: ${lastStr} · Automatic checks disabled (manual only)`;
      return;
    }
    const nextStr = state.nextUpdateCheckAt
      ? new Date(state.nextUpdateCheckAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : `in ${intervalHours}h`;
    const unit = intervalHours === 1 ? "hour" : "hours";
    el.textContent = `Last checked: ${lastStr} · Next auto-check: ${nextStr} (every ${intervalHours} ${unit}, ETag cached)`;
  }

  /**
   * Runs a quiet background update check when the periodic timer fires or after sleep/wake.
   */
  function runPeriodicUpdateCheck() {
    const intervalHours = getUpdateCheckIntervalHours();
    if (intervalHours <= 0) return;
    const applyBtn = $("btnApplyUpdate");
    if (applyBtn && applyBtn.disabled && !applyBtn.classList.contains("hidden")) {
      schedulePeriodicUpdateChecks();
      return;
    }
    if (state.updateCheckInFlight) return;
    checkAppUpdates(true);
  }

  /**
   * Schedules periodic background update checks and binds wake-from-sleep / focus catch-up listeners.
   */
  function schedulePeriodicUpdateChecks() {
    if (state.updateCheckTimer) {
      clearTimeout(state.updateCheckTimer);
      state.updateCheckTimer = null;
    }
    const intervalHours = getUpdateCheckIntervalHours();
    if (intervalHours <= 0) {
      state.nextUpdateCheckAt = null;
      renderUpdateScheduleMeta();
      return;
    }

    const intervalMs = intervalHours * 3600 * 1000;
    const now = Date.now();
    const elapsed = state.lastUpdateCheckAt > 0 ? Math.max(0, now - state.lastUpdateCheckAt) : 0;
    const delayMs = state.lastUpdateCheckAt > 0 ? Math.max(5000, intervalMs - elapsed) : intervalMs;
    state.nextUpdateCheckAt = now + delayMs;
    state.updateCheckTimer = setTimeout(() => {
      state.updateCheckTimer = null;
      runPeriodicUpdateCheck();
    }, delayMs);

    if (!state.updateWakeListenersBound) {
      state.updateWakeListenersBound = true;
      const checkIfOverdue = () => {
        if (document.visibilityState === "hidden") return;
        const hrs = getUpdateCheckIntervalHours();
        if (hrs <= 0) return;
        const ms = hrs * 3600 * 1000;
        if (state.lastUpdateCheckAt > 0 && Date.now() - state.lastUpdateCheckAt >= ms) {
          runPeriodicUpdateCheck();
        }
      };
      document.addEventListener("visibilitychange", checkIfOverdue);
      window.addEventListener("focus", checkIfOverdue);
    }

    renderUpdateScheduleMeta();
  }

  /**
   * Checks app updates asynchronously (single-flight guarded with ETag caching on server).
   * @param quiet — quiet input parameter.
   */
  async function checkAppUpdates(quiet = false) {
    if (state.updateCheckInFlight) {
      return state.updateCheckInFlight;
    }
    const btn = $("btnCheckUpdate");
    if (btn && !quiet) {
      btn.disabled = true;
      btn.textContent = "Checking...";
    }
    if (!quiet) $("updateStatusText").textContent = "Checking GitHub Releases...";
    const run = (async () => {
      try {
        const info = await api("/api/update/check");
        state.lastUpdateCheckAt = Date.now();
        renderUpdateState(info);
        if (!quiet) {
          toast(info.message || "Update check complete", info.update_available ? "success" : "info");
        } else if (
          info.update_available &&
          info.latest_version &&
          info.latest_version !== state.lastNotifiedUpdateVersion
        ) {
          state.lastNotifiedUpdateVersion = info.latest_version;
          toast(`Update v${String(info.latest_version).replace(/^v/i, "")} is available`, "info");
        }
        return info;
      } catch (err) {
        state.lastUpdateCheckAt = Date.now();
        if (!quiet) {
          $("updateStatusText").textContent = `Update check failed: ${err.message}`;
          toast(`Update check failed: ${err.message}`, "error");
        }
        return null;
      } finally {
        state.updateCheckInFlight = null;
        if (btn && !quiet) {
          btn.disabled = false;
          btn.textContent = "Check for Updates";
        }
        schedulePeriodicUpdateChecks();
      }
    })();
    state.updateCheckInFlight = run;
    return run;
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
    "printPreviewBackdrop",
    "planReportBackdrop",
    "templateEditorBackdrop",
    "templateImportBackdrop",
    "radioEditorBackdrop",
    "dmrStudioBackdrop",
    "saveRecipeBackdrop",
    "saveRecipeAsTemplateBackdrop",
    "nwsAlertsBackdrop",
    "shortcutsBackdrop",
    "recipesDrawerBackdrop",
    "serviceNoticeBackdrop",
    "dmrFallbackModalBackdrop",
    "zonesBanksModalBackdrop",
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
    $("btnToggleDmrStudio")?.classList.remove("active");
  }

  // -------------------------------------------------------------------------
  // DMR Studio Window (Local Repeater Overrides, Resolution/CPS & Hotspot Sync)
  // -------------------------------------------------------------------------
  function setDmrStudioTab(tab) {
    const valid = ["overrides", "artifacts", "hotspot"].includes(tab) ? tab : "overrides";
    state.dmrStudioTab = valid;
    document.querySelectorAll("[data-dmr-tab]").forEach((btn) => {
      const active = btn.dataset.dmrTab === valid;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    $("dmrViewOverrides").classList.toggle("hidden", valid !== "overrides");
    $("dmrViewArtifacts").classList.toggle("hidden", valid !== "artifacts");
    $("dmrViewHotspot").classList.toggle("hidden", valid !== "hotspot");
    if (valid === "artifacts") {
      renderDmrArtifactsView();
    } else if (valid === "hotspot") {
      syncDmrHotspotFormDefaults();
    }
  }

  function updateDmrOverridesBadges() {
    const count = state.dmrOverrides.length;
    if ($("dmrOverridesCountPill")) {
      $("dmrOverridesCountPill").textContent = `${count} profile${count === 1 ? "" : "s"}`;
    }
    if ($("dmrOverridesPathHint")) {
      $("dmrOverridesPathHint").textContent = state.dmrOverridesPath || state.prefs.dmrOverridesFile || "dmr_overrides.yaml";
    }
  }

  async function loadDmrOverrides() {
    try {
      const res = await api("/api/dmr/overrides");
      state.dmrOverrides = Array.isArray(res.overrides) ? res.overrides : [];
      state.dmrOverridesPath = res.file_path || state.prefs.dmrOverridesFile || "dmr_overrides.yaml";
      updateDmrOverridesBadges();
      renderDmrOverridesList();
    } catch (err) {
      toast(`Failed to load DMR overrides: ${err.message}`, "error");
    }
  }

  function renderDmrOverridesList() {
    updateDmrOverridesBadges();
    const listEl = $("dmrOverridesList");
    if (!listEl) return;
    const q = ($("dmrOverridesSearch")?.value || "").trim().toLowerCase();
    const filtered = state.dmrOverrides.filter((ov) => {
      if (!q) return true;
      return `${ov.callsign} ${ov.id || ""} ${ov.output_freq} ${ov.network || ""}`.toLowerCase().includes(q);
    });
    listEl.innerHTML = filtered.length
      ? filtered
          .map(
            (ov) => `
          <div class="mgr-card ${state.editingDmrOverrideKey === ov.key ? "active" : ""}" data-dmr-ov-key="${escHtml(ov.key)}">
            <div class="mgr-card-head">
              <span class="mgr-card-title">${escHtml(ov.callsign)} <span class="mono">${Number(ov.output_freq).toFixed(4)}</span></span>
              <span class="pill pill-violet mono">CC ${ov.color_code} • ${(ov.talkgroups || []).length} TG</span>
            </div>
            <div class="mgr-card-sub mono">${ov.id ? `ID ${escHtml(ov.id)}` : `Key ${escHtml(ov.compositeKey)}`} • ${escHtml(ov.network || "Local")}</div>
            <div class="recipe-card-actions">
              <button type="button" class="btn btn-primary btn-xs" data-dmr-ov-action="edit">Edit</button>
              <button type="button" class="btn btn-danger btn-xs" data-dmr-ov-action="delete">Delete</button>
            </div>
          </div>`
          )
          .join("")
      : `<div class="table-empty">No custom DMR repeater profiles yet. BrandMeister repeaters resolve automatically; click "+ New" or "Import YAML" to add a custom or non-BM repeater profile.</div>`;
  }

  function addDmrTalkgroupRow(tg = null, opts = {}) {
    const tbody = $("dmrOvTgsTbody");
    if (!tbody) return null;
    const tr = document.createElement("tr");
    const callType = tg?.call_type === "Private" ? "Private" : "Group";
    const ts = Number(tg?.ts) === 2 ? 2 : 1;
    const isStatic = tg?.static === undefined ? true : Boolean(tg.static);
    const tgNet = tg?.network ?? ($("dmrOvNetwork")?.value.trim() || "");
    tr.innerHTML = `
      <td><input type="number" class="input input-sm mono" data-dmr-tg-field="tg" min="1" max="16777215" required value="${tg?.tg ?? ""}" placeholder="3148" /></td>
      <td><input type="text" class="input input-sm" data-dmr-tg-field="name" required value="${escHtml(tg?.name ?? "")}" placeholder="Texas Statewide" /></td>
      <td><input type="text" class="input input-sm" data-dmr-tg-field="network" list="dmrNetworksDatalist" value="${escHtml(tgNet)}" placeholder="Default" /></td>
      <td>
        <select class="select select-sm" data-dmr-tg-field="ts">
          <option value="1" ${ts === 1 ? "selected" : ""}>TS 1</option>
          <option value="2" ${ts === 2 ? "selected" : ""}>TS 2</option>
        </select>
      </td>
      <td style="text-align:center;"><input type="checkbox" data-dmr-tg-field="static" ${isStatic ? "checked" : ""} /></td>
      <td>
        <select class="select select-sm" data-dmr-tg-field="call_type">
          <option value="Group" ${callType === "Group" ? "selected" : ""}>Group</option>
          <option value="Private" ${callType === "Private" ? "selected" : ""}>Private</option>
        </select>
      </td>
      <td><button type="button" class="btn btn-danger btn-xs" data-dmr-tg-del="1" title="Remove talkgroup">✕</button></td>
    `;
    tbody.appendChild(tr);
    if (opts.activate) {
      activateSheetRow(tr, { focus: true, focusSelector: '[data-dmr-tg-field="tg"]' });
    }
    return tr;
  }

  function populateDmrOverrideEditor(entry = null) {
    state.editingDmrOverrideKey = entry ? entry.key || null : null;
    $("dmrOvOriginalKey").value = entry?.key || "";
    $("dmrOverrideEditorTitle").textContent = entry
      ? `Edit Profile — ${entry.callsign} (${Number(entry.output_freq).toFixed(4)} MHz)`
      : "New Custom DMR Repeater Profile";
    $("dmrOvId").value = entry?.id || "";
    $("dmrOvCallsign").value = entry?.callsign || "";
    $("dmrOvNetwork").value = entry?.network || "BrandMeister";
    $("dmrOvFreq").value = entry?.output_freq !== undefined ? String(entry.output_freq) : "";
    $("dmrOvOffset").value = entry?.offset !== undefined ? String(entry.offset) : "5.0";
    $("dmrOvCc").value = entry?.color_code !== undefined ? String(entry.color_code) : "1";
    if ($("dmrOvZoneName")) $("dmrOvZoneName").value = entry?.zone_name || "";
    $("dmrOvNotes").value = entry?.notes || "";
    const tbody = $("dmrOvTgsTbody");
    tbody.innerHTML = "";
    const tgs = entry?.talkgroups && entry.talkgroups.length > 0
      ? entry.talkgroups
      : [
          { tg: 9, name: "Local 9", ts: 2, static: true, call_type: "Group", network: entry?.network || "BrandMeister" },
          { tg: 3148, name: "Statewide", ts: 1, static: true, call_type: "Group", network: entry?.network || "BrandMeister" },
        ];
    tgs.forEach((tg) => addDmrTalkgroupRow(tg));
    renderDmrOverridesList();
  }

  function renderDmrArtifactsView() {
    const artifacts = state.activePlan?.dmr_artifacts || state.dmrArtifacts || null;
    const resolutions = artifacts?.resolutions || [];
    const contacts = artifacts?.contacts || [];
    const zones = artifacts?.zones || [];
    const rxGroups = artifacts?.rxGroupLists || [];

    $("dmrArtifactsStatsPill").textContent = `${resolutions.length} repeater${resolutions.length === 1 ? "" : "s"} • ${contacts.length} contact${contacts.length === 1 ? "" : "s"} • ${zones.length} zone${zones.length === 1 ? "" : "s"}`;
    $("dmrSummaryTablePre").textContent =
      artifacts?.summaryTableText ||
      'Assemble a plan with DMR repeaters and click "Resolve & Expand DMR" to run the 3-tier waterfall.';

    const unverified = resolutions.filter((r) => r.status === "UNVERIFIED_NON_BM");
    $("dmrUnverifiedList").innerHTML = unverified.length
      ? unverified
          .map(
            (u) => `
          <div class="summary-row-item">
            <span class="mono"><strong>${escHtml(u.callsign)}</strong> (${Number(u.outputFreq).toFixed(4)} MHz • CC ${u.colorCode}) — <span style="color:var(--accent-cyan-text);">Default TGs (${u.repeaterId ? `ID ${escHtml(u.repeaterId)} not on BM` : "No 6-digit DMR ID"})</span></span>
            <button type="button" class="btn btn-sm btn-xs" data-dmr-create-override="${escHtml(u.compositeKey)}">+ Customize Profile</button>
          </div>`
          )
          .join("")
      : "";

    $("dmrContactsCount").textContent = String(contacts.length);
    $("dmrContactsList").innerHTML = contacts.length
      ? contacts
          .map(
            (c) => `<div class="summary-row-item"><span class="mono"><strong>${c.id}</strong> — ${escHtml(c.name)}</span><span class="pill ${c.callType === "Private" ? "pill-amber" : "pill-cyan"} mono">${escHtml(c.callType)}</span></div>`
          )
          .join("")
      : `<div class="mgr-card-sub">No DMR talkgroup contacts yet.</div>`;

    $("dmrZonesCount").textContent = String(zones.length);
    $("dmrZonesList").innerHTML = zones.length
      ? zones
          .map(
            (z) => `<div class="summary-row-item"><span class="mono"><strong>${escHtml(z.name)}</strong></span><span class="mono">${z.channels.length} ch</span></div>`
          )
          .join("")
      : `<div class="mgr-card-sub">No DMR zones yet.</div>`;

    $("dmrRxGroupsCount").textContent = String(rxGroups.length);
    $("dmrRxGroupsList").innerHTML = rxGroups.length
      ? rxGroups
          .map(
            (g) => `<div class="summary-row-item"><span class="mono"><strong>${escHtml(g.name)}</strong></span><span class="mono">${g.contacts.length} TG</span></div>`
          )
          .join("")
      : `<div class="mgr-card-sub">No RX group lists yet.</div>`;
  }

  /**
   * Opens DMR Studio on the Custom DMR Repeater Profiles tab pre-populated for a fallback repeater.
   * @param compKey — composite key of the resolved DMR repeater.
   */
  async function openDmrProfileEditorForResolution(compKey) {
    const resolutions = state.activePlan?.dmr_artifacts?.resolutions || state.dmrArtifacts?.resolutions || [];
    const match = resolutions.find((r) => r.compositeKey === compKey);
    if (!match) return;
    $("dmrFallbackModalBackdrop")?.classList.add("hidden");
    if ($("dmrStudioBackdrop")?.classList.contains("hidden")) {
      await toggleDmrStudioWindow(true, "overrides");
    } else {
      setDmrStudioTab("overrides");
    }
    populateDmrOverrideEditor({
      id: match.repeaterId || "",
      callsign: match.callsign,
      output_freq: match.outputFreq,
      offset: match.offset ?? 5.0,
      color_code: match.colorCode ?? 1,
      network: "Local / Non-BM",
      talkgroups: [
        { tg: 9, name: "Local 9", ts: 2, static: true, call_type: "Group", network: "Local / Non-BM" },
        { tg: 3148, name: "Statewide", ts: 1, static: true, call_type: "Group", network: "Local / Non-BM" },
      ],
    });
    $("dmrOvCallsign")?.focus();
  }

  /**
   * Opens DMR Studio on the Custom DMR Repeater Profiles tab pre-populated from a channel table slot.
   * @param slot — channel slot number in the active plan.
   */
  async function openDmrProfileEditorForSlot(slot) {
    const ch = (state.activePlan?.codeplug?.channels || []).find((c) => c.number === slot);
    if (!ch) return;
    if (ch.dmrCompositeKey) {
      const resolutions = state.activePlan?.dmr_artifacts?.resolutions || state.dmrArtifacts?.resolutions || [];
      if (resolutions.some((r) => r.compositeKey === ch.dmrCompositeKey)) {
        return openDmrProfileEditorForResolution(ch.dmrCompositeKey);
      }
    }
    if ($("dmrStudioBackdrop")?.classList.contains("hidden")) {
      await toggleDmrStudioWindow(true, "overrides");
    } else {
      setDmrStudioTab("overrides");
    }
    const signedOffset = ch.offsetDir === "-" ? -Math.abs(Number(ch.offset || 0)) : Math.abs(Number(ch.offset || 0));
    populateDmrOverrideEditor({
      id: ch.dmrRepeaterId || "",
      callsign: ch.callsign || ch.name || "DMR",
      output_freq: Number(ch.rxFreq),
      offset: Number.isFinite(signedOffset) ? signedOffset : 5.0,
      color_code: ch.colorCode ?? 1,
      network: ch.dmrNetwork || "Local / Non-BM",
      zone_name: ch.zoneName || "",
      talkgroups: [
        { tg: Number(ch.dmrId) || 9, name: ch.contact || "Local 9", ts: Number(ch.timeSlot) === 1 ? 1 : 2, static: true, call_type: "Group", network: ch.dmrNetwork || "Local / Non-BM" },
        { tg: 3148, name: "Statewide", ts: 1, static: true, call_type: "Group", network: ch.dmrNetwork || "Local / Non-BM" },
      ],
    });
    $("dmrOvCallsign")?.focus();
  }

  /**
   * Syncs builder sequence_order changes (add, remove, drag reorder) immediately into the active plan in-memory.
   */
  async function syncBuilderSequenceToActivePlan() {
    if (!state.activePlan || !state.activePlan.active) return;
    try {
      const updated = await api("/api/codeplug/update", {
        method: "POST",
        body: JSON.stringify({
          radio_id: state.activePlan.radio_spec?.id || $("targetRadioSelect")?.value || "",
          sequence_order: [...state.sequenceOrder],
        }),
      });
      renderActivePlan(updated);
      toast("Updated channel list from Sequence Blocks", "success");
    } catch (err) {
      toast(`Sequence update failed: ${err.message}`, "error", err);
    }
  }

  /**
   * Ensures the Zone / Bank column is visible in the channel table when the user assigns Zones or Banks.
   */
  async function ensureZoneColumnVisible() {
    const cols = sanitizeChannelTableColumns(state.prefs.channelTableColumns);
    if (cols.zone && !cols.zone.visible) {
      cols.zone.visible = true;
      state.prefs.channelTableColumns = cols;
      applyChannelTableColumns(cols);
      try {
        await api("/api/preferences", {
          method: "POST",
          body: JSON.stringify({ channelTableColumns: cols }),
        });
      } catch {
        // non-fatal
      }
    }
  }

  /**
   * Renders the Radio-Aware Zones / Banks Organizer modal content from the active plan.
   */
  function renderZonesBanksModal() {
    if (!state.activePlan) return;
    const spec = state.activePlan.radio_spec || {};
    const profile = state.activePlan.zone_bank_profile || {
      kind: "zone",
      label: "Zone",
      pluralLabel: "Zones",
      maxNameLength: 16,
      maxChannelsPerGroup: 64,
    };
    const groups = state.activePlan.zone_bank_groups || [];
    const checkedCount = state.checkedSlots.size;

    if ($("zonesBanksTitle")) {
      $("zonesBanksTitle").textContent = `🗂 Organize ${profile.pluralLabel}`;
    }
    if ($("zbRadioProfilePill")) {
      $("zbRadioProfilePill").textContent =
        `${spec.brand || ""} ${spec.model || ""} • ${profile.pluralLabel} • Max ${profile.maxNameLength} chars • ${profile.maxChannelsPerGroup} ch/${profile.label.toLowerCase()}`.trim();
    }
    if ($("zbRuleSectionTitle")) {
      $("zbRuleSectionTitle").textContent = `Auto-Assign ${profile.pluralLabel} by Rule`;
    }
    if ($("zbManualSectionTitle")) {
      $("zbManualSectionTitle").textContent = `Manual ${profile.label} Assignment (Checked Rows)`;
    }
    if ($("zbCustomNameLabel")) {
      $("zbCustomNameLabel").textContent = `Custom ${profile.label} Name (max ${profile.maxNameLength} chars)`;
    }
    if ($("zbCustomNameInput")) {
      $("zbCustomNameInput").maxLength = profile.maxNameLength;
    }
    if ($("zbManualNameInput")) {
      $("zbManualNameInput").maxLength = 120;
      $("zbManualNameInput").placeholder = `Type new or pick existing ${profile.label} (comma-separated for multiple)...`;
    }
    if ($("zbScopeSelectedOpt")) {
      $("zbScopeSelectedOpt").textContent = `Checked rows only (${checkedCount})`;
      $("zbScopeSelectedOpt").disabled = checkedCount === 0;
      if (checkedCount === 0 && $("zbRuleScopeSelect")?.value === "selected") {
        $("zbRuleScopeSelect").value = "all";
      }
    }
    if ($("zbManualSlotsInfo")) {
      $("zbManualSlotsInfo").textContent =
        checkedCount > 0
          ? `${checkedCount} channel row${checkedCount === 1 ? "" : "s"} checked — click + Add to keep existing ${profile.pluralLabel} or Replace to overwrite.`
          : `Check rows in the channel table (Shift+Click selects a range) to add or replace their ${profile.label}.`;
    }
    if ($("btnZbAddManual")) $("btnZbAddManual").disabled = checkedCount === 0;
    if ($("btnZbAssignManual")) $("btnZbAssignManual").disabled = checkedCount === 0;
    if ($("btnZbClearManual")) $("btnZbClearManual").disabled = checkedCount === 0;
    if ($("btnZbUndo")) $("btnZbUndo").disabled = !state.activePlan.can_undo;
    if ($("zbGroupsListHeader")) {
      $("zbGroupsListHeader").textContent = `Current ${profile.pluralLabel}`;
    }
    if ($("zbGroupsCountPill")) {
      $("zbGroupsCountPill").textContent = String(groups.length);
    }
    if ($("zbGroupsList")) {
      $("zbGroupsList").innerHTML = groups.length
        ? groups
            .map((g) => {
              const overCap = g.count > profile.maxChannelsPerGroup;
              const pillCls = overCap ? "pill-rose" : "pill-emerald";
              return `
                <div class="zb-group-row">
                  <div class="zb-group-meta">
                    <strong class="mono">${escHtml(g.name)}</strong>
                    <span class="pill ${pillCls} mono">${g.count} / ${profile.maxChannelsPerGroup} ch</span>
                  </div>
                  <div class="zb-group-actions">
                    <button type="button" class="btn btn-ghost btn-xs" data-zb-select="${escHtml(g.name)}" title="Check all rows in this ${escHtml(profile.label)}">Select</button>
                    <button type="button" class="btn btn-ghost btn-xs" data-zb-rename="${escHtml(g.name)}" title="Rename this ${escHtml(profile.label)}">Rename</button>
                    <button type="button" class="btn btn-ghost btn-xs" data-zb-clear="${escHtml(g.name)}" title="Clear ${escHtml(profile.label)} from these rows">Clear</button>
                  </div>
                </div>`;
            })
            .join("")
        : `<div class="mgr-card-sub">No ${escHtml(profile.pluralLabel.toLowerCase())} assigned yet. Pick a rule above or check rows to assign manually.</div>`;
    }
    if ($("zbCustomNameWrap")) {
      $("zbCustomNameWrap").classList.toggle("hidden", $("zbRuleSelect")?.value !== "SINGLE");
    }
  }

  function openZonesBanksModal(focusManual = false) {
    if (!state.activePlan) {
      toast("Assemble or open a plan first to organize Zones / Banks", "warning");
      return;
    }
    renderZonesBanksModal();
    $("zonesBanksModalBackdrop")?.classList.remove("hidden");
    if (focusManual && state.checkedSlots.size > 0) {
      $("zbManualNameInput")?.focus();
    }
  }

  async function submitZonesBanksAssignment(payload) {
    try {
      const updated = await api("/api/codeplug/assign-zones", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      renderActivePlan(updated);
      if (payload.rule !== "CLEAR" && (payload.rule || payload.zone_name)) {
        await ensureZoneColumnVisible();
      }
      renderZonesBanksModal();
      toast(updated.message || "Updated Zones / Banks", "success");
    } catch (err) {
      toast(`Zone / Bank update failed: ${err.message}`, "error", err);
    }
  }

  /**
   * Opens the calm informational dialog explaining why some DMR repeaters used default fallback talkgroups
   * and letting the operator jump directly into customizing any repeater's profile.
   * @param artifactsArg — optional DMR artifacts snapshot from /api/codeplug/expand-dmr.
   */
  function openDmrFallbackDialog(artifactsArg = null) {
    const backdrop = $("dmrFallbackModalBackdrop");
    if (!backdrop) return;
    const artifacts = artifactsArg || state.activePlan?.dmr_artifacts || state.dmrArtifacts || null;
    const resolutions = artifacts?.resolutions || [];
    const fallbackList = resolutions.filter((r) => r.status === "UNVERIFIED_NON_BM" || r.source === "FALLBACK");
    const bmCount = resolutions.filter((r) => r.source === "BRANDMEISTER").length;
    const ovCount = resolutions.filter((r) => r.source === "OVERRIDE").length;
    const fbCount = fallbackList.length;
    const totalCount = resolutions.length;
    const defaultTgs = (state.prefs.defaultDmrTalkgroups || "TS2 TG 9 Local").trim();

    if ($("dmrFallbackTitle")) {
      $("dmrFallbackTitle").textContent =
        fbCount > 0
          ? `ℹ️ DMR Expanded — ${fbCount} Repeater${fbCount === 1 ? "" : "s"} Used Default Talkgroups`
          : "ℹ️ DMR Talkgroup Lookup Summary";
    }
    if ($("dmrFallbackSummary")) {
      $("dmrFallbackSummary").innerHTML =
        fbCount > 0
          ? `<strong>This is not an error</strong> — your DMR channels were created successfully. <strong>${fbCount}</strong> of <strong>${totalCount || fbCount}</strong> DMR repeater${totalCount === 1 ? "" : "s"} did not have live talkgroup data on BrandMeister, so RadioPlanner applied your default talkgroups.`
          : "All DMR repeaters in this plan matched either BrandMeister live data or your saved Custom DMR Repeater Profiles.";
    }
    if ($("dmrFallbackDefaultTgs")) {
      $("dmrFallbackDefaultTgs").textContent = defaultTgs;
    }
    if ($("dmrFallbackStats")) {
      const pills = [];
      if (ovCount > 0) pills.push(`<span class="pill pill-emerald mono">Custom Profiles: ${ovCount}</span>`);
      if (bmCount > 0) pills.push(`<span class="pill pill-blue mono">BrandMeister Live: ${bmCount}</span>`);
      pills.push(`<span class="pill pill-cyan mono">Default Talkgroups: ${fbCount}</span>`);
      $("dmrFallbackStats").innerHTML = pills.join("");
    }
    if ($("dmrFallbackCountPill")) {
      $("dmrFallbackCountPill").textContent = String(fbCount);
    }
    if ($("dmrFallbackRepeaterList")) {
      $("dmrFallbackRepeaterList").innerHTML = fallbackList.length
        ? fallbackList
            .map((u) => {
              const reason = u.repeaterId
                ? `DMR ID ${u.repeaterId} not listed on BrandMeister (likely c-Bridge, TGIF, or standalone)`
                : "No 6-digit DMR Repeater ID listed in RepeaterBook / RadioID.net";
              return `
                <div class="dmr-fallback-row">
                  <div class="dmr-fallback-row-meta">
                    <span class="mono"><strong>${escHtml(u.callsign)}</strong> — ${Number(u.outputFreq).toFixed(4)} MHz • CC ${u.colorCode}</span>
                    <span class="dmr-fallback-row-reason">${escHtml(reason)}</span>
                  </div>
                  <button type="button" class="btn btn-xs" data-dmr-create-override="${escHtml(u.compositeKey)}">+ Customize Profile</button>
                </div>`;
            })
            .join("")
        : `<div class="mgr-card-sub">No repeaters fell back to default talkgroups.</div>`;
    }
    backdrop.classList.remove("hidden");
  }

  function syncDmrHotspotKeyPill() {
    const net = $("dmrHsNetwork")?.value || "BRANDMEISTER";
    const pill = $("dmrHotspotKeyPill");
    if (!pill) return;
    if (net === "TGIF") {
      const ok = Boolean(state.prefs.tgifApiKeySet);
      pill.textContent = ok ? "TGIF API Key: Configured" : "TGIF API Key: Required in Prefs";
      pill.className = `pill mono ${ok ? "pill-emerald" : "pill-amber"}`;
    } else {
      const ok = Boolean(state.prefs.brandMeisterApiKeySet);
      pill.textContent = ok ? "BM API Key: Configured" : "BM API Key: Public Read-Only";
      pill.className = `pill mono ${ok ? "pill-emerald" : "pill-cyan"}`;
    }
  }

  const HOTSPOT_ESSENTIAL_TGS = [
    { tg: 9990, name: "Parrot", network: "BrandMeister", ts: 2, call_type: "Private", enabled: true },
    { tg: 4000, name: "Disconnect", network: "BrandMeister", ts: 2, call_type: "Private", enabled: true },
    { tg: 9, name: "Local 9", network: "BrandMeister", ts: 2, call_type: "Group", enabled: true },
    { tg: 91, name: "Worldwide", network: "BrandMeister", ts: 2, call_type: "Group", enabled: true },
    { tg: 3100, name: "USA Nationwide", network: "BrandMeister", ts: 2, call_type: "Group", enabled: true },
    { tg: 310, name: "TAC 310", network: "BrandMeister", ts: 2, call_type: "Group", enabled: true },
  ];

  function getHotspotGatewayPrefix(networkName) {
    const prefixes = state.prefs.hotspotNetworkPrefixes || {};
    const target = String(networkName || "").trim().toLowerCase();
    if (!target) return "";
    const match = Object.entries(prefixes).find(([k]) => k.trim().toLowerCase() === target);
    return match ? String(match[1] || "").replace(/\D+/g, "") : "";
  }

  function formatDialedHotspotTg(tg, networkName) {
    const raw = String(tg || "").replace(/\D+/g, "");
    if (!raw) return "";
    const pfx = getHotspotGatewayPrefix(networkName);
    if (!pfx || raw.startsWith(pfx)) return raw;
    return `${pfx}${raw}`;
  }

  function readHotspotTalkgroupsFromDom(includeDrafts = false) {
    const tbody = $("dmrHsTgsTbody");
    if (!tbody) return [];
    const rows = Array.from(tbody.querySelectorAll("tr[data-hs-tg-row]"));
    const out = [];
    for (const tr of rows) {
      const rawTg = (tr.querySelector(".hs-tg-id")?.value || "").trim();
      const tg = Number(rawTg || 0);
      const validTg = rawTg !== "" && Number.isFinite(tg) && tg >= 1;
      if (!validTg && !includeDrafts) continue;
      const rawName = (tr.querySelector(".hs-tg-name")?.value || "").trim();
      const name = validTg ? rawName || `TG ${Math.round(tg)}` : rawName;
      const network = (tr.querySelector(".hs-tg-net")?.value || "").trim() || "BrandMeister";
      const ts = Number(tr.querySelector(".hs-tg-ts")?.value) === 1 ? 1 : 2;
      const call_type = tr.querySelector(".hs-tg-ct")?.value === "Private" ? "Private" : "Group";
      const enabled = Boolean(tr.querySelector(".hs-tg-en")?.checked);
      out.push({ tg: validTg ? Math.round(tg) : "", name, network, ts, call_type, enabled });
    }
    return out;
  }

  function updateHotspotTgCountPill() {
    const list = readHotspotTalkgroupsFromDom(false);
    const enabledCnt = list.filter((t) => t.enabled !== false).length;
    if ($("dmrHsTgCountPill")) {
      $("dmrHsTgCountPill").textContent = `${enabledCnt} enabled / ${list.length} total`;
    }
  }

  let hsDragFromIdx = null;

  function sortHotspotTalkgroups(mode) {
    if (!mode) return;
    const all = readHotspotTalkgroupsFromDom(true);
    if (all.length <= 1) return;
    const populated = all.filter((item) => Number(item.tg) >= 1);
    const drafts = all.filter((item) => !(Number(item.tg) >= 1));

    const cmpStr = (a, b) => String(a || "").localeCompare(String(b || ""), undefined, { sensitivity: "base", numeric: true });
    populated.sort((a, b) => {
      if (mode === "tg_asc") return Number(a.tg) - Number(b.tg);
      if (mode === "tg_desc") return Number(b.tg) - Number(a.tg);
      if (mode === "name_asc") return cmpStr(a.name, b.name) || Number(a.tg) - Number(b.tg);
      if (mode === "name_desc") return cmpStr(b.name, a.name) || Number(a.tg) - Number(b.tg);
      if (mode === "network_asc") return cmpStr(a.network, b.network) || Number(a.tg) - Number(b.tg);
      if (mode === "ts_asc") return Number(a.ts) - Number(b.ts) || Number(a.tg) - Number(b.tg);
      if (mode === "enabled_first") {
        const ae = a.enabled !== false ? 0 : 1;
        const be = b.enabled !== false ? 0 : 1;
        return ae - be || Number(a.tg) - Number(b.tg);
      }
      return 0;
    });

    renderHotspotTalkgroupsTable([...populated, ...drafts], { activeIndex: 0, focusActive: false });
    const labels = {
      tg_asc: "TG ID (Low → High)",
      tg_desc: "TG ID (High → Low)",
      name_asc: "Name (A → Z)",
      name_desc: "Name (Z → A)",
      network_asc: "Network (A → Z)",
      ts_asc: "Timeslot (TS1 → TS2)",
      enabled_first: "Enabled First",
    };
    toast(`Sorted hotspot talkgroups by ${labels[mode] || mode}`, "info");
  }

  function renderHotspotTalkgroupsTable(list, opts = {}) {
    const tbody = $("dmrHsTgsTbody");
    if (!tbody) return;
    const items = Array.isArray(list) ? list : [];
    const isSimplex = (state.prefs.hotspotMode || "simplex") === "simplex";

    if (items.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="mgr-card-sub" style="text-align:center; padding:14px;">
            No custom hotspot talkgroups yet — click <strong>+ Add Talkgroup</strong>, <strong>+ Essentials</strong>, <strong>📋 Bulk Paste</strong>, or <strong>⬇ Pull &amp; Merge Static TGs</strong>.
          </td>
        </tr>`;
      updateHotspotTgCountPill();
      return;
    }

    tbody.innerHTML = items
      .map((item, idx) => {
        const net = item.network || "BrandMeister";
        const dialed = formatDialedHotspotTg(item.tg, net);
        const pfxBadge =
          dialed && String(dialed) !== String(item.tg || "")
            ? `<div class="mgr-card-sub mono" style="font-size:0.75em;">Dials ${escHtml(dialed)}</div>`
            : "";
        return `
          <tr data-hs-tg-row="${idx}" draggable="true">
            <td style="white-space:nowrap;">
              <div class="row-actions">
                <span class="sheet-drag-handle" title="Drag to reorder talkgroup" aria-hidden="true">⋮⋮</span>
                <button type="button" class="btn btn-ghost btn-xs hs-tg-up" title="Move up" ${idx === 0 ? "disabled" : ""}>▲</button>
                <button type="button" class="btn btn-ghost btn-xs hs-tg-down" title="Move down" ${idx === items.length - 1 ? "disabled" : ""}>▼</button>
              </div>
            </td>
            <td style="text-align:center;">
              <input type="checkbox" class="hs-tg-en" aria-label="Enable talkgroup" ${item.enabled !== false ? "checked" : ""} />
            </td>
            <td>
              <input type="number" min="1" max="16777215" class="input input-sm mono hs-tg-id" aria-label="Talkgroup ID" value="${escHtml(item.tg ?? "")}" placeholder="3148" />
              ${pfxBadge}
            </td>
            <td>
              <input type="text" maxlength="48" class="input input-sm hs-tg-name" aria-label="Talkgroup Name" value="${escHtml(item.name || "")}" placeholder="e.g. Texas Statewide" />
            </td>
            <td>
              <input type="text" maxlength="32" list="dmrNetworksDatalist" class="input input-sm hs-tg-net" aria-label="DMR Network" value="${escHtml(net)}" placeholder="BrandMeister" />
            </td>
            <td>
              <select class="select select-sm hs-tg-ts" aria-label="Timeslot" ${isSimplex ? 'title="Simplex hotspots always transmit on TS2"' : ""}>
                <option value="2" ${Number(item.ts) !== 1 ? "selected" : ""}>TS2</option>
                <option value="1" ${Number(item.ts) === 1 ? "selected" : ""}>TS1</option>
              </select>
            </td>
            <td>
              <select class="select select-sm hs-tg-ct" aria-label="Call Type">
                <option value="Group" ${item.call_type !== "Private" ? "selected" : ""}>Group</option>
                <option value="Private" ${item.call_type === "Private" ? "selected" : ""}>Private</option>
              </select>
            </td>
            <td style="text-align:center;">
              <button type="button" class="btn btn-danger btn-xs hs-tg-del" title="Remove talkgroup">✕</button>
            </td>
          </tr>`;
      })
      .join("");

    const rowEls = Array.from(tbody.querySelectorAll("tr[data-hs-tg-row]"));
    rowEls.forEach((tr, idx) => {
      tr.querySelector(".hs-tg-en")?.addEventListener("change", updateHotspotTgCountPill);
      tr.querySelector(".hs-tg-id")?.addEventListener("change", () => {
        const tgNum = Number(tr.querySelector(".hs-tg-id")?.value || 0);
        if ((tgNum === 9990 || tgNum === 4000) && tr.querySelector(".hs-tg-ct")) {
          tr.querySelector(".hs-tg-ct").value = "Private";
        }
        updateHotspotTgCountPill();
      });
      tr.querySelector(".hs-tg-up")?.addEventListener("click", () => {
        const cur = readHotspotTalkgroupsFromDom(true);
        if (idx > 0 && idx < cur.length) {
          [cur[idx - 1], cur[idx]] = [cur[idx], cur[idx - 1]];
          renderHotspotTalkgroupsTable(cur, { activeIndex: idx - 1, focusActive: false });
        }
      });
      tr.querySelector(".hs-tg-down")?.addEventListener("click", () => {
        const cur = readHotspotTalkgroupsFromDom(true);
        if (idx >= 0 && idx < cur.length - 1) {
          [cur[idx], cur[idx + 1]] = [cur[idx + 1], cur[idx]];
          renderHotspotTalkgroupsTable(cur, { activeIndex: idx + 1, focusActive: false });
        }
      });
      tr.querySelector(".hs-tg-del")?.addEventListener("click", () => {
        const cur = readHotspotTalkgroupsFromDom(true);
        cur.splice(idx, 1);
        const nextIdx = cur.length > 0 ? Math.min(idx, cur.length - 1) : -1;
        renderHotspotTalkgroupsTable(cur, nextIdx >= 0 ? { activeIndex: nextIdx, focusActive: false } : {});
      });

      tr.addEventListener("dragstart", (e) => {
        if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) {
          e.preventDefault();
          return;
        }
        hsDragFromIdx = idx;
        tr.classList.add("sheet-row-dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", String(idx));
        }
      });
      tr.addEventListener("dragover", (e) => {
        if (hsDragFromIdx === null || hsDragFromIdx === idx) return;
        e.preventDefault();
        tr.classList.add("sheet-row-drag-over");
      });
      tr.addEventListener("dragleave", () => {
        tr.classList.remove("sheet-row-drag-over");
      });
      tr.addEventListener("drop", (e) => {
        e.preventDefault();
        tr.classList.remove("sheet-row-drag-over");
        if (hsDragFromIdx === null || hsDragFromIdx === idx) return;
        const cur = readHotspotTalkgroupsFromDom(true);
        if (hsDragFromIdx >= 0 && hsDragFromIdx < cur.length && idx >= 0 && idx < cur.length) {
          const [moved] = cur.splice(hsDragFromIdx, 1);
          cur.splice(idx, 0, moved);
          hsDragFromIdx = null;
          renderHotspotTalkgroupsTable(cur, { activeIndex: idx, focusActive: false });
        }
      });
      tr.addEventListener("dragend", () => {
        hsDragFromIdx = null;
        tbody.querySelectorAll(".sheet-row-dragging, .sheet-row-drag-over").forEach((el) => {
          el.classList.remove("sheet-row-dragging", "sheet-row-drag-over");
        });
      });
    });

    if (typeof opts.activeIndex === "number" && rowEls[opts.activeIndex]) {
      activateSheetRow(rowEls[opts.activeIndex], {
        focus: Boolean(opts.focusActive),
        focusSelector: ".hs-tg-id",
      });
    }

    updateHotspotTgCountPill();
  }

  function appendHotspotTalkgroupRow(entry = null) {
    const cur = readHotspotTalkgroupsFromDom(true);
    const defaultNet = $("dmrHsNetwork")?.value === "TGIF" ? "TGIF" : "BrandMeister";
    cur.push(
      entry || {
        tg: "",
        name: "",
        network: defaultNet,
        ts: 2,
        call_type: "Group",
        enabled: true,
      }
    );
    renderHotspotTalkgroupsTable(cur, { activeIndex: cur.length - 1, focusActive: true });
  }

  function syncDmrHotspotFormDefaults(reloadTable = false) {
    if ($("dmrHsZoneName") && (reloadTable || !$("dmrHsZoneName").dataset.userEdited)) {
      $("dmrHsZoneName").value = getHotspotZoneName();
    }
    if ($("dmrHsCallsign") && (reloadTable || !$("dmrHsCallsign").dataset.userEdited)) {
      $("dmrHsCallsign").value = (state.prefs.hotspotCallsign || "").trim();
    }
    if ($("dmrHsNetwork") && !$("dmrHsNetwork").dataset.userEdited) {
      $("dmrHsNetwork").value = state.prefs.hotspotNetwork || "BRANDMEISTER";
    }
    const activeZone = ($("dmrHsZoneName")?.value || "").trim() || getHotspotZoneName();
    updateHotspotZoneLabels(activeZone);
    const net = $("dmrHsNetwork")?.value || "BRANDMEISTER";
    const netLabel = net === "TGIF" ? "TGIF" : "BrandMeister";
    const dmrId =
      net === "TGIF"
        ? (state.prefs.tgifHotspotDmrId || state.prefs.hotspotDmrId || "").trim()
        : (state.prefs.bmHotspotDmrId || state.prefs.hotspotDmrId || "").trim();
    const mode = state.prefs.hotspotMode || "simplex";
    const rx = Number(state.prefs.hotspotRxFreqMhz ?? state.prefs.hotspotFreqMhz ?? 438.8);
    const tx = mode === "duplex" ? Number(state.prefs.hotspotTxFreqMhz ?? rx) : rx;
    const cc = state.prefs.hotspotColorCode ?? 1;
    const power = state.prefs.hotspotPower || "Low";
    const prefixes = state.prefs.hotspotNetworkPrefixes || {};
    const prefixSummary = Object.entries(prefixes)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
    const summaryEl = $("dmrHsConfigSummary");
    if (summaryEl) {
      const idStr = dmrId ? `ID ${dmrId}` : `No ${netLabel} ESSID`;
      const freqStr = mode === "duplex" ? `RX ${rx.toFixed(4)} / TX ${tx.toFixed(4)} MHz (Duplex)` : `${rx.toFixed(4)} MHz (Simplex → TS2)`;
      const pfxStr = prefixSummary ? ` • Prefixes: ${prefixSummary}` : "";
      summaryEl.textContent = `${idStr} • ${freqStr} • CC ${cc} • ${power}${pfxStr}`;
    }
    if (reloadTable || !$("dmrHsTgsTbody")?.dataset.loaded) {
      if ($("dmrHsTgsTbody")) $("dmrHsTgsTbody").dataset.loaded = "1";
      renderHotspotTalkgroupsTable(state.prefs.hotspotTalkgroups || []);
    }
    syncDmrHotspotKeyPill();
  }

  async function toggleDmrStudioWindow(forceOpen = null, initialTab = null) {
    const backdrop = $("dmrStudioBackdrop");
    if (!backdrop) return;
    const isOpen = !backdrop.classList.contains("hidden");
    const willOpen = forceOpen === null ? !isOpen : Boolean(forceOpen);
    if (!willOpen) {
      backdrop.classList.add("hidden");
      $("btnToggleDmrStudio")?.classList.remove("active");
      return;
    }
    await loadDmrOverrides();
    if (!state.editingDmrOverrideKey && state.dmrOverrides.length > 0) {
      populateDmrOverrideEditor(state.dmrOverrides[0]);
    } else if (!state.editingDmrOverrideKey) {
      populateDmrOverrideEditor(null);
    }
    setDmrStudioTab(initialTab || state.dmrStudioTab || "overrides");
    backdrop.classList.remove("hidden");
    $("btnToggleDmrStudio")?.classList.add("active");
  }

  async function exportDmrCpsBundleZip(formatOverride = null) {
    if (!state.activePlan) {
      toast("Assemble a plan before exporting a DMR CPS bundle", "error");
      return;
    }
    const format =
      typeof formatOverride === "string" && formatOverride.trim()
        ? formatOverride.trim()
        : $("dmrBundleFormatSelect")?.value || "RT_SYSTEMS";
    const baseName = getDefaultExportFilename(format).trim() || state.activePlan.codeplug?.name || "dmr_codeplug";
    try {
      const resp = await fetch("/api/codeplug/export-dmr-bundle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, filename: baseName, download_zip: true }),
      });
      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(text || `HTTP ${resp.status}`);
      }
      const blob = await resp.blob();
      const leafName = baseName.split(/[\\/]/).pop() || baseName;
      const cleanStem = leafName.replace(/(?:_(?:btech_cps|rt_systems|opengd77|cps))?\.(csv|zip)$/i, "") || "dmr_codeplug";
      const zipSuffix = format === "RT_SYSTEMS" ? "rt_systems" : format === "OPENGD77" ? "opengd77" : "cps";
      const zipName = `${cleanStem}_${zipSuffix}.zip`;
      if (window.desktopApi && typeof window.desktopApi.saveBinaryFile === "function") {
        const arr = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (let i = 0; i < arr.length; i += 0x8000) {
          binary += String.fromCharCode(...arr.subarray(i, i + 0x8000));
        }
        const saveRes = await window.desktopApi.saveBinaryFile(zipName, btoa(binary));
        if (saveRes && saveRes.saved) {
          toast(`Exported linked ${format} DMR CPS bundle → ${saveRes.path}`, "success");
        } else if (saveRes && saveRes.cancelled) {
          toast("DMR CPS ZIP export cancelled", "info");
        } else {
          throw new Error(saveRes?.error || "Failed to save DMR CPS ZIP bundle");
        }
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = zipName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`Exported linked ${format} DMR CPS bundle (${zipName})`, "success");
    } catch (err) {
      toast(`DMR CPS export failed: ${err.message}`, "error");
    }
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
  // Dock Engine Initialization (Levels 1+2+3 via reusable W5cdnDockEngine)
  // -------------------------------------------------------------------------
  function initDockResizers() {
    const engine = ensureDockEngine();
    if (engine) engine.init();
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
      if (!state.prefs.panel_layout?.builder?.visible) togglePanel("builder", true);
      startFreshDraftPlan(state.builderMode);
      toast("Started new draft plan");
    });
    $("btnToggleBuilder").addEventListener("click", () => togglePanel("builder"));
    $("btnToggleMap").addEventListener("click", () => togglePanel("map"));
    $("btnToggleSummary").addEventListener("click", () => togglePanel("summary"));
    $("btnToggleTemplates").addEventListener("click", () => toggleTemplatesWindow());
    $("btnToggleRadios").addEventListener("click", () => toggleRadiosWindow());
    $("btnToggleDmrStudio").addEventListener("click", () => toggleDmrStudioWindow());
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
        if (dockEngine) dockEngine.refreshSplitters();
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
        if (paneId === "targetBarBody") {
          updateTargetBarCollapsedSummary();
        }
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
    $("btnResetDockSizes")?.addEventListener("click", () => {
      const engine = ensureDockEngine();
      if (engine) engine.resetSizes();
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
        } else if (modalId === "dmrStudioBackdrop") {
          $("btnToggleDmrStudio")?.classList.remove("active");
        }
      });
    });

    // Builder Controls
    document.querySelectorAll("[data-builder-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.builderMode;
        setBuilderMode(nextMode, false);
        startFreshDraftPlan(nextMode);
      });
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
      syncBuilderSequenceToActivePlan();
    });
    $("sequenceList").addEventListener("click", (e) => {
      const rem = e.target.closest("[data-seq-remove]");
      if (!rem) return;
      state.sequenceOrder.splice(Number(rem.dataset.seqRemove), 1);
      renderSequenceList();
      syncBuilderSequenceToActivePlan();
    });
    bindDragSort($("sequenceList"), () => {
      syncSequenceFromDom();
      renderSequenceList();
      syncBuilderSequenceToActivePlan();
    });

    $("btnUseCurrentLocation").addEventListener("click", detectCurrentLocation);
    $("plannerForm").addEventListener("submit", (e) => {
      e.preventDefault();
      assemblePlan();
    });

    // Live Target Radio / Naming / Bands / Modes Controls
    $("targetRadioSelect").addEventListener("change", () => {
      syncTemplateEditorZoneLabels();
      updateCodeplugTarget(true);
    });
    $("targetNamingSelect").addEventListener("change", () => updateCodeplugTarget(false));
    $("targetBandsRow").addEventListener("change", (e) => {
      const target = e.target;
      if (target && target.dataset && target.dataset.targetBand) {
        updateCodeplugTarget(false, { kind: "band", value: target.dataset.targetBand, checked: target.checked });
      } else if (target && target.id === "chkTargetGmrsStd") {
        updateCodeplugTarget(false, { kind: "band", value: "GMRS", checked: target.checked });
      } else if (target && target.id === "chkTargetCalling") {
        updateCodeplugTarget(false);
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
    $("btnPlanReport").addEventListener("click", () => openPlanReportModal());
    $("btnTableColumnsPrefs")?.addEventListener("click", async () => {
      await openPreferencesModal("planner");
      $("prefChannelColumnsCard")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    $("btnResetChannelColumns")?.addEventListener("click", () => {
      renderPrefChannelColumnsEditor(defaultChannelTableColumns());
    });
    $("btnPlanExportCsv").addEventListener("click", exportActiveCsv);
    $("chkExportSplitByBand")?.addEventListener("change", syncExportSplitByBandUi);
    $("chkExportChirpDeviceSpecific")?.addEventListener("change", (e) => {
      state.chirpModeUserOverride = e.target.checked ? "DEVICE_SPECIFIC" : "GENERIC";
      syncExportSplitByBandUi();
    });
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
    $("btnAssignZoneSelected")?.addEventListener("click", () => openZonesBanksModal(true));
    $("btnClearSelection")?.addEventListener("click", () => {
      state.checkedSlots.clear();
      renderChannelsTable();
    });
    $("btnOpenZonesBanks")?.addEventListener("click", () => openZonesBanksModal(false));
    $("exportProgrammerSelect")?.addEventListener("change", () => {
      state.selectedExportFormat = $("exportProgrammerSelect")?.value || null;
      syncExportSplitByBandUi();
    });
    $("btnUndoDelete").addEventListener("click", undoLastChannelChange);

    // Radio-Aware Zones / Banks Organizer Modal Events
    const closeZonesBanksModal = () => $("zonesBanksModalBackdrop")?.classList.add("hidden");
    $("btnCloseZonesBanks")?.addEventListener("click", closeZonesBanksModal);
    $("btnZbDone")?.addEventListener("click", closeZonesBanksModal);
    $("zonesBanksModalBackdrop")?.addEventListener("click", (e) => {
      if (e.target === $("zonesBanksModalBackdrop")) closeZonesBanksModal();
    });
    $("zbRuleSelect")?.addEventListener("change", () => {
      $("zbCustomNameWrap")?.classList.toggle("hidden", $("zbRuleSelect").value !== "SINGLE");
    });
    $("btnZbApplyRule")?.addEventListener("click", async () => {
      const rule = $("zbRuleSelect")?.value || "BY_BAND";
      const scope = $("zbRuleScopeSelect")?.value || "all";
      const custom_name = ($("zbCustomNameInput")?.value || "").trim();
      const append = Boolean($("zbRuleAppendChk")?.checked) && rule !== "CLEAR";
      if (rule === "SINGLE" && !custom_name) {
        toast("Enter a custom Zone / Bank name first", "warning");
        $("zbCustomNameInput")?.focus();
        return;
      }
      const payload = {
        rule,
        mode: append ? "append" : "replace",
        ...(custom_name ? { custom_name } : {}),
      };
      if (scope === "selected" && state.checkedSlots.size > 0) {
        payload.slots = Array.from(state.checkedSlots);
      }
      await submitZonesBanksAssignment(payload);
    });
    $("btnZbAddManual")?.addEventListener("click", async () => {
      if (state.checkedSlots.size === 0) return;
      const zone_name = ($("zbManualNameInput")?.value || "").trim();
      if (!zone_name) {
        toast("Enter or pick a Zone / Bank name to add", "warning");
        $("zbManualNameInput")?.focus();
        return;
      }
      await submitZonesBanksAssignment({
        slots: Array.from(state.checkedSlots),
        zone_name,
        mode: "append",
      });
    });
    $("btnZbAssignManual")?.addEventListener("click", async () => {
      if (state.checkedSlots.size === 0) return;
      const zone_name = ($("zbManualNameInput")?.value || "").trim();
      if (!zone_name) {
        toast("Enter or pick a Zone / Bank name to assign", "warning");
        $("zbManualNameInput")?.focus();
        return;
      }
      await submitZonesBanksAssignment({
        slots: Array.from(state.checkedSlots),
        zone_name,
        mode: "replace",
      });
    });
    $("btnZbClearManual")?.addEventListener("click", async () => {
      if (state.checkedSlots.size === 0) return;
      await submitZonesBanksAssignment({
        slots: Array.from(state.checkedSlots),
        zone_name: "",
      });
    });
    $("btnZbUndo")?.addEventListener("click", async () => {
      await undoLastChannelChange();
      renderZonesBanksModal();
    });
    $("zbGroupsList")?.addEventListener("click", async (e) => {
      const selBtn = e.target.closest("[data-zb-select]");
      if (selBtn) {
        const name = selBtn.dataset.zbSelect;
        const grp = (state.activePlan?.zone_bank_groups || []).find((g) => g.name === name);
        if (grp) {
          state.checkedSlots = new Set(grp.slots);
          renderChannelsTable();
          toast(`Selected ${grp.slots.length} channel(s) in '${name}'`, "info");
        }
        return;
      }
      const renBtn = e.target.closest("[data-zb-rename]");
      if (renBtn) {
        const oldName = renBtn.dataset.zbRename;
        const nextName = window.prompt(`Rename '${oldName}' to:`, oldName);
        if (nextName === null) return;
        await submitZonesBanksAssignment({ rename_from: oldName, zone_name: nextName.trim() });
        return;
      }
      const clrBtn = e.target.closest("[data-zb-clear]");
      if (clrBtn) {
        const oldName = clrBtn.dataset.zbClear;
        await submitZonesBanksAssignment({ rename_from: oldName, zone_name: "" });
      }
    });

    // Channel Table Interactions (Shift+Click Multi-Select, Row Selection, Edit, Locate, Delete)
    $("channelsTbody").addEventListener("click", (e) => {
      const dmrCustBtn = e.target.closest("[data-dmr-customize-slot]");
      if (dmrCustBtn) {
        e.stopPropagation();
        openDmrProfileEditorForSlot(Number(dmrCustBtn.dataset.dmrCustomizeSlot));
        return;
      }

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
    $("editChZoneSelect")?.addEventListener("change", (e) => {
      const val = (e.target.value || "").trim();
      if (!val) return;
      addEditChZoneNames(val);
      e.target.value = "";
    });
    const commitEditChNewZoneInput = () => {
      const inp = $("editChZoneNewInput");
      if (!inp) return;
      const val = inp.value.trim();
      if (!val) return;
      addEditChZoneNames(val);
      inp.value = "";
      inp.focus();
    };
    $("btnEditChZoneAdd")?.addEventListener("click", commitEditChNewZoneInput);
    $("editChZoneNewInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitEditChNewZoneInput();
      }
    });
    $("editChZoneChips")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-zone]");
      if (!btn) return;
      const target = btn.dataset.removeZone;
      editChZoneChipsState = editChZoneChipsState.filter((z) => z !== target);
      renderEditChZonePicker();
    });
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
      // Auto-commit any typed text left in the New Zone/Bank input before saving
      const pendingZone = ($("editChZoneNewInput")?.value || "").trim();
      if (pendingZone) {
        addEditChZoneNames(pendingZone);
        $("editChZoneNewInput").value = "";
      }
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
            colorCode:
              $("editChColorCode") && $("editChMode").value === "DMR"
                ? Number($("editChColorCode").value || 0)
                : undefined,
            timeSlot:
              $("editChTimeSlot") && $("editChMode").value === "DMR"
                ? Number($("editChTimeSlot").value || 1)
                : undefined,
            dmrRepeaterId:
              $("editChDmrRepeaterId") && $("editChMode").value === "DMR"
                ? $("editChDmrRepeaterId").value.trim() || null
                : undefined,
            dmrId:
              $("editChDmrId") && $("editChMode").value === "DMR"
                ? $("editChDmrId").value.trim() || null
                : undefined,
            contact:
              $("editChContact") && $("editChMode").value === "DMR"
                ? $("editChContact").value.trim() || null
                : undefined,
            urcall: $("editChUrcall") ? $("editChUrcall").value.toUpperCase() : undefined,
            rpt1Call: $("editChRpt1") ? $("editChRpt1").value.toUpperCase() : undefined,
            rpt2Call: $("editChRpt2") ? $("editChRpt2").value.toUpperCase() : undefined,
            dvSquelch: $("editChDvSquelch") && $("editChMode").value === "DV" ? $("editChDvSquelch").value : undefined,
            dvCode: $("editChDvCode") && $("editChMode").value === "DV" ? Number($("editChDvCode").value || 0) : undefined,
            zoneName: $("editChZoneName") ? $("editChZoneName").value.trim() : undefined,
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
    $("btnReportRefresh").addEventListener("click", () => openPlanReportModal($("reportScopeSelect")?.value || state.reportScope));
    $("reportScopeSelect")?.addEventListener("change", () => openPlanReportModal($("reportScopeSelect").value));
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
      openPrintPreviewModal(state.reportView);
    });

    // Interactive Route Strip Map (Segments) Tab Controls inside Channel Listing Modal
    [
      "stripSplitModeSelect",
      "stripSegmentSelect",
      "chkStripShowBasemap",
      "chkStripShowRings",
      "stripRingColorSelect",
      "stripRingRadiusSelect",
    ].forEach((id) => {
      $(id)?.addEventListener("change", () => {
        if (id === "stripSplitModeSelect" && $("stripSegmentSelect")) {
          $("stripSegmentSelect").value = "all";
        }
        renderReportStripMap();
      });
    });
    $("btnStripSegPrev")?.addEventListener("click", () => {
      const sel = $("stripSegmentSelect");
      if (!sel) return;
      if (sel.value === "all") {
        if (sel.options.length > 1) sel.selectedIndex = 1;
      } else if (sel.selectedIndex > 1) {
        sel.selectedIndex -= 1;
      }
      renderReportStripMap();
    });
    $("btnStripSegNext")?.addEventListener("click", () => {
      const sel = $("stripSegmentSelect");
      if (!sel) return;
      if (sel.value === "all") {
        if (sel.options.length > 1) sel.selectedIndex = 1;
      } else if (sel.selectedIndex < sel.options.length - 1) {
        sel.selectedIndex += 1;
      }
      renderReportStripMap();
    });

    // Multi-Page Print Preview & PDF Export Modal Controls
    $("ppViewSelect")?.addEventListener("change", () => {
      const v = $("ppViewSelect").value;
      if ($("ppOrientationSelect")) $("ppOrientationSelect").value = v === "pocket" ? "portrait" : "landscape";
      renderPrintPreviewModal();
    });
    [
      "chkPpIncludeMap",
      "chkPpShowBasemap",
      "chkPpShowRings",
      "ppRingColorSelect",
      "ppRingRadiusSelect",
      "ppStripSplitSelect",
      "ppStripSegmentSelect",
      "ppOrientationSelect",
      "ppPageSizeSelect",
      "ppDensitySelect",
    ].forEach((id) => {
      $(id)?.addEventListener("change", () => {
        if (id === "ppStripSplitSelect" && $("ppStripSegmentSelect")) {
          $("ppStripSegmentSelect").value = "all";
        }
        renderPrintPreviewModal();
      });
    });
    $("ppZoomSelect")?.addEventListener("change", applyPrintPreviewZoom);
    window.addEventListener("resize", () => {
      if (!$("printPreviewBackdrop")?.classList.contains("hidden")) {
        applyPrintPreviewZoom();
      }
    });
    $("btnPpPrintNow")?.addEventListener("click", async () => {
      if (!activePrintDoc) renderPrintPreviewModal();
      if (!activePrintDoc) return;
      if (window.desktopApi && typeof window.desktopApi.printHtml === "function") {
        const res = await window.desktopApi.printHtml(activePrintDoc.standaloneHtml, {
          landscape: activePrintDoc.orientation === "landscape",
          pageSize: activePrintDoc.pageSize,
        });
        if (res?.ok) {
          toast("Sent formatted pages to printer", "success");
        } else if (!res?.cancelled) {
          toast(`Print failed: ${res?.error || "Unknown error"}`, "error");
        }
        return;
      }
      if (window.W5cdnPrintPreview?.applyBrowserPrintFallback) {
        window.W5cdnPrintPreview.applyBrowserPrintFallback(activePrintDoc, $("printCardContainer"));
      } else {
        window.print();
      }
    });
    $("btnPpSavePdf")?.addEventListener("click", async () => {
      if (!activePrintDoc) renderPrintPreviewModal();
      if (!activePrintDoc) return;
      const baseName =
        $("ppViewSelect")?.value === "pocket"
          ? (state.activeReport?.pocket_filename || "codeplug_pocket_card.txt").replace(/\.txt$/i, ".pdf")
          : $("ppViewSelect")?.value === "strip_map"
            ? (state.activeReport?.filename || "codeplug_channel_listing.txt").replace(/_channel_listing\.txt$|\.txt$/i, "_route_strip_map.pdf")
            : (state.activeReport?.filename || "codeplug_channel_listing.txt").replace(/\.txt$/i, ".pdf");
      if (window.desktopApi && typeof window.desktopApi.savePrintPdf === "function") {
        const res = await window.desktopApi.savePrintPdf(activePrintDoc.standaloneHtml, {
          filename: baseName,
          landscape: activePrintDoc.orientation === "landscape",
          pageSize: activePrintDoc.pageSize,
        });
        if (res?.saved) {
          toast(`Saved PDF → ${res.path}`, "success");
        } else if (!res?.cancelled) {
          toast(`PDF export failed: ${res?.error || "Unknown error"}`, "error");
        }
        return;
      }
      toast("Select 'Save as PDF' in your browser print dialog", "info");
      if (window.W5cdnPrintPreview?.applyBrowserPrintFallback) {
        window.W5cdnPrintPreview.applyBrowserPrintFallback(activePrintDoc, $("printCardContainer"));
      } else {
        window.print();
      }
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
          syncBuilderSequenceToActivePlan();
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

    $("btnTplApplyDefaultZone")?.addEventListener("click", () => {
      const val = ($("tplDefaultZone")?.value || "").trim();
      const rows = Array.from($("tplEditorTbody")?.querySelectorAll("tr.tpl-sheet-row") || []);
      let count = 0;
      for (const tr of rows) {
        const inp = tr.querySelector('[data-f="zoneName"]');
        if (inp) {
          inp.value = val;
          count += 1;
        }
      }
      toast(
        val
          ? `Applied Zone / Bank '${val}' to ${count} channel row${count === 1 ? "" : "s"}`
          : `Cleared Zone / Bank on ${count} channel row${count === 1 ? "" : "s"}`,
        "info",
      );
    });

    $("btnTplToggleSidebar")?.addEventListener("click", () => {
      const split = $("tplWindowSplit");
      const btn = $("btnTplToggleSidebar");
      if (!split || !btn) return;
      const isHidden = split.classList.toggle("sidebar-hidden");
      btn.textContent = isHidden ? "▶ Show List" : "◀ Hide List";
      btn.setAttribute("aria-expanded", isHidden ? "false" : "true");
    });

    $("btnTplAddRow").addEventListener("click", () => appendTemplateChannelRow({ focus: true }));
    $("btnTplAddRowBottom")?.addEventListener("click", () => appendTemplateChannelRow({ focus: true }));
    $("btnTplAddDmrRow")?.addEventListener("click", () => appendTemplateDmrRow());
    $("btnTplAddDmrRowBottom")?.addEventListener("click", () => appendTemplateDmrRow());

    $("tplEditorTbody").addEventListener("focusout", (e) => {
      const el = e.target;
      if (!el || el.dataset?.f !== "rxFreq") return;
      const tr = el.closest("tr.tpl-sheet-row");
      if (tr) applyAutoDuplexOffsetToTplRow(tr);
    });

    $("tplEditorTbody").addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target;
      if (!el || el.tagName === "BUTTON") return;
      if (el.tagName !== "INPUT" && el.tagName !== "SELECT") return;
      const detailRow = el.closest("tr.tpl-sheet-detail-row");
      const tr = detailRow
        ? detailRow.previousElementSibling?.classList.contains("tpl-sheet-row")
          ? detailRow.previousElementSibling
          : null
        : el.closest("tr.tpl-sheet-row");
      if (!tr) return;
      e.preventDefault();
      if (el.dataset?.f === "rxFreq") {
        applyAutoDuplexOffsetToTplRow(tr);
      }
      appendTemplateChannelRow({ afterRow: tr, focus: true });
    });
    $("tplEditorTbody").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tpl-row]");
      if (!btn) return;
      const tr = btn.closest("tr.tpl-sheet-row");
      if (!tr) return;
      const detailTr = getTplDetailRow(tr);
      const tbody = $("tplEditorTbody");
      const act = btn.dataset.tplRow;
      if (act === "del") {
        detailTr?.remove();
        tr.remove();
      } else if (act === "details") {
        if (detailTr) {
          detailTr.classList.toggle("hidden");
          syncTplRowModeUi(tr);
        }
      } else if (act === "up") {
        let prev = tr.previousElementSibling;
        while (prev && !prev.classList.contains("tpl-sheet-row")) {
          prev = prev.previousElementSibling;
        }
        if (prev) {
          tbody.insertBefore(tr, prev);
          if (detailTr) tbody.insertBefore(detailTr, prev);
          activateSheetRow(tr, { focus: false });
        }
      } else if (act === "down") {
        let next = (detailTr || tr).nextElementSibling;
        while (next && !next.classList.contains("tpl-sheet-row")) {
          next = next.nextElementSibling;
        }
        if (next) {
          const nextDetail = getTplDetailRow(next);
          const anchor = (nextDetail || next).nextElementSibling;
          tbody.insertBefore(tr, anchor);
          if (detailTr) tbody.insertBefore(detailTr, anchor);
          activateSheetRow(tr, { focus: false });
        }
      }
    });
    $("tplEditorTbody").addEventListener("change", (e) => {
      const el = e.target;
      const detailRow = el.closest("tr.tpl-sheet-detail-row");
      const tr = detailRow
        ? detailRow.previousElementSibling?.classList.contains("tpl-sheet-row")
          ? detailRow.previousElementSibling
          : null
        : el.closest("tr.tpl-sheet-row");
      if (!tr) return;
      if (el.dataset.f === "offsetDir") {
        tr.dataset.manualOffset = "true";
        const off = tr.querySelector('[data-f="offset"]');
        if (el.value === "off") {
          off.value = "0.000";
          off.readOnly = true;
        } else {
          off.readOnly = false;
          if (Number(off.value || 0) === 0) {
            const rx = Number(tr.querySelector('[data-f="rxFreq"]').value || 146.52);
            const inferred = inferStandardDuplexOffset(rx);
            off.value = (inferred.offset > 0 ? inferred.offset : rx >= 420 && rx <= 470 ? 5.0 : 0.6).toFixed(3);
          }
        }
      } else if (el.dataset.f === "offset") {
        tr.dataset.manualOffset = "true";
      } else if (el.dataset.f === "toneMode") {
        const tv = tr.querySelector('[data-f="toneVal"]');
        syncTplToneValSelect(tv, el.value, tv?.value);
      } else if (el.dataset.f === "mode") {
        syncTplRowModeUi(tr, { modeChanged: true });
      } else if (el.dataset.f === "dmrId" && detailRow) {
        const tg = el.value.trim();
        const ctEl = detailRow.querySelector('[data-f="dmrCallType"]');
        const contactEl = detailRow.querySelector('[data-f="contact"]');
        if (tg === "9990" || tg === "4000") {
          if (ctEl) ctEl.value = "Private";
          if (contactEl && !contactEl.value.trim()) {
            contactEl.value = tg === "9990" ? "Parrot" : "Disconnect";
          }
        }
      }
    });
    $("templateEditorForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      // Remove any completely empty rows before validating & saving
      const allRowEls = Array.from($("tplEditorTbody").querySelectorAll("tr.tpl-sheet-row"));
      const keptRowEls = [];
      for (const tr of allRowEls) {
        if (isTplRowEmpty(tr)) {
          getTplDetailRow(tr)?.remove();
          tr.remove();
        } else {
          keptRowEls.push(tr);
        }
      }
      if (keptRowEls.length === 0) {
        toast("Add at least one channel with a Name and RX Frequency before saving.", "warning");
        appendTemplateChannelRow({ focus: true });
        return;
      }

      const rows = [];
      for (let i = 0; i < keptRowEls.length; i += 1) {
        const tr = keptRowEls[i];
        const nameEl = tr.querySelector('[data-f="name"]');
        const rxEl = tr.querySelector('[data-f="rxFreq"]');
        const nameVal = (nameEl?.value || "").trim();
        const rxRaw = (rxEl?.value || "").trim();
        const rxNum = Number(rxRaw);
        if (!nameVal) {
          toast(`Row ${i + 1}: enter a Channel Name (or clear the row to remove it).`, "warning");
          nameEl?.focus();
          return;
        }
        if (!rxRaw || !Number.isFinite(rxNum) || rxNum <= 0) {
          toast(`Row ${i + 1} (${nameVal}): enter a valid RX Frequency in MHz.`, "warning");
          rxEl?.focus();
          return;
        }

        const detailTr = getTplDetailRow(tr);
        let extraMeta = {};
        if (tr.dataset.tplMeta) {
          try {
            extraMeta = JSON.parse(tr.dataset.tplMeta);
          } catch {
            extraMeta = {};
          }
        }
        const mode = tr.querySelector('[data-f="mode"]').value;
        const modeUp = String(mode || "FM").toUpperCase();
        const isDmr = modeUp === "DMR";
        const isDv = modeUp === "DV";
        const callsign = detailTr?.querySelector('[data-f="callsign"]')?.value.trim().toUpperCase() || "";
        const rowZoneName = (tr.querySelector('[data-f="zoneName"]')?.value || "").trim();
        const zoneName = rowZoneName || ($("tplDefaultZone")?.value || "").trim();
        const bandwidth =
          detailTr?.querySelector('[data-f="bandwidth"]')?.value || (isDmr || modeUp === "NFM" ? "12.5KHz" : "25KHz");

        const row = {
          ...extraMeta,
          name: nameVal,
          rxFreq: rxNum,
          offsetDir: tr.querySelector('[data-f="offsetDir"]').value,
          offset: Number(tr.querySelector('[data-f="offset"]').value || 0),
          mode,
          power: tr.querySelector('[data-f="power"]').value,
          bandwidth,
          toneMode: isDmr || isDv ? "None" : tr.querySelector('[data-f="toneMode"]').value,
          toneVal: isDmr || isDv ? "None" : (tr.querySelector('[data-f="toneVal"]').value || "None").trim() || "None",
          comment: tr.querySelector('[data-f="comment"]').value.trim(),
        };
        if (callsign) row.callsign = callsign;
        if (zoneName) row.zoneName = zoneName;
        if (isDmr && detailTr) {
          const rawCc = detailTr.querySelector('[data-f="colorCode"]')?.value;
          const rawTs = detailTr.querySelector('[data-f="timeSlot"]')?.value;
          const dmrId = detailTr.querySelector('[data-f="dmrId"]')?.value.trim() || "";
          const contact = detailTr.querySelector('[data-f="contact"]')?.value.trim() || "";
          const dmrCallType = detailTr.querySelector('[data-f="dmrCallType"]')?.value || "Group";
          const dmrRepeaterId = detailTr.querySelector('[data-f="dmrRepeaterId"]')?.value.trim() || "";
          const rxGroupList = detailTr.querySelector('[data-f="rxGroupList"]')?.value.trim() || "";
          row.colorCode = rawCc !== undefined && rawCc !== "" ? Number(rawCc) : 1;
          row.timeSlot = rawTs !== undefined && rawTs !== "" ? Number(rawTs) : 1;
          row.dmrCallType = dmrCallType;
          if (dmrId) row.dmrId = dmrId;
          if (contact) row.contact = contact;
          if (dmrRepeaterId) row.dmrRepeaterId = dmrRepeaterId;
          if (rxGroupList) row.rxGroupList = rxGroupList;
        } else {
          delete row.dmrNetwork;
        }
        if (isDv && detailTr) {
          const urcall = detailTr.querySelector('[data-f="urcall"]')?.value.toUpperCase() || "";
          const rpt1Call = detailTr.querySelector('[data-f="rpt1Call"]')?.value.toUpperCase() || "";
          const rpt2Call = detailTr.querySelector('[data-f="rpt2Call"]')?.value.toUpperCase() || "";
          const dvSquelch = detailTr.querySelector('[data-f="dvSquelch"]')?.value || "Off";
          const rawDvCode = detailTr.querySelector('[data-f="dvCode"]')?.value;
          if (urcall.trim()) row.urcall = urcall;
          if (rpt1Call.trim()) row.rpt1Call = rpt1Call;
          if (rpt2Call.trim()) row.rpt2Call = rpt2Call;
          row.dvSquelch = dvSquelch;
          if (rawDvCode !== undefined && rawDvCode !== "") row.dvCode = Number(rawDvCode);
        }
        rows.push(row);
      }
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
      const tbody = $("radColMapTbody");
      if (!tbody) return;
      tbody.insertAdjacentHTML("beforeend", createRadColMapRowHtml({ header: "", source: "static" }));
      updateRadColMapPreview();
      const rows = tbody.querySelectorAll("tr.rad-map-row");
      const newRow = rows[rows.length - 1] || null;
      if (newRow) activateSheetRow(newRow, { focus: true });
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
            { header: "APRS Report Type", source: "static", defaultValue: "Off", valueMap: { Digital: "Digital", Analog: "Off", Off: "Off", None: "Off" } },
            { header: "Forbid TX", source: "mode", defaultValue: "0", valueMap: { FM: "0", NFM: "0", DMR: "0", ANALOG: "0", DIGITAL: "0", AM: "1", Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "APRS Receive", source: "static", defaultValue: "0", valueMap: { Digital: "1", Analog: "0", Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Forbid Talkaround", source: "offsetDir", defaultValue: "0", valueMap: { off: "0", "+": "0", "-": "0", Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Auto Scan", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Lone Work", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Emergency Indicator", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Emergency ACK", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Analog APRS PTT Mode", source: "static", defaultValue: "0", valueMap: { Off: "0", "Start of TX": "1", "End of TX": "2", "0": "0", "1": "1", "2": "2" } },
            { header: "Digital APRS PTT Mode", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "TX Contact", source: "contact", defaultValue: "None", valueMap: { None: "None", Off: "None", "Local 9": "Local 9", TG9: "Local 9" } },
            { header: "RX Group List", source: "rxGroupList", defaultValue: "None", valueMap: { None: "None", Off: "None", "1": "Group List 1" } },
            { header: "Color Code", source: "colorCode", defaultValue: "0", valueMap: { None: "0", "0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "10": "10", "11": "11", "12": "12", "13": "13", "14": "14", "15": "15" } },
            { header: "Time Slot", source: "timeSlot", defaultValue: "Slot 1", valueMap: { "1": "Slot 1", "2": "Slot 2", "Slot 1": "Slot 1", "Slot 2": "Slot 2", TS1: "Slot 1", TS2: "Slot 2" } },
            { header: "Encryption", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Encryption ID", source: "static", defaultValue: "None", valueMap: { None: "None", Off: "None", "1": "1" } },
            { header: "APRS Report Channel", source: "static", defaultValue: "1", valueMap: { "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8" } },
            { header: "Direct Dual Mode", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Private Confirm", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "Short Data Confirm", source: "static", defaultValue: "0", valueMap: { Off: "0", On: "1", "0": "0", "1": "1" } },
            { header: "DMR ID", source: "radioId", defaultValue: "My Radio", valueMap: { None: "My Radio", Off: "My Radio", "0": "My Radio" } },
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
      if ($("radCsvLineEnding") && dm32Spec?.csvLineEnding) {
        $("radCsvLineEnding").value = dm32Spec.csvLineEnding;
      }
      const cpsTbody = $("radCpsFilesTbody");
      if (cpsTbody && dm32Spec?.dmr?.cpsFiles && Object.keys(dm32Spec.dmr.cpsFiles).length > 0) {
        cpsTbody.innerHTML = Object.entries(dm32Spec.dmr.cpsFiles)
          .map(([role, cfg]) => createRadCpsFileRowHtml(role, cfg))
          .join("");
      }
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
      else if (act === "up" && tr.previousElementSibling) {
        tbody.insertBefore(tr, tr.previousElementSibling);
        activateSheetRow(tr, { focus: false });
      } else if (act === "down" && tr.nextElementSibling) {
        tbody.insertBefore(tr.nextElementSibling, tr);
        activateSheetRow(tr, { focus: false });
      }
      updateRadColMapPreview();
    });
    $("radColMapTbody")?.addEventListener("input", updateRadColMapPreview);
    $("radColMapTbody")?.addEventListener("change", updateRadColMapPreview);
    $("radStart")?.addEventListener("input", updateRadColMapPreview);
    $("radMaxName")?.addEventListener("input", updateRadColMapPreview);

    // Multi-File CPS Bundle Editor actions inside Radio Editor
    $("btnRadCpsAddRow")?.addEventListener("click", () => {
      const tbody = $("radCpsFilesTbody");
      if (!tbody) return;
      const used = new Set(Array.from(tbody.querySelectorAll(".rc-role")).map((el) => el.value));
      const nextRole = (RAD_CPS_FILE_ROLES.find(([k]) => !used.has(k)) || ["channel"])[0];
      tbody.insertAdjacentHTML("beforeend", createRadCpsFileRowHtml(nextRole, { filename: `${nextRole}.CSV`, columns: [] }));
      const rows = tbody.querySelectorAll("tr.rad-cps-file-row");
      const newRow = rows[rows.length - 1] || null;
      if (newRow) activateSheetRow(newRow, { focus: true, focusSelector: ".rc-filename" });
    });
    $("btnRadCpsClear")?.addEventListener("click", () => {
      if ($("radCpsFilesTbody")) $("radCpsFilesTbody").innerHTML = "";
    });
    $("radCpsFilesTbody")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rc-act='del']");
      if (btn) btn.closest("tr")?.remove();
    });
    $("btnRadCpsImportCsv")?.addEventListener("click", () => $("radCpsCsvFile")?.click());
    $("radCpsCsvFile")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const firstLine = text.replace(/^\uFEFF/, "").split(/\r?\n/).find((l) => l.trim().length > 0) || "";
        const headers = parseCsvLineFields(firstLine).map((h) => h.trim()).filter(Boolean);
        if (!headers.length) throw new Error("No CSV header columns found in first row.");
        const role = guessCpsRoleFromFilename(file.name);
        const tbody = $("radCpsFilesTbody");
        if (tbody) {
          const existingRow = Array.from(tbody.querySelectorAll("tr.rad-cps-file-row")).find(
            (tr) => tr.querySelector(".rc-role")?.value === role,
          );
          if (existingRow) {
            existingRow.querySelector(".rc-filename").value = file.name;
            existingRow.querySelector(".rc-columns").value = headers.join(", ");
          } else {
            tbody.insertAdjacentHTML("beforeend", createRadCpsFileRowHtml(role, { filename: file.name, columns: headers }));
          }
        }
        toast(`Imported ${headers.length} columns for '${role}' from ${file.name}`, "success");
      } catch (err) {
        toast(`CPS CSV import failed: ${err.message}`, "error");
      }
    });

    $("radioEditorForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const savedId = $("radId").value.trim();
        const existingSpec = state.radios.find((r) => r.id === savedId) || null;
        const cpsFilesObj = readRadCpsFilesFromDom();
        const dmrPayload =
          existingSpec?.dmr?.limits || Object.keys(cpsFilesObj).length > 0
            ? {
                ...(existingSpec?.dmr?.limits ? { limits: existingSpec.dmr.limits } : {}),
                ...(Object.keys(cpsFilesObj).length > 0 ? { cpsFiles: cpsFilesObj } : {}),
              }
            : undefined;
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
            csvLineEnding: $("radCsvLineEnding") ? $("radCsvLineEnding").value : "AUTO",
            supportedBands: $("radBands").value.split(",").map((s) => s.trim()).filter(Boolean),
            supportedModes: $("radModes").value.split(",").map((s) => s.trim()).filter(Boolean),
            allowDots: $("radAllowDots").checked,
            allowSpaces: $("radAllowSpaces").checked,
            columnMappings: readRadColMapFromDom(),
            ...(dmrPayload ? { dmr: dmrPayload } : {}),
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
            autoExpandDmr: $("prefAutoExpandDmr") ? Boolean($("prefAutoExpandDmr").checked) : undefined,
            autoIncludeHotspot: $("prefAutoIncludeHotspot") ? Boolean($("prefAutoIncludeHotspot").checked) : undefined,
            dmrOverridesFile: $("prefDmrOverridesFile") ? $("prefDmrOverridesFile").value.trim() : undefined,
            dmrZoneStrategy: $("prefDmrZoneStrategy") ? $("prefDmrZoneStrategy").value : undefined,
            dmrDefaultZoneName: $("prefDmrDefaultZone") ? $("prefDmrDefaultZone").value.trim() : undefined,
            dmrZoneNameTemplate: $("prefDmrZoneTemplate") ? $("prefDmrZoneTemplate").value.trim() : undefined,
            bmHotspotDmrId: $("prefBmDmrId") ? $("prefBmDmrId").value.trim() : undefined,
            tgifHotspotDmrId: $("prefTgifDmrId") ? $("prefTgifDmrId").value.trim() : undefined,
            hotspotZoneName: $("prefHotspotZoneName") ? $("prefHotspotZoneName").value.trim() : undefined,
            hotspotCallsign: $("prefHotspotCallsign") ? $("prefHotspotCallsign").value.trim().toUpperCase() : undefined,
            hotspotNetwork: $("prefHotspotNetwork") ? $("prefHotspotNetwork").value : undefined,
            hotspotMode: $("prefHotspotMode") ? $("prefHotspotMode").value : undefined,
            hotspotPower: $("prefHotspotPower") ? $("prefHotspotPower").value : undefined,
            hotspotRxFreqMhz: $("prefHotspotFreq") ? Number($("prefHotspotFreq").value) : undefined,
            hotspotFreqMhz: $("prefHotspotFreq") ? Number($("prefHotspotFreq").value) : undefined,
            hotspotTxFreqMhz: $("prefHotspotTxFreq") ? Number($("prefHotspotTxFreq").value) : undefined,
            hotspotColorCode: $("prefHotspotCc") ? Number($("prefHotspotCc").value) : undefined,
            hotspotNetworkPrefixes: $("prefHotspotPrefixes") ? parseNetworkPrefixesStr($("prefHotspotPrefixes").value) : undefined,
            defaultDstarUrcall: $("prefDstarUrcall") ? $("prefDstarUrcall").value.toUpperCase() : undefined,
            defaultDstarRpt2Mode: $("prefDstarRpt2Mode") ? $("prefDstarRpt2Mode").value : undefined,
            defaultDstarDigitalSquelch: $("prefDstarDigitalSquelch") ? $("prefDstarDigitalSquelch").value : undefined,
            defaultDstarDvCode: $("prefDstarDvCode") ? Number($("prefDstarDvCode").value || 0) : undefined,
            defaultDstarPresets: $("prefDefaultDstarPresets") ? $("prefDefaultDstarPresets").value : undefined,
            defaultExportsDir: $("prefDefaultExportsDir") ? $("prefDefaultExportsDir").value.trim() : undefined,
            csvLineEnding: $("prefCsvLineEnding") ? $("prefCsvLineEnding").value : undefined,
            chirpExportMode: $("prefChirpExportMode") ? $("prefChirpExportMode").value : undefined,
            cacheDir: $("prefCacheDir") ? $("prefCacheDir").value.trim() : undefined,
            channelTableColumns: $("prefChannelColumnsList") ? readPrefChannelColumnsFromDom() : undefined,
            updateCheckIntervalHours: $("prefUpdateCheckInterval") ? Number($("prefUpdateCheckInterval").value) : undefined,
            webPort: Number($("prefWebPort").value) || 8000,
            repeaterBookApiKey: $("prefRbKey").value.trim() || null,
            repeaterBookUserAgent: $("prefRbUserAgent") ? $("prefRbUserAgent").value.trim() : "",
            clearRepeaterBookApiKey: $("prefClearRbKey").checked,
            radioIdUsername: $("prefRadioIdUser").value.trim(),
            radioIdApiKey: $("prefRadioIdKey").value.trim() || null,
            clearRadioIdApiKey: $("prefClearRadioIdKey").checked,
            brandMeisterApiKey: $("prefBmKey").value.trim() || null,
            clearBrandMeisterApiKey: $("prefClearBmKey").checked,
            tgifApiKey: $("prefTgifKey").value.trim() || null,
            clearTgifApiKey: $("prefClearTgifKey").checked,
            qrzUsername: $("prefQrzUser").value.trim(),
            qrzPassword: $("prefQrzPass").value.trim() || null,
            clearQrzPassword: $("prefClearQrzPass").checked,
          }),
        });
        state.chirpModeUserOverride = null;
        applySavedPrefs(res.preferences);
        if ($("dmrHsZoneName")) delete $("dmrHsZoneName").dataset.userEdited;
        if ($("dmrHsCallsign")) delete $("dmrHsCallsign").dataset.userEdited;
        updateHotspotZoneLabels();
        renderSequenceList();
        renderTemplatePicker();
        state.cachedStates = res.cached_states || [];
        $("prefsModalBackdrop").classList.add("hidden");
        if (!$("dmrStudioBackdrop")?.classList.contains("hidden")) {
          syncDmrHotspotFormDefaults(true);
        }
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
    $("btnServiceNoticeCloseTop")?.addEventListener("click", dismissServiceNoticeDialog);
    $("btnServiceNoticeContinue")?.addEventListener("click", () => {
      const diag = lastServiceNoticeState.diagnostic;
      if (diag?.serviceId) state.skippedServices.add(diag.serviceId);
      dismissServiceNoticeDialog();
      toast(
        diag?.continueFallbackNote || `Continuing without ${diag?.serviceName || "remote service"}`,
        "info",
      );
    });
    $("btnServiceNoticeRetry")?.addEventListener("click", () => {
      const retryFn = lastServiceNoticeState.onRetry;
      dismissServiceNoticeDialog();
      if (typeof retryFn === "function") {
        void retryFn();
      }
    });
    $("btnServiceNoticeReport")?.addEventListener("click", () => {
      void openGitHubBugReport({
        title: `Service Connectivity: ${lastServiceNoticeState.message.split(/\r?\n/)[0].slice(0, 64)}`,
        error: lastServiceNoticeState.message,
        context: lastServiceNoticeState.context,
        details: {
          ...(lastServiceNoticeState.details || {}),
          ...(lastServiceNoticeState.diagnostic
            ? {
                diagnosisCategory: lastServiceNoticeState.diagnostic.category,
                targetStatus: lastServiceNoticeState.diagnostic.targetStatus,
                internetReachable: lastServiceNoticeState.diagnostic.internetReachable,
                probeUrl: lastServiceNoticeState.diagnostic.probeUrl,
              }
            : {}),
        },
      });
    });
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
              details: lastErrorDialogState.details || undefined,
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
        details: lastErrorDialogState.details || undefined,
      });
    });
    $("btnHelpReportBug")?.addEventListener("click", () => {
      void openGitHubBugReport({ context: "Reported from Help dialog" });
    });

    $("btnTestRbKey")?.addEventListener("click", testRepeaterBookKey);
    $("btnTestRadioId")?.addEventListener("click", testRadioIdCredentials);
    $("btnTestBm")?.addEventListener("click", testBrandMeisterKey);
    $("btnTestTgif")?.addEventListener("click", testTgifKey);
    $("btnTestQrz").addEventListener("click", testQrzCredentials);
    $("lookupSourcePill")?.addEventListener("click", () => openPreferencesModal("qrz"));
    const markQrzUnverified = () => renderQrzStatusPill("unverified");
    $("prefQrzUser")?.addEventListener("input", markQrzUnverified);
    $("prefQrzPass")?.addEventListener("input", markQrzUnverified);
    $("prefClearQrzPass")?.addEventListener("change", markQrzUnverified);
    const markRbUnverified = () => renderVerificationPill("rbStatusPill", "unverified");
    $("prefRbKey")?.addEventListener("input", markRbUnverified);
    $("prefRbUserAgent")?.addEventListener("input", markRbUnverified);
    $("prefClearRbKey")?.addEventListener("change", markRbUnverified);
    const markRidUnverified = () => renderVerificationPill("radioIdStatusPill", "unverified");
    $("prefRadioIdUser")?.addEventListener("input", markRidUnverified);
    $("prefRadioIdKey")?.addEventListener("input", markRidUnverified);
    $("prefClearRadioIdKey")?.addEventListener("change", markRidUnverified);
    const markBmUnverified = () => renderVerificationPill("bmStatusPill", "unverified");
    $("prefBmDmrId")?.addEventListener("input", markBmUnverified);
    $("prefBmKey")?.addEventListener("input", markBmUnverified);
    $("prefClearBmKey")?.addEventListener("change", markBmUnverified);
    const markTgifUnverified = () => renderVerificationPill("tgifStatusPill", "unverified");
    $("prefTgifDmrId")?.addEventListener("input", markTgifUnverified);
    $("prefTgifKey")?.addEventListener("input", markTgifUnverified);
    $("prefClearTgifKey")?.addEventListener("change", markTgifUnverified);
    $("prefHotspotMode")?.addEventListener("change", () => {
      const isSimplex = $("prefHotspotMode").value === "simplex";
      if ($("prefHotspotTxFreq")) {
        $("prefHotspotTxFreq").disabled = isSimplex;
        if (isSimplex && $("prefHotspotFreq")) $("prefHotspotTxFreq").value = $("prefHotspotFreq").value;
      }
    });
    $("prefHotspotFreq")?.addEventListener("input", () => {
      if ($("prefHotspotMode")?.value === "simplex" && $("prefHotspotTxFreq")) {
        $("prefHotspotTxFreq").value = $("prefHotspotFreq").value;
      }
    });
    window.addEventListener("focus", async () => {
      if (!$("prefsModalBackdrop")?.classList.contains("hidden")) return;
      try {
        const res = await api("/api/preferences");
        if (res?.preferences) applySavedPrefs(res.preferences);
      } catch {
        // ignore transient focus refresh errors
      }
    });
    $("btnBrowseExportsDir")?.addEventListener("click", async () => {
      if (!window.desktopApi || typeof window.desktopApi.selectDirectory !== "function") return;
      const res = await window.desktopApi.selectDirectory({
        title: "Select Default CSV Export Archive Folder",
        defaultPath: $("prefDefaultExportsDir")?.value.trim() || undefined,
      });
      if (res && res.selected && res.path && $("prefDefaultExportsDir")) {
        $("prefDefaultExportsDir").value = res.path;
      }
    });
    $("btnBrowseCacheDir")?.addEventListener("click", async () => {
      if (!window.desktopApi || typeof window.desktopApi.selectDirectory !== "function") return;
      const res = await window.desktopApi.selectDirectory({
        title: "Select API Cache Root Directory",
        defaultPath: $("prefCacheDir")?.value.trim() || state.prefs.effectiveCacheDir || undefined,
      });
      if (res && res.selected && res.path && $("prefCacheDir")) {
        $("prefCacheDir").value = res.path;
      }
    });
    $("btnRefreshProviderCaches")?.addEventListener("click", () => {
      refreshProviderCacheStatus();
    });
    $("btnSyncRadioIdCache")?.addEventListener("click", async () => {
      const btn = $("btnSyncRadioIdCache");
      if (btn) btn.disabled = true;
      try {
        const res = await api("/api/dmr/sync-users", {
          method: "POST",
          body: JSON.stringify({ forceRefresh: false }),
        });
        const dl = (res.downloaded || []).length;
        const sk = (res.skippedFresh || []).length;
        const errs = (res.errors || []).length;
        toast(
          `RadioID cache sync: ${dl} downloaded, ${sk} already fresh${errs ? `, ${errs} error(s)` : ""}`,
          errs && !dl && !sk ? "warning" : "success",
        );
        await refreshProviderCacheStatus();
      } catch (err) {
        toast(`RadioID sync failed: ${err.message}`, "error");
      } finally {
        if (btn) btn.disabled = false;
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
        if (res.dmr_overrides_file) state.dmrOverridesPath = res.dmr_overrides_file;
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

    // DMR Studio Window Interactions (Overrides Manager, Resolution/CPS & Hotspot Sync)
    document.querySelectorAll("[data-dmr-tab]").forEach((btn) => {
      btn.addEventListener("click", () => setDmrStudioTab(btn.dataset.dmrTab));
    });
    $("dmrOverridesSearch")?.addEventListener("input", renderDmrOverridesList);
    $("btnDmrNewOverride")?.addEventListener("click", () => {
      populateDmrOverrideEditor(null);
      $("dmrOvCallsign")?.focus();
    });
    $("btnDmrResetOverrideEditor")?.addEventListener("click", () => {
      populateDmrOverrideEditor(null);
      $("dmrOvCallsign")?.focus();
    });
    $("btnDmrAddTgRow")?.addEventListener("click", () => addDmrTalkgroupRow(null, { activate: true }));
    $("dmrOvTgsTbody")?.addEventListener("click", (e) => {
      const delBtn = e.target.closest("[data-dmr-tg-del]");
      if (!delBtn) return;
      delBtn.closest("tr")?.remove();
    });
    $("dmrOverridesList")?.addEventListener("click", async (e) => {
      const card = e.target.closest("[data-dmr-ov-key]");
      if (!card) return;
      const key = card.dataset.dmrOvKey;
      const act = e.target.closest("[data-dmr-ov-action]")?.dataset.dmrOvAction || "edit";
      const found = state.dmrOverrides.find((o) => o.key === key);
      if (act === "edit" && found) {
        populateDmrOverrideEditor(found);
      } else if (act === "delete") {
        try {
          const res = await api(`/api/dmr/overrides/${encodeURIComponent(key)}`, { method: "DELETE" });
          state.dmrOverrides = res.overrides || [];
          if (state.editingDmrOverrideKey === key) populateDmrOverrideEditor(state.dmrOverrides[0] || null);
          else renderDmrOverridesList();
          toast("Deleted DMR override", "success");
        } catch (err) {
          toast(`Delete failed: ${err.message}`, "error");
        }
      }
    });
    $("dmrOverrideForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const rows = Array.from($("dmrOvTgsTbody").querySelectorAll("tr"));
      const talkgroups = rows.map((tr) => {
        const netVal = tr.querySelector('[data-dmr-tg-field="network"]')?.value.trim() || "";
        return {
          tg: Number(tr.querySelector('[data-dmr-tg-field="tg"]').value),
          name: tr.querySelector('[data-dmr-tg-field="name"]').value.trim(),
          ...(netVal ? { network: netVal } : {}),
          ts: Number(tr.querySelector('[data-dmr-tg-field="ts"]').value),
          static: Boolean(tr.querySelector('[data-dmr-tg-field="static"]').checked),
          call_type: tr.querySelector('[data-dmr-tg-field="call_type"]').value,
        };
      });
      if (talkgroups.length === 0) {
        toast("Add at least one talkgroup row before saving", "error");
        return;
      }
      const entry = {
        id: $("dmrOvId").value.trim() || undefined,
        callsign: $("dmrOvCallsign").value.trim().toUpperCase(),
        output_freq: Number($("dmrOvFreq").value),
        offset: Number($("dmrOvOffset").value || 0),
        color_code: Number($("dmrOvCc").value || 1),
        network: $("dmrOvNetwork").value.trim() || "Local",
        zone_name: $("dmrOvZoneName")?.value.trim() || undefined,
        notes: $("dmrOvNotes").value.trim() || undefined,
        talkgroups,
      };
      try {
        const res = await api("/api/dmr/overrides", {
          method: "POST",
          body: JSON.stringify({
            originalKey: $("dmrOvOriginalKey").value.trim() || undefined,
            entry,
            apply_to_plan: true,
          }),
        });
        state.dmrOverrides = res.overrides || [];
        state.dmrOverridesPath = res.file_path || state.dmrOverridesPath;
        const savedMatch =
          state.dmrOverrides.find((o) => (entry.id && o.id === entry.id) || o.callsign === entry.callsign) || null;
        populateDmrOverrideEditor(savedMatch);
        if (res.applied_to_plan && res.active_plan) {
          state.dmrArtifacts = res.dmr_artifacts || res.active_plan.dmr_artifacts || null;
          renderActivePlan(res.active_plan);
          renderDmrArtifactsView();
        }
        toast(res.message || "Saved DMR profile", "success");
      } catch (err) {
        toast(`Failed to save DMR override: ${err.message}`, "error");
      }
    });
    $("btnDmrExportYaml")?.addEventListener("click", async () => {
      try {
        const resp = await fetch("/api/dmr/overrides/export");
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const yamlText = await resp.text();
        await downloadTextFile("dmr_overrides.yaml", yamlText, "application/x-yaml;charset=utf-8");
        toast("Exported dmr_overrides.yaml", "success");
      } catch (err) {
        toast(`Export failed: ${err.message}`, "error");
      }
    });
    $("btnDmrImportYaml")?.addEventListener("click", () => $("dmrImportYamlFile")?.click());
    $("dmrImportYamlFile")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const yaml_text = await file.text();
        const res = await api("/api/dmr/overrides/import", {
          method: "POST",
          body: JSON.stringify({ yaml_text, filename: file.name, mode: "merge" }),
        });
        state.dmrOverrides = res.overrides || [];
        populateDmrOverrideEditor(state.dmrOverrides[0] || null);
        toast(res.message || "Imported DMR overrides YAML", "success");
      } catch (err) {
        toast(`Import failed: ${err.message}`, "error");
      }
    });
    $("btnDmrResolvePlan")?.addEventListener("click", expandDmrTalkgroups);
    $("btnDmrExportBundleZip")?.addEventListener("click", exportDmrCpsBundleZip);
    $("dmrUnverifiedList")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-dmr-create-override]");
      if (!btn) return;
      openDmrProfileEditorForResolution(btn.dataset.dmrCreateOverride);
    });
    $("dmrFallbackRepeaterList")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-dmr-create-override]");
      if (!btn) return;
      openDmrProfileEditorForResolution(btn.dataset.dmrCreateOverride);
    });
    $("planNoticesWrap")?.addEventListener("click", (e) => {
      const dismissBtn = e.target.closest("[data-notice-dismiss]");
      if (dismissBtn) {
        const banner = dismissBtn.closest(".notice-banner");
        const idx = Number(dismissBtn.dataset.noticeDismiss);
        if (state.activePlan && Array.isArray(state.activePlan.notices) && Number.isInteger(idx)) {
          state.activePlan.notices = state.activePlan.notices.filter((_, i) => i !== idx);
        }
        banner?.remove();
        const wrap = $("planNoticesWrap");
        if (wrap) {
          const remaining = Array.from(wrap.querySelectorAll(".notice-banner"));
          if (!remaining.length) {
            wrap.classList.add("hidden");
          } else {
            remaining.forEach((el, newIdx) => {
              el.dataset.noticeIdx = String(newIdx);
              const closeEl = el.querySelector("[data-notice-dismiss]");
              if (closeEl) closeEl.dataset.noticeDismiss = String(newIdx);
            });
          }
        }
        return;
      }
      const btn = e.target.closest("[data-notice-action]");
      if (!btn) return;
      if (btn.dataset.noticeAction === "dmr_fallback_guide") {
        openDmrFallbackDialog();
      }
    });
    const closeDmrFallbackModal = () => $("dmrFallbackModalBackdrop")?.classList.add("hidden");
    $("btnCloseDmrFallbackModal")?.addEventListener("click", closeDmrFallbackModal);
    $("btnDmrFallbackGotIt")?.addEventListener("click", closeDmrFallbackModal);
    $("dmrFallbackModalBackdrop")?.addEventListener("click", (e) => {
      if (e.target === $("dmrFallbackModalBackdrop")) closeDmrFallbackModal();
    });
    $("btnDmrFallbackOpenStudio")?.addEventListener("click", () => {
      closeDmrFallbackModal();
      toggleDmrStudioWindow(true, "artifacts");
    });
    const openHotspotPrefsFromDmrStudio = () => {
      toggleDmrStudioWindow(false);
      openPreferencesModal("dmr");
    };
    $("btnDmrOpenHotspotPrefs")?.addEventListener("click", openHotspotPrefsFromDmrStudio);
    $("btnDmrHotspotEditPrefsFooter")?.addEventListener("click", openHotspotPrefsFromDmrStudio);
    $("dmrHsNetwork")?.addEventListener("change", () => {
      $("dmrHsNetwork").dataset.userEdited = "1";
      syncDmrHotspotFormDefaults(false);
    });
    $("btnDmrHsAddRow")?.addEventListener("click", () => appendHotspotTalkgroupRow());
    $("btnDmrHsAddRowBottom")?.addEventListener("click", () => appendHotspotTalkgroupRow());
    $("dmrHsSortSelect")?.addEventListener("change", (e) => {
      const mode = e.target.value;
      if (!mode) return;
      sortHotspotTalkgroups(mode);
      e.target.value = "";
    });

    // Active-row highlighting across all spreadsheet-style editors
    for (const id of ["tplEditorTbody", "dmrHsTgsTbody", "dmrOvTgsTbody", "radColMapTbody", "radCpsFilesTbody"]) {
      bindSheetRowSelection($(id));
    }
    $("btnDmrHsAddEssentials")?.addEventListener("click", () => {
      const cur = readHotspotTalkgroupsFromDom();
      const existingKeys = new Set(cur.map((t) => `${t.tg}|${(t.network || "").toLowerCase()}|${t.call_type}`));
      let added = 0;
      for (const ess of HOTSPOT_ESSENTIAL_TGS) {
        const k = `${ess.tg}|${ess.network.toLowerCase()}|${ess.call_type}`;
        if (!existingKeys.has(k)) {
          cur.push({ ...ess });
          existingKeys.add(k);
          added += 1;
        }
      }
      renderHotspotTalkgroupsTable(cur);
      toast(added > 0 ? `Added ${added} essential hotspot talkgroup(s)` : "All essential talkgroups are already in your list", "info");
    });
    $("btnDmrHsToggleBulk")?.addEventListener("click", () => {
      const wrap = $("dmrHsBulkWrap");
      if (!wrap) return;
      wrap.classList.toggle("hidden");
      if (!wrap.classList.contains("hidden")) $("dmrHsBulkInput")?.focus();
    });
    $("btnDmrHsBulkCancel")?.addEventListener("click", () => {
      $("dmrHsBulkWrap")?.classList.add("hidden");
    });
    $("btnDmrHsBulkApply")?.addEventListener("click", async () => {
      const bulkText = ($("dmrHsBulkInput")?.value || "").trim();
      if (!bulkText) {
        toast("Paste at least one talkgroup line first", "warning");
        return;
      }
      try {
        // First persist current unsaved edits so bulk append merges cleanly
        const currentRows = readHotspotTalkgroupsFromDom();
        await api("/api/dmr/hotspot-talkgroups/save", {
          method: "POST",
          body: JSON.stringify({ talkgroups: currentRows }),
        });
        const defaultNet = $("dmrHsNetwork")?.value === "TGIF" ? "TGIF" : "BrandMeister";
        const res = await api("/api/dmr/hotspot-talkgroups/save", {
          method: "POST",
          body: JSON.stringify({ bulk_text: bulkText, default_network: defaultNet }),
        });
        if (res.preferences) state.prefs = { ...state.prefs, ...res.preferences };
        renderHotspotTalkgroupsTable(res.hotspotTalkgroups || []);
        $("dmrHsBulkInput").value = "";
        $("dmrHsBulkWrap")?.classList.add("hidden");
        toast(res.message || "Added talkgroups from bulk paste", "success");
      } catch (err) {
        toast(`Bulk paste failed: ${err.message}`, "error", err);
      }
    });
    $("prefHotspotZoneName")?.addEventListener("input", () => {
      const z = ($("prefHotspotZoneName")?.value || "").trim() || "My Hotspot";
      if ($("prefAutoIncludeHotspotZoneCode")) $("prefAutoIncludeHotspotZoneCode").textContent = z;
    });
    $("dmrHsZoneName")?.addEventListener("input", () => {
      if ($("dmrHsZoneName")) $("dmrHsZoneName").dataset.userEdited = "1";
      updateHotspotZoneLabels($("dmrHsZoneName")?.value || "");
    });
    $("dmrHsCallsign")?.addEventListener("input", () => {
      if ($("dmrHsCallsign")) $("dmrHsCallsign").dataset.userEdited = "1";
    });
    $("btnDmrHsSaveList")?.addEventListener("click", async () => {
      const rows = readHotspotTalkgroupsFromDom();
      const hotspotZoneName = ($("dmrHsZoneName")?.value || "").trim();
      const hotspotCallsign = ($("dmrHsCallsign")?.value || "").trim().toUpperCase();
      try {
        const res = await api("/api/dmr/hotspot-talkgroups/save", {
          method: "POST",
          body: JSON.stringify({
            talkgroups: rows,
            hotspotZoneName,
            hotspotCallsign,
          }),
        });
        if (res.preferences) state.prefs = { ...state.prefs, ...res.preferences };
        if ($("dmrHsZoneName")) delete $("dmrHsZoneName").dataset.userEdited;
        if ($("dmrHsCallsign")) delete $("dmrHsCallsign").dataset.userEdited;
        syncDmrHotspotFormDefaults(false);
        renderSequenceList();
        renderTemplatePicker();
        renderHotspotTalkgroupsTable(res.hotspotTalkgroups || []);
        toast(res.message || "Saved hotspot talkgroup list", "success");
      } catch (err) {
        toast(`Save failed: ${err.message}`, "error", err);
      }
    });
    $("btnDmrHsImportNetwork")?.addEventListener("click", async () => {
      const btn = $("btnDmrHsImportNetwork");
      const prev = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Pulling...";
      try {
        const res = await api("/api/dmr/hotspot-talkgroups/import", {
          method: "POST",
          body: JSON.stringify({
            network: $("dmrHsNetwork")?.value || "BRANDMEISTER",
            current_talkgroups: readHotspotTalkgroupsFromDom(),
          }),
        });
        if (res.preferences) state.prefs = { ...state.prefs, ...res.preferences };
        renderHotspotTalkgroupsTable(res.hotspotTalkgroups || []);
        toast(res.message || "Imported static talkgroups", "success");
      } catch (err) {
        toast(`Import failed: ${err.message}`, "error", err);
      } finally {
        btn.disabled = false;
        btn.textContent = prev;
      }
    });
    const runHotspotBuilderBuild = async (standalone) => {
      const rows = readHotspotTalkgroupsFromDom();
      if (rows.filter((r) => r.enabled !== false).length === 0) {
        toast("Add and enable at least one talkgroup first", "warning");
        return;
      }
      const btn = standalone ? $("btnDmrHsBuildStandalone") : $("btnDmrHsBuildApply");
      const prev = btn?.textContent || "";
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Building...";
      }
      try {
        const hotspotZoneName = ($("dmrHsZoneName")?.value || "").trim();
        const hotspotCallsign = ($("dmrHsCallsign")?.value || "").trim().toUpperCase();
        const res = await withAppBusy(
          `Building ${hotspotZoneName || getHotspotZoneName()}…`,
          () =>
            api("/api/dmr/hotspot-talkgroups/build", {
              method: "POST",
              body: JSON.stringify({
                talkgroups: rows,
                standalone: Boolean(standalone),
                radio_id: $("targetRadioSelect")?.value || undefined,
                hotspotZoneName,
                hotspotCallsign,
              }),
            }),
          {
            detail: "Compiling hotspot talkgroups, prefixes & RX groups…",
            showChannelOverlay: true,
          },
        );
        if (res.preferences) state.prefs = { ...state.prefs, ...res.preferences };
        if ($("dmrHsZoneName")) delete $("dmrHsZoneName").dataset.userEdited;
        if ($("dmrHsCallsign")) delete $("dmrHsCallsign").dataset.userEdited;
        if (Array.isArray(res.hotspotTalkgroups)) renderHotspotTalkgroupsTable(res.hotspotTalkgroups);
        state.dmrArtifacts = res.dmr_artifacts || state.dmrArtifacts;
        renderActivePlan(res);
        renderDmrArtifactsView();
        syncDmrHotspotFormDefaults(false);
        renderSequenceList();
        renderTemplatePicker();
        if (res.hotspot_build) {
          $("dmrHotspotResultCard")?.classList.remove("hidden");
          const csNote = res.hotspot_build.callsign ? ` • Callsign ${res.hotspot_build.callsign}` : "";
          $("dmrHotspotResultSummary").textContent = `Built ${res.hotspot_build.channel_count} talkgroup(s) across ${(res.hotspot_build.networks || []).join(", ")} @ ${Number(res.hotspot_build.rx_freq_mhz).toFixed(4)} MHz (${res.hotspot_build.mode}, CC ${res.hotspot_build.color_code}, ${res.hotspot_build.power}${csNote}) -> Zone "${res.hotspot_build.zone_name}"`;
        }
        toast(res.message || `Built ${getHotspotZoneName()} zone`, "success");
      } catch (err) {
        toast(`Hotspot build failed: ${err.message}`, "error", err);
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = prev;
        }
        updateHotspotZoneLabels();
      }
    };
    $("btnDmrHsBuildApply")?.addEventListener("click", () => runHotspotBuilderBuild(false));
    $("btnDmrHsBuildStandalone")?.addEventListener("click", () => runHotspotBuilderBuild(true));
    $("dmrHotspotForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submitBtn = $("btnDmrSyncHotspot");
      const prev = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = "Syncing...";
      try {
        const hotspotZoneName = ($("dmrHsZoneName")?.value || "").trim();
        const hotspotCallsign = ($("dmrHsCallsign")?.value || "").trim().toUpperCase();
        const res = await withAppBusy(
          `Syncing ${hotspotZoneName || getHotspotZoneName()}…`,
          () =>
            api("/api/dmr/sync-hotspot", {
              method: "POST",
              body: JSON.stringify({
                network: $("dmrHsNetwork").value,
                use_fallback_if_empty: Boolean($("dmrHsUseFallback")?.checked),
                append: Boolean($("dmrHsAppend")?.checked),
                hotspotZoneName,
                hotspotCallsign,
              }),
            }),
          {
            detail: "Fetching live static talkgroups from DMR network…",
            showChannelOverlay: true,
          },
        );
        if (res.preferences) state.prefs = { ...state.prefs, ...res.preferences };
        if ($("dmrHsZoneName")) delete $("dmrHsZoneName").dataset.userEdited;
        if ($("dmrHsCallsign")) delete $("dmrHsCallsign").dataset.userEdited;
        state.dmrArtifacts = res.dmr_artifacts || state.dmrArtifacts;
        renderActivePlan(res);
        renderDmrArtifactsView();
        syncDmrHotspotFormDefaults(false);
        renderSequenceList();
        renderTemplatePicker();
        if (res.hotspot_sync) {
          $("dmrHotspotResultCard").classList.remove("hidden");
          const csNote = res.hotspot_sync.callsign ? `, Callsign ${res.hotspot_sync.callsign}` : "";
          $("dmrHotspotResultSummary").textContent = `${res.hotspot_sync.network} Hotspot ${res.hotspot_sync.hotspot_dmr_id} (${res.hotspot_sync.mode}, ${res.hotspot_sync.power}${csNote}) -> Zone "${res.hotspot_sync.zone_name}" (${res.hotspot_sync.channel_count} channel(s))`;
        }
        toast(res.message || `Hotspot synced to ${getHotspotZoneName()} zone`, "success");
      } catch (err) {
        toast(`Hotspot sync failed: ${err.message}`, "error", err);
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = prev;
        updateHotspotZoneLabels();
      }
    });

    // Notify local desktop/browser server when tab closes
    window.addEventListener("pagehide", () => {
      if (navigator.sendBeacon) {
        navigator.sendBeacon("/api/client/unload");
      }
    });

    // Backdrop click-to-close on non-form info modals
    ["panelsModalBackdrop", "printPreviewBackdrop", "planReportBackdrop", "nwsAlertsBackdrop", "shortcutsBackdrop"].forEach((id) => {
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
        if (lower === "d") { e.preventDefault(); toggleDmrStudioWindow(); return; }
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
  window.handleServiceFailure = handleServiceFailure;

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------
  async function boot() {
    bindEvents();
    initDockResizers();
    initChannelColumnResizers();
    updateClocks();
    setInterval(updateClocks, 1000);
    renderWaypointsList();

    try {
      await refreshSuiteAppSwitcher();
      const cfg = await api("/api/config");
      state.appVersion = cfg.version || "0.8.17";
      state.installMode = cfg.install_mode || "source";
      state.configDir = cfg.config_dir || "";
      if ($("rpVersionPill")) $("rpVersionPill").textContent = `v${state.appVersion}`;
      state.radios = cfg.radios || [];
      state.templates = cfg.templates || [];
      state.cachedStates = cfg.cached_states || [];
      if (Array.isArray(cfg.cir_export_fields) && cfg.cir_export_fields.length) {
        state.cirExportFields = cfg.cir_export_fields;
      }
      if (cfg.dmr_overrides_file) state.dmrOverridesPath = cfg.dmr_overrides_file;
      if (cfg.preferences) applySavedPrefs(cfg.preferences);
      renderTemplatesPanel();
      renderRadiosPanel();
      setBuilderMode("ROUTE_CORRIDOR", true);
      if (cfg.active_plan && cfg.active_plan.active) {
        renderActivePlan(cfg.active_plan);
      } else {
        ensureLeafletMap();
      }
      if (getUpdateCheckIntervalHours() > 0) {
        checkAppUpdates(true);
      } else {
        schedulePeriodicUpdateChecks();
      }
    } catch (err) {
      toast(`Startup error: ${err.message}`, "error");
    }
  }

  boot();
})();
