/**
 * Lightweight item-to-item relevance helpers for Recommendation Engine V4.1.
 * Uses local normalized genres, optional overview tokens, and optional related-
 * neighbor evidence. No network calls. Optional embedding hook reserved for Phase 2.
 *
 * Genre normalize helpers are local to avoid a circular import with preferenceProfile.
 */

/** Ultra-broad genres — shared overlap alone is weak thematic evidence. */
export const RELEVANCE_BROAD_GENRES = new Set(['drama', 'action', 'comedy']);

/**
 * Format/production subgenre noise — overlap alone is not narrative evidence.
 * Missing/unknown subgenres are ignored (not penalized).
 */
export const RELEVANCE_INCIDENTAL_SUBGENRES = new Set([
  'adultanimation',
  'adultumor',
  'cartoon',
  'christmas',
  'handdrawnanimation',
  'stopmotion',
  'cgi',
  'liveaction',
]);

/**
 * Period / historical-epic markers. Shared by similarity era alignment and
 * Discover historical family remapping. Modern military tags are excluded.
 */
export const RELEVANCE_HISTORICAL_SUBGENRE_MARKERS = new Set([
  'historicaldrama',
  'historicalepic',
  'peplum',
  'perioddrama',
]);

/** Soft dampen when anime candidate is scored against a live-action seed (and reverse). */
export const RELEVANCE_FORMAT_MISMATCH_FACTOR = 0.5;
/** Soft dampen when historical-warfare seed meets modern military (or reverse). */
export const RELEVANCE_ERA_MISMATCH_FACTOR = 0.52;
/** Stronger soft dampen for family/faith period drama vs warfare seeds. */
export const RELEVANCE_AUDIENCE_MISMATCH_FACTOR = 0.42;

/** Period-adventure warfare framing (not religious/family period drama). */
export const RELEVANCE_HISTORICAL_WARFARE_SUBGENRE_MARKERS = new Set([
  'swashbuckler',
  'peplum',
  'survival',
  'historicalepic',
]);

/** Modern military / contemporary conflict framing. */
export const RELEVANCE_MODERN_MILITARY_SUBGENRE_MARKERS = new Set([
  'military',
  'espionage',
  'terror',
  'warthriller',
]);

/** When both sides have thematic subgenres, rebalance similarity parts. */
export const RELEVANCE_SUBGENRE_BLEND = Object.freeze({
  genre: 0.38,
  subgenre: 0.42,
  pair: 0.2,
});

/**
 * V4.7 evidence-aware genre/pair trust when BOTH sides have thematic subgenres.
 * High subgenre Jaccard → full genre/pair weight. Near-zero overlap → keep a
 * discovery floor but do not treat perfect genre Jaccard as near-certain match.
 * Missing subgenres on either side skip this gate (absence is not a penalty).
 */
export const RELEVANCE_EVIDENCE_SUBGENRE_FULL = 0.28;
export const RELEVANCE_EVIDENCE_GENRE_PAIR_FLOOR = 0.32;

/**
 * V4.8: broad tags that change narrative mode when co-occurring with a
 * distinctive genre (comedy+crime, action+scifi). Drama alone is too universal
 * to gate on. Not a per-title allowlist — applies to any co-labeled seed.
 */
export const RELEVANCE_TONE_BROAD_GENRES = new Set(['comedy', 'action']);
/**
 * Common cross-cutting tags — matching these alone must not trigger the
 * multi-facet specialty side (e.g. family+adventure must not dampen all adventure).
 * family / animation: format or audience buckets; comedy co-label on a kids show
 * must not dampen other family titles that lack the comedy tone tag.
 */
export const RELEVANCE_MULTIFACET_WEAK_SPECIALTY = new Set([
  'adventure',
  'thriller',
  'mystery',
  'family',
  'animation',
]);
/** Floor when specialty genre matches but tone companion does not. */
export const RELEVANCE_MULTIFACET_FLOOR = 0.48;
/** Softer floor when weak subgenre overlap exists without tone genre. */
export const RELEVANCE_MULTIFACET_SOFT_FLOOR = 0.72;

/**
 * V4.9: when a profile's positive subgenre mass is concentrated in a few tags,
 * candidates that have subgenres but miss those focus tags get softer genre/pair
 * trust. Missing candidate subgenres → 1 (absence is never a penalty).
 */
export const RELEVANCE_SUBGENRE_FOCUS_MIN_MASS = 0.4;
export const RELEVANCE_SUBGENRE_FOCUS_TOP_K = 3;
export const RELEVANCE_SUBGENRE_FOCUS_FLOOR = 0.36;

/**
 * Soft confidence in genre/pair channels given observed subgenre Jaccard.
 * @param {number} subgenreJaccard
 * @returns {number} multiplier in [FLOOR, 1]
 */
export function subgenreEvidenceFactor(subgenreJaccard) {
  const s = Number(subgenreJaccard);
  if (!Number.isFinite(s) || s <= 0) {
    return RELEVANCE_EVIDENCE_GENRE_PAIR_FLOOR;
  }
  if (s >= RELEVANCE_EVIDENCE_SUBGENRE_FULL) {
    return 1;
  }
  const t = s / RELEVANCE_EVIDENCE_SUBGENRE_FULL;
  return RELEVANCE_EVIDENCE_GENRE_PAIR_FLOOR
    + (1 - RELEVANCE_EVIDENCE_GENRE_PAIR_FLOOR) * t;
}

/**
 * Focus multiplier from a ranked [sub, mass] list vs candidate sub set.
 * @returns {number|null} null when the list is too thin to judge
 */
function focusFactorFromEntries(entries, candSet) {
  if (!entries || entries.length < 2 || !candSet?.size) {
    return null;
  }
  const total = entries.reduce((sum, [, value]) => sum + value, 0);
  if (!(total > 0)) {
    return null;
  }
  const top = entries.slice(0, RELEVANCE_SUBGENRE_FOCUS_TOP_K);
  const topMass = top.reduce((sum, [, value]) => sum + value, 0);
  if (topMass / total < RELEVANCE_SUBGENRE_FOCUS_MIN_MASS) {
    return null;
  }
  const hits = top.filter(([sub]) => candSet.has(sub)).length;
  const coverage = hits / top.length;
  if (coverage >= 1) {
    return 1;
  }
  const meaningful = entries.filter(([, value]) => value >= Math.max(0.12, top[0][1] * 0.25));
  const floor = meaningful.length <= 2
    ? Math.max(RELEVANCE_SUBGENRE_FOCUS_FLOOR, 0.82)
    : RELEVANCE_SUBGENRE_FOCUS_FLOOR;
  return floor + (1 - floor) * coverage;
}

/**
 * Confidence that a candidate agrees with the profile's concentrated subgenre focus.
 * Missing candidate subgenres → 1. Multi-interest: take the best per-cluster focus
 * so a fantasy-epic top-K cannot crush a co-existing war/history peer, while a
 * single specialty cluster still discriminates hard negatives.
 * @param {object} profile
 * @param {string[]} candidateSubgenres
 * @param {string[]} [candidateGenres] reserved for callers; unused
 * @returns {number} multiplier in [FLOOR, 1]
 */
