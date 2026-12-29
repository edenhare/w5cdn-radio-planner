/**
 * @file src/electron/main/main.ts — Electron main-process entry point, custom app:// protocol handler, single-instance lock, and window lifecycle.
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
 * Electron Main Process Entrypoint for W5CDN RadioPlanner.
 *
 * - Serves the SPA offline via privileged custom protocol `app://local/`
 * - Routes all `/api/*` requests directly in-process via ApiRouter (zero localhost server)
 * - Unifies userData under `%APPDATA%\W5CDN\RadioPlanner` (or legacy `~/.config/radioplanner`)
 * - Provides native OS Save dialogs, Open Config Folder, right-click spellcheck/clipboard menu
 * - Supports live end-to-end smoke verification via `RADIOPLANNER_SMOKE_TEST=1`
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, screen, session, shell } from "electron";
import {
  SUITE_DESKTOP_CSP,
  appendSuiteDiagnosticLog,
  cleanupUpdateStaging,
  isTrustedDesktopIpcSender,
  loadSuiteWindowState,
  saveSuiteWindowState,
} from "w5cdn-suite-core";
import { safeChildPath, sanitizeFilename, sanitizeHttpUrl } from "../shared/sanitize";
import { getConfigDir, getRadioPlannerCacheDir, resolveStaticDir } from "./paths";
import { ApiRouter } from "./router";
import { WebWorkspace } from "./workspace";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".yaml": "application/x-yaml; charset=utf-8",
};

const RADIOPLANNER_DESKTOP_CSP = SUITE_DESKTOP_CSP.includes("https://*.tile.openstreetmap.org")
  ? SUITE_DESKTOP_CSP.replace(
      "https://*.tile.openstreetmap.org",
      "blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com",
    )
  : SUITE_DESKTOP_CSP;

// Must be called before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

// Separate Electron's Chromium runtime cache from user data in W5CDN/data/radioplanner
const resolvedConfigDir = getConfigDir();
if (app.isPackaged || process.env.W5CDN_SUITE_DIR) {
  const cacheDir = process.env.RADIOPLANNER_HOME ? resolvedConfigDir : getRadioPlannerCacheDir();
  fs.mkdirSync(cacheDir, { recursive: true });
  app.setPath("userData", cacheDir);
} else if (process.env.RADIOPLANNER_HOME) {
  app.setPath("userData", resolvedConfigDir);
}

let mainWindow: BrowserWindow | null = null;
let workspace: WebWorkspace | null = null;
let router: ApiRouter | null = null;

/**
 * Registers protocol handler.
 * @param apiRouter — API router input parameter.
 * @param staticDir — static dir input parameter.
 */
function registerProtocolHandler(apiRouter: ApiRouter, staticDir: string): void {
  const resolvedStatic = path.resolve(staticDir);
  const staticAssetCache = new Map<string, { body: Buffer; contentType: string }>();

  protocol.handle("app", async (request) => {
    const reqUrl = new URL(request.url);
    const pathname = reqUrl.pathname;

    if (pathname.startsWith("/api/")) {
      let bodyBuffer: Buffer | undefined;
      let bodyText: string | undefined;
      if (request.method !== "GET" && request.method !== "HEAD") {
        const arrBuf = await request.arrayBuffer();
        bodyBuffer = Buffer.from(arrBuf);
        bodyText = bodyBuffer.toString("utf-8");
      }
      const res = await apiRouter.handle({
        method: request.method,
        pathname,
        query: reqUrl.searchParams,
        bodyBuffer,
        bodyText,
      });
      const responseBody = Buffer.isBuffer(res.body) ? new Uint8Array(res.body) : res.body;
      return new Response(responseBody, {
        status: res.status,
        headers: {
          ...res.headers,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": RADIOPLANNER_DESKTOP_CSP,
        },
      });
    }

    let relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    if (relPath.startsWith("static/")) {
      relPath = relPath.slice("static/".length);
    }
    if (relPath === "favicon.ico") {
      relPath = fs.existsSync(path.join(resolvedStatic, "icon.ico")) ? "icon.ico" : "icon.svg";
    }

    const target = path.resolve(resolvedStatic, relPath);
    if (!target.startsWith(resolvedStatic + path.sep) && target !== resolvedStatic) {
      return new Response("Forbidden", { status: 403 });
    }

    if (app.isPackaged && staticAssetCache.has(target)) {
      const cached = staticAssetCache.get(target)!;
      return new Response(new Uint8Array(cached.body), {
        status: 200,
        headers: {
          "Content-Type": cached.contentType,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": RADIOPLANNER_DESKTOP_CSP,
        },
      });
    }

    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return new Response("Not Found", { status: 404 });
    }

    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const content = fs.readFileSync(target);
    if (app.isPackaged) {
      staticAssetCache.set(target, { body: content, contentType });
    }
    return new Response(new Uint8Array(content), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": RADIOPLANNER_DESKTOP_CSP,
      },
    });
  });
}

