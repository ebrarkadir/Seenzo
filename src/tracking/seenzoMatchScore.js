/**
 * Seenzo Match Score — absolute 0–100 personal fit index.
 *
 * Not a like-probability. Not pool min-max. Not "list leader = 100".
 * Same profile + same candidate metadata ⇒ same percent (deterministic).
 * Uses the same ranking total (preference + capped similarity + semantic)
 * so displayed fit stays consistent with For You / Discover order.
 */

export const MATCH_SCORE_VERSION = 2;

function readGenreList(media, genres) {
  if (Array.isArray(genres)) {
    return genres.filter((genre) => genre != null && String(genre).trim());
  }
  if (!media || typeof media !== 'object') {
    return [];
  }
  const raw = Array.isArray(media.genres) ? media.genres : [];
  const fromKey = media.genreKey != null ? [media.genreKey] : [];
  const list = raw.length ? raw : fromKey;
  return list.filter((genre) => genre != null && String(genre).trim());
}

/** Quantize totals before mapping so near-ties share a percent. */
export const MATCH_SCORE_TOTAL_QUANTUM = 0.01;

/**
 * Absolute anchors: ranking total → percent.
 * Calibrated so strong fantasy/fit totals (~1.6) land high-80s,
 * neutral (~0) near mid-40s, and clear negatives stay low.
 * V4.9.1: steeper upper band (1.7–2.3) so saturated totals do not all map to 93–96.
 * Not derived from any single user's pool.
 */
export const MATCH_SCORE_ANCHORS = Object.freeze([
  { total: -1.2, percent: 12 },
  { total: -0.5, percent: 28 },
  { total: -0.15, percent: 40 },
  { total: 0, percent: 48 },
  { total: 0.35, percent: 58 },
  { total: 0.7, percent: 68 },
  { total: 1.0, percent: 76 },
  { total: 1.25, percent: 82 },
  { total: 1.45, percent: 86 },
  { total: 1.6, percent: 90 },
  { total: 1.75, percent: 92 },
  { total: 1.9, percent: 94 },
  { total: 2.1, percent: 96 },
  { total: 2.35, percent: 98 },
]);

export const MATCH_UNAVAILABLE_COLD_START = 'cold_start';
export const MATCH_UNAVAILABLE_MISSING_GENRES = 'missing_genres';
export const MATCH_UNAVAILABLE_NO_SCORE = 'no_score';

export function quantizeMatchTotal(total, quantum = MATCH_SCORE_TOTAL_QUANTUM) {
  const q = Number(quantum) > 0 ? Number(quantum) : MATCH_SCORE_TOTAL_QUANTUM;
  const value = Number(total);
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.round(value / q) * q;
}

export function interpolateMatchPercent(total, anchors = MATCH_SCORE_ANCHORS) {
  const list = Array.isArray(anchors) && anchors.length ? anchors : MATCH_SCORE_ANCHORS;
  const value = Number(total);
  if (!Number.isFinite(value)) {
    return null;
  }
  if (value <= list[0].total) {
    return list[0].percent;
  }
  const last = list[list.length - 1];
  if (value >= last.total) {
    return last.percent;
  }
  for (let i = 0; i < list.length - 1; i += 1) {
    const left = list[i];
    const right = list[i + 1];
    if (value >= left.total && value <= right.total) {
      const span = right.total - left.total;
      if (span <= 0) {
        return right.percent;
      }
      const t = (value - left.total) / span;
      return left.percent + t * (right.percent - left.percent);
    }
  }
  return last.percent;
}

/**
 * Build a match result from an already-computed ranking total.
 * Pass the same total used for For You / Discover primary sort.
 */
export function buildMatchScoreFromTotal(total, {
  profile = null,
  media = null,
  genres = null,
} = {}) {
  if (!profile?.ready) {
    return {
      percent: null,
      available: false,
      reason: MATCH_UNAVAILABLE_COLD_START,
      total: null,
      quantizedTotal: null,
      version: MATCH_SCORE_VERSION,
    };
  }
  const genreList = readGenreList(media, genres);
  if (!genreList.length) {
    return {
      percent: null,
      available: false,
      reason: MATCH_UNAVAILABLE_MISSING_GENRES,
      total: Number.isFinite(Number(total)) ? Number(total) : null,
      quantizedTotal: null,
      version: MATCH_SCORE_VERSION,
    };
  }
  if (!Number.isFinite(Number(total))) {
    return {
      percent: null,
      available: false,
      reason: MATCH_UNAVAILABLE_NO_SCORE,
      total: null,
      quantizedTotal: null,
      version: MATCH_SCORE_VERSION,
    };
  }
  const rawTotal = Number(total);
  const quantizedTotal = quantizeMatchTotal(rawTotal);
  const continuous = interpolateMatchPercent(quantizedTotal);
  const percent = Math.max(1, Math.min(99, Math.round(continuous)));
  return {
    percent,
    available: true,
    reason: null,
    total: rawTotal,
    quantizedTotal,
    version: MATCH_SCORE_VERSION,
  };
}

/**
 * Convenience: score breakdown total → match. Prefer buildMatchScoreFromTotal
 * when ranking already produced the total (avoid double work).
 */
export function buildMatchScoreFromBreakdown(breakdown, options = {}) {
  return buildMatchScoreFromTotal(breakdown?.total, options);
}