export function subgenreFocusFactor(profile, candidateSubgenres, candidateGenres = null) {
  if (typeof globalThis !== 'undefined' && globalThis.__SEENZO_DISABLE_SUBGENRE_FOCUS__) {
    return 1;
  }
  void candidateGenres;
  const cand = Array.isArray(candidateSubgenres)
    ? candidateSubgenres.map((value) => normalizeGenre(value)).filter(Boolean)
    : [];
  if (!cand.length) {
    return 1;
  }
  const candSet = new Set(cand);

  const affinity = profile?.subgenreAffinity || {};
  const globalEntries = Object.entries(affinity)
    .filter(([, value]) => Number(value) > 0)
    .map(([key, value]) => [normalizeGenre(key), Number(value)])
    .filter(([key]) => key && !RELEVANCE_INCIDENTAL_SUBGENRES.has(key))
    .sort((left, right) => right[1] - left[1]);
  const globalFocus = focusFactorFromEntries(globalEntries, candSet);
  if (globalFocus == null) {
    return 1;
  }

  const clusters = Array.isArray(profile?.interestClusters) ? profile.interestClusters : [];
  if (clusters.length < 2) {
    return globalFocus;
  }

  // Secondary-cluster rescue only: when global top-K is dominated by one interest,
  // a peer of another cluster (e.g. war/history under fantasy-epic top-K) may use
  // that cluster's own sub focus. Do not re-score the primary cluster — that would
  // inflate hard negatives that share the primary genre (e.g. spectacle sci-fi).
  const positive = Array.isArray(profile?.similarityIndex?.positive)
    ? profile.similarityIndex.positive
    : [];
  const globalTop = new Set(globalEntries.slice(0, RELEVANCE_SUBGENRE_FOCUS_TOP_K).map(([sub]) => sub));
  let best = globalFocus;
  clusters.forEach((cluster) => {
    const seedIds = new Set((cluster.seedIds || []).map((id) => String(id)));
    if (!seedIds.size) {
      return;
    }
    const mass = new Map();
    positive.forEach((seed) => {
      if (!seed || !seedIds.has(String(seed.id))) {
        return;
      }
      const weight = Math.max(0.1, Number(seed.weight) || 1);
      (seed.subgenres || []).forEach((sub) => {
        const key = normalizeGenre(sub);
        if (!key || RELEVANCE_INCIDENTAL_SUBGENRES.has(key)) {
          return;
        }
        mass.set(key, (mass.get(key) || 0) + weight);
      });
    });
    if (mass.size < 2) {
      return;
    }
    const clusterMass = [...mass.values()].reduce((sum, value) => sum + value, 0);
    if (!(clusterMass > 0)) {
      return;
    }
    const sharedMass = [...mass.entries()]
      .filter(([sub]) => globalTop.has(sub))
      .reduce((sum, [, value]) => sum + value, 0);
    // Primary-aligned clusters share substantial sub mass with global top-K
    // (e.g. mystery|thriller under a psych-thriller profile). Only rescue
    // clusters whose sub mass is mostly outside that top-K (war under fantasy).
    if (sharedMass / clusterMass >= 0.3) {
      return;
    }
    const clusterEntries = [...mass.entries()].sort((left, right) => right[1] - left[1]);
    const clusterFocus = focusFactorFromEntries(clusterEntries, candSet);
    if (clusterFocus != null && clusterFocus > best) {
      best = clusterFocus;
    }
  });
  return best;
}

/**
 * True when subgenres include a period / historical-epic marker.
 * Missing or empty subgenres → false (absence is not inventing a period claim).
 */
export function hasHistoricalPeriodSignal(subgenres) {
  if (!subgenres) {
    return false;
  }
  if (subgenres instanceof Set) {
    if (!subgenres.size) {
      return false;
    }
    let hit = false;
    subgenres.forEach((sub) => {
      const key = normalizeGenre(sub);
      if (key && (RELEVANCE_HISTORICAL_SUBGENRE_MARKERS.has(key) || key.includes('historical'))) {
        hit = true;
      }
    });
    return hit;
  }
  if (!Array.isArray(subgenres) || !subgenres.length) {
    return false;
  }
  return subgenres.some((sub) => {
    const key = normalizeGenre(sub);
    return key && (RELEVANCE_HISTORICAL_SUBGENRE_MARKERS.has(key) || key.includes('historical'));
  });
}

function seedOrCandidateHasWarHistory(genreSet) {
  return !!(genreSet && (genreSet.has('war') || genreSet.has('history')));
}

/**
 * Warfare-framed period evidence (epic conflict / swashbuckler / peplum),
 * not bare historicaldrama alone.
 */
export function hasHistoricalWarfareFraming(genreSet, subgenreSet) {
  if (!genreSet?.size) {
    return false;
  }
  if (genreSet.has('family')) {
    return false;
  }
  if (genreSet.has('war') || genreSet.has('history')) {
    return true;
  }
  let warfareSub = false;
  if (subgenreSet?.size) {
    subgenreSet.forEach((sub) => {
      const key = normalizeGenre(sub);
      if (key && RELEVANCE_HISTORICAL_WARFARE_SUBGENRE_MARKERS.has(key)) {
        warfareSub = true;
      }
    });
  }
  if (warfareSub) {
    return true;
  }
  // Period + action/adventure without family (Black Sails / Marco Polo shaped).
  return (genreSet.has('action') || genreSet.has('adventure'))
    && hasHistoricalPeriodSignal(subgenreSet);
}

export function hasModernMilitarySignal(subgenreSet) {
  if (!subgenreSet?.size) {
    return false;
  }
  let hit = false;
  subgenreSet.forEach((sub) => {
    const key = normalizeGenre(sub);
    if (
      key
      && (RELEVANCE_MODERN_MILITARY_SUBGENRE_MARKERS.has(key) || key.includes('military'))
    ) {
      hit = true;
    }
  });
  return hit;
}

/**
 * Anime vs live-action format alignment. Absence of anime history is NOT a
 * negative preference — only cross-format seed↔candidate pairs are softened.
 */
export function formatAlignmentFactor(seedIndex, candidateGenreSet) {
  if (!seedIndex?.genreSet || !candidateGenreSet?.size) {
    return 1;
  }
  const candAnime = candidateGenreSet.has('anime');
  const seedAnime = seedIndex.genreSet.has('anime') || seedIndex.genreSet.has('animation');
  const candAnimFormat = candAnime || candidateGenreSet.has('animation');
  const seedAnimFormat = seedAnime;
  // V4.9.8: treat animation and anime as one animated format bucket so
  // live-action fantasy seeds do not fully endorse anime via shared fantasy tags.
  if (candAnimFormat && !seedAnimFormat) {
    return RELEVANCE_FORMAT_MISMATCH_FACTOR;
  }
  if (seedAnimFormat && !candAnimFormat) {
    return RELEVANCE_FORMAT_MISMATCH_FACTOR;
  }
  return 1;
}

/**
 * Historical warfare vs modern military era alignment.
 * Applies only when at least one side claims war/history AND period evidence
 * disagrees. Missing candidate subgenres → no era penalty (metadata-safe).
 */
