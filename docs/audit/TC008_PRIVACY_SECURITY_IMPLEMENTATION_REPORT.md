# TC-008 Privacy & Security Implementation Report

**Date:** 2026-12-11 (final pre-migration security review)  
**Scope:** Compatibility privacy setting, bilateral authorization, service-role rating fetch  
**Protected:** V5.0.2, Compatibility V1.0.1, TC-007 migration (untouched)

---

## 1. Changed files

| File | Role |
|------|------|
| `supabase/migrations/20261211180000_taste_compatibility_privacy.sql` | Additive migration (local apply only) |
| `supabase/tests/database/taste_compatibility_privacy_security.test.sql` | pgTAP suite (49 asserts) |
| `docs/audit/TC008_PRIVACY_SECURITY_IMPLEMENTATION_REPORT.md` | This report |
| `docs/audit/TC009_EDGE_AUTHORIZATION_CONTRACT.md` | Future Edge contract |

---

## 2. Implementation decisions

### Privacy setting
- Dedicated table `taste_compatibility_settings` (not a `profiles` column) so public profile SELECT cannot leak the setting.
- Values: `everyone` | `followers` | `nobody` with CHECK constraint.
- Default **`nobody`** for backfilled existing profiles and trigger-created rows for new profiles.
- Independent of `share_activity_with_followers` (no auto opt-in).
- Owner-only RLS for select/insert/update/delete; anon denied.

### Profile access semantics (final review)
Findings vs existing social rules:
- **`allow_profile_discovery`** grants discoverability / search card only — **not** profile access.
- **Outgoing follow from the profile owner** (reverse-only) does **not** grant the viewer access to a private profile.
- **Pending/rejected** follows live in `profile_follow_requests` only — never in `profile_follows`.

`taste_compatibility_can_access_profile` therefore allows only:
1. Public profile (`is_public` + username), or
2. Approved follower (`viewer` → `owner` in `profile_follows`).

This matches existing profile privacy and is **not** broader than RLS/product rules. Social follow/request behavior is unchanged.

### Bilateral authorization
- `taste_compatibility_authorize(actor, peer)` — service_role only, `STABLE`.
- `everyone`: requires `can_access_profile` as above.
- `followers`: approved follower **and** profile access.
- Denies: nobody, blocks either way, missing users, self-comparison, one-way followers/followers, discovery-only, reverse-only follow.
- Symmetric evaluation of both settings.

### Rating retrieval
- `taste_compatibility_fetch_rated_media(actor, peer)` — service_role only, **`STABLE`**.
- Authorize + both rating SELECTs in one PL/pgSQL call (single snapshot).
- Returns movie/show ratings (`media_id`, `media_type`, `rating`) with no truncation.
- Denied: `{ ok: false, status: "unavailable" }` with no reason leakage.

### Title disclosure (TC-009 V1)
- User-level Compatibility auth + `share_activity_with_followers` is **not** permission to dump historical peer ratings.
- Friends surfaces require published activity, follow-since, share ON, and hide/moderation/revocation.
- **V1 decision:** `taste_compatibility_can_disclose_titles` always returns `false`; Edge returns aggregate insights only until per-title authorization exists.

---

## 3. Security controls

- Additive migration only; TC-007 unchanged.
- `SECURITY DEFINER` + `search_path = ''`.
- Explicit `REVOKE` from `public`/`anon`/`authenticated` on privileged RPCs; `GRANT` to `service_role` only.
- `media_entries` RLS unchanged (owner-only).
- Metadata cache tables not exposed.
- No pair-score storage.
- No public Compatibility Edge Function in this task.
- Final Edge authorize must run **after** hydration and scoring (see TC009 contract).

---

## 4. Tests executed (exact)

### New / TC-008
| Suite | Result |
|-------|--------|
| `npx supabase test db …/taste_compatibility_privacy_security.test.sql` | **PASS — Files=1, Tests=49** |

### Related database
| Suite | Result |
|-------|--------|
| `social_profiles_security.test.sql` | **PASS** |
| `tracking_rls.test.sql` | **PASS** |
| `social_user_blocks_security.test.sql` | **PASS** |
| `media_feature_cache_security.test.sql` | **PASS** |
| Combined related files | **Files=4, Tests=125 — PASS** |

### Unchanged regressions
| Suite | Result |
|-------|--------|
| `check-media-feature-cache.cjs` | **78/78 passed** |
| `check-taste-compatibility.cjs` | **142/142 passed** |
| `check-taste-catalog.cjs` | **22/22 passed** |
| `check-v5-shadow-engine.cjs` | **134/134 hard passed** |
| `check-v5-runtime-release.cjs` | **162/162 passed** |

### Local migration
- Function replacements applied **locally only** via `CREATE OR REPLACE` (no DB reset)
- Remote database **not** touched
- Local volatility check: `taste_compatibility_fetch_rated_media` = `STABLE` (`provolatile = s`), `SECURITY DEFINER`

### Unrelated failures
None observed in the suites above.

---

## 5. Deviations / final-review findings

| Issue | Finding | Resolution |
|-------|---------|------------|
| Discovery vs access | Discovery was over-broad if treated as Compatibility access | `can_access_profile` ignores `allow_profile_discovery` |
| Reverse-only follow | Owner→viewer follow ≠ private profile access | Not accepted by `can_access_profile` |
| Pending/rejected | Never belong in `profile_follows` | Asserted; auth uses `profile_follows` only |
| Fetch volatility | Read-only PL/pgSQL needed STABLE | Marked `STABLE` + pgTAP assertion |
| Title disclosure | User-level share ≠ full history | V1 always `false`; aggregate only |
| Edge auth order | Must be after hydrate/score | TC009 contract rewritten |

No social follow/request product behavior changed.
