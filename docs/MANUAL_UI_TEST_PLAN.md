# W5CDN RadioPlanner — Reusable Manual UI & QA Test Plan

Use this test plan for every release candidate (`v0.4.0+`). Copy a fresh checklist per release or track each section directly in the release validation GitHub Issue.

> **Living Document Policy:** Whenever a pull request adds, changes, or removes UI workflows, modals, hotkeys, themes, YAML schemas, codeplug exports, cross-app suite integrations, or installation modes, update this file in the same PR so manual QA stays in sync with the codebase.

---

## Test Run Metadata

| Field | Value |
| :--- | :--- |
| **Release / Tag Tested** | `v0.4.0` (`w5cdn-suite-core` `v0.6.0`) |
| **Tester Callsign & Name** | |
| **Date (UTC)** | |
| **OS & Version** | *(e.g. Windows 11 24H2 / Ubuntu 24.04)* |
| **Install Mode(s)** | `[ ] Standalone Windows .exe` `[ ] Standalone Linux .AppImage` `[ ] Git + start.bat` `[ ] Git + start.sh` |
| **Display / Scale** | *(e.g. 1920×1080 @ 125%)* |
| **Overall Result** | `[ ] PASS` `[ ] PASS WITH MINOR ISSUES` `[ ] BLOCKED` |

> [!TIP]
> Keep Electron DevTools (`Ctrl+Shift+I` → **Console** & **Network** tabs) open during at least one full pass. Any uncaught JavaScript error or unexpected HTTP `500` on `app://local/` is an automatic test failure.

---

## Pre-Flight — Installation, Single-Instance Lock, Window State & Clean Shutdown

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **PF-01** | Fresh Install & First Launch | Launch **W5CDN RadioPlanner** (`W5CDN RadioPlanner.exe` / `start.bat` / `./start.sh`). | App window opens over `app://local/` with title **W5CDN RadioPlanner**, custom taskbar icon, and config directory initialized under `%APPDATA%\W5CDN\RadioPlanner` (or `~/.config/W5CDN/RadioPlanner`). Zero console errors. | `[ ]` |
| **PF-02** | Single-Instance Lock | While **W5CDN RadioPlanner** is running (and minimized), launch a second instance via shortcut or `start.bat`. | Second instance exits immediately and restores + focuses the existing **W5CDN RadioPlanner** window instead of opening a duplicate window. | `[ ]` |
| **PF-03** | Window Size, Position & Maximize Persistence | Resize and move the window (or maximize it), close the app, and relaunch. | `window-state.json` is written atomically (debounced on resize/move and flushed on close) and the app reopens at the exact saved dimensions, coordinates, or maximized state. | `[ ]` |
| **PF-04** | Linux Desktop Menu Entry *(Linux only)* | Run `./scripts/install_linux_desktop.sh`. | Installs `~/.local/share/applications/w5cdn-radio-planner.desktop` with LF line endings and launches cleanly from the desktop menu. | `[ ]` |
| **PF-05** | Clean Window Exit | Close the app window normally and wait 5 seconds. Check Task Manager / `ps`. | Electron app exits cleanly with no orphaned background process. | `[ ]` |

---

## Suite 0 — W5CDN Cross-App Suite Integration (`W5CDN/shared/`)

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **STE-01** | Left-Rail Tool Launcher Visibility (`#suiteAppSwitcher`) | Inspect the left rail (just above Help/Prefs) when at least 1 sibling app (**Net Logger** or **NTS Traffic Manager**) is installed vs when 0 sibling apps exist. | `#suiteAppSwitcher` displays rail buttons **only** for installed sibling apps (`Logger`, `NTS`). Missing apps are never shown; if 0 sibling apps exist, the section is completely hidden. No suite switcher appears in the top bar. | `[ ]` |
| **STE-02** | Cross-App Launch via Left Rail | Click **Logger** and **NTS** in the left rail just above Help/Prefs. | Sibling W5CDN app launches (or focuses if already open) and a confirmation toast is displayed. | `[ ]` |
| **STE-03** | Shared Suite Preferences (`W5CDN/shared/config.txt`) | Open **Preferences → Operator & Defaults**. Modify Group 1 settings (**Amateur Callsign**, **Operator Name**, **Default Place of Origin / QTH**, **Home Grid**, **Home County**, **Home State**, **Callsign Lookup Cache TTL**) and Group 2 settings (**Default Corridor Width**, **Default Proximity Radius**, **Default DMR Talkgroups**, **Default CSV Export Folder**). Save. | Values synchronize atomically with `W5CDN/shared/config.txt` and are reflected when opening **Net Logger** or **NTS Traffic Manager**. | `[ ]` |
| **STE-04** | Shared Offline Callsign Lookup Cache (`operators-cache.json`) | Look up a callsign (e.g. `W1AW`) via **🔍 Lookup** in Preferences or Channel Editor, then switch to **Net Logger** or **NTS Traffic Manager** offline and look up `W1AW`. | `W5CDN/shared/operators-cache.json` is updated atomically (with TTL/max-entry pruning) and sibling apps resolve the operator immediately offline. | `[ ]` |
| **STE-05** | Net Logger Repeater Preset Interop | Click **Net Logger** on a repeater channel row to copy a Net Logger repeater preset JSON; also test importing a Net Logger `net_type_defaults` JSON via **Templates → Import**. | Preset exports and imports cleanly between **RadioPlanner** and **Net Logger**. | `[ ]` |