export function eraAlignmentFactor(seedIndex, candidateGenreSet, candidateSubSet) {
  if (!seedIndex || !candidateGenreSet) {
    return 1;
  }
  const seedHistorical = hasHistoricalPeriodSignal(seedIndex.subgenreSet);
  const candHistorical = hasHistoricalPeriodSignal(candidateSubSet);
  const seedWar = seedOrCandidateHasWarHistory(seedIndex.genreSet);
  const candWar = seedOrCandidateHasWarHistory(candidateGenreSet);
  if (!seedWar && !candWar && !seedHistorical && !candHistorical) {
    return 1;
  }
  // Historical warfare seed vs candidate with war/history genres but non-period subs.
  if (seedHistorical && seedWar && candWar && candidateSubSet?.size && !candHistorical) {
    return RELEVANCE_ERA_MISMATCH_FACTOR;
  }
  // Modern military seed vs period-historical candidate.
  if (candHistorical && candWar && seedWar && seedIndex.subgenreSet?.size && !seedHistorical) {
    return RELEVANCE_ERA_MISMATCH_FACTOR;
  }
  // Period seed without explicit war genre still conflicts with bare modern war.
  if (seedHistorical && !seedWar && candWar && candidateSubSet?.size && !candHistorical) {
    return RELEVANCE_ERA_MISMATCH_FACTOR;
  }
  // Historical warfare seed vs modern military framing (military/espionage subs).
  if (
    seedHistorical
    && (seedWar || hasHistoricalWarfareFraming(seedIndex.genreSet, seedIndex.subgenreSet))
    && hasModernMilitarySignal(candidateSubSet)
  ) {
    return RELEVANCE_ERA_MISMATCH_FACTOR;
  }
  // Modern military seed vs period warfare-framed candidate without military markers.
  if (
    hasModernMilitarySignal(seedIndex.subgenreSet)
    && candHistorical
    && hasHistoricalWarfareFraming(candidateGenreSet, candidateSubSet)
    && !hasModernMilitarySignal(candidateSubSet)
  ) {
    return RELEVANCE_ERA_MISMATCH_FACTOR;
  }
  return 1;
}

/**
 * Family / faith-framed historical drama vs historical warfare.
 * Soften only — does not invent a dislike from missing family tags on seeds.
 */
export function audienceAlignmentFactor(seedIndex, candidateGenreSet, candidateSubSet = null) {
  if (!seedIndex?.genreSet || !candidateGenreSet?.size) {
    return 1;
  }
  const candFamily = candidateGenreSet.has('family');
  const seedFamily = seedIndex.genreSet.has('family');
  if (!candFamily || seedFamily) {
    return 1;
  }
  const seedHistoricalWarfare = hasHistoricalPeriodSignal(seedIndex.subgenreSet)
    && hasHistoricalWarfareFraming(seedIndex.genreSet, seedIndex.subgenreSet);
  if (seedHistoricalWarfare) {
    return RELEVANCE_AUDIENCE_MISMATCH_FACTOR;
  }
  // Period family drama vs any warfare-framed seed (even without period on seed).
  if (
    hasHistoricalPeriodSignal(candidateSubSet)
    && seedOrCandidateHasWarHistory(seedIndex.genreSet)
  ) {
    return RELEVANCE_AUDIENCE_MISMATCH_FACTOR;
  }
  return 1;
}

/**
 * V4.8 multi-facet confidence: when a seed pairs a distinctive genre with a
 * tone-broad companion (comedy/action), candidates that hit only the specialty
 * side are dampened. Missing candidate subgenres never force a penalty by
 * themselves — tone is judged from genres first.
 *
 * @returns {number} multiplier in [MULTIFACET_FLOOR, 1]
 */
export function multiFacetEvidenceFactor(seedIndex, candidateGenreSet, candidateSubSet) {
  // Test harness only: compare V4.7-equivalent behavior on the same metadata.
  if (typeof globalThis !== 'undefined' && globalThis.__SEENZO_DISABLE_MULTIFACET__) {
    return 1;
  }
  if (!seedIndex || !candidateGenreSet) {
    return 1;
  }
  const distinctive = seedIndex.distinctiveSet || new Set();
  const specialtyGenres = [...distinctive].filter(
    (genre) => !RELEVANCE_MULTIFACET_WEAK_SPECIALTY.has(genre)
  );
  if (!specialtyGenres.length) {
    return 1;
  }
  const seedGenres = seedIndex.genreSet || new Set();
  const toneBroad = [...seedGenres].filter((genre) => RELEVANCE_TONE_BROAD_GENRES.has(genre));
  if (!toneBroad.length) {
    return 1;
  }
  const specialtyHit = specialtyGenres.some((genre) => candidateGenreSet.has(genre));
  if (!specialtyHit) {
    return 1;
  }
  const toneHit = toneBroad.some((genre) => candidateGenreSet.has(genre));
  if (toneHit) {
    return 1;
  }
  const seedSubs = seedIndex.subgenreSet || new Set();
  if (candidateSubSet?.size && seedSubs.size) {
    let shared = 0;
    seedSubs.forEach((sub) => {
      if (candidateSubSet.has(sub)) {
        shared += 1;
      }
    });
    if (shared > 0) {
      return RELEVANCE_MULTIFACET_SOFT_FLOOR;
    }
  }
  return RELEVANCE_MULTIFACET_FLOOR;
}

/**
 * Thematic similarity with optional evidence gate (V4.7).
 * bothHaveSub=false → legacy genre/pair weights (metadata-missing safe).
 */
export function thematicSimilarityScore(genreSim, pairSim, subgenreSim, {
  bothHaveSub = false,
  genreWeight = 0.6,
  pairWeight = 0.3,
  blend = RELEVANCE_SUBGENRE_BLEND,
} = {}) {
  const g = Math.max(0, Math.min(1, Number(genreSim) || 0));
  const p = Math.max(0, Math.min(1, Number(pairSim) || 0));
  const s = Math.max(0, Math.min(1, Number(subgenreSim) || 0));
  if (!bothHaveSub) {
    return Math.min(1, g * genreWeight + p * pairWeight);
  }
  const evidence = subgenreEvidenceFactor(s);
  return Math.min(
    1,
    (g * blend.genre + p * blend.pair) * evidence + s * blend.subgenre
  );
}

/** Bound seed comparisons per candidate (profile may hold more snapshots). */
export const RELEVANCE_MAX_POSITIVE_SEEDS = 8;
export const RELEVANCE_MAX_NEGATIVE_SEEDS = 6;

/** Soft stopwords for overview token overlap (English catalog copy). */
const OVERVIEW_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'as',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'with', 'by', 'from', 'that',
  'this', 'these', 'those', 'it', 'its', 'his', 'her', 'their', 'they', 'them',
  'he', 'she', 'who', 'whom', 'which', 'when', 'where', 'what', 'how', 'why',
  'into', 'over', 'after', 'before', 'about', 'between', 'through', 'during',
  'will', 'would', 'can', 'could', 'may', 'might', 'must', 'shall', 'should',
  'has', 'have', 'had', 'do', 'does', 'did', 'not', 'no', 'nor', 'so', 'than',
  'too', 'very', 'just', 'also', 'only', 'own', 'same', 'other', 'such', 'up',
  'out', 'off', 'then', 'once', 'here', 'there', 'all', 'any', 'both', 'each',
  'few', 'more', 'most', 'some', 'one', 'two', 'new', 'old', 'year', 'years',
  'life', 'world', 'story', 'series', 'show', 'movie', 'film', 'season',
]);

/** In-memory related-neighbor cache from Discover fetches — reused by Watchlist. */
const RELATED_NEIGHBOR_TTL_MS = 10 * 60 * 1000;
const relatedNeighborBySeed = new Map();

