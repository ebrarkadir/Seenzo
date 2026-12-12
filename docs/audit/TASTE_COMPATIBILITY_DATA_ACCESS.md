# Taste Compatibility V1 — Data Access

**Checkpoint:** `b9ff754`  
**Date:** 2026-12-10  
**Read-only.** Verified vs Assumption labeled.

---

## 1. What each table stores (Verified)

| Store | Contents | Genre/theme metadata? |
|-------|----------|------------------------|
| `media_entries` | Per-user movie/show intent, saved/watched, **rating 1–10** | **No** — tracking schema comment: catalog stays outside (`20261114153000_create_tracking_schema.sql`) |
| `episode_entries` | Episode watched + rating | **No** |
| `profiles` | Public card fields + `is_public`, `allow_profile_discovery`, `share_activity_with_followers` | N/A |
| `profile_follows` / `profile_follow_requests` | Graph | |
| `user_blocks` | Mutual invisibility via `social_is_blocked` | |
| `social_activity_events` | Published watches/ratings (when sharing on) | Media id + rating; **no genres** |

---

## 2. Direct client access rules (Verified)

### Own user

Authenticated client may CRUD **own** `media_entries` / `episode_entries` (`media_entries_select_own` etc., tracking schema ~L171–219).

### Other user

| Action | Allowed? | Evidence |
|--------|----------|----------|
| `.from('media_entries').select` for B | **No** | Owner-only RLS |
| `.from('episode_entries')` for B | **No** | Owner-only RLS |
| Direct `social_activity_events` | **No** | Revoke authenticated; RPC only (`20261124210000_social_activity_feed.sql`) |
| Public profile card | **If** `is_public` + username + not blocked | `social.js` `PROFILE_PUBLIC_COLUMNS`; `profiles_select_public` |
| Discoverable limited card | Private but `allow_profile_discovery` | Search RPCs — **no ratings** |
| `get_public_profile_stats` | Counts only | Comment: never returns ratings |

**Verified:** `is_public` / discovery flags **do not** unlock another user’s rating tables.

---

## 3. SECURITY DEFINER paths that expose rating *signals*

### 3.1 `list_following_liked_media` (From Friends V3)

**Migrations:** `20261203000000_*`, `20261203213000_*` (v3), `20261204010000_*` (contributor keys).  
**Client:** `src/services/supabase/friendsRecommendations.js`, helpers `friendsLikedMediaRpc.js`.

**Gates (Verified, SQL visible_friends CTE):**

1. Caller authenticated  
2. A follows B  
3. B.`share_activity_with_followers = true`  
4. B.`username is not null`  
5. `not social_is_blocked(A, B)`  
6. Aggregate B’s `media_entries` with `rating >= p_min_rating` (client uses ≥7)

**Returns:** Aggregated `media_id`, `friend_count`, `average_rating`, pool `contributing_friend_count`, opaque contributor keys — **not** full rating vectors / friend UUIDs.

**Gaps for Compatibility V1:**  
- Only titles ≥ min rating (likes), not full scale 1–10 distribution or negatives.  
- No follow-since filter (unlike activity feed).  
- Requires **follow + share**, not mere public profile view.

### 3.2 `get_friends_media_ratings`

**Client:** `src/services/supabase/socialV5.js` ~L150–188 → UI `FriendsRatingsSection.js`.  
**Source:** Published `social_activity_events`, **not** live private tables (migration comments).

**Extra gates vs liked-media RPC:** follow-since (`a.created_at >= f.created_at`), `moderation_hidden_at is null`.

**Returns:** Per-friend ratings **for one media id** (detail page), average, count.

**Gaps:** Title-scoped; not a full pairwise history dump. Only ratings published to activity (share ON; no backfill — `20261124210000` / publish trigger docs).

### 3.3 Activity feed RPCs

Same share/follow/block family; useful for sparse published samples, incomplete for full taste models.

---

## 4. Catalog metadata resolution (Verified)

| Question | Answer |
|----------|--------|
| Genres in Supabase? | **No** (migration grep: no genre columns) |
| Where do genres live? | Trakt hydrate → `src/data/mediaLibrary.js` (AsyncStorage `seenzo.catalog.v1`) + in-memory resolve |
| Sufficient for Compatibility? | **Only for media ids the device has hydrated** |
| Trakt hydration needed? | **Yes** for unfamiliar friend titles (**Assumption:** batch hydrate with budget) |
| API risk | High if naïvely hydrating hundreds of ids per profile view — use cache, concurrency limits, degrade without genres |

