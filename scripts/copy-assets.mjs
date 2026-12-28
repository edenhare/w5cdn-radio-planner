/**
 * @file scripts/copy-assets.mjs — Build, packaging, or maintenance automation script (copy-assets.mjs).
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

/**
 * Handles copy dir recursive.
 * @param src — src input parameter.
 * @param dest — dest input parameter.
 */
function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

const staticCandidates = [path.resolve("src", "static"), path.resolve("src", "web", "static")];
const staticSrc = staticCandidates.find((p) => fs.existsSync(p));
if (!staticSrc) throw new Error("Could not find static UI directory");
const staticDest = path.resolve("dist", "static");
fs.rmSync(staticDest, { recursive: true, force: true });
copyDirRecursive(staticSrc, staticDest);

const resSrc = path.resolve("src", "electron", "resources");
const resDest = path.resolve("dist", "resources");
if (fs.existsSync(resSrc)) {
  fs.rmSync(resDest, { recursive: true, force: true });
  copyDirRecursive(resSrc, resDest);
}
