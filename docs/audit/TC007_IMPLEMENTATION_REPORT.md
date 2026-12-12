# TC-007 Implementation Report — Pre-Migration Hardening

**Date:** 2026-12-11  
**Status:** Hardened in working tree; migration **not** applied remotely  
**Protected engines:** Recommendation V5.0.2 and Taste Compatibility V1.0.1 — **unchanged**

---

## 1. Changed files (hardening pass)

### Migration
- `supabase/migrations/20261211140000_media_feature_cache.sql`
  - Budget: config changes no longer reset consumed quota mid-window
  - Cooldown: preserves provider Retry-After (up to 24h); never shortens active cooldown; removed 900s shortening cap
  - Returns stored `cooldown_until` after `greatest()` merge

### Internal service
- `supabase/functions/_shared/media-feature-cache/normalize.ts`
- `supabase/functions/_shared/media-feature-cache/trakt.ts`
- `supabase/functions/_shared/media-feature-cache/hydrate.ts`
- `supabase/functions/_shared/media-feature-cache/repository.ts`
- `supabase/functions/_shared/media-feature-cache/types.ts`
- `supabase/functions/_shared/media-feature-cache/index.ts`
- `supabase/functions/_shared/media-feature-cache/config.ts` (unchanged behavior)

### Tests / report
- `scripts/check-media-feature-cache.cjs` — explicit `78/78` expected total
- `supabase/tests/database/media_feature_cache_security.test.sql` — `plan(34)` with 34 assertions
- `docs/audit/TC007_IMPLEMENTATION_REPORT.md`

---

## 2. Fixes addressed

### 2.1 pgTAP assertion count
- Previous `plan(28)` vs ~27 assertions corrected.
- Current suite: **`plan(34)`** and **34** `ok/is/results_eq/throws_ok/lives_ok` calls (statically verified).
- Added coverage: `set_updated_at` existence, release-lease privilege, update trigger, config-change budget, long Retry-After, non-shrinking cooldown, lease renew/ownership.

### 2.2 Retry-After
- `parseRetryAfterHeader` supports delta-seconds and HTTP-date.
- Cooldown RPC no longer clamps to 900s; preserves provider wait (safety max 24h).
- `greatest(existing, new)` ensures later shorter values cannot shrink cooldown.
- Hydrate still stops further fetches after 429; no same-analysis retry.

### 2.3 Distributed budget
- Window rolls **only** when expired.
- Mid-window config changes do **not** reset `used_count` or adopt a higher limit.
- Memory repository mirrors SQL semantics + serializes concurrent reserves.
- Tests cover concurrent different configs and fixed-window boundary bursts.
- Active cooldown remains authoritative.

### 2.4 Provider validation
- Malformed `genres` / `subgenres` → `invalid_genres` / `invalid_subgenres` (hard fail).
- Empty genres on 200 → `missing_genres` (not negative-cache).
- Only confirmed HTTP 404 creates `unavailable` negative-cache (`confirmedNotFound`).
- `shouldWriteCacheRecord` prevents overwriting complete stale rows with partial/incomplete responses.

### 2.5 Deadline
- Real `Date.now()` elapsed-time tests added.
- Fetcher timeout = `min(fetchTimeoutMs, remainingUntilDeadline)`.
- No new HTTP when remaining ≤ 0; repository/coordination delays counted via shared deadline.
- `deadlineExceeded` flagged when wall clock passes hydration deadline.

### 2.6 Concurrent misses
- Shared in-process `flightRegistry` → two simultaneous hydrates for one id → **exactly one** provider fetch.
- Lease ownership, renew, expiry takeover, non-owner release denial covered.
- Failed lease holder skips fetch and re-reads cache after short wait.

### 2.7 Test quality
- Harness uses `EXPECTED_ASSERTIONS = 78` and fails if count drifts.
- Output: `78/78 passed` (explicit expected total).

### 2.8 `set_updated_at`
- Verified defined in `20261114153000_create_tracking_schema.sql`.
- Compatible: trigger only sets `NEW.updated_at = now()`.
- pgTAP asserts function exists; service_role update exercises the trigger.

---

## 3. Security controls (unchanged posture)

- RLS on cache/budget/lease tables; no client policies
- `REVOKE` from `PUBLIC`/`anon`/`authenticated`
- Coordination RPCs: `service_role` EXECUTE only
- No user ratings / user ids in cache table

---

## 4. Tests executed

| Suite | Result |
|-------|--------|
| `node scripts/check-media-feature-cache.cjs` | **78/78 passed** |
| `node scripts/check-taste-compatibility.cjs` | **142/142 passed** |
| `node scripts/check-taste-catalog.cjs` | **22/22 passed** |
| `node scripts/check-v5-shadow-engine.cjs` | **134/134 hard passed** |
| `node scripts/check-v5-runtime-release.cjs` | **162/162 passed** |

### Not executed
| Suite | Reason |
|-------|--------|
| pgTAP `media_feature_cache_security.test.sql` | Docker engine unavailable (`StatusDbInspectError`) |
| Remote migration apply / Edge deploy | Out of scope |

Static verification: pgTAP `plan(34)` matches 34 assertions; migration contains hardened budget/cooldown comments and no `least(900`.

---

## 5. Unverified scenarios

1. Live Postgres pgTAP execution  
2. Multi-isolate Edge lease behavior under production concurrency  
3. Real Trakt HTTP-date `Retry-After` against production API  
4. Window-boundary races under true parallel SQL sessions (covered by `FOR UPDATE` design; not load-tested)

---

## 6. Deviations

None vs the pre-migration hardening brief. Migration file remains additive and unapplied remotely.