function normalizeGenre(value) {
  if (value == null) {
    return null;
  }
  let raw = String(value).trim().toLowerCase();
  if (!raw) {
    return null;
  }
  if (raw.startsWith('catalog.genres.')) {
    raw = raw.slice('catalog.genres.'.length);
  }
  const compact = raw.replace(/[^a-z0-9]+/g, '');
  return compact || null;
}

function mediaGenres(media) {
  if (!media || typeof media !== 'object') {
    return [];
  }
  const seen = new Set();
  const out = [];
  const push = (value) => {
    const key = normalizeGenre(value);
    if (!key || seen.has(key)) {
      return;
    }
    seen.add(key);
    out.push(key);
  };
  if (Array.isArray(media.genres)) {
    media.genres.forEach(push);
  }
  if (media.genreKey) {
    push(media.genreKey);
  }
  return out;
}

/**
 * Thematic Trakt subgenres for similarity. Incidental format tags are dropped.
 * Empty = missing evidence (caller must fall back to genre-only weights).
 */
export function mediaSubgenres(media) {
  if (!media || typeof media !== 'object') {
    return [];
  }
  const seen = new Set();
  const out = [];
  const push = (value) => {
    let raw = value;
    if (value && typeof value === 'object') {
      raw = value.slug || value.name || null;
    }
    const key = normalizeGenre(raw);
    if (!key || seen.has(key) || RELEVANCE_INCIDENTAL_SUBGENRES.has(key)) {
      return;
    }
    seen.add(key);
    out.push(key);
  };
  if (Array.isArray(media.subgenres)) {
    media.subgenres.forEach(push);
  }
  return out;
}

export function subgenreOverlapScore(left, right) {
  const a = Array.isArray(left) ? left : [];
  const b = Array.isArray(right) ? right : [];
  if (!a.length || !b.length) {
    return 0;
  }
  return jaccardIndex(a, b);
}

function genrePairKey(left, right) {
  const a = normalizeGenre(left);
  const b = normalizeGenre(right);
  if (!a || !b || a === b) {
    return null;
  }
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * Distinctive genres for similarity — broad tags alone are weak evidence.
 */
export function distinctiveGenres(genres) {
  const list = Array.isArray(genres) ? genres : [];
  const out = [];
  const seen = new Set();
  list.forEach((genre) => {
    const key = normalizeGenre(genre);
    if (!key || RELEVANCE_BROAD_GENRES.has(key) || seen.has(key)) {
      return;
    }
    seen.add(key);
    out.push(key);
  });
  return out;
}

/**
 * Stable taste-family key for retrieval / cluster budgets.
 * Strong specialties (crime, fantasy, horror, …) own weak companions
 * (thriller, mystery, adventure) so co-labeled fragments do not each
 * consume a genre page or cluster seat.
 */
export function distinctiveTasteFamily(genres) {
  const distinct = distinctiveGenres(genres);
  if (!distinct.length) {
    return null;
  }
  const strong = distinct
    .filter((genre) => !RELEVANCE_MULTIFACET_WEAK_SPECIALTY.has(genre))
    .slice()
    .sort((left, right) => left.localeCompare(right));
  if (strong.length) {
    return strong[0];
  }
  return distinct.slice().sort((left, right) => left.localeCompare(right))[0];
}

/**
 * Content tokens from overview/synopsis. Empty when text is missing or too thin.
 */
export function overviewTokens(text) {
  if (text == null) {
    return [];
  }
  const raw = String(text).toLowerCase();
  if (raw.length < 24) {
    return [];
  }
  const seen = new Set();
  const out = [];
  raw.split(/[^a-z0-9]+/g).forEach((token) => {
    if (!token || token.length < 3 || OVERVIEW_STOPWORDS.has(token) || seen.has(token)) {
      return;
    }
    seen.add(token);
    out.push(token);
  });
  return out.length >= 4 ? out : [];
}

export function mediaOverviewTokens(media) {
  if (!media || typeof media !== 'object') {
    return [];
  }
  return overviewTokens(media.overview || media.synopsis || '');
}

export function jaccardIndex(left, right) {
  const a = Array.isArray(left) ? left : [];
  const b = Array.isArray(right) ? right : [];
  if (!a.length || !b.length) {
    return 0;
  }
  return jaccardSets(new Set(a), new Set(b));
}

function jaccardSets(setA, setB) {
  if (!setA?.size || !setB?.size) {
    return 0;
  }
  let intersection = 0;
  setA.forEach((value) => {
    if (setB.has(value)) {
      intersection += 1;
    }
  });
  const union = setA.size + setB.size - intersection;
  return union ? intersection / union : 0;
}

/**
 * Genre similarity emphasizing distinctive overlap; soft-credits broad-only overlap.
 */
export function genreSimilarity(candidateGenres, seedGenres) {
  const leftAll = Array.isArray(candidateGenres) ? candidateGenres.map(normalizeGenre).filter(Boolean) : [];
  const rightAll = Array.isArray(seedGenres) ? seedGenres.map(normalizeGenre).filter(Boolean) : [];
  if (!leftAll.length || !rightAll.length) {
    return 0;
  }
  const leftDistinct = distinctiveGenres(leftAll);
  const rightDistinct = distinctiveGenres(rightAll);
  if (leftDistinct.length && rightDistinct.length) {
    return jaccardIndex(leftDistinct, rightDistinct);
  }
  return jaccardIndex(leftAll, rightAll) * 0.2;
}

export function pairOverlapScore(candidateGenres, seedGenres) {
  const left = Array.isArray(candidateGenres) ? candidateGenres : [];
  const right = Array.isArray(seedGenres) ? seedGenres : [];
  if (left.length < 2 || right.length < 2) {
    return 0;
  }
  const seedPairs = buildPairSet(right);
  if (!seedPairs.size) {
    return 0;
  }
  let hits = 0;
  let total = 0;
  for (let i = 0; i < left.length; i += 1) {
    for (let j = i + 1; j < left.length; j += 1) {
      const pair = genrePairKey(left[i], left[j]);
      if (!pair) {
        continue;
      }
      total += 1;
      if (seedPairs.has(pair)) {
        hits += 1;
      }
    }
  }
  return total ? hits / total : 0;
}

function buildPairSet(genres) {
  const pairs = new Set();
  const list = Array.isArray(genres) ? genres : [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const pair = genrePairKey(list[i], list[j]);
      if (pair) {
        pairs.add(pair);
      }
    }
  }
  return pairs;
}

/**
 * Primary interest key for a rated title — prefers a co-genre pair, else a
 * distinctive genre. V4.8: when a distinctive genre co-occurs with a tone-broad
 * companion (comedy/action), keep that multi-facet pair instead of collapsing
 * to genre:crime alone. Optional subgenres refine only-broad titles.
 * Does not hardcode title names.
 */