/**
 * Registers IPC handlers.
 * @param apiRouter — API router input parameter.
 */
function registerIpcHandlers(apiRouter: ApiRouter): void {
  const assertTrustedSender = (event: Electron.IpcMainInvokeEvent) => {
    const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
    if (senderUrl && !isTrustedDesktopIpcSender(senderUrl)) {
      throw new Error("Untrusted IPC sender origin");
    }
  };

  ipcMain.handle("desktop:saveTextFile", async (event, filename: string, content: string) => {
    assertTrustedSender(event);
    const safeName = sanitizeFilename(filename || "export.txt", "export.txt");
    const ext = path.extname(safeName).toLowerCase();
    const filters =
      ext === ".csv"
        ? [{ name: "CSV Codeplug", extensions: ["csv"] }, { name: "All Files", extensions: ["*"] }]
        : ext === ".yaml" || ext === ".yml"
          ? [{ name: "YAML Configuration", extensions: ["yaml", "yml"] }, { name: "All Files", extensions: ["*"] }]
          : ext === ".json"
            ? [{ name: "JSON File", extensions: ["json"] }, { name: "All Files", extensions: ["*"] }]
            : [{ name: "Text File", extensions: ["txt"] }, { name: "All Files", extensions: ["*"] }];

    const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      defaultPath: safeName,
      filters,
    });
    if (result.canceled || !result.filePath) {
      return { saved: false, cancelled: true };
    }
    try {
      fs.writeFileSync(result.filePath, String(content ?? ""), "utf-8");
      return { saved: true, path: result.filePath };
    } catch (err) {
      return { saved: false, error: err instanceof Error ? err.message : "Write failed" };
    }
  });

  ipcMain.handle("desktop:saveBinaryFile", async (event, filename: string, base64Content: string) => {
    assertTrustedSender(event);
    const safeName = sanitizeFilename(filename || "export.zip", "export.zip");
    const ext = path.extname(safeName).toLowerCase();
    const filters =
      ext === ".zip"
        ? [{ name: "ZIP Archive", extensions: ["zip"] }, { name: "All Files", extensions: ["*"] }]
        : [{ name: "All Files", extensions: ["*"] }];

    const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      defaultPath: safeName,
      filters,
    });
    if (result.canceled || !result.filePath) {
      return { saved: false, cancelled: true };
    }
    try {
      const buf = Buffer.from(String(base64Content ?? ""), "base64");
      fs.writeFileSync(result.filePath, buf);
      return { saved: true, path: result.filePath };
    } catch (err) {
      return { saved: false, error: err instanceof Error ? err.message : "Write failed" };
    }
  });

  ipcMain.handle(
    "desktop:saveTextFilesToFolder",
    async (event, files: Array<{ filename: string; content: string }>, defaultDir?: string) => {
      assertTrustedSender(event);
      if (!Array.isArray(files) || files.length === 0) {
        return { saved: false, error: "No files to save." };
      }
      const initialDir =
        defaultDir && fs.existsSync(defaultDir)
          ? defaultDir
          : (() => {
              try {
                return app.getPath("downloads");
              } catch {
                return undefined;
              }
            })();

      const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
        title: `Select Folder for ${files.length} Band CSV Files`,
        defaultPath: initialDir,
        buttonLabel: "Save Band CSVs Here",
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        return { saved: false, cancelled: true };
      }
      const targetDir = result.filePaths[0];
      try {
        fs.mkdirSync(targetDir, { recursive: true });
        const writtenPaths: string[] = [];
        for (const item of files) {
          const safeName = sanitizeFilename(item?.filename || "export.csv", "export.csv");
          const dest = safeChildPath(targetDir, safeName);
          fs.writeFileSync(dest, String(item?.content ?? ""), "utf-8");
          writtenPaths.push(dest);
        }
        return { saved: true, dir: targetDir, paths: writtenPaths };
      } catch (err) {
        return { saved: false, error: err instanceof Error ? err.message : "Write failed" };
      }
    },
  );

  ipcMain.handle(
    "desktop:selectDirectory",
    async (event, opts?: { title?: string; defaultPath?: string }) => {
      assertTrustedSender(event);
      const requested = typeof opts?.defaultPath === "string" ? opts.defaultPath.trim() : "";
      const initialDir =
        requested && fs.existsSync(requested)
          ? requested
          : (() => {
              try {
                return app.getPath("documents");
              } catch {
                return undefined;
              }
            })();
      const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
        title: typeof opts?.title === "string" && opts.title.trim() ? opts.title.trim() : "Select Folder",
        defaultPath: initialDir,
        buttonLabel: "Select Folder",
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        return { selected: false, cancelled: true };
      }
      return { selected: true, path: result.filePaths[0] };
    },
  );

  ipcMain.handle("desktop:openDataFolder", async () => {
    const dir = apiRouter.workspace.baseDir;
    fs.mkdirSync(dir, { recursive: true });
    const errMsg = await shell.openPath(dir);
    return { ok: !errMsg, path: dir, error: errMsg || undefined };
  });

  ipcMain.handle("desktop:getAppInfo", () => ({
    version: apiRouter.appVersion,
    configDir: apiRouter.workspace.baseDir,
    platform: process.platform,
  }));

  const inlineLocalMapTiles = async (rawHtml: string): Promise<string> => {
    const htmlStr = String(rawHtml ?? "");
    const tilePattern = /\/api\/map\/tile\/(\d{1,2})\/(\d{1,6})\/(\d{1,6})\.png/g;
    const uniqueRefs = new Map<string, { z: number; x: number; y: number }>();
    for (const m of htmlStr.matchAll(tilePattern)) {
      if (!uniqueRefs.has(m[0])) {
        uniqueRefs.set(m[0], { z: Number(m[1]), x: Number(m[2]), y: Number(m[3]) });
      }
    }
    if (uniqueRefs.size === 0) return htmlStr;

    const dataUriMap = new Map<string, string>();
    const entries = Array.from(uniqueRefs.entries());
    const batchSize = 6;
    for (let i = 0; i < entries.length; i += batchSize) {
      const batch = entries.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async ([urlPath, coords]) => {
          try {
            const buf = await apiRouter.getOsmTilePng(coords.z, coords.x, coords.y);
            dataUriMap.set(urlPath, `data:image/png;base64,${buf.toString("base64")}`);
          } catch {
            // leave unresolved on error
          }
        }),
      );
    }
    return htmlStr.replace(tilePattern, (match) => dataUriMap.get(match) ?? match);
  };

  const withOffscreenPrintWindow = async <T>(
    html: string,
    fn: (win: BrowserWindow) => Promise<T>,
  ): Promise<T> => {
    const tmpDir = (() => {
      try {
        return app.getPath("temp");
      } catch {
        return os.tmpdir();
      }
    })();
    const inlinedHtml = await inlineLocalMapTiles(html);
    const tmpFile = path.join(tmpDir, `w5cdn-print-${crypto.randomBytes(8).toString("hex")}.html`);
    fs.writeFileSync(tmpFile, inlinedHtml, "utf-8");
    const printWin = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      backgroundColor: "#ffffff",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
      },
    });
    try {
      await printWin.loadFile(tmpFile);
      return await fn(printWin);
    } finally {
      if (!printWin.isDestroyed()) {
        printWin.destroy();
      }
      try {
        fs.rmSync(tmpFile, { force: true });
      } catch {
        // best-effort temp cleanup
      }
    }
  };

  ipcMain.handle(
    "desktop:printHtml",
    async (
      event,
      html: string,
      opts?: { landscape?: boolean; pageSize?: "Letter" | "A4" },
    ): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> => {
      assertTrustedSender(event);
      const landscape = Boolean(opts?.landscape);
      const pageSize = opts?.pageSize === "A4" ? "A4" : "Letter";
      try {
        return await withOffscreenPrintWindow(html, (printWin) => {
          return new Promise((resolve) => {
            printWin.webContents.print(
              {
                silent: false,
                printBackground: true,
                landscape,
                pageSize,
              },
              (success, failureReason) => {
                if (success) {
                  resolve({ ok: true });
                } else if (failureReason && /cancel/i.test(failureReason)) {
                  resolve({ ok: false, cancelled: true });
                } else {
                  resolve({ ok: false, error: failureReason || "Print failed" });
                }
              },
            );
          });
        });
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Print failed" };
      }
    },
  );

  ipcMain.handle(
    "desktop:savePrintPdf",
    async (
      event,
      html: string,
      opts?: { filename?: string; landscape?: boolean; pageSize?: "Letter" | "A4" },
    ): Promise<{ saved: boolean; path?: string; cancelled?: boolean; error?: string }> => {
      assertTrustedSender(event);
      const safeName = sanitizeFilename(opts?.filename || "channel_listing.pdf", "channel_listing.pdf");
      const pdfName = safeName.toLowerCase().endsWith(".pdf") ? safeName : `${safeName}.pdf`;
      const landscape = Boolean(opts?.landscape);
      const pageSize = opts?.pageSize === "A4" ? "A4" : "Letter";

      const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
        title: "Save Print Preview as PDF",
        defaultPath: pdfName,
        filters: [
          { name: "PDF Document", extensions: ["pdf"] },
          { name: "All Files", extensions: ["*"] },
        ],
      });
      if (result.canceled || !result.filePath) {
        return { saved: false, cancelled: true };
      }

      try {
        const pdfBuffer = await withOffscreenPrintWindow(html, (printWin) =>
          printWin.webContents.printToPDF({
            landscape,
            pageSize,
            printBackground: true,
            preferCSSPageSize: true,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
          }),
        );
        fs.writeFileSync(result.filePath, pdfBuffer);
        return { saved: true, path: result.filePath };
      } catch (err) {
        return { saved: false, error: err instanceof Error ? err.message : "PDF export failed" };
      }
    },
  );
}

