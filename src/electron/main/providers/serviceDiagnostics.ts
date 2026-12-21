/**
 * @file src/electron/main/providers/serviceDiagnostics.ts — Target health probing, transient vs. real error classification, and service-specific troubleshooting instructions with clickable links.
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

import { describeFetchError } from "./dmrNetworks";

export type ServiceId =
  | "brandmeister"
  | "tgif"
  | "radioid"
  | "repeaterbook"
  | "qrz"
  | "nws"
  | "github";

export type FailureCategory =
  | "transient_target_outage"
  | "transient_hiccup"
  | "transient_offline"
  | "config_error"
  | "real_error";

export interface HelpLink {
  label: string;
  url: string;
}

export interface ServiceHelpSpec {
  serviceId: ServiceId;
  serviceName: string;
  healthProbeUrl: string;
  fallbackNote: string;
  docsLinks: HelpLink[];
}

export interface ServiceFailureDiagnostic {
  serviceId: ServiceId;
  serviceName: string;
  category: FailureCategory;
  isTransient: boolean;
  /** True when the failure is a user input / credential / configuration issue (not an app bug). */
  isUserError: boolean;
  canContinueWithoutService: boolean;
  continueFallbackNote: string;
  targetStatus: "reachable" | "degraded" | "unreachable" | "unknown";
  targetHttpStatus?: number;
  internetReachable: boolean | null;
  probeUrl: string;
  diagnosisSummary: string;
  helpTitle: string;
  helpSteps: string[];
  helpLinks: HelpLink[];
}

export const INTERNET_CONNECTIVITY_PROBE_URL = "https://1.1.1.1/cdn-cgi/trace";

const SERVICE_HELP_SPECS: Record<ServiceId, ServiceHelpSpec> = {
  brandmeister: {
    serviceId: "brandmeister",
    serviceName: "BrandMeister (API v2)",
    healthProbeUrl: "https://api.brandmeister.network/v2/device/3100",
    fallbackNote:
      "You can continue without BrandMeister API v2 — RadioPlanner will use your local Custom DMR Repeater Profiles (dmr_overrides.yaml), cached BrandMeister JSONs, and default fallback talkgroups.",
    docsLinks: [
      { label: "BrandMeister SelfCare (Profile → API Keys)", url: "https://brandmeister.network/?page=profile" },
      { label: "BrandMeister API v2 Documentation", url: "https://api.brandmeister.network/api-docs" },
      { label: "BrandMeister Network Portal", url: "https://brandmeister.network/" },
    ],
  },
  tgif: {
    serviceId: "tgif",
    serviceName: "TGIF Network (API v1)",
    healthProbeUrl: "https://api.tgif.network/",
    fallbackNote:
      "You can continue without TGIF Network — your existing codeplug channels, Custom Repeater Profiles, and BrandMeister lookups remain available.",
    docsLinks: [
      { label: "TGIF Network Dashboard", url: "https://tgif.network/" },
      { label: "TGIF Network Help & Documentation", url: "https://tgif.network/help.php" },
    ],
  },
  radioid: {
    serviceId: "radioid",
    serviceName: "RadioID.net",
    healthProbeUrl: "https://radioid.net/api/dmr/user/?callsign=W5CDN",
    fallbackNote:
      "You can continue without live RadioID.net — RadioPlanner will use locally cached RadioID repeater data (cache/radioid/rptrs.json) and RepeaterBook fields.",
    docsLinks: [
      { label: "RadioID.net Database Search", url: "https://radioid.net/database/search" },
      { label: "RadioID.net Static Datasets", url: "https://radioid.net/static/" },
    ],
  },
  repeaterbook: {
    serviceId: "repeaterbook",
    serviceName: "RepeaterBook",
    healthProbeUrl: "https://www.repeaterbook.com/api/export.php?state_id=10",
    fallbackNote:
      "You can continue without live RepeaterBook — RadioPlanner will use locally cached state repeater datasets and the built-in offline repeater database.",
    docsLinks: [
      { label: "RepeaterBook API Documentation", url: "https://www.repeaterbook.com/wiki/doku.php?id=api" },
      { label: "RepeaterBook Home", url: "https://www.repeaterbook.com/" },
    ],
  },
  qrz: {
    serviceId: "qrz",
    serviceName: "QRZ.com XML",
    healthProbeUrl: "https://xmldata.qrz.com/xml/current/",
    fallbackNote:
      "You can continue without QRZ.com — Callook.info US callsign lookups and manual entry remain available.",
    docsLinks: [
      { label: "QRZ XML Logbook Data Info", url: "https://www.qrz.com/page/xml_data.html" },
      { label: "QRZ Account Manager", url: "https://www.qrz.com/manager" },
    ],
  },
  nws: {
    serviceId: "nws",
    serviceName: "NWS Weather Alerts",
    healthProbeUrl: "https://api.weather.gov/",
    fallbackNote:
      "You can continue without live NWS Alerts — NOAA Weather Radio frequencies are still included in your codeplug.",
    docsLinks: [
      { label: "National Weather Service", url: "https://www.weather.gov/" },
      { label: "NWS API Documentation", url: "https://www.weather.gov/documentation/services-web-api" },
    ],
  },
  github: {
    serviceId: "github",
    serviceName: "GitHub Releases",
    healthProbeUrl: "https://api.github.com/",
    fallbackNote:
      "You can continue using RadioPlanner normally and check for updates later or download releases directly from GitHub.",
    docsLinks: [
      { label: "W5CDN RadioPlanner Releases", url: "https://github.com/edenhare/w5cdn-radio-planner/releases" },
      { label: "GitHub System Status", url: "https://www.githubstatus.com/" },
    ],
  },
};

