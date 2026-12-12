# Taste Compatibility V1 — Security

**Checkpoint:** `b9ff754`  
**Date:** 2026-12-10  
**Read-only.** No schema/RLS changes proposed as applied work — analysis only.

---

## 1. Threat model (Compatibility-specific)

| Threat | Severity | Notes |
|--------|----------|-------|
| Expose B’s full rating history to A without consent | High | Would break owner-only `media_entries` RLS intent |
| Infer private titles via genre-only aggregates | Medium | Even aggregates can leak niche tastes |
| Bypass blocks | High | Must call `social_is_blocked` |
| Bypass `share_activity_with_followers=false` | High | Current friends RPCs require share ON |
| Treat `is_public` as rating consent | High | **Verified false** today |
| Service-role Edge Function over-read | High | If used, must re-validate social gates |
| Client bundle scraping Trakt for friend titles then joining | Medium | Metadata is public; **ratings** must stay gated |

---

## 2. Current privacy invariants (Verified)

1. **Owner-only tracking tables** — `media_entries_select_own` / `episode_entries_select_own` (`20261114153000_create_tracking_schema.sql` ~L171–219).  
2. **Sharing is opt-in** — `share_activity_with_followers` default **false** (`20261124210000_social_activity_feed.sql`).  
3. **Public profile ≠ ratings** — public select + `get_public_profile_stats` never returns ratings.  
4. **Discovery ≠ ratings** — `allow_profile_discovery` limited card only (`20261124150000_*` comments).  
5. **Blocks hide social surfaces** — `social_is_blocked` in friends/activity/profile paths (`20261126210000_user_blocks.sql`).  
6. **Friends liked RPC** — DEFINER aggregates under follow+share+username+not blocked; no friend UUIDs in payload (`20261203*` / `20261204*`).  
7. **Friends title ratings RPC** — activity-published only; follow-since + moderation hide (`get_friends_media_ratings` in `20261126230000_*`).

**Verified implication:** Compatibility **must not** assume A can build B’s TasteModel from a direct table read.

---

## 3. Consent matrix (product × current tech)

| Viewer A relation to B | Share ON | Can see rating signals today? | Compatibility without new consent? |
|------------------------|----------|-------------------------------|-------------------------------------|
| Self | — | Full own data | Yes (self-view / debug) |
| Follower | Yes | Liked-media aggregates + published activity | **Partial** (likes-biased, not full vector) |
| Follower | No | No | **No** |
| Public visitor (not following) | Yes/No | Profile card/stats/favorites only | **No** ratings path |
| Blocked either way | — | Hidden | **No** |
| Guest / demo | — | Local demo only | **No** cloud pairwise |

**Assumption:** Shipping Compatibility on public profiles for non-followers would require an **explicit new consent** (e.g. `share_taste_compatibility` or making a precomputed aggregate public) — **not present today**.

---

## 4. Architecture options — security view

### A. Client-side

- **Safe:** Only if inputs ⊆ outputs of existing RPCs + own tracking.  
- **Unsafe patterns:** New `.from('media_entries').eq('user_id', B)` “just for compatibility”; logging raw friend ratings; persisting B’s history in AsyncStorage.

### B. PostgreSQL RPC

- **Safe pattern:** Mirror `list_following_liked_media` gates; return score + non-sensitive breakdown (overlap counts, top shared genre labels only if derived from allowed titles).  
- **Require:** pgTAP twin of `list_following_liked_media_security.test.sql`.  
- **Limit:** Without metadata in DB, keep payload rating-theoretic or pass media_ids for client hydrate (ids of **allowed** liked titles only).

### C. Edge Function

- **Safe pattern:** JWT → `auth.uid()`; re-run follow/share/block checks; service role query **scoped** to B only after checks; never return full rating list to client if product chooses aggregate-only.  
- **Unsafe:** Service role `select * from media_entries where user_id = B` for any caller.

### D. Precomputed taste profile

- **Safe:** Store coarse vectors (genre masses, interest families) with visibility enum (`followers` / `private`).  
- **Unsafe:** Store ordered list of all rated titles with scores as “public taste DNA”.

---

## 5. Hard requirements for any future implementation (checklist)

1. Enforce **follow + share + username + not blocked** unless a **new** explicit consent column is added and migrated.  
2. Never weaken `media_entries` / `episode_entries` RLS to “followers can select”. Prefer DEFINER/Edge.  
3. Do not equate `is_public` with rating share.  
4. Respect blocks in both directions.  
5. Guest/demo: no cross-account cloud compatibility.  
6. Rate-limit / paginate any media_id lists to reduce fingerprinting.  
7. Audit logs: avoid writing other users’ ratings into client diagnostics.  
8. Add security tests before enablement (pgTAP + client contract scripts).

---

## 6. Residual risks (even with aggregates)

| Risk | Class |
|------|-------|
| Unique high ratings of obscure titles leak via “top shared” lists | Assumption — minimize title reveal |
| Changing share flag mid-session stale cache | Verified pattern elsewhere (friends cache TTL) — must invalidate |
| Contributor keys / averages combined with public Trakt popularity | Assumption — still OK if no raw vector |

---

## 7. Recommendation (analysis only)

**Do not** implement client-only full TasteModel(B) from raw rows.  
**Do** treat Compatibility as a **gated social feature** aligned with `share_activity_with_followers`, unless product explicitly adds a separate consent flag in a future migration (out of scope here).
