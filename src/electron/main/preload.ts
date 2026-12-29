/**
 * @file src/electron/main/preload.ts — Context-isolated Electron preload bridge exposing native file dialogs and external URL handlers.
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
 * Context-isolated Electron Preload Bridge for W5CDN RadioPlanner.
 */

import { contextBridge, ipcRenderer } from "electron";

/**
 * Data contract and TypeScript shape for save file result.
 */
interface SaveFileResult {
  saved: boolean;
  path?: string;
  cancelled?: boolean;
  error?: string;
}

interface SaveMultipleFilesResult {
  saved: boolean;
  dir?: string;
  paths?: string[];
  cancelled?: boolean;
  error?: string;
}

interface SelectDirectoryResult {
  selected: boolean;
  path?: string;
  cancelled?: boolean;
  error?: string;
}

const desktopApi = {
  isElectron: true,
  platform: process.platform,
  saveTextFile: (filename: string, content: string): Promise<SaveFileResult> =>
    ipcRenderer.invoke("desktop:saveTextFile", filename, content),
  saveBinaryFile: (filename: string, base64Content: string): Promise<SaveFileResult> =>
    ipcRenderer.invoke("desktop:saveBinaryFile", filename, base64Content),
  saveTextFilesToFolder: (
    files: Array<{ filename: string; content: string }>,
    defaultDir?: string,
  ): Promise<SaveMultipleFilesResult> =>
    ipcRenderer.invoke("desktop:saveTextFilesToFolder", files, defaultDir),
  selectDirectory: (opts?: { title?: string; defaultPath?: string }): Promise<SelectDirectoryResult> =>
    ipcRenderer.invoke("desktop:selectDirectory", opts),
  openDataFolder: (): Promise<{ ok: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke("desktop:openDataFolder"),
  getAppInfo: (): Promise<{ version: string; configDir: string; platform: string }> =>
    ipcRenderer.invoke("desktop:getAppInfo"),
  printHtml: (
    html: string,
    opts?: { landscape?: boolean; pageSize?: "Letter" | "A4" },
  ): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> =>
    ipcRenderer.invoke("desktop:printHtml", html, opts),
  savePrintPdf: (
    html: string,
    opts?: { filename?: string; landscape?: boolean; pageSize?: "Letter" | "A4" },
  ): Promise<SaveFileResult> => ipcRenderer.invoke("desktop:savePrintPdf", html, opts),
};

contextBridge.exposeInMainWorld("desktopApi", desktopApi);
