# DMR Talkgroup Lookup API Reference Notes (BrandMeister v2 & TGIF v1)

Reference notes for upcoming DMR talkgroup lookup integration in W5CDN RadioPlanner.
API keys are currently stored locally in the user's `tokens` file (`ApiTokens.brandMeisterApiKey` and `ApiTokens.tgifApiKey`) and configured under **Preferences → DMR**.

---

## BrandMeister (API v2)

BrandMeister's v2 API returns live repeater/hotspot configurations in JSON for automating codeplug generation:

- **Talkgroups & Timeslots**:
  - `GET https://api.brandmeister.network/v2/device/{repeater_id}/talkgroup`
  - Returns the list of static talkgroups and their assigned timeslots for that repeater or hotspot.
- **Repeater Metadata**:
  - `GET https://api.brandmeister.network/v2/device/{repeater_id}`
  - Returns the device's general details (frequencies, color code, callsign, etc.).
- **Authentication**:
  - Public read-only lookups for repeaters work without sysop access.
  - Authenticated calls (e.g., `POST` or `DELETE` to add/remove static TGs on your own hotspot) use a v2 Bearer token (JWT) generated in **BrandMeister SelfCare → Profile Settings → API Keys**.
  - Header: `Authorization: Bearer <brandMeisterApiKey>`
  - Stored as `ApiTokens.brandMeisterApiKey` (up to 4096 chars to accommodate full JWTs).

---

## TGIF Network (Static Talkgroups API v1)

TGIF provides an official API for static talkgroups, scoped to the authenticated user's own account (cannot query arbitrary third-party repeaters):

- **Endpoint**:
  - `GET https://api.tgif.network/v1/static-talkgroups/{device_dmr_id}`
  - Also supports `POST`, `DELETE`, and `PUT` for managing static talkgroup memberships.
- **Data Model**:
  - Returns `supports_ts1`, `supports_ts2`, and an array of slot/talkgroup pairs (e.g., `{"slot": 2, "talkgroup": 31665}`).
- **Authentication & Scope**:
  - Requires `Authorization: Bearer <tgifApiKey>` header.
  - TGIF validates at runtime that `device_dmr_id` belongs to the authenticated account, is currently online, and is using TGIF secure hotspot authentication.
  - Stored as `ApiTokens.tgifApiKey`.
