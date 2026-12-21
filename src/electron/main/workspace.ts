/**
 * @file src/electron/main/workspace.ts — Module src/electron/main/workspace.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Active Workspace State Manager for W5CDN RadioPlanner.
 * Holds active plan session, bounded 20-step undo stack, session.json persistence, and all managers/providers.
 */

import fs from "node:fs";
import path from "node:path";
import { channelBand, defaultModesForRadio, normalizeSupportedModes } from "../shared/sanitize";
import {
  DmrRepeaterResolutionSummary,
  RadioChannel,
  RadioPlannerRecipe,
  TargetRadioSpec,
  createRadioChannel,
} from "../shared/types";
import { validateRadioSpec, validateRecipe } from "../shared/yamlDiagnostics";
import { DmrOverridesManager } from "./dmrOverrides";
import { PreferencesManager, RadioManager, RecipeManager, TemplateManager } from "./managers";
import { ensureConfigDirectories, getCacheDir, getConfigDir, getSessionFile, getSourceCacheDir } from "./paths";
import { AirportsProvider } from "./providers/airports";
import { CallsignLookupService } from "./providers/callsignLookup";
import { BrandMeisterClient, TgifClient } from "./providers/dmrNetworks";
import { GeocodingProvider } from "./providers/geocoding";
import { NwsAlertsService } from "./providers/nws";
import { RadioIdProvider } from "./providers/radioId";
import { RepeaterBookProvider } from "./providers/repeaterbook";

export const MAX_UNDO_HISTORY = 20;

/**
 * Data contract and TypeScript shape for codeplug state.
 */
export interface CodeplugState {
  name: string;
  channels: RadioChannel[];
}

/**
 * Data contract and TypeScript shape for undo snapshot.
 */
export interface UndoSnapshot {
  channels: RadioChannel[];
  raw_channels: RadioChannel[];
  primary_channels: RadioChannel[];
  deleted_keys: Set<string>;
  label: string;
}

/**
 * Handles channel delete key.
 * @param ch — ch input parameter.
 */
export function channelDeleteKey(ch: Pick<RadioChannel, "rxFreq" | "callsign" | "city">): string {
  return `${ch.rxFreq.toFixed(4)}|${ch.callsign ?? ""}|${ch.city ?? ""}`;
}

/**
 * Encapsulates active plan session state state, persistence, and domain operations.
 */
export class ActivePlanSessionState {
  recipe: RadioPlannerRecipe | null = null;
  codeplug: CodeplugState | null = null;
  radio_spec: TargetRadioSpec | null = null;
  primary_channels: RadioChannel[] = [];
  hotspot_channels: RadioChannel[] = [];
  raw_channels: RadioChannel[] = [];
  deleted_keys: Set<string> = new Set();
  map_data: Record<string, unknown> = {};
  summary_data: Record<string, unknown> = {};
  notices: Array<{ level: string; message: string; action?: string; actionLabel?: string }> = [];
  dmr_resolutions: DmrRepeaterResolutionSummary[] = [];
  undo_stack: UndoSnapshot[] = [];

  /**
   * Pushs undo.
   * @param label — label input parameter.
   */
  pushUndo(label = "Channel change"): void {
    if (!this.codeplug) return;
    this.undo_stack.push({
      channels: this.codeplug.channels.map((c) => ({ ...c })),
      raw_channels: this.raw_channels.map((c) => ({ ...c })),
      primary_channels: this.primary_channels.map((c) => ({ ...c })),
      deleted_keys: new Set(this.deleted_keys),
      label,
    });
    if (this.undo_stack.length > MAX_UNDO_HISTORY) {
      this.undo_stack = this.undo_stack.slice(-MAX_UNDO_HISTORY);
    }
  }

  /**
   * Handles pop undo.
   */
  popUndo(): UndoSnapshot | null {
    return this.undo_stack.pop() ?? null;
  }

