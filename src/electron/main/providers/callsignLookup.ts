/**
 * @file src/electron/main/providers/callsignLookup.ts — Module src/electron/main/providers/callsignLookup.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Amateur Radio Callsign Lookup Service (QRZ.com XML API + Callook.info fallback).
 * Uses `assertSafeXml` and `extractXmlTag` from `w5cdn-suite-core`.
 */

import fs from "node:fs";
import path from "node:path";
import {
  assertSafeXml,
  extractXmlTag as coreExtractXmlTag,
  readSharedOperatorCache,
  writeSharedOperatorCache,
} from "w5cdn-suite-core";
import { describeFetchError, fetchWithTransientRetry } from "./dmrNetworks";
import { type ServiceFailureDiagnostic, diagnoseServiceFailure } from "./serviceDiagnostics";

/**
 * Resolves user agent.
 */
function resolveUserAgent(): string {
  for (const rel of ["../../../package.json", "../../../../package.json", "package.json"]) {
    try {
      const p = path.resolve(__dirname, rel);
      if (fs.existsSync(p)) {
        const pkg = JSON.parse(fs.readFileSync(p, "utf-8")) as { version?: string };
        if (pkg?.version) return `W5CDN-RadioPlanner/${pkg.version}`;
      }
    } catch {
      // continue
    }
  }
  return "W5CDN-RadioPlanner/0.4.0";
}

const USER_AGENT = resolveUserAgent();

/**
 * Handles extract xml tag.
 * @param xml — xml input parameter.
 * @param tag — tag input parameter.
 */
function extractXmlTag(xml: string, tag: string): string | null {
  assertSafeXml(xml);
  const val = coreExtractXmlTag(xml, tag);
  return val || null;
}

/**
 * Data contract and TypeScript shape for callsign lookup result.
 */
export interface CallsignLookupResult {
  callsign: string;
  name: string;
  city: string;
  state: string;
  grid: string;
  lat: number | null;
  lon: number | null;
  licenseClass: string;
  source: string;
}

/**
 * Encapsulates callsign lookup service state, persistence, and domain operations.
 */
export class CallsignLookupService {
  private qrzUsername: string | null;
  private qrzPassword: string | null;
  private sharedCacheDir: string | null;
  private sessionKey: string | null = null;

  constructor(qrzUsername?: string | null, qrzPassword?: string | null, sharedCacheDir?: string | null) {
    this.qrzUsername = qrzUsername?.trim() || null;
    this.qrzPassword = qrzPassword?.trim() || null;
    this.sharedCacheDir = sharedCacheDir?.trim() || null;
  }

