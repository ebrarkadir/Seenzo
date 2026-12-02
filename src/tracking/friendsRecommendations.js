/**
 * Friends-from-following recommendations helpers (Discover).
 * Candidate pool = followed users' high ratings. Ranking modes:
 * - mostLiked: social proof only (friend count → avg rating)
 * - forYou: same pool, ranked by existing V4.9 preference engine (no friend bonus)
 */

import { buildDiscoverRecommendations, DISCOVER_RECOMMEND_RAIL_LIMIT, isMovieExcludedFromDiscover, isShowExcludedFromDiscover } from './discoverRecommendations';
import { mediaGenreLine } from '../data/labels';

export const FRIENDS_LIKE_MIN_RATING = 8;
export const FRIENDS_RECOMMEND_RAIL_LIMIT = DISCOVER_RECOMMEND_RAIL_LIMIT;
/** @deprecated Prefer resolveFriendsSeeAllInitialLimit — kept for callers/tests. */
export const FRIENDS_RECOMMEND_SEE_ALL_LIMIT = 60;
export const FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE = 20;
export const FRIENDS_RECOMMEND_MODES = ['mostLiked', 'forYou'];

/**
 * See All initial window (per media kind).
 * <20 → all; ≥20 → first 20, then +20 via load more.
 */
export function resolveFriendsSeeAllInitialLimit(totalCandidates) {
  const total = Math.max(0, Number(totalCandidates) || 0);
  if (total < 20) {
    return total;
  }
  return 20;
}

/**
 * Normalize server liked-media rows (RPC) into aggregate candidate shape.
 */
export function normalizeFriendsLikedRows(rows, { mediaKind = 'movie' } = {}) {
  const kind = normalizeMediaKind(mediaKind);
  const byId = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const id = String(row?.media_id || row?.mediaId || row?.id || '').trim();
    if (!id) {
      return;
    }
    const friendCount = Math.max(0, Number(row.friend_count ?? row.friendCount) || 0);
    const averageRating = finiteNumber(row.average_rating ?? row.averageRating) || 0;
    if (!friendCount) {
      return;
    }
    byId.set(id, {
      id,
      mediaKind: kind,
      friendCount,
      averageRating,
      friendUserIds: Array.isArray(row.friendUserIds) ? row.friendUserIds : [],
    });
  });
  return [...byId.values()];
}

export function resolveFriendsSeeAllNextLimit(currentVisible, totalCandidates, pageSize = FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE) {
  const total = Math.max(0, Number(totalCandidates) || 0);
  const visible = Math.max(0, Number(currentVisible) || 0);
  const step = Math.max(1, Number(pageSize) || FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE);
  if (visible >= total) {
    return total;
  }
  return Math.min(total, visible + step);
}

/**
 * Unique movie/show ids with rating ≥ min among activity events.
 * episode_rated and low scores do not count toward fetch stop targets.
 */
export function countHighRatedUniqueByKind(events, minRating = FRIENDS_LIKE_MIN_RATING) {
  const floor = Number.isFinite(minRating) ? minRating : FRIENDS_LIKE_MIN_RATING;
  const movies = new Set();
  const shows = new Set();
  (Array.isArray(events) ? events : []).forEach((event) => {
    const rating = finiteNumber(event?.rating);
    if (rating == null || rating < floor) {
      return;
    }
    const mediaId = String(event.mediaId || '').trim();
    if (!mediaId) {
      return;
    }
    if (event.activityType === 'movie_rated') {
      movies.add(mediaId);
    } else if (event.activityType === 'show_rated') {
      shows.add(mediaId);
    }
  });
  return {
    movie: movies.size,
    show: shows.size,
  };
}

/** Stop paging only when both kinds meet the unique ≥8 target. */
export function friendsFeedTargetsMet(counts, target) {
  const goal = Math.max(1, Number(target) || 0);
  return (counts?.movie || 0) >= goal && (counts?.show || 0) >= goal;
}

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeMediaKind(value) {
  return value === 'show' || value === 'tv' ? 'show' : 'movie';
}