---

## Suite 1 — Route Corridor, Proximity & Aviation Planning Modes

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **PLN-01** | Highway Route Corridor Plan | Select **Route Corridor**, enter waypoints `Tyler, TX` → `Shreveport, LA` → `Jackson, MS`, corridor width `25 mi`, and click **Generate Codeplug Plan**. | Waypoints geocode offline/online, corridor repeaters and NOAA WX stations assemble in along-track order, Leaflet map renders route polyline, and Summary shows cumulative mileage. | `[ ]` |
| **PLN-02** | Radial Proximity Search Plan | Select **Proximity Search**, enter center `Dallas, TX`, radius `50 mi`, and generate. | Repeaters are ordered radially from center; Leaflet map and Summary display concentric distance rings (`Ring 1`–`Ring 4`). | `[ ]` |
| **PLN-03** | Local Aviation Planner | Select **Aviation Planner**, enter center `Tyler, TX`, radius `35 mi`, and generate. | Nearby airfields (`KTYR`, etc.) and VHF AM Airband frequencies (`ATIS`, `AWOS`, `CTAF`, `TOWER`, `UNICOM`) populate on the map and channel table; non-airband target radios display a clear hardware preview notice. | `[ ]` |
| **PLN-04** | Saved Recipes Drawer (`Alt+S`) | Open **Recipes** drawer, save the active plan as a recipe, load an existing recipe back into the Plan Builder, export/import `.yaml`, and delete a test recipe. | Recipes persist as human-readable `.yaml` files in `recipes/` and round-trip cleanly. | `[ ]` |

---

## Suite 2 — Hardware Target Switching, LCD Condensation & Codeplug Editing

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **CPG-01** | Live Target Radio Switching & Band Filtering | Switch target radio across **AnyTone AT-778UV**, **Baofeng 5RM**, and **Baofeng UV-5G Plus (GMRS)**. | Unsupported bands are automatically filtered out, GMRS standard channels auto-include on GMRS radios, and LCD channel names re-condense to hardware character limits (`maxNameLength`). | `[ ]` |
| **CPG-02** | LCD Naming Format Live Previews | Switch **Channel Naming Format** across `CITY_FREQ`, `CALLSIGN_FREQ`, `CALLSIGN`, `CITY`, and `STANDARD`. | All channel LCD badges update live to match the selected condensation rule. | `[ ]` |
| **CPG-03** | Inline Channel Editor & Trustee Lookup | Click **Edit** on a channel row, modify LCD Name / Tone / Frequency, click **Lookup** on the repeater callsign, and save. | Channel row updates immediately and session persists across reload. | `[ ]` |
| **CPG-04** | Multi-Channel Delete & 20-Step Undo | Select 2 channels, click **Delete Selected**, verify channel numbers re-sequence; click **Undo**, and verify deleted channels restore to their original slots. | Bounded 20-step undo stack restores channels and map markers accurately. | `[ ]` |
| **CPG-05** | DMR Talkgroup Expansion | Select a DMR-capable radio/channels and click **Expand DMR Talkgroups**. | DMR repeaters expand using the configured `Default DMR Talkgroups` (`Name=TG:TS`) from Preferences. | `[ ]` |
| **CPG-06** | CSV Codeplug Export & Pocket Reference Card | Click **Export CSV** (test both **CHIRP** and **RT Systems** formats via native Save dialog) and open **Pocket Card** (test Copy, Save `.txt`, and Print). | Exports formula-safe, programmer-ready CSV files and formatted monospace pocket reference cards. | `[ ]` |