/**
 * Returns the curated help specification, health probe URL, fallback note, and reference links for a service.
 */
export function getServiceHelpSpec(serviceId: ServiceId): ServiceHelpSpec {
  return SERVICE_HELP_SPECS[serviceId];
}

/**
 * Builds specific, step-by-step configuration help and clickable links for a service failure reason.
 */
export function buildConfigHelp(
  serviceId: ServiceId,
  reason: string,
  extra?: Record<string, string>,
): { helpTitle: string; helpSteps: string[]; helpLinks: HelpLink[]; helpText: string } {
  const spec = getServiceHelpSpec(serviceId);
  const low = String(reason || "").toLowerCase();
  const deviceId = extra?.deviceId || "";
  const userAgent = extra?.userAgent || "";

  let helpTitle = `How to fix ${spec.serviceName} configuration`;
  let helpSteps: string[] = [];

  if (serviceId === "brandmeister") {
    if (low.includes("missing_key")) {
      helpTitle = "Add your BrandMeister API v2 Key";
      helpSteps = [
        "Sign in to BrandMeister SelfCare and open Profile Settings → API Keys.",
        "Click Add / Generate to create a new v2 API key (Bearer JWT).",
        "Copy the full JWT string and paste it into Preferences → DMR → BrandMeister API Key, then click Save Preferences.",
        "Note: Public read-only repeater lookups work automatically without a key; a v2 key is only needed for authenticated device tests and hotspot management.",
      ];
    } else if (low.includes("missing_id")) {
      helpTitle = "Enter your BrandMeister DMR ID + ESSID";
      helpSteps = [
        "Locate your 9-digit BrandMeister hotspot or device ID (your 7-digit RadioID + 2-digit ESSID, e.g., 322490101).",
        "Enter it into Preferences → DMR → BrandMeister DMR ID + ESSID, then click Test BrandMeister Key.",
      ];
    } else if (low.includes("401")) {
      helpTitle = "BrandMeister rejected your API key (HTTP 401)";
      helpSteps = [
        "Open BrandMeister SelfCare → Profile Settings → API Keys and verify your v2 API key has not expired or been revoked.",
        "Ensure you pasted the API v2 JWT token — NOT your BrandMeister SelfCare login password or hotspot DMR security password.",
        "Generate a fresh v2 key, paste it cleanly without extra spaces, and click Test BrandMeister Key again.",
      ];
    } else if (low.includes("403")) {
      helpTitle = `API key lacks permission for device ${deviceId || "(ESSID)"} (HTTP 403)`;
      helpSteps = [
        `Confirm device ${deviceId || "entered above"} is registered under the exact same BrandMeister SelfCare account that created your API key.`,
        "For repeaters, your account must be listed as a sysop; for hotspots, use your own 9-digit DMR ID + ESSID.",
      ];
    } else if (low.includes("404")) {
      helpTitle = `BrandMeister device ${deviceId || "(ESSID)"} was not found (HTTP 404)`;
      helpSteps = [
        `Verify the 9-digit BrandMeister DMR ID + ESSID (${deviceId || "e.g. 322490101"}) in BrandMeister SelfCare → My Devices.`,
        "Ensure your hotspot has connected to BrandMeister at least once with that ESSID.",
      ];
    } else {
      helpSteps = [
        "Verify your BrandMeister DMR ID + ESSID and SelfCare v2 API key in Preferences → DMR.",
        "Confirm your hotspot or repeater appears under BrandMeister SelfCare → My Devices.",
      ];
    }
  } else if (serviceId === "tgif") {
    if (low.includes("missing_key")) {
      helpTitle = "Add your TGIF Static Talkgroups API v1 Token";
      helpSteps = [
        "Sign in to the TGIF Network Dashboard and navigate to your hotspot's Static Talkgroups API token settings.",
        "Generate a Static Talkgroups API v1 Bearer token tied to your TGIF hotspot ESSID (this is separate from your hotspot's DMR security password).",
        "Paste the token into Preferences → DMR → TGIF Static TG API Token and click Test TGIF Key.",
      ];
    } else if (low.includes("missing_id")) {
      helpTitle = "Enter your TGIF DMR ID + ESSID";
      helpSteps = [
        "Enter the exact 9-digit DMR ID + ESSID configured for TGIF on your hotspot (this can differ from your BrandMeister ESSID).",
        "Confirm the hotspot is online on TGIF Network before testing.",
      ];
    } else if (low.includes("401") || low.includes("403")) {
      helpTitle = "TGIF rejected the API token or ESSID check";
      helpSteps = [
        "Use a TGIF Static Talkgroups API v1 Bearer token from the TGIF Dashboard — NOT your hotspot's DMR security password.",
        `Confirm the TGIF DMR ID + ESSID (${deviceId || "entered above"}) matches the exact ESSID bound to that API token.`,
        "Verify your hotspot is currently online on TGIF Network and using TGIF secure hotspot authentication.",
      ];
    } else if (low.includes("404")) {
      helpTitle = `TGIF device ${deviceId || "(ESSID)"} not found or offline (HTTP 404)`;
      helpSteps = [
        `Power on your hotspot (${deviceId || "TGIF ESSID"}) and confirm it shows as online in the TGIF Network Dashboard.`,
        "Verify TGIF secure hotspot authentication is enabled on your hotspot (WPSD / Pi-Star).",
      ];
    } else {
      helpSteps = [
        "Verify your TGIF DMR ID + ESSID and Static Talkgroups API v1 token in Preferences → DMR.",
        "Confirm your hotspot is currently online on TGIF Network.",
      ];
    }
  } else if (serviceId === "repeaterbook") {
    if (low.includes("missing_key")) {
      helpTitle = "Configure your RepeaterBook REST API Key";
      helpSteps = [
        "Request an API app token from RepeaterBook (see the RepeaterBook API documentation link below).",
        "Paste the token into Preferences → RepeaterBook → RepeaterBook REST API Key.",
        "If RepeaterBook issued a specific User-Agent string for your app, enter it in the RepeaterBook User-Agent field.",
      ];
    } else if (low.includes("ua_mismatch")) {
      helpTitle = "RepeaterBook User-Agent mismatch";
      helpSteps = [
        `RepeaterBook requires the HTTP User-Agent to match your registered API app verbatim (currently sending: "${userAgent || "default"}").`,
        "Open Preferences → RepeaterBook → RepeaterBook User-Agent and enter the exact User-Agent registered with your token.",
        "Click Test RepeaterBook Key again to verify.",
      ];
    } else if (low.includes("401") || low.includes("403")) {
      helpTitle = "RepeaterBook rejected your API token or User-Agent";
      helpSteps = [
        "Double-check that your RepeaterBook API token (X-RB-App-Token) has no leading/trailing spaces.",
        `Confirm the User-Agent ("${userAgent || "default"}") matches the User-Agent registered with RepeaterBook for this token.`,
        "Wait a few seconds if you recently triggered rate limiting before retrying.",
      ];
    } else {
      helpSteps = [
        "Verify your RepeaterBook REST API Key and User-Agent in Preferences → RepeaterBook.",
        "Locally cached state repeater files remain usable while RepeaterBook is unreachable.",
      ];
    }
  } else if (serviceId === "radioid") {
    helpTitle = "Check RadioID.net credentials";
    helpSteps = [
      "Public RadioID.net lookups work without an API key — try checking 'Clear saved RadioID.net API Key' if you entered an optional key.",
      "Verify your Amateur Callsign is registered in the RadioID.net database using the search link below.",
    ];
  } else if (serviceId === "qrz") {
    if (low.includes("missing")) {
      helpTitle = "Configure QRZ.com XML Credentials";
      helpSteps = [
        "Open Preferences → QRZ Lookup and enter your QRZ.com username (callsign) and QRZ password.",
        "An active QRZ XML Logbook Data subscription is required for full XML lookups (US callsigns fall back to Callook.info automatically).",
      ];
    } else {
      helpTitle = "Verify your QRZ.com XML Login";
      helpSteps = [
        "Confirm your QRZ.com callsign/username and password in Preferences → QRZ Lookup.",
        "Verify your account has an active QRZ XML Logbook Data subscription in QRZ Account Manager.",
        "Note: Callook.info automatically provides free US callsign lookups if you prefer to continue without QRZ.",
      ];
    }
  } else if (serviceId === "nws") {
    helpTitle = "NWS Weather Alerts Help";
    helpSteps = [
      "Ensure your plan covers at least one US state so RadioPlanner knows which NWS alert zones to query.",
      "Check api.weather.gov status if requests are timing out.",
    ];
  } else {
    helpTitle = "GitHub Updates Help";
    helpSteps = [
      "Check your internet access to api.github.com or download the latest release directly from GitHub Releases.",
    ];
  }

  return {
    helpTitle,
    helpSteps,
    helpLinks: spec.docsLinks,
    helpText: helpSteps.map((s, i) => `${i + 1}. ${s}`).join("\n"),
  };
}