export function interestKeyFromGenres(genres, subgenres = []) {
  const list = Array.isArray(genres) ? genres.map(normalizeGenre).filter(Boolean) : [];
  if (!list.length) {
    return null;
  }
  // P0: sort so the same genre set always yields the same key regardless of
  // catalog array order (e.g. crime|thriller vs crime|mystery from reordering).
  const distinct = distinctiveGenres(list).slice().sort((left, right) => left.localeCompare(right));
  if (distinct.length >= 2) {
    const pair = genrePairKey(distinct[0], distinct[1]);
    if (pair) {
      return `pair:${pair}`;
    }
  }
  if (distinct.length === 1) {
    const toneBroad = list
      .filter((genre) => RELEVANCE_TONE_BROAD_GENRES.has(genre))
      .slice()
      .sort((left, right) => left.localeCompare(right))[0];
    if (toneBroad) {
      const pair = genrePairKey(distinct[0], toneBroad);
      if (pair) {
        return `pair:${pair}`;
      }
    }
    return `genre:${distinct[0]}`;
  }
  const thematicSubs = (Array.isArray(subgenres) ? subgenres : [])
    .map((value) => normalizeGenre(value))
    .filter((key) => key && !RELEVANCE_INCIDENTAL_SUBGENRES.has(key))
    .sort((left, right) => left.localeCompare(right));
  if (thematicSubs.length) {
    return `sub:${thematicSubs[0]}`;
  }
  const sortedAll = [...new Set(list)].sort((left, right) => left.localeCompare(right));
  return sortedAll.length ? `genre:${sortedAll[0]}` : null;
}

/**
 * Cluster positively rated titles into small interest groups by interest key.
 */
export function buildInterestClusters(seedRows, { minRating = 7, limit = 4 } = {}) {
  const groups = new Map();
  (Array.isArray(seedRows) ? seedRows : []).forEach((row) => {
    if (!row || Number(row.rating) < minRating || !row.genres?.length) {
      return;
    }
    const key = interestKeyFromGenres(row.genres, row.subgenres);
    if (!key) {
      return;
    }
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        seedIds: [],
        genres: new Set(),
        strength: 0,
        bestRating: 0,
      });
    }
    const group = groups.get(key);
    group.seedIds.push(row.id);
    row.genres.forEach((genre) => group.genres.add(genre));
    const weight = Math.max(0, Number(row.rating) - 5.5) * (Number(row.ratingConfidence) || 1);
    group.strength += weight;
    group.bestRating = Math.max(group.bestRating, Number(row.rating) || 0);
  });

  const ranked = [...groups.values()]
    .map((group) => ({
      key: group.key,
      seedIds: group.seedIds.slice(),
      genres: [...group.genres].sort((a, b) => a.localeCompare(b)),
      distinctive: distinctiveGenres([...group.genres])
        .slice()
        .sort((left, right) => left.localeCompare(right)),
      strength: group.strength,
      bestRating: group.bestRating,
    }))
    .sort((left, right) => {
      if (right.strength !== left.strength) {
        return right.strength - left.strength;
      }
      return left.key.localeCompare(right.key);
    });
  return diversifyClustersByTasteFamily(ranked, { limit: Math.max(0, limit) });
}

/**
 * Keep multiple interest families in the cluster budget.
 * Pass 1: strongest cluster per family. Pass 2: fill remaining seats (max 2/family).
 */
export function diversifyClustersByTasteFamily(clusters, { limit = 4, maxPerFamily = 2 } = {}) {
  const list = Array.isArray(clusters) ? clusters : [];
  const max = Math.max(0, Number(limit) || 0);
  const perFamilyCap = Math.max(1, Number(maxPerFamily) || 1);
  if (max <= 0 || !list.length) {
    return [];
  }
  const selected = [];
  const counts = new Map();
  const familyOf = (cluster) => (
    distinctiveTasteFamily(cluster?.genres || cluster?.distinctive || [])
    || cluster?.key
    || 'unknown'
  );

  list.forEach((cluster) => {
    if (selected.length >= max) {
      return;
    }
    const family = familyOf(cluster);
    if (counts.has(family)) {
      return;
    }
    counts.set(family, 1);
    selected.push(cluster);
  });

  list.forEach((cluster) => {
    if (selected.length >= max) {
      return;
    }
    if (selected.includes(cluster)) {
      return;
    }
    const family = familyOf(cluster);
    const used = counts.get(family) || 0;
    if (used >= perFamilyCap) {
      return;
    }
    counts.set(family, used + 1);
    selected.push(cluster);
  });

  return selected;
}

/**
 * Seed quality for retrieval: rating strength × confidence × distinctive richness.
 * Prefers trustworthy, distinctive titles over near-duplicate same-interest seeds.
 */
export function seedRetrievalQuality(row) {
  if (!row) {
    return 0;
  }
  const rating = Number(row.rating) || 0;
  const confidence = Number.isFinite(row.ratingConfidence) ? row.ratingConfidence : 1;
  const strength = Math.max(0, rating - 5.5) * confidence;
  const distinctiveCount = distinctiveGenres(row.genres || []).length;
  const rich = 1 + Math.min(2, distinctiveCount) * 0.12;
  return strength * rich;
}

/**
 * Diversify related/retrieval seeds across interest clusters, then fill by quality.
 * Within each cluster picks the highest retrieval-quality seed (not first by rating alone).
 */
export function selectDiversifiedSeeds(seedRows, {
  limit = 3,
  minRating = 7,
  clusters = null,
} = {}) {
  const rows = (Array.isArray(seedRows) ? seedRows : [])
    .filter((row) => row && Number(row.rating) >= minRating && row.genres?.length)
    .slice()
    .sort((left, right) => {
      const byQuality = seedRetrievalQuality(right) - seedRetrievalQuality(left);
      if (byQuality) {
        return byQuality;
      }
      if (right.rating !== left.rating) {
        return right.rating - left.rating;
      }
      return String(left.id).localeCompare(String(right.id));
    });
  const interestClusters = clusters || buildInterestClusters(rows, { minRating, limit: Math.max(limit, 4) });
  const picked = [];
  const seen = new Set();
  const pick = (row) => {
    if (!row || seen.has(row.id) || picked.length >= limit) {
      return;
    }
    seen.add(row.id);
    picked.push(row);
  };

  interestClusters.forEach((cluster) => {
    if (picked.length >= limit) {
      return;
    }
    const members = rows.filter((row) => cluster.seedIds.includes(row.id));
    pick(members[0] || null);
  });
  rows.forEach(pick);
  return picked;
}

function prepareSeedIndex(seed) {
  const genres = Array.isArray(seed?.genres) ? seed.genres.map(normalizeGenre).filter(Boolean) : [];
  const distinctive = distinctiveGenres(genres);
  const subgenres = Array.isArray(seed?.subgenres)
    ? seed.subgenres.map(normalizeGenre).filter((key) => key && !RELEVANCE_INCIDENTAL_SUBGENRES.has(key))
    : mediaSubgenres(seed?.media);
  const overviewTokensList = Array.isArray(seed?.overviewTokens)
    ? seed.overviewTokens
    : mediaOverviewTokens(seed?.media);
  return {
    id: seed.id,
    weight: Number(seed.weight) || 0,
    genres,
    distinctive,
    distinctiveSet: new Set(distinctive),
    genreSet: new Set(genres),
    subgenres,
    subgenreSet: new Set(subgenres),
    pairSet: buildPairSet(genres),
    overviewTokenSet: new Set(overviewTokensList),
    interestKey: seed.interestKey || interestKeyFromGenres(genres, subgenres),
  };
}

/**
 * Soften raw cluster strength for seat allocation (P0-04).
 * alpha=0.5 avoids equal round-robin (4:4 on 20:5) and avoids hard 80/20.
 */
export const RELEVANCE_SEED_STRENGTH_ALPHA = 0.5;

/** Missing thematic subgenres share one fallback facet (absence is not a penalty). */
const SEED_SUBGENRE_NONE = '__none__';

/**
 * Stable thematic subgenre facet for intra-cluster diversity.
 * Sorted join so tag order in metadata cannot change the facet.
 */
