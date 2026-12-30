/**
 * @file src/electron/main/managers.ts — Module src/electron/main/managers.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Configuration Managers: RadioManager, TemplateManager, PreferencesManager, and RecipeManager.
 * All user-editable files are clean YAML stored under %APPDATA%\W5CDN\RadioPlanner (or RADIOPLANNER_HOME),
 * supporting hand-edit export (.yaml) and strict validated YAML import.
 */

import fs from "node:fs";
import path from "node:path";
import { writeSharedSuitePreferences } from "w5cdn-suite-core";
import { cleanSingleLine, safeChildPath, sanitizeFilename, sanitizeSlug } from "../shared/sanitize";
import {
  ApiTokens,
  ApiVerificationStatus,
  PresetTemplateFile,
  QrzVerificationStatus,
  RadioChannel,
  RadioPlannerRecipe,
  TargetRadioSpec,
  UserPreferences,
  templateFileToRadioChannels,
} from "../shared/types";
import {
  YamlDiagnosticError,
  defaultApiTokens,
  defaultUserPreferences,
  dumpYamlText,
  loadYamlFile,
  normalizeApiTokens,
  normalizeUserPreferences,
  parseYamlText,
  validateRadioSpec,
  validateRecipe,
  validateTemplateFile,
} from "../shared/yamlDiagnostics";
import {
  ensureConfigDirectories,
  getConfigDir,
  getPreferencesFile,
  getSharedConfigFile,
  getTokensFile,
  getUserRadiosDir,
  getUserRecipesDir,
  getUserTemplatesDir,
  readSharedSuiteConfig,
  resolveResourcesDir,
} from "./paths";

/**
 * Merges newly introduced built-in radio schema defaults (multi-file DMR CPS bundle
 * definitions, DMR zone limits, CSV line endings, and legacy DM-32UV column mapping fixes)
 * into a pre-existing user override YAML of the same radio ID and programmerType, without
 * discarding user customizations such as supportedBands, maxChannels, or custom mappings.
 */
function mergeBuiltinRadioDefaults(userSpec: TargetRadioSpec, builtin: TargetRadioSpec): TargetRadioSpec {
  const userProg = (userSpec.programmerType || "").toUpperCase();
  const builtinProg = (builtin.programmerType || "").toUpperCase();
  if (userProg !== builtinProg) {
    return userSpec;
  }

  const merged: TargetRadioSpec = { ...userSpec };

  if (!merged.csvLineEnding && builtin.csvLineEnding) {
    merged.csvLineEnding = builtin.csvLineEnding;
  }

  if (!merged.chirp && builtin.chirp) {
    merged.chirp = builtin.chirp;
  }

  const userLimits = merged.dmr?.limits;
  const userCpsFiles =
    merged.dmr?.cpsFiles && Object.keys(merged.dmr.cpsFiles).length > 0 ? merged.dmr.cpsFiles : undefined;
  const builtinLimits = builtin.dmr?.limits;
  const builtinCpsFiles =
    builtin.dmr?.cpsFiles && Object.keys(builtin.dmr.cpsFiles).length > 0 ? builtin.dmr.cpsFiles : undefined;

  const finalLimits = userLimits ?? builtinLimits;
  const finalCpsFiles = userCpsFiles ?? builtinCpsFiles;
  if (finalLimits || finalCpsFiles) {
    merged.dmr = {
      ...(finalLimits ? { limits: finalLimits } : {}),
      ...(finalCpsFiles ? { cpsFiles: finalCpsFiles } : {}),
    };
  }

  // Migrate legacy pre-v0.7.2 Baofeng DM-32UV user overrides that still carry broken
  // DMR ID (dmrId -> TG number instead of radioId) and static RX Group List mappings.
  if (merged.id === "baofeng_dm32uv" && builtin.columnMappings?.length && merged.columnMappings?.length) {
    const dmrIdMap = merged.columnMappings.find((m) => m.header === "DMR ID");
    const rxGrpMap = merged.columnMappings.find((m) => m.header === "RX Group List");
    if (dmrIdMap?.source === "dmrId" && rxGrpMap?.source === "static") {
      merged.columnMappings = builtin.columnMappings;
    }
  }

  return merged;
}

