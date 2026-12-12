# TC-007 — Proposed Service Interfaces (Draft)

**Status:** Contracts only. Not implemented.  
**Transport assumption:** Supabase Edge Function invoked with user JWT (same as `performance-vote`).

---

## 1. `POST /functions/v1/media-feature-hydrate`

### Request

```json
{
  "purpose": "compatibility",
  "media_ids": ["trakt-movie-123", "trakt-show-456"],
  "peer_user_id": "uuid-optional-for-compat-gate"
}
```

| Field | Required | Rules |
|-------|----------|-------|
| `purpose` | yes | `compatibility` \| `watch_together` |
| `media_ids` | yes | Deduped server-side; max 80; regex-validated |
| `peer_user_id` | if purpose needs peer gate | Must pass follow/share/block checks with caller |

**Rejected body fields:** any `genres`, `subgenres`, `overview`, `title` writes from client.

### Success response `200`

```json
{
  "ok": true,
  "schema_version": "mfc-1",
  "items": [
    {
      "media_id": "trakt-show-456",
      "media_type": "show",
      "trakt_id": 456,
      "genres": ["drama", "crime"],
      "subgenres": ["police-procedural"],
      "overview": "Short synopsis…",
      "completeness": "partial",
      "cache": "hit",
      "fetched_at": "2026-12-01T12:00:00.000Z",
      "expires_at": "2027-01-15T12:00:00.000Z"
    }
  ],
  "missing": ["trakt-movie-999"],
  "meta": {
    "requested": 2,
    "hits": 1,
    "fetched": 0,
    "failed": 1,
    "trakt_rate_limited": false,
    "budget_exhausted": false,
    "timings": { "auth_ms": 12, "db_ms": 8, "trakt_ms": 0, "total_ms": 25 }
  }
}
```

### Error responses

| Status | `error` | When |
|--------|---------|------|
| 401 | `unauthenticated` | Missing/invalid JWT |
| 400 | `invalid_request` | Bad ids / purpose / oversize |
| 403 | `forbidden_media` | Id not allowed for purpose/peer gate |
| 403 | `forbidden_peer` | Social gate failed |
| 500 | `server_config` | Missing env secrets |
| 502 | `trakt_unavailable` | Only if **zero** usable items and Trakt hard-failed (prefer partial 200) |

Prefer **200 with partial `items`** over hard 502 when any cache hits exist.

---

## 2. Internal upsert shape (service_role only)

```ts
type MediaFeatureCacheRow = {
  media_type: 'movie' | 'show';
  provider: 'trakt';
  trakt_id: number;
  media_id: string;
  title?: string | null;
  year?: number | null;
  genres: string[];
  subgenres: string[];
  overview?: string | null;
  completeness: 'complete' | 'partial' | 'missing' | 'unavailable';
  has_genres: boolean;
  has_subgenres: boolean;
  has_overview: boolean;
  metadata_schema_version: 'mfc-1';
  feature_extractor_version?: string | null;
  trakt_updated_at?: string | null;
  fetched_at: string;
  expires_at: string;
  source_endpoint: string;
  last_error?: string | null;
};
```

Completeness helper (proposal):

- `unavailable` — Trakt 404  
- `missing` — never successfully fetched  
- `partial` — `has_genres` but missing overview and subgenres  
- `complete` — `has_genres` and (`has_overview` or `has_subgenres`)  

---

## 3. Compatibility Edge composition (future; not TC-007 implement)

```text
compatibility-calculate
  1. Authorize peer
  2. Load allowed rated rows (ids + ratings only) for A and B
  3. Call media-feature-hydrate internals for union of media_ids
  4. Attach media {genres,subgenres,overview} to rows
  5. Run frozen calculateTasteCompatibility(left, right)
  6. Return score payload — never persist pair scores into media_feature_cache
```

V5.0.2 Discover path remains untouched.

---

## 4. Client adapter sketch (future)

```js
// Pseudocode — do not ship in TC-007
async function hydrateFeaturesForCompatibility(mediaIds, peerUserId) {
  const res = await supabase.functions.invoke('media-feature-hydrate', {
    body: { purpose: 'compatibility', media_ids: mediaIds, peer_user_id: peerUserId },
  });
  // map items → { [media_id]: { genres, subgenres, overview } }
}
```

Device `mediaLibrary` may still warm UI posters; it must not write the server cache.

---

## 5. Trakt mapping (server)

From summary `extended=full` payload (aligned with `normalize.js` `toAppMovie` / `toAppShow`):

| Trakt field | Cache column |
|-------------|--------------|
| `ids.trakt` | `trakt_id` / `media_id` |
| `title` | `title` |
| `year` | `year` |
| `genres` | `genres` (lowercased trimmed unique) |
| `subgenres` | `subgenres` via same normalize rules as client |
| `overview` | `overview` (trim, max 4000) |
| `updated_at` | `trakt_updated_at` |

Do not persist `images`, `people`, raw response.