function seedSubgenreFacet(seed) {
  const subs = (Array.isArray(seed?.subgenres) ? seed.subgenres : [])
    .map((value) => normalizeGenre(value))
    .filter((key) => key && !RELEVANCE_INCIDENTAL_SUBGENRES.has(key));
  if (!subs.length) {
    return SEED_SUBGENRE_NONE;
  }
  return [...new Set(subs)].sort((left, right) => left.localeCompare(right)).join('|');
}

/**
 * Soft-weighted seat split across groups (interest keys or subgenre facets).
 * Guarantees one seat per group when capacity allows, then largest-remainder
 * on strength^alpha. Tie-breaks use group key — never member id.
 */
function allocateSoftGroupQuotas(groups, limit) {
  const rows = (Array.isArray(groups) ? groups : []).map((group) => ({
    ...group,
    quota: 0,
  }));
  if (!rows.length || limit <= 0) {
    return rows;
  }
  rows.sort((left, right) => {
    if (right.bestWeight !== left.bestWeight) {
      return right.bestWeight - left.bestWeight;
    }
    if (right.strength !== left.strength) {
      return right.strength - left.strength;
    }
    return String(left.key).localeCompare(String(right.key));
  });

  let remaining = limit;
  rows.forEach((row) => {
    if (remaining <= 0 || !row.size) {
      return;
    }
    row.quota = 1;
    remaining -= 1;
  });

  if (remaining > 0) {
    const active = rows.filter((row) => row.quota < row.size && row.soft > 0);
    const softTotal = active.reduce((sum, row) => sum + row.soft, 0);
    if (softTotal > 0 && active.length) {
      const shares = active.map((row) => {
        const room = row.size - row.quota;
        const ideal = remaining * (row.soft / softTotal);
        return { row, room, ideal, frac: ideal - Math.floor(ideal) };
      });
      shares.forEach((share) => {
        const add = Math.min(share.room, Math.floor(share.ideal));
        share.row.quota += add;
        remaining -= add;
        share.room -= add;
      });
      shares.sort((left, right) => {
        if (right.frac !== left.frac) {
          return right.frac - left.frac;
        }
        if (right.row.strength !== left.row.strength) {
          return right.row.strength - left.row.strength;
        }
        return String(left.row.key).localeCompare(String(right.row.key));
      });
      shares.forEach((share) => {
        if (remaining <= 0 || share.room <= 0) {
          return;
        }
        share.row.quota += 1;
        remaining -= 1;
        share.room -= 1;
      });
    }
  }
  return rows;
}

/**
 * Within one interestKey, keep meaningful subgenre facets under the seat budget.
 * Equal-weight mythology vs epic must not drop epic solely because of id order.
 */
function pickSeedsWithinInterest(members, quota) {
  const list = Array.isArray(members) ? members : [];
  const take = Math.min(Math.max(0, quota) || 0, list.length);
  if (take <= 0) {
    return [];
  }
  const byFacet = new Map();
  list.forEach((seed) => {
    const key = seedSubgenreFacet(seed);
    if (!byFacet.has(key)) {
      byFacet.set(key, []);
    }
    byFacet.get(key).push(seed);
  });
  // Single facet (or no thematic subs) → weight order only.
  if (byFacet.size <= 1) {
    return list.slice(0, take);
  }
  const facets = [...byFacet.entries()].map(([key, facetMembers]) => {
    const strength = facetMembers.reduce((sum, seed) => sum + (Number(seed.weight) || 0), 0);
    const bestWeight = Number(facetMembers[0]?.weight) || 0;
    return {
      key,
      members: facetMembers,
      size: facetMembers.length,
      strength,
      bestWeight,
      soft: strength > 0 ? strength ** RELEVANCE_SEED_STRENGTH_ALPHA : 0,
    };
  });
  const allocated = allocateSoftGroupQuotas(facets, take);
  const picked = [];
  const seen = new Set();
  allocated.forEach((facet) => {
    const n = Math.min(facet.quota, facet.members.length);
    for (let i = 0; i < n; i += 1) {
      const seed = facet.members[i];
      if (!seed || seen.has(seed.id) || picked.length >= take) {
        continue;
      }
      seen.add(seed.id);
      picked.push(seed);
    }
  });
  if (picked.length < take) {
    list.forEach((seed) => {
      if (picked.length >= take || seen.has(seed.id)) {
        return;
      }
      seen.add(seed.id);
      picked.push(seed);
    });
  }
  return picked;
}

/**
 * Bound prepared seeds while covering distinct interest keys (P0-01/04).
 * Keeps RELEVANCE_MAX_* limits. Guarantees each positive interest at least one
 * seat when possible, then allocates remaining seats by soft-weighted strength
 * (rating weight × evidence mass). Within an interest, subgenre facets are
 * diversified the same way so ID order alone cannot drop a unique facet.
 */
function selectBoundedInterestSeeds(preparedSeeds, limit) {
  const eligible = (Array.isArray(preparedSeeds) ? preparedSeeds : [])
    .filter((seed) => seed && seed.weight > 0 && seed.genres?.length);
  if (!eligible.length || limit <= 0) {
    return [];
  }
  const byWeight = eligible.slice().sort((left, right) => (
    (Number(right.weight) || 0) - (Number(left.weight) || 0)
    || seedSubgenreFacet(left).localeCompare(seedSubgenreFacet(right))
    || String(left.id).localeCompare(String(right.id))
  ));
  const byKey = new Map();
  byWeight.forEach((seed) => {
    const key = seed.interestKey || `id:${seed.id}`;
    if (!byKey.has(key)) {
      byKey.set(key, []);
    }
    byKey.get(key).push(seed);
  });
  const clusters = [...byKey.entries()].map(([key, members]) => {
    const strength = members.reduce((sum, seed) => sum + (Number(seed.weight) || 0), 0);
    const bestWeight = Number(members[0]?.weight) || 0;
    const soft = strength > 0
      ? strength ** RELEVANCE_SEED_STRENGTH_ALPHA
      : 0;
    return {
      key,
      members,
      size: members.length,
      strength,
      bestWeight,
      soft,
    };
  });

  const allocated = allocateSoftGroupQuotas(clusters, limit);
  const picked = [];
  const seen = new Set();
  allocated.forEach((cluster) => {
    const take = Math.min(cluster.quota, cluster.members.length);
    pickSeedsWithinInterest(cluster.members, take).forEach((seed) => {
      if (!seed || seen.has(seed.id) || picked.length >= limit) {
        return;
      }
      seen.add(seed.id);
      picked.push(seed);
    });
  });

  // Unused capacity → global weight order (facet before id for equal weights).
  if (picked.length < limit) {
    byWeight.forEach((seed) => {
      if (picked.length >= limit || seen.has(seed.id)) {
        return;
      }
      seen.add(seed.id);
      picked.push(seed);
    });
  }
  return picked;
}

/**
 * Precompute Set indexes for bounded positive/negative seeds (once per profile).
 * P0-01/04/05: positive and negative caps diversify across interestKey with
 * strength-weighted seats, and within each interest across thematic subgenre
 * facets — ID order alone must not drop a whole strong (dis)interest or a
 * unique subgenre facet. Limits stay RELEVANCE_MAX_POSITIVE/NEGATIVE_SEEDS.
 */