/**
 * Maps legacy programmer-variant radio IDs (removed in favor of one hardware profile
 * per radio model + independent Export Format selection) to their canonical hardware ID.
 */
export const LEGACY_RADIO_ID_ALIASES: Record<string, string> = {
  anytone_atd890uv_rt_systems: "anytone_atd890uv",
  btech_dmr6x2_rt_systems: "btech_dmr6x2",
  icom_ic9700_chirp: "icom_ic9700",
};

/**
 * Encapsulates radio manager state, persistence, and domain operations.
 */
export class RadioManager {
  readonly builtinDir: string;
  readonly userDir: string;
  private radios = new Map<string, TargetRadioSpec>();
  private userIds = new Set<string>();
  private deletedIds = new Set<string>();

  constructor(baseDir = getConfigDir()) {
    this.builtinDir = path.join(resolveResourcesDir(), "radios");
    this.userDir = getUserRadiosDir(baseDir);
    this.reload();
  }

  private get deletedRegistryFile(): string {
    return path.join(this.userDir, ".deleted.json");
  }

  /**
   * Loads deleted ids.
   */
  private loadDeletedIds(): void {
    this.deletedIds.clear();
    if (!fs.existsSync(this.deletedRegistryFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.deletedRegistryFile, "utf-8"));
      if (Array.isArray(raw)) {
        for (const item of raw) {
          if (typeof item === "string" && item.trim()) {
            this.deletedIds.add(item.trim());
          }
        }
      }
    } catch {
      // Ignore malformed deleted registry
    }
  }

  /**
   * Saves deleted ids.
   */
  private saveDeletedIds(): void {
    fs.mkdirSync(this.userDir, { recursive: true });
    const sorted = Array.from(this.deletedIds).sort();
    fs.writeFileSync(this.deletedRegistryFile, `${JSON.stringify(sorted, null, 2)}\n`, "utf-8");
  }

  /**
   * Handles reload.
   */
  reload(): void {
    this.radios.clear();
    this.userIds.clear();
    this.loadDeletedIds();
    this.loadDirectory(this.builtinDir, false);
    this.loadDirectory(this.userDir, true);
  }

  /**
   * Loads directory.
   * @param dir — dir input parameter.
   * @param isUser — is user input parameter.
   */
  private loadDirectory(dir: string, isUser: boolean): void {
    if (!fs.existsSync(dir)) return;
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith(".yaml") || f.toLowerCase().endsWith(".yml"))
      .sort();
    for (const file of files) {
      const fullPath = path.join(dir, file);
      try {
        const raw = loadYamlFile(fullPath);
        const spec = validateRadioSpec(raw, fullPath);
        if (!isUser && this.deletedIds.has(spec.id)) {
          continue;
        }
        const existingBuiltin = isUser ? this.radios.get(spec.id) : undefined;
        const effectiveSpec = existingBuiltin ? mergeBuiltinRadioDefaults(spec, existingBuiltin) : spec;
        this.radios.set(effectiveSpec.id, effectiveSpec);
        if (isUser) this.userIds.add(effectiveSpec.id);
      } catch {
        // Ignore invalid radio file on startup so one bad file doesn't break the app
      }
    }
  }

  /**
   * Lists radios.
   */
  listRadios(): TargetRadioSpec[] {
    return Array.from(this.radios.values()).sort((a, b) =>
      `${a.brand} ${a.model}`.localeCompare(`${b.brand} ${b.model}`),
    );
  }

  /**
   * Resolves legacy programmer-variant radio IDs to their canonical hardware profile ID
   * when no explicit user profile exists with the legacy ID.
   */
  resolveRadioId(id: string): string {
    if (this.radios.has(id)) return id;
    const aliased = LEGACY_RADIO_ID_ALIASES[id];
    if (aliased && this.radios.has(aliased)) return aliased;
    return id;
  }

  /**
   * Handles has radio.
   * @param id — ID input parameter.
   */
  hasRadio(id: string): boolean {
    return this.radios.has(this.resolveRadioId(id));
  }

  /**
   * Handles is user radio.
   * @param id — ID input parameter.
   */
  isUserRadio(id: string): boolean {
    return this.userIds.has(this.resolveRadioId(id));
  }

  /**
   * Gets radio.
   * @param id — ID input parameter.
   */
  getRadio(id: string): TargetRadioSpec {
    const resolvedId = this.resolveRadioId(id);
    const spec = this.radios.get(resolvedId);
    if (!spec) {
      throw new Error(`Radio specification '${id}' not found.`);
    }
    return spec;
  }

  exportRadioYaml(id: string): { filename: string; yaml: string } {
    const spec = this.getRadio(id);
    const header = [
      `W5CDN RadioPlanner — Radio Hardware Profile (${spec.brand} ${spec.model})`,
      "Edit this YAML file carefully, then re-import it in RadioPlanner's Radios panel.",
      "Supported programmerType values: CHIRP, RT_SYSTEMS, VENDOR_CPS, GENERIC_CSV",
    ].join("\n");
    return {
      filename: `${sanitizeSlug(spec.id, "radio")}.yaml`,
      yaml: dumpYamlText(spec, header),
    };
  }

  /**
   * Imports radio YAML.
   * @param yamlText — YAML text input parameter.
   * @param sourceLabel — source label input parameter.
   */
  importRadioYaml(yamlText: string, sourceLabel = "imported_radio.yaml"): TargetRadioSpec {
    const raw = parseYamlText(yamlText, sourceLabel);
    const spec = validateRadioSpec(raw, sourceLabel);
    this.saveUserRadio(spec);
    return spec;
  }

  /**
   * Saves user radio.
   * @param spec — spec input parameter.
   */
  saveUserRadio(spec: TargetRadioSpec): string {
    fs.mkdirSync(this.userDir, { recursive: true });
    const filename = `${sanitizeSlug(spec.id, "custom_radio")}.yaml`;
    const dest = safeChildPath(this.userDir, filename);
    const content = dumpYamlText(
      spec,
      `W5CDN RadioPlanner — User Radio Profile (${spec.brand} ${spec.model})`,
    );
    fs.writeFileSync(dest, content, "utf-8");
    if (this.deletedIds.has(spec.id)) {
      this.deletedIds.delete(spec.id);
      this.saveDeletedIds();
    }
    this.radios.set(spec.id, spec);
    this.userIds.add(spec.id);
    return dest;
  }

  /**
   * Deletes radio.
   * @param id — ID input parameter.
   */
  deleteRadio(id: string): boolean {
    if (!this.radios.has(id)) return false;
    const filename = `${sanitizeSlug(id, "custom_radio")}.yaml`;
    const target = safeChildPath(this.userDir, filename);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
    this.deletedIds.add(id);
    this.saveDeletedIds();
    this.reload();
    return true;
  }

  /**
   * Deletes user radio.
   * @param id — ID input parameter.
   */
  deleteUserRadio(id: string): boolean {
    return this.deleteRadio(id);
  }
}