/**
 * Probes the target service's lightweight health endpoint and, when unreachable/degraded,
 * checks general internet connectivity to distinguish a target-side outage from local offline state.
 */
export async function probeTargetConnectivity(
  serviceId: ServiceId,
  opts?: { offlineOnly?: boolean; fetchFn?: typeof fetch },
): Promise<{
  targetStatus: "reachable" | "degraded" | "unreachable" | "unknown";
  targetHttpStatus?: number;
  internetReachable: boolean | null;
  probeUrl: string;
}> {
  const spec = getServiceHelpSpec(serviceId);
  const probeUrl = spec.healthProbeUrl;
  if (opts?.offlineOnly) {
    return { targetStatus: "unknown", internetReachable: false, probeUrl };
  }
  const doFetch = opts?.fetchFn ?? globalThis.fetch;

  let targetStatus: "reachable" | "degraded" | "unreachable" | "unknown" = "unknown";
  let targetHttpStatus: number | undefined;
  try {
    const res = await doFetch(probeUrl, {
      method: "GET",
      headers: { "User-Agent": "W5CDN-RadioPlanner/0.6.3" },
      signal: AbortSignal.timeout(2500),
    });
    targetHttpStatus = res.status;
    if (res.status >= 500 || res.status === 429) {
      targetStatus = "degraded";
    } else {
      targetStatus = "reachable";
    }
  } catch {
    targetStatus = "unreachable";
  }

  if (targetStatus === "reachable") {
    return { targetStatus, targetHttpStatus, internetReachable: true, probeUrl };
  }

  let internetReachable: boolean | null = null;
  try {
    const netRes = await doFetch(INTERNET_CONNECTIVITY_PROBE_URL, {
      method: "GET",
      signal: AbortSignal.timeout(2000),
    });
    internetReachable = netRes.status > 0;
  } catch {
    internetReachable = false;
  }

  return { targetStatus, targetHttpStatus, internetReachable, probeUrl };
}

