# Taste Compatibility V1 — Architecture Discovery

**Checkpoint:** `b9ff754`  
**Date:** 2026-12-10  
**Scope:** Read-only. V5.0.2 recommendation engine remains **frozen**. No scoring implementation in this document.  
**Evidence:** **Verified** = proven in source/migrations · **Assumption** = design hypothesis for future work

---

## 1. Goal

Compute how compatible two users’ movie/TV tastes are, and present a profile-level analysis — without violating existing privacy/RLS rules and without redesigning V5 recommendation ranking.

---

## 2. Existing V5.0.2 taste model (Verified)

### 2.1 Pipeline

```
Tracking state (media_entries-shaped local state)
  → buildPreferenceProfile (V4 profile + seeds)     [preferenceProfile.js]
  → rowsFromV4Profile → positive/negative seeds     [tasteModel.js ~L318–381]
  → buildTasteModelFromSeeds / buildTasteModel      [tasteModel.js ~L387–416]
  → scoreRelevance(candidate, taste)                [relevance.js ~L160+]
```

Canonical exports:

| Function | File | Role |
|----------|------|------|
| `buildTasteModel` | `src/tracking/v5/tasteModel.js` ~L387 | Tracking → TasteModel |
| `buildTasteModelFromV4Profile` | same ~L405 | Existing V4 profile → TasteModel |
| `buildTasteModelFromSeeds` | same | Interests + importance |
| `buildMediaFeatures` | `src/tracking/v5/mediaFeatures.js` | Genres/pairs/subs/themes/format/era |
| `thematicSimilarity` / `sim` / `seedWeight` | `src/tracking/v5/similarity.js` | Item–item similarity & seed mass |
| `scoreRelevance` | `src/tracking/v5/relevance.js` | **Asymmetric** user→item R |
| Constants | `src/tracking/v5/constants.js` | `V5_ENGINE_VERSION = '5.0.2'`, pos≥7, neg≤4, min 3 rated-with-genres |

### 2.2 TasteModel structure (Verified)

Returned object (`tasteModel.js` ~L305–315):

- `version` / `ready` / `reason` / `mediaKind`
- `interests[]`: family, positiveSeeds, negativeSeeds, strength, confidence, importance, genreMass, pairMass, subMass, retrievalKeys, exemplar features
- `globalNegatives`
- `positiveSeedCount` / `negativeSeedCount`
- Optionally `v4Profile` attached

Readiness: ≥ `V5_MIN_RATED_WITH_GENRES` (3) rated titles with genre availability AND ≥1 eligible interest (`tasteModel.js` ~L299–303). History-confidence profiles can inject capped history seeds (`V5_HISTORY_MAX_SEED_WEIGHT = 0.20`).

### 2.3 Affinity layers

| Layer | Where | Notes |
|-------|-------|-------|
| Positive / negative seeds | V4 `similaritySeeds` → V5 | Pos rating ≥7, neg ≤4 (`constants.js` L59–61) |
| Genre / pair / sub mass | `buildPositiveMassMaps` | Per-interest zero-preserving mass |
| Theme tokens | `mediaFeatures` + thematic weights G/P/S/T | `V5_THEMATIC_WEIGHTS` |
| Family / clusters | `distinctiveTasteFamily`, `buildInterestClusters` from `itemSimilarity.js` | Merge same family |
| Rating normalization | `seedWeight`: \|r−5.5\|/4.5 × confidence | `similarity.js` ~L125–138 |
| TV ratingConfidence | `preferenceProfile.js` progress-based | Movies typically confidence 1 |
| Sparse / cold | `ready: false`, `scoreRelevance` returns unavailable | `relevance.js` ~L161–174 |

### 2.4 What is safe to **reuse** for user–user compatibility (Assumption labeled)

| Building block | Reuse for U↔U? | Rationale |
|----------------|----------------|-----------|
| `buildMediaFeatures` | **Yes (Verified reusable)** | Pure feature extraction from media objects |
| `thematicSimilarity` / `jaccardSets` / `sim` | **Yes (Verified reusable)** | Symmetric item–item; can compare seed exemplars or co-rated titles’ features |
| `seedWeight` / rating distance from 5.5 | **Yes with care** | Encoding of rating strength; habits differ across users |
| `buildTasteModel` / interests / importance | **Yes as input profiles** | Produces comparable structured taste summaries **if** both users’ rating rows + metadata are available to the builder |
| `scoreRelevance(candidate, taste)` | **No as compatibility score** | Asymmetric user→item; R(A, title) ≠ compatibility(A,B) |
| Discover presentation / Match % | **UI only** | Match is calibrated for single-user Discover, not pairwise people |
| Friends Most Liked social score | **No** | Social popularity among friends, not taste alignment |

**Verified difference — single-user relevance vs symmetric compatibility:**

1. **Directionality:** `scoreRelevance` scores a *candidate* against *one* taste (`relevance.js` L160). Compatibility needs a *symmetric* (or dual-asymmetric then fused) relation between two tastes.  
2. **Active set / diversity / Match:** Discover presentation (`present.js`, Match) optimizes a list for one user — out of scope for people matching.  
3. **Evidence types:** Relevance uses interest priors + seed associations against one title; U↔U may use co-rated titles, interest-overlap, and rating-correlation — none of which exist as a frozen V5 API today (**Assumption:** new scoring module later, not V5 mutation).  
4. **Privacy:** Recommendation runs on **own** tracking state; cross-user needs gated data access (see DATA_ACCESS / SECURITY docs).

---

## 3. Recommended architectural direction (analysis only)

**Assumption (not chosen for implementation):** Prefer a **server-mediated** path that returns a **privacy-preserving compatibility payload** (aggregates + allowed title samples), with client using frozen V5 **feature/taste builders** only on data the caller is allowed to see.

Do **not** ship client-only full rating dumps of another user (RLS forbids raw table reads; see SECURITY).

---

## 4. Watch Together (forward-looking only)

Shared foundations that Compatibility could later feed (**Assumption**):

- Pairwise taste summary / overlap genres  
- Co-liked title sets (when sharing allows)  
- Confidence / sparsity flags  

Watch Together ranking/selection algorithm is **out of scope** for V1 discovery and must not be designed here.

---

## 5. Non-goals

- Changing V5.0.2 formulas, Match, Discover diversity  
- Implementing compatibility scoring now  
- Schema/RLS changes in this phase
