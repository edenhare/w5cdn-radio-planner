/**
 * @file src/electron/main/paths.ts — Module src/electron/main/paths.ts for the W5CDN Amateur Radio Desktop Suite.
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
/**
 * Unified W5CDN Desktop Suite & RadioPlanner Path Resolver.
 *
 * Mirrors the W5CDN Suite layout shared across Net-Logger, NTS, and RadioPlanner:
 * - Windows: %APPDATA%\W5CDN\RadioPlanner  +  %APPDATA%\W5CDN\shared
 * - Linux/macOS: ~/.config/W5CDN/RadioPlanner  +  ~/.config/W5CDN/shared
 * - Explicit overrides: RADIOPLANNER_HOME, W5CDN_SUITE_DIR
 * - Legacy fallback: preserves ~/.config/radioplanner if it already has preferences.yaml
 *   and the unified W5CDN/RadioPlanner directory has not yet been initialized.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseConfigText } from "w5cdn-suite-core";

/**
 * Gets w5cdn suite root.
 */
export function getW5cdnSuiteRoot(): string {
  const override = process.env.W5CDN_SUITE_DIR?.trim();
  if (override) {
    return path.resolve(override);
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "W5CDN");
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(xdgConfig, "W5CDN");
}

/**
 * Gets shared suite dir.
 */
export function getSharedSuiteDir(): string {
  return path.join(getW5cdnSuiteRoot(), "shared");
}

/**
 * Gets shared config file.
 */
export function getSharedConfigFile(): string {
  return path.join(getSharedSuiteDir(), "config.txt");
}

/**
 * Gets config dir.
 */
export function getConfigDir(): string {
  const override = process.env.RADIOPLANNER_HOME?.trim();
  if (override) {
    return path.resolve(override);
  }
  const suiteOverride = process.env.W5CDN_SUITE_DIR?.trim();
  const unified = path.join(getW5cdnSuiteRoot(), "RadioPlanner");
  if (suiteOverride) {
    return unified;
  }
  const legacy = path.join(os.homedir(), ".config", "radioplanner");
  if (!fs.existsSync(path.join(unified, "preferences.yaml")) && fs.existsSync(path.join(legacy, "preferences.yaml"))) {
    return legacy;
  }
  return unified;
}

/**
 * Gets preferences file.
 * @param baseDir — base dir input parameter.
 */
export function getPreferencesFile(baseDir = getConfigDir()): string {
  return path.join(baseDir, "preferences.yaml");
}

/**
 * Gets tokens file.
 * @param baseDir — base dir input parameter.
 */
export function getTokensFile(baseDir = getConfigDir()): string {
  return path.join(baseDir, "tokens");
}

/**
 * Gets user radios dir.
 * @param baseDir — base dir input parameter.
 */
export function getUserRadiosDir(baseDir = getConfigDir()): string {
  return path.join(baseDir, "radios");
}

/**
 * Gets user templates dir.
 * @param baseDir — base dir input parameter.
 */
export function getUserTemplatesDir(baseDir = getConfigDir()): string {
  return path.join(baseDir, "templates");
}

/**
 * Gets user recipes dir.
 * @param baseDir — base dir input parameter.
 */
export function getUserRecipesDir(baseDir = getConfigDir()): string {
  return path.join(baseDir, "recipes");
}

/**
 * Gets cache dir.
 * @param baseDir — base dir input parameter.
 */
export function getCacheDir(baseDir = getConfigDir()): string {
  return path.join(baseDir, "cache");
}

/**
 * Gets session file.
 * @param baseDir — base dir input parameter.
 */
export function getSessionFile(baseDir = getConfigDir()): string {
  return path.join(baseDir, "session.json");
}

/**
 * Gets exports dir.
 */
export function getExportsDir(): string {
  return path.join(process.cwd(), "exports");
}

/**
 * Ensures config directories.
 * @param baseDir — base dir input parameter.
 */
export function ensureConfigDirectories(baseDir = getConfigDir()): string {
  const dirs = [
    baseDir,
    getUserRadiosDir(baseDir),
    getUserTemplatesDir(baseDir),
    getUserRecipesDir(baseDir),
    getCacheDir(baseDir),
  ];
  for (const d of dirs) {
    fs.mkdirSync(d, { recursive: true });
  }
  if (!process.env.RADIOPLANNER_HOME) {
    const shared = getSharedSuiteDir();
    fs.mkdirSync(shared, { recursive: true });
  }
  return baseDir;
}

/**
 * Resolve bundled read-only resources directory (works in dev tsx/vitest, compiled dist/, and packaged ASAR).
 */
export function resolveResourcesDir(): string {
  const candidates = [
    path.resolve(__dirname, "..", "resources"),
    path.resolve(__dirname, "..", "..", "resources"),
    path.resolve(process.cwd(), "dist", "resources"),
    path.resolve(process.cwd(), "src", "electron", "resources"),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return cand;
    }
  }
  return candidates[candidates.length - 1];
}

/**
 * Resolve bundled static UI directory (supports both PR 1 src/web/static and PR 2 src/static + dist/static).
 */
export function resolveStaticDir(): string {
  const candidates = [
    path.resolve(__dirname, "..", "static"),
    path.resolve(__dirname, "..", "..", "static"),
    path.resolve(process.cwd(), "dist", "static"),
    path.resolve(process.cwd(), "src", "static"),
    path.resolve(process.cwd(), "src", "web", "static"),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(path.join(cand, "index.html"))) {
      return cand;
    }
  }
  return candidates[0];
}

/**
 * Read simple KEY=VALUE entries from W5CDN\shared\config.txt (shared with Net-Logger & NTS).
 */
export function readSharedSuiteConfig(): Record<string, string> {
  const filePath = getSharedConfigFile();
  if (!fs.existsSync(filePath)) return {};
  try {
    return parseConfigText(fs.readFileSync(filePath, "utf-8"));
  } catch {
    return {};
  }
}
