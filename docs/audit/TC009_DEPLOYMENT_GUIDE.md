# TC-009 — Deployment Guide

**Do not deploy from an agent session unless an explicit deploy task requests it.**

---

## 1. Prerequisites

- TC-007 media feature cache migration applied (remote already applied).
- TC-008 taste compatibility privacy migration applied (remote already applied).
- Additive TC-009 rate-limit migration present locally:
  - `supabase/migrations/20261211190000_taste_compatibility_request_budget.sql`
- Edge secrets available to the function runtime:
  - `SUPABASE_URL`
  - `SUPABASE_ANON_KEY` / `SUPABASE_PUBLISHABLE_KEY`
  - `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_SECRET_KEY`
  - `TRAKT_CLIENT_ID` (for cache misses)

---

## 2. Rebuild Compatibility engine bundle (required before deploy)

Frozen sources live under `src/tracking/**`. The Edge runtime loads the committed ESM bundle:

```bash
node scripts/build-taste-compatibility-edge-bundle.cjs
node scripts/build-taste-compatibility-edge-bundle.cjs --check
```

Artifacts:

- `supabase/functions/_shared/taste-compatibility-engine/tasteCompatibility.bundle.js`
- `SOURCE_MANIFEST.json` (per-source SHA-256)
- `bundleIntegrity.generated.ts`

Deploy fails closed if runtime integrity check mismatches.

---

## 3. Local verification

```bash
# Apply rate-limit migration locally only (example)
# Get-Content migration | docker exec -i supabase_db_seenzo psql -U postgres -d postgres

npx supabase test db supabase/tests/database/taste_compatibility_request_budget.test.sql
npx supabase test db supabase/tests/database/taste_compatibility_privacy_security.test.sql
npx supabase test db supabase/tests/database/media_feature_cache_security.test.sql

node scripts/check-taste-compatibility-edge.cjs
node scripts/check-media-feature-cache.cjs
node scripts/check-taste-compatibility.cjs
node scripts/check-taste-catalog.cjs
node scripts/check-v5-shadow-engine.cjs
node scripts/check-v5-runtime-release.cjs
```

Optional Edge serve (local):

```bash
npx supabase functions serve taste-compatibility --env-file supabase/.env.local
```

`config.toml` already sets `verify_jwt = true` for `taste-compatibility`.

---

## 4. Remote apply order (manual)

1. Apply **only** `20261211190000_taste_compatibility_request_budget.sql` if not yet applied.  
   Do **not** re-apply TC-007/TC-008.
2. Deploy function:
   ```bash
   npx supabase functions deploy taste-compatibility
   ```
3. Confirm secrets include `TRAKT_CLIENT_ID`.
4. Smoke with a synthetic non-production pair (never production user dumps).

---

## 5. Operational notes

- No pair-score persistence in V1.
- Rate limit defaults: 30 requests / 20 distinct peers per 15 minutes (Postgres-backed).
- Responses are `private, no-store`.
- Title explanations remain disabled until per-title authorization exists.
