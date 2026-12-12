# Compatibility Engine Source Dependencies

**Checkpoint:** `b9ff754` (packaged from working tree at generation time)  
**Purpose:** Offline Node.js design/test harness for user-to-user Taste Compatibility.  
**Rules:** V5.0.2 sources are copied as-is. No algorithm changes in this pack.

## 1. Pure JavaScript (Node-concat / transpile friendly)

These modules have **no** React Native, AsyncStorage, Expo, or Supabase imports. They are suitable for:

- the existing `check-v5-shadow-engine.cjs` strip-imports + `new Function` harness, or
- TypeScript `transpileModule` to CJS (as in `check-v5-runtime-release.cjs`).

| Module | Role |
|--------|------|
| `src/tracking/v5/constants.js` | Engine constants / version `5.0.2` |
| `src/tracking/v5/mediaFeatures.js` | Genre/pair/subgenre/theme/format/era features |
| `src/tracking/v5/similarity.js` | `thematicSimilarity`, `sim`, `seedWeight`, format/era compat |
| `src/tracking/v5/tasteModel.js` | TasteModel builders |
| `src/tracking/v5/relevance.js` | Asymmetric user→item `scoreRelevance` |
| `src/tracking/v5/matchV5.js` | Match % from R |
| `src/tracking/v5/present.js` | Discover / personal presentation |
| `src/tracking/v5/reasons.js` | Reason descriptors (uses `labels.formatGenreLabel`) |
| `src/tracking/v5/surfaces.js` | Discover / watchlist / friends surface adapters |
| `src/tracking/v5/shadowAdapter.js` | V4/V5 shadow compare helpers |
| `src/tracking/v5/index.js` | Barrel exports |
| `src/tracking/preferenceProfile.js` | V4 preference profile + seeds + affinities |
| `src/tracking/itemSimilarity.js` | Subgenres, overview tokens, clusters, families |
| `src/tracking/semanticRelevance.js` | Lightweight semantic helper (pure) |
| `src/tracking/status.js` | Show status / released episode helpers |
| `src/tracking/seenzoMatchScore.js` | Match quantization helpers |
| `src/tracking/watchlist.js` / `watchlistOrder.js` / `watchlistSort.js` | Exclusion & order helpers used by surfaces |
| `src/tracking/discoverRecommendations.js` | V4 Discover builder + exclusions |
| `src/tracking/friendsRecommendations.js` | Friends Most Liked / For You wrappers |
| `src/data/labels.js` | Genre display labels (`normalizeGenre` from preferenceProfile) |
| `src/dev/recommendationTestProfiles.js` | Synthetic seed title profiles for DEV/tests |

**Best shareable pure extraction surface for Compatibility (without modifying V5 files):**

- `buildMediaFeatures`, `metadataConfidence` (`mediaFeatures.js`)
- `thematicSimilarity`, `jaccardSets`, `sim`, `seedWeight`, `compatibility` (`similarity.js`)
- `mediaGenres`, `genrePairKey`, `normalizeGenre` (`preferenceProfile.js`)
- `mediaSubgenres`, `mediaOverviewTokens`, `distinctiveTasteFamily`, `buildInterestClusters` (`itemSimilarity.js`)
- `buildTasteModel` / `buildTasteModelFromV4Profile` / `buildTasteModelFromSeeds` (`tasteModel.js`) — when both users' seed rows are already in memory

`scoreRelevance` remains **user→item**, not user→user; reuse as inspiration only.

## 2. React Native / AsyncStorage / runtime-context dependencies

| Module / script | Dependency | Notes |
|-----------------|------------|-------|
| `scripts/check-v5-runtime-release.cjs` | `typescript` (devDependency); syntax-parses listed UI modules | Listed UI files are packed **opaquely** (source text only). Their React Native / Expo import graph is **not** followed and is **not required** to run taste math offline |
| Opaque UI pack members | React Native / Expo Router when executed | Included only so the release syntax check can open the files; do not `require` them in a Compatibility harness |
| Current `recommendEngineRuntime.js` | none (AsyncStorage / React) | Pure routing + lazy `require` of V5 surfaces |

For Compatibility offline design: **do not** pull TrackingContext / ProfileContext / Expo modules.

## 3. Supabase Edge / Deno incompatibilities

| Import / pattern | Issue on Deno Edge |
|------------------|--------------------|
| `require()` lazy loads in `recommendEngineRuntime.js` | Deno prefers ESM; need bundler or rewrite at deploy time |
| `new Function` concatenated harness (`check-v5-shadow-engine.cjs`) | Node-specific; not an Edge runtime |
| `node:assert`, `node:fs`, `node:module`, `node:path` in check scripts | Node-only test harness |
| `typescript` transpile hook | Node-only |
| Circular ESM `labels` ↔ `preferenceProfile` | Works under Metro / TS strip; Edge bundler must handle cycles |
| No `AsyncStorage` / `expo-*` in pure core | Pure core **can** run on Edge **if** bundled to ESM without Node builtins |

