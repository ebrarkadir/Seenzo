/**
 * V5 cross-surface adapters — Discover / Watchlist For You / Friends For You.
 * Friends Most Liked stays on the V4 social path (not wrapped here).
 */

import { isMovieExcludedFromDiscover, isShowExcludedFromDiscover, DISCOVER_RECOMMEND_RAIL_LIMIT, } from '../discoverRecommendations';
import { isMovieWatchlisted, isShowWatchlisted } from '../watchlist';
import { scoreRelevance } from './relevance';
import { buildMatchScoreV5 } from './matchV5';
import { presentDiscoverRanking, presentPersonalRelevanceOrder } from './present';
import { recommendationReasonV5, formatReasonV5 } from './reasons';
import { V5_ENGINE_VERSION } from './constants';
import { buildMediaFeatures } from './mediaFeatures';

function scoreRow(item, taste, {
  getId = (row) => row?.id,
  getMedia = (row) => row,
} = {}) {
  const id = String(getId(item) || '').trim();
  const media = getMedia(item);
  const features = buildMediaFeatures(media, { id });
  const relevance = scoreRelevance(media, taste, { features });
  const match = buildMatchScoreV5(relevance.R, { taste, media, features });
  const reason = recommendationReasonV5(relevance, taste);
  return {
    item,
    id,
    media,
    features,
    R: relevance.R,
    score: relevance.R,
    relevance,
    match,
    matchPercent: match.available ? match.percent : null,
    hasEvidence: (relevance.active || []).length > 0 || relevance.globalConflict > 0,
    unc: relevance.unc,
    primaryInterestId: relevance.primaryInterestId,
    primaryFamily: relevance.primaryFamily,
    reasonDescriptor: reason,
    reasonGenre: reason?.key || null,
    breakdown: {
      engine: V5_ENGINE_VERSION,
      R: relevance.R,
      parts: relevance.parts,
      globalConflict: relevance.globalConflict,
    },
  };
}

function filterExcluded(candidates, {
  mediaKind = 'show',
  moviesState = {},
  showsState = {},
  showRatings = {},
  resolveShow,
  getId = (item) => item?.id,
  getMedia = (item) => item,
} = {}) {
  const kind = mediaKind === 'movie' ? 'movie' : 'show';
  const filtered = [];
  const seen = new Set();
  (Array.isArray(candidates) ? candidates : []).forEach((item) => {
    const id = String(getId(item) || '').trim();
    if (!id || seen.has(id)) {
      return;
    }
    const media = getMedia(item);
    if (kind === 'movie' && isMovieExcludedFromDiscover(id, moviesState, media)) {
      return;
    }
    if (kind === 'show' && isShowExcludedFromDiscover(id, showsState, resolveShow, showRatings, media)) {
      return;
    }
    seen.add(id);
    filtered.push(item);
  });
  return filtered;
}

function toResultItems(rows, { t = null, taste = null } = {}) {
  return rows.map((row) => ({
    item: row.item,
    id: row.id,
    media: row.media,
    score: row.R,
    breakdown: row.breakdown,
    match: row.match,
    matchPercent: row.matchPercent,
    reasonGenre: row.reasonGenre,
    reasonDescriptor: row.reasonDescriptor,
    reason: formatReasonV5(row.reasonDescriptor, t),
    discoverSources: Array.isArray(row.item?.discoverSources) ? row.item.discoverSources : null,
    primaryFamily: row.primaryFamily,
    engineVersion: V5_ENGINE_VERSION,
    tasteReady: Boolean(taste?.ready),
  }));
}

/**
 * Discover Recommended — exclusions + R + Match + presentation utility.
 */
export function buildDiscoverRecommendationsV5(candidates, {
  taste,
  mediaKind = 'show',
  moviesState = {},
  showsState = {},
  showRatings = {},
  resolveShow,
  limit = DISCOVER_RECOMMEND_RAIL_LIMIT,
  t = null,
  getId = (item) => item?.id,
  getMedia = (item) => item,
  applyInterestDiversity = true,
} = {}) {
  if (!taste?.ready) {
    return {
      ready: false,
      reason: taste?.reason || 'insufficient_ratings',
      items: [],
      total: 0,
      engineVersion: V5_ENGINE_VERSION,
    };
  }

  const kind = mediaKind === 'movie' ? 'movie' : 'show';
  const filtered = filterExcluded(candidates, {
    mediaKind: kind,
    moviesState,
    showsState,
    showRatings,
    resolveShow,
    getId,
    getMedia,
  });

  const scored = filtered.map((item) => scoreRow(item, taste, { getId, getMedia }));

  const watchlisted = [];
  const fresh = [];
  scored.forEach((row) => {
    const entry = kind === 'movie' ? moviesState?.[row.id] : showsState?.[row.id];
    const onList = kind === 'movie' ? isMovieWatchlisted(entry) : isShowWatchlisted(entry);
    if (onList) {
      watchlisted.push(row);
    } else {
      fresh.push(row);
    }
  });

  const presentedFresh = presentDiscoverRanking(fresh, taste, {
    limit: Number.isFinite(limit) ? Math.max(limit, fresh.length) : fresh.length,
    applyDiversity: applyInterestDiversity,
  });
  const orderedFull = [...presentedFresh, ...presentPersonalRelevanceOrder(watchlisted)];
  const max = Number.isFinite(limit) ? Math.max(0, limit) : orderedFull.length;
  const ordered = orderedFull.slice(0, max);

  return {
    ready: true,
    reason: null,
    total: orderedFull.length,
    engineVersion: V5_ENGINE_VERSION,
    items: toResultItems(ordered, { t, taste }),
  };
}

/**
 * Watchlist For You — personal R order, no Discover diversity.
 */
export function rankWatchlistForYouV5(items, {
  taste,
  getId = (item) => item?.id,
  getMedia = (item) => item,
  limit = Infinity,
} = {}) {
  if (!taste?.ready) {
    return {
      ready: false,
      reason: taste?.reason || 'insufficient_ratings',
      items: [],
      engineVersion: V5_ENGINE_VERSION,
    };
  }
  const scored = (Array.isArray(items) ? items : []).map((item) => scoreRow(item, taste, { getId, getMedia }));
  const ordered = presentPersonalRelevanceOrder(scored, { limit });
  return {
    ready: true,
    reason: null,
    engineVersion: V5_ENGINE_VERSION,
    items: toResultItems(ordered, { taste }),
  };
}

/**
 * Friends For You — personal R order, no social blend, no diversity.
 */
export function buildFriendsForYouV5(candidates, options = {}) {
  return buildDiscoverRecommendationsV5(candidates, {
    ...options,
    applyInterestDiversity: false,
  });
}

/**
 * Score a single media item for cross-surface Match parity checks.
 */
export function scoreMediaV5(media, taste, { id = null } = {}) {
  const features = buildMediaFeatures(media, { id: id || media?.id });
  const relevance = scoreRelevance(media, taste, { features });
  const match = buildMatchScoreV5(relevance.R, { taste, media, features });
  return { relevance, match, features, R: relevance.R };
}