/**
 * Handles attach context menu.
 * @param win — win input parameter.
 */
function attachContextMenu(win: BrowserWindow): void {
  win.webContents.on("context-menu", (_event, params) => {
    const template: Electron.MenuItemConstructorOptions[] = [];

    if (params.misspelledWord && params.dictionarySuggestions.length > 0) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
        template.push({
          label: suggestion,
          click: () => win.webContents.replaceMisspelling(suggestion),
        });
      }
      template.push({ type: "separator" });
    }

    if (params.isEditable) {
      template.push(
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      );
    } else if (params.selectionText) {
      template.push({ role: "copy" }, { role: "selectAll" });
    }

    if (template.length > 0) {
      Menu.buildFromTemplate(template).popup({ window: win });
    }
  });
}

/**
 * Creates main window.
 * @param isSmokeTest — is smoke test input parameter.
 */
function createMainWindow(isSmokeTest: boolean): BrowserWindow {
  const staticDir = resolveStaticDir();
  const iconCandidate = path.join(staticDir, process.platform === "win32" ? "icon.ico" : "icon.png");
  const savedState = loadSuiteWindowState(resolvedConfigDir, { width: 1360, height: 840 });
  const targetDisplay =
    savedState.x !== undefined && savedState.y !== undefined
      ? screen.getDisplayNearestPoint({ x: savedState.x, y: savedState.y })
      : screen.getPrimaryDisplay();
  const workArea = targetDisplay.workArea;
  const clampedWidth = Math.max(800, Math.min(savedState.width, workArea.width));
  const clampedHeight = Math.max(540, Math.min(savedState.height, workArea.height));
  const clampedMinWidth = Math.min(960, workArea.width);
  const clampedMinHeight = Math.min(580, workArea.height);
  const clampedX =
    savedState.x !== undefined
      ? Math.max(workArea.x, Math.min(savedState.x, workArea.x + workArea.width - clampedWidth))
      : undefined;
  const clampedY =
    savedState.y !== undefined
      ? Math.max(workArea.y, Math.min(savedState.y, workArea.y + workArea.height - clampedHeight))
      : undefined;

  const win = new BrowserWindow({
    width: clampedWidth,
    height: clampedHeight,
    ...(clampedX !== undefined && clampedY !== undefined ? { x: clampedX, y: clampedY } : {}),
    minWidth: clampedMinWidth,
    minHeight: clampedMinHeight,
    maxHeight: workArea.height,
    title: "W5CDN RadioPlanner",
    show: !isSmokeTest,
    autoHideMenuBar: true,
    icon: fs.existsSync(iconCandidate) ? iconCandidate : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
    win.removeMenu();
  }

  if (savedState.isMaximized && !isSmokeTest) {
    win.maximize();
  }

  let boundsSaveTimer: NodeJS.Timeout | null = null;
  const persistWindowBounds = () => {
    if (isSmokeTest || win.isDestroyed()) return;
    const isMax = win.isMaximized();
    const bounds = isMax ? win.getNormalBounds() : win.getBounds();
    saveSuiteWindowState(resolvedConfigDir, {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      isMaximized: isMax,
    });
  };
  const schedulePersistWindowBounds = () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(persistWindowBounds, 300);
  };
  win.on("resize", schedulePersistWindowBounds);
  win.on("move", schedulePersistWindowBounds);
  win.on("close", () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    persistWindowBounds();
  });

  win.setMenuBarVisibility(false);
  attachContextMenu(win);

  win.webContents.setWindowOpenHandler(({ url }) => {
    const safe = sanitizeHttpUrl(url);
    if (safe) {
      void shell.openExternal(safe);
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("app://local/")) {
      event.preventDefault();
      const safe = sanitizeHttpUrl(url);
      if (safe) {
        void shell.openExternal(safe);
      }
    }
  });

  void win.loadURL("app://local/");
  return win;
}

