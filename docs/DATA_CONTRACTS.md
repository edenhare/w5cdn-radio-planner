# W5CDN Amateur Radio Desktop Suite — Cross-App Data Contracts & DTO Specification

**Copyright (C) 2026 Eden Blackfoot-Hare (Eden Hare), W5CDN. All rights reserved.**  
**License:** `GPL-3.0-only`

This document defines the canonical data structures, file schemas, and Main-to-Renderer IPC/API Data Transfer Object (DTO) contracts enforced across the **W5CDN Amateur Radio Desktop Suite**:

- **[w5cdn-suite-core](https://github.com/edenhare/w5cdn-suite-core)** (`src/contracts.ts`, `src/suitePreferences.ts`, `src/arrl.ts`, `src/lookup.ts`, `src/suiteLauncher.ts`, `src/windowState.ts`)
- **[w5cdn-nts-traffic](https://github.com/edenhare/w5cdn-nts-traffic)** (`src/shared/types.ts`, `src/main/ipc.ts`)
- **[w5cdn-net-logger](https://github.com/edenhare/w5cdn-net-logger)** (`src/electron/shared/types.ts`, `src/electron/main/router.ts`)
- **[w5cdn-radio-planner](https://github.com/edenhare/w5cdn-radio-planner)** (`src/electron/shared/types.ts`, `src/electron/main/router.ts`)

---

## 1. Shared Cross-App File Contracts (`<AppData>/W5CDN/shared/`)

1. **`W5CDN/shared/config.txt`** (`SuiteSharedPreferences` — validated via `validateSharedSuitePreferencesContract`)
2. **`W5CDN/shared/operators-cache.json`** (`CallsignLookupResult` map — validated via `validateSharedOperatorCacheContract`)
3. **`W5CDN/shared/suite-apps.json`** (`SuiteAppRegistryEntry` map — validated via `validateSuiteAppRegistryContract`)
4. **`window-state.json`** (`SuiteWindowState` — persistent Electron window geometry)

---

## 2. Cross-App Repeater Preset Handoff (`RadioPlanner` ↔ `Net Logger`)

- **Contract Type**: `SuiteRepeaterPreset` (`w5cdn-suite-core/src/contracts.ts`)
- **Runtime Validators**: `validateSuiteRepeaterPresetContract(raw)` and `parseNetLoggerRepeaterPresetsJson(rawJson)`
- **Export from RadioPlanner**: `GET /api/codeplug/channels/:slot/net-logger-preset` (and **NetLog** button on every codeplug row)
- **Import into RadioPlanner**: `POST /api/templates/import` (Preset Templates → **Import** → `.json`)

```json
{
  "schema_version": 1,
  "source_app": "W5CDN RadioPlanner",
  "net_type": "Skywarn",
  "name": "Tyler 146.94",
  "callsign": "W5ETX",
  "frequency": "146.94",
  "band": "2m",
  "mode": "FM",
  "tone_offset": "PL 136.5 Hz, -0.600",
  "city": "Tyler",
  "state": "TX",
  "notes": "East Texas Skywarn Primary"
}
```

---

## 3. Main-to-Renderer API & YAML Schema Contracts (`w5cdn-radio-planner`)

- **`CodeplugChannel` (CIR — Common Intermediate Representation)**: Canonical in-memory channel representation normalized across Route Corridor, Radial Proximity, Aviation Planner, and Preset Template blocks before target radio hardware filtering and LCD naming truncation.
- **`RadioProfile` (`radios/*.yaml`)**: Strict YAML schema enforcing `id`, `brand`, `model`, `maxChannels`, `maxNameLength`, `supportedBands`, `supportedModes`, and optional `customColumns` vendor CPS mappings.
- **`PresetTemplate` (`templates/*.yaml`)**: Strict YAML/CSV/JSON schema for reusable channel blocks.
- **`ConfigurationRecipe` (`recipes/*.yaml`)**: Radio-agnostic travel corridor, radial proximity, or aviation plan recipe.