  private async authenticateQrz(): Promise<{
    key: string | null;
    error?: string;
    status?: number;
    url?: string;
    errorCause?: string;
    help?: string;
    diagnostic?: ServiceFailureDiagnostic;
  }> {
    const endpointUrl = "https://xmldata.qrz.com/xml/current/";
    if (!this.qrzUsername || !this.qrzPassword) {
      const diagnostic = await diagnoseServiceFailure({ serviceId: "qrz", url: endpointUrl, errorCode: "missing" });
      return {
        key: null,
        url: endpointUrl,
        error: "QRZ credentials not configured.",
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      };
    }
    try {
      const url = new URL(endpointUrl);
      url.searchParams.set("username", this.qrzUsername);
      url.searchParams.set("password", this.qrzPassword);
      url.searchParams.set("agent", USER_AGENT);
      const res = await fetchWithTransientRetry(url.toString(), {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) {
        const diagnostic = await diagnoseServiceFailure({ serviceId: "qrz", url: endpointUrl, httpStatus: res.status });
        return {
          key: null,
          status: res.status,
          url: endpointUrl,
          error: `QRZ HTTP ${res.status}`,
          help: diagnostic.helpSteps.join("\n"),
          diagnostic,
        };
      }
      const xml = await res.text();
      const key = extractXmlTag(xml, "Key");
      const err = extractXmlTag(xml, "Error");
      if (key) {
        this.sessionKey = key;
        return { key, status: res.status, url: endpointUrl };
      }
      const diagnostic = await diagnoseServiceFailure({
        serviceId: "qrz",
        url: endpointUrl,
        httpStatus: 401,
        errorCode: "auth_failed",
      });
      return {
        key: null,
        status: res.status,
        url: endpointUrl,
        error: err || "QRZ authentication failed.",
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
      };
    } catch (err) {
      const desc = describeFetchError(err, endpointUrl);
      const diagnostic = await diagnoseServiceFailure({
        serviceId: "qrz",
        url: endpointUrl,
        error: err,
      });
      return {
        key: null,
        url: endpointUrl,
        errorCause: desc.detail,
        help: diagnostic.helpSteps.join("\n"),
        diagnostic,
        error: `QRZ XML API unreachable: ${desc.summary}`,
      };
    }
  }

  async testQrzLogin(): Promise<{
    ok: boolean;
    message: string;
    status?: number;
    url?: string;
    method?: string;
    errorCause?: string;
    help?: string;
    diagnostic?: ServiceFailureDiagnostic;
  }> {
    const auth = await this.authenticateQrz();
    if (auth.key) {
      return {
        ok: true,
        status: auth.status,
        url: auth.url,
        method: "GET",
        message: "QRZ XML session authenticated successfully.",
      };
    }
    return {
      ok: false,
      status: auth.status,
      url: auth.url,
      method: "GET",
      errorCause: auth.errorCause,
      help: auth.help,
      diagnostic: auth.diagnostic,
      message: auth.error || "QRZ authentication failed.",
    };
  }

  /**
   * Lookups QRZ asynchronously.
   * @param callsign — callsign input parameter.
   */
  private async lookupQrz(callsign: string): Promise<CallsignLookupResult | null> {
    if (!this.qrzUsername || !this.qrzPassword) return null;
    if (!this.sessionKey) {
      const auth = await this.authenticateQrz();
      if (!auth.key) return null;
    }

    try {
      const url = new URL("https://xmldata.qrz.com/xml/current/");
      url.searchParams.set("s", this.sessionKey!);
      url.searchParams.set("callsign", callsign);
      const res = await fetch(url.toString(), {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) return null;
      const xml = await res.text();
      const call = extractXmlTag(xml, "call");
      if (!call) return null;

      const fname = extractXmlTag(xml, "fname") || "";
      const lname = extractXmlTag(xml, "name") || "";
      const latStr = extractXmlTag(xml, "lat");
      const lonStr = extractXmlTag(xml, "lon");
      const lat = latStr !== null && Number.isFinite(Number(latStr)) ? Number(latStr) : null;
      const lon = lonStr !== null && Number.isFinite(Number(lonStr)) ? Number(lonStr) : null;

      return {
        callsign: call.toUpperCase(),
        name: `${fname} ${lname}`.trim(),
        city: extractXmlTag(xml, "addr2") || "",
        state: extractXmlTag(xml, "state") || "",
        grid: extractXmlTag(xml, "grid") || "",
        lat,
        lon,
        licenseClass: extractXmlTag(xml, "class") || "",
        source: "QRZ",
      };
    } catch {
      return null;
    }
  }

  /**
   * Lookups callook asynchronously.
   * @param callsign — callsign input parameter.
   */
  private async lookupCallook(callsign: string): Promise<CallsignLookupResult | null> {
    try {
      const url = `https://callook.info/${encodeURIComponent(callsign)}/json`;
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        status?: string;
        current?: { callsign?: string; operClass?: string };
        name?: string;
        address?: { line2?: string };
        location?: { latitude?: string; longitude?: string; gridsquare?: string };
      };
      if (data.status !== "VALID") return null;

      const line2 = data.address?.line2 || "";
      let city = "";
      let state = "";
      const match = line2.match(/^(.+?),\s*([A-Z]{2})\b/);
      if (match) {
        city = match[1].trim();
        state = match[2].trim();
      }

      const lat = data.location?.latitude ? Number(data.location.latitude) : null;
      const lon = data.location?.longitude ? Number(data.location.longitude) : null;

      return {
        callsign: (data.current?.callsign || callsign).toUpperCase(),
        name: data.name || "",
        city,
        state,
        grid: data.location?.gridsquare || "",
        lat: lat !== null && Number.isFinite(lat) ? lat : null,
        lon: lon !== null && Number.isFinite(lon) ? lon : null,
        licenseClass: data.current?.operClass || "",
        source: "Callook.info",
      };
    } catch {
      return null;
    }
  }

  /**
   * Lookups asynchronously.
   * @param callsign — callsign input parameter.
   * @param ttlDays — ttl days input parameter.
   */
  async lookup(callsign: string, ttlDays = 30): Promise<CallsignLookupResult | null> {
    const clean = (callsign || "").trim().toUpperCase().replace(/[^A-Z0-9/]/g, "");
    if (!clean) return null;

    if (this.sharedCacheDir) {
      const cached = readSharedOperatorCache(this.sharedCacheDir, clean, ttlDays);
      if (cached) {
        return {
          callsign: cached.callsign,
          name: cached.name,
          city: cached.city,
          state: cached.state,
          grid: cached.grid,
          lat: null,
          lon: null,
          licenseClass: cached.license_class,
          source: cached.source || "shared-cache",
        };
      }
    }

    let result: CallsignLookupResult | null = null;
    if (this.qrzUsername && this.qrzPassword) {
      result = await this.lookupQrz(clean);
    }
    if (!result) {
      result = await this.lookupCallook(clean);
    }
    if (result && this.sharedCacheDir) {
      const csz = [result.city, result.state].filter(Boolean).join(", ");
      writeSharedOperatorCache(this.sharedCacheDir, {
        found: true,
        callsign: result.callsign,
        name: result.name,
        address: "",
        city: result.city,
        state: result.state,
        zip: "",
        city_state_zip: csz,
        qth: csz,
        county: "",
        grid: result.grid,
        lat: result.lat,
        lon: result.lon,
        country: "United States",
        license_class: result.licenseClass,
        email: "",
        source: result.source.toLowerCase().includes("qrz") ? "qrz" : "callook",
      }, { ttlDays });
    }
    return result;
  }
}
