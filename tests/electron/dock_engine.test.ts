/**
 * @file tests/electron/dock_engine.test.ts — Automated tests for the suite-portable 5-zone dock engine & persistence.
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
import { DEFAULT_PANEL_LAYOUT, sanitizePanelLayout } from "../../src/electron/shared/types";

interface DockEngineGlobal {
  VALID_DOCK_POSITIONS: string[];
  sanitizeLayout: (raw: unknown, defaults: Record<string, unknown>) => Record<string, unknown>;
  toPersistPayload: (clean: Record<string, unknown>, defaults: Record<string, unknown>) => Record<string, unknown>;
  create: (opts: Record<string, unknown>) => Record<string, unknown>;
}

function loadDockEngineInSandbox(): DockEngineGlobal {
  const staticDir = resolveStaticDir();
  const code = fs.readFileSync(path.join(staticDir, "dockEngine.js"), "utf-8");
  const sandbox: Record<string, unknown> = { window: {} };
  sandbox.window = sandbox;
  vm.runInNewContext(code, sandbox, { filename: "dockEngine.js" });
  return sandbox.W5cdnDockEngine as DockEngineGlobal;
}

describe("W5CDN Suite 5-Zone Dock Engine (Levels 1+2+3)", () => {
  it("loads standalone dockEngine.js with 1:1 sanitization parity against shared types.ts", () => {
    const engineMod = loadDockEngineInSandbox();
    expect(engineMod).toBeDefined();
    expect(engineMod.VALID_DOCK_POSITIONS).toEqual(["left", "right", "top", "bottom"]);

    const inputs = [
      undefined,
      {},
      { builder: { visible: false, position: "top" } },
      {
        builder: { visible: true, position: "INVALID_POS", order: -5, sizeRatio: 0.01 },
        map: { visible: true, position: "bottom", order: 120, sizeRatio: 2.4567 },
        summary: { visible: false, position: "left", order: 1.6, sizeRatio: 99 },
        footer: { visible: false },
        zoneSizes: { left: 50, right: 1500, top: 220.4, bottom: 999 },
      },
    ];

    for (const sample of inputs) {
      expect(engineMod.sanitizeLayout(sample, DEFAULT_PANEL_LAYOUT)).toEqual(sanitizePanelLayout(sample));
    }
  });

  it("produces explicit null-reset persistence payloads and stays app-agnostic for other W5CDN Suite apps", () => {
    const engineMod = loadDockEngineInSandbox();

    // Simulate another suite app (e.g. w5cdn-net-logger) with completely different panel IDs
    const netLoggerDefaults = {
      checkinForm: { visible: true, position: "left" },
      netRoster: { visible: true, position: "right" },
      bandMonitor: { visible: false, position: "bottom" },
      footer: { visible: true },
    };

    const sanitized = engineMod.sanitizeLayout(
      {
        checkinForm: { visible: true, position: "left", order: 0 },
        netRoster: { visible: true, position: "top", order: 1, sizeRatio: 1.8 },
        bandMonitor: { visible: true, position: "top", order: 0, sizeRatio: 1.2 },
        zoneSizes: { left: 320, top: 260 },
      },
      netLoggerDefaults,
    );

    expect(sanitized).toEqual({
      checkinForm: { visible: true, position: "left", order: 0 },
      netRoster: { visible: true, position: "top", order: 1, sizeRatio: 1.8 },
      bandMonitor: { visible: true, position: "top", order: 0, sizeRatio: 1.2 },
      footer: { visible: true },
      zoneSizes: { left: 320, top: 260 },
    });

    // When resetting back to defaults (no zoneSizes, no order/sizeRatio), payload nulls them explicitly
    const cleanDefault = engineMod.sanitizeLayout(netLoggerDefaults, netLoggerDefaults);
    const payload = engineMod.toPersistPayload(cleanDefault, netLoggerDefaults);
    expect(payload).toEqual({
      checkinForm: { visible: true, position: "left", order: null, sizeRatio: null },
      netRoster: { visible: true, position: "right", order: null, sizeRatio: null },
      bandMonitor: { visible: false, position: "bottom", order: null, sizeRatio: null },
      footer: { visible: true },
      zoneSizes: null,
    });
  });

  it("persists zoneSizes, panel order, and sizeRatio to preferences.yaml across full workspace reloads and preserves them on partial updates", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rp_dock_persist_"));
    try {
      const ws1 = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router1 = new ApiRouter(ws1, "0.8.6");

      // 1. Save full dock layout with custom zone sizes, reordered panels, and split ratios
      const saveRes = await router1.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          panelLayout: {
            builder: { visible: true, position: "left", order: 0, sizeRatio: null },
            map: { visible: true, position: "bottom", order: 1, sizeRatio: 1.65 },
            summary: { visible: true, position: "bottom", order: 0, sizeRatio: 0.85 },
            footer: { visible: false },
            zoneSizes: { left: 360, bottom: 245 },
          },
        }),
      });
      expect(saveRes.status).toBe(200);

      // 2. Partial update (toggle builder visibility only) must preserve zoneSizes & sibling ratios/orders
      const partialRes = await router1.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          panelLayout: {
            builder: { visible: false },
          },
        }),
      });
      expect(partialRes.status).toBe(200);

      // 3. Reload a brand-new WebWorkspace from disk (simulating app restart)
      const ws2 = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      const router2 = new ApiRouter(ws2, "0.8.6");
      const cfgRes = await router2.handle({
        method: "GET",
        pathname: "/api/config",
        query: new URLSearchParams(),
      });
      expect(cfgRes.status).toBe(200);
      const cfgBody = JSON.parse(String(cfgRes.body)) as { preferences: { panel_layout: Record<string, unknown> } };
      expect(cfgBody.preferences.panel_layout).toEqual({
        builder: { visible: false, position: "left", order: 0 },
        map: { visible: true, position: "bottom", order: 1, sizeRatio: 1.65 },
        summary: { visible: true, position: "bottom", order: 0, sizeRatio: 0.85 },
        footer: { visible: false },
        zoneSizes: { left: 360, bottom: 245 },
      });

      // 4. Explicit reset clears zoneSizes and optional panel fields on disk too
      const resetRes = await router2.handle({
        method: "PUT",
        pathname: "/api/preferences",
        query: new URLSearchParams(),
        bodyText: JSON.stringify({
          panelLayout: {
            builder: { visible: true, position: "left", order: null, sizeRatio: null },
            map: { visible: true, position: "right", order: null, sizeRatio: null },
            summary: { visible: true, position: "right", order: null, sizeRatio: null },
            footer: { visible: true },
            zoneSizes: null,
          },
        }),
      });
      expect(resetRes.status).toBe(200);

      const ws3 = new WebWorkspace({ baseDir: tmpDir, loadPersistedSession: false, offlineOnly: true });
      expect(ws3.prefsMgr.preferences.panelLayout).toEqual(DEFAULT_PANEL_LAYOUT);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
