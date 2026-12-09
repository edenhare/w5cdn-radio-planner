/**
 * @file src/electron/main/providers/geocoding.ts — Module src/electron/main/providers/geocoding.ts for the W5CDN Amateur Radio Desktop Suite.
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
 * Offline & Online Geocoding, Haversine distance, Cross-Track distance, and IP Geolocation.
 */

import fs from "node:fs";
import path from "node:path";
import { haversineMiles, pointToRouteMetrics, pointToSegmentDistanceMiles } from "w5cdn-suite-core";
import { resolveResourcesDir } from "../paths";

export { haversineMiles, pointToRouteMetrics, pointToSegmentDistanceMiles };

const USER_AGENT = "W5CDN-RadioPlanner/0.2.0 (Amateur Radio Codeplug Studio)";

let offlineCitiesCache: Record<string, [number, number]> | null = null;

/**
 * Gets offline cities.
 */
export function getOfflineCities(): Record<string, [number, number]> {
  if (offlineCitiesCache) return offlineCitiesCache;
  try {
    const filePath = path.join(resolveResourcesDir(), "offline_cities.json");
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8")) as Record<string, [number, number]>;
    offlineCitiesCache = parsed;
    return parsed;
  } catch {
    offlineCitiesCache = {};
    return offlineCitiesCache;
  }
}

/**
 * Encapsulates geocoding provider state, persistence, and domain operations.
 */
export class GeocodingProvider {
  private memoryCache = new Map<string, [number, number]>();
  private offlineOnly: boolean;

  constructor(offlineOnly = false) {
    this.offlineOnly = offlineOnly;
  }

  /**
   * Lookups offline.
   * @param query — query input parameter.
   */
  private lookupOffline(query: string): [number, number] | null {
    const cities = getOfflineCities();
    const cleaned = query.trim().toLowerCase();
    if (!cleaned) return null;

    if (cleaned in cities) return cities[cleaned];

    // Try stripping commas and normalizing whitespace
    const norm = cleaned.replace(/,/g, " ").replace(/\s+/g, " ").trim();
    for (const [k, coords] of Object.entries(cities)) {
      const kNorm = k.toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ").trim();
      if (kNorm === norm) return coords;
    }

    // Try city-name-only match ONLY when no state/region qualifier was supplied (e.g. "Tyler" -> "tyler, tx").
    // When a comma/state is present (e.g. "Springfield, MO"), let online geocoding resolve the exact state.
    if (!cleaned.includes(",")) {
      const firstToken = cleaned.trim();
      if (firstToken.length >= 3) {
        for (const [k, coords] of Object.entries(cities)) {
          if (k.toLowerCase().split(",")[0].trim() === firstToken) {
            return coords;
          }
        }
      }
    }
    return null;
  }

  /**
   * Geocode a location string ("Tyler, TX", "75701", "32.35,-95.30") to [lat, lon].
   */
  async geocode(location: string): Promise<[number, number] | null> {
    const raw = (location || "").trim();
    if (!raw) return null;

    // 1. Direct "lat, lon" pair
    const coordMatch = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lon = Number(coordMatch[2]);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        return [lat, lon];
      }
    }

    const key = raw.toLowerCase();
    const cached = this.memoryCache.get(key);
    if (cached) return cached;

    const offline = this.lookupOffline(raw);
    if (offline) {
      this.memoryCache.set(key, offline);
      return offline;
    }

    if (this.offlineOnly) return null;

    // 2. Online OpenStreetMap Nominatim lookup
    try {
      const url = new URL("https://nominatim.openstreetmap.org/search");
      url.searchParams.set("q", raw);
      url.searchParams.set("format", "json");
      url.searchParams.set("limit", "1");
      url.searchParams.set("countrycodes", "us,ca");

      const res = await fetch(url.toString(), {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const data = (await res.json()) as Array<{ lat?: string; lon?: string }>;
        if (Array.isArray(data) && data.length > 0 && data[0].lat && data[0].lon) {
          const lat = Number(data[0].lat);
          const lon = Number(data[0].lon);
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            const pair: [number, number] = [lat, lon];
            this.memoryCache.set(key, pair);
            return pair;
          }
        }
      }
    } catch {
      // Offline or timeout
    }
    return null;
  }

  /**
   * Reverse-geocode [lat, lon] to a human-readable "City, ST" label.
   */
  async reverseGeocode(lat: number, lon: number): Promise<string | null> {
    if (!this.offlineOnly) {
      try {
        const url = new URL("https://nominatim.openstreetmap.org/reverse");
        url.searchParams.set("lat", String(lat));
        url.searchParams.set("lon", String(lon));
        url.searchParams.set("format", "json");
        url.searchParams.set("zoom", "10");

        const res = await fetch(url.toString(), {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            address?: { city?: string; town?: string; village?: string; county?: string; state?: string };
          };
          const addr = data?.address;
          if (addr) {
            const place = addr.city || addr.town || addr.village || addr.county || "";
            const state = addr.state || "";
            if (place && state) return `${place}, ${state}`;
            if (place) return place;
          }
        }
      } catch {
        // Fallback to nearest offline city
      }
    }

    // Nearest offline city fallback
    let nearestName: string | null = null;
    let nearestDist = Infinity;
    for (const [name, [cLat, cLon]] of Object.entries(getOfflineCities())) {
      const d = haversineMiles(lat, lon, cLat, cLon);
      if (d < nearestDist) {
        nearestDist = d;
        nearestName = name
          .split(",")
          .map((part, idx) => (idx === 1 ? part.trim().toUpperCase() : part.trim().replace(/\b\w/g, (c) => c.toUpperCase())))
          .join(", ");
      }
    }
    return nearestName;
  }

  /**
   * Estimate current user location via IP geolocation (falls back gracefully when offline).
   */
  async geolocateByIp(): Promise<{ lat: number; lon: number; label: string; source: string } | null> {
    if (this.offlineOnly) return null;
    try {
      const res = await fetch("http://ip-api.com/json/?fields=status,city,region,lat,lon", {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          status?: string;
          city?: string;
          region?: string;
          lat?: number;
          lon?: number;
        };
        if (data.status === "success" && typeof data.lat === "number" && typeof data.lon === "number") {
          const label = data.city && data.region ? `${data.city}, ${data.region}` : `${data.lat.toFixed(4)}, ${data.lon.toFixed(4)}`;
          return { lat: data.lat, lon: data.lon, label, source: "ip" };
        }
      }
    } catch {
      // Offline
    }
    return null;
  }
}