/**
 * Handles run smoke check asynchronously.
 * @param win — win input parameter.
 */
async function runSmokeCheck(win: BrowserWindow): Promise<void> {
  const consoleErrors: string[] = [];
  win.webContents.on("console-message", (event) => {
    const details = event as unknown as { level?: number; message?: string };
    if (typeof details.level === "number" && details.level >= 3) {
      consoleErrors.push(String(details.message || "Console error"));
    }
  });

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for did-finish-load")), 15000);
    win.webContents.once("did-finish-load", () => {
      clearTimeout(timer);
      resolve();
    });
  });

  // Give bootstrap JS a moment to populate config and render
  await new Promise((r) => setTimeout(r, 800));

  const smokeResult = (await win.webContents.executeJavaScript(`
    (async () => {
      const cfgRes = await fetch('/api/config');
      const cfg = await cfgRes.json();
      if (!cfgRes.ok || !Array.isArray(cfg.radios) || cfg.radios.length === 0) {
        return { ok: false, step: 'config', detail: cfg };
      }

      const planRes = await fetch('/api/plan/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'ROUTE_CORRIDOR',
          waypoints: ['Tyler, TX', 'Shreveport, LA'],
          corridor_width: 25,
          radio_id: 'baofeng_5rm'
        })
      });
      const plan = await planRes.json();
      if (!planRes.ok || !plan.active || !plan.codeplug || plan.codeplug.total_channels === 0) {
        return { ok: false, step: 'generate', detail: plan };
      }

      const expRes = await fetch('/api/codeplug/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ programmer_type: 'CHIRP', filename: 'smoke.csv' })
      });
      const csvText = await expRes.text();
      if (!expRes.ok || !csvText.includes('Location,Name,Frequency')) {
        return { ok: false, step: 'export_csv', detail: csvText.slice(0, 120) };
      }

      const yamlRes = await fetch('/api/radios/baofeng_5rm/export');
      const yamlText = await yamlRes.text();
      if (!yamlRes.ok || !yamlText.includes('id: baofeng_5rm')) {
        return { ok: false, step: 'export_radio_yaml', detail: yamlText.slice(0, 120) };
      }

      const title = document.title;
      return {
        ok: true,
        title,
        radios: cfg.radios.length,
        templates: cfg.templates.length,
        channels: plan.codeplug.total_channels
      };
    })()
  `)) as { ok: boolean; step?: string; detail?: unknown; radios?: number; templates?: number; channels?: number };

  if (!smokeResult.ok || consoleErrors.length > 0) {
    console.error("ELECTRON_RADIOPLANNER_SMOKE_FAILED", JSON.stringify({ smokeResult, consoleErrors }));
    app.exit(1);
    return;
  }

  console.log(
    `ELECTRON_RADIOPLANNER_SMOKE_OK radios=${smokeResult.radios} templates=${smokeResult.templates} channels=${smokeResult.channels}`,
  );
  app.exit(0);
}

