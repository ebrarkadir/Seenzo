# TC-009 — Compatibility Edge Authorization Contract

**Status:** Contract for the future public Compatibility Edge Function.  
**Depends on:** TC-008 (`taste_compatibility_*` RPCs).  
**Not implemented here:** Edge Function, UI, scoring changes.

---

## 1. Client-facing availability states

| Status | Meaning | Client guidance |
|--------|---------|-----------------|
| `available` | Final authorize passed and a score is returnable | Show Compatibility score |
| `unavailable` | Not permitted (privacy, blocks, profile access, missing users, self) **or** permission revoked before response | Generic unavailable copy — **no reason detail** |
| `insufficient_data` | Final authorize passed, but Compatibility V1.0.1 scorer reports insufficient data | Insufficient-data copy; not a privacy denial |

**Opaque denials:** Never expose blocking relationships, peer visibility settings, peer rating counts, peer media IDs, or internal authorize `reason` codes to mobile clients.

---

## 2. Edge request flow (future) — required order

```text
1. Verify JWT → actor_id = auth.uid()  (never trust client-submitted actor)
2. Resolve peer_id from username/user route after existing profile access checks
3. Early authorize (optional UX short-circuit):
     taste_compatibility_authorize(actor, peer)
     If !allowed → return { status: "unavailable" }  (drop reason)
4. Fetch ratings (re-authorizes inside the STABLE RPC snapshot):
     taste_compatibility_fetch_rated_media(actor, peer)
     If ok=false → return { status: "unavailable" }
5. Hydrate metadata via TC-007 internal cache (authorized media_ids only)
6. Run frozen calculateTasteCompatibility on hydrated rows
7. FINAL authorize — AFTER hydration and scoring, IMMEDIATELY BEFORE any client response:
     taste_compatibility_authorize(actor, peer)
     If !allowed → return { status: "unavailable" }
        Do NOT return scores, insufficient_data, media IDs, or partial peer histories
8. If final authorize passed:
     - Map scorer insufficient → { status: "insufficient_data" }
     - Else → { status: "available", score… }
9. Title-level explanations:
     TC-009 V1 → ALWAYS omit (taste_compatibility_can_disclose_titles is false)
     Future: revalidate per-title disclosure at this same response-time step
```

**Critical:** Steps 7–9 are the only path that may emit `available` or `insufficient_data`. Scoring or hydration success alone is not sufficient.

---

## 3. Permission revalidation

Authorization can change while Edge hydrates Trakt metadata (user flips to `nobody`, blocks, unfollow).

| Checkpoint | When | On failure |
|------------|------|------------|
| Early authorize | Before expensive work | Opaque `unavailable` |
| Inside `fetch_rated_media` | Same STABLE call as rating reads | Opaque `unavailable` |
| **Final authorize** | After hydrate + score, before response | Opaque `unavailable`; discard computed score |

Do not cache peer rating payloads on the device across sessions without re-auth.

---

## 4. Rating RPC contract (service_role only)

`taste_compatibility_fetch_rated_media(p_actor, p_peer) → jsonb`  
**Volatility:** `STABLE` (authorize + both rating SELECTs in one call / one snapshot).

### Allowed

```json
{
  "ok": true,
  "status": "available",
  "actor_entries": [{ "media_id": "trakt-movie-1", "media_type": "movie", "rating": 9 }],
  "peer_entries": [{ "media_id": "trakt-show-2", "media_type": "show", "rating": 8 }]
}
```

### Denied

```json
{ "ok": false, "status": "unavailable" }
```

Clients must **never** call this RPC.

---

## 5. Content-level disclosure (TC-009 V1)

Compatibility permission authorizes **aggregate** comparison only.

**V1 decision:** Title-level explanations are **disabled**.  
`taste_compatibility_can_disclose_titles` always returns `false`.

### Why user-level share is not enough

Existing Friends surfaces do **not** expose full historical `media_entries`:

| Surface | Rule |
|---------|------|
| `get_friends_media_ratings` | Published `social_activity_events` only; `activity.created_at >= follow.created_at`; share ON |
| `list_following_liked_media` | Current liked ratings under follow+share; not full history / not a dislike explanation source |
| Moderation / share off | Hides previously visible activity |

Never expose historical peer ratings solely because `share_activity_with_followers` is true.

Future title explanations require **per-title** authorization in addition to bilateral Compatibility auth, matching the Friends/activity rules above, and must be revalidated at response time (step 7–9).

Until that exists: return **aggregate insights only**.

---

## 6. Profile access semantics used by authorize

For Compatibility `everyone` / profile-access checks (TC-008):

| Condition | Grants Compatibility profile access? |
|-----------|--------------------------------------|
| `is_public` + username | Yes |
| Approved follower (`viewer` → `owner` in `profile_follows`) | Yes |
| `allow_profile_discovery` only | **No** (discoverability ≠ profile access) |
| Reverse-only follow (`owner` → `viewer`) | **No** |
| Pending / rejected follow requests | **No** (never in `profile_follows`) |

---

## 7. Out of scope

- Edge Function source  
- UI copy / routes  
- Pair-score persistence  
- Changes to Compatibility V1.0.1 or V5.0.2
