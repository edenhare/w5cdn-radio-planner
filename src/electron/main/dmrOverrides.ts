/**
 * @file src/electron/main/dmrOverrides.ts — Local DMR Repeater Override YAML loader, validator, indexer, and manager.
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
import { cleanSingleLine } from "../shared/sanitize";
import { ApiError, DmrCallType, DmrOverrideEntry, DmrTalkgroupEntry } from "../shared/types";
import { dumpYamlText, parseYamlText } from "../shared/yamlDiagnostics";
import { getConfigDir, getDmrOverridesFile } from "./paths";

/**
 * Builds the canonical fallback composite key `{output_freq}_{callsign}` for repeaters
 * that do not have a 6-digit DMR Repeater ID in RepeaterBook.
 */
export function buildDmrCompositeKey(outputFreq: number, callsign: string): string {
  const freq = Number.isFinite(outputFreq) ? outputFreq.toFixed(4) : "0.0000";
  const call = cleanSingleLine(callsign, 24).toUpperCase().replace(/\s+/g, "");
  return `${freq}_${call}`;
}

/**
 * Normalizes a 6-digit (or numeric) DMR Repeater ID string, returning undefined if invalid.
 */
export function normalizeDmrRepeaterId(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  const digits = String(raw).trim().replace(/\D+/g, "");
  if (digits.length >= 4 && digits.length <= 10) return digits;
  return undefined;
}

/**
 * Normalizes and validates a single DMR talkgroup entry from YAML or API payload.
 */
export function normalizeDmrTalkgroupEntry(raw: unknown, contextLabel = "talkgroup"): DmrTalkgroupEntry {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ApiError(400, `${contextLabel}: talkgroup entry must be an object.`);
  }
  const obj = raw as Record<string, unknown>;
  const tgNum = Number(obj.tg ?? obj.id ?? obj.talkgroup);
  if (!Number.isFinite(tgNum) || tgNum < 1 || tgNum > 16777215) {
    throw new ApiError(400, `${contextLabel}: invalid talkgroup number (must be 1..16777215).`);
  }
  const tg = Math.round(tgNum);
  const tsRaw = Number(obj.ts ?? obj.slot ?? obj.timeSlot ?? 1);
  if (tsRaw !== 1 && tsRaw !== 2) {
    throw new ApiError(400, `${contextLabel}: invalid timeslot '${obj.ts ?? obj.slot}' (must be 1 or 2).`);
  }
  const name = cleanSingleLine(obj.name ?? `TG ${tg}`, 48) || `TG ${tg}`;
  const isStatic = obj.static === undefined ? true : Boolean(obj.static);
  const rawCallType = String(obj.call_type ?? obj.callType ?? "Group").trim().toLowerCase();
  const call_type: DmrCallType = rawCallType === "private" || rawCallType === "private call" ? "Private" : "Group";
  const rawNet = obj.network !== undefined && obj.network !== null ? cleanSingleLine(obj.network, 48) : "";
  return {
    tg,
    name,
    ts: tsRaw as 1 | 2,
    static: isStatic,
    call_type,
    ...(rawNet ? { network: rawNet } : {}),
  };
}

/**
 * Validates and normalizes a single DMR repeater override entry.
 */