/**
 * Encapsulates template manager state, persistence, and domain operations.
 */
export class TemplateManager {
  readonly appDir: string;
  readonly userDir: string;
  readonly deletedRegistryFile: string;
  private templates = new Map<string, PresetTemplateFile>();
  private userIds = new Set<string>();
  private deletedIds = new Set<string>();

  constructor(baseDir = getConfigDir()) {
    this.appDir = path.join(resolveResourcesDir(), "templates");
    this.userDir = getUserTemplatesDir(baseDir);
    this.deletedRegistryFile = path.join(this.userDir, "deleted_templates.json");
    this.reload();
  }

  private loadDeletedIds(): void {
    this.deletedIds.clear();
    if (!fs.existsSync(this.deletedRegistryFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.deletedRegistryFile, "utf-8"));
      if (Array.isArray(raw)) {
        for (const item of raw) {
          if (typeof item === "string" && item.trim()) {
            this.deletedIds.add(item.trim());
          }
        }
      }
    } catch {
      // Ignore malformed deleted registry
    }
  }

  private saveDeletedIds(): void {
    fs.mkdirSync(this.userDir, { recursive: true });
    const sorted = Array.from(this.deletedIds).sort();
    fs.writeFileSync(this.deletedRegistryFile, `${JSON.stringify(sorted, null, 2)}\n`, "utf-8");
  }

  /**
   * Handles reload.
   */
  reload(): void {
    this.templates.clear();
    this.userIds.clear();
    this.loadDeletedIds();
    this.loadDirectory(this.appDir, false);
    this.loadDirectory(this.userDir, true);
  }

  /**
   * Loads directory.
   * @param dir — dir input parameter.
   * @param isUser — is user input parameter.
   */
  private loadDirectory(dir: string, isUser: boolean): void {
    if (!fs.existsSync(dir)) return;
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith(".yaml") || f.toLowerCase().endsWith(".yml"))
      .sort();
    for (const file of files) {
      const fullPath = path.join(dir, file);
      try {
        const raw = loadYamlFile(fullPath);
        const tpl = validateTemplateFile({ ...raw, fileName: file }, fullPath);
        if (!isUser && this.deletedIds.has(tpl.id)) {
          continue;
        }
        this.templates.set(tpl.id, tpl);
        if (isUser) this.userIds.add(tpl.id);
      } catch {
        // Ignore broken template file on startup
      }
    }
  }

  /**
   * Lists templates.
   */
  listTemplates(): PresetTemplateFile[] {
    return Array.from(this.templates.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Handles has template.
   * @param id — ID input parameter.
   */
  hasTemplate(id: string): boolean {
    return this.templates.has(id);
  }

  /**
   * Handles is user template.
   * @param id — ID input parameter.
   */
  isUserTemplate(id: string): boolean {
    return this.userIds.has(id);
  }

  /**
   * Gets template.
   * @param id — ID input parameter.
   */
  getTemplate(id: string): PresetTemplateFile {
    const tpl = this.templates.get(id);
    if (!tpl) {
      throw new Error(`Template '${id}' not found.`);
    }
    return tpl;
  }

  /**
   * Gets template channels.
   * @param id — ID input parameter.
   */
  getTemplateChannels(id: string): RadioChannel[] {
    const tpl = this.templates.get(id);
    if (!tpl) return [];
    return templateFileToRadioChannels(tpl);
  }

  exportTemplateYaml(id: string): { filename: string; yaml: string } {
    const tpl = this.getTemplate(id);
    const cleanPayload = {
      id: tpl.id,
      name: tpl.name,
      description: tpl.description,
      tagText: tpl.tagText,
      tagColorHex: tpl.tagColorHex,
      channels: tpl.channels,
    };
    const header = [
      `W5CDN RadioPlanner — Channel Template (${tpl.name})`,
      "Edit channels carefully, then re-import via the Templates panel.",
    ].join("\n");
    return {
      filename: `${sanitizeSlug(tpl.id, "template")}.yaml`,
      yaml: dumpYamlText(cleanPayload, header),
    };
  }

  /**
   * Saves template.
   * @param tpl — tpl input parameter.
   */
  saveTemplate(tpl: PresetTemplateFile): string {
    fs.mkdirSync(this.userDir, { recursive: true });
    const filename = `${sanitizeSlug(tpl.id, "custom_template")}.yaml`;
    const dest = safeChildPath(this.userDir, filename);
    const cleanPayload = {
      id: tpl.id,
      name: tpl.name,
      description: tpl.description,
      tagText: tpl.tagText,
      tagColorHex: tpl.tagColorHex,
      channels: tpl.channels,
    };
    fs.writeFileSync(
      dest,
      dumpYamlText(cleanPayload, `W5CDN RadioPlanner — Channel Template (${tpl.name})`),
      "utf-8",
    );
    if (this.deletedIds.has(tpl.id)) {
      this.deletedIds.delete(tpl.id);
      this.saveDeletedIds();
    }
    this.templates.set(tpl.id, { ...tpl, fileName: filename });
    this.userIds.add(tpl.id);
    return dest;
  }

  /**
   * Deletes template (both user-created and built-in templates).
   * @param id — ID input parameter.
   */
  deleteTemplate(id: string): boolean {
    if (!this.templates.has(id)) return false;
    const filename = `${sanitizeSlug(id, "custom_template")}.yaml`;
    const target = safeChildPath(this.userDir, filename);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
    this.deletedIds.add(id);
    this.saveDeletedIds();
    this.reload();
    return true;
  }
}

/**
 * Encapsulates preferences manager state, persistence, and domain operations.
 */
export class PreferencesManager {
  readonly baseDir: string;
  readonly prefsFile: string;
  readonly tokensFile: string;
  preferences: UserPreferences;
  tokens: ApiTokens;

  constructor(baseDir = getConfigDir()) {
    this.baseDir = ensureConfigDirectories(baseDir);
    this.prefsFile = getPreferencesFile(this.baseDir);
    this.tokensFile = getTokensFile(this.baseDir);
    this.preferences = this.loadPreferences();
    this.tokens = this.loadTokens();
  }

  /**
   * Loads preferences.
   */
  loadPreferences(): UserPreferences {
    let prefs = defaultUserPreferences();
    if (fs.existsSync(this.prefsFile)) {
      try {
        const raw = loadYamlFile(this.prefsFile);
        prefs = normalizeUserPreferences(raw);
      } catch {
        prefs = defaultUserPreferences();
      }
    }
    // Fall back to shared W5CDN Suite config.txt for operator profile & shared defaults
    const shared = readSharedSuiteConfig();
    if (prefs.callsign === "N0CALL") {
      const opCall = (shared.OPERATOR_CALL || shared.CALLSIGN || "").trim().toUpperCase();
      if (opCall) prefs = { ...prefs, callsign: opCall };
    }
    if (prefs.operatorName === "Radio Operator" && shared.OPERATOR_NAME) {
      prefs = { ...prefs, operatorName: shared.OPERATOR_NAME };
    }
    if (!fs.existsSync(this.prefsFile)) {
      if (shared.OPERATOR_QTH) prefs.operatorQth = shared.OPERATOR_QTH;
      if (shared.HOME_GRID) prefs.homeGrid = shared.HOME_GRID;
      if (shared.HOME_COUNTY) prefs.homeCounty = shared.HOME_COUNTY;
      if (shared.HOME_STATE) prefs.homeState = shared.HOME_STATE;
      if (shared.LOOKUP_CACHE_TTL_DAYS) prefs.lookupCacheTtlDays = Number(shared.LOOKUP_CACHE_TTL_DAYS) || 30;
      if (shared.RP_DEFAULT_CORRIDOR_WIDTH_MILES) {
        prefs.defaultCorridorWidthMiles = Number(shared.RP_DEFAULT_CORRIDOR_WIDTH_MILES) || 25;
      }
      if (shared.RP_DEFAULT_PROXIMITY_RADIUS_MILES) {
        prefs.defaultProximityRadiusMiles = Number(shared.RP_DEFAULT_PROXIMITY_RADIUS_MILES) || 50;
      }
      if (shared.RP_DEFAULT_DMR_TALKGROUPS) {
        prefs.defaultDmrTalkgroups = shared.RP_DEFAULT_DMR_TALKGROUPS;
      }
      if (shared.RP_DEFAULT_EXPORTS_DIR) {
        prefs.defaultExportsDir = shared.RP_DEFAULT_EXPORTS_DIR;
      }
      if (shared.UPDATE_CHECK_INTERVAL_HOURS !== undefined && shared.UPDATE_CHECK_INTERVAL_HOURS !== "") {
        const parsedInt = Number(shared.UPDATE_CHECK_INTERVAL_HOURS);
        if (Number.isFinite(parsedInt) && parsedInt >= 0 && parsedInt <= 168) {
          prefs.updateCheckIntervalHours = Math.round(parsedInt);
        }
      }
    }
    this.preferences = prefs;
    return prefs;
  }

  /**
   * Saves preferences.
   * @param next — next input parameter.
   */
  savePreferences(next: UserPreferences): void {
    fs.mkdirSync(path.dirname(this.prefsFile), { recursive: true });
    const normalized = normalizeUserPreferences(next as unknown as Record<string, unknown>);
    const content = dumpYamlText(
      normalized,
      "W5CDN RadioPlanner — User Preferences (safe to hand-edit when app is closed)",
    );
    fs.writeFileSync(this.prefsFile, content, "utf-8");
    this.preferences = normalized;
    if (!process.env.RADIOPLANNER_HOME || process.env.W5CDN_SUITE_DIR) {
      writeSharedSuitePreferences(getSharedConfigFile(), {
        operator_call: normalized.callsign !== "N0CALL" ? normalized.callsign : undefined,
        operator_name: normalized.operatorName !== "Radio Operator" ? normalized.operatorName : undefined,
        operator_qth: normalized.operatorQth,
        home_grid: normalized.homeGrid,
        home_county: normalized.homeCounty,
        home_state: normalized.homeState,
        lookup_cache_ttl_days: normalized.lookupCacheTtlDays,
        rp_default_corridor_width_miles: normalized.defaultCorridorWidthMiles,
        rp_default_proximity_radius_miles: normalized.defaultProximityRadiusMiles,
        rp_default_dmr_talkgroups: normalized.defaultDmrTalkgroups,
        rp_default_exports_dir: normalized.defaultExportsDir,
      });
    }
  }

  private isSharedSuiteLinked(): boolean {
    if (process.env.W5CDN_SUITE_DIR?.trim()) return true;
    const parent = path.dirname(path.resolve(this.baseDir));
    const parentName = path.basename(parent).toLowerCase();
    const grandParentName = path.basename(path.dirname(parent)).toLowerCase();
    if (parentName === "w5cdn" || (parentName === "data" && grandParentName === "w5cdn")) return true;
    return !process.env.RADIOPLANNER_HOME && path.resolve(this.baseDir) === path.resolve(getConfigDir());
  }

  /**
   * Resolves the shared W5CDN QRZ credentials file path, keeping isolated test baseDirs sandboxed.
   */
  getSharedQrzConfigPath(): string {
    if (process.env.W5CDN_SUITE_DIR?.trim()) {
      return path.join(path.resolve(process.env.W5CDN_SUITE_DIR.trim()), "data", "shared", "qrz-credentials.json");
    }
    const parent = path.dirname(path.resolve(this.baseDir));
    const parentName = path.basename(parent).toLowerCase();
    const grandParentName = path.basename(path.dirname(parent)).toLowerCase();
    if (parentName === "data" && grandParentName === "w5cdn") {
      return path.join(parent, "shared", "qrz-credentials.json");
    }
    if (parentName === "w5cdn") {
      return path.resolve(this.baseDir, "..", "data", "shared", "qrz-credentials.json");
    }
    if (this.isSharedSuiteLinked()) {
      return path.join(path.dirname(getSharedConfigFile()), "qrz-credentials.json");
    }
    return path.join(path.resolve(this.baseDir), "shared", "qrz-credentials.json");
  }

  private readSharedQrzCredentials(): {
    qrz_user: string;
    qrz_pass: string;
    qrz_status: QrzVerificationStatus;
    updated_at: string;
  } | null {
    const filePath = this.getSharedQrzConfigPath();
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf-8")) as Record<string, unknown>;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      const rawStatus = String(raw.qrz_status || "").trim().toLowerCase();
      const qrz_status: QrzVerificationStatus =
        rawStatus === "verified" ? "verified" : rawStatus === "invalid" || rawStatus === "failed" ? "invalid" : "unverified";
      return {
        qrz_user: cleanSingleLine(String(raw.qrz_user ?? ""), 120),
        qrz_pass: typeof raw.qrz_pass === "string" ? raw.qrz_pass.replace(/[\x00\r\n]/g, "").slice(0, 200) : "",
        qrz_status,
        updated_at: String(raw.updated_at ?? "").trim(),
      };
    } catch {
      return null;
    }
  }

  private writeSharedQrzCredentials(payload: {
    qrz_user: string;
    qrz_pass: string;
    qrz_status: QrzVerificationStatus;
    updated_at: string;
  }): void {
    const filePath = this.getSharedQrzConfigPath();
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + "\n", "utf-8");
      if (process.platform !== "win32") {
        try {
          fs.chmodSync(tmp, 0o600);
        } catch {
          // Best effort
        }
      }
      fs.renameSync(tmp, filePath);
    } catch {
      // Non-fatal if shared dir is read-only
    }
  }

  private mergeSharedQrzIntoTokens(tokens: ApiTokens): ApiTokens {
    const shared = this.readSharedQrzCredentials();
    const localUpdatedAt = tokens.qrzUpdatedAt || "";
    if (shared && shared.updated_at && (!localUpdatedAt || shared.updated_at > localUpdatedAt)) {
      return {
        ...tokens,
        qrzUsername: shared.qrz_user || null,
        qrzPassword: shared.qrz_pass || null,
        qrzStatus: shared.qrz_status,
        qrzUpdatedAt: shared.updated_at,
      };
    }
    return tokens;
  }

  /**
   * Returns effective tokens merged with any newer shared W5CDN QRZ credentials/status.
   */
  getEffectiveTokens(): ApiTokens {
    const merged = this.mergeSharedQrzIntoTokens(this.tokens);
    this.tokens = merged;
    return merged;
  }

  /**
   * Loads tokens.
   */
  loadTokens(): ApiTokens {
    let tokens = defaultApiTokens();
    if (fs.existsSync(this.tokensFile)) {
      try {
        const raw = loadYamlFile(this.tokensFile);
        tokens = normalizeApiTokens(raw);
      } catch {
        tokens = defaultApiTokens();
      }
    }
    tokens = this.mergeSharedQrzIntoTokens(tokens);
    // Shared W5CDN suite config.txt QRZ fallback if still unset (only when linked to suite root)
    if (this.isSharedSuiteLinked() && (!tokens.qrzUsername || !tokens.qrzPassword)) {
      const shared = readSharedSuiteConfig();
      tokens = {
        ...tokens,
        qrzUsername: tokens.qrzUsername || shared.QRZ_USER || null,
        qrzPassword: tokens.qrzPassword || shared.QRZ_PASS || null,
      };
    }
    this.tokens = tokens;
    return tokens;
  }

  /**
   * Saves tokens.
   * @param next — next input parameter.
   */
  saveTokens(next: ApiTokens, opts?: { syncSharedQrz?: boolean }): void {
    fs.mkdirSync(path.dirname(this.tokensFile), { recursive: true });
    const normalized = normalizeApiTokens(next as unknown as Record<string, unknown>);
    if (opts?.syncSharedQrz) {
      const now = new Date().toISOString();
      normalized.qrzUpdatedAt = now;
      this.writeSharedQrzCredentials({
        qrz_user: normalized.qrzUsername || "",
        qrz_pass: normalized.qrzPassword || "",
        qrz_status: normalized.qrzStatus || "unverified",
        updated_at: now,
      });
      if (this.isSharedSuiteLinked()) {
        writeSharedSuitePreferences(getSharedConfigFile(), {
          qrz_user: normalized.qrzUsername || "",
        });
      }
    }
    const content = dumpYamlText(normalized, "W5CDN RadioPlanner — API Credentials (local only, never share)");
    fs.writeFileSync(this.tokensFile, content, "utf-8");
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(this.tokensFile, 0o600);
      } catch {
        // Best effort
      }
    }
    this.tokens = normalized;
  }

  /**
   * Records QRZ verification outcome locally and in W5CDN/shared/qrz-credentials.json.
   */
  recordQrzVerificationResult(ok: boolean): QrzVerificationStatus {
    const cur = this.getEffectiveTokens();
    const nextStatus: QrzVerificationStatus = ok ? "verified" : "invalid";
    this.saveTokens(
      {
        ...cur,
        qrzStatus: nextStatus,
      },
      { syncSharedQrz: true },
    );
    return nextStatus;
  }

  /**
   * Records verification outcome (`verified` | `invalid`) for RepeaterBook, RadioID, BrandMeister, or TGIF.
   */
  recordApiVerificationResult(
    service: "repeaterBook" | "radioId" | "brandMeister" | "tgif",
    ok: boolean,
  ): ApiVerificationStatus {
    const cur = this.getEffectiveTokens();
    const nextStatus: ApiVerificationStatus = ok ? "verified" : "invalid";
    const fieldMap: Record<typeof service, keyof ApiTokens> = {
      repeaterBook: "repeaterBookStatus",
      radioId: "radioIdStatus",
      brandMeister: "brandMeisterStatus",
      tgif: "tgifStatus",
    };
    this.saveTokens({
      ...cur,
      [fieldMap[service]]: nextStatus,
    });
    return nextStatus;
  }
}

