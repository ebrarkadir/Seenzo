# B03.01 — Deferred D3 / D4 failures

Recorded during B03.01 after D1/D2 closure. **Not fixed in this task.**  
Suspected pre-existing relative to B01/B02/B08.02, but **not independently verified** against an unmodified baseline commit.

## D3 — Preference / Discover affinity suites

### `scripts/check-discover-recommendations.cjs`

| Assertion | Expected | Actual (observed) |
|-----------|----------|-------------------|
| `movie action affinity negative` | `true` (`genreAffinity.action < 0`) | `false` |

### `scripts/check-preference-profile.cjs`

| Assertion | Expected | Actual (observed) |
|-----------|----------|-------------------|
| `comedy affinity negative` | `true` (`genreAffinity.comedy < 0`) | `false` |
| `rating change updates affinity` | `true` (drama affinity decreases after lower rating) | `false` |
| `movies screen uses preference profile` | `true` (source includes `buildPreferenceProfile` **and** `rankCandidates`) | `false` (likely `rankCandidates` renamed/removed after V5 For You path) |

## D4 — Auth gateway static contract

### `scripts/check-auth-gateway.cjs`

| Assertion | Expected | Actual (observed) |
|-----------|----------|-------------------|
| `index paints null while RootStack redirects` | `true` (`paint: 'null'` and `return null` in `src/app/index.js`) | `false` (index now uses passthrough paint path; assertion text is stale vs current Fabric host behavior) |

## Notes

- No production code or assertions for these suites were changed in B03.01.
- Follow-up: bisect or compare against `3ee3d5b` / earlier baseline to confirm pre-existing status before rewriting expectations.
