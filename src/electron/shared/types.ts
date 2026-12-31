/**
 * @file src/electron/shared/types.ts — Core TypeScript interfaces for nets, check-ins, operators, radiograms, scripts, and preferences.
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
 * Shared Common Internal Representation (CIR) types, constants, and API contracts
 * for W5CDN RadioPlanner (Electron + TypeScript).
 */

import { resolveCockpitTheme as coreResolveCockpitTheme, resolveUiFont as coreResolveUiFont } from "w5cdn-suite-core";

export const VALID_COCKPIT_THEMES = [
  "shack-dark",
  "night-red",
  "amber-crt",
  "forest-eoc",
  "daylight",
  "paper-warm",
  "eoc-light",
  "sky-breeze",
  "high-contrast",
] as const;

/**
 * Data contract and TypeScript shape for cockpit theme.
 */
export type CockpitTheme = (typeof VALID_COCKPIT_THEMES)[number];

export const LEGACY_THEME_TO_COCKPIT: Record<string, CockpitTheme> = {
  DARK: "shack-dark",
  LIGHT: "daylight",
  HIGH_CONTRAST: "high-contrast",
};

export const VALID_UI_FONTS = ["system", "humanist", "geometric", "serif", "mono"] as const;
export const VALID_MONO_FONTS = ["cascadia", "consolas", "courier"] as const;
export const VALID_DOCK_POSITIONS = ["left", "right", "top", "bottom"] as const;

/**
 * Persisted pixel dimensions for the 4 resizable outer dock zones.
 */
