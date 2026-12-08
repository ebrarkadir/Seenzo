/**
 * Local preference profile for Smart Watchlist + Discover ranking.
 * V4 Hybrid Relevance: V3.1 rating-first Bayesian affinity + weak signals, plus
 * multi-interest seed clusters and lightweight item-to-item similarity shared by
 * Watchlist For You and Discover. TV ratingConfidence unchanged from V3.1.
 * Episode ratings intentionally omitted.
 */

import { buildInterestClusters, distinctiveTasteFamily, hasHistoricalPeriodSignal, hasHistoricalWarfareFraming, hasModernMilitarySignal, mediaOverviewTokens, mediaSubgenres, multiFacetEvidenceFactor, prepareCandidateIndex, prepareSimilarityIndex, RELEVANCE_AUDIENCE_MISMATCH_FACTOR, RELEVANCE_BROAD_GENRES, RELEVANCE_INCIDENTAL_SUBGENRES, RELEVANCE_MULTIFACET_WEAK_SPECIALTY, selectDiversifiedSeeds, scoreItemSimilarity, subgenreEvidenceFactor, subgenreFocusFactor } from './itemSimilarity';
import { SEMANTIC_SCORE_WEIGHT, scoreSemanticAgainstSeeds } from './semanticRelevance';
import { deriveShowStatus, releasedEpisodes } from './status';

export const PREFERENCE_ENGINE_VERSION = 4.9;
/** Soft credit for positively learned Trakt subgenres (sparse → stronger prior). */
export const PREFERENCE_SUBGENRE_PRIOR_WEIGHT = 3;
export const PREFERENCE_SUBGENRE_BOOST = 0.16;
export const PREFERENCE_SUBGENRE_SPECIFICITY_SLOPE = 0.55;
/** Small independent-seed confirmation, not a second broad genre bonus. */
export const PREFERENCE_CORROBORATED_SUBGENRE_BOOST = 0.08;

/** V4.3 item-similarity blend on top of V3.1 preference score (bounded). */
export const RELEVANCE_V4_SIM_WEIGHT = 1;
export const RELEVANCE_V4_WEIGHTS = {
  genre: 0.6,
  pair: 0.3,
  overview: 0,
  related: 0.16,
  negative: 0.34,
  cap: 0.45,
};
/** Default max related-title seed fetches per Discover pool. */
export const RELEVANCE_RELATED_SEED_LIMIT = 3;
/** Extra related seed when the profile has 2+ distinct interest clusters. */
export const RELEVANCE_RELATED_SEED_LIMIT_MULTI = 4;
/** Soft boost for covering the user's top distinctive genres. */
export const PREFERENCE_DISTINCTIVE_COVERAGE_BOOST = 0.2;
/** Soft penalty when positives are only broad genres but user has distinctive tastes. */
export const PREFERENCE_BROAD_ONLY_PENALTY = 0.14;

/**
 * Related fetch budget: +1 only when clusters span different distinctive families
 * (e.g. crime vs fantasy), not near-duplicate crime|thriller + genre:crime.
 */
export function relatedSeedLimitForProfile(profile) {
  const clusters = Array.isArray(profile?.interestClusters) ? profile.interestClusters : [];
  const families = new Set();
  clusters.forEach((cluster) => {
    const family = distinctiveTasteFamily(cluster?.genres || cluster?.distinctive || []);
    if (family) {
      families.add(family);
      return;
    }
    const primary = (Array.isArray(cluster.distinctive) && cluster.distinctive[0])
      || (Array.isArray(cluster.genres)
        ? cluster.genres.find((genre) => !RELEVANCE_BROAD_GENRES.has(genre))
        : null);
    if (primary) {
      families.add(primary);
    }
  });
  return families.size >= 2 ? RELEVANCE_RELATED_SEED_LIMIT_MULTI : RELEVANCE_RELATED_SEED_LIMIT;
}

/**
 * Blend max vs mean of positive genre affinities.
 * Reduces multi-tag dilution without rewarding tag spam.
 */
export const PREFERENCE_POSITIVE_MAX_WEIGHT = 0.58;
export const PREFERENCE_POSITIVE_MEAN_WEIGHT = 0.42;
/** Extra credit when a candidate matches a distinct interest cluster. */
export const PREFERENCE_CLUSTER_MATCH_BOOST = 0.28;
/** Soft-discount learned pairs that include ultra-broad genres (drama/action/comedy). */
export const PREFERENCE_BROAD_PAIR_FACTOR = 0.55;
/**
 * Extra soft-broad tags for pool selection, pair discount, coverage checks, and
 * negative transfer — not for wiping adventure from item-similarity distinctive sets.
 * adventure: common across fantasy/sci-fi/action; must not drive genre-popular retrieval
 *            or satisfy "distinctive coverage" without the user's real focus (e.g. fantasy).
 * animation: format-wide; disliking one animated comedy must not blanket-hit fantasy anime.
 * `anime` remains a distinctive taste tag when present.
 */
export const PREFERENCE_SOFT_BROAD_GENRES = new Set([
  ...RELEVANCE_BROAD_GENRES,
  'adventure',
  'animation',
]);

export const PREFERENCE_RATING_NEUTRAL = 5.5;
/** Minimum rated titles (with usable genre metadata) for rating-supported ready. */
export const PREFERENCE_MIN_RATED_WITH_GENRES = 3;
/** Minimum unrated history titles (with genres) for lower-confidence ready. */
export const PREFERENCE_MIN_HISTORY_WITH_GENRES = 5;
/** Bayesian shrink toward neutral (0 contribution) affinity. */
export const PREFERENCE_PRIOR_WEIGHT = 2;
/** Small genre affinity bump from profile favorite shelf. */
export const PREFERENCE_FAVORITE_GENRE_BOOST = 0.25;
/** Tiny candidate boost when the watchlist item itself is a favorite. */
export const PREFERENCE_FAVORITE_CANDIDATE_BOOST = 0.1;
/**
 * Genres that appear on nearly every liked title get softer weight when scoring
 * alone (e.g. Drama), so rarer co-genres (Crime) can surface.
 */
export const PREFERENCE_SPECIFICITY_SLOPE = 0.45;
/** Extra score when a candidate shares a positively learned genre pair. */
export const PREFERENCE_PAIR_BOOST = 0.35;
/**
 * P0-03: soft-saturate stacked positive preference channels so confirmed taste
 * approaches a stable magnitude (count-free). Negatives are not saturated.
 * form: scale * (1 - exp(-value / scale))
 */
export const PREFERENCE_POSITIVE_SOFT_SCALE = 2.2;
/**
 * Cluster/coverage reuse genre affinity already in positiveBlend — keep a
 * residual share only (reduces multi-channel double counting).
 */
export const PREFERENCE_STACKED_CHANNEL_FACTOR = 0.55;
/** How strongly negative genre affinities pull a candidate down. */
export const PREFERENCE_NEGATIVE_WEIGHT = 0.55;
/** Pair affinity Bayesian prior (pairs are rarer than single genres). */
export const PREFERENCE_PAIR_PRIOR_WEIGHT = 1.5;

/**
 * Weak-signal calibration (same units as rating − neutral).
 * Rating 10 → +4.5; unrated max ≈ 0.20 × 4.5; watchlist ≈ 0.03 × 4.5.
 */
export const PREFERENCE_RATING_SIGNAL_WEIGHT = 1;
export const PREFERENCE_UNRATED_MAX_SIGNAL = 0.9;
export const PREFERENCE_WATCHLIST_SIGNAL = 0.135;
/** Half-confidence around this many watched released episodes (unrated weak interest). */
export const PREFERENCE_PROGRESS_EVIDENCE_PRIOR = 8;
/**
 * TV ratingConfidence floor — early explicit ratings stay strong (~0.72–1.0).
 * Movies always use confidence 1.
 */
export const PREFERENCE_RATING_CONFIDENCE_MIN = 0.72;
/** Saturating evidence prior for TV ratingConfidence (watched count). */
export const PREFERENCE_RATING_CONFIDENCE_EVIDENCE_PRIOR = 10;
/** Cap on sum of absolute weak genre shares before merge into affinity. */
export const PREFERENCE_WEAK_TOTAL_CAP = 1.2;
/** Cap on absolute weak bump per genre after scaling. */
export const PREFERENCE_WEAK_GENRE_CAP = 0.18;

export const PREFERENCE_CONFIDENCE_RATINGS = 'ratings';
export const PREFERENCE_CONFIDENCE_HISTORY = 'history';
export const PREFERENCE_CONFIDENCE_NONE = 'none';

export const WATCHLIST_SORT_TITLE = 'title';
export const WATCHLIST_SORT_FOR_YOU = 'forYou';
export const WATCHLIST_SORTS = [WATCHLIST_SORT_TITLE, WATCHLIST_SORT_FOR_YOU];

/**
 * Normalize genre tokens so Trakt labels and demo `genreKey` values can match.
 * Does not invent genres — empty/unknown input yields null.
 */
