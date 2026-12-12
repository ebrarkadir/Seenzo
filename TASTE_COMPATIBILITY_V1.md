# Seenzo Taste Compatibility — offline V1.0.1

Base: b9ff754, V5.0.2 source bundle supplied by the developer. This is a separate experimental calculation, not a deployed feature. This patch replaces the standalone prototype and its test, adds catalog checks and catalog-only fixtures; no V5 files are edited. Do not deploy this prototype or expose its output from a client-controlled endpoint before authorization and calibration.

## Input / output

`calculateTasteCompatibility(left, right)` accepts two arrays of explicit title-level rating rows:

```js
{ id: 'trakt-movie-123', mediaKind: 'movie', rating: 9,
  media: { genres: ['crime','thriller'], subgenres: ['gangster'], overview: '...' } }
```

IDs must be canonical strings per kind, ratings integer 1–10, mediaKind `movie` or `show`. Null ratings and other kinds are ignored; identical duplicate evidence deduplicated; conflicting duplicates and invalid included ratings/IDs throw. Server adapter must supply canonical trusted metadata and complete authorized histories; this module does not validate user identity or permissions. No history or episodes are read. The aggregate output has no raw IDs, titles, rating rows, or feature keys; group summaries are genre/pair/subgenre/theme aggregate scores only. Counts can still reveal private information and must be authorized before returning. `score:null` means unavailable, not zero. Overall is equal category weight if both comparable, otherwise a partial result from the available category. Confidence is a heuristic data-coverage label, not a probability or a statistically validated interval.

## Proposed mathematical contract

- Ratings 7–10 positive, 1–4 negative, 5–6 neutral. Signal `(rating-5.5)/4.5` for non-neutral rows. No centering based on user mean: a lenient rater does not turn a 7 into a dislike.
- Extract features with existing V5 `buildMediaFeatures`. Four feature groups (genres .45, pairs .20, subgenres .25, overview tokens .10). Each title distributes signed mass across its unique tokens within a group. Normalize by total absolute signal mass of covered titles; broad-only `drama/action/comedy` tokens (and broad-only pairs) attenuated by .30. No new feature extractor or recommendation score.
- For each group compare shared token masses using minimum absolute mass. Same sign contributes agreement, opposite sign contributes conflict, unmatched features are not explicit conflict. Group score = 50 + 50*(agreement-conflict). Group must have ≥3 informative covered rows on both sides and ≥30% coverage on both. Weight by lesser coverage and renormalize across eligible groups. Genre coverage among informative rows must reach 60% on both sides for a profile score. Coarse-only ceiling: genres alone 82, genres/pairs 90. No extra independent conflict penalty.
- Shared title score: 1-point difference scores 97; a neutral/directional pair is capped at 85; base score `100*(1-max(0,abs(diff)-1)/8)`; explicit positive/negative conflict additionally capped at `35*(9-abs(diff))/6`. Neutral-neutral rows do not contribute. Minimum 3 informative common pairs; if no profile component, at least 5 required. Shared weight = `coverage*min(1,k/5)` for corroborating/boosting shared evidence, or `(.30+.70*coverage)*min(1,k/5)` when direct evidence is lower than profile alignment; `coverage=k/max(informativeA,informativeB)` where k is informative common pairs. If profile absent, shared component weight 1; if shared absent, profile weight 1. Correlated evidence is blended, not claimed statistically independent. Shared coverage reduces dominance of a small intersection. If either side has fewer than 2 positive titles, total score capped at 65. Without informative common titles, cap 92; with fewer than 15 meaningful ratings per side, cap 95; otherwise cap 98 unless all informative ratings on both sides are shared and exactly agree.
- Eligibility: >=5 valid title ratings and >=3 non-neutral ratings per side. Low confidence by default; medium requires ≥15 ratings and ≥10 informative rows per side with either ≥75% genre coverage with a profile or ≥10 informative common ratings. High requires ≥30 ratings, ≥20 informative rows, profile score, ≥85% genre coverage and ≥10 informative common pairs or ≥3 eligible feature groups. These are provisional product heuristics. Overall uses lower confidence of comparable categories; partial must be labeled in UI.

## Offline verification

Copy `src/tracking/compatibility/tasteCompatibility.js` and `scripts/check-taste-compatibility.cjs` into matching paths in a Seenzo checkout. Existing repo TypeScript devDependency is used to load actual JS modules (no new dependency). Run `node scripts/check-taste-compatibility.cjs`. 42 deterministic scenarios and 100 seeded randomized invariant scenarios. The source bundle also passed existing V5 hard 134/134 and runtime module 162/162. No real device/Edge/database tests. Do not count seeded property checks as independent taste-quality cases.

## Known limits / next gates

- Scores and thresholds are uncalibrated heuristics, not verified human compatibility. A 100 on synthetic clones is possible; it does not imply certainty. Disjoint interests map to 50 (unknown overlap, not explicit disagreement). Consider qualitative display for unobserved overlap.
- Shared opinions use a fixed one-point adjustment, not a validated rating-habit correction. Genre/theme vectors do not fully capture story semantics or individual taste subclusters; different mixed tastes can cancel in a token. Format/era are not separate dimensions in this prototype. Catalog checks now exercise actual cached genre/subgenre metadata with simulated opinions; human-labeled calibration and modern-vs-historical warfare isolation remain unverified.
- No metadata cache, data-fetch budget, consent settings, RLS/RPC, Edge deployment, UI, pair caching, invalidation, or title-reveal design included. Never treat this calculation as an authorization check. Watch Together not implemented.
- No raw personal rating fixtures included in this package. Catalog-only metadata was extracted from supplied audit snapshots. Run `node scripts/check-taste-catalog.cjs` for 16 catalog scenarios and 6 boundary checks. The original test suite keeps all 142 checks; expectations changed explicitly for the no-overlap cap, partial category arithmetic and small-sample perfection cap. No changes to source bundle or app repo; integration requires later explicit review.
