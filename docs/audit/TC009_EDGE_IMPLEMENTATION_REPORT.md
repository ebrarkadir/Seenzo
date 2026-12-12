# TC-009 — Taste Compatibility Edge Implementation Report

**Date:** 2026-12-11  
**Scope:** Public Edge Function integrating TC-007 cache, TC-008 privacy RPCs, frozen Compatibility V1.0.1  
**Protected:** V5.0.2, Compatibility V1.0.1 sources, applied TC-007/TC-008 migrations

---

## 1. Deliverables

| Path | Role |
|------|------|
| `supabase/functions/taste-compatibility/index.ts` | Public Edge Function |
| `supabase/functions/_shared/taste-compatibility/*` | Request, hydrate plan, pipeline, response mapper |
| `supabase/functions/_shared/taste-compatibility-engine/*` | Deterministic ESM bundle + integrity |
| `scripts/build-taste-compatibility-edge-bundle.cjs` | Reproducible bundle build / `--check` |
| `supabase/migrations/20261211190000_taste_compatibility_request_budget.sql` | Distributed request budget (additive) |
| `supabase/tests/database/taste_compatibility_request_budget.test.sql` | pgTAP for budget RLS/RPC |
| `scripts/check-taste-compatibility-edge.cjs` | Contract + pipeline + parity tests |
| `src/services/supabase/tasteCompatibility.js` | Mobile invoke adapter (no UI) |
| `docs/audit/TC009_RESPONSE_CONTRACT.md` | Public DTO |
| `docs/audit/TC009_DEPLOYMENT_GUIDE.md` | Deploy steps |
| `docs/audit/TC009_EDGE_AUTHORIZATION_CONTRACT.md` | Auth order |
| `supabase/config.toml` | `verify_jwt = true` for taste-compatibility |

---

## 2. Architecture

```text
JWT → parse {peer_user_id} → request budget (Postgres)
  → early authorize (TC-008)
  → fetch_rated_media (TC-008 STABLE snapshot)
  → planHydrationOrder (symmetric, informative-first)
  → hydrateMediaFeatures (TC-007)
  → calculateTasteCompatibility (bundled V1.0.1)
  → mapEngineToPublicResponse (allowlist)
  → FINAL authorize → return DTO or opaque unavailable
```

- Actor ID never accepted from the client.
- Title disclosure disabled (aggregate insights only).
- No pair-score persistence.

---

## 3. Deno / engine integration

- Closed source graph bundled with **esbuild@0.28.2** (`format=esm`, `platform=neutral`).
- `SOURCE_MANIFEST.json` stores SHA-256 of each source file + bundle.
- Runtime verifies bundle bytes when the filesystem path is readable; hash mismatch fails closed.
- Node vs bundle parity asserted in `check-taste-compatibility-edge.cjs`.

Rebuild:

```bash
node scripts/build-taste-compatibility-edge-bundle.cjs
node scripts/build-taste-compatibility-edge-bundle.cjs --check
```

---

## 4. Rate limiting

Table `taste_compatibility_request_budget` + RPC `taste_compatibility_consume_request_budget`:

- Defaults: 30 requests / 20 distinct peers / 900s window
- RLS on; no grants to `anon`/`authenticated`
- service_role execute only
- Distributed across Edge isolates via Postgres (not process memory)
- Applied **locally only** for this task

---

## 5. Tests executed (exact)

### TC-009
| Suite | Result |
|-------|--------|
| `check-taste-compatibility-edge.cjs` | **68/68 passed** |
| `taste_compatibility_request_budget.test.sql` | **PASS — 18/18** |
| Local `supabase functions serve taste-compatibility` | **Booted** (edge-runtime 1.81.0 / Deno 2.1.4) |
| HTTP smoke (no JWT) | **401** `unauthenticated` |
| HTTP smoke (actor injection) | **400** `unexpected_field` |
| HTTP smoke (self-compare) | **200** `unavailable` |
| HTTP smoke (authorized synthetic → unauthorized peer) | **200** opaque `unavailable` |

### TC-007 / TC-008 pgTAP
| Suite | Result |
|-------|--------|
| `media_feature_cache_security.test.sql` | **PASS** |
| `taste_compatibility_privacy_security.test.sql` | **PASS — 49** |
| Combined with budget suite | **Files=3, Tests=101 — PASS** |

### Regressions
| Suite | Result |
|-------|--------|
| `check-media-feature-cache.cjs` | **78/78** |
| `check-taste-compatibility.cjs` | **142/142** |
| `check-taste-catalog.cjs` | **22/22** |
| `check-v5-shadow-engine.cjs` | **134/134 hard** |
| `check-v5-runtime-release.cjs` | **162/162** |

### Not executed
| Item | Reason |
|------|--------|
| Remote migration apply / function deploy | Out of scope |
| Full multi-user authorized scoring against Trakt live hydrate in Edge | Requires TRAKT_CLIENT_ID + mutual Compatibility settings fixtures; covered by pipeline unit mocks |

---

## 6. Deviations

- UUID validation accepts canonical hex UUIDs (not only RFC version nibbles) to match Postgres fixtures.
- Bundle filesystem integrity soft-continues if the Edge mount cannot read the file path after a successful import; **hash mismatch still fails closed**.