---

## Suite 3 — Hand-Editable YAML Diagnostics (Radios, Templates & Recipes)

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **YML-01** | Radio Profile & Template Manager Modals | Open **Radios** and **Templates** modals from the top bar; create, edit, export `.yaml`, and delete a custom user radio profile and channel template. | User YAML files are saved in `radios/` and `templates/`; built-in profiles can be overridden or restored. | `[ ]` |
| **YML-02** | Line-Accurate YAML Validation Diagnostics | Import a `.yaml` file containing a syntax error (e.g. tab indentation) or schema error (e.g. missing `rxFreq`). | Error banner displays exact line/column numbers, code snippet (`>> line | ...`), and actionable fix suggestion without crashing. | `[ ]` |
| **YML-03** | Open Config Folder & Reload from Disk | In **Preferences → Backup & Updates**, click **📂 Open Config Folder**, edit a YAML file externally, and click **↻ Reload Configs from Disk**. | External YAML changes hot-reload into the active session immediately. | `[ ]` |

---

## Suite 4 — API Keys, NWS Weather, Cockpit UI, Scrollable Preferences & Self-Updater

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **API-01** | Test RepeaterBook Key & Test QRZ Login | Open **Preferences → API Keys & Cache**. Click **Test RepeaterBook Key** (`#btnTestRbKey`) and **Test QRZ Login** (`#btnTestQrz`). | `#rbTestBanner` and `#qrzTestBanner` display clear green success or red diagnostic status; secrets remain masked (`••••••••`). | `[ ]` |
| **WX-01** | Plan Area Weather Alerts (NWS) | With an active plan loaded, click **Area Weather** in the plan header. | Active NWS watches/warnings for all states traversed by the plan load cleanly (or show graceful offline notice) with **Copy Briefing**. | `[ ]` |
| **DOCK-01** | 5-Zone Dock Layout, Resizers & Collapse | Open **Panels** (`Alt+L`), move **Plan Builder**, **Interactive Map**, and **Plan Summary** across Left/Right/Top/Bottom docks, drag resizer handles, and toggle collapse (`▾`). | Panels reposition and resize smoothly and persist across app restarts. | `[ ]` |
| **THM-01** | All 9 Themes & Scrollable Preferences Modal | Open **Preferences** on a `1024×700` window, verify the vertical scrollbar scrolls smoothly across all 4 tabs, and test all 9 themes and font sliders. | Every tab, field, and footer button is reachable and legible across all 9 themes. | `[ ]` |
| **A11Y-01** | Keyboard Shortcuts Modal (`?` / `F1`) | Press `?` or `F1` outside input fields; press `Esc` to close. | Keyboard Shortcuts modal opens and closes cleanly on `Esc`. | `[ ]` |
| **BAK-01** | Configuration Backup & Restore (`.zip`) | In **Preferences → Backup & Updates**, export a `.zip` backup (test with and without API tokens), change preferences, and restore the `.zip`. | Pre-restore snapshot is created automatically and all YAML configs restore cleanly with zip-slip/zip-bomb protection. | `[ ]` |
| **UPD-01** | Self-Updater Check & Install | In **Preferences → Backup & Updates**, click **Check for Updates** (and **Install Update** when a newer release exists). | Verifies `SHA256SUMS.txt`, creates `radioplanner.pre_update.bak`, and launches the update installer or fast-forwards Git cleanly. | `[ ]` |

---

## Suite Summary Sign-Off

| Suite | Passed | Failed | Blocked | Notes / Issue #s |
| :--- | :---: | :---: | :---: | :--- |
| Pre-Flight (`PF-01`–`PF-05`) | | | | |
| 0. Cross-App Suite Integration (`STE-01`–`STE-05`) | | | | |
| 1. Corridor, Proximity & Aviation Plans (`PLN-01`–`PLN-04`) | | | | |
| 2. Hardware Targeting & Codeplug Studio (`CPG-01`–`CPG-06`) | | | | |
| 3. Hand-Editable YAML Diagnostics (`YML-01`–`YML-03`) | | | | |
| 4. API Keys, Weather, UI, Backup & Updater (`API-01`–`UPD-01`) | | | | |