  /**
   * Handles to persisted dict.
   */
  toPersistedDict(): Record<string, unknown> {
    if (!this.recipe || !this.codeplug || !this.radio_spec) {
      return { active: false };
    }
    return {
      active: true,
      recipe: this.recipe,
      codeplug: {
        name: this.codeplug.name,
        channels: this.codeplug.channels,
      },
      radio_spec: this.radio_spec,
      primary_channels: this.primary_channels,
      hotspot_channels: this.hotspot_channels,
      raw_channels: this.raw_channels,
      deleted_keys: Array.from(this.deleted_keys).sort(),
      map_data: this.map_data,
      summary_data: this.summary_data,
      notices: this.notices,
      dmr_resolutions: this.dmr_resolutions,
    };
  }

  /**
   * Handles from persisted dict.
   * @param data — data input parameter.
   */
  static fromPersistedDict(data: unknown): ActivePlanSessionState {
    const sess = new ActivePlanSessionState();
    if (!data || typeof data !== "object" || !(data as Record<string, unknown>).active) {
      return sess;
    }
    const obj = data as Record<string, unknown>;
    try {
      const recipe = validateRecipe(obj.recipe as Record<string, unknown>, "session.json");
      const radioSpec = validateRadioSpec(obj.radio_spec as Record<string, unknown>, "session.json");
      const cpRaw = obj.codeplug as { name?: string; channels?: Array<Partial<RadioChannel> & { name: string; rxFreq: number }> };
      if (!cpRaw || !Array.isArray(cpRaw.channels)) return sess;

      sess.recipe = recipe;
      sess.radio_spec = radioSpec;
      sess.codeplug = {
        name: String(cpRaw.name || recipe.name),
        channels: cpRaw.channels.map((c) => createRadioChannel(c)),
      };
      sess.primary_channels = Array.isArray(obj.primary_channels)
        ? obj.primary_channels.map((c) => createRadioChannel(c as Partial<RadioChannel> & { name: string; rxFreq: number }))
        : [];
      sess.hotspot_channels = Array.isArray(obj.hotspot_channels)
        ? obj.hotspot_channels.map((c) => createRadioChannel(c as Partial<RadioChannel> & { name: string; rxFreq: number }))
        : [];
      sess.raw_channels = Array.isArray(obj.raw_channels)
        ? obj.raw_channels.map((c) => createRadioChannel(c as Partial<RadioChannel> & { name: string; rxFreq: number }))
        : [];
      if (Array.isArray(obj.deleted_keys)) {
        for (const item of obj.deleted_keys) {
          if (typeof item === "string") {
            sess.deleted_keys.add(item);
          } else if (Array.isArray(item) && item.length === 3) {
            sess.deleted_keys.add(`${Number(item[0]).toFixed(4)}|${String(item[1])}|${String(item[2])}`);
          }
        }
      }
      sess.map_data = (obj.map_data as Record<string, unknown>) ?? {};
      sess.summary_data = (obj.summary_data as Record<string, unknown>) ?? {};
      sess.notices = Array.isArray(obj.notices)
        ? (obj.notices as Array<{ level: string; message: string; action?: string; actionLabel?: string }>)
        : [];
      sess.dmr_resolutions = Array.isArray(obj.dmr_resolutions)
        ? (obj.dmr_resolutions as DmrRepeaterResolutionSummary[])
        : [];
    } catch {
      return new ActivePlanSessionState();
    }
    return sess;
  }
}

/**
 * Data contract and TypeScript shape for workspace options.
 */
export interface WorkspaceOptions {
  baseDir?: string;
  loadPersistedSession?: boolean;
  offlineOnly?: boolean;
}

/**
 * Encapsulates web workspace state, persistence, and domain operations.
 */
export class WebWorkspace {
  readonly baseDir: string;
  readonly offlineOnly: boolean;
  radioMgr: RadioManager;
  prefsMgr: PreferencesManager;
  templateMgr: TemplateManager;
  recipeMgr: RecipeManager;
  dmrOverridesMgr: DmrOverridesManager;
  bmClient: BrandMeisterClient;
  tgifClient: TgifClient;
  geocoder: GeocodingProvider;
  repeaterProvider: RepeaterBookProvider;
  airportsProvider: AirportsProvider;
  radioIdProvider: RadioIdProvider;
  lookupService: CallsignLookupService;
  nwsService: NwsAlertsService;
  session: ActivePlanSessionState;