function activityMatchesKind(activityType, mediaKind) {
  if (mediaKind === 'show') {
    return activityType === 'show_rated';
  }
  return activityType === 'movie_rated';
}

/**
 * Collapse following rating events into one row per media id.
 * Keeps each friend's latest/highest score (activity feed may republish edits).
 */
export function aggregateFriendsLikedMedia(events, {
  mediaKind = 'movie',
  minRating = FRIENDS_LIKE_MIN_RATING,
} = {}) {
  const kind = normalizeMediaKind(mediaKind);
  const floor = Number.isFinite(minRating) ? minRating : FRIENDS_LIKE_MIN_RATING;
  const byMedia = new Map();

  (Array.isArray(events) ? events : []).forEach((event) => {
    if (!event || !activityMatchesKind(event.activityType, kind)) {
      return;
    }
    const mediaId = String(event.mediaId || '').trim();
    const rating = finiteNumber(event.rating);
    if (!mediaId || rating == null || rating < floor) {
      return;
    }
    const actorId = String(event.actor?.userId || event.actorUserId || event.actor?.id || '').trim();
    if (!actorId) {
      return;
    }

    let row = byMedia.get(mediaId);
    if (!row) {
      row = {
        id: mediaId,
        mediaKind: kind,
        friendRatings: new Map(),
      };
      byMedia.set(mediaId, row);
    }
    const previous = row.friendRatings.get(actorId);
    if (previous == null || rating >= previous) {
      row.friendRatings.set(actorId, rating);
    }
  });

  return [...byMedia.values()].map((row) => {
    const ratings = [...row.friendRatings.values()];
    const friendCount = ratings.length;
    const ratingSum = ratings.reduce((sum, value) => sum + value, 0);
    const averageRating = friendCount ? ratingSum / friendCount : 0;
    return {
      id: row.id,
      mediaKind: row.mediaKind,
      friendCount,
      averageRating,
      friendUserIds: [...row.friendRatings.keys()],
    };
  });
}

export function isExcludedFromFriendsRecommendations(mediaId, {
  mediaKind = 'movie',
  moviesState = {},
  showsState = {},
  showRatings = {},
  resolveShow,
  media = null,
} = {}) {
  const kind = normalizeMediaKind(mediaKind);
  if (kind === 'show') {
    return isShowExcludedFromDiscover(mediaId, showsState, resolveShow, showRatings, media);
  }
  return isMovieExcludedFromDiscover(mediaId, moviesState, media);
}

export function filterFriendsLikedCandidates(candidates, options = {}) {
  return (Array.isArray(candidates) ? candidates : []).filter((row) => (
    !isExcludedFromFriendsRecommendations(row.id, {
      ...options,
      mediaKind: row.mediaKind || options.mediaKind,
      media: row.media || null,
    })
  ));
}

/**
 * Social ranking: friend count → average rating → id (stable).
 * Does not use the viewer's preference profile.
 */
export function rankFriendsMostLiked(candidates) {
  const list = Array.isArray(candidates) ? candidates.slice() : [];
  list.sort((left, right) => {
    const byCount = (right.friendCount || 0) - (left.friendCount || 0);
    if (byCount) {
      return byCount;
    }
    const byAvg = (right.averageRating || 0) - (left.averageRating || 0);
    if (byAvg) {
      return byAvg;
    }
    return String(left.id || '').localeCompare(String(right.id || ''));
  });
  return list;
}

export function formatFriendsLikedProof(t, { friendCount, averageRating } = {}) {
  if (typeof t !== 'function') {
    return null;
  }
  const count = Math.max(0, Number(friendCount) || 0);
  if (!count) {
    return null;
  }
  const avg = finiteNumber(averageRating);
  const liked = t('discover.friendsRec.likedByCount', { count });
  if (avg == null) {
    return liked;
  }
  return `${liked} · ${t('discover.friendsRec.friendsAverage', {
    average: avg.toFixed(1),
  })}`;
}

