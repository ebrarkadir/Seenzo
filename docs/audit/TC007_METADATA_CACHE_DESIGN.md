# TC-007 — Media Metadata Cache Design

**Status:** Design only (non-executable).  
**Checkpoint context:** Compatibility V1.0.1 and Recommendation V5.0.2 frozen.  
**Scope:** Shared server-side metadata cache foundation for Taste Compatibility and future Watch Together.  
**Non-goals:** Implement production migration/Edge Function; change V5 or Compatibility math; store user ratings or preferences.

---

## 1. Current architecture (verified)

| Layer | Role today | Metadata? |
|-------|------------|-----------|
| `supabase` `media_entries` | Per-user tracking/ratings only | **No** genres/overview (`20261114153000_create_tracking_schema.sql` header: catalog metadata stays outside) |
| Client `src/services/trakt/*` | Trakt GET via `EXPO_PUBLIC_TRAKT_CLIENT_ID`; summary hydrate `extended=full` | Yes, device-local |
| Client `src/data/mediaLibrary.js` | In-memory + AsyncStorage `seenzo.catalog.v1` | Yes, **device cache only** |
| Edge `performance-vote` / `movie-performance-vote` | JWT user client + `service_role` admin; server `TRAKT_CLIENT_ID` for people validation; **in-memory** actor-id TTL cache | Not a durable catalog cache |
| Compatibility `tasteCompatibility.js` | Pure offline scorer; expects rated rows with `media` objects | Consumes features from `buildMediaFeatures` |
| V5 `mediaFeatures.js` | Pure feature extraction | Shared extractor used by Compatibility |

**Gap:** Cross-device / server Compatibility (and later Watch Together) cannot rely on another user’s AsyncStorage. Genres and overviews are not in Postgres today.

---

## 2. Exact metadata fields consumed by Compatibility V1.0.1

`calculateTasteCompatibility` → `normalize` → `buildMediaFeatures(row.media)` → four group vectors only:

| Feature group | Weight | Derived from media fields | Notes |
|---------------|--------|---------------------------|-------|
| `genres` | 0.45 | `media.genres[]` (or demo `genreKey`) via `mediaGenres` | Primary completeness gate (`coverage` requires genres on signal ratings) |
| `pairs` | 0.20 | Ordered genre pairs from `genres` via `genrePairKey` | Derived; do not store separately unless denormalizing for SQL |
| `subgenres` | 0.25 | `media.subgenres[]` via `mediaSubgenres` (incidental tags dropped at extract time) | Optional; lifts score ceiling / confidence |
| `themeTokens` | 0.10 | `media.overview` **or** `media.synopsis` via `mediaOverviewTokens` | Optional; empty if text thin/`<24` chars or `<4` tokens |

**Row identity (not cache content):** `id` (app media id string), `mediaKind` (`movie`\|`show`), `rating` (1–10). Ratings stay in user tables / request payload — **never** in the metadata cache.

**Computed by extractor but unused by Compatibility groups:** `title`, `format`, `eraFlags`, `distinctive`, `family`, `avail`, `hasOverview`. Cache may omit storing derived vectors and re-run frozen JS extractors server-side when needed.

**Minimum raw inputs to persist for Compatibility reuse:**

1. `genres` (text array, normalized lowercase slugs)  
2. `subgenres` (text array, Trakt slugs; incidental filtering stays in extractor)  
3. `overview` (text, nullable) — prefer storing overview over pre-tokenized themes so extractor-version bumps do not require Trakt refetch  

Optional display/debug: `title`, `year` (not required for Compatibility math).

---

## 3. Proposed table: `media_feature_cache`

Demand-shaped **feature input** cache — not a full Trakt catalog mirror.

### 3.1 Columns

| Column | Type | Purpose |
|--------|------|---------|
| `media_type` | `text` | `movie` \| `show` |
| `provider` | `text` | `'trakt'` only for V1 |
| `trakt_id` | `bigint` | Numeric Trakt id |
| `media_id` | `text` | App id `trakt-movie-{id}` / `trakt-show-{id}` |
| `title` | `text` null | Optional debug/display; not scored by Compatibility |
| `year` | `integer` null | Optional |
| `genres` | `text[]` not null default `{}` | Required input surface |
| `subgenres` | `text[]` not null default `{}` | May be empty (partial) |
| `overview` | `text` null | Theme source; truncate to a bounded max (e.g. 4k chars) |
| `completeness` | `text` | `complete` \| `partial` \| `missing` \| `unavailable` |
| `has_genres` | `boolean` generated or stored | Fast filter |
| `has_subgenres` | `boolean` | Fast filter |
| `has_overview` | `boolean` | Fast filter |
| `metadata_schema_version` | `text` | Shape of **stored** columns (e.g. `mfc-1`) |
| `feature_extractor_version` | `text` | Version of extraction contract last validated against this row (e.g. `v5-mediaFeatures@5.0.2` / `compat-1.0.1-offline`) — informational; re-extract in process |
| `trakt_updated_at` | `timestamptz` null | From Trakt `updated_at` when present |
| `fetched_at` | `timestamptz` not null | Last successful Trakt summary fetch |
| `expires_at` | `timestamptz` not null | Soft TTL for refresh eligibility |
| `source_endpoint` | `text` | e.g. `GET /movies/{id}?extended=full` |
| `last_error` | `text` null | Last hydrate failure code (bounded) |
| `created_at` / `updated_at` | `timestamptz` | Audit |

### 3.2 Identity and indexes

- **Unique:** `(provider, media_type, trakt_id)`  
- **Unique:** `(media_id)` (matches app identity constraints)  
- Index: `(expires_at)` for refresh workers (optional later)  
- Index: `(completeness)` optional  
- Check: `media_id` regex same as `media_entries` identity  
- Check: `media_type in ('movie','show')`, `provider = 'trakt'`

