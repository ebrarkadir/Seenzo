/**
 * Local preference profile for Smart Watchlist + Discover ranking.
 * V4 Hybrid Relevance: V3.1 rating-first Bayesian affinity + weak signals, plus
 * multi-interest seed clusters and lightweight item-to-item similarity shared by
 * Watchlist For You and Discover. TV ratingConfidence unchanged from V3.1.
 * Episode ratings intentionally omitted.
 */

import { buildInterestClusters, mediaOverviewTokens, mediaSubgenres, multiFacetEvidenceFactor, prepareCandidateIndex, prepareSimilarityIndex, RELEVANCE_BROAD_GENRES, selectDiversifiedSeeds, scoreItemSimilarity, subgenreEvidenceFactor, subgenreFocusFactor } from './itemSimilarity';
import { SEMANTIC_SCORE_WEIGHT, scoreSemanticAgainstSeeds } from './semanticRelevance';
import { deriveShowStatus, releasedEpisodes } from './status';

export const PREFERENCE_ENGINE_VERSION = 4.9;
/** Soft credit for positively learned Trakt subgenres (sparse → stronger prior). */
export const PREFERENCE_SUBGENRE_PRIOR_WEIGHT = 3;
export const PREFERENCE_SUBGENRE_BOOST = 0.16;
export const PREFERENCE_SUBGENRE_SPECIFICITY_SLOPE = 0.55;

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
 * Trakt genre-popular slugs for Discover expansion.
 * Prefer distinctive cluster genres so multi-interest users get coverage.
 */
