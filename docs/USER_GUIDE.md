# W5CDN RadioPlanner (`v0.4.0`) — User Guide & How-To Reference

See also: [**System Architecture & Editable draw.io Diagram (`docs/ARCHITECTURE.md`)**](ARCHITECTURE.md) • [**Manual UI & Release QA Test Plan (`docs/MANUAL_UI_TEST_PLAN.md`)**](MANUAL_UI_TEST_PLAN.md)

![W5CDN RadioPlanner Architecture Diagram](architecture.png)

---

## 1. Application Overview & Suite Inter-Relationships

**W5CDN RadioPlanner** is an offline-first **Travel Corridor, Radial Proximity, and Aviation VHF AM Radio Codeplug Studio** for Windows and Linux. It combines multi-waypoint highway route filtering, radial proximity rings, local airport frequency discovery, live target-radio LCD name condensation, hand-editable YAML configuration files, and CHIRP / RT Systems CSV export.

### How It Connects With Other W5CDN Applications
- **Repeater Preset Interop with [W5CDN Net Logger](https://github.com/edenhare/w5cdn-net-logger)**: Click **Net Logger** on any repeater channel row in **RadioPlanner** to copy a Net Logger repeater preset JSON (`frequency`, `band`, `mode`, `tone_offset`); or open **Templates → Import** in **RadioPlanner** to import a Net Logger `net_type_defaults` JSON into a reusable channel template.
- **4-Group Shared Preferences (`W5CDN/shared/config.txt`)**: Preferences in **RadioPlanner** are organized into **Group 1 (`ALL 3 APPS`)** (Amateur Callsign, Operator Name, Default QTH, Home Grid, Home County/State, Lookup Cache TTL, QRZ Username) and **Group 2 (`RadioPlanner Only`)** (Default Corridor Width, Proximity Radius, Default DMR Talkgroups, CSV Export Folder), synchronizing atomically with `W5CDN/shared/config.txt`.
- **Shared Offline Callsign Cache (`W5CDN/shared/operators-cache.json`)**: Callsigns looked up in **RadioPlanner**, **Net Logger**, or **[W5CDN NTS Traffic Manager](https://github.com/edenhare/w5cdn-nts-traffic)** are cached in `W5CDN/shared/operators-cache.json` for immediate offline lookup across all three apps.
- **Left-Rail Tool Launcher (`#suiteAppSwitcher`)**: Click **`Logger`** or **`NTS`** in the left rail (just above Help/Prefs) to launch or focus installed sibling apps.

---

## 2. "How Do I ..." — Step-by-Step Operator Guide

### How do I generate a highway route corridor codeplug for a road trip?
- **Outcome:** Discovers all repeaters and NOAA Weather Radio transmitters within your corridor width along the route, orders them from origin to destination, plots them on the offline Leaflet map, and formats every channel for your target radio.
- **How to Achieve It:**
  1. In the **Plan Builder** panel, select **Route Corridor**.
  2. Enter your starting city, intermediate stops (click **+ Add Stop**), and destination (e.g., `Tyler, TX` → `Shreveport, LA` → `Jackson, MS`).
  3. Set the **Corridor Width** (e.g., `25 mi`), select your **Target Radio**, and check/order your **Channel Sequence** blocks (`National Calling Channels`, `Route Repeaters`, `NOAA Weather Radio`).
  4. Click **Generate Codeplug Plan**.

### How do I generate a radial proximity codeplug or an aviation airband codeplug?
- **Outcome:** Assembles all repeaters within a radial distance of your center location (with concentric distance rings on the map) or discovers nearby airports and their VHF AM frequencies (`ATIS`, `AWOS`, `CTAF`, `TOWER`, `UNICOM`).
- **How to Achieve It:**
  1. In **Plan Builder**, select **Proximity Search** or **Aviation Planner**.
  2. Enter a **Center Location** (City/State, ZIP, or `lat, lon` coordinates) and **Radius** (e.g., `50 mi`).
  3. Click **Generate Codeplug Plan**.

### How do I switch target radios live and preview how channel names fit on my radio's LCD?
- **Outcome:** Immediately re-filters unsupported hardware bands, auto-includes GMRS standard channels on GMRS radios, and re-condenses every channel's LCD name to fit the new radio's character limit (`maxNameLength`).
- **How to Achieve It:**
  1. Use the **Target Radio** selector at the top of the active codeplug table to switch radios (e.g., `AnyTone AT-778UV` → `Baofeng 5RM` → `Baofeng UV-5G Plus`).
  2. Use the **LCD Naming Format** selector (`City + Frequency`, `Callsign + Frequency`, `Callsign Only`, `City Only`, `Standard`) to choose how LCD names are condensed.
  3. Click any band filter pill (`2m`, `70cm`, `GMRS`, `WX`, `Airband`) to toggle bands on or off.

### How do I expand DMR repeaters with my favorite talkgroups or edit/delete channels?
- **Outcome:** Multiplies each DMR repeater into separate channels for each configured talkgroup/timeslot, and lets you edit or delete channels with a 20-step Undo stack.
- **How to Achieve It:**
  - **DMR Expansion:** Set your talkgroups (`Local 9=9:2,Parrot=9990:2,Statewide=3148:1`) in **Preferences → Operator & Defaults → Default DMR Talkgroups**, then click **Expand DMR** in the codeplug toolbar.
  - **Inline Edit:** Click **Edit** on any channel row to modify its LCD Name, Frequency, Tone, Power, or Comment, or click **Lookup** to resolve the trustee callsign.
  - **Delete & Undo:** Select one or more rows and click **Delete Selected**; click **↩ Undo** to restore up to 20 previous channel operations.

### How do I save a recipe or active plan as a reusable Preset Template?
- **Outcome:** Captures the assembled channels from any active plan (including your inline edits, deletions, and DMR/D-STAR expansions) or any saved YAML recipe as a standalone Preset Template YAML block you can drop into other plans' sequences.
- **How to Achieve It:**
  1. **From an active plan:** Click **Save as Template** in the active plan header (next to **Save Recipe**).
  2. **From Saved Recipes:** Open **Recipes** (`Alt+S`) and click **→ Template** on any saved recipe card.
  3. Choose a **Template Display Name**, **ID Slug**, **Badge Tag & Color**, and whether to include **Primary recipe channels only** (repeaters/airfields, excluding Calling/WX/template blocks) or **All assembled channels**, then click **Save Template YAML**.
  4. Optionally check **Insert into Plan Builder sequence** or **Open in Templates Manager** to immediately reuse or fine-tune the saved channels.

### How do I hand-edit YAML radio profiles, channel templates, or saved recipes?
- **Outcome:** Allows full customization of radio hardware specs, custom CSV column mappings, preset channel templates, and replayable recipes in any text editor with line-accurate validation diagnostics.
- **How to Achieve It:**
  1. Click **Radios**, **Templates**, or **Recipes** (`Alt+S`) in the top bar and click **Export YAML** on any item (or open **Preferences → Backup & Updates → 📂 Open Config Folder**).
  2. Edit the `.yaml` file in your text editor and click **Import YAML** (or **↻ Reload Configs from Disk**).
  3. If a syntax or schema issue exists, RadioPlanner displays the exact line number, column number, source snippet (`>> line | ...`), and fix tip.

### How do I export my codeplug to CHIRP or RT Systems and print a Pocket Reference Card?
- **Outcome:** Saves a programmer-ready `.csv` codeplug file and generates a compact frequency reference card for field use.
- **How to Achieve It:**
  1. Click **Export CSV**, select **CHIRP (21-Column)**, **RT Systems**, or your radio's **Custom Column Mapping**, and save via the native OS dialog.
  2. Click **Pocket Card** to view, **Copy Text**, **Save `.txt`**, or **Print** the formatted monospace reference card.