export function prepareSimilarityIndex(similaritySeeds) {
  const positiveRaw = Array.isArray(similaritySeeds?.positive) ? similaritySeeds.positive : [];
  const negativeRaw = Array.isArray(similaritySeeds?.negative) ? similaritySeeds.negative : [];
  const positivePrepared = positiveRaw
    .map(prepareSeedIndex)
    .filter((seed) => seed.weight > 0 && seed.genres.length);
  const negativePrepared = negativeRaw
    .map(prepareSeedIndex)
    .filter((seed) => seed.weight > 0 && seed.genres.length);
  const positive = selectBoundedInterestSeeds(positivePrepared, RELEVANCE_MAX_POSITIVE_SEEDS);
  const negative = selectBoundedInterestSeeds(negativePrepared, RELEVANCE_MAX_NEGATIVE_SEEDS);
  return { positive, negative };
}

function countToneBroadHits(candidateGenreSet, seedGenreSet) {
  let hits = 0;
  candidateGenreSet.forEach((genre) => {
    if (RELEVANCE_TONE_BROAD_GENRES.has(genre) && seedGenreSet.has(genre)) {
      hits += 1;
    }
  });
  return hits;
}

function genreSimilarityIndexed(candidateDistinctiveSet, candidateGenreSet, seed) {
  const fullSim = jaccardSets(candidateGenreSet, seed.genreSet);
  if (candidateDistinctiveSet.size && seed.distinctiveSet.size) {
    const distinctiveSim = jaccardSets(candidateDistinctiveSet, seed.distinctiveSet);
    let strongHits = 0;
    candidateDistinctiveSet.forEach((genre) => {
      if (seed.distinctiveSet.has(genre) && !RELEVANCE_MULTIFACET_WEAK_SPECIALTY.has(genre)) {
        strongHits += 1;
      }
    });
    // Strong specialty overlap (crime/fantasy/scifi/…) keeps full distinctive Jaccard.
    if (strongHits > 0) {
      return distinctiveSim;
    }
    // Weak co-tag-only overlap (thriller/adventure/mystery/…): do not let that
    // channel ignore shared tone-broad primaries (action/comedy). Otherwise every
    // thriller-tagged title saturates similarity while pure action looks unrelated.
    if (countToneBroadHits(candidateGenreSet, seed.genreSet) > 0) {
      return Math.min(1, Math.max(distinctiveSim * 0.42, fullSim * 0.62));
    }
    return distinctiveSim * 0.55;
  }
  // Candidate has no distinctive tags (pure action/comedy). Shared tone-broad
  // genre is the signal — the legacy 0.2× full Jaccard buried primary-taste hits
  // whenever seeds also carried weak co-tags like thriller.
  if (countToneBroadHits(candidateGenreSet, seed.genreSet) > 0) {
    return Math.min(1, Math.max(0.4, fullSim * 0.7));
  }
  return fullSim * 0.2;
}

function pairOverlapIndexed(candidatePairSet, seed) {
  if (!candidatePairSet.size || !seed.pairSet.size) {
    return 0;
  }
  let hits = 0;
  candidatePairSet.forEach((pair) => {
    if (seed.pairSet.has(pair)) {
      hits += 1;
    }
  });
  return hits / candidatePairSet.size;
}

/**
 * Phase-2 hook: cached semantic embeddings. Returns 0 until wired.
 */
export function optionalEmbeddingSimilarity(_candidateEmbedding, _seedEmbeddings) {
  return 0;
}

export function relatedNeighborCacheKey(mediaKind, traktId) {
  const kind = mediaKind === 'show' ? 'show' : 'movie';
  const id = String(traktId || '').trim();
  return id ? `${kind}:${id}` : null;
}

/** Store Discover-fetched related neighbors for later Watchlist reuse (TTL). */
export function rememberRelatedNeighbors(mediaKind, traktId, neighborIds) {
  const key = relatedNeighborCacheKey(mediaKind, traktId);
  if (!key) {
    return;
  }
  const ids = new Set();
  (neighborIds || []).forEach((value) => {
    const id = String(value || '').trim();
    if (id) {
      ids.add(id);
    }
  });
  relatedNeighborBySeed.set(key, { at: Date.now(), ids });
}

/** Union of cached related neighbors for a profile's diversified seeds. */
export function collectCachedRelatedNeighbors(profile) {
  const kind = profile?.mediaKind === 'show' ? 'show' : 'movie';
  const out = new Set();
  const now = Date.now();
  (profile?.topRatedSeeds || []).forEach((seed) => {
    const key = relatedNeighborCacheKey(kind, seed?.traktId);
    if (!key) {
      return;
    }
    const hit = relatedNeighborBySeed.get(key);
    if (!hit || now - hit.at > RELATED_NEIGHBOR_TTL_MS) {
      return;
    }
    hit.ids.forEach((id) => out.add(id));
  });
  return out;
}

export function clearRelatedNeighborCache() {
  relatedNeighborBySeed.clear();
}

/**
 * Max weighted similarity of a candidate to positive seeds, minus dislike evidence.
 * Uses profile.similarityIndex when present (precomputed Sets).
 */