export function validateDmrOverrideEntry(
  raw: unknown,
  inferredKey?: string,
  contextLabel = "dmr_overrides.yaml",
): DmrOverrideEntry {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ApiError(400, `${contextLabel}: override entry must be a mapping/object.`);
  }
  const obj = raw as Record<string, unknown>;

  let id = normalizeDmrRepeaterId(obj.id ?? obj.repeater_id ?? obj.dmr_id);
  let inferredFreq: number | null = null;
  let inferredCallsign = "";

  if (inferredKey) {
    const trimmedKey = inferredKey.trim();
    if (/^\d{4,10}$/.test(trimmedKey)) {
      id = id ?? trimmedKey;
    } else if (trimmedKey.includes("_")) {
      const idx = trimmedKey.indexOf("_");
      const freqPart = Number(trimmedKey.slice(0, idx));
      const callPart = trimmedKey.slice(idx + 1).trim();
      if (Number.isFinite(freqPart) && freqPart > 0) inferredFreq = freqPart;
      if (callPart) inferredCallsign = callPart;
    }
  }

  const callsign = cleanSingleLine(obj.callsign ?? inferredCallsign, 24).toUpperCase();
  if (!callsign) {
    throw new ApiError(400, `${contextLabel}: override entry is missing required 'callsign'.`);
  }

  const outputFreqRaw = obj.output_freq ?? obj.outputFreq ?? obj.rxFreq ?? inferredFreq;
  const output_freq = Number(outputFreqRaw);
  if (!Number.isFinite(output_freq) || output_freq <= 0 || output_freq >= 3000) {
    throw new ApiError(400, `${contextLabel} (${callsign}): invalid 'output_freq' (must be MHz between 0 and 3000).`);
  }

  const offsetRaw = obj.offset ?? 0;
  const offset = Number(offsetRaw);
  if (!Number.isFinite(offset) || offset < -100 || offset > 100) {
    throw new ApiError(400, `${contextLabel} (${callsign}): invalid 'offset'.`);
  }

  const ccRaw = obj.color_code ?? obj.colorCode ?? 1;
  const color_code = Math.round(Number(ccRaw));
  if (!Number.isFinite(color_code) || color_code < 0 || color_code > 15) {
    throw new ApiError(400, `${contextLabel} (${callsign}): invalid 'color_code' (must be 0..15).`);
  }

  const network = cleanSingleLine(obj.network ?? "Local", 48) || "Local";
  const zoneNameRaw = obj.zone_name ?? obj.zoneName;
  const zone_name = zoneNameRaw !== undefined && zoneNameRaw !== null ? cleanSingleLine(zoneNameRaw, 64) : "";
  const notes = obj.notes !== undefined && obj.notes !== null ? cleanSingleLine(obj.notes, 240) : undefined;

  const rawTgs = obj.talkgroups;
  if (!Array.isArray(rawTgs) || rawTgs.length === 0) {
    throw new ApiError(400, `${contextLabel} (${callsign}): 'talkgroups' must be a non-empty list.`);
  }
  const talkgroups = rawTgs.map((t, i) =>
    normalizeDmrTalkgroupEntry(t, `${contextLabel} (${callsign}) talkgroups[${i}]`),
  );

  const entry: DmrOverrideEntry = {
    ...(id ? { id } : {}),
    callsign,
    output_freq: Number(output_freq.toFixed(5)),
    offset: Number(offset.toFixed(5)),
    color_code,
    network,
    ...(zone_name ? { zone_name } : {}),
    talkgroups,
    ...(notes ? { notes } : {}),
  };
  return entry;
}

/**
 * Parses and strictly validates a DMR overrides YAML document.
 * Supports:
 *   1. `repeaters: [...]` or `overrides: [...]` list format
 *   2. Top-level mapping keyed by 6-digit DMR Repeater ID or `{output_freq}_{callsign}`
 */
export function validateDmrOverridesYaml(yamlText: string, filename = "dmr_overrides.yaml"): DmrOverrideEntry[] {
  const trimmed = (yamlText || "").trim();
  if (!trimmed) return [];

  const parsed = parseYamlText(trimmed, filename);
  const listSource = Array.isArray(parsed.repeaters)
    ? parsed.repeaters
    : Array.isArray(parsed.overrides)
      ? parsed.overrides
      : null;

  if (listSource !== null) {
    return listSource.map((item, idx) =>
      validateDmrOverrideEntry(item, undefined, `${filename} repeaters[${idx}]`),
    );
  }

  // Mapping format: either under `repeaters:` / `overrides:` object or top-level keyed map
  const mapSource =
    parsed.repeaters && typeof parsed.repeaters === "object" && !Array.isArray(parsed.repeaters)
      ? (parsed.repeaters as Record<string, unknown>)
      : parsed.overrides && typeof parsed.overrides === "object" && !Array.isArray(parsed.overrides)
        ? (parsed.overrides as Record<string, unknown>)
        : parsed;

  const entries: DmrOverrideEntry[] = [];
  for (const [k, v] of Object.entries(mapSource)) {
    if (k === "version" || k === "description" || k === "schema_version") continue;
    entries.push(validateDmrOverrideEntry(v, k, `${filename}[${k}]`));
  }
  return entries;
}