export function normalizeGenre(value) {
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

/**
 * Read unique normalized genres from media (`genres[]` and/or demo `genreKey`).
 */
export function mediaGenres(media) {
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

export function genrePairKey(left, right) {
  const a = normalizeGenre(left);
  const b = normalizeGenre(right);
  if (!a || !b || a === b) {
    return null;
  }
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function parseGenrePairKey(key) {
  if (typeof key !== 'string' || !key.includes('|')) {
    return null;
  }
  const [left, right] = key.split('|');
  if (!left || !right) {
    return null;
  }
  return [left, right];
}

/** Map normalized genre keys to Trakt filter/API slugs (verified public filter values). */
export function genreApiSlug(normalized) {
  const key = normalizeGenre(normalized);
  if (!key) {
    return null;
  }
  const mapped = {
    sciencefiction: 'science-fiction',
    scifi: 'science-fiction',
    sportingevent: 'sporting-event',
  };
  return mapped[key] || key;
}

/** Max distinctive genre-popular pages per Discover pool refresh. */
export const PREFERENCE_GENRE_POOL_LIMIT = 3;
/**
 * Co-tags below this fraction of primary positive mass are incidental — they must
 * not monopolize genre-popular retrieval or force distinctive-coverage penalties
 * (e.g. one comedy|crime seed must not make a comedy-primary profile retrieve
 * only crime or punish pure comedy candidates).
 */
export const PREFERENCE_PRIMARY_MASS_FLOOR = 0.35;
/**
 * Soft-broad plurality share of all positive genre mass. Frequent co-tags
 * (thriller on action seeds) must not outvote the primary soft-broad taste for
 * retrieval / coverage when it still leads the pack.
 */
export const PREFERENCE_SOFT_PRIMARY_SHARE = 0.42;
/**
 * How much stronger a broadly tagged primary needs to be than a companion
 * genre before treating the companion as a co-tag rather than a second taste.
 * Applies equally to all genres — no hand-maintained weak-co-tag allowlist.
 */
export const PREFERENCE_PRIMARY_SUPPORT_RATIO = 1.1;
export const PREFERENCE_SECONDARY_INDEPENDENCE_SHARE = 0.15;
export const PREFERENCE_SOFT_PRIMARY_UNIQUE_SHARE = 0.1;
/**
 * Strong specialty co-labeled on at least this fraction of soft-primary title
 * support counts as a dual interest (comedy|crime) without needing
 * companion-only seeds. Keep above ~0.5 so action|crime on half of an
 * action+thriller catalog does not fake a crime dual.
 */
export const PREFERENCE_CO_LABELED_DUAL_SHARE = 0.6;
/**
 * V4.9.8: when a genre also has positive affinity, genre-level negatives do not
 * pull distinctive candidates down. Item-similarity negative seeds still reject
 * MobLand-like near-neighbors without erasing Breaking Bad taste.
 */
export const PREFERENCE_DISTINCTIVE_NEGATIVE_SKIP_AFFINITY = 0.08;
/**
 * Soft format caution when anime/animation candidates ride a live-action
 * specialty (fantasy) without positive animated evidence. Absence ≠ dislike.
 */
export const PREFERENCE_ANIMATED_FORMAT_CAUTION = 0.55;

/**
 * Evidence mass for a positively learned genre: affinity × max(1, count).
 * Used to separate primary taste from incidental co-labels.
 */
export function positiveGenreEvidenceMass(genre, profile) {
  const key = normalizeGenre(genre);
  if (!key) {
    return 0;
  }
  const affinity = Number(profile?.genreAffinity?.[key]) || 0;
  if (!(affinity > 0)) {
    return 0;
  }
  const count = Number(profile?.genreCounts?.[key]) || 0;
  return affinity * Math.max(1, count);
}

function positiveGenreRows(profile) {
  const affinity = profile?.genreAffinity || {};
  return Object.keys(affinity)
    .map((genre) => {
      const key = normalizeGenre(genre);
      if (!key) {
        return null;
      }
      const mass = positiveGenreEvidenceMass(key, profile);
      if (!(mass > 0)) {
        return null;
      }
      return {
        genre: key,
        mass,
        count: Number(profile?.genreCounts?.[key]) || 0,
        softBroad: PREFERENCE_SOFT_BROAD_GENRES.has(key),
      };
    })
    .filter(Boolean)
    .sort((left, right) => {
      if (right.mass !== left.mass) {
        return right.mass - left.mass;
      }
      return left.genre.localeCompare(right.genre);
    });
}

/**
 * Soft-broad mass dwarfs distinctive co-tags (comedy mono with one crime label)
 * OR remains the plurality primary despite frequent weak co-tags (action seeds
 * that are also tagged thriller). Used to avoid distinctive-coverage penalties
 * and wrong genre-popular pages that punish the real primary taste.
 *
 * V4.9.7: weak multiface companions (thriller/mystery/adventure/…) do not break
 * "standalone" soft-primary evidence — action|thriller is still action-led.
 * Strong specialties co-labeled on most of the same titles (comedy|crime dual)
 * remain a second interest even without standalone companion-only seeds.
 * Truly independent thriller (or other) titles still block soft-dominance.
 */
export function softBroadTasteDominates(profile) {
  // Cached on buildPreferenceProfile — scoring calls this per candidate.
  if (profile && typeof profile.softBroadDominates === 'boolean') {
    return profile.softBroadDominates;
  }
  const rows = positiveGenreRows(profile);
  if (!rows.length) {
    return false;
  }
  const softPrimary = rows.find((row) => row.softBroad);
  if (!softPrimary) {
    return false;
  }
  let maxDist = 0;
  let sumDist = 0;
  rows.forEach((row) => {
    if (row.softBroad) {
      return;
    }
    maxDist = Math.max(maxDist, row.mass);
    sumDist += row.mass;
  });
  if (maxDist <= 0) {
    return true;
  }
  // Path A: soft mass dwarfs distinctives (incidental co-tag).
  // Multi-interest fantasy+war where action soft-mass is only ~2× fantasy must
  // NOT dominate via this path (keep coverage).
  // V4.9.8: after positive/negative affinity split, ubiquitous drama mass can
  // outvote fantasy+crime specialties — skip Path A when ≥2 distinctive
  // interest clusters already prove independent tastes.
  const clusterFamilies = new Set();
  (Array.isArray(profile?.interestClusters) ? profile.interestClusters : []).forEach((cluster) => {
    const family = distinctiveTasteFamily(cluster?.genres || cluster?.distinctive || []);
    if (family && !PREFERENCE_SOFT_BROAD_GENRES.has(family)) {
      clusterFamilies.add(family);
    }
  });
  if (
    clusterFamilies.size < 2
    && softPrimary.mass > Math.max(maxDist * 2.5, sumDist)
  ) {
    return true;
  }
  // Path B: the primary is supported by more positively rated titles than
  // any distinctive companion, and the companions are supported mostly on the
  // SAME titles. Independent positives indicate a genuine second interest.
  // This is an evidence test, not a title/franchise allowlist.
  const positiveSeeds = Array.isArray(profile?.similaritySeeds?.positive)
    ? profile.similaritySeeds.positive
    : [];
  if (!positiveSeeds.length) {
    return false;
  }
  const primary = softPrimary.genre;
  let primarySupport = 0;
  const companionSupport = new Map();
  const independentSupport = new Map();
  let standalonePrimarySupport = 0;
  positiveSeeds.forEach((seed) => {
    const genres = new Set((seed.genres || []).map(normalizeGenre).filter(Boolean));
    const weight = Math.max(0, Number(seed.weight) || 0);
    if (!(weight > 0)) {
      return;
    }
    const hasPrimary = genres.has(primary);
    if (hasPrimary) {
      primarySupport += weight;
    }
    const companions = [...genres].filter((genre) => (
      genre !== primary && !PREFERENCE_SOFT_BROAD_GENRES.has(genre)
    ));
    companions.forEach((genre) => {
      companionSupport.set(genre, (companionSupport.get(genre) || 0) + weight);
      if (!hasPrimary) {
        independentSupport.set(genre, (independentSupport.get(genre) || 0) + weight);
      }
    });
    // Weak multiface co-tags alone do not disqualify standalone soft-primary
    // evidence (action+thriller is still an action-led title).
    const strongCompanions = companions.filter(
      (genre) => !RELEVANCE_MULTIFACET_WEAK_SPECIALTY.has(genre)
    );
    if (hasPrimary && strongCompanions.length === 0) {
      standalonePrimarySupport += weight;
    }
  });
  if (!(primarySupport > 0)) {
    return false;
  }
  const maxCompanionSupport = Math.max(0, ...companionSupport.values());
  if (!(primarySupport > maxCompanionSupport * PREFERENCE_PRIMARY_SUPPORT_RATIO)) {
    return false;
  }
  // Independent rated evidence of a companion means that the profile actually
  // contains multiple interests. Preserve those distinct retrieval pages.
  for (const [genre, support] of companionSupport) {
    const independent = independentSupport.get(genre) || 0;
    if (support >= primarySupport * PREFERENCE_PRIMARY_MASS_FLOOR
        && independent >= primarySupport * PREFERENCE_SECONDARY_INDEPENDENCE_SHARE) {
      return false;
    }
    // Co-labeled dual: a strong specialty on most of the same titles as the
    // soft primary (comedy|crime) is a second interest even without
    // companion-only seeds. Weak multiface tags (thriller on action) never
    // qualify — they stay co-tags of the soft primary.
    if (
      !RELEVANCE_MULTIFACET_WEAK_SPECIALTY.has(genre)
      && support >= primarySupport * PREFERENCE_CO_LABELED_DUAL_SHARE
    ) {
      return false;
    }
  }
  // If the soft label ONLY appears as a companion of stronger, more specific
  // genres, its presence does not establish a standalone primary taste.
  // E.g. adventure on fantasy/family/scifi seeds, or action on fantasy+war.
  if (standalonePrimarySupport < primarySupport * PREFERENCE_SOFT_PRIMARY_UNIQUE_SHARE) {
    return false;
  }
  const totalMass = softPrimary.mass + sumDist;
  return softPrimary.mass > maxDist
    && totalMass > 0
    && (softPrimary.mass / totalMass) >= PREFERENCE_SOFT_PRIMARY_SHARE;
}

/**
 * Positive genres with enough mass to drive retrieval gates.
 * Soft-broad pages only when that taste dominates (or no distinctive exists).
 * Distinctives need mass >= soft-primary * floor so incidental co-tags drop.
 */
export function meaningfulPositiveGenres(profile) {
  const rows = positiveGenreRows(profile);
  if (!rows.length) {
    return [];
  }
  const softPrimary = rows.find((row) => row.softBroad) || null;
  const softMass = softPrimary?.mass || 0;
  const distRows = rows.filter((row) => !row.softBroad);
  const out = [];
  const seen = new Set();
  const push = (genre) => {
    if (!genre || seen.has(genre)) {
      return;
    }
    seen.add(genre);
    out.push(genre);
  };

  // Dominating soft-broad taste owns retrieval — co-tags that cleared the
  // mass floor still must not replace the primary genre page.
  if (softPrimary && softBroadTasteDominates(profile)) {
    push(softPrimary.genre);
    return out;
  }

  // V4.9.8: interest-cluster families stay meaningful even when ubiquitous
  // drama mass would fail the softMass floor (HotD+BB both tagged drama).
  const clusteredFamilies = new Set();
  (Array.isArray(profile?.interestClusters) ? profile.interestClusters : []).forEach((cluster) => {
    const family = distinctiveTasteFamily(cluster?.genres || cluster?.distinctive || []);
    if (family && !PREFERENCE_SOFT_BROAD_GENRES.has(family)) {
      clusteredFamilies.add(family);
    }
  });
  const strongDist = distRows.filter((row) => (
    clusteredFamilies.has(row.genre)
    || softMass <= 0
    || row.mass >= softMass * PREFERENCE_PRIMARY_MASS_FLOOR
  ));

  if (!strongDist.length) {
    // Mono soft-broad (comedy/action): expose that genre for retrieval.
    if (softPrimary) {
      push(softPrimary.genre);
    }
    return out;
  }

  strongDist.forEach((row) => push(row.genre));
  return out;
}

/**
 * Distinctives that drive coverage rewards / broad-only penalties.
 * Empty when soft-broad taste dominates (incidental co-tags must not punish
 * primary comedy/action).
 *
 * V4.9.3: do NOT use affinity-ranked topPositiveGenres (top-5). Loud co-tags
 * (thriller/crime) crowd that list and drop strong specialties (fantasy/
 * western) that interest clusters already proved — causing false broad-only
 * penalties and a 0.55 similarity damp on true specialty matches.
 * Prefer cluster taste-family heads, then mass-backed meaningful distinctives.
 */
export function meaningfulDistinctiveGenres(profile) {
  if (softBroadTasteDominates(profile)) {
    return [];
  }
  const ordered = [];
  const seen = new Set();
  const push = (genre) => {
    const key = normalizeGenre(genre);
    if (!key || seen.has(key) || PREFERENCE_SOFT_BROAD_GENRES.has(key)) {
      return;
    }
    if ((Number(profile?.genreAffinity?.[key]) || 0) <= 0) {
      return;
    }
    seen.add(key);
    ordered.push(key);
  };

  (Array.isArray(profile?.interestClusters) ? profile.interestClusters : []).forEach((cluster) => {
    const family = normalizeGenre(cluster?.tasteFamily)
      || distinctiveTasteFamily(cluster?.genres || cluster?.distinctive || []);
    push(family);
  });
  meaningfulPositiveGenres(profile).forEach((genre) => push(genre));

  // Collapse weak co-labels but keep independent taste-family heads.
  return collapseCoLabeledRetrievalGenres(ordered, profile).slice(0, 4);
}

/**
 * Retrieval-only: a widely supported broad label can merit a genre page
 * without becoming an exclusive ranking preference.
 *
 * A broad co-label shared by two independently supported distinctive tastes
 * is not enough (e.g. fantasy + war both also tagged action). Unlike ranking,
 * retrieval can spend one page on a repeatedly confirmed shared label.
 */
function coLabeledBroadRetrievalGenre(profile) {
  if (softBroadTasteDominates(profile)) {
    return null;
  }
  const rows = positiveGenreRows(profile);
  const primary = rows.find((row) => row.softBroad);
  if (!primary) {
    return null;
  }
  const positives = Array.isArray(profile?.similaritySeeds?.positive)
    ? profile.similaritySeeds.positive
    : [];
  if (positives.length < 4) {
    return null;
  }
  let totalSupport = 0;
  let primarySupport = 0;
  const companionSupport = new Map();
  positives.forEach((seed) => {
    const weight = Math.max(0, Number(seed.weight) || 0);
    if (!(weight > 0)) {
      return;
    }
    const genres = new Set((seed.genres || []).map(normalizeGenre).filter(Boolean));
    totalSupport += weight;
    if (!genres.has(primary.genre)) {
      return;
    }
    primarySupport += weight;
    genres.forEach((genre) => {
      if (genre !== primary.genre && !PREFERENCE_SOFT_BROAD_GENRES.has(genre)) {
        companionSupport.set(genre, (companionSupport.get(genre) || 0) + weight);
      }
    });
  });
  if (!(totalSupport > 0) || primarySupport < totalSupport * 0.8) {
    return null;
  }
  // A more specific genre confirmed on almost all the same titles is the
  // better retrieval page (fantasy with an incidental action label, etc.).
  if ([...companionSupport.values()].some((support) => (
    support >= primarySupport * 0.75
  ))) {
    return null;
  }
  // Two separately supported specific tastes retain their own retrieval pages.
  // One-off companions do not erase a genre present in most liked titles.
  const supportedCompanions = [...companionSupport.values()].filter((support) => (
    support >= primarySupport * 0.25
  )).length;
  return supportedCompanions >= 2 ? null : primary.genre;
}

/**
 * Retrieval-only rescue for a genuine second interest which Bayesian mass
 * filtering might omit because a common broad co-label dominates its count.
 * Require repeated positive evidence on titles NOT already represented by a
 * selected distinctive genre; overlapping incidental co-tags do not qualify.
 */
function independentDistinctiveRetrievalGenres(profile, selected) {
  if (!selected.length || softBroadTasteDominates(profile)) {
    return [];
  }
  const positiveSeeds = Array.isArray(profile?.similaritySeeds?.positive)
    ? profile.similaritySeeds.positive
    : [];
  if (positiveSeeds.length < 4) {
    return [];
  }
  const prepared = positiveSeeds.map((seed) => ({
    weight: Math.max(0, Number(seed.weight) || 0),
    genres: new Set((seed.genres || []).map(normalizeGenre).filter(Boolean)),
  }));
  const total = prepared.reduce((sum, seed) => sum + seed.weight, 0);
  if (!(total > 0)) {
    return [];
  }
  const selectedSet = new Set(selected);
  return positiveGenreRows(profile)
    .filter((row) => !row.softBroad && !selectedSet.has(row.genre))
    .filter((row) => {
      const independent = prepared.reduce((sum, seed) => (
        seed.genres.has(row.genre) && ![...selectedSet].some((g) => seed.genres.has(g))
          ? sum + seed.weight : sum
      ), 0);
      return independent >= total * 0.25;
    })
    .map((row) => row.genre);
}

/**
 * Collapse distinctive genres that mostly co-occur on the same positive seeds
 * into one retrieval family (highest-support representative). Prevents
 * crime+thriller+mystery from consuming every genre-popular page.
 */
export function collapseCoLabeledRetrievalGenres(genres, profile) {
  const list = (Array.isArray(genres) ? genres : [])
    .map((genre) => normalizeGenre(genre))
    .filter(Boolean);
  if (list.length <= 1) {
    return list;
  }
  const positives = Array.isArray(profile?.similaritySeeds?.positive)
    ? profile.similaritySeeds.positive
    : [];
  // V4.9.3: shared weak companions (thriller) must not absorb independent
  // cluster taste-family heads (horror/crime/western/fantasy).
  const protectedHeads = new Set();
  (Array.isArray(profile?.interestClusters) ? profile.interestClusters : []).forEach((cluster) => {
    const family = normalizeGenre(cluster?.tasteFamily)
      || distinctiveTasteFamily(cluster?.genres || cluster?.distinctive || []);
    if (
      family
      && list.includes(family)
      && !PREFERENCE_SOFT_BROAD_GENRES.has(family)
      && !RELEVANCE_MULTIFACET_WEAK_SPECIALTY.has(family)
    ) {
      protectedHeads.add(family);
    }
  });
  const supportOf = (genre) => positives.reduce((sum, seed) => {
    const weight = Math.max(0, Number(seed.weight) || 0);
    if (!(weight > 0)) {
      return sum;
    }
    const tags = new Set((seed.genres || []).map(normalizeGenre).filter(Boolean));
    return tags.has(genre) ? sum + weight : sum;
  }, 0);
  const jointOf = (left, right) => positives.reduce((sum, seed) => {
    const weight = Math.max(0, Number(seed.weight) || 0);
    if (!(weight > 0)) {
      return sum;
    }
    const tags = new Set((seed.genres || []).map(normalizeGenre).filter(Boolean));
    return tags.has(left) && tags.has(right) ? sum + weight : sum;
  }, 0);

  const ranked = list.slice().sort((left, right) => {
    const bySupport = supportOf(right) - supportOf(left);
    if (bySupport) {
      return bySupport;
    }
    const byMass = positiveGenreEvidenceMass(right, profile) - positiveGenreEvidenceMass(left, profile);
    if (byMass) {
      return byMass;
    }
    return left.localeCompare(right);
  });
  const dropped = new Set();
  ranked.forEach((genre) => {
    if (dropped.has(genre)) {
      return;
    }
    ranked.forEach((other) => {
      if (other === genre || dropped.has(other)) {
        return;
      }
      const otherSupport = supportOf(other);
      if (!(otherSupport > 0)) {
        return;
      }
      const joint = jointOf(genre, other);
      // Weaker tag is mostly a co-label of the stronger family head.
      if (joint >= otherSupport * 0.6 && supportOf(genre) >= otherSupport) {
        if (protectedHeads.has(other)) {
          return;
        }
        dropped.add(other);
      }
    });
  });
  return list.filter((genre) => !dropped.has(genre));
}

/**
 * Trakt genre-popular slugs for Discover expansion, independent from the
 * dominance decision used by ranking. Preserve distinctive families, include
 * independently supported second tastes, and grant a shared broad label a
 * slot only when it is strongly repeated without multiple competing families.
 */
export function preferenceGenrePoolSlugs(profile, { limit = PREFERENCE_GENRE_POOL_LIMIT } = {}) {
  const max = Number.isFinite(limit) ? Math.max(0, limit) : PREFERENCE_GENRE_POOL_LIMIT;
  const meaningful = meaningfulPositiveGenres(profile);
  const meaningfulSet = new Set(meaningful);
  const softPrimary = meaningful.filter((genre) => PREFERENCE_SOFT_BROAD_GENRES.has(genre));
  // Soft-broad-dominant profiles own retrieval — incidental cluster co-tags
  // (one crime sitcom) must not replace the comedy/action page.
  if (softBroadTasteDominates(profile)) {
    const slugs = [];
    const seen = new Set();
    softPrimary.forEach((genre) => {
      if (slugs.length >= max) {
        return;
      }
      const key = normalizeGenre(genre);
      if (!key || seen.has(key)) {
        return;
      }
      const slug = genreApiSlug(key);
      if (!slug) {
        return;
      }
      seen.add(key);
      slugs.push(slug);
    });
    return slugs;
  }
  // Cluster taste-family heads first (strength order). Soft-broad cluster tags
  // (adventure on fantasy seeds) must not jump ahead of the real specialty.
  // V4.9.3: family heads may enter even when Bayesian mass floor dropped them
  // from meaningful (western beside louder thriller co-tags) — cluster strength
  // already proved an independent interest. API limit stays unchanged.
  const fromClusters = [];
  const seenCluster = new Set();
  const pushCluster = (genre) => {
    const key = normalizeGenre(genre);
    if (
      !key
      || seenCluster.has(key)
      || PREFERENCE_SOFT_BROAD_GENRES.has(key)
      || RELEVANCE_MULTIFACET_WEAK_SPECIALTY.has(key)
    ) {
      return;
    }
    if ((Number(profile?.genreAffinity?.[key]) || 0) <= 0) {
      return;
    }
    seenCluster.add(key);
    fromClusters.push(key);
  };
  (Array.isArray(profile?.interestClusters) ? profile.interestClusters : []).forEach((cluster) => {
    const family = normalizeGenre(cluster?.tasteFamily)
      || distinctiveTasteFamily(cluster?.genres || cluster?.distinctive || []);
    pushCluster(family);
    (cluster.distinctive || []).forEach((genre) => {
      const key = normalizeGenre(genre);
      if (key && meaningfulSet.has(key)) {
        pushCluster(key);
      }
    });
  });
  const distinctiveRaw = meaningful.filter((genre) => !PREFERENCE_SOFT_BROAD_GENRES.has(genre));
  // One page per co-labeled family so crime/thriller/mystery cannot fill all 3 slots.
  // Preserve cluster-first ordering among survivors (stronger interest keys lead).
  const collapsedSet = new Set(collapseCoLabeledRetrievalGenres(
    [...fromClusters, ...distinctiveRaw],
    profile
  ));
  const fromClustersKept = fromClusters.filter((genre) => collapsedSet.has(genre));
  const distinctiveKept = distinctiveRaw.filter((genre) => (
    collapsedSet.has(genre) && !fromClustersKept.includes(genre)
  ));
  const distinctive = [...fromClustersKept, ...distinctiveKept];
  // Keep existing specialty pages first unless repeated co-labeled evidence
  // supports a broad primary; don't let a generic co-tag crowd independent
  // distinctive interests out of the three genre slots.
  const broadRetrieval = distinctive.length ? coLabeledBroadRetrievalGenre(profile) : null;
  const independent = independentDistinctiveRetrievalGenres(profile, distinctive);
  // V4.9.7: historical warfare — complement war with history inside the same
  // genre budget (no extra request beyond PREFERENCE_GENRE_POOL_LIMIT). Related
  // seeds already diversify by cluster; Trakt history popular fills period epics
  // that war-popular alone may miss (e.g. The Last Kingdom-class titles).
  const historicalComplement = [];
  if (
    profileWarInterestIsHistorical(profile)
    && (distinctive.includes('war') || distinctive.includes('history'))
  ) {
    if (!distinctive.includes('history') && !fromClustersKept.includes('history')) {
      historicalComplement.push('history');
    }
    if (!distinctive.includes('war') && !fromClustersKept.includes('war')) {
      historicalComplement.push('war');
    }
  }
  const ordered = distinctive.length
    ? [
      ...fromClustersKept,
      ...distinctiveKept,
      ...historicalComplement,
      ...independent,
      ...(broadRetrieval ? [broadRetrieval] : []),
    ]
    : [...softPrimary];
  const slugs = [];
  const seen = new Set();
  ordered.forEach((genre) => {
    if (slugs.length >= max) {
      return;
    }
    const key = normalizeGenre(genre);
    if (!key || seen.has(key)) {
      return;
    }
    const slug = genreApiSlug(key);
    if (!slug) {
      return;
    }
    seen.add(key);
    slugs.push(slug);
  });
  return slugs;
}

function clampMovieRating(rating) {
  if (rating == null || rating === '') {
    return null;
  }
  const value = Number(rating);
  if (!Number.isInteger(value) || value < 1 || value > 10) {
    return null;
  }
  return value;
}

function uniqueIds(values) {
  const seen = new Set();
  const out = [];
  (values || []).forEach((value) => {
    const id = String(value || '').trim();
    if (!id || seen.has(id)) {
      return;
    }
    seen.add(id);
    out.push(id);
  });
  return out;
}

function traktNumericId(mediaId, mediaKind) {
  const pattern = mediaKind === 'show' ? /^trakt-show-(\d+)$/ : /^trakt-movie-(\d+)$/;
  const match = pattern.exec(String(mediaId || ''));
  return match ? match[1] : null;
}

function mean(values) {
  if (!values.length) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function addWeakGenreShares(targetMap, genres, signal) {
  if (!genres.length || !signal) {
    return;
  }
  const share = signal / genres.length;
  genres.forEach((genre) => {
    targetMap.set(genre, (targetMap.get(genre) || 0) + share);
  });
}

function releasedWatchCounts(show, entry, today) {
  const released = releasedEpisodes(show, today);
  const watchedSet = new Set(entry?.watchedEpisodeIds || []);
  if (!released.length) {
    return { reliable: false, watched: 0, total: 0, ratio: null };
  }
  const watched = released.filter((episode) => watchedSet.has(episode.id)).length;
  const total = released.length;
  return {
    reliable: true,
    watched,
    total,
    ratio: watched / total,
  };
}

/**
 * Progress interest for one show using released episodes only.
 * Does not invent a denominator when released metadata is missing.
 *
 * interest = UNRATED_MAX * ratio * confidence
 * confidence = watched / (watched + PROGRESS_EVIDENCE_PRIOR)
 */
export function computeShowProgressInterest(show, entry, today) {
  const counts = releasedWatchCounts(show, entry, today);
  if (!counts.reliable) {
    return {
      reliable: false,
      watched: 0,
      total: 0,
      ratio: null,
      confidence: 0,
      interest: 0,
    };
  }
  const { watched, total, ratio } = counts;
  const confidence = watched / (watched + PREFERENCE_PROGRESS_EVIDENCE_PRIOR);
  const interest = PREFERENCE_UNRATED_MAX_SIGNAL * ratio * confidence;
  return {
    reliable: true,
    watched,
    total,
    ratio,
    confidence,
    interest,
  };
}

/**
 * TV ratingConfidence from released progress evidence.
 * confidence = MIN + (1 − MIN) × √(ratio × evidence)
 * Missing/unreliable episode metadata → confidence 1 (do not punish explicit rating).
 */
export function computeShowRatingConfidence(show, entry, today) {
  const counts = releasedWatchCounts(show, entry, today);
  if (!counts.reliable) {
    return {
      reliable: false,
      fallback: true,
      watched: 0,
      total: 0,
      ratio: null,
      evidence: 0,
      confidence: 1,
    };
  }
  const { watched, total, ratio } = counts;
  const evidence = watched / (watched + PREFERENCE_RATING_CONFIDENCE_EVIDENCE_PRIOR);
  const blend = Math.sqrt(Math.max(0, ratio) * Math.max(0, evidence));
  const confidence = PREFERENCE_RATING_CONFIDENCE_MIN
    + (1 - PREFERENCE_RATING_CONFIDENCE_MIN) * blend;
  return {
    reliable: true,
    fallback: false,
    watched,
    total,
    ratio,
    evidence,
    confidence,
  };
}

function collectRatedMedia(state, {
  mediaKind,
  resolveMovie,
  resolveShow,
  today,
}) {
  const rows = [];
  if (mediaKind === 'movie') {
    Object.entries(state?.movies || {}).forEach(([movieId, entry]) => {
      const rating = clampMovieRating(entry?.rating);
      if (rating == null) {
        return;
      }
      const media = typeof resolveMovie === 'function' ? resolveMovie(movieId) : null;
      rows.push({
        id: movieId,
        rating,
        media,
        genres: mediaGenres(media),
        subgenres: mediaSubgenres(media),
        ratingConfidence: 1,
        ratingConfidenceMeta: { fallback: false, reliable: true, mediaKind: 'movie' },
      });
    });
    return rows;
  }
  const showIds = new Set([
    ...Object.keys(state?.shows || {}),
    ...Object.keys(state?.showRatings || {}).filter((id) => state.showRatings[id] != null),
  ]);
  showIds.forEach((showId) => {
    const entry = state?.shows?.[showId] || {};
    const rating = clampMovieRating(entry?.rating ?? state?.showRatings?.[showId]);
    if (rating == null) {
      return;
    }
    const media = typeof resolveShow === 'function' ? resolveShow(showId) : null;
    const confidenceMeta = computeShowRatingConfidence(media, entry, today);
    rows.push({
      id: showId,
      rating,
      media,
      genres: mediaGenres(media),
      subgenres: mediaSubgenres(media),
      ratingConfidence: confidenceMeta.confidence,
      ratingConfidenceMeta: confidenceMeta,
      entry,
    });
  });
  return rows;
}

/**
 * Collect capped weak preference contributions (unrated history + plan/watchlist).
 * Rated titles never emit a weak contribution (no double count).
 */
export function collectWeakContributions(state, {
  mediaKind = 'movie',
  resolveMovie,
  resolveShow,
  today,
} = {}) {
  const kind = mediaKind === 'show' ? 'show' : 'movie';
  const contributions = [];

  if (kind === 'movie') {
    Object.entries(state?.movies || {}).forEach(([movieId, entry]) => {
      if (clampMovieRating(entry?.rating) != null) {
        return;
      }
      const media = typeof resolveMovie === 'function' ? resolveMovie(movieId) : null;
      const genres = mediaGenres(media);
      if (!genres.length) {
        return;
      }
      if (entry?.watched) {
        contributions.push({
          id: movieId,
          source: 'unrated_watched',
          genres,
          signal: PREFERENCE_UNRATED_MAX_SIGNAL,
        });
        return;
      }
      if (entry?.saved && !entry?.watched) {
        contributions.push({
          id: movieId,
          source: 'watchlist',
          genres,
          signal: PREFERENCE_WATCHLIST_SIGNAL,
        });
      }
    });
    return contributions;
  }

  Object.entries(state?.shows || {}).forEach(([showId, entry]) => {
    if (clampMovieRating(entry?.rating ?? state?.showRatings?.[showId]) != null) {
      return;
    }
    const media = typeof resolveShow === 'function' ? resolveShow(showId) : null;
    const genres = mediaGenres(media);
    if (!genres.length) {
      return;
    }
    const intent = entry?.intent || 'plan';
    if (intent === 'plan') {
      contributions.push({
        id: showId,
        source: 'watchlist',
        genres,
        signal: PREFERENCE_WATCHLIST_SIGNAL,
      });
      return;
    }
    if (intent === 'dropped') {
      return;
    }
    const progress = computeShowProgressInterest(media, entry, today);
    if (!progress.reliable || progress.interest <= 0) {
      return;
    }
    const status = deriveShowStatus(media, entry, today);
    contributions.push({
      id: showId,
      source: status === 'completed' || status === 'caughtUp' ? 'unrated_progress' : 'unrated_watching',
      genres,
      signal: progress.interest,
      progress,
    });
  });

  return contributions;
}

function applyWeakCap(weakSums) {
  const capped = new Map();
  let totalAbs = 0;
  weakSums.forEach((value) => {
    totalAbs += Math.abs(value);
  });
  const scale = totalAbs > PREFERENCE_WEAK_TOTAL_CAP && totalAbs > 0
    ? PREFERENCE_WEAK_TOTAL_CAP / totalAbs
    : 1;
  weakSums.forEach((value, genre) => {
    let next = value * scale;
    if (next > PREFERENCE_WEAK_GENRE_CAP) {
      next = PREFERENCE_WEAK_GENRE_CAP;
    } else if (next < -PREFERENCE_WEAK_GENRE_CAP) {
      next = -PREFERENCE_WEAK_GENRE_CAP;
    }
    if (next) {
      capped.set(genre, next);
    }
  });
  return { capped, scale };
}

/**
 * Build a reusable preference profile from movie or show ratings (not episodes),
 * plus capped weak unrated/watchlist interest (V3).
 */
export function buildPreferenceProfile(state, {
  mediaKind = 'movie',
  resolveMovie,
  resolveShow,
  favoriteMovieIds = [],
  favoriteShowIds = [],
  today,
} = {}) {
  const sums = new Map();
  const counts = new Map();
  const pairSums = new Map();
  const pairCounts = new Map();
  const kind = mediaKind === 'show' ? 'show' : 'movie';
  const ratedRows = collectRatedMedia(state, { mediaKind: kind, resolveMovie, resolveShow, today });
  let ratedCount = ratedRows.length;
  let ratedWithGenresCount = 0;

  // V4.9.8: split positive/negative genre evidence. Netting a single low rating
  // into the same Bayesian bucket as strong likes erased independent secondaries
  // (BB 8 + MobLand 2 → crime negative; HotD 10 + GoT 2 → fantasy ~0).
  const posSums = sums;
  const posCounts = counts;
  const negSums = new Map();
  const negCounts = new Map();
  const pairPosSums = pairSums;
  const pairPosCounts = pairCounts;
  const pairNegSums = new Map();
  const pairNegCounts = new Map();
  ratedRows.forEach((row) => {
    const genres = row.genres;
    if (!genres.length) {
      return;
    }
    ratedWithGenresCount += 1;
    const signal = (row.rating - PREFERENCE_RATING_NEUTRAL) * PREFERENCE_RATING_SIGNAL_WEIGHT * (Number(row.ratingConfidence) || 1);
    if (!(signal > 0) && !(signal < 0)) {
      return;
    }
    const share = signal / genres.length;
    const targetSums = signal > 0 ? posSums : negSums;
    const targetCounts = signal > 0 ? posCounts : negCounts;
    genres.forEach((genre) => {
      targetSums.set(genre, (targetSums.get(genre) || 0) + share);
      targetCounts.set(genre, (targetCounts.get(genre) || 0) + 1);
    });
    // Learn co-occurring pairs from the same rated title (positive and mild negative).
    const pairTargetSums = signal > 0 ? pairPosSums : pairNegSums;
    const pairTargetCounts = signal > 0 ? pairPosCounts : pairNegCounts;
    for (let i = 0; i < genres.length; i += 1) {
      for (let j = i + 1; j < genres.length; j += 1) {
        const pair = genrePairKey(genres[i], genres[j]);
        if (!pair) {
          continue;
        }
        // Pair gets the full title signal (not per-genre share) so combos stay distinctive.
        pairTargetSums.set(pair, (pairTargetSums.get(pair) || 0) + signal);
        pairTargetCounts.set(pair, (pairTargetCounts.get(pair) || 0) + 1);
      }
    }
  });

  const genreAffinity = {};
  const genreNegativeAffinity = {};
  const genreCounts = {};
  posCounts.forEach((count, genre) => {
    const sum = posSums.get(genre) || 0;
    genreAffinity[genre] = sum / (count + PREFERENCE_PRIOR_WEIGHT);
    genreCounts[genre] = count;
  });
  negCounts.forEach((count, genre) => {
    const sum = negSums.get(genre) || 0;
    genreNegativeAffinity[genre] = sum / (count + PREFERENCE_PRIOR_WEIGHT);
    // Count negatives in genreCounts for specificity / diagnostics without
    // letting them erase positive affinity mass.
    genreCounts[genre] = (genreCounts[genre] || 0) + count;
  });

  const pairAffinity = {};
  const pairNegativeAffinity = {};
  pairPosCounts.forEach((count, pair) => {
    const sum = pairPosSums.get(pair) || 0;
    pairAffinity[pair] = sum / (count + PREFERENCE_PAIR_PRIOR_WEIGHT);
  });
  pairNegCounts.forEach((count, pair) => {
    const sum = pairNegSums.get(pair) || 0;
    pairNegativeAffinity[pair] = sum / (count + PREFERENCE_PAIR_PRIOR_WEIGHT);
  });

  // Sparse Trakt subgenres: stronger Bayesian prior; missing never becomes a negative.
  const subSums = new Map();
  const subCounts = new Map();
  ratedRows.forEach((row) => {
    const subs = Array.isArray(row.subgenres) ? row.subgenres : [];
    if (!subs.length || !row.genres.length) {
      return;
    }
    const signal = (row.rating - PREFERENCE_RATING_NEUTRAL)
      * PREFERENCE_RATING_SIGNAL_WEIGHT
      * (Number(row.ratingConfidence) || 1);
    if (!(signal > 0)) {
      return;
    }
    const share = signal / subs.length;
    subs.forEach((sub) => {
      subSums.set(sub, (subSums.get(sub) || 0) + share);
      subCounts.set(sub, (subCounts.get(sub) || 0) + 1);
    });
  });
  const subgenreAffinity = {};
  const subgenreCounts = {};
  subCounts.forEach((count, sub) => {
    const sum = subSums.get(sub) || 0;
    subgenreAffinity[sub] = sum / (count + PREFERENCE_SUBGENRE_PRIOR_WEIGHT);
    subgenreCounts[sub] = count;
  });

  const favorites = uniqueIds(kind === 'movie' ? favoriteMovieIds : favoriteShowIds);
  favorites.forEach((mediaId) => {
    const media = kind === 'movie'
      ? (typeof resolveMovie === 'function' ? resolveMovie(mediaId) : null)
      : (typeof resolveShow === 'function' ? resolveShow(mediaId) : null);
    const genres = mediaGenres(media);
    genres.forEach((genre) => {
      genreAffinity[genre] = (genreAffinity[genre] || 0) + PREFERENCE_FAVORITE_GENRE_BOOST;
      genreCounts[genre] = (genreCounts[genre] || 0) + 1;
    });
    for (let i = 0; i < genres.length; i += 1) {
      for (let j = i + 1; j < genres.length; j += 1) {
        const pair = genrePairKey(genres[i], genres[j]);
        if (!pair) {
          continue;
        }
        pairAffinity[pair] = (pairAffinity[pair] || 0) + PREFERENCE_FAVORITE_GENRE_BOOST * 0.5;
      }
    }
  });

  const weakRaw = collectWeakContributions(state, {
    mediaKind: kind,
    resolveMovie,
    resolveShow,
    today,
  });
  const weakSums = new Map();
  const weakById = {};
  weakRaw.forEach((row) => {
    addWeakGenreShares(weakSums, row.genres, row.signal);
    const share = row.signal / row.genres.length;
    weakById[row.id] = {
      id: row.id,
      source: row.source,
      genres: row.genres.slice(),
      signal: row.signal,
      perGenre: share,
      progress: row.progress || null,
    };
  });
  const { capped: weakCapped, scale: weakScale } = applyWeakCap(weakSums);
  const weakGenreAffinity = {};
  weakCapped.forEach((value, genre) => {
    weakGenreAffinity[genre] = value;
    genreAffinity[genre] = (genreAffinity[genre] || 0) + value;
  });

  const historyWithGenresCount = weakRaw.filter((row) => (
    row.source === 'unrated_watched'
    || row.source === 'unrated_progress'
    || row.source === 'unrated_watching'
  )).length;

  const ratingsReady = ratedWithGenresCount >= PREFERENCE_MIN_RATED_WITH_GENRES;
  const historyReady = !ratingsReady
    && historyWithGenresCount >= PREFERENCE_MIN_HISTORY_WITH_GENRES;
  const genreKeys = Object.keys(genreAffinity).sort((a, b) => a.localeCompare(b));
  const ready = (ratingsReady || historyReady) && genreKeys.length > 0;

  let confidence = PREFERENCE_CONFIDENCE_NONE;
  if (ratingsReady) {
    confidence = PREFERENCE_CONFIDENCE_RATINGS;
  } else if (historyReady) {
    confidence = PREFERENCE_CONFIDENCE_HISTORY;
  }

  let reason = null;
  if (!ready) {
    if (ratedCount === 0 && historyWithGenresCount === 0) {
      reason = 'no_ratings';
    } else if (ratedWithGenresCount > 0 && ratedWithGenresCount < PREFERENCE_MIN_RATED_WITH_GENRES) {
      reason = 'insufficient_ratings';
    } else if (ratedCount >= PREFERENCE_MIN_RATED_WITH_GENRES && ratedWithGenresCount < PREFERENCE_MIN_RATED_WITH_GENRES) {
      reason = 'insufficient_genres';
    } else if (historyWithGenresCount > 0 && historyWithGenresCount < PREFERENCE_MIN_HISTORY_WITH_GENRES) {
      reason = 'insufficient_history';
    } else {
      reason = 'insufficient_ratings';
    }
  }

  // Top positive genres for controlled catalog expansion (Discover pools).
  // Keep enough headroom so drama-skip still leaves distinctive genres (crime/fantasy/…).
  const topPositiveGenres = genreKeys
    .filter((genre) => (genreAffinity[genre] || 0) > 0)
    .sort((left, right) => {
      const byScore = (genreAffinity[right] || 0) - (genreAffinity[left] || 0);
      if (byScore) {
        return byScore;
      }
      return left.localeCompare(right);
    })
    .slice(0, 5);

  const ratingConfidenceById = {};
  ratedRows.forEach((row) => {
    ratingConfidenceById[row.id] = {
      confidence: Number(row.ratingConfidence) || 1,
      ...(row.ratingConfidenceMeta || {}),
    };
  });

  // Keep enough headroom so drama-skip still leaves distinctive genres (crime/fantasy/…).
  // Multi-interest clusters from strongly liked titles (does not collapse tastes).
  const interestClusters = buildInterestClusters(
    ratedRows.filter((row) => row.genres.length),
    { minRating: 7, limit: 4 }
  );

  // Diversified seeds for related-item expansion — cover distinct interests first.
  const relatedLimit = relatedSeedLimitForProfile({ interestClusters });
  const diversifiedSeedRows = selectDiversifiedSeeds(
    ratedRows.filter((row) => row.genres.length),
    { limit: relatedLimit, minRating: 7, clusters: interestClusters }
  );
  const topRatedSeeds = diversifiedSeedRows.map((row) => ({
    id: row.id,
    rating: row.rating,
    traktId: row.media?.traktId || traktNumericId(row.id, kind) || null,
    interestKey: interestClusters.find((cluster) => cluster.seedIds.includes(row.id))?.key || null,
    subgenres: Array.isArray(row.subgenres) ? row.subgenres.slice() : [],
  }));

  // Snapshots for item-to-item similarity (Watchlist + Discover). No network.
  const similaritySeeds = {
    positive: ratedRows
      .filter((row) => row.genres.length && row.rating >= 7)
      .map((row) => ({
        id: row.id,
        rating: row.rating,
        weight: Math.max(0, (row.rating - PREFERENCE_RATING_NEUTRAL) / 4.5)
          * (Number(row.ratingConfidence) || 1),
        genres: row.genres.slice(),
        subgenres: Array.isArray(row.subgenres) ? row.subgenres.slice() : [],
        overviewTokens: mediaOverviewTokens(row.media),
        interestKey: interestClusters.find((cluster) => cluster.seedIds.includes(row.id))?.key
          || null,
      })),
    negative: ratedRows
      .filter((row) => row.genres.length && row.rating <= 4)
      .map((row) => ({
        id: row.id,
        rating: row.rating,
        weight: Math.max(0, (PREFERENCE_RATING_NEUTRAL - row.rating) / 4.5)
          * (Number(row.ratingConfidence) || 1),
        genres: row.genres.slice(),
        subgenres: Array.isArray(row.subgenres) ? row.subgenres.slice() : [],
        overviewTokens: mediaOverviewTokens(row.media),
      })),
  };
  const similarityIndex = prepareSimilarityIndex(similaritySeeds);

  const profile = {
    ready,
    reason,
    confidence,
    engineVersion: PREFERENCE_ENGINE_VERSION,
    mediaKind: kind,
    ratedMovieCount: kind === 'movie' ? ratedCount : 0,
    ratedShowCount: kind === 'show' ? ratedCount : 0,
    ratedWithGenresCount,
    historyWithGenresCount,
    ratingConfidenceById,
    genreAffinity,
    genreNegativeAffinity,
    genreCounts,
    pairAffinity,
    pairNegativeAffinity,
    subgenreAffinity,
    subgenreCounts,
    weakGenreAffinity,
    weakById,
    weakContributionCount: weakRaw.length,
    weakScale,
    topPositiveGenres,
    topRatedSeeds,
    interestClusters,
    similaritySeeds,
    similarityIndex,
    favoriteMovieIds: kind === 'movie' ? favorites : [],
    favoriteShowIds: kind === 'show' ? favorites : [],
  };
  // Compute after object exists so the helper does not short-circuit on cache.
  profile.softBroadDominates = softBroadTasteDominates(profile);
  // Stable genre evidence for saturation-aware similarity (computed once).
  profile.primaryRelevantGenres = meaningfulPositiveGenres(profile);
  return profile;
}

/**
 * Soften tags that dominate a mixed profile (e.g. drama on every title vs rarer
 * crime) without punishing repeated confirmation of the same taste.
 * P0 Fix 02: decay uses surplus over the next-most-common *positive* genre —
 * tied/mono-taste counts no longer drive affinity toward zero as N grows.
 */
export function genreSpecificityWeight(genre, profile) {
  const count = Number(profile?.genreCounts?.[genre]) || 0;
  if (count <= 1) {
    return 1;
  }
  const affinity = profile?.genreAffinity || {};
  const counts = profile?.genreCounts || {};
  const positiveCounts = [];
  Object.keys(counts).forEach((key) => {
    if ((Number(affinity[key]) || 0) > 0) {
      positiveCounts.push(Number(counts[key]) || 0);
    }
  });
  if (positiveCounts.length <= 1) {
    return 1;
  }
  positiveCounts.sort((left, right) => right - left);
  const second = positiveCounts[1] || positiveCounts[0];
  const surplus = Math.max(0, count - second);
  if (surplus <= 0) {
    return 1;
  }
  return 1 / (1 + surplus * PREFERENCE_SPECIFICITY_SLOPE);
}

/**
 * Preference-side evidence confidence for pair/cluster boosts (V4.7).
 * When the candidate has thematic subgenres, compare them to positive seeds
 * that support the rewarded genre pair (or any positive seed if pair unknown).
 * Missing candidate subgenres → 1. Seeds without subgenres are skipped.
 */
export function preferenceSubgenreEvidenceFactor(candidateSubgenres, profile, bestPairKey = null) {
  const subs = Array.isArray(candidateSubgenres) ? candidateSubgenres : [];
  if (!subs.length) {
    return 1;
  }
  const candidateSet = new Set(subs.map((value) => normalizeGenre(value)).filter(Boolean));
  if (!candidateSet.size) {
    return 1;
  }
  const positive = Array.isArray(profile?.similaritySeeds?.positive)
    ? profile.similaritySeeds.positive
    : [];
  const pairParts = bestPairKey ? parseGenrePairKey(bestPairKey) : null;
  let bestJaccard = 0;
  let compared = 0;
  positive.forEach((seed) => {
    const seedSubs = Array.isArray(seed?.subgenres)
      ? seed.subgenres.map((value) => normalizeGenre(value)).filter(Boolean)
      : [];
    if (!seedSubs.length) {
      return;
    }
    if (pairParts && pairParts.length === 2) {
      const seedGenres = new Set(
        (Array.isArray(seed.genres) ? seed.genres : [])
          .map((value) => normalizeGenre(value))
          .filter(Boolean)
      );
      if (!seedGenres.has(pairParts[0]) || !seedGenres.has(pairParts[1])) {
        return;
      }
    }
    compared += 1;
    let intersection = 0;
    seedSubs.forEach((sub) => {
      if (candidateSet.has(sub)) {
        intersection += 1;
      }
    });
    const union = candidateSet.size + seedSubs.length - intersection;
    const jaccard = union ? intersection / union : 0;
    if (jaccard > bestJaccard) {
      bestJaccard = jaccard;
    }
  });
  if (!compared) {
    return 1;
  }
  return subgenreEvidenceFactor(bestJaccard);
}

/**
 * Same relative-surplus rule as genreSpecificityWeight for Trakt subgenres.
 */
export function subgenreSpecificityWeight(subgenre, profile) {
  const count = Number(profile?.subgenreCounts?.[subgenre]) || 0;
  if (count <= 1) {
    return 1;
  }
  const affinity = profile?.subgenreAffinity || {};
  const counts = profile?.subgenreCounts || {};
  const positiveCounts = [];
  Object.keys(counts).forEach((key) => {
    if ((Number(affinity[key]) || 0) > 0) {
      positiveCounts.push(Number(counts[key]) || 0);
    }
  });
  if (positiveCounts.length <= 1) {
    return 1;
  }
  positiveCounts.sort((left, right) => right - left);
  const second = positiveCounts[1] || positiveCounts[0];
  const surplus = Math.max(0, count - second);
  if (surplus <= 0) {
    return 1;
  }
  return 1 / (1 + surplus * PREFERENCE_SUBGENRE_SPECIFICITY_SLOPE);
}

export function effectiveGenreAffinity(genre, profile, affinityMap = null) {
  const source = affinityMap || profile?.genreAffinity;
  const raw = Number(source?.[genre]) || 0;
  return raw * genreSpecificityWeight(genre, profile);
}

/**
 * Count-free diminishing returns for stacked positive preference evidence.
 * Small values ≈ identity; large multi-channel sums approach `scale`.
 */
export function softSaturatePositivePreference(value, scale = PREFERENCE_POSITIVE_SOFT_SCALE) {
  const raw = Number(value);
  const cap = Number(scale);
  if (!Number.isFinite(raw) || raw <= 0) {
    return raw;
  }
  if (!Number.isFinite(cap) || !(cap > 0)) {
    return raw;
  }
  return cap * (1 - Math.exp(-raw / cap));
}

/**
 * Affinity map for scoring one candidate: removes that candidate's own weak
 * contribution so watchlist/self interest cannot self-reinforce.
 */
export function scoringAffinityMap(profile, candidateId = null) {
  const base = { ...(profile?.genreAffinity || {}) };
  const id = candidateId != null ? String(candidateId) : '';
  const own = id && profile?.weakById ? profile.weakById[id] : null;
  if (!own?.genres?.length || !own.perGenre) {
    return base;
  }
  // Undo raw contribution, then undo the same weak-total scale applied at build time.
  const scale = Number(profile?.weakScale) > 0 ? Number(profile.weakScale) : 1;
  own.genres.forEach((genre) => {
    const undo = own.perGenre * scale;
    base[genre] = (Number(base[genre]) || 0) - undo;
  });
  return base;
}

/**
 * Positive seed rows with genre/subgenre Sets (similarityIndex preferred).
 */
function preferencePositiveSeedRows(profile) {
  if (profile?.similarityIndex?.positive?.length) {
    return profile.similarityIndex.positive;
  }
  return (Array.isArray(profile?.similaritySeeds?.positive)
    ? profile.similaritySeeds.positive
    : []
  ).map((seed) => ({
    ...seed,
    weight: Math.max(0, Number(seed?.weight) || 0),
    genreSet: new Set((seed?.genres || []).map(normalizeGenre).filter(Boolean)),
    subgenreSet: new Set((seed?.subgenres || []).map(normalizeGenre).filter(Boolean)),
  }));
}

/**
 * True when the profile's war/history positives are mostly period-historical.
 * Used so modern military titles do not inherit historical-warfare coverage.
 */
export function profileWarInterestIsHistorical(profile) {
  const seeds = preferencePositiveSeedRows(profile);
  let warMass = 0;
  let historicalWarMass = 0;
  seeds.forEach((seed) => {
    const weight = Math.max(0, Number(seed.weight) || 0);
    if (!(weight > 0)) {
      return;
    }
    const genres = seed.genreSet || new Set();
    const hasWar = genres.has('war') || genres.has('history');
    const period = hasHistoricalPeriodSignal(seed.subgenreSet);
    if (hasWar || period) {
      warMass += weight;
      if (period) {
        historicalWarMass += weight;
      }
    }
  });
  if (warMass > 0) {
    return historicalWarMass / warMass >= 0.45;
  }
  const subAff = profile?.subgenreAffinity || {};
  return ['historicaldrama', 'historicalepic', 'peplum', 'perioddrama']
    .some((key) => (Number(subAff[key]) || 0) > 0.2);
}

/**
 * Whether a candidate satisfies a distinctive specialty tag for coverage.
 * V4.9.6/7: war/history match via warfare-framed period evidence when the
 * profile's war taste is historical — not bare period drama, not family/
 * religious framing, not modern military. Modern-military profiles reject
 * period epics without military markers. Missing subgenres stay neutral.
 */
export function candidateMatchesDistinctiveSpecialty(genre, genreSet, subgenreSet, profile) {
  const key = normalizeGenre(genre);
  if (!key || !genreSet) {
    return false;
  }
  if (key !== 'war' && key !== 'history') {
    return genreSet.has(key);
  }
  const period = hasHistoricalPeriodSignal(subgenreSet);
  const historicalProfile = profileWarInterestIsHistorical(profile);
  if (historicalProfile) {
    if (genreSet.has('family')) {
      return false;
    }
    if (period && hasHistoricalWarfareFraming(genreSet, subgenreSet)) {
      return true;
    }
    // Metadata-safe: war/history genre with unknown subs may still be period.
    if (!subgenreSet?.size && (genreSet.has('war') || genreSet.has('history'))) {
      return true;
    }
    // Explicit non-period subs + war → modern military, not historical coverage.
    return false;
  }
  // Modern / non-historical war taste: require war/history genre; period epics
  // without modern-military markers are a different interest.
  if (!(genreSet.has('war') || genreSet.has('history'))) {
    return false;
  }
  if (period && subgenreSet?.size && !hasModernMilitarySignal(subgenreSet)) {
    return false;
  }
  return true;
}

/**
 * Soft caution for family/faith period drama under a historical-warfare profile.
 * Not a negative preference from missing family evidence on seeds.
 */
export function familyHistoricalVsWarfareFactor(genreSet, subgenreSet, profile) {
  if (!genreSet?.has('family')) {
    return 1;
  }
  if (!profileWarInterestIsHistorical(profile)) {
    return 1;
  }
  if (!hasHistoricalPeriodSignal(subgenreSet)) {
    return 1;
  }
  // Stronger than similarity-only audience dampen — family/faith period drama
  // must not sit in historical-warfare Top8 via soft-broad adventure|drama pairs.
  return Math.min(RELEVANCE_AUDIENCE_MISMATCH_FACTOR, 0.38);
}

/**
 * Soft cross-era caution on preference channels when a modern-military profile
 * meets a period epic (or the reverse with modern-military framing). Missing
 * candidate subgenres → 1 (metadata-safe).
 */
export function crossEraWarfarePreferenceFactor(genreSet, subgenreSet, profile) {
  if (!genreSet || !profile) {
    return 1;
  }
  const historicalProfile = profileWarInterestIsHistorical(profile);
  const period = hasHistoricalPeriodSignal(subgenreSet);
  const modernMarks = hasModernMilitarySignal(subgenreSet);
  if (historicalProfile) {
    if (modernMarks) {
      return RELEVANCE_AUDIENCE_MISMATCH_FACTOR;
    }
    return 1;
  }
  // Non-historical war taste facing period warfare without military markers.
  const hasWarTaste = (Number(profile?.genreAffinity?.war) || 0) > 0.12
    || (Number(profile?.genreAffinity?.history) || 0) > 0.12
    || (Array.isArray(profile?.interestClusters) && profile.interestClusters.some((c) => {
      const family = normalizeGenre(c?.tasteFamily) || '';
      return family === 'war' || family === 'history';
    }));
  if (!hasWarTaste) {
    return 1;
  }
  if (period && subgenreSet?.size && !modernMarks
    && hasHistoricalWarfareFraming(genreSet, subgenreSet)) {
    return RELEVANCE_AUDIENCE_MISMATCH_FACTOR;
  }
  return 1;
}

/**
 * Soft format caution for anime/animation candidates when the user has no
 * positive animated evidence. Not a dislike — only softens specialty/coverage
 * earned via live-action genre overlap (fantasy ≠ anime).
 * V4.9.8: covers animation as well as anime; stronger caution (was 0.72).
 */
export function animeLiveActionCoverageFactor(genreSet, profile) {
  if (!genreSet?.has('anime') && !genreSet?.has('animation')) {
    return 1;
  }
  const animeAff = Number(profile?.genreAffinity?.anime) || 0;
  const animationAff = Number(profile?.genreAffinity?.animation) || 0;
  if (animeAff > 0.12 || animationAff > 0.12) {
    return 1;
  }
  const seeds = preferencePositiveSeedRows(profile);
  let animeMass = 0;
  seeds.forEach((seed) => {
    const genres = seed.genreSet || new Set();
    if (genres.has('anime') || genres.has('animation')) {
      animeMass += Math.max(0, Number(seed.weight) || 0);
    }
  });
  if (animeMass >= 0.35) {
    return 1;
  }
  // Soft caution only — absence of anime ratings is not treated as a dislike.
  return PREFERENCE_ANIMATED_FORMAT_CAUTION;
}

/**
 * Preference relevance with explainable parts (same numeric score as before).
 * Does not change ranking math — only exposes component contributions for diagnostics.
 */
export function scoreCandidatePreferenceBreakdown(media, profile, {
  id = null,
  candidateIndex = null,
} = {}) {
  const empty = {
    score: 0,
    genres: [],
    subgenres: [],
    effectiveByGenre: {},
    positiveBlend: 0,
    negativeContribution: 0,
    bestPairKey: null,
    bestPairWeighted: 0,
    pairContribution: 0,
    subgenreContribution: 0,
    subgenreRecurrenceBonus: 0,
    bestSubgenre: null,
    clusterContribution: 0,
    coverageContribution: 0,
    broadOnlyPenalty: 0,
    favoriteBoost: 0,
  };
  if (!profile?.ready) {
    return empty;
  }
  const candidateId = id != null ? String(id) : String(media?.id || '');
  const affinityMap = scoringAffinityMap(profile, candidateId);
  const genres = candidateIndex?.genres || mediaGenres(media);
  let score = 0;
  let positiveBlend = 0;
  let negativeContribution = 0;
  let bestPairKey = null;
  let bestPairWeighted = 0;
  let pairContribution = 0;
  let subgenreContribution = 0;
  let subgenreRecurrenceBonus = 0;
  let bestSubgenre = null;
  let clusterContribution = 0;
  let coverageContribution = 0;
  let broadOnlyPenalty = 0;
  let favoriteBoost = 0;
  let evidenceFactor = 1;
  let multiFacetFactor = 1;
  let focusFactor = 1;
  const effectiveByGenre = {};
  const subgenres = candidateIndex?.subgenres || mediaSubgenres(media);
  const genreSet = candidateIndex?.genreSet || new Set(genres);
  const subgenreSet = candidateIndex?.subgenreSet || new Set(subgenres);
  // V4.9.6/7: soft anime↔live-action and family-period↔warfare caution
  // (not negative preferences from missing evidence).
  const animeFormatFactor = animeLiveActionCoverageFactor(genreSet, profile);
  const familyWarfareFactor = familyHistoricalVsWarfareFactor(genreSet, subgenreSet, profile);
  const crossEraFactor = crossEraWarfarePreferenceFactor(genreSet, subgenreSet, profile);
  const specialtyFormatFactor = animeFormatFactor * familyWarfareFactor * crossEraFactor;
  // V4.9: concentrated subgenre focus agreement (missing candidate subs → 1;
  // strong distinctive genre hits use a soft floor when sub lexicons differ).
  focusFactor = subgenreFocusFactor(profile, subgenres, genres);
  // V4.8: among genre-overlapping positive seeds, keep the best multi-facet
  // confidence (pure specialty seeds can still fully endorse; comedy+crime-only
  // profiles dampen specialty-only candidates).
  const positiveSeeds = Array.isArray(profile?.similarityIndex?.positive)
    ? profile.similarityIndex.positive
    : [];
  if (positiveSeeds.length && genreSet.size) {
    let bestFacet = null;
    positiveSeeds.forEach((seed) => {
      const seedGenres = seed.genreSet || new Set();
      let shares = false;
      seedGenres.forEach((genre) => {
        if (genreSet.has(genre)) {
          shares = true;
        }
      });
      if (!shares) {
        return;
      }
      const factor = multiFacetEvidenceFactor(seed, genreSet, subgenreSet);
      if (bestFacet == null || factor > bestFacet) {
        bestFacet = factor;
      }
    });
    if (bestFacet != null) {
      multiFacetFactor = bestFacet;
    }
  }
  if (genres.length) {
    const effective = genres.map((genre) => effectiveGenreAffinity(genre, profile, affinityMap));
    genres.forEach((genre, index) => {
      effectiveByGenre[genre] = Number(Number(effective[index]).toFixed(6));
    });
    // V4.9: when a candidate's only positive hits are soft-broad
    // (drama/action/comedy/adventure/animation), discount them so adventure-only
    // fantasy cannot dominate a family profile. If the candidate also matches a
    // distinctive positive (crime/scifi/family/…), keep full soft-broad credit —
    // otherwise comedy+crime titles are unfairly weakened vs pure crime.
    // Skip the soft-only discount when soft-broad taste dominates — pure
    // action/comedy candidates are the intended match for those profiles.
    const discountSoftBroad = !(typeof globalThis !== 'undefined'
      && globalThis.__SEENZO_DISABLE_SOFT_BROAD_POSITIVE__);
    const softPrimaryDominates = softBroadTasteDominates(profile);
    let hasDistinctivePositive = false;
    genres.forEach((genre, index) => {
      if (effective[index] > 0 && !PREFERENCE_SOFT_BROAD_GENRES.has(genre)) {
        hasDistinctivePositive = true;
      }
    });
    const positiveWeighted = [];
    genres.forEach((genre, index) => {
      const value = effective[index];
      if (!(value > 0)) {
        return;
      }
      const softOnly = discountSoftBroad
        && !softPrimaryDominates
        && PREFERENCE_SOFT_BROAD_GENRES.has(genre)
        && !hasDistinctivePositive;
      positiveWeighted.push(softOnly ? value * PREFERENCE_BROAD_PAIR_FACTOR : value);
    });
    // Zero-affinity filler genres are ignored; positives blend max+mean.
    if (positiveWeighted.length) {
      const maxPositive = Math.max(...positiveWeighted);
      positiveBlend = (maxPositive * PREFERENCE_POSITIVE_MAX_WEIGHT
        + mean(positiveWeighted) * PREFERENCE_POSITIVE_MEAN_WEIGHT)
        * multiFacetFactor
        * focusFactor;
      // V4.9.8: format caution also softens the positive blend so anime/animation
      // cannot fully inherit live-action fantasy affinity (absence ≠ dislike).
      if (animeFormatFactor < 1) {
        const damp = positiveBlend * (1 - animeFormatFactor);
        positiveBlend -= damp;
      }
      // Family-period vs warfare also softens the soft-broad blend so religious
      // historical drama cannot ride adventure|drama pairs into warfare Top8.
      if (familyWarfareFactor < 1) {
        const damp = positiveBlend * (1 - familyWarfareFactor);
        positiveBlend -= damp;
      }
      score += positiveBlend;
    }
    // Soft-broad negatives (e.g. animation from one disliked comedy) transfer weakly.
    // V4.9.8: negatives live in genreNegativeAffinity so one MobLand 2 cannot
    // flip crime affinity negative; distinctive genres with positive likes skip
    // genre-level negative pull (item-similarity negatives stay content-specific).
    // Soft-broad co-tag negatives (drama on Vikings/VQ) also skip when the
    // candidate already hits a liked distinctive specialty — otherwise every
    // crime|drama title inherits an unrelated drama tax.
    const softNegatives = [];
    const negMap = profile.genreNegativeAffinity || {};
    const hitsDistinctivePositive = genres.some((genre) => (
      !PREFERENCE_SOFT_BROAD_GENRES.has(genre)
      && (Number(affinityMap?.[genre] ?? profile.genreAffinity?.[genre]) || 0)
        >= PREFERENCE_DISTINCTIVE_NEGATIVE_SKIP_AFFINITY
    ));
    genres.forEach((genre, index) => {
      const legacyNeg = effective[index] < 0 ? effective[index] : 0;
      const splitNeg = Number(negMap[genre]) || 0;
      const value = legacyNeg < 0 ? legacyNeg : splitNeg;
      if (!(value < 0)) {
        return;
      }
      const positiveAff = Number(affinityMap?.[genre] ?? profile.genreAffinity?.[genre]) || 0;
      if (
        !PREFERENCE_SOFT_BROAD_GENRES.has(genre)
        && positiveAff >= PREFERENCE_DISTINCTIVE_NEGATIVE_SKIP_AFFINITY
      ) {
        return;
      }
      if (PREFERENCE_SOFT_BROAD_GENRES.has(genre) && hitsDistinctivePositive) {
        return;
      }
      softNegatives.push(
        PREFERENCE_SOFT_BROAD_GENRES.has(genre) ? value * PREFERENCE_BROAD_PAIR_FACTOR : value
      );
    });
    if (softNegatives.length) {
      negativeContribution = mean(softNegatives) * PREFERENCE_NEGATIVE_WEIGHT;
      score += negativeContribution;
    }

    for (let i = 0; i < genres.length; i += 1) {
      for (let j = i + 1; j < genres.length; j += 1) {
        const pair = genrePairKey(genres[i], genres[j]);
        if (!pair) {
          continue;
        }
        const pairScore = Number(profile.pairAffinity?.[pair]) || 0;
        if (pairScore <= 0) {
          continue;
        }
        const parts = parseGenrePairKey(pair) || [];
        let broadFactor = 1;
        parts.forEach((genre) => {
          // Pairs: only ultra-broad drama/action/comedy — keep adventure|fantasy
          // (and similar) strong for multi-interest fantasy users.
          if (RELEVANCE_BROAD_GENRES.has(genre)) {
            broadFactor *= PREFERENCE_BROAD_PAIR_FACTOR;
          }
        });
        const weighted = pairScore * broadFactor;
        if (weighted > bestPairWeighted) {
          bestPairWeighted = weighted;
          bestPairKey = pair;
        }
      }
    }
    // Learn from repeated subgenre evidence without letting one-off tags stack.
    // The strongest tag keeps its existing credit. A SECOND distinct tag earns
    // a small extra credit only when both traits recur on 2+ positively rated
    // titles. A disliked combination cannot acquire this bonus.
    if (subgenres.length && profile.subgenreAffinity) {
      let bestSub = 0;
      let bestSubKey = null;
      let repeatedBest = 0;
      let repeatedBestKey = null;
      let repeatedSecond = 0;
      let repeatedSecondKey = null;
      subgenres.forEach((sub) => {
        const raw = Number(profile.subgenreAffinity[sub]) || 0;
        if (!(raw > 0)) return;
        const weighted = raw * subgenreSpecificityWeight(sub, profile);
        if (weighted > bestSub) {
          bestSub = weighted;
          bestSubKey = sub;
        }
        if ((Number(profile.subgenreCounts?.[sub]) || 0) >= 2) {
          if (weighted > repeatedBest) {
            repeatedSecond = repeatedBest;
            repeatedSecondKey = repeatedBestKey;
            repeatedBest = weighted;
            repeatedBestKey = sub;
          } else if (weighted > repeatedSecond) {
            repeatedSecond = weighted;
            repeatedSecondKey = sub;
          }
        }
      });
      if (bestSub > 0) {
        const reliableBest = bestSubKey === repeatedBestKey;
        const secondKey = reliableBest ? repeatedSecondKey : null;
        const secondStrength = reliableBest ? repeatedSecond : 0;
        const pairMatchesGenre = (seed) => seed.genreSet
          && [...seed.genreSet].some((genre) => genreSet.has(genre));
        // A cross-genre accidental tag match is not a taste confirmation.
        const supportedPair = secondKey && (profile.similarityIndex?.positive || [])
          .some((seed) => seed.subgenreSet?.has(bestSubKey)
            && seed.subgenreSet?.has(secondKey) && pairMatchesGenre(seed));
        const dislikedPair = secondKey && (profile.similarityIndex?.negative || [])
          .some((seed) => seed.subgenreSet?.has(bestSubKey)
            && seed.subgenreSet?.has(secondKey) && pairMatchesGenre(seed));
        const bonus = supportedPair && !dislikedPair ? 0.10 * secondStrength : 0;
        subgenreRecurrenceBonus = bonus * PREFERENCE_SUBGENRE_BOOST;
        subgenreContribution = bestSub * PREFERENCE_SUBGENRE_BOOST
          + subgenreRecurrenceBonus;
        bestSubgenre = bestSubKey;
        score += subgenreContribution;
      }
    }

    // V4.7: dampen pair/cluster boosts when candidate has subgenres but weak
    // overlap with seeds that support the rewarded genre pair.
    // V4.8: multi-facet tone confidence. V4.9: subgenre focus agreement.
    evidenceFactor = preferenceSubgenreEvidenceFactor(subgenres, profile, bestPairKey)
      * multiFacetFactor
      * focusFactor;

    if (bestPairWeighted > 0) {
      pairContribution = bestPairWeighted * PREFERENCE_PAIR_BOOST * evidenceFactor * specialtyFormatFactor;
      score += pairContribution;
    }

    // Multi-interest: coverage-weighted cluster match (partial tag hits count less).
    const clusters = Array.isArray(profile.interestClusters) ? profile.interestClusters : [];
    if (clusters.length) {
      const clusterScores = [];
      clusters.forEach((cluster) => {
        let focus = Array.isArray(cluster.distinctive) && cluster.distinctive.length
          ? cluster.distinctive.slice()
          : (cluster.genres || []).filter((genre) => !RELEVANCE_BROAD_GENRES.has(genre));
        // Soft-broad-only clusters (comedy sitcoms): use soft-broad genres as
        // focus so pure-comedy candidates still receive cluster credit. Keep
        // this behind softBroadTasteDominates so multi-interest fantasy+war
        // profiles do not get noisy drama/action cluster matches.
        if (!focus.length && Array.isArray(cluster.genres) && cluster.genres.length
          && softBroadTasteDominates(profile)) {
          focus = cluster.genres.filter((genre) => PREFERENCE_SOFT_BROAD_GENRES.has(genre));
        }
        if (!focus.length) {
          return;
        }
        const matched = focus.filter((genre) => (
          candidateMatchesDistinctiveSpecialty(genre, genreSet, subgenreSet, profile)
        ));
        if (!matched.length) {
          return;
        }
        const coverage = matched.length / focus.length;
        const hitAffinity = mean(matched
          .map((genre) => effectiveGenreAffinity(genre, profile, affinityMap))
          .filter((value) => value > 0));
        if (hitAffinity > 0) {
          clusterScores.push({
            score: hitAffinity * coverage,
            family: distinctiveTasteFamily(cluster.genres || focus) || cluster.key || matched[0],
          });
        }
      });
      clusterScores.sort((left, right) => right.score - left.score);
      if (clusterScores.length) {
        // Primary cluster full credit; second share only from a different taste family
        // so crime|thriller + crime|mystery do not double-pay as "multi-interest".
        const primary = clusterScores[0];
        const secondary = clusterScores.find((row) => row.family !== primary.family) || null;
        const multi = primary.score + (secondary ? secondary.score * 0.4 : 0);
        clusterContribution = multi * PREFERENCE_CLUSTER_MATCH_BOOST * evidenceFactor * specialtyFormatFactor;
        score += clusterContribution;
      }
    }

    // Distinctive coverage uses *meaningful* non-soft-broad positives only.
    // Incidental co-tags (one crime label on a comedy-primary profile) must not
    // punish candidates that match the dominant soft-broad taste.
    // V4.9.3: evaluate the full specialty set (cluster families included). A
    // fantasy/western hit must not be treated as broad-only because louder
    // crime/thriller tags filled an affinity top-3 list.
    const topDistinctive = meaningfulDistinctiveGenres(profile);
    if (topDistinctive.length) {
      const matchedDistinctive = topDistinctive.filter((genre) => (
        candidateMatchesDistinctiveSpecialty(genre, genreSet, subgenreSet, profile)
      ));
      if (matchedDistinctive.length) {
        // V4.9.3: a clean hit on any strong specialty family earns full coverage
        // credit for that hit. Unrelated other families (fantasy beside crime)
        // must not dilute Sons-of-Anarchy-style mono-specialty matches; affinity
        // strength already differentiates fantasy vs crime via hitMean.
        // V4.9.6/7: anime / family-period soft-caution on specialty coverage.
        const coverage = 1 * specialtyFormatFactor;
        const hitMean = mean(matchedDistinctive
          .map((genre) => effectiveGenreAffinity(genre, profile, affinityMap))
          .filter((value) => value > 0));
        if (hitMean > 0) {
          coverageContribution = hitMean * coverage * PREFERENCE_DISTINCTIVE_COVERAGE_BOOST * focusFactor;
          score += coverageContribution;
        }
      } else if (positiveWeighted.length) {
        broadOnlyPenalty = PREFERENCE_BROAD_ONLY_PENALTY;
        score -= broadOnlyPenalty;
        // Soft-broad-only hits must not outrank meaningful distinctive matches
        // via incidental subgenre overlap (e.g. sitcom on adult animation when
        // the user's meaningful distinctive taste is family).
        if (subgenreContribution > 0) {
          const damp = subgenreContribution * (1 - PREFERENCE_BROAD_PAIR_FACTOR);
          subgenreContribution -= damp;
          score -= damp;
        }
      }
    }

    // P0-03: same genre evidence must not fully stack across blend + cluster +
    // coverage, and confirmed Bayesian affinities must not push Match to the
    // ceiling as N grows. Soft-saturate positive channels only (count-free).
    if (positiveBlend > 0) {
      const clusterRaw = clusterContribution;
      const coverageRaw = coverageContribution;
      clusterContribution *= PREFERENCE_STACKED_CHANNEL_FACTOR;
      coverageContribution *= PREFERENCE_STACKED_CHANNEL_FACTOR;
      score -= (clusterRaw - clusterContribution) + (coverageRaw - coverageContribution);
    }
    const stackedPositive = positiveBlend
      + pairContribution
      + subgenreContribution
      + clusterContribution
      + coverageContribution;
    if (stackedPositive > 0) {
      const saturated = softSaturatePositivePreference(stackedPositive);
      const ratio = saturated / stackedPositive;
      score -= stackedPositive;
      score += saturated;
      positiveBlend *= ratio;
      pairContribution *= ratio;
      subgenreContribution *= ratio;
      subgenreRecurrenceBonus *= ratio;
      clusterContribution *= ratio;
      coverageContribution *= ratio;
    }
  }
  const favoriteIds = [
    ...(Array.isArray(profile.favoriteMovieIds) ? profile.favoriteMovieIds : []),
    ...(Array.isArray(profile.favoriteShowIds) ? profile.favoriteShowIds : []),
  ];
  if (candidateId && favoriteIds.includes(candidateId)) {
    favoriteBoost = PREFERENCE_FAVORITE_CANDIDATE_BOOST;
    score += favoriteBoost;
  }
  return {
    score,
    genres: genres.slice(),
    subgenres: subgenres.slice(),
    effectiveByGenre,
    positiveBlend,
    negativeContribution,
    bestPairKey,
    bestPairWeighted,
    pairContribution,
    subgenreContribution,
    subgenreRecurrenceBonus,
    bestSubgenre,
    clusterContribution,
    coverageContribution,
    broadOnlyPenalty,
    favoriteBoost,
    evidenceFactor,
    multiFacetFactor,
    focusFactor,
  };
}

/**
 * Preference relevance (genre/pair/favorites + weak self-guard + cluster match).
 * Positive genres use max/mean blend to reduce multi-tag dilution.
 */
export function scoreCandidatePreference(media, profile, options = {}) {
  return scoreCandidatePreferenceBreakdown(media, profile, options).score;
}

/**
 * Independent seed corroboration for close candidates. A single favorite or one
 * generic/broad genre cannot earn a bonus. Both positive seeds must share 2+
 * thematic subgenres AND a distinctive genre with the candidate; a similarly
 * aligned disliked seed vetoes the bonus. Unknown metadata grants no bonus.
 * Returns [0, 1]. No per-genre or per-title hardcodes; no API calls.
 */
export function corroboratedSubgenreEvidence(candidateIndex, profile, candidateId = null) {
  const candidateSubs = candidateIndex?.subgenreSet;
  const candidateGenres = candidateIndex?.genreSet;
  if (!candidateSubs || candidateSubs.size < 2 || !candidateGenres?.size) return 0;
  const matches = (seed) => {
    if (!seed?.subgenreSet?.size || !seed?.genreSet?.size) return false;
    let distinctiveShared = false;
    seed.genreSet.forEach((genre) => {
      if (candidateGenres.has(genre) && !RELEVANCE_BROAD_GENRES.has(genre)) {
        distinctiveShared = true;
      }
    });
    if (!distinctiveShared) return false;
    let shared = 0;
    seed.subgenreSet.forEach((subgenre) => {
      if (candidateSubs.has(subgenre) && !RELEVANCE_INCIDENTAL_SUBGENRES.has(subgenre)) {
        shared += 1;
      }
    });
    return shared >= 2;
  };
  if ((profile?.similarityIndex?.negative || []).some(matches)) return 0;
  const id = candidateId == null ? null : String(candidateId);
  let confirmed = 0;
  (profile?.similarityIndex?.positive || []).forEach((seed) => {
    if (id != null && String(seed?.id) === id) return;
    if (matches(seed)) confirmed += 1;
  });
  return confirmed >= 2 ? Math.min(1, (confirmed - 1) / 3) : 0;
}

/**
 * Explainable V4 score: preference + bounded item similarity and limited
 * independent subgenre corroboration. Missing fine-grained data is neutral.
 */
export function scoreCandidateBreakdown(media, profile, {
  id = null,
  relatedNeighborIds = null,
  similarityWeights = null,
  preferenceOnly = false,
  candidateIndex = null,
  semanticWeight = SEMANTIC_SCORE_WEIGHT,
  disableSemantic = false,
} = {}) {
  const index = candidateIndex || (media ? prepareCandidateIndex(media) : null);
  const preferenceParts = scoreCandidatePreferenceBreakdown(media, profile, {
    id,
    candidateIndex: index,
  });
  const preference = preferenceParts.score;

  let similarity = 0;
  let similarityParts = null;
  if (!preferenceOnly && profile?.ready) {
    const sim = scoreItemSimilarity(media, profile, {
      id,
      relatedNeighborIds,
      weights: similarityWeights || RELEVANCE_V4_WEIGHTS,
      candidateIndex: index,
    });
    similarity = Number(sim?.delta) || 0;
    // V4.9: same subgenre-focus confidence as preference (missing subs → 1).
    const focus = Number(preferenceParts.focusFactor);
    if (Number.isFinite(focus) && focus > 0 && focus < 1) {
      similarity *= focus;
    }
    // Soft-broad-only candidates (already broad-only penalized) get weaker
    // item-similarity so animation|comedy neighbors cannot bury distinctive hits.
    if ((Number(preferenceParts.broadOnlyPenalty) || 0) > 0) {
      similarity *= PREFERENCE_BROAD_PAIR_FACTOR;
    }
    if (RELEVANCE_V4_SIM_WEIGHT !== 1) {
      similarity *= RELEVANCE_V4_SIM_WEIGHT;
    }
    similarityParts = sim;
  }

  let semantic = 0;
  let semanticParts = null;
  const effectiveSemanticWeight = disableSemantic
    ? 0
    : (semanticWeight == null ? SEMANTIC_SCORE_WEIGHT : Number(semanticWeight) || 0);
  if (effectiveSemanticWeight > 0 && profile?.ready) {
    const sem = scoreSemanticAgainstSeeds(
      id != null ? String(id) : String(media?.id || ''),
      {
        positiveSeeds: profile?.similaritySeeds?.positive || [],
        negativeSeeds: profile?.similaritySeeds?.negative || [],
        mediaKind: profile?.mediaKind || null,
        weight: effectiveSemanticWeight,
      }
    );
    semantic = Number(sem?.delta) || 0;
    semanticParts = sem;
  }

  // Missing fine-grained candidate metadata is uncertainty, not a negative taste.
  // Do not grant genre-only candidates the same confidence as supported subgenre
  // matches when the user's positively rated titles contain such evidence.
  let metadataConfidenceDiscount = 0;
  if (!preferenceOnly && profile?.ready && !(index?.subgenres?.length)) {
    const positives = profile?.similaritySeeds?.positive || [];
    if (positives.length) {
      const known = positives.filter((seed) => seed?.subgenres?.length > 0).length;
      metadataConfidenceDiscount = 0.30 * (known / positives.length);
    }
  }
  const adjustedPreference = preference - metadataConfidenceDiscount * Math.max(0, preference);
  // Tiny confirmation signal: moves only relatively close scores; do not
  // recalculate similarity or apply a bonus to an already tracked seed itself.
  const nearTieEvidence = !preferenceOnly && profile?.ready
    ? PREFERENCE_CORROBORATED_SUBGENRE_BOOST * corroboratedSubgenreEvidence(
      index, profile, id == null ? media?.id : id
    )
    : 0;
  const adjustedSimilarity = similarity - metadataConfidenceDiscount * Math.max(0, similarity);
  const metadataUncertainty = (preference - adjustedPreference) + (similarity - adjustedSimilarity);
  return {
    total: adjustedPreference + nearTieEvidence + adjustedSimilarity + semantic,
    preference: adjustedPreference + nearTieEvidence,
    similarity: adjustedSimilarity,
    semantic,
    nearTieEvidence,
    metadataUncertainty,
    weights: similarityWeights || RELEVANCE_V4_WEIGHTS,
    preferenceParts,
    similarityParts,
    semanticParts,
  };
}

export function scoreCandidate(media, profile, options = {}) {
  return scoreCandidateBreakdown(media, profile, options).total;
}

/**
 * Rank with score-once rows (V4.5).
 * Primary sort remains capped total (preference + hard-capped similarity).
 * Exact ties: title → id (stable). Uncapped sim.raw / soft-cap variants were
 * benchmarked and rejected for crime/relevance regressions — see scripts/benchmark-scoring-v45.cjs.
 * simRaw is still exposed for Match Score / diagnostics without affecting order.
 */
export function rankCandidatesDetailed(items, {
  profile = null,
  mode = WATCHLIST_SORT_TITLE,
  getId = (item) => item?.id,
  getTitle = (item) => item?.title || '',
  getMedia = (item) => item?.movie || item?.media || item,
  relatedNeighborIds = null,
  preferenceOnly = false,
  similarityWeights = null,
  disableSemantic = false,
  semanticWeight = undefined,
} = {}) {
  const list = Array.isArray(items) ? items.slice() : [];
  const useForYou = mode === WATCHLIST_SORT_FOR_YOU && Boolean(profile?.ready);

  if (!useForYou) {
    list.sort((left, right) => {
      const byTitle = String(getTitle(left) || '').localeCompare(String(getTitle(right) || ''));
      if (byTitle) {
        return byTitle;
      }
      return String(getId(left) || '').localeCompare(String(getId(right) || ''));
    });
    return list.map((item) => ({
      item,
      id: getId(item),
      title: getTitle(item),
      score: null,
      simRaw: null,
      breakdown: null,
      media: getMedia(item),
    }));
  }

  const scoreOpts = {
    relatedNeighborIds,
    preferenceOnly,
    similarityWeights,
    disableSemantic,
    semanticWeight,
  };
  const scored = list.map((item) => {
    const media = getMedia(item);
    const id = getId(item);
    const candidateIndex = prepareCandidateIndex(media);
    const breakdown = scoreCandidateBreakdown(media, profile, {
      id,
      candidateIndex,
      ...scoreOpts,
    });
    const simRaw = Number(breakdown?.similarityParts?.raw);
    return {
      item,
      id,
      title: getTitle(item),
      media,
      score: breakdown.total,
      simRaw: Number.isFinite(simRaw) ? simRaw : Number(breakdown.similarity) || 0,
      breakdown,
    };
  });

  scored.sort((left, right) => {
    if (left.score !== right.score) {
      return right.score > left.score ? 1 : -1;
    }
    const byTitle = String(left.title || '').localeCompare(String(right.title || ''));
    if (byTitle) {
      return byTitle;
    }
    return String(left.id || '').localeCompare(String(right.id || ''));
  });

  return scored;
}

/**
 * Rank candidates without mutating the input array or items.
 * Score-once: compute scores before sort (V4.1+). For You uses score desc → title → id.
 */
export function rankCandidates(items, options = {}) {
  return rankCandidatesDetailed(items, options).map((row) => row.item);
}

/**
 * Whether For You should fall back to title order for this profile.
 */
export function shouldFallbackToTitle(profile) {
  return !profile?.ready;
}
