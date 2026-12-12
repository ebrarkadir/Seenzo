# TC-007 — Metadata Cache Performance

**Status:** Design only.  
**Goal:** Support Compatibility (and later Watch Together) hydration **without unbounded Trakt fan-out**.  
**Constraint:** Stay inside Trakt rate limits and demand-shaped caching policy.

---

## 1. Existing client behaviors (verified)

| Mechanism | Location | Behavior |
|-----------|----------|----------|
| Request timeout | `trakt/client.js` | 12s AbortController |
| 429 handling | `trakt/client.js` | Honor `Retry-After` if ≤30s; single retry |
| Device cache | `mediaLibrary.js` | AsyncStorage merge; no server share |
| Edge memory cache | `performance-vote` | Actor ids TTL 30m — process-local only |

Server durable cache must add batching and single-flight; do not N+1 Trakt from Edge per id without limits.

---

## 2. Batch cache lookup

**Request:** deduped `media_ids: string[]`.

**DB:** single query:

```sql
select * from media_feature_cache
where media_id = any($1::text[]);
```

Partition results into `hits` / `misses` / `soft_expired` / `negative`.

Prefer serving soft-expired **partial/complete** rows immediately while optionally refreshing in-budget (stale-while-revalidate). Never block the whole batch on the slowest miss beyond the request timeout budget.

---

## 3. Deduplicated hydration

Within one Edge isolate:

1. Normalize ids → unique set.  
2. Coalesce concurrent in-flight Trakt fetches by `media_id` (promise map / single-flight).  
3. Across isolates: rely on upsert + short negative cache; optional advisory lock `pg_try_advisory_xact_lock(hashtext(media_id))` **Assumption** for stampede control without new infra (Redis not required for V1).

---

## 4. Bounded concurrency and hydration budget

| Knob | Proposed V1 default (assumption) | Rationale |
|------|----------------------------------|-----------|
| Max unique ids per request | 80 | Caps Compatibility histories; large users truncate / sample |
| Max Trakt fetches per request | 20–40 | Leaves headroom under 500/5min unauth bucket |
| Concurrent Trakt GETs | 3–5 | Avoid burst 429 |
| Per-request wall time | ≤ 8–10s | Under client UX patience; below Trakt 12s client timeout analogue |
| Retries on 429 | 1 (if `Retry-After` ≤ 15s) else abort remaining misses | Matches client spirit; no tight loops |

**Large user history:** Compatibility already needs informative ratings; hydrate **rated signal rows first** (rating ≤4 or ≥7), then fill until budget. Incomplete metadata → Compatibility returns `insufficient_data` / lower confidence (existing offline behavior) rather than inventing tags.

---

## 5. Timeout handling

| Layer | Behavior |
|-------|----------|
| Per Trakt GET | Abort after ~8s; mark id `unavailable` temporary |
| Batch | Return hits + partials; list `pending` / `failed` ids |
| Client | May retry later; must not spin |

Never leave the request open for sequential hundreds of fetches.

---

## 6. Trakt 429 and Retry-After

**Verified:** [Rate Limits](https://developer.trakt.tv/docs/rate-limiting)

- On `429`, wait **at least** `Retry-After` seconds when present.  
- If header missing, exponential backoff + jitter with **bounded** retries.  
- Do not immediately loop.  
- Log status, `X-Ratelimit`, `Retry-After`, endpoint, auth mode.

**Server policy:** On 429 mid-batch: stop further misses in that request; return cache hits; set short global “cool down” flag in Edge memory for the isolate; surface `trakt_rate_limited` in response meta.

Standard unauthenticated GET budget: **500 / 5 minutes / client id + public IP** (Edge shares one IP — critical). Central cache exists specifically so many users do not each fan out.

---

## 7. Concurrent cache-miss protection

```text
miss(id) → try local single-flight
         → else try advisory lock
         → fetch Trakt
         → upsert
         → release
parallel waiters await same promise / re-read row
```

Avoid thundering herd when two users open Compatibility on overlapping titles.

---

## 8. Partial metadata

| Completeness | Serve? | Refresh? |
|--------------|--------|----------|
| `complete` (genres + useful overview and/or subgenres) | Yes | On soft expiry only |
| `partial` (genres only) | Yes — Compatibility can still run with lower ceiling | Prefer fill overview/subgenres when budget allows |
| `missing` (never fetched) | No body | Fetch if budget |
| `unavailable` (404/gone) | Empty stub | Retry after negative TTL |

Do not block Compatibility solely because subgenres are empty — offline algorithm already treats missing subgenres/themes as weaker evidence.

---

## 9. Invalidation

| Event | Action |
|-------|--------|
| Soft `expires_at` passed | Refresh on next authorized demand |
| Trakt `updated_at` newer than `trakt_updated_at` | Refresh when observed |
| `metadata_schema_version` bump needing new columns | Migration + refetch on demand |
| Extractor-only bump | Re-tokenize from stored overview/genres in process; no Trakt |
| Integration end / app shutdown | Stop using Trakt-sourced rows (policy); purge job out of scope for V1 design detail |

No user-rating event invalidates metadata rows (ratings are not stored here).

---

## 10. What not to build for V1

- Redis / queue workers / full CDN catalog  
- Background crawler of trending/popular into cache  
- Per-image binary store (separate if needed for posters)  
- Changing V5 Discover to depend on this table before Compatibility ships

Keep infrastructure minimal: **one table + one Edge hydrate function + service_role writes**.