  constructor(opts?: WorkspaceOptions) {
    this.baseDir = ensureConfigDirectories(opts?.baseDir ?? getConfigDir());
    this.offlineOnly = opts?.offlineOnly ?? false;
    this.prefsMgr = new PreferencesManager(this.baseDir);
    this.radioMgr = new RadioManager(this.baseDir);
    this.templateMgr = new TemplateManager(this.baseDir);
    this.recipeMgr = new RecipeManager(this.baseDir);
    this.dmrOverridesMgr = new DmrOverridesManager(this.baseDir, this.prefsMgr.preferences.dmrOverridesFile);
    const configuredCacheDir = this.prefsMgr.preferences.cacheDir;
    this.bmClient = new BrandMeisterClient({
      cacheDir: getSourceCacheDir("brandmeister", this.baseDir, configuredCacheDir),
      apiKey: this.prefsMgr.tokens.brandMeisterApiKey,
      offlineOnly: this.offlineOnly,
    });
    this.tgifClient = new TgifClient({
      apiKey: this.prefsMgr.tokens.tgifApiKey,
      offlineOnly: this.offlineOnly,
    });
    this.geocoder = new GeocodingProvider(this.offlineOnly);
    this.repeaterProvider = new RepeaterBookProvider({
      cacheDir: getSourceCacheDir("repeaterbook", this.baseDir, configuredCacheDir),
      apiKey: this.prefsMgr.tokens.repeaterBookApiKey,
      userAgent: this.prefsMgr.tokens.repeaterBookUserAgent,
      maxAgeDays: this.prefsMgr.preferences.repeaterMaxAgeDays,
      offlineOnly: this.offlineOnly,
    });
    this.airportsProvider = new AirportsProvider();
    this.radioIdProvider = new RadioIdProvider(
      this.offlineOnly,
      getSourceCacheDir("radioid", this.baseDir, configuredCacheDir),
    );
    this.lookupService = new CallsignLookupService(
      this.prefsMgr.tokens.qrzUsername,
      this.prefsMgr.tokens.qrzPassword,
      path.basename(path.dirname(this.baseDir)).toLowerCase() === "w5cdn"
        ? path.resolve(this.baseDir, "..", "shared")
        : path.join(this.baseDir, "shared"),
    );
    this.nwsService = new NwsAlertsService(this.offlineOnly);
    this.session = new ActivePlanSessionState();

    if (opts?.loadPersistedSession !== false) {
      this.loadSession();
    }
  }

  /**
   * Handles session file path.
   */
  sessionFilePath(): string {
    return getSessionFile(this.baseDir);
  }