/**
 * Serializes DMR override entries into a clean, hand-editable YAML file keyed primarily
 * by 6-digit DMR Repeater ID with `{output_freq}_{callsign}` fallback keys.
 */
export function serializeDmrOverridesToYaml(entries: DmrOverrideEntry[]): string {
  const repeatersMap: Record<string, Record<string, unknown>> = {};
  for (const entry of entries) {
    const key = entry.id || buildDmrCompositeKey(entry.output_freq, entry.callsign);
    const body: Record<string, unknown> = {
      ...(entry.id ? { id: entry.id } : {}),
      callsign: entry.callsign,
      output_freq: entry.output_freq,
      offset: entry.offset,
      color_code: entry.color_code,
      network: entry.network,
      ...(entry.zone_name ? { zone_name: entry.zone_name } : {}),
      ...(entry.notes ? { notes: entry.notes } : {}),
      talkgroups: entry.talkgroups.map((tg) => ({
        tg: tg.tg,
        name: tg.name,
        ts: tg.ts,
        static: tg.static,
        call_type: tg.call_type,
        ...(tg.network ? { network: tg.network } : {}),
      })),
    };
    repeatersMap[key] = body;
  }
  return dumpYamlText(
    { repeaters: repeatersMap },
    "W5CDN RadioPlanner — Local DMR Repeater Overrides (indexed by 6-digit DMR ID or output_freq_callsign)",
  );
}

/**
 * Manages loading, indexing, CRUD, and YAML import/export for the user-maintained
 * local DMR repeater override file (`dmr_overrides.yaml`).
 */
export class DmrOverridesManager {
  readonly baseDir: string;
  private filePath: string;
  private entries: DmrOverrideEntry[] = [];
  private byId: Map<string, DmrOverrideEntry> = new Map();
  private byCompositeKey: Map<string, DmrOverrideEntry> = new Map();

  constructor(baseDir = getConfigDir(), configuredPath?: string | null) {
    this.baseDir = baseDir;
    this.filePath = getDmrOverridesFile(baseDir, configuredPath);
    this.reload();
  }

  /**
   * Returns the resolved path of the active DMR overrides YAML file.
   */
  getFilePath(): string {
    return this.filePath;
  }

  /**
   * Updates the configured overrides file path and reloads entries from disk.
   */
  setConfiguredPath(configuredPath?: string | null): void {
    const nextPath = getDmrOverridesFile(this.baseDir, configuredPath);
    if (nextPath !== this.filePath) {
      this.filePath = nextPath;
    }
    this.reload();
  }

  /**
   * Reloads and re-indexes all overrides from disk.
   */
  reload(): DmrOverrideEntry[] {
    this.entries = [];
    this.byId.clear();
    this.byCompositeKey.clear();

    if (!fs.existsSync(this.filePath)) {
      return [];
    }
    try {
      const rawText = fs.readFileSync(this.filePath, "utf-8");
      const parsed = validateDmrOverridesYaml(rawText, path.basename(this.filePath));
      this.indexEntries(parsed);
    } catch {
      // Keep empty index if file is corrupt so workspace remains usable
      this.entries = [];
      this.byId.clear();
      this.byCompositeKey.clear();
    }
    return this.listEntries();
  }

  private indexEntries(list: DmrOverrideEntry[]): void {
    this.entries = list.map((e) => ({
      ...e,
      talkgroups: e.talkgroups.map((t) => ({ ...t })),
    }));
    this.byId.clear();
    this.byCompositeKey.clear();
    for (const entry of this.entries) {
      if (entry.id) {
        this.byId.set(entry.id, entry);
      }
      this.byCompositeKey.set(buildDmrCompositeKey(entry.output_freq, entry.callsign), entry);
    }
  }