/**
 * Attach catalog media + social proof lines for rail/See All cards.
 */
export function mapFriendsCandidatesToRailItems(candidates, {
  resolveMedia,
  t = null,
  includeMatch = false,
} = {}) {
  return (Array.isArray(candidates) ? candidates : []).map((row) => {
    const media = typeof resolveMedia === 'function'
      ? (resolveMedia(row.id) || row.media || null)
      : (row.media || null);
    const genreLine = typeof t === 'function' && media
      ? mediaGenreLine(t, media, { limit: 2 })
      : null;
    const socialProof = formatFriendsLikedProof(t, row);
    const match = includeMatch ? row.match : null;
    return {
      id: row.id,
      mediaKind: row.mediaKind,
      media,
      item: media,
      friendCount: row.friendCount,
      averageRating: row.averageRating,
      socialProof,
      reason: socialProof,
      genreLine,
      score: row.score ?? null,
      match: match || null,
      matchPercent: match?.available ? match.percent : (row.matchPercent ?? null),
      discoverSources: ['friends'],
    };
  }).filter((row) => row.id);
}

/**
 * For You mode: rank the friends-liked pool with production Discover ranking.
 * No friend-count boost is injected into V4.9 scores.
 */
export function buildFriendsForYouRecommendations(candidates, {
  profile,
  mediaKind = 'movie',
  moviesState = {},
  showsState = {},
  showRatings = {},
  resolveShow,
  resolveMedia,
  limit = FRIENDS_RECOMMEND_RAIL_LIMIT,
  t = null,
} = {}) {
  const kind = normalizeMediaKind(mediaKind);
  const pool = (Array.isArray(candidates) ? candidates : []).map((row) => {
    const media = typeof resolveMedia === 'function'
      ? (resolveMedia(row.id) || row.media || null)
      : (row.media || null);
    if (!media) {
      return {
        id: row.id,
        title: row.id,
        genres: [],
        discoverSources: ['friends'],
        friendCount: row.friendCount,
        averageRating: row.averageRating,
      };
    }
    return {
      ...media,
      id: row.id,
      discoverSources: ['friends'],
      friendCount: row.friendCount,
      averageRating: row.averageRating,
    };
  });

  const socialById = new Map(
    (Array.isArray(candidates) ? candidates : []).map((row) => [row.id, row])
  );

  const ranked = buildDiscoverRecommendations(pool, {
    profile,
    mediaKind: kind,
    moviesState,
    showsState,
    showRatings,
    resolveShow,
    limit,
    t,
  });

  const items = (ranked.items || []).map((row) => {
    const social = socialById.get(row.id) || {};
    const socialProof = formatFriendsLikedProof(t, social);
    return {
      ...row,
      mediaKind: kind,
      friendCount: social.friendCount || 0,
      averageRating: social.averageRating || 0,
      socialProof,
      // Keep personal match separate; put social proof in a dedicated field.
      // `reason` stays the personal V4.9 reason when available.
      friendsReason: socialProof,
    };
  });

  return {
    ...ranked,
    items,
  };
}

export function buildFriendsMostLikedRecommendations(candidates, {
  resolveMedia,
  limit = FRIENDS_RECOMMEND_RAIL_LIMIT,
  t = null,
} = {}) {
  const ranked = rankFriendsMostLiked(candidates);
  const sliced = Number.isFinite(limit) ? ranked.slice(0, Math.max(0, limit)) : ranked;
  return {
    ready: true,
    reason: null,
    total: ranked.length,
    items: mapFriendsCandidatesToRailItems(sliced, {
      resolveMedia,
      t,
      includeMatch: false,
    }),
  };
}