export function scoreItemSimilarity(media, profile, {
  id = null,
  relatedNeighborIds = null,
  weights = null,
  candidateIndex = null,
} = {}) {
  const cfg = {
    genre: 0.6,
    pair: 0.3,
    // Overview token Jaccard is not semantic; default off unless caller opts in.
    overview: 0,
    related: 0.16,
    negative: 0.34,
    cap: 0.45,
    // Distinct positive subgenre coverage can break saturation ties without
    // increasing the unrestricted genre/related channel.
    containment: 0.20,
    containmentSecond: 0.30,
    ...(weights || {}),
  };
  const index = profile?.similarityIndex || prepareSimilarityIndex(profile?.similaritySeeds);
  const positive = index.positive || [];
  const negative = index.negative || [];
  const candidateId = id != null ? String(id) : String(media?.id || '');

  let genres;
  let distinctive;
  let tokens;
  let genreSet;
  let distinctiveSet;
  let pairSet;
  let tokenSet;
  let subgenres;
  let subgenreSet;
  if (candidateIndex) {
    genres = candidateIndex.genres;
    distinctive = candidateIndex.distinctive;
    tokens = candidateIndex.overviewTokens;
    genreSet = candidateIndex.genreSet;
    distinctiveSet = candidateIndex.distinctiveSet;
    pairSet = candidateIndex.pairSet;
    tokenSet = candidateIndex.overviewTokenSet;
    subgenres = candidateIndex.subgenres || [];
    subgenreSet = candidateIndex.subgenreSet || new Set(subgenres);
  } else {
    genres = mediaGenres(media);
    distinctive = distinctiveGenres(genres);
    tokens = mediaOverviewTokens(media);
    genreSet = new Set(genres);
    distinctiveSet = new Set(distinctive);
    pairSet = buildPairSet(genres);
    tokenSet = new Set(tokens);
    subgenres = mediaSubgenres(media);
    subgenreSet = new Set(subgenres);
  }

  let bestPositive = 0;
  let bestSeedId = null;
  let bestGenre = 0;
  let bestPair = 0;
  let bestOverview = 0;
  let bestSubgenre = 0;
  let usedSubgenreBlend = false;
  let bestEvidenceFactor = 1;
  // Track best per interest key so multi-interest users are not dominated by one seed family.
  const bestByInterest = new Map();
  let bestContainment = 0;
  let secondContainment = 0;

  for (let i = 0; i < positive.length; i += 1) {
    const seed = positive[i];
    if (!seed || seed.id === candidateId || seed.weight <= 0) {
      continue;
    }
    const g = genreSimilarityIndexed(distinctiveSet, genreSet, seed);
    const p = pairOverlapIndexed(pairSet, seed);
    const seedSubs = seed.subgenreSet || new Set();
    const bothHaveSub = subgenreSet.size > 0 && seedSubs.size > 0;
    const s = bothHaveSub ? jaccardSets(subgenreSet, seedSubs) : 0;
    if (bothHaveSub) {
      // Intersection count recovered from the already calculated Jaccard,
      // avoiding a second Set traversal per seed.
      const common = s > 0
        ? Math.round((s * (subgenreSet.size + seedSubs.size)) / (1 + s))
        : 0;
      // A single shared tag is insufficient; reward coverage of multiple
      // distinct traits in the same positively rated seed (all genres).
      if (common >= 2 && g >= 0.25) {
        const precision = common / subgenreSet.size;
        const recall = common / seedSubs.size;
        const f2 = (5.0 * precision * recall) / (4.0 * precision + recall);
        const evidence = f2 * seed.weight;
        if (evidence > bestContainment) {
          secondContainment = bestContainment;
          bestContainment = evidence;
        } else if (evidence > secondContainment) {
          secondContainment = evidence;
        }
      }
    }
    // Overview only when genre/pair evidence is partial — avoid double-counting strong genre hits.
    let o = 0;
    if (cfg.overview > 0 && tokenSet.size && seed.overviewTokenSet.size && g < 0.85) {
      o = jaccardSets(tokenSet, seed.overviewTokenSet);
    }
    // Missing subgenres → genre/pair weights (no penalty). Both present →
    // V4.7 evidence-aware blend: weak sub overlap reduces genre/pair trust.
    let thematic = thematicSimilarityScore(g, p, s, {
      bothHaveSub,
      genreWeight: cfg.genre,
      pairWeight: cfg.pair,
      blend: RELEVANCE_SUBGENRE_BLEND,
    });
    // V4.8: dampen specialty-only matches for multi-facet seeds (e.g. crime+comedy).
    const multiFacet = multiFacetEvidenceFactor(seed, genreSet, subgenreSet);
    // V4.9.6: anime↔live-action, historical↔modern-military, family-vs-warfare.
    // Cross-format / cross-era softens thematic trust; missing metadata stays neutral.
    const formatFactor = formatAlignmentFactor(seed, genreSet);
    const eraFactor = eraAlignmentFactor(seed, genreSet, subgenreSet);
    const audienceFactor = audienceAlignmentFactor(seed, genreSet, subgenreSet);
    thematic *= multiFacet * formatFactor * eraFactor * audienceFactor;
    const evidenceFactor = (bothHaveSub ? subgenreEvidenceFactor(s) : 1)
      * multiFacet * formatFactor * eraFactor * audienceFactor;
    // Profile-level subgenre focus is applied in preferenceProfile; keep seed
    // thematic path metadata-safe here.
    const combined = (thematic + o * cfg.overview) * seed.weight;
    const interest = seed.interestKey || 'default';
    const prev = bestByInterest.get(interest) || 0;
    if (combined > prev) {
      bestByInterest.set(interest, combined);
    }
    if (combined > bestPositive) {
      bestPositive = combined;
      bestSeedId = seed.id;
      bestGenre = g;
      bestPair = p;
      bestOverview = o;
      bestSubgenre = s;
      usedSubgenreBlend = bothHaveSub;
      bestEvidenceFactor = evidenceFactor;
    }
  }

  // Soft multi-interest credit: second-best distinct interest (not double full weight).
  const interestScores = [...bestByInterest.values()].sort((a, b) => b - a);
  if (interestScores.length > 1) {
    bestPositive = interestScores[0] + interestScores[1] * 0.35;
  }

  let bestNegative = 0;
  for (let i = 0; i < negative.length; i += 1) {
    const seed = negative[i];
    if (!seed || seed.id === candidateId || seed.weight <= 0) {
      continue;
    }
    const g = genreSimilarityIndexed(distinctiveSet, genreSet, seed);
    // Skip weak broad-only negative overlap — do not reject an entire genre from thin evidence.
    if (g < 0.25) {
      continue;
    }
    let o = 0;
    if (cfg.overview > 0 && tokenSet.size && seed.overviewTokenSet.size && g < 0.85) {
      o = jaccardSets(tokenSet, seed.overviewTokenSet);
    }
    const combined = (g * 0.85 + o * 0.15) * seed.weight;
    if (combined > bestNegative) {
      bestNegative = combined;
    }
  }

  let related = 0;
  if (relatedNeighborIds && candidateId) {
    const hit = relatedNeighborIds instanceof Set
      ? relatedNeighborIds.has(candidateId)
      : (Array.isArray(relatedNeighborIds) && relatedNeighborIds.includes(candidateId));
    if (hit) {
      // Soften when genre/pair already strongly match (anti double-count).
      related = bestGenre >= 0.75 ? 0.45 : 1;
    }
  }

  const relatedContribution = related * cfg.related;
  const negativeContribution = bestNegative * cfg.negative;
  const raw = bestPositive + relatedContribution - negativeContribution;
  const bounded = Math.max(-cfg.cap, Math.min(cfg.cap, raw));
  const corroboration = bestContainment
    + cfg.containmentSecond * secondContainment;
  // Preserve strong, multi-tag seed alignment the hard cap would erase.
  // Weak / unsaturated evidence receives half weight; missing tags get zero.
  const relevant = profile?.primaryRelevantGenres;
  const genreRelevant = !Array.isArray(relevant) || !relevant.length
    || relevant.some((genre) => genreSet.has(genre));
  const coverageResidual = genreRelevant
    ? cfg.containment * corroboration * (raw > cfg.cap ? 1 : 0.5)
      * (negativeContribution > 0 ? 0 : 1)
    : 0;
  const delta = bounded + coverageResidual;

  return {
    delta,
    raw,
    capped: Math.abs(raw) > cfg.cap + 1e-12,
    cap: cfg.cap,
    bestPositive,
    bestNegative,
    coverageResidual,
    related,
    relatedContribution,
    negativeContribution,
    bestSeedId,
    parts: {
      genre: bestGenre,
      pair: bestPair,
      overview: bestOverview,
      related,
      subgenre: bestSubgenre,
      usedSubgenreBlend,
      evidenceFactor: bestEvidenceFactor,
      // Distinctive-genre Jaccard vs best positive seed; pair overlap share.
      distinctiveGenre: bestGenre,
      genrePair: bestPair,
    },
    embedding: optionalEmbeddingSimilarity(null, null),
  };
}

/** Precompute candidate genre/token Sets once per ranking pass. */
export function prepareCandidateIndex(media) {
  const genres = mediaGenres(media);
  const distinctive = distinctiveGenres(genres);
  const subgenres = mediaSubgenres(media);
  const overviewTokensList = mediaOverviewTokens(media);
  return {
    genres,
    distinctive,
    subgenres,
    overviewTokens: overviewTokensList,
    genreSet: new Set(genres),
    distinctiveSet: new Set(distinctive),
    subgenreSet: new Set(subgenres),
    pairSet: buildPairSet(genres),
    overviewTokenSet: new Set(overviewTokensList),
  };
}
