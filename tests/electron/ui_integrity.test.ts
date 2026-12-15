/**
 * @file tests/electron/ui_integrity.test.ts — Automated test suite (ui_integrity.test.ts).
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
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { resolveStaticDir } from "../../src/electron/main/paths";

describe("UI Integrity & Offline Assets", () => {
  const staticDir = resolveStaticDir();

  it("contains index.html, styles.css, app.js, and vendored offline Leaflet", () => {
    expect(fs.existsSync(path.join(staticDir, "index.html"))).toBe(true);
    expect(fs.existsSync(path.join(staticDir, "styles.css"))).toBe(true);
    expect(fs.existsSync(path.join(staticDir, "app.js"))).toBe(true);
    expect(fs.existsSync(path.join(staticDir, "vendor", "leaflet", "leaflet.js"))).toBe(true);
    expect(fs.existsSync(path.join(staticDir, "vendor", "leaflet", "leaflet.css"))).toBe(true);
  });

  it("parses app.js cleanly with zero syntax errors and exposes hand-edit YAML hooks", () => {
    const js = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");
    expect(() => new vm.Script(js, { filename: "app.js" })).not.toThrow();

    expect(js).toContain("window.desktopApi");
    expect(js).toContain("/api/radios/import");
    expect(js).toContain("/api/workspace/reload");
    expect(js).toContain("/api/plan/save-as-template");
    expect(js).toContain("/save-as-template");
  });

  it("includes all 9 W5CDN Suite cockpit themes and required hand-edit UI controls in index.html", () => {
    const html = fs.readFileSync(path.join(staticDir, "index.html"), "utf-8");
    const script = fs.readFileSync(path.join(staticDir, "app.js"), "utf-8");

    const ids = new Set<string>();
    const dupes: string[] = [];
    for (const m of html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)) {
      if (ids.has(m[1])) dupes.push(m[1]);
      ids.add(m[1]);
    }
    expect(dupes).toEqual([]);

    const dynamicIds = new Set<string>();
    for (const m of script.matchAll(/\.id\s*=\s*["']([A-Za-z0-9_-]+)["']/g)) {
      dynamicIds.add(m[1]);
    }
    for (const m of script.matchAll(/id="([A-Za-z0-9_-]+)"/g)) {
      dynamicIds.add(m[1]);
    }

    const missing: string[] = [];
    for (const m of script.matchAll(/(?:\$|getElementById)\(\s*["']([A-Za-z0-9_-]+)["']\s*\)(?!\s*\?\.)/g)) {
      if (!ids.has(m[1]) && !dynamicIds.has(m[1])) missing.push(m[1]);
    }
    expect([...new Set(missing)]).toEqual([]);

    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/(?:href|src)\s*=\s*["']\s*javascript:/i);
    expect(script).not.toMatch(/\beval\s*\(/);
    expect(script).not.toMatch(/\bnew\s+Function\s*\(/);
    expect(script).not.toMatch(/\bdocument\.write\s*\(/);

    const requiredIds = [
      "rpVersionPill",
      "lookupSourcePill",
      "qrzStatusPill",
      "btnUpdateBanner",
      "suiteAppSwitcher",
      "btnImportRadioYaml",
      "radioImportYamlFile",
      "btnOpenConfigFolder",
      "btnReloadConfigs",
      "configDirPath",
      "plannerForm",
      "targetRadioSelect",
      "targetModesRow",
      "memoryChannelPill",
      "chkExportSplitByBand",
      "btnPlanExpandDstar",
      "prefDstarUrcall",
      "prefDstarRpt2Mode",
      "prefDstarDigitalSquelch",
      "prefDstarDvCode",
      "prefDefaultDstarPresets",
      "editChDvSquelch",
      "editChDstarPresetChips",
      "btnPlanSaveTemplate",
      "saveRecipeAsTemplateBackdrop",
      "saveRecipeAsTemplateForm",
      "saveTplScopePrimary",
      "saveTplScopeAll",
      "channelsTbody",
      "planLeafletMap",
    ];
    for (const id of requiredIds) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('id="operatorCallBadge"');
    expect(html).not.toContain('id="apiStatusPill"');
    expect(html).not.toContain('id="updateModePill"');
    expect(html).toContain('class="prefs-nav"');
    expect(html).toContain('id="prefTabDmr"');
    expect(html).toContain('id="prefTabDstar"');
    expect(html).toContain('id="templateEditorBackdrop"');
    expect(html).toContain('id="radioEditorBackdrop"');
    expect(html).not.toContain('id="panelTemplates"');
    expect(html).not.toContain('id="panelRadios"');
    expect(html).not.toContain('id="vfoCluster"');
    expect(html).not.toContain('id="btnTopAssemble"');
    expect(html).not.toContain('id="btnOpenPanels"');

    const topbarMatch = /<header class="topbar">([\s\S]*?)<\/header>/i.exec(html);
    expect(topbarMatch).not.toBeNull();
    expect(topbarMatch![1]).not.toContain("suiteAppSwitcher");
    expect(topbarMatch![1]).not.toContain("suite-switcher");

    const navRailMatch = /<nav class="nav-rail"[\s\S]*?<\/nav>/i.exec(html);
    expect(navRailMatch).not.toBeNull();
    const switcherIdx = navRailMatch![0].indexOf('id="suiteAppSwitcher"');
    const helpIdx = navRailMatch![0].indexOf('id="btnShortcuts"');
    expect(switcherIdx).toBeGreaterThan(-1);
    expect(helpIdx).toBeGreaterThan(switcherIdx);

    const css = fs.readFileSync(path.join(staticDir, "styles.css"), "utf-8");
    for (const theme of [
      "shack-dark",
      "night-red",
      "amber-crt",
      "forest-eoc",
      "daylight",
      "paper-warm",
      "eoc-light",
      "sky-breeze",
      "high-contrast",
    ]) {
      expect(css).toContain(theme);
    }
  });

  it("allows OSM and CARTO Leaflet map tile hosts in Electron desktop CSP", () => {
    const mainTs = fs.readFileSync(path.resolve(staticDir, "..", "electron", "main", "main.ts"), "utf-8");
    expect(mainTs).toContain("https://tile.openstreetmap.org");
    expect(mainTs).toContain("https://*.basemaps.cartocdn.com");
  });

  it("ensures Linux launcher scripts exist and use LF line endings", () => {
    const rootDir = path.resolve(staticDir, "..", "..");
    for (const rel of ["start.sh", "scripts/install_linux_desktop.sh"]) {
      const p = path.join(rootDir, rel);
      expect(fs.existsSync(p), `Missing ${rel}`).toBe(true);
      const raw = fs.readFileSync(p, "utf-8");
      expect(raw.includes("\r\n"), `${rel} contains CRLF`).toBe(false);
    }
  });
});