/**
 * Diagnoses an external service failure before presenting it to the user:
 * - Classifies configuration/auth errors (`isTransient: false`) with specific instructions & links.
 * - For HTTP 429/5xx or network/DNS/timeout errors, probes target & internet reachability so
 *   transient target-side outages offer "Retry" or "Continue Without Service" instead of the bug-report error dialog.
 */
export async function diagnoseServiceFailure(opts: {
  serviceId: ServiceId;
  url?: string;
  httpStatus?: number;
  errorCode?: string;
  error?: unknown;
  offlineOnly?: boolean;
  fetchFn?: typeof fetch;
  extra?: Record<string, string>;
}): Promise<ServiceFailureDiagnostic> {
  const spec = getServiceHelpSpec(opts.serviceId);
  const status = opts.httpStatus;

  // 1. Offline mode explicitly active
  if (opts.offlineOnly) {
    return {
      serviceId: opts.serviceId,
      serviceName: spec.serviceName,
      category: "transient_offline",
      isTransient: true,
      isUserError: false,
      canContinueWithoutService: true,
      continueFallbackNote: spec.fallbackNote,
      targetStatus: "unknown",
      internetReachable: false,
      probeUrl: spec.healthProbeUrl,
      diagnosisSummary: `RadioPlanner is currently running in offline mode, so ${spec.serviceName} could not be contacted.`,
      helpTitle: `Continue without ${spec.serviceName}`,
      helpSteps: [
        "Reconnect to the internet or disable offline mode to contact live online services.",
        spec.fallbackNote,
      ],
      helpLinks: spec.docsLinks,
    };
  }

  // 2. Explicit client/config HTTP errors (400, 401, 403, 404) or missing-config reasons
  if (
    (status !== undefined && status >= 400 && status < 500 && status !== 429 && status !== 408) ||
    (opts.errorCode && ["missing_key", "missing_id", "missing", "ua_mismatch", "auth_failed"].includes(opts.errorCode))
  ) {
    const reasonKey = opts.errorCode || String(status || "config");
    const cfg = buildConfigHelp(opts.serviceId, reasonKey, opts.extra);
    const isMissingInput = Boolean(opts.errorCode && ["missing_key", "missing_id", "missing"].includes(opts.errorCode));
    return {
      serviceId: opts.serviceId,
      serviceName: spec.serviceName,
      category: "config_error",
      isTransient: false,
      isUserError: true,
      canContinueWithoutService: false,
      continueFallbackNote: spec.fallbackNote,
      targetStatus: isMissingInput ? "unknown" : "reachable",
      targetHttpStatus: status,
      internetReachable: isMissingInput ? null : true,
      probeUrl: opts.url || spec.healthProbeUrl,
      diagnosisSummary: isMissingInput
        ? `${spec.serviceName} requires configuration before testing.`
        : `${spec.serviceName} responded with HTTP ${status ?? "error"} — this indicates a configuration or credential issue rather than an application bug.`,
      helpTitle: cfg.helpTitle,
      helpSteps: cfg.helpSteps,
      helpLinks: cfg.helpLinks,
    };
  }

  // 3. Upstream rate limit / server outage (HTTP 408, 429, 5xx)
  if (status !== undefined && (status >= 500 || status === 429 || status === 408)) {
    const isRateLimit = status === 429;
    return {
      serviceId: opts.serviceId,
      serviceName: spec.serviceName,
      category: "transient_target_outage",
      isTransient: true,
      isUserError: false,
      canContinueWithoutService: true,
      continueFallbackNote: spec.fallbackNote,
      targetStatus: "degraded",
      targetHttpStatus: status,
      internetReachable: true,
      probeUrl: opts.url || spec.healthProbeUrl,
      diagnosisSummary: isRateLimit
        ? `${spec.serviceName} is temporarily rate-limiting requests (HTTP 429). Wait briefly before retrying.`
        : `${spec.serviceName} returned HTTP ${status} — this appears to be a temporary issue on ${spec.serviceName}'s servers.`,
      helpTitle: `${spec.serviceName} appears temporarily ${isRateLimit ? "rate-limited" : "unavailable"}`,
      helpSteps: [
        isRateLimit
          ? `Wait 15–60 seconds for ${spec.serviceName}'s rate limit window to reset, then click Retry.`
          : `Wait a minute and click Retry, or check ${spec.serviceName}'s status portal using the link below.`,
        spec.fallbackNote,
      ],
      helpLinks: spec.docsLinks,
    };
  }

  // 4. Network / fetch exception — check TLS vs transient DNS/timeout/target outage
  const desc = describeFetchError(opts.error, opts.url || spec.healthProbeUrl);
  if (desc.code && /CERT|SSL|TLS|UNABLE_TO_VERIFY/i.test(desc.code)) {
    return {
      serviceId: opts.serviceId,
      serviceName: spec.serviceName,
      category: "config_error",
      isTransient: false,
      isUserError: true,
      canContinueWithoutService: true,
      continueFallbackNote: spec.fallbackNote,
      targetStatus: "unreachable",
      internetReachable: null,
      probeUrl: opts.url || spec.healthProbeUrl,
      diagnosisSummary: `TLS/SSL verification failed connecting to ${spec.serviceName} (${desc.code}).`,
      helpTitle: "Fix TLS / Certificate Connection Error",
      helpSteps: [
        "Verify your computer's system clock, date, and timezone are accurate.",
        "Check whether a corporate VPN, proxy, or antivirus HTTPS scanner is intercepting connections.",
        "Check the service portal link below in a browser to see if the remote site's SSL certificate expired.",
      ],
      helpLinks: spec.docsLinks,
    };
  }

  // Run live target + internet reachability probe to pinpoint whether the target or local network is at fault
  const probe = await probeTargetConnectivity(opts.serviceId, {
    offlineOnly: opts.offlineOnly,
    fetchFn: opts.fetchFn,
  });

  if (probe.targetStatus === "reachable") {
    return {
      serviceId: opts.serviceId,
      serviceName: spec.serviceName,
      category: "transient_hiccup",
      isTransient: true,
      isUserError: false,
      canContinueWithoutService: true,
      continueFallbackNote: spec.fallbackNote,
      targetStatus: "reachable",
      targetHttpStatus: probe.targetHttpStatus,
      internetReachable: true,
      probeUrl: probe.probeUrl,
      diagnosisSummary: `A brief network or DNS hiccup occurred (${desc.summary}), but ${spec.serviceName} responded on our follow-up check — retrying now should succeed.`,
      helpTitle: `Brief network hiccup reaching ${spec.serviceName}`,
      helpSteps: [
        "Click 'Retry Now' — the follow-up health check reached the server successfully.",
        "If DNS lookups drop frequently on your ISP router, consider using Cloudflare (1.1.1.1) or Google (8.8.8.8) DNS.",
        spec.fallbackNote,
      ],
      helpLinks: spec.docsLinks,
    };
  }

  if (probe.internetReachable === true) {
    return {
      serviceId: opts.serviceId,
      serviceName: spec.serviceName,
      category: "transient_target_outage",
      isTransient: true,
      isUserError: false,
      canContinueWithoutService: true,
      continueFallbackNote: spec.fallbackNote,
      targetStatus: probe.targetStatus,
      targetHttpStatus: probe.targetHttpStatus,
      internetReachable: true,
      probeUrl: probe.probeUrl,
      diagnosisSummary: `Your internet connection is online, but ${spec.serviceName} did not respond (${desc.summary}). This looks like a temporary outage or maintenance on ${spec.serviceName}'s end.`,
      helpTitle: `${spec.serviceName} appears unreachable on their end`,
      helpSteps: [
        `Check ${spec.serviceName}'s website/status using the links below to see if they are undergoing maintenance.`,
        "You can continue working right now without this service — cached and local data will be used.",
        "Click 'Retry Now' later once the service recovers.",
      ],
      helpLinks: spec.docsLinks,
    };
  }

  return {
    serviceId: opts.serviceId,
    serviceName: spec.serviceName,
    category: "transient_offline",
    isTransient: true,
    isUserError: false,
    canContinueWithoutService: true,
    continueFallbackNote: spec.fallbackNote,
    targetStatus: "unreachable",
    internetReachable: false,
    probeUrl: probe.probeUrl,
    diagnosisSummary: `Neither ${spec.serviceName} nor our general internet check responded (${desc.summary}). Your network connection or local DNS server may be temporarily offline.`,
    helpTitle: "Internet or DNS connection interrupted",
    helpSteps: [
      "Verify your Wi-Fi, Ethernet, or VPN connection is active.",
      "If using an ISP router that occasionally drops DNS (ENOTFOUND), wait a few seconds and click 'Retry Now', or switch DNS to 1.1.1.1 / 8.8.8.8.",
      spec.fallbackNote,
    ],
    helpLinks: spec.docsLinks,
  };
}
