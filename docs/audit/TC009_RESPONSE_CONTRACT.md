# TC-009 — Public Response Contract

**Contract version:** `tc009-1`  
**Engine:** Taste Compatibility V1.0.1-offline (`engine_version`)

---

## 1. Transport

| Item | Value |
|------|-------|
| Endpoint | `POST /functions/v1/taste-compatibility` |
| Auth | Bearer JWT (verified); actor = `auth.uid()` only |
| Body | `{ "peer_user_id": "<uuid>" }` only |
| Cache | `Cache-Control: private, no-store` |

Rejected client fields include `actor_id`, ratings, media IDs, metadata, and scores.

---

## 2. Business states

| `status` | HTTP | Meaning |
|----------|------|---------|
| `available` | 200 | Final authorize passed; overall score returnable |
| `unavailable` | 200 | Opaque denial (privacy/block/self/missing) — **no reason** |
| `insufficient_data` | 200 | Authorized, but engine lacks rating/metadata signal |

Transport errors (not business states): `401`, `400`, `429`, `500`, `502`, `503` with `{ "error": "<code>" }`.

---

## 3. Allowlisted DTO

```json
{
  "contract_version": "tc009-1",
  "engine_version": "1.0.1-offline",
  "status": "available",
  "overall": { "status": "available", "score": 82, "confidence": "medium" },
  "movies": { "status": "available", "score": 90, "confidence": "low" },
  "shows": { "status": "insufficient_data", "score": null, "confidence": null },
  "insights": {
    "overall_partial": true,
    "metadata_incomplete": false,
    "rating_signal_insufficient": false,
    "agreement_tone": "aligned"
  }
}
```

### Category object

| Field | Rules |
|-------|-------|
| `status` | `available` \| `insufficient_data` \| `unavailable` |
| `score` | Integer 0–100 when available; **always `null` when unavailable** (never `0` as a stand-in) |
| `confidence` | `low` \| `medium` \| `high` \| `null` |

For top-level `unavailable`, `overall` / `movies` / `shows` / `insights` are `null`.

### Insights (privacy-safe aggregates only)

| Field | Meaning |
|-------|---------|
| `overall_partial` | Only one of movies/shows scored |
| `metadata_incomplete` | Hydration budget/rate/deadline/missing constrained |
| `rating_signal_insufficient` | Engine lacked informative ratings (vs temporary metadata) |
| `agreement_tone` | `aligned` \| `mixed` \| `divergent` \| `unknown` |

---

## 4. Explicitly forbidden

- Peer raw ratings / histories  
- Peer media IDs / shared or conflicting title lists  
- Private settings, blocks, follow details  
- Raw engine `components` / `counts` / diagnostics  
- Private profile fields  
- Internal cache item maps  
- Title-level explanations (V1 disabled)

Clients must use the mapper DTO only — never serialize the engine result wholesale.