Missing metadata: V5 already treats missing genre groups as unavailable (`thematicSimilarity` drops unavailable groups; readiness can fail). Compatibility should mark **low confidence** rather than invent genres (**Assumption**).

---

## 5. Architecture options A–D (evaluation only)

### A. Client-side calculation

**Idea:** Fetch allowed rows → build two TasteModels on device → compute score.

| | |
|--|--|
| **Pros** | Reuses frozen JS builders (`tasteModel`, `similarity`); no new edge runtime |
| **Cons** | Cannot read B’s full `media_entries` under RLS; Friends RPC is likes-only aggregates; activity is incomplete; large Trakt hydrate on client; easy to accidentally over-fetch |
| **Security** | Safe **only** if inputs come from allowed RPCs; unsafe if someone adds a permissive select |
| **Fit** | Weak for true pairwise taste unless a new RPC returns a **designed** payload |

### B. PostgreSQL RPC (SECURITY DEFINER)

**Idea:** New RPC computes compatibility or returns a privacy-scoped feature payload.

| | |
|--|--|
| **Pros** | Matches existing pattern (`list_following_liked_media`); stays behind auth.uid(); can enforce follow/share/block in one place; minimal raw data egress |
| **Cons** | Genre/theme **not in DB** — RPC cannot run full V5 thematic math without metadata tables or passing features in; pure-SQL compatibility would be rating-overlap only unless schema grows |
| **Security** | Strong if audited like friends RPCs + pgTAP |
| **Fit** | Good for **gated aggregate** (co-like counts, rating correlation on shared ids) **without** shipping full histories |

### C. Supabase Edge Function

**Idea:** Server function loads allowed ratings (service role carefully) + Trakt/metadata + runs JS taste builders.

| | |
|--|--|
| **Pros** | Can reuse **same** V5 JS modules as the app; hide B’s raw rows; control caching |
| **Cons** | New infra; must not bypass share/follow/block; cold starts; Trakt rate limits; careful secret handling (service role only on server) |
| **Security** | Good if function re-checks JWT + social gates; **Risk** if service role queries unconstrained |
| **Fit** | Strongest for “real V5-feature” compatibility **without** client seeing B’s full list |

### D. Precomputed taste profile

**Idea:** On rating change, store a privacy-aware taste summary (genre masses, interest families, hashes).

| | |
|--|--|
| **Pros** | Fast profile views; bounded payload; enables public-or-follower summaries if policy allows |
| **Cons** | New tables + invalidation; must not leak titles user didn’t consent to share; cold-start/sparse handling; **schema change** (future phase) |
| **Security** | Depends on what is stored (aggregates ≫ title lists) |
| **Fit** | Excellent long-term; **out of scope** for discovery phase schema freezes |

### Comparison snapshot

| Criterion | A Client | B RPC | C Edge | D Precompute |
|-----------|----------|-------|--------|--------------|
| Respects current RLS without new leaks | Only with thin inputs | Strong | Strong if gated | Strong if aggregates |
| V5 feature fidelity | High on-device | Low without metadata in DB | High | Medium–high |
| Data transfer | High Risk | Low | Medium | Low |
| Cache | Device + Trakt | DB | Edge/CDN | DB |
| Implementation cost now | Misleadingly low | Medium | Higher | Highest |

**Assumption for later design choice:** Prefer **B for aggregates** and/or **C for rich V5-based pairwise** once product confirms consent model; avoid A as sole path for full taste dumps.

---

## 6. Public profile vs Compatibility entry points (Verified UI)

| Surface | File | Today |
|---------|------|-------|
| Public profile | `src/app/user/[username].js` + `PublicProfileView.js` | Header, favorites, stats, relationship — **no** taste compatibility |
| Own profile | `(tabs)/profile.js` | Own stats/favorites |
| Friends ratings | `FriendsRatingsSection.js` | Per-title friend scores via `getFriendsMediaRatings` |

Navigation: Expo Router `/user/[username]`; relationship gates already in social graph.

---

## 7. Episode ratings

Episode rows are own-only. Cross-user episode taste only appears if published as activity (`episode_rated` family) under share rules. **Verified:** Compatibility that needs episode-level signals is weaker unless activity publish covers them — treat as sparse (**Assumption**).
