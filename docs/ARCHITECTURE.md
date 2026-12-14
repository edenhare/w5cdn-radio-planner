# W5CDN RadioPlanner (`v0.4.0`) — Architecture & Operator Guide

![W5CDN RadioPlanner Architecture Diagram](architecture.png)

> **Editable draw.io Diagram:** Both [`docs/architecture.drawio`](architecture.drawio) and [`docs/architecture.png`](architecture.png) contain embedded draw.io (`<mxfile>`) vector graph models. Open either file directly in [**draw.io**](https://app.diagrams.net/) or the VS Code Draw.io Integration extension to view, rearrange, or edit any node, swimlane, or data flow.

---

## 1. Application Overview

**W5CDN RadioPlanner** (`v0.4.0`) is an offline-first **Travel Route Corridor, Radial Proximity, and Local Aviation Radio Codeplug Studio** for Windows and Linux built with **Electron + TypeScript** and powered by [`w5cdn-suite-core`](https://github.com/edenhare/w5cdn-suite-core) (`v0.6.0`).

It is designed for amateur radio operators, GMRS travelers, emergency communications teams, and aviation monitors who want to:
- Generate **Highway Route Corridor** codeplugs across multiple waypoints (filtering repeaters within a configurable perpendicular corridor width and ordering them along the direction of travel).
- Generate **Radial Proximity Search** codeplugs around any city, ZIP code, or coordinates with concentric distance rings (`Ring 1`–`Ring 4`).
- Generate **Local Aviation Planner** codeplugs discovering nearby airfields and VHF AM Airband frequencies (`ATIS`, `AWOS`, `CTAF`, `TOWER`, `GROUND`, `APPROACH`, `UNICOM`).
- Switch **Target Radios** live (e.g., AnyTone AT-778UV, Baofeng 5RM, Baofeng UV-5G Plus GMRS, Yaesu FT-65R, Icom IC-2730A, or custom user radios) with automatic band filtering and **LCD Channel Name Condensation** (`CITY_FREQ`, `CALLSIGN_FREQ`, `CALLSIGN`, `CITY`, `STANDARD`) tailored to each radio's character limit (`maxNameLength`).
- Edit and share **Hand-Editable YAML Configuration Files** (`radios/*.yaml`, `templates/*.yaml`, `recipes/*.yaml`, `preferences.yaml`) with line- and column-accurate diagnostic error reporting.
- Export programmer-ready **CHIRP (21-column)**, **RT Systems**, or **Custom CIR Column Mapping CSV** files and printable **Pocket Reference Cards**.

---

## 2. System Architecture & Process Model

1. **In-Process `app://local/` Custom Protocol (`src/electron/main/main.ts`)**:
   - Registers `app://` as a privileged scheme and routes all static UI assets (including vendored offline **Leaflet** maps) and `/api/*` REST requests directly in-process via `ApiRouter`—requiring zero localhost TCP ports.
   - Enforces a single-instance lock (`app.requestSingleInstanceLock()`), persists window size/position/maximized state in `window-state.json` (debounced on resize/move and flushed on close), and routes external HTTP/HTTPS links through `sanitizeHttpUrl()` + `shell.openExternal()`.
2. **Spatial & Codeplug Assembly Engines (`src/electron/main/router.ts`, `engines/*`)**:
   - **`RouteCorridorEngine`**: Projects repeater coordinates onto multi-segment geodesic route polylines to filter by perpendicular distance and sort by cumulative along-track mileage.
   - **`ProximityEngine`**: Computes radial Haversine distance and bearing from a center coordinate and groups channels into concentric distance rings.
   - **`AviationEngine`**: Discovers nearby airports from the built-in offline dataset and assembles VHF AM airband channels.
   - **`SequenceOrganizer` & `NameCondenser`**: Combines preset templates (`TEMPLATE:calling_channels`, `TEMPLATE:noaa_wx_channels`, `TEMPLATE:gmrs_channels`) with discovered repeaters, filters unsupported hardware bands/modes, and condenses LCD names to the target radio's character limit and allowed character set.
3. **YAML Workspace & Diagnostic Validator (`src/electron/main/managers.ts`, `src/electron/shared/yamlDiagnostics.ts`)**:
   - Manages `RadioManager`, `TemplateManager`, `RecipeManager`, and `PreferencesManager` backed by human-readable `.yaml` files in `%APPDATA%\W5CDN\RadioPlanner`.
   - `YamlDiagnosticError` provides exact line/column numbers, source snippets (`>> 14 | ...`), and fix suggestions whenever a hand-edited YAML file has a syntax or schema error.

---

## 3. Inter-Relationships Across the W5CDN Suite

| Sibling Application | Shared Mechanism | How They Work Together |
| :--- | :--- | :--- |
| **[W5CDN Net Logger](https://github.com/edenhare/w5cdn-net-logger)** (`v0.3.0+`) | **Repeater Preset & Net Defaults Interop** | On any repeater row in **RadioPlanner**'s codeplug table, click the **Net Logger** button to copy a ready-to-use Net Logger repeater preset JSON (`frequency`, `band`, `mode`, `tone_offset`). In reverse, open **Templates → Import** in **RadioPlanner** to import a Net Logger `net_type_defaults` JSON directly into a reusable channel template. |
| **Net Logger & [W5CDN NTS Traffic Manager](https://github.com/edenhare/w5cdn-nts-traffic)** (`v0.2.0+`) | **Left-Rail Tool Launcher (`#suiteAppSwitcher`)** | The left rail (just above Help/Prefs) automatically detects whether **Net Logger** and/or **NTS Traffic Manager** are installed on your PC and renders **Logger** and **NTS** rail buttons to launch or focus them with one click. (If no sibling apps are installed, the section is hidden.) |
| **Net Logger & NTS Traffic** | **4-Group Shared Suite Preferences (`W5CDN/shared/config.txt`)** | Saving Preferences in **RadioPlanner** atomically updates `W5CDN/shared/config.txt` so Group 1 settings (**Amateur Callsign**, **Operator Name**, **Default QTH**, **Home Grid**, **Home County**, **Home State**, **Lookup Cache TTL**, **QRZ Username**) and Group 2 RadioPlanner defaults stay synchronized across the suite. |
| **Net Logger & NTS Traffic** | **Shared Offline Callsign Cache (`W5CDN/shared/operators-cache.json`)** | Any callsign looked up in **RadioPlanner** (in Preferences or the Channel Editor) is cached atomically in `W5CDN/shared/operators-cache.json` and immediately available offline in **Net Logger** and **NTS Traffic Manager** (and vice versa). |

---

## 4. "How Do I ..." — Operator Workflow Guide

### How do I build a travel corridor codeplug for a road trip?
- **Outcome:** A complete, along-track-ordered repeater and NOAA Weather Radio codeplug is assembled for your exact route and target radio, plotted on the interactive offline Leaflet map.
- **How to Achieve It:**
  1. In the **Plan Builder** panel, select **Route Corridor**.
  2. Enter two or more waypoints (e.g., `Tyler, TX`, `Shreveport, LA`, `Jackson, MS`)—click **+ Add Stop** to add intermediate highway waypoints or **📍 Detect** to use your current location.
  3. Set the **Corridor Width** (e.g., `25 miles`), select your **Target Radio** (e.g., `Baofeng 5RM` or `AnyTone AT-778UV`), and choose which **Preset Templates** (`National Calling Channels`, `NOAA Weather Radio`) to include before or after the route repeaters.
  4. Click **Generate Codeplug Plan**. The map draws your route corridor and the channel table lists every repeater ordered from start to destination.

### How do I build a radial proximity or local aviation codeplug around my QTH or EOC?
- **Outcome:** Discovers all amateur/GMRS repeaters (grouped into concentric distance rings) or local airport VHF AM frequencies within your specified radius.
- **How to Achieve It:**
  1. Switch the planning mode tab in **Plan Builder** to **Proximity Search** or **Aviation Planner**.
  2. Enter your **Center Location** (City/State, ZIP code, or `lat, lon` coordinates) and **Search Radius** (e.g., `50 miles` for repeaters or `35 miles` for airfields).
  3. Click **Generate Codeplug Plan**. In Proximity mode, inspect the concentric distance rings on the map and summary; in Aviation mode, inspect all discovered airfields and `ATIS`/`CTAF`/`TOWER`/`UNICOM` frequencies.

### How do I switch target radios or change how channel names fit on my radio's LCD screen?
- **Outcome:** Channel names automatically re-condense to fit the new radio's character limit (`6`, `8`, `10`, `16` characters) and unsupported bands are filtered out automatically without re-fetching repeaters.
- **How to Achieve It:**
  1. In the active codeplug toolbar, change the **Target Radio** dropdown (e.g., switch from a 16-character mobile radio to an 8-character handheld or a GMRS-only radio).
  2. Change the **LCD Naming Format** dropdown (`City + Frequency`, `Callsign + Frequency`, `Callsign Only`, `City Only`, or `Standard`) and watch the live LCD preview badges update across every row.
  3. Toggle band chips (`2m`, `70cm`, `GMRS`, `WX`, `Airband`) to filter the active codeplug by band.

### How do I expand DMR repeaters into multiple talkgroup channels or edit/delete individual channels?
- **Outcome:** Each DMR repeater expands into dedicated channels for your configured talkgroups (e.g., `Local 9`, `Statewide`, `TAC 310`), and any unwanted channels can be edited or deleted with 20-step Undo protection.
- **How to Achieve It:**
  - **Expand DMR Talkgroups:** Configure your default talkgroups (`Name=TG:TS`) in **Preferences → Operator & Defaults → Default DMR Talkgroups**, then click **Expand DMR** in the codeplug toolbar.
  - **Edit a Channel:** Click **Edit** on any channel row to customize its LCD Name, RX/TX Frequency, CTCSS/DCS Tone, Power, or Comment, or click **Lookup** to resolve the trustee callsign.
  - **Delete & Undo:** Check one or more channels and click **Delete Selected** (slots renumber automatically). Click **↩ Undo** at any time to restore deleted channels from the 20-step undo history.

### How do I hand-edit or create a custom Radio Profile, Channel Template, or Recipe in YAML?
- **Outcome:** You can define a brand-new radio model (including custom CSV column mappings), custom simplex/repeater template, or replayable travel recipe in a text editor with strict validation.
- **How to Achieve It:**
  1. Click **Radios**, **Templates**, or **Recipes** (`Alt+S`) in the top bar.
  2. Click **Export YAML** on any existing item to download a clean `.yaml` file, or click **Preferences → Backup & Updates → 📂 Open Config Folder** to edit files directly in `%APPDATA%\W5CDN\RadioPlanner\{radios,templates,recipes}`.
  3. Re-import via **Import YAML** (or click **↻ Reload Configs from Disk**). If there is a typo or indentation error, RadioPlanner highlights the exact line, column, code snippet, and fix suggestion.

### How do I export my codeplug to CHIRP, RT Systems, or a printable Pocket Reference Card?
- **Outcome:** Produces a programmer-ready `.csv` file for flashing your radio and a compact frequency reference card for your go-bag or glovebox.
- **How to Achieve It:**
  1. Click **Export CSV** in the codeplug header, choose **RT Systems**, **CHIRP (21-Column)**, or your radio's **Custom Column Mapping**, and save via the native OS file dialog.
  2. Click **Pocket Card** in the codeplug header to view, **Copy Text**, **Save `.txt`**, or **Print** a formatted monospace frequency reference card.