export function preferenceGenrePoolSlugs(profile, { limit = PREFERENCE_GENRE_POOL_LIMIT } = {}) {
  const max = Number.isFinite(limit) ? Math.max(0, limit) : PREFERENCE_GENRE_POOL_LIMIT;
  const positives = Array.isArray(profile?.topPositiveGenres) ? profile.topPositiveGenres : [];
  const fromClusters = [];
  (Array.isArray(profile?.interestClusters) ? profile.interestClusters : []).forEach((cluster) => {
    (cluster.distinctive || []).forEach((genre) => fromClusters.push(genre));
  });
  const ordered = [...fromClusters, ...positives];
  const slugs = [];
  const seen = new Set();
  ordered.forEach((genre) => {
    if (slugs.length >= max) {
      return;
    }
    const key = normalizeGenre(genre);
    if (!key || PREFERENCE_SOFT_BROAD_GENRES.has(key) || seen.has(key)) {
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

  ratedRows.forEach((row) => {
    const genres = row.genres;
    if (!genres.length) {
      return;
    }
    ratedWithGenresCount += 1;
    const signal = (row.rating - PREFERENCE_RATING_NEUTRAL) * PREFERENCE_RATING_SIGNAL_WEIGHT * (Number(row.ratingConfidence) || 1);
    const share = signal / genres.length;
    genres.forEach((genre) => {
      sums.set(genre, (sums.get(genre) || 0) + share);
      counts.set(genre, (counts.get(genre) || 0) + 1);
    });
    // Learn co-occurring pairs from the same rated title (positive and mild negative).
    for (let i = 0; i < genres.length; i += 1) {
      for (let j = i + 1; j < genres.length; j += 1) {
        const pair = genrePairKey(genres[i], genres[j]);
        if (!pair) {
          continue;
        }
        // Pair gets the full title signal (not per-genre share) so combos stay distinctive.
        pairSums.set(pair, (pairSums.get(pair) || 0) + signal);
        pairCounts.set(pair, (pairCounts.get(pair) || 0) + 1);
      }
    }
  });

  const genreAffinity = {};
  const genreCounts = {};
  counts.forEach((count, genre) => {
    const sum = sums.get(genre) || 0;
    genreAffinity[genre] = sum / (count + PREFERENCE_PRIOR_WEIGHT);
    genreCounts[genre] = count;
  });

  const pairAffinity = {};
  pairCounts.forEach((count, pair) => {
    const sum = pairSums.get(pair) || 0;
    pairAffinity[pair] = sum / (count + PREFERENCE_PAIR_PRIOR_WEIGHT);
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

  return {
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
    genreCounts,
    pairAffinity,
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
}

export function genreSpecificityWeight(genre, profile) {
  const count = Number(profile?.genreCounts?.[genre]) || 0;
  if (count <= 1) {
    return 1;
  }
  return 1 / (1 + (count - 1) * PREFERENCE_SPECIFICITY_SLOPE);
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

export function subgenreSpecificityWeight(subgenre, profile) {
  const count = Number(profile?.subgenreCounts?.[subgenre]) || 0;
  if (count <= 1) {
    return 1;
  }
  return 1 / (1 + (count - 1) * PREFERENCE_SUBGENRE_SPECIFICITY_SLOPE);
}

export function effectiveGenreAffinity(genre, profile, affinityMap = null) {
  const source = affinityMap || profile?.genreAffinity;
  const raw = Number(source?.[genre]) || 0;
  return raw * genreSpecificityWeight(genre, profile);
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
    const discountSoftBroad = !(typeof globalThis !== 'undefined'
      && globalThis.__SEENZO_DISABLE_SOFT_BROAD_POSITIVE__);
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
      score += positiveBlend;
    }
    // Soft-broad negatives (e.g. animation from one disliked comedy) transfer weakly.
    const softNegatives = [];
    genres.forEach((genre, index) => {
      const value = effective[index];
      if (!(value < 0)) {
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
    // Soft positive subgenre credit only — missing subgenres never penalize.
    if (subgenres.length && profile.subgenreAffinity) {
      let bestSub = 0;
      let bestSubKey = null;
      subgenres.forEach((sub) => {
        const raw = Number(profile.subgenreAffinity[sub]) || 0;
        if (!(raw > 0)) {
          return;
        }
        const weighted = raw * subgenreSpecificityWeight(sub, profile);
        if (weighted > bestSub) {
          bestSub = weighted;
          bestSubKey = sub;
        }
      });
      if (bestSub > 0) {
        subgenreContribution = bestSub * PREFERENCE_SUBGENRE_BOOST;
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
      pairContribution = bestPairWeighted * PREFERENCE_PAIR_BOOST * evidenceFactor;
      score += pairContribution;
    }

    // Multi-interest: coverage-weighted cluster match (partial tag hits count less).
    const clusters = Array.isArray(profile.interestClusters) ? profile.interestClusters : [];
    if (clusters.length) {
      const clusterScores = [];
      clusters.forEach((cluster) => {
        const focus = Array.isArray(cluster.distinctive) && cluster.distinctive.length
          ? cluster.distinctive
          : (cluster.genres || []).filter((genre) => !RELEVANCE_BROAD_GENRES.has(genre));
        if (!focus.length) {
          return;
        }
        const matched = focus.filter((genre) => genreSet.has(genre));
        if (!matched.length) {
          return;
        }
        const coverage = matched.length / focus.length;
        const hitAffinity = mean(matched
          .map((genre) => effectiveGenreAffinity(genre, profile, affinityMap))
          .filter((value) => value > 0));
        if (hitAffinity > 0) {
          clusterScores.push(hitAffinity * coverage);
        }
      });
      clusterScores.sort((left, right) => right - left);
      if (clusterScores.length) {
        // Primary cluster full credit; second interest gets a smaller share.
        const multi = clusterScores[0] + (clusterScores[1] || 0) * 0.4;
        clusterContribution = multi * PREFERENCE_CLUSTER_MATCH_BOOST * evidenceFactor;
        score += clusterContribution;
      }
    }

    // Distinctive genre coverage: reward matching the user's non-broad tastes;
    // soft-penalize broad-only hits when the user has distinctive positives.
    const topDistinctive = (Array.isArray(profile.topPositiveGenres) ? profile.topPositiveGenres : [])
      .filter((genre) => !PREFERENCE_SOFT_BROAD_GENRES.has(genre))
      .slice(0, 3);
    if (topDistinctive.length) {
      const matchedDistinctive = topDistinctive.filter((genre) => genreSet.has(genre));
      if (matchedDistinctive.length) {
        const coverage = matchedDistinctive.length / topDistinctive.length;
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
        // V4.9: soft-broad-only hits must not outrank distinctive-genre matches
        // via incidental subgenre overlap (e.g. sitcom on adult animation when
        // the user's top distinctive taste is family).
        if (subgenreContribution > 0) {
          const damp = subgenreContribution * (1 - PREFERENCE_BROAD_PAIR_FACTOR);
          subgenreContribution -= damp;
          score -= damp;
        }
      }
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
 * Explainable V4 score: preference + bounded item similarity.
 * Missing similarity seeds / metadata → preference-only fallback.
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

  return {
    total: preference + similarity + semantic,
    preference,
    similarity,
    semantic,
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
