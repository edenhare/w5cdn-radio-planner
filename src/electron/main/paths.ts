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

const SHARED_FILES = [
  "config.txt",
  "qrz-credentials.json",
  "digital-routing.json",
  "operators-cache.json",
  "installed-apps.json",
];

const RP_USER_FILES = ["preferences.yaml", "tokens", "session.json", "deleted_templates.json"];
const RP_USER_DIRS = ["recipes", "radios", "templates", "exports"];

function copyJsonFilesIfMissing(srcDir: string, destDir: string): void {
  if (!fs.existsSync(srcDir)) return;
  try {
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".json")) continue;
      copyFileIfMissing(path.join(srcDir, entry.name), path.join(destDir, entry.name));
    }
  } catch {
    // non-fatal
  }
}

function copyFileIfMissing(src: string, dest: string): boolean {
  if (!fs.existsSync(src) || fs.existsSync(dest)) return false;
  try {
    if (!fs.statSync(src).isFile()) return false;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    return true;
  } catch {
    return false;
  }
}

function copyDirRecursiveIfMissing(srcDir: string, destDir: string): void {
  if (!fs.existsSync(srcDir)) return;
  try {
    fs.mkdirSync(destDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      if (entry.isDirectory()) {
        copyDirRecursiveIfMissing(srcPath, destPath);
      } else if (entry.isFile()) {
        copyFileIfMissing(srcPath, destPath);
      }
    }
  } catch {
    // non-fatal
  }
}

/**
 * Gets unified W5CDN/data root.
 */
export function getW5cdnDataRoot(): string {
  return path.join(getW5cdnSuiteRoot(), "data");
}

/**
 * Gets Electron runtime cache directory for RadioPlanner (separated from W5CDN/data).
 */
export function getRadioPlannerCacheDir(): string {
  return path.join(getW5cdnSuiteRoot(), "cache", "RadioPlanner");
}

/**
 * Gets shared suite dir (W5CDN/data/shared).
 */
export function getSharedSuiteDir(): string {
  return path.join(getW5cdnDataRoot(), "shared");
}

/**
 * Gets shared config file.
 */
export function getSharedConfigFile(): string {
  return path.join(getSharedSuiteDir(), "config.txt");
}

/**
 * Non-destructively migrates legacy RadioPlanner user files & W5CDN/shared into W5CDN/data.
 */
export function migrateLegacyRadioPlannerData(suiteRoot = getW5cdnSuiteRoot()): void {
  const dataRoot = path.join(suiteRoot, "data");
  const targetRpDir = path.join(dataRoot, "radioplanner");
  const targetSharedDir = path.join(dataRoot, "shared");
  const legacySharedDir = path.join(suiteRoot, "shared");

  if (fs.existsSync(legacySharedDir)) {
    fs.mkdirSync(targetSharedDir, { recursive: true });
    for (const fname of SHARED_FILES) {
      copyFileIfMissing(path.join(legacySharedDir, fname), path.join(targetSharedDir, fname));
    }
    copyDirRecursiveIfMissing(path.join(legacySharedDir, "radiograms"), path.join(targetSharedDir, "radiograms"));
    copyDirRecursiveIfMissing(path.join(legacySharedDir, "outbox"), path.join(targetSharedDir, "outbox"));
  }

  const legacyRpCandidates = [path.join(suiteRoot, "RadioPlanner")];
  if (!process.env.W5CDN_SUITE_DIR?.trim()) {
    legacyRpCandidates.push(path.join(os.homedir(), ".config", "radioplanner"));
  }
  for (const cand of legacyRpCandidates) {
    if (!fs.existsSync(cand)) continue;
    let hasAnyUserFile = false;
    for (const f of RP_USER_FILES) {
      if (fs.existsSync(path.join(cand, f))) {
        hasAnyUserFile = true;
        break;
      }
    }
    if (!hasAnyUserFile) {
      for (const d of RP_USER_DIRS) {
        if (fs.existsSync(path.join(cand, d))) {
          hasAnyUserFile = true;
          break;
        }
      }
    }
    if (!hasAnyUserFile) continue;
    fs.mkdirSync(targetRpDir, { recursive: true });
    for (const f of RP_USER_FILES) {
      copyFileIfMissing(path.join(cand, f), path.join(targetRpDir, f));
    }
    for (const d of RP_USER_DIRS) {
      copyDirRecursiveIfMissing(path.join(cand, d), path.join(targetRpDir, d));
    }
    copyJsonFilesIfMissing(path.join(cand, "cache"), path.join(targetRpDir, "cache"));
  }
}

/**
 * Gets config dir (W5CDN/data/radioplanner, or RADIOPLANNER_HOME override).
 */