const isSmokeMode = process.env.RADIOPLANNER_SMOKE_TEST === "1";
const hasSingleInstanceLock = isSmokeMode ? true : app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const isSmokeTest = process.env.RADIOPLANNER_SMOKE_TEST === "1";
    cleanupUpdateStaging(resolvedConfigDir);

    process.on("uncaughtException", (err) => {
      appendSuiteDiagnosticLog({
        baseDir: resolvedConfigDir,
        level: "ERROR",
        event: "UNCAUGHT_EXCEPTION",
        detail: err,
      });
    });
    process.on("unhandledRejection", (reason) => {
      appendSuiteDiagnosticLog({
        baseDir: resolvedConfigDir,
        level: "ERROR",
        event: "UNHANDLED_REJECTION",
        detail: reason,
      });
    });

    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(false);
    });

    session.defaultSession.webRequest.onBeforeSendHeaders(
      {
        urls: [
          "https://tile.openstreetmap.org/*",
          "https://*.tile.openstreetmap.org/*",
          "https://*.basemaps.cartocdn.com/*",
        ],
      },
      (details, callback) => {
        const headers = { ...details.requestHeaders };
        headers["User-Agent"] = `W5CDN-RadioPlanner/${router?.appVersion || app.getVersion()} (Amateur Radio Codeplug Studio)`;
        delete headers["Referer"];
        delete headers["referer"];
        callback({ requestHeaders: headers });
      },
    );

    workspace = new WebWorkspace({
      baseDir: resolvedConfigDir,
      loadPersistedSession: !isSmokeTest,
      offlineOnly: isSmokeTest,
    });
    router = new ApiRouter(workspace);
    router.onUpdateRestartRequested = () => {
      app.quit();
    };
    const staticDir = resolveStaticDir();

    registerProtocolHandler(router, staticDir);
    registerIpcHandlers(router);

    mainWindow = createMainWindow(isSmokeTest);
    mainWindow.webContents.on("render-process-gone", (_event, details) => {
      appendSuiteDiagnosticLog({
        baseDir: resolvedConfigDir,
        level: "ERROR",
        event: "RENDER_PROCESS_GONE",
        detail: details,
      });
    });
    mainWindow.on("closed", () => {
      mainWindow = null;
    });

    if (isSmokeTest) {
      try {
        await runSmokeCheck(mainWindow);
      } catch (err) {
        console.error("ELECTRON_RADIOPLANNER_SMOKE_FAILED", err instanceof Error ? err.message : String(err));
        app.exit(1);
      }
    }
  });
}

app.on("before-quit", () => {
  if (workspace && process.env.RADIOPLANNER_SMOKE_TEST !== "1") {
    workspace.saveSession();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0 && router) {
    mainWindow = createMainWindow(false);
  }
});