### 3.3 Explicitly excluded

- User ratings, preferences, watch history, follow graph  
- Full Trakt JSON / people / seasons / episodes / images blobs  
- Community rating/votes (not used by Compatibility V1.0.1)  
- Artwork URLs (image caching is a separate concern per Trakt Images guide)

---

## 4. Expiration and refresh strategy

**Verified (Trakt API Use Policy):** Caching on a backend that supports app features is permitted; **no fixed maximum cache duration** is mandated; refresh must stay proportionate to features users actually use; catalog mirroring is forbidden.

**Proposed Seenzo policy (product assumption, within policy):**

| State | Rule |
|-------|------|
| Fresh hit | `now() < expires_at` and `completeness in ('complete','partial')` → serve |
| Soft expired | Eligible for refresh **only when requested** by an authorized feature call |
| Partial | Serve genres immediately; enqueue overview/subgenre fill if budget remains |
| Unavailable / 404 | Short negative cache (`expires_at` soon, e.g. 24h) to stop stampede |
| Extractor bump | Recompute tokens in-process from stored overview/genres; Trakt refetch only if schema needs new raw fields |

**Suggested soft TTL (assumption):** 30–90 days for complete rows; shorter for partial. Not a Trakt requirement — choose for UX vs rate-limit budget.

**Demand shaping (aligned with Trakt maintainer guidance):** Populate only ids that appear in authorized Compatibility / Watch Together requests. No background full-catalog crawl.

---

## 5. Trakt data usage (verified vs assumption)

### Official sources

| Document | URL |
|----------|-----|
| API Use Policy | https://developer.trakt.tv/docs/api-use-policy |
| Caching and Fresh Data | https://developer.trakt.tv/docs/caching-and-fresh-data |
| Rate Limits | https://developer.trakt.tv/docs/rate-limiting |
| Images | https://developer.trakt.tv/docs/images |
| Status Codes | https://developer.trakt.tv/docs/status-codes |
| Maintainer clarification (demand-shaped cache) | https://github.com/trakt/trakt-api/discussions/943 |

### Verified requirements (from official docs / maintainer replies)

1. Backend caching that supports features users use is **permitted**.  
2. **No fixed maximum** cache duration or required refresh interval under the API Use Policy.  
3. Caching must **not** become a reusable copy / mirror of Trakt’s catalog; stop using Trakt-sourced catalog metadata if the integration ends.  
4. Collection and refresh must stay **proportionate** to actual feature use; respect rate limits; do not evade limits with extra apps/keys.  
5. Metadata freshness: use summary endpoints `GET /movies/{id}?extended=full` and `GET /shows/{id}?extended=full` as source of truth; nested list/sync objects are convenience snapshots only.  
6. On `429`, honor `Retry-After` when present; otherwise bounded exponential backoff; do not tight-loop.  
7. Standard unauth GET limit published as **500 / 5 minutes** per client id + public IP (Premium higher; read live `X-Ratelimit`).  
8. Images must be cached if displayed (hotlinking forbidden) — **out of scope** for this feature-input table.  
9. Maintainer guidance: cache what users actually look at; a cache that fills ahead of demand slowly becomes the forbidden catalog copy.

### Assumptions (Seenzo product choices — not Trakt mandates)

1. Soft TTL of roughly 30–90 days for complete feature rows.  
2. Max 80 ids / 20–40 Trakt fetches per hydrate request.  
3. Store overview text (bounded) rather than only theme tokens.  
4. Negative-cache 404s for ~24h.  
5. Compatibility/Watch Together are valid “features users use” justifying on-demand caching of **their** title ids only.

### Explicit non-assumption

**Do not assume** permanent storage of all catalog metadata is permitted. V1 cache is **demand-shaped**, id-gated, and deletable — not a preloaded Trakt mirror.

### Server fetch contract

- Summary `extended=full` only for cache fills.  
- Server secret: `TRAKT_CLIENT_ID` in Edge env (same pattern as `performance-vote`).  
- Never accept client-submitted genre/overview as authoritative writes.

---

## 6. Service topology (proposed)

```text
Mobile (auth JWT)
  → Edge Function: media-feature-hydrate (or compatibility wrapper)
       → Auth getUser (anon key + Authorization)
       → Authorize media_id set (caller-owned ratings and/or gated peer ids)
       → Batch SELECT media_feature_cache
       → Misses: bounded concurrent Trakt summary GETs
       → Upsert via service_role only
       → Return minimal media feature inputs (or pre-built groups)
V5 / Compatibility JS remain pure; recommendation engine unchanged
```

Client `mediaLibrary` continues for Discover UX; server cache is the **shared** path for multi-user features.

---

## 7. Future reuse without changing V5.0.2

| Feature | How cache helps | Engine change? |
|---------|-----------------|----------------|
| Taste Compatibility | Hydrate both users’ rated `media_id`s → attach `{genres,subgenres,overview}` → call frozen `calculateTasteCompatibility` | **None** |
| Watch Together (future) | Hydrate candidate title ids for shared-session ranking inputs using same feature extractors | **None** to V5; new WT module later |
| Recommendation V5 Discover | Remains client Trakt + `mediaLibrary` for V1; optional later read-through of cache is additive | **No freeze break** if Discover does not switch |

Store **raw feature inputs**, not Compatibility scores — scores are user-pair specific and must not live in this table.

---

## 8. Draft artifacts

- SQL draft: `docs/audit/tc007/draft_media_feature_cache.sql`  
- Interfaces: `docs/audit/tc007/TC007_SERVICE_INTERFACES.md`  
- Security: `TC007_METADATA_CACHE_SECURITY.md`  
- Performance: `TC007_METADATA_CACHE_PERFORMANCE.md`