export function getConfigDir(): string {
  const override = process.env.RADIOPLANNER_HOME?.trim();
  if (override) {
    return path.resolve(override);
  }
  const suiteRoot = getW5cdnSuiteRoot();
  migrateLegacyRadioPlannerData(suiteRoot);
  return path.join(suiteRoot, "data", "radioplanner");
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
 * Resolves the user-maintained DMR repeater overrides YAML file path.
 * Relative paths resolve safely inside `baseDir`; explicit absolute paths are respected.
 * @param baseDir — base dir input parameter.
 * @param configuredPath — optional filename or absolute path from DMR preferences.
 */
export function getDmrOverridesFile(baseDir = getConfigDir(), configuredPath?: string | null): string {
  const cleaned = String(configuredPath ?? "").trim();
  if (!cleaned) {
    return path.join(baseDir, "dmr_overrides.yaml");
  }
  if (path.isAbsolute(cleaned)) {
    return path.resolve(cleaned);
  }
  const normalizedRel = cleaned.replace(/^[\\/]+/, "");
  const resolved = path.resolve(baseDir, normalizedRel);
  const baseAbs = path.resolve(baseDir);
  if (resolved === baseAbs || !resolved.startsWith(baseAbs + path.sep)) {
    return path.join(baseAbs, "dmr_overrides.yaml");
  }
  return resolved;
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

export const CACHE_APP_NAME = "w5cdn-radio-planner";
export type CacheSourceName = "radioid" | "brandmeister" | "repeaterbook";

/**
 * Resolves the OS-native user cache directory equivalent to
 * `platformdirs.user_cache_path("w5cdn-radio-planner", appauthor=False)`:
 * - Windows: `%LOCALAPPDATA%\w5cdn-radio-planner\Cache`
 * - macOS:   `~/Library/Caches/w5cdn-radio-planner`
 * - Linux:   `$XDG_CACHE_HOME/w5cdn-radio-planner` or `~/.cache/w5cdn-radio-planner`
 */
export function getPlatformUserCacheDir(
  appName = CACHE_APP_NAME,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (platform === "win32") {
    const localAppData = (env.LOCALAPPDATA || "").trim() || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, appName, "Cache");
  }
  if (platform === "darwin") {
    return path.join(os.homedir(), "Library", "Caches", appName);
  }
  const xdgCache = (env.XDG_CACHE_HOME || "").trim() || path.join(os.homedir(), ".cache");
  return path.join(xdgCache, appName);
}

/**
 * Gets root cache directory with override precedence:
 *   1. `RADIO_PLANNER_CACHE_DIR` environment variable
 *   2. `cacheDir` / `cache_dir` preference setting
 *   3. Isolated `baseDir/cache` when running against a non-default test/custom workspace
 *   4. OS-native user cache path (`%LOCALAPPDATA%\w5cdn-radio-planner\Cache` / `~/.cache/w5cdn-radio-planner`)
 */
export function getCacheDir(baseDir?: string, configuredCacheDir?: string | null): string {
  const envOverride = process.env.RADIO_PLANNER_CACHE_DIR?.trim();
  if (envOverride) {
    return path.resolve(envOverride);
  }
  const prefOverride = (configuredCacheDir || "").trim();
  if (prefOverride) {
    return path.resolve(prefOverride);
  }
  if (baseDir) {
    const defaultCfg = path.resolve(getConfigDir());
    if (process.env.RADIOPLANNER_HOME?.trim() || path.resolve(baseDir) !== defaultCfg) {
      return path.join(path.resolve(baseDir), "cache");
    }
  }
  return getPlatformUserCacheDir(CACHE_APP_NAME);
}

/**
 * Resolves a per-source cache subdirectory (`radioid`, `brandmeister`, or `repeaterbook`)
 * under the effective cache root and optionally ensures it exists on disk.
 */
export function getSourceCacheDir(
  source: CacheSourceName,
  baseDir?: string,
  configuredCacheDir?: string | null,
  ensureExists = true,
): string {
  const dir = path.join(getCacheDir(baseDir, configuredCacheDir), source);
  if (ensureExists) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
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
export function ensureConfigDirectories(baseDir = getConfigDir(), configuredCacheDir?: string | null): string {
  const cacheRoot = getCacheDir(baseDir, configuredCacheDir);
  const dirs = [
    baseDir,
    getUserRadiosDir(baseDir),
    getUserTemplatesDir(baseDir),
    getUserRecipesDir(baseDir),
    cacheRoot,
    path.join(cacheRoot, "radioid"),
    path.join(cacheRoot, "brandmeister"),
    path.join(cacheRoot, "repeaterbook"),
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