/**
 * Encapsulates recipe manager state, persistence, and domain operations.
 */
export class RecipeManager {
  readonly recipesDir: string;

  constructor(baseDir = getConfigDir()) {
    this.recipesDir = getUserRecipesDir(baseDir);
    fs.mkdirSync(this.recipesDir, { recursive: true });
  }

  listRecipes(): Array<{ filename: string; recipe: RadioPlannerRecipe }> {
    fs.mkdirSync(this.recipesDir, { recursive: true });
    const files = fs
      .readdirSync(this.recipesDir)
      .filter((f) => f.toLowerCase().endsWith(".yaml") || f.toLowerCase().endsWith(".yml"))
      .sort();
    const out: Array<{ filename: string; recipe: RadioPlannerRecipe }> = [];
    for (const file of files) {
      const fullPath = path.join(this.recipesDir, file);
      try {
        const raw = loadYamlFile(fullPath);
        const rec = validateRecipe(raw, fullPath);
        out.push({ filename: file, recipe: rec });
      } catch {
        // Skip invalid recipe
      }
    }
    return out;
  }

  getRecipe(filename: string): { filename: string; recipe: RadioPlannerRecipe; rawYaml: string } {
    const target = safeChildPath(this.recipesDir, filename);
    if (!fs.existsSync(target)) {
      throw new Error(`Recipe file '${filename}' not found.`);
    }
    const rawYaml = fs.readFileSync(target, "utf-8");
    const raw = parseYamlText(rawYaml, target);
    const recipe = validateRecipe(raw, target);
    return { filename: path.basename(target), recipe, rawYaml };
  }