  /**
   * Saves session.
   */
  saveSession(): boolean {
    const filePath = this.sessionFilePath();
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(this.session.toPersistedDict(), null, 2), "utf-8");
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Loads session.
   */
  loadSession(): boolean {
    const filePath = this.sessionFilePath();
    if (!fs.existsSync(filePath)) return false;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      const restored = ActivePlanSessionState.fromPersistedDict(parsed);
      if (restored.codeplug) {
        this.session = restored;
        this.reconcileSessionRadioSpec();
        return true;
      }
    } catch {
      // Ignore corrupt session
    }
    return false;
  }

  /**
   * Reconciles any active persisted session against the authoritative TargetRadioSpec
   * currently loaded in RadioManager (e.g. after app upgrades or radio profile edits).
   * Strips unsupported bands, removes TEMPLATE:gmrs_channels when GMRS is unsupported,
   * and drops any cached codeplug/map channels on unsupported bands.
   */
  reconcileSessionRadioSpec(): boolean {
    const sess = this.session;
    if (!sess.recipe || !sess.codeplug || !sess.radio_spec) {
      return false;
    }

    const currentSpec = this.radioMgr.hasRadio(sess.radio_spec.id)
      ? this.radioMgr.getRadio(sess.radio_spec.id)
      : sess.radio_spec;

    const specChanged = JSON.stringify(currentSpec) !== JSON.stringify(sess.radio_spec);
    const mode = String(sess.recipe.mode || "ROUTE_CORRIDOR").toUpperCase();
    const isAviation = mode === "AVIATION_PLANNER";

    const lowerToCanonical = new Map<string, string>();
    for (const band of currentSpec.supportedBands || []) {
      const clean = String(band || "").trim();
      const key = clean.toLowerCase();
      if (clean && !lowerToCanonical.has(key)) {
        lowerToCanonical.set(key, clean);
      }
    }
    const supportsGmrs = lowerToCanonical.has("gmrs");

    // 1. Reconcile sequence_order (strip GMRS standard template if radio does not support GMRS)
    const nextSeq = supportsGmrs
      ? [...sess.recipe.sequence_order]
      : sess.recipe.sequence_order.filter((k) => k !== "TEMPLATE:gmrs_channels");
    const seqChanged = JSON.stringify(nextSeq) !== JSON.stringify(sess.recipe.sequence_order);

    // 2. Reconcile active bands strictly against currentSpec.supportedBands
    const nextBands: string[] = [];
    const seenNextBands = new Set<string>();
    for (const rawBand of sess.recipe.radio_target.bands || []) {
      const key = String(rawBand || "").trim().toLowerCase();
      if (!key || seenNextBands.has(key)) continue;
      if (lowerToCanonical.has(key)) {
        seenNextBands.add(key);
        nextBands.push(lowerToCanonical.get(key)!);
      } else if (isAviation && key === "airband") {
        seenNextBands.add("airband");
        nextBands.push("Airband");
      }
    }
    if (nextBands.length === 0) {
      if (isAviation) {
        const hasTemplates = nextSeq.some((k) => k.startsWith("TEMPLATE:"));
        nextBands.push(
          ...(hasTemplates
            ? Array.from(new Set([...currentSpec.supportedBands, "Airband"]))
            : ["Airband"]),
        );
      } else {
        const isGmrsOnly = supportsGmrs && !lowerToCanonical.has("2m");
        const hasGmrsTemplate = nextSeq.includes("TEMPLATE:gmrs_channels");
        const fallback = currentSpec.supportedBands.filter((b) => {
          const low = b.toLowerCase();
          if (low === "airband") return false;
          if (low === "gmrs" && !isGmrsOnly && !hasGmrsTemplate) return false;
          return true;
        });
        nextBands.push(...(fallback.length > 0 ? fallback : [...currentSpec.supportedBands]));
      }
    }
    const bandsChanged = JSON.stringify(nextBands) !== JSON.stringify(sess.recipe.radio_target.bands);

    // 3. Reconcile supported modes (preserve user's selected subset of supported modes)
    const allowedSupportedModes = normalizeSupportedModes(currentSpec.supportedModes, isAviation);
    const allowedModeSet = new Set(allowedSupportedModes);
    const filteredExistingModes = normalizeSupportedModes(sess.recipe.radio_target.modes || [], false).filter((m) =>
      allowedModeSet.has(m),
    );
    const nextModes =
      filteredExistingModes.length > 0
        ? filteredExistingModes
        : defaultModesForRadio(currentSpec, nextBands, sess.recipe.mode);
    const modesChanged = JSON.stringify(nextModes) !== JSON.stringify(sess.recipe.radio_target.modes);

    // 4. Filter any cached channels on bands no longer supported by the radio
    const allowedChannelBands = new Set<string>(lowerToCanonical.keys());
    if (isAviation) allowedChannelBands.add("airband");

    const origChannels = sess.codeplug.channels;
    const keptIndices: number[] = [];
    if (allowedChannelBands.size > 0) {
      origChannels.forEach((ch, idx) => {
        if (allowedChannelBands.has(channelBand(ch.rxFreq).toLowerCase())) {
          keptIndices.push(idx);
        }
      });
    } else {
      origChannels.forEach((_, idx) => keptIndices.push(idx));
    }
    const channelsChanged = keptIndices.length !== origChannels.length;

    if (!specChanged && !seqChanged && !bandsChanged && !modesChanged && !channelsChanged) {
      return false;
    }

    sess.radio_spec = currentSpec;
    sess.recipe = {
      ...sess.recipe,
      sequence_order: nextSeq,
      radio_target: {
        ...sess.recipe.radio_target,
        radio_id: currentSpec.id,
        programmer_format: currentSpec.programmerType,
        bands: nextBands,
        modes: nextModes,
      },
    };

    if (channelsChanged) {
      const startSlot = Math.max(0, currentSpec.startChannel ?? 1);
      const filteredChannels = keptIndices.map((i, idx) => ({
        ...origChannels[i],
        number: startSlot + idx,
      }));
      sess.codeplug = {
        name: sess.codeplug.name,
        channels: filteredChannels,
      };
      if (sess.raw_channels.length === origChannels.length) {
        sess.raw_channels = keptIndices.map((i, idx) => ({
          ...sess.raw_channels[i],
          number: startSlot + idx,
        }));
      }
    }

    // Recompute summary band_counts & drop unsupported bands from map_data.channels
    const counts: Record<string, number> = {};
    for (const b of nextBands) counts[b] = 0;
    for (const ch of sess.codeplug.channels) {
      const b = channelBand(ch.rxFreq);
      counts[b] = (counts[b] ?? 0) + 1;
    }
    sess.summary_data = {
      ...sess.summary_data,
      band_counts: counts,
    };

    if (Array.isArray(sess.map_data.channels)) {
      const activeBandKeys = new Set(nextBands.map((b) => b.toLowerCase()));
      sess.map_data = {
        ...sess.map_data,
        channels: (sess.map_data.channels as Array<Record<string, unknown>>).filter((mc) => {
          const bandKey = String(mc.band || "").toLowerCase();
          return !bandKey || (allowedChannelBands.has(bandKey) && (activeBandKeys.has(bandKey) || (counts[String(mc.band)] ?? 0) > 0));
        }),
      };
    }

    this.saveSession();
    return true;
  }

  /**
   * Updates all per-source cache directories (`radioid/`, `brandmeister/`, `repeaterbook/`)
   * whenever the configured cache root changes.
   */
  updateCacheDirs(configuredCacheDir?: string | null): string {
    const root = getCacheDir(this.baseDir, configuredCacheDir);
    this.bmClient.setCacheDir(getSourceCacheDir("brandmeister", this.baseDir, configuredCacheDir));
    this.repeaterProvider.setCacheDir(getSourceCacheDir("repeaterbook", this.baseDir, configuredCacheDir));
    this.radioIdProvider.setCacheDir(getSourceCacheDir("radioid", this.baseDir, configuredCacheDir));
    return root;
  }

  /**
   * Handles reload all.
   */
  reloadAll(): void {
    ensureConfigDirectories(this.baseDir);
    this.prefsMgr = new PreferencesManager(this.baseDir);
    this.radioMgr = new RadioManager(this.baseDir);
    this.templateMgr = new TemplateManager(this.baseDir);
    this.recipeMgr = new RecipeManager(this.baseDir);
    this.dmrOverridesMgr = new DmrOverridesManager(this.baseDir, this.prefsMgr.preferences.dmrOverridesFile);
    this.updateCacheDirs(this.prefsMgr.preferences.cacheDir);
    this.bmClient.apiKey = this.prefsMgr.tokens.brandMeisterApiKey;
    this.tgifClient.apiKey = this.prefsMgr.tokens.tgifApiKey;
    this.repeaterProvider.apiKey = this.prefsMgr.tokens.repeaterBookApiKey;
    this.repeaterProvider.userAgent = this.prefsMgr.tokens.repeaterBookUserAgent;
    this.repeaterProvider.lastStatus = this.prefsMgr.tokens.repeaterBookApiKey ? "CONFIGURED" : "NO_KEY";
    this.lookupService = new CallsignLookupService(
      this.prefsMgr.tokens.qrzUsername,
      this.prefsMgr.tokens.qrzPassword,
      path.basename(path.dirname(this.baseDir)).toLowerCase() === "w5cdn"
        ? path.resolve(this.baseDir, "..", "shared")
        : path.join(this.baseDir, "shared"),
    );
    this.reconcileSessionRadioSpec();
  }
}