export interface DockZoneSizes {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

/**
 * Data contract and TypeScript shape for panel layout item.
 */
export interface PanelLayoutItem {
  visible: boolean;
  position?: string;
  order?: number;
  sizeRatio?: number;
}

/**
 * Data contract and TypeScript shape for panel layout.
 */
export interface PanelLayout {
  [key: string]: PanelLayoutItem | DockZoneSizes | undefined;
  zoneSizes?: DockZoneSizes;
}

export const DEFAULT_PANEL_LAYOUT: Record<string, PanelLayoutItem> = {
  builder: { visible: true, position: "left" },
  map: { visible: true, position: "right" },
  summary: { visible: true, position: "right" },
  footer: { visible: true },
};

export const NAMING_FORMAT_OPTIONS: Array<[string, string, string]> = [
  ["CITY_FREQ", "City + Freq", "Compact city + last digits of freq (e.g. 'Tyler 7.20')"],
  ["CALLSIGN_FREQ", "Callsign + Freq", "Repeater callsign + freq shorthand (e.g. 'W5ETX 7.20')"],
  ["CALLSIGN", "Callsign Only", "Repeater callsign only — ideal for 6-char LCDs (e.g. 'W5ETX')"],
  ["CITY", "City Only", "Municipality name only (e.g. 'Tyler')"],
  ["STANDARD", "Standard Full", "Full city + frequency condensed to LCD width (e.g. 'Tyler 147.20')"],
];

export const AVIATION_NAMING_FORMAT_OPTIONS: Array<[string, string, string]> = [
  ["IDENT_TYPE", "ICAO + Service", "Airport ICAO + service type (e.g. 'KTYR ATIS')"],
  ["CITY_TYPE", "City + Service", "City name + service type (e.g. 'Tyler ATIS')"],
  ["IDENT_FREQ", "ICAO + Freq", "Airport ICAO + frequency shorthand (e.g. 'KTYR 6.25')"],
  ["IDENT_ONLY", "ICAO Only", "Airport identifier only (e.g. 'KTYR')"],
];

export const BAND_COLORS: Record<string, string> = {
  "10m": "#f97316",
  "6m": "#ec4899",
  "2m": "#10b981",
  "1.25m": "#14b8a6",
  "70cm": "#a855f7",
  "23cm": "#06b6d4",
  GMRS: "#eab308",
  Airband: "#6366f1",
  WX: "#38bdf8",
  Other: "#94a3b8",
};

export const RING_COLORS = [
  "#10b981",
  "#06b6d4",
  "#3b82f6",
  "#a855f7",
  "#f59e0b",
  "#f43f5e",
  "#ec4899",
  "#84cc16",
] as const;

/**
 * Data contract and TypeScript shape for radio channel.
 */
export interface RadioChannel {
  number: number;
  name: string;
  callsign: string | null;
  rxFreq: number;
  txFreq: number;
  offset: number;
  offsetDir: string;
  mode: string;
  power: string;
  toneMode: string;
  ctcss: string;
  rxCtcss: string;
  dcs: string;
  rxDcs: string;
  dcsPolarity: string;
  bandwidth: string;
  city: string | null;
  state: string | null;
  lat: number | null;
  lon: number | null;
  specialType: string;
  colorCode: number | null;
  timeSlot: number | null;
  dmrId: string | null;
  contact: string | null;
  dmrRepeaterId?: string | null;
  dmrCallType?: DmrCallType | null;
  dmrNetwork?: string | null;
  dmrResolutionSource?: DmrResolutionSource | null;
  dmrResolutionStatus?: DmrResolutionStatus | null;
  dmrCompositeKey?: string | null;
  rxGroupList?: string | null;
  zoneName?: string | null;
  radioId?: string | null;
  urcall: string | null;
  rpt1Call: string | null;
  rpt2Call: string | null;
  dvSquelch?: string | null;
  dvCode: number | null;
  comment: string;
}

export const CIR_EXPORT_FIELDS = [
  { key: "number", label: "Channel Number / Slot" },
  { key: "name", label: "LCD Channel Name" },
  { key: "rxFreq", label: "RX Frequency (MHz)" },
  { key: "txFreq", label: "TX Frequency (MHz)" },
  { key: "offset", label: "Offset Frequency (MHz)" },
  { key: "offsetDir", label: "Offset Direction (+ / - / off)" },
  { key: "mode", label: "Operating Mode (FM/AM/DMR/DV)" },
  { key: "channelType", label: "Channel Type (Analog/Digital)" },
  { key: "power", label: "TX Power (High/Mid/Low)" },
  { key: "toneMode", label: "Tone Mode (None/Tone/TSQL/DCS)" },
  { key: "ctcss", label: "TX CTCSS Tone" },
  { key: "rxCtcss", label: "RX CTCSS Tone" },
  { key: "dcs", label: "TX DCS Code" },
  { key: "rxDcs", label: "RX DCS Code" },
  { key: "dcsPolarity", label: "DCS Polarity (NN/NR/RN/RR)" },
  { key: "txTone", label: "Unified TX Tone / DCS" },
  { key: "rxTone", label: "Unified RX Tone / DCS" },
  { key: "bandwidth", label: "Bandwidth (25KHz/12.5KHz)" },
  { key: "callsign", label: "Callsign / Ident" },
  { key: "city", label: "City" },
  { key: "state", label: "State" },
  { key: "lat", label: "Latitude" },
  { key: "lon", label: "Longitude" },
  { key: "colorCode", label: "DMR Color Code" },
  { key: "timeSlot", label: "DMR Time Slot" },
  { key: "dmrId", label: "DMR Talkgroup / ID" },
  { key: "contact", label: "DMR Contact" },
  { key: "dmrCallType", label: "DMR Contact Call Type (Group/Private)" },
  { key: "rxGroupList", label: "DMR RX Group List" },
  { key: "zoneName", label: "Zone Name" },
  { key: "radioId", label: "DMR Radio ID" },
  { key: "dmrRepeaterId", label: "DMR Repeater ID" },
  { key: "urcall", label: "D-STAR Your Call Sign (URCALL)" },
  { key: "rpt1Call", label: "D-STAR RPT1 Call Sign" },
  { key: "rpt2Call", label: "D-STAR RPT2 Call Sign" },
  { key: "dvCode", label: "D-STAR Digital Code (DVCODE)" },
  { key: "comment", label: "Comment / Notes" },
  { key: "static", label: "(Static / Fixed Value)" },
] as const;

/**
 * Data contract and TypeScript shape for CIR export field key.
 */
export type CirExportFieldKey = (typeof CIR_EXPORT_FIELDS)[number]["key"];

/**
 * Data contract and TypeScript shape for custom column mapping.
 */
export interface CustomColumnMapping {
  header: string;
  source: CirExportFieldKey;
  defaultValue?: string;
  decimals?: number | null;
  valueMap?: Record<string, string>;
}

/**
 * Supported CSV line ending settings (`AUTO` defers to target radio / CPS defaults).
 */
export type CsvLineEnding = "AUTO" | "CRLF" | "LF";

/**
 * CHIRP CSV export mode (`DEVICE_SPECIFIC` tailors power, tuning steps, RX-only duplex, and columns to the radio;
 * `GENERIC` emits universal device-independent 21-column CHIRP CSV).
 */
export type ChirpExportMode = "DEVICE_SPECIFIC" | "GENERIC";

/**
 * Optional per-radio CHIRP driver capabilities used when emitting device-specific CHIRP CSV files.
 */
export interface ChirpRadioProfile {
  /** Maps internal power levels ("High" | "Mid" | "Low") to exact CHIRP wattage strings (e.g. "8.0W", "4.0W", "1.0W"). */
  powerLevels?: Partial<Record<"High" | "Mid" | "Low", string>>;
  /** Supported CHIRP tuning step values in kHz (e.g. ["2.50", "5.00", "6.25", "10.00", "12.50", "25.00"]). */
  tuningSteps?: string[];
  /** Optional per-band default TStep in kHz (e.g. { "2m": "5.00", GMRS: "12.50", Airband: "25.00" }). */
  defaultStepByBand?: Record<string, string>;
  /** Valid CHIRP operating modes accepted by this radio driver (e.g. ["FM", "NFM", "AM"]). */
  validModes?: string[];
  /** When true, emits Duplex="off" and Offset="0.000000" on RX-only channels (NOAA WX, Airband). */
  rxOnlyDuplexOff?: boolean;
  /** When true, emits Duplex="split" (with TX freq in Offset) for non-standard/cross-band splits. */
  supportsOddSplit?: boolean;
  /** When false, omits trailing D-STAR columns (URCALL, RPT1CALL, RPT2CALL, DVCODE) in device-specific CHIRP mode. */
  includeDstarColumns?: boolean;
  /** Optional maximum Comment length enforced by strict CHIRP drivers. */
  maxCommentLength?: number;
}

/**
 * Data contract and TypeScript shape for target radio spec.
 */
export interface TargetRadioSpec {
  id: string;
  brand: string;
  model: string;
  description: string;
  startChannel: number;
  maxChannels: number;
  maxNameLength: number;
  allowDots: boolean;
  allowSpaces: boolean;
  allowedSpecialChars: string;
  supportedBands: string[];
  supportedModes: string[];
  programmerType: string;
  /** Optional CSV line ending preference for this radio's CPS (`AUTO`, `CRLF`, or `LF`). */
  csvLineEnding?: CsvLineEnding;
  columns: string[];
  columnMappings?: CustomColumnMapping[];
  bandMemoryBanks?: Record<string, number>;
  chirp?: ChirpRadioProfile;
  dmr?: {
    limits?: DmrRadioLimits;
    cpsFiles?: DmrCpsFileSchemas;
  };
}

/**
 * Data contract and TypeScript shape for template channel item.
 */
export interface TemplateChannelItem {
  name: string;
  callsign?: string | null;
  rxFreq: number;
  txFreq: number | null;
  offset: number | null;
  offsetDir: string;
  mode: string;
  power: string;
  toneMode: string;
  ctcss: string;
  rxCtcss: string;
  dcs: string;
  rxDcs: string;
  dcsPolarity: string;
  bandwidth: string;
  city?: string | null;
  state?: string | null;
  lat?: number | null;
  lon?: number | null;
  specialType: string | null;
  colorCode?: number | null;
  timeSlot?: number | null;
  dmrId?: string | null;
  contact?: string | null;
  dmrRepeaterId?: string | null;
  dmrCallType?: DmrCallType | null;
  dmrNetwork?: string | null;
  rxGroupList?: string | null;
  zoneName?: string | null;
  urcall?: string | null;
  rpt1Call?: string | null;
  rpt2Call?: string | null;
  dvSquelch?: string | null;
  dvCode?: number | null;
  comment: string;
}

/**
 * Data contract and TypeScript shape for preset template file.
 */
export interface PresetTemplateFile {
  id: string;
  name: string;
  description: string;
  tagText: string;
  tagColorHex: string;
  channels: TemplateChannelItem[];
  fileName: string | null;
  rawCsvContent: string | null;
}

/**
 * Data contract and TypeScript shape for aviation frequency.
 */
export interface AviationFrequency {
  type: string;
  description: string;
  frequencyMhz: number;
}

/**
 * Data contract and TypeScript shape for airfield record.
 */
export interface AirfieldRecord {
  ident: string;
  name: string;
  latitude: number;
  longitude: number;
  municipality: string;
  state: string;
  frequencies: AviationFrequency[];
}

/**
 * Zone / Bank grouping strategy for Route Corridor plans on supporting radios.
 */
export type CorridorZoneGrouping = "BY_CITY" | "BY_ROUTE_AND_CITY" | "NONE";

/**
 * Data contract and TypeScript shape for corridor config.
 */
export interface CorridorConfig {
  waypoints: string[];
  corridor_width_miles: number;
  zone_grouping?: CorridorZoneGrouping;
}

/**
 * Zone / Bank grouping strategy for Radial Proximity plans on supporting radios.
 */
export type ProximityZoneGrouping =
  | "BY_RING_AND_CITY_SPLIT_DMR"
  | "BY_RING_AND_CITY"
  | "BY_RING"
  | "BY_CITY_SPLIT_DMR"
  | "BY_CITY";

/**
 * Data contract and TypeScript shape for proximity config.
 */
export interface ProximityConfig {
  center_location: string;
  radius_miles: number;
  zone_grouping?: ProximityZoneGrouping;
}

/**
 * Data contract and TypeScript shape for aviation config.
 */
export interface AviationConfig {
  center_location: string;
  radius_miles: number;
}

/**
 * Data contract and TypeScript shape for radio target config.
 */
export interface RadioTargetConfig {
  radio_id: string | null;
  programmer_format: string | null;
  include_simplex: boolean;
  bands: string[];
  modes: string[];
  repeater_access: string[];
  naming_format: string;
}

/**
 * Data contract and TypeScript shape for export config.
 */
export interface ExportConfig {
  output_dir: string;
  filename_pattern: string | null;
}

/**
 * Data contract and TypeScript shape for recipe mode.
 */
export type RecipeMode =
  | "ROUTE_CORRIDOR"
  | "PROXIMITY_SEARCH"
  | "AVIATION_PLANNER"
  | "PRESET_TEMPLATES";

/**
 * Data contract and TypeScript shape for radio planner recipe.
 */
export interface RadioPlannerRecipe {
  version: string;
  mode: RecipeMode;
  name: string;
  description: string;
  corridor: CorridorConfig | null;
  proximity: ProximityConfig | null;
  aviation: AviationConfig | null;
  radio_target: RadioTargetConfig;
  sequence_order: string[];
  export: ExportConfig;
  /** Optional route-level DMR zone override (CLI --dmr-zone or route YAML dmr_zone). */
  dmr_zone?: string | null;
}

export type ChannelTableColumnKey =
  | "slot"
  | "badges"
  | "lcd"
  | "call"
  | "rx"
  | "tx"
  | "dup"
  | "tone"
  | "power"
  | "zone"
  | "loc";

export interface ChannelTableColumnPref {
  visible: boolean;
  width: number;
}

export type ChannelTableColumnsConfig = Record<ChannelTableColumnKey, ChannelTableColumnPref>;

/**
 * Data contract and TypeScript shape for user preferences.
 */
export interface UserPreferences {
  callsign: string;
  operatorName: string;
  operatorQth?: string;
  homeGrid?: string;
  homeCounty?: string;
  homeState?: string;
  lookupCacheTtlDays?: number;
  primaryDmrId: string | null;
  distanceUnit: string;
  language: string;
  defaultRadioId: string | null;
  colorTheme: string;
  fontFamily: string;
  monoFont: string;
  fontSize: string;
  uiFontSize: number;
  lcdFontSize: number;
  panelLayout: PanelLayout;
  channelNamingFormat: string;
  repeaterAccess: string[];
  repeaterMaxAgeDays: number;
  defaultCorridorWidthMiles?: number;
  defaultProximityRadiusMiles?: number;
  lastProximityLocation?: string;
  defaultDmrTalkgroups?: string;
  /** When true, automatically runs the 3-tier DMR talkgroup expansion waterfall when assembling a plan containing DMR repeaters. */
  autoExpandDmr?: boolean;
  /** When true, automatically includes the Personal Hotspot (My Hotspot) block when assembling DMR plans. */
  autoIncludeHotspot?: boolean;
  dmrOverridesFile?: string;
  dmrZoneStrategy?: DmrZoneStrategy;
  dmrDefaultZoneName?: string;
  dmrZoneNameTemplate?: string;
  hotspotDmrId?: string | null;
  /** Dedicated BrandMeister 9-digit DMR ID + ESSID (independent from TGIF). */
  bmHotspotDmrId?: string | null;
  /** Dedicated TGIF 9-digit DMR ID + ESSID (independent from BrandMeister; TGIF API token is scoped to this ESSID). */
  tgifHotspotDmrId?: string | null;
  /** Custom Zone / Bank name for Personal Hotspot channels (defaults to "My Hotspot"). */
  hotspotZoneName?: string;
  /** Optional custom callsign written to Personal Hotspot channels (defaults to HS<last4> / HOTSPOT when blank). */
  hotspotCallsign?: string;
  hotspotNetwork?: "BRANDMEISTER" | "TGIF";
  hotspotFreqMhz?: number;
  hotspotRxFreqMhz?: number;
  hotspotTxFreqMhz?: number;
  hotspotMode?: DmrHotspotMode;
  hotspotPower?: "Low" | "Mid" | "High";
  hotspotColorCode?: number;
  hotspotNetworkPrefixes?: Record<string, string>;
  /** User-curated persistent hotspot talkgroup list managed in DMR Studio -> Hotspot Builder. */
  hotspotTalkgroups?: HotspotTalkgroupEntry[];
  defaultDstarUrcall?: string;
  defaultDstarRpt2Mode?: "GATEWAY" | "LOCAL";
  defaultDstarDigitalSquelch?: "Off" | "Code";
  defaultDstarDvCode?: number;
  defaultDstarPresets?: string;
  defaultExportsDir?: string;
  /** Global CSV export line ending override (`AUTO` uses each radio / CPS default, `CRLF` forces `\r\n`, `LF` forces `\n`). */
  csvLineEnding?: CsvLineEnding;
  /** Default CHIRP CSV export mode (`DEVICE_SPECIFIC` tailors to the selected radio, `GENERIC` emits device-independent 21-column CSV). */
  chirpExportMode?: ChirpExportMode;
  /** Optional custom cache root directory override (also configurable via RADIO_PLANNER_CACHE_DIR). */
  cacheDir?: string;
  /** User-configurable column visibility and pixel widths for the Route / Proximity / Aviation channel table. */
  channelTableColumns?: ChannelTableColumnsConfig;
  /** Automatic GitHub Releases update check interval in hours (0 = manual only, 1–168 hours, default 4). */
  updateCheckIntervalHours?: number;
  webPort: number;
}

export type ApiVerificationStatus = "verified" | "invalid" | "unverified";

export type QrzVerificationStatus = ApiVerificationStatus;

export type DmrCallType = "Group" | "Private";

export type DmrResolutionSource = "OVERRIDE" | "BRANDMEISTER" | "FALLBACK";

export type DmrResolutionStatus = "VERIFIED" | "UNVERIFIED_NON_BM";

export type DmrHotspotNetwork = "BRANDMEISTER" | "TGIF";

export type DmrHotspotMode = "simplex" | "duplex";

export type DmrZoneStrategy = "single" | "per_repeater" | "per_network";

/**
 * Single user-curated talkgroup entry in the DMR Studio Hotspot Talkgroup Builder.
 */
export interface HotspotTalkgroupEntry {
  tg: number;
  name: string;
  network?: string;
  ts: 1 | 2;
  call_type: DmrCallType;
  enabled?: boolean;
}

export interface DmrRadioLimits {
  max_zone_name_len?: number;
  max_channels_per_zone?: number;
}

export interface DmrCpsFileSpec {
  filename?: string;
  columns: string[];
}

export interface DmrCpsFileSchemas {
  channel?: DmrCpsFileSpec;
  talkgroups?: DmrCpsFileSpec;
  rx_groups?: DmrCpsFileSpec;
  zones?: DmrCpsFileSpec;
  radio_id?: DmrCpsFileSpec;
  scan_list?: DmrCpsFileSpec;
  analog_address?: DmrCpsFileSpec;
  digital_address?: DmrCpsFileSpec;
}

/**
 * Single DMR talkgroup entry inside a repeater override, BrandMeister response, or fallback template.
 */
export interface DmrTalkgroupEntry {
  tg: number;
  name: string;
  ts: 1 | 2;
  static: boolean;
  call_type: DmrCallType;
  /** Optional per-talkgroup network override for multi-network repeaters/hotspots (e.g. BrandMeister, TGIF, c-Bridge). */
  network?: string;
}

/**
 * Local user-maintained DMR repeater override entry stored in dmr_overrides.yaml.
 */
export interface DmrOverrideEntry {
  id?: string;
  callsign: string;
  output_freq: number;
  offset: number;
  color_code: number;
  network: string;
  /** Optional named zone override placing this repeater's channels into a specific zone. */
  zone_name?: string;
  talkgroups: DmrTalkgroupEntry[];
  notes?: string;
}

/**
 * Deduplicated DMR Talkgroup Contact (explicitly excluding RadioID user contacts).
 */
export interface DmrTalkgroupContact {
  id: number;
  name: string;
  callType: DmrCallType;
}

/**
 * DMR RX Group List linking a repeater/timeslot to its active talkgroup contact names and IDs.
 */
export interface DmrRxGroupList {
  name: string;
  contacts: string[];
  contactIds?: number[];
}

/**
 * DMR Zone grouping generated channels by repeater, route segment, or hotspot.
 */
export interface DmrZone {
  name: string;
  channels: string[];
}

/**
 * Per-repeater resolution telemetry from the 3-tier DMR resolution waterfall.
 */
export interface DmrRepeaterResolutionSummary {
  repeaterId: string | null;
  compositeKey: string;
  callsign: string;
  outputFreq: number;
  offset: number;
  colorCode: number;
  network: string;
  source: DmrResolutionSource;
  status: DmrResolutionStatus;
  talkgroupCount: number;
  zoneName: string;
  rxGroupLists: string[];
}

/**
 * Linked DMR codeplug artifacts generated alongside expanded DMR channels.
 */
export interface DmrCodeplugArtifacts {
  contacts: DmrTalkgroupContact[];
  rxGroupLists: DmrRxGroupList[];
  zones: DmrZone[];
  resolutions: DmrRepeaterResolutionSummary[];
  summaryTableText: string;
}

/**
 * Data contract and TypeScript shape for API tokens.
 */
export interface ApiTokens {
  repeaterBookApiKey: string | null;
  repeaterBookUserAgent: string | null;
  repeaterBookStatus?: ApiVerificationStatus;
  radioIdUsername: string | null;
  radioIdApiKey: string | null;
  radioIdStatus?: ApiVerificationStatus;
  /** BrandMeister API v2 Bearer token (JWT) generated in BrandMeister SelfCare -> Profile Settings -> API Keys. */
  brandMeisterApiKey: string | null;
  brandMeisterStatus?: ApiVerificationStatus;
  /** TGIF Network Static Talkgroups API v1 account-scoped Bearer token. */
  tgifApiKey: string | null;
  tgifStatus?: ApiVerificationStatus;
  qrzUsername: string | null;
  qrzPassword: string | null;
  qrzStatus?: QrzVerificationStatus;
  qrzUpdatedAt?: string | null;
}

/**
 * Data contract and TypeScript shape for waypoint coord.
 */
export interface WaypointCoord {
  name: string;
  lat: number;
  lon: number;
}

/**
 * Data contract and TypeScript shape for active plan session.
 */
export interface ActivePlanSession {
  mode: string;
  name: string;
  radio_id: string;
  naming_format: string;
  waypoints: WaypointCoord[];
  center_location: string;
  center_lat: number | null;
  center_lon: number | null;
  corridor_width_miles: number;
  radius_miles: number;
  channels: RadioChannel[];
  route_coords: Array<[number, number]>;
  sequence_order: string[];
  bands: string[];
  modes: string[];
  repeater_access: string[];
  include_simplex: boolean;
  stats: Record<string, unknown>;
}

/**
 * Encapsulates API error state, persistence, and domain operations.
 */
export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

/**
 * Creates radio channel.
 * @param partial — partial input parameter.
 */
export function createRadioChannel(partial: Partial<RadioChannel> & { name: string; rxFreq: number }): RadioChannel {
  const rxFreq = Number(partial.rxFreq);
  const txFreq = partial.txFreq !== undefined && partial.txFreq !== null ? Number(partial.txFreq) : rxFreq;
  let offset = partial.offset !== undefined && partial.offset !== null ? Number(partial.offset) : Math.abs(rxFreq - txFreq);
  if (!Number.isFinite(offset)) offset = 0.0;
  let offsetDir = partial.offsetDir ?? "off";
  if (offsetDir === "off" && offset > 1e-5) {
    offsetDir = txFreq > rxFreq ? "+" : "-";
  }
  return {
    number: partial.number ?? 1,
    name: String(partial.name),
    callsign: partial.callsign ?? null,
    rxFreq,
    txFreq,
    offset,
    offsetDir,
    mode: partial.mode ?? "FM",
    power: partial.power ?? "High",
    toneMode: partial.toneMode ?? "None",
    ctcss: partial.ctcss ?? "None",
    rxCtcss: partial.rxCtcss ?? "None",
    dcs: partial.dcs ?? "None",
    rxDcs: partial.rxDcs ?? "None",
    dcsPolarity: partial.dcsPolarity ?? "NN",
    bandwidth: partial.bandwidth ?? "25KHz",
    city: partial.city ?? null,
    state: partial.state ?? null,
    lat: partial.lat !== undefined && partial.lat !== null ? Number(partial.lat) : null,
    lon: partial.lon !== undefined && partial.lon !== null ? Number(partial.lon) : null,
    specialType: partial.specialType ?? "REPEATERS",
    colorCode: partial.colorCode !== undefined && partial.colorCode !== null ? Number(partial.colorCode) : null,
    timeSlot: partial.timeSlot !== undefined && partial.timeSlot !== null ? Number(partial.timeSlot) : null,
    dmrId: partial.dmrId ?? null,
    contact: partial.contact ?? null,
    dmrRepeaterId: partial.dmrRepeaterId ?? null,
    dmrCallType: partial.dmrCallType === "Private" ? "Private" : partial.dmrCallType === "Group" ? "Group" : null,
    dmrNetwork: partial.dmrNetwork ?? null,
    dmrResolutionSource:
      partial.dmrResolutionSource === "OVERRIDE" ||
      partial.dmrResolutionSource === "BRANDMEISTER" ||
      partial.dmrResolutionSource === "FALLBACK"
        ? partial.dmrResolutionSource
        : null,
    dmrResolutionStatus:
      partial.dmrResolutionStatus === "VERIFIED" || partial.dmrResolutionStatus === "UNVERIFIED_NON_BM"
        ? partial.dmrResolutionStatus
        : null,
    dmrCompositeKey: partial.dmrCompositeKey ?? null,
    rxGroupList: partial.rxGroupList ?? null,
    zoneName: partial.zoneName ?? null,
    radioId: partial.radioId ?? null,
    urcall: partial.urcall ?? null,
    rpt1Call: partial.rpt1Call ?? null,
    rpt2Call: partial.rpt2Call ?? null,
    dvSquelch: partial.dvSquelch ?? null,
    dvCode:
      partial.dvCode !== undefined && partial.dvCode !== null && Number.isFinite(Number(partial.dvCode))
        ? Math.max(0, Math.min(99, Math.round(Number(partial.dvCode))))
        : null,
    comment: partial.comment ?? "",
  };
}

export function templateItemToRadioChannel(
  item: TemplateChannelItem,
  number: number,
  defaultSpecialType = "CUSTOM",
  tag = "",
): RadioChannel {
  const txFreq = item.txFreq !== null && item.txFreq !== undefined ? item.txFreq : item.rxFreq;
  const offset = item.offset !== null && item.offset !== undefined ? item.offset : Math.abs(item.rxFreq - txFreq);
  let offsetDir = item.offsetDir || "off";
  if (offsetDir === "off" && offset > 1e-5) {
    offsetDir = txFreq > item.rxFreq ? "+" : "-";
  }
  const specType = item.specialType || defaultSpecialType;
  let commentStr = item.comment || "";
  if (tag && !commentStr.includes(`[${tag}]`)) {
    commentStr = `[${tag}] ${commentStr}`.trim();
  }
  const modeStr = item.mode || "FM";
  const modeUp = modeStr.toUpperCase();
  const defaultBandwidth = modeUp === "DMR" || modeUp === "NFM" ? "12.5KHz" : "25KHz";
  return createRadioChannel({
    number,
    name: item.name,
    callsign: item.callsign ?? null,
    rxFreq: item.rxFreq,
    txFreq,
    offset,
    offsetDir,
    mode: modeStr,
    power: item.power || "High",
    toneMode: item.toneMode || "None",
    ctcss: item.ctcss || "None",
    rxCtcss: item.rxCtcss || "None",
    dcs: item.dcs || "None",
    rxDcs: item.rxDcs || "None",
    dcsPolarity: item.dcsPolarity || "NN",
    bandwidth: item.bandwidth || defaultBandwidth,
    city: item.city ?? null,
    state: item.state ?? null,
    lat: item.lat ?? null,
    lon: item.lon ?? null,
    specialType: specType,
    colorCode: item.colorCode ?? null,
    timeSlot: item.timeSlot ?? null,
    dmrId: item.dmrId ?? null,
    contact: item.contact ?? null,
    dmrRepeaterId: item.dmrRepeaterId ?? null,
    dmrCallType: item.dmrCallType ?? null,
    dmrNetwork: item.dmrNetwork ?? null,
    rxGroupList: item.rxGroupList ?? null,
    zoneName: item.zoneName ?? null,
    urcall: item.urcall ?? null,
    rpt1Call: item.rpt1Call ?? null,
    rpt2Call: item.rpt2Call ?? null,
    dvSquelch: item.dvSquelch ?? null,
    dvCode: item.dvCode ?? null,
    comment: commentStr,
  });
}

/**
 * Converts an assembled RadioChannel into a portable TemplateChannelItem,
 * preserving repeater/location/DMR/D-STAR metadata while keeping optional fields tidy in YAML.
 */
export function radioChannelToTemplateItem(
  ch: RadioChannel,
  opts?: { name?: string; preserveSpecialType?: boolean },
): TemplateChannelItem {
  const rx = Number(Number(ch.rxFreq).toFixed(5));
  const rawTx = Number(Number(ch.txFreq).toFixed(5));
  const tx = Number.isFinite(rawTx) && rawTx > 0 ? rawTx : rx;
  let offDir = ch.offsetDir === "+" || ch.offsetDir === "-" ? ch.offsetDir : "off";
  const rawOff = Number(Math.abs(Number(ch.offset ?? Math.abs(tx - rx))).toFixed(5));
  if (offDir === "off" && Math.abs(tx - rx) > 1e-5) {
    offDir = tx > rx ? "+" : "-";
  }
  const offset = offDir !== "off" && Number.isFinite(rawOff) && rawOff > 0 ? rawOff : null;

  const item: TemplateChannelItem = {
    name: (opts?.name ?? ch.name ?? "CH").trim() || "CH",
    rxFreq: rx,
    txFreq: tx,
    offset,
    offsetDir: offDir,
    mode: ch.mode || "FM",
    power: ch.power || "High",
    toneMode: ch.toneMode || "None",
    ctcss: ch.ctcss || "None",
    rxCtcss: ch.rxCtcss || "None",
    dcs: ch.dcs || "None",
    rxDcs: ch.rxDcs || "None",
    dcsPolarity: ch.dcsPolarity || "NN",
    bandwidth: ch.bandwidth || "25KHz",
    specialType: opts?.preserveSpecialType ? ch.specialType || null : null,
    comment: ch.comment || "",
  };

  if (ch.callsign) item.callsign = ch.callsign;
  if (ch.city) item.city = ch.city;
  if (ch.state) item.state = ch.state;
  if (ch.lat !== null && ch.lat !== undefined && Number.isFinite(Number(ch.lat))) {
    item.lat = Number(Number(ch.lat).toFixed(5));
  }
  if (ch.lon !== null && ch.lon !== undefined && Number.isFinite(Number(ch.lon))) {
    item.lon = Number(Number(ch.lon).toFixed(5));
  }
  if (ch.colorCode !== null && ch.colorCode !== undefined && Number.isFinite(Number(ch.colorCode))) {
    item.colorCode = Math.round(Number(ch.colorCode));
  }
  if (ch.timeSlot !== null && ch.timeSlot !== undefined && Number.isFinite(Number(ch.timeSlot))) {
    item.timeSlot = Math.round(Number(ch.timeSlot));
  }
  if (ch.dmrId) item.dmrId = ch.dmrId;
  if (ch.contact) item.contact = ch.contact;
  if (ch.dmrRepeaterId) item.dmrRepeaterId = ch.dmrRepeaterId;
  if (ch.dmrCallType === "Group" || ch.dmrCallType === "Private") item.dmrCallType = ch.dmrCallType;
  if (ch.dmrNetwork) item.dmrNetwork = ch.dmrNetwork;
  if (ch.rxGroupList) item.rxGroupList = ch.rxGroupList;
  if (ch.zoneName) item.zoneName = ch.zoneName;
  if (ch.urcall) item.urcall = ch.urcall;
  if (ch.rpt1Call) item.rpt1Call = ch.rpt1Call;
  if (ch.rpt2Call) item.rpt2Call = ch.rpt2Call;
  if (ch.dvSquelch) item.dvSquelch = ch.dvSquelch;
  if (ch.dvCode !== null && ch.dvCode !== undefined && Number.isFinite(Number(ch.dvCode))) {
    item.dvCode = Math.max(0, Math.min(99, Math.round(Number(ch.dvCode))));
  }

  return item;
}

/**
 * Handles template file to radio channels.
 * @param tpl — tpl input parameter.
 */
export function templateFileToRadioChannels(tpl: PresetTemplateFile): RadioChannel[] {
  let specType = "CUSTOM";
  const idLow = (tpl.id || "").toLowerCase();
  const tagUp = (tpl.tagText || "").toUpperCase();
  if (idLow.includes("calling") || tagUp === "CALLING") {
    specType = "CALLING";
  } else if (idLow.includes("wx") || tagUp === "WX") {
    specType = "WX";
  } else if (idLow.includes("gmrs")) {
    specType = "GMRS";
  }
  return tpl.channels.map((item, idx) => templateItemToRadioChannel(item, idx + 1, specType, tpl.tagText));
}

/**
 * Sanitizes panel layout including optional zone sizes, intra-zone order, and flex ratios.
 * @param raw — raw input parameter.
 */
export function sanitizePanelLayout(raw: unknown): PanelLayout {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: PanelLayout = {};
  for (const [key, defaults] of Object.entries(DEFAULT_PANEL_LAYOUT)) {
    const rawItem = src[key];
    const item = rawItem && typeof rawItem === "object" && !Array.isArray(rawItem) ? (rawItem as Record<string, unknown>) : {};
    const entry: PanelLayoutItem = {
      visible: typeof item.visible === "boolean" ? item.visible : defaults.visible,
    };
    if (defaults.position !== undefined) {
      const pos = String(item.position ?? defaults.position).trim().toLowerCase();
      entry.position = (VALID_DOCK_POSITIONS as readonly string[]).includes(pos) ? pos : defaults.position;
      if (typeof item.order === "number" && Number.isFinite(item.order)) {
        entry.order = Math.max(0, Math.min(99, Math.round(item.order)));
      }
      if (typeof item.sizeRatio === "number" && Number.isFinite(item.sizeRatio) && item.sizeRatio > 0) {
        entry.sizeRatio = Number(Math.max(0.15, Math.min(10, item.sizeRatio)).toFixed(3));
      }
    }
    out[key] = entry;
  }

  const rawZones = src.zoneSizes;
  if (rawZones && typeof rawZones === "object" && !Array.isArray(rawZones)) {
    const zSrc = rawZones as Record<string, unknown>;
    const cleanZones: DockZoneSizes = {};
    const leftVal = Number(zSrc.left);
    if (zSrc.left !== undefined && zSrc.left !== null && Number.isFinite(leftVal)) {
      cleanZones.left = Math.max(180, Math.min(900, Math.round(leftVal)));
    }
    const rightVal = Number(zSrc.right);
    if (zSrc.right !== undefined && zSrc.right !== null && Number.isFinite(rightVal)) {
      cleanZones.right = Math.max(180, Math.min(900, Math.round(rightVal)));
    }
    const topVal = Number(zSrc.top);
    if (zSrc.top !== undefined && zSrc.top !== null && Number.isFinite(topVal)) {
      cleanZones.top = Math.max(100, Math.min(650, Math.round(topVal)));
    }
    const bottomVal = Number(zSrc.bottom);
    if (zSrc.bottom !== undefined && zSrc.bottom !== null && Number.isFinite(bottomVal)) {
      cleanZones.bottom = Math.max(100, Math.min(650, Math.round(bottomVal)));
    }
    if (Object.keys(cleanZones).length > 0) {
      out.zoneSizes = cleanZones;
    }
  }
  return out;
}

/**
 * Resolves cockpit theme.
 * @param colorTheme — color theme input parameter.
 */
export function resolveCockpitTheme(colorTheme: string): CockpitTheme {
  return coreResolveCockpitTheme(colorTheme);
}

/**
 * Resolves UI font.
 * @param fontFamily — font family input parameter.
 */
export function resolveUiFont(fontFamily: string): string {
  return coreResolveUiFont(fontFamily);
}