  saveRecipe(recipe: RadioPlannerRecipe, explicitFilename?: string): { filename: string; fullPath: string } {
    fs.mkdirSync(this.recipesDir, { recursive: true });
    let fname = explicitFilename ? sanitizeFilename(explicitFilename, "recipe") : `${sanitizeFilename(recipe.name, "recipe")}.yaml`;
    if (!fname.toLowerCase().endsWith(".yaml") && !fname.toLowerCase().endsWith(".yml")) {
      fname += ".yaml";
    }
    const dest = safeChildPath(this.recipesDir, fname);

    // Strip target-specific radio binding so recipes remain radio-agnostic
    const dumpObj = {
      ...recipe,
      radio_target: {
        include_simplex: recipe.radio_target.include_simplex,
        bands: recipe.radio_target.bands,
        modes: recipe.radio_target.modes,
        repeater_access: recipe.radio_target.repeater_access,
        naming_format: recipe.radio_target.naming_format,
      },
    };
    const yamlText = dumpYamlText(
      dumpObj,
      `W5CDN RadioPlanner — Replayable Plan Recipe (${recipe.name})`,
    );
    fs.writeFileSync(dest, yamlText, "utf-8");
    return { filename: path.basename(dest), fullPath: dest };
  }

  importRecipeYaml(yamlText: string, filename = "uploaded_recipe.yaml"): { filename: string; recipe: RadioPlannerRecipe } {
    const raw = parseYamlText(yamlText, filename);
    const recipe = validateRecipe(raw, filename);
    const saved = this.saveRecipe(recipe, filename || `${sanitizeFilename(recipe.name)}.yaml`);
    return { filename: saved.filename, recipe };
  }

  /**
   * Deletes recipe.
   * @param filename — filename input parameter.
   */
  deleteRecipe(filename: string): boolean {
    const target = safeChildPath(this.recipesDir, filename);
    if (!fs.existsSync(target)) return false;
    fs.unlinkSync(target);
    return true;
  }
}

export { YamlDiagnosticError };