**Conclusion:** Pure tracking/v5 graph is conceptually Edge-portable after ESM bundling; the **check scripts are Node-only**.

## 4. Shareable without modifying V5 sources

Call existing exports; wrap Compatibility in a **new** module later (out of scope for this pack):

```text
buildPreferenceProfile / buildTasteModelFromV4Profile
buildMediaFeatures + thematicSimilarity / sim / seedWeight
```

Do not fork or edit files under `src/tracking/v5/` for Compatibility V1 design.

## 5. Offline Node.js module loading

### Mechanism A — Shadow harness (recommended for unit math)

Used by `scripts/check-v5-shadow-engine.cjs`:

1. Read listed source files as text.
2. Strip `import` / `export` lines.
3. Concatenate into one scope.
4. `new Function(sources + '\nreturn { ...api }')()`

Pros: no ESM loader; matches CI offline gates. Cons: ordering must list deps before dependents (script already does).

### Mechanism B — Transpile ESM→CJS

Used by `scripts/check-v5-runtime-release.cjs`:

1. Hook `Module._extensions['.js']` with `typescript.transpileModule` (`module: CommonJS`).
2. `require('../src/tracking/...')` real graph.

Requires `typescript` installed (repo `devDependency`).

### Mechanism C — Compatibility-only harness (future)

Load only: `itemSimilarity`, `preferenceProfile`, `semanticRelevance`, `status`, `v5/mediaFeatures`, `v5/similarity`, `v5/tasteModel`, `v5/constants` (+ `labels` if reasons needed). Skip Discover presentation if not testing surfaces.

## Pack contents

- **File count:** 42 (including this report)
- **Optional fixtures included:** `audit-results/recommendation-audit-shows.json`, `audit-results/recommendation-audit-movies.json`, `recommendation-review/SCENARIOS.json`
- **Optional fixtures absent (script degrades):** _none_
- **Opaque UI sources (syntax-only for runtime-release):** `src/app/(tabs)/discover.js`, `src/app/(tabs)/profile.js`, `src/app/(tabs)/index.js`, `src/app/(tabs)/movies.js`, `src/app/_layout.js`, `src/app/discover/recommendations.js`, `src/app/dev/recommendation-test.js`, `src/app/dev/friends-recommendations.js`, `src/hooks/useFriendsRecommendations.js`, `src/dev/friendsRecommendationsDiagnostics.js`, `src/tracking/discoverDiagnostics.js`

### External (non-local) imports observed in packed JS

- `fs`
- `node:assert/strict`
- `node:fs`
- `node:module`
- `node:path`
- `path`
- `typescript`

### Missing local imports

_none — pack verified_

## Manifest

- `audit-results/recommendation-audit-movies.json`
- `audit-results/recommendation-audit-shows.json`
- `recommendation-review/SCENARIOS.json`
- `scripts/check-v5-runtime-release.cjs`
- `scripts/check-v5-shadow-engine.cjs`
- `src/app/(tabs)/discover.js`
- `src/app/(tabs)/index.js`
- `src/app/(tabs)/movies.js`
- `src/app/(tabs)/profile.js`
- `src/app/_layout.js`
- `src/app/dev/friends-recommendations.js`
- `src/app/dev/recommendation-test.js`
- `src/app/discover/recommendations.js`
- `src/data/labels.js`
- `src/dev/friendsRecommendationsDiagnostics.js`
- `src/dev/recommendationTestProfiles.js`
- `src/hooks/useFriendsRecommendations.js`
- `src/i18n/locales/en.json`
- `src/tracking/discoverDiagnostics.js`
- `src/tracking/discoverRecommendations.js`
- `src/tracking/friendsRecommendations.js`
- `src/tracking/itemSimilarity.js`
- `src/tracking/preferenceProfile.js`
- `src/tracking/recommendEngineRuntime.js`
- `src/tracking/seenzoMatchScore.js`
- `src/tracking/semanticRelevance.js`
- `src/tracking/status.js`
- `src/tracking/v5/constants.js`
- `src/tracking/v5/index.js`
- `src/tracking/v5/matchV5.js`
- `src/tracking/v5/mediaFeatures.js`
- `src/tracking/v5/present.js`
- `src/tracking/v5/reasons.js`
- `src/tracking/v5/relevance.js`
- `src/tracking/v5/shadowAdapter.js`
- `src/tracking/v5/similarity.js`
- `src/tracking/v5/surfaces.js`
- `src/tracking/v5/tasteModel.js`
- `src/tracking/watchlist.js`
- `src/tracking/watchlistOrder.js`
- `src/tracking/watchlistSort.js`