  /**
   * Returns all loaded override entries sorted by callsign then frequency.
   */
  listEntries(): Array<DmrOverrideEntry & { key: string; compositeKey: string }> {
    return this.entries
      .map((entry) => {
        const compositeKey = buildDmrCompositeKey(entry.output_freq, entry.callsign);
        return {
          ...entry,
          key: entry.id || compositeKey,
          compositeKey,
          talkgroups: entry.talkgroups.map((t) => ({ ...t })),
        };
      })
      .sort((a, b) => a.callsign.localeCompare(b.callsign) || a.output_freq - b.output_freq);
  }

  /**
   * Looks up a matching override primarily by 6-digit DMR Repeater ID (string),
   * falling back to the composite `{output_freq}_{callsign}` key.
   */
  findMatch(
    repeaterId: string | null | undefined,
    outputFreq: number,
    callsign: string | null | undefined,
  ): DmrOverrideEntry | null {
    const cleanId = normalizeDmrRepeaterId(repeaterId);
    if (cleanId && this.byId.has(cleanId)) {
      return this.byId.get(cleanId) ?? null;
    }
    if (callsign && Number.isFinite(outputFreq) && outputFreq > 0) {
      const compKey = buildDmrCompositeKey(outputFreq, callsign);
      if (this.byCompositeKey.has(compKey)) {
        return this.byCompositeKey.get(compKey) ?? null;
      }
    }
    return null;
  }

  /**
   * Saves the full set of override entries to disk and refreshes the in-memory index.
   */
  saveEntries(entries: DmrOverrideEntry[]): string {
    const validated = entries.map((e, i) => validateDmrOverrideEntry(e, e.id, `override[${i}]`));
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const yamlText = serializeDmrOverridesToYaml(validated);
    fs.writeFileSync(this.filePath, yamlText, "utf-8");
    this.indexEntries(validated);
    return this.filePath;
  }

  /**
   * Inserts or updates a single override entry (matching by originalKey, id, or composite key).
   */
  upsertEntry(rawEntry: unknown, originalKey?: string): DmrOverrideEntry {
    const entry = validateDmrOverrideEntry(rawEntry, undefined, "dmr_override");
    const nextComp = buildDmrCompositeKey(entry.output_freq, entry.callsign);
    const nextKey = entry.id || nextComp;
    const matchTarget = originalKey ? originalKey.trim() : nextKey;

    const remaining = this.entries.filter((existing) => {
      const existingComp = buildDmrCompositeKey(existing.output_freq, existing.callsign);
      const existingKey = existing.id || existingComp;
      if (existingKey === matchTarget || existingComp === matchTarget) return false;
      if (entry.id && existing.id === entry.id) return false;
      if (existingComp === nextComp) return false;
      return true;
    });
    remaining.push(entry);
    this.saveEntries(remaining);
    return entry;
  }

  /**
   * Deletes an override entry by its 6-digit DMR ID or composite `{output_freq}_{callsign}` key.
   */
  deleteEntry(key: string): boolean {
    const target = (key || "").trim();
    if (!target) return false;
    const before = this.entries.length;
    const remaining = this.entries.filter((existing) => {
      const comp = buildDmrCompositeKey(existing.output_freq, existing.callsign);
      const primary = existing.id || comp;
      return primary !== target && comp !== target && existing.id !== target;
    });
    if (remaining.length === before) return false;
    this.saveEntries(remaining);
    return true;
  }

  /**
   * Exports the current overrides as hand-editable YAML text.
   */
  exportYaml(): { filename: string; yaml: string } {
    const filename = path.basename(this.filePath) || "dmr_overrides.yaml";
    const yaml = serializeDmrOverridesToYaml(this.entries);
    return { filename, yaml };
  }

  /**
   * Strictly validates and imports overrides from YAML text (merging or replacing existing entries).
   */
  importYaml(yamlText: string, filename = "dmr_overrides.yaml", mode: "merge" | "replace" = "merge"): DmrOverrideEntry[] {
    const imported = validateDmrOverridesYaml(yamlText, filename);
    if (mode === "replace") {
      this.saveEntries(imported);
      return imported;
    }
    for (const item of imported) {
      this.upsertEntry(item);
    }
    return imported;
  }
}
