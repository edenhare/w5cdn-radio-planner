/**
 * Dual-Mode Application Self-Update Engine for W5CDN RadioPlanner.
 * Delegates core update checking, SHA-256 verification, and staging to `w5cdn-suite-core`.
 */

import fs from "node:fs";
import path from "node:path";
import {
  ALLOWED_DOWNLOAD_HOSTS,
  MAX_UPDATE_ARCHIVE_BYTES,
  UPDATE_ERROR_MESSAGES,
  UpdateError,
  applyGitUpdate as coreApplyGitUpdate,
  applyStandaloneUpdate as coreApplyStandaloneUpdate,
  checkForUpdate as coreCheckForUpdate,
  detectInstallMode as coreDetectInstallMode,
  isNewerVersion,
  parseSemver,
  parseSha256Sums,
  safeUpdateErrorMessage,
  selectReleaseAsset,
  validateDownloadUrl,
  verifySha256,
  type InstallMode,
  type ReleaseAssetItem,
  type UpdateCheckResult,
} from "w5cdn-suite-core";
import { createConfigBackupZipBytes } from "./backup";
import { WebWorkspace } from "./workspace";

export const DEFAULT_UPDATE_REPO = "edenhare/w5cdn-radio-planner";
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export {
  ALLOWED_DOWNLOAD_HOSTS,
  MAX_UPDATE_ARCHIVE_BYTES,
  UPDATE_ERROR_MESSAGES,
  UpdateError,
  isNewerVersion,
  parseSemver,
  parseSha256Sums,
  safeUpdateErrorMessage,
  selectReleaseAsset,
  validateDownloadUrl,
  verifySha256,
  type InstallMode,
  type ReleaseAssetItem,
  type UpdateCheckResult,
};

export function getUpdateRepo(): string {
  const configured = (process.env.RADIOPLANNER_UPDATE_REPO || "").trim();
  if (configured && REPO_SLUG_RE.test(configured)) {
    return configured;
  }
  return DEFAULT_UPDATE_REPO;
}

export function detectInstallMode(projectDir: string = process.cwd()): InstallMode {
  return coreDetectInstallMode(projectDir, "RADIOPLANNER_INSTALL_MODE");
}

export async function createPreUpdateBackup(workspace: WebWorkspace, appVersion: string): Promise<string | null> {
  try {
    fs.mkdirSync(workspace.baseDir, { recursive: true });
    const zipBytes = await createConfigBackupZipBytes(workspace, {
      includeTokens: true,
      appVersion,
    });
    const backupPath = path.join(workspace.baseDir, "radioplanner.pre_update.bak");
    fs.writeFileSync(backupPath, zipBytes);
    return backupPath;
  } catch {
    return null;
  }
}

export async function checkForUpdate(opts: {
  currentVersion: string;
  projectDir?: string;
  offlineOnly?: boolean;
  repo?: string;
  platformName?: string;
  fetchFn?: typeof fetch;
}): Promise<UpdateCheckResult> {
  const targetRepo = opts.repo && REPO_SLUG_RE.test(opts.repo) ? opts.repo : getUpdateRepo();
  return coreCheckForUpdate({
    currentVersion: opts.currentVersion,
    repo: targetRepo,
    appName: "W5CDN RadioPlanner",
    projectDir: opts.projectDir,
    offlineOnly: opts.offlineOnly,
    platformName: opts.platformName,
    fetchFn: opts.fetchFn,
  });
}

export async function applyStandaloneUpdate(opts: {
  workspace: WebWorkspace;
  currentVersion: string;
  assetName: string;
  assetUrl: string;
  checksumUrl: string;
  platformName?: string;
  fetchFn?: typeof fetch;
  spawnHelper?: boolean;
  onRestartRequested?: () => void;
}): Promise<Record<string, unknown>> {
  return coreApplyStandaloneUpdate({
    baseDir: opts.workspace.baseDir,
    currentVersion: opts.currentVersion,
    appName: "W5CDN RadioPlanner",
    assetName: opts.assetName,
    assetUrl: opts.assetUrl,
    checksumUrl: opts.checksumUrl,
    platformName: opts.platformName,
    fetchFn: opts.fetchFn,
    createPreUpdateBackupFn: () => createPreUpdateBackup(opts.workspace, opts.currentVersion),
    spawnHelper: opts.spawnHelper,
    onRestartRequested: opts.onRestartRequested,
  });
}

export async function applyGitUpdate(opts: {
  workspace: WebWorkspace;
  currentVersion: string;
  projectDir?: string;
}): Promise<Record<string, unknown>> {
  return coreApplyGitUpdate({
    currentVersion: opts.currentVersion,
    appName: "W5CDN RadioPlanner",
    projectDir: opts.projectDir,
    createPreUpdateBackupFn: () => createPreUpdateBackup(opts.workspace, opts.currentVersion),
  });
}
