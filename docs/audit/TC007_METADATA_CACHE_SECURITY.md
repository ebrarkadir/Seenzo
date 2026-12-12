# TC-007 — Metadata Cache Security

**Status:** Design only.  
**Pattern baseline:** `performance_votes` / Edge `performance-vote` (JWT user client + `service_role` writes; no client DML policies).

---

## 1. Threat model (focused)

| Threat | Risk if ignored |
|--------|-----------------|
| Cache poisoning via mobile upsert of fake genres/overview | Compatibility / Watch Together scores manipulated |
| Catalog scrape through hydrate API | Violates Trakt “no reusable catalog copy” intent; burns rate limits |
| Service-role leakage to client | Full DB bypass |
| Cross-user rating leakage via hydrate response | Privacy / share-gate bypass |
| Storing user history in metadata table | Confuses authz boundaries; retention risk |

---

## 2. Trust boundaries

| Actor | May do | Must not do |
|-------|--------|-------------|
| Mobile client | Request hydrate for **authorized** `media_id`s; pass JWT | Write cache rows; supply authoritative metadata body; send `service_role` key |
| Edge Function | Validate JWT; enforce feature authz; call Trakt with server `TRAKT_CLIENT_ID`; upsert cache with service role | Trust client-provided genres/overview/subgenres as source of truth |
| `anon` / `authenticated` PostgREST | Prefer **no** direct table access | Direct INSERT/UPDATE/DELETE on cache |
| `service_role` | Server-only DML inside Edge | Appear in Expo/`EXPO_PUBLIC_*` |

**Hard rule:** Do not trust metadata submitted by mobile clients. Optional client hints (ids already on device) are display-only; server overwrites from Trakt summary endpoints.

---

## 3. RLS and grants (proposed)

Mirror performance-vote table lockdown:

```text
REVOKE ALL ON media_feature_cache FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON media_feature_cache TO service_role;
ALTER TABLE media_feature_cache ENABLE ROW LEVEL SECURITY;
-- No policies for anon/authenticated → Data API cannot read/write rows
```

**Assumption:** Keep table out of casual client access even if Data API exposes `public`. Prefer Edge-mediated responses only for V1.

If a future authenticated SELECT is required (not recommended for V1): still forbid INSERT/UPDATE from clients; SELECT would still need careful row filters and would make cache contents easier to scrape — avoid until necessary.

---

## 4. Edge authentication (reuse existing pattern)

Verified in `supabase/functions/performance-vote/index.ts`:

1. Require `Authorization` header.  
2. `createClient(url, anonKey, { global: { headers: { Authorization }}})` → `auth.getUser()`.  
3. Reject if no `user.id`.  
4. Separate `createClient(url, serviceKey)` for privileged DB ops.  
5. Secrets from `Deno.env`: `SUPABASE_URL`, `SUPABASE_ANON_KEY` / publishable, `SUPABASE_SERVICE_ROLE_KEY` / secret, `TRAKT_CLIENT_ID`.

Apply the same split to `media-feature-hydrate` (name TBD).

---

## 5. Authorization of which ids may be hydrated

Hydrate is not a public metadata CDN. Bound every request to a **feature purpose**:

### Compatibility V1 path (proposed)

Caller may request metadata only for media ids that appear in:

1. **Caller’s own** rated `media_entries` (always), and/or  
2. Peer ids returned by an **existing or new gated social RPC** that already enforces follow + `share_activity_with_followers` + blocks (same bar as friends liked media).

Edge must re-check gates server-side (do not trust client-supplied “friend id list” alone). Reject ids outside the allowed set (`403 forbidden_media`).

### Watch Together (future)

Session members’ candidate ids under session membership authz — design later; same cache table, different gate function.

### Reject

- Arbitrary unauthenticated id lists  
- Bulk ranges / “all movies page N”  
- Requests exceeding max unique ids per call (see performance doc)

---

## 6. Input validation

| Input | Validation |
|-------|------------|
| `media_ids[]` | Non-empty after dedupe; each matches `^trakt-(movie\|show)-[0-9]+$`; max length budget |
| `media_type` / `trakt_id` | Parsed from `media_id` only; ignore conflicting client fields |
| Body metadata | **Ignored** for writes |
| Purpose | Enum: `compatibility` \| `watch_together` \| `debug` (debug DEV-only) |

On Trakt response: whitelist fields (`title`, `year`, `genres`, `subgenres`, `overview`, `updated_at`). Discard people, images blobs, full raw JSON persistence.

---

## 7. Cache poisoning protections

1. **Single writer path:** Edge + service_role only.  
2. **Source of truth:** Trakt summary `extended=full` only.  
3. **No client upsert RPC.**  
4. **Negative cache** for 404 to prevent forced refetch loops (still rate-limit).  
5. **Version columns** prevent silent shape confusion after deploys.  
6. **Do not** merge untrusted client mediaLibrary snapshots into server rows.

---

## 8. Response minimization

Return only what the caller needs for frozen extractors:

```json
{
  "media_id": "trakt-show-1",
  "media_type": "show",
  "genres": ["drama", "crime"],
  "subgenres": ["police-procedural"],
  "overview": "...",
  "completeness": "partial",
  "cache": "hit"
}
```

Do not attach peer ratings, usernames, or other users’ tracking rows in the hydrate response. Compatibility scores stay in a separate, gated endpoint later.

---

## 9. Secrets and Trakt credentials

| Secret | Location | Notes |
|--------|----------|-------|
| `TRAKT_CLIENT_ID` | Edge env | Already used server-side for votes |
| `EXPO_PUBLIC_TRAKT_CLIENT_ID` | Mobile | Client Discover only; not authoritative for cache writes |
| Service role | Edge only | Never in git, zip packs, or client bundles |

Do not log full overviews or API keys. Bound `last_error` to short codes (`trakt_429`, `trakt_404`, `timeout`).

---

## 10. Alignment with prior Compatibility security notes

`TASTE_COMPATIBILITY_SECURITY.md` forbids unconstrained `.from('media_entries')` for peers. Metadata cache does **not** relax that: it only stores **catalog** fields for ids already authorized by social/tracking gates. Combining hydrate with a new Compatibility Edge still requires the same follow/share/block checks.
