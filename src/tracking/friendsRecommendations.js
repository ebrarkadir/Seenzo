/**
 * Friends-from-following recommendations helpers (Discover) — From Friends V3.
 * Candidate pool = followed users' ratings ≥ 7. Ranking modes:
 * - mostLiked: Social Recommendation Score (independent of V4.9)
 * - forYou: same pool, ranked by existing V4.9 preference engine (no friend bonus)
 */

import { buildDiscoverRecommendations, DISCOVER_RECOMMEND_RAIL_LIMIT, isMovieExcludedFromDiscover, isShowExcludedFromDiscover } from './discoverRecommendations';
import { mediaGenreLine } from '../data/labels';

export const FRIENDS_LIKE_MIN_RATING = 7;
export const FRIENDS_RECOMMEND_RAIL_LIMIT = DISCOVER_RECOMMEND_RAIL_LIMIT;
export const FRIENDS_RECOMMEND_SEE_ALL_MAX_INITIAL = 30;
export const FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE = 10;
/** @deprecated Prefer resolveFriendsSeeAllInitialLimit — kept for callers/tests. */
export const FRIENDS_RECOMMEND_SEE_ALL_LIMIT = FRIENDS_RECOMMEND_SEE_ALL_MAX_INITIAL;
export const FRIENDS_RECOMMEND_MODES = ['mostLiked', 'forYou'];

export const FRIENDS_SOCIAL_WEIGHT_RATING = 0.5;
export const FRIENDS_SOCIAL_WEIGHT_SUPPORT = 0.35;
export const FRIENDS_SOCIAL_WEIGHT_RECENCY = 0.15;
/** media_entries has no reliable movie/show watched_at; rating dates are not stored. */
export const FRIENDS_SOCIAL_RECENCY_AVAILABLE = false;

/**
 * Dynamic See All / list initial cap from distinct contributing friends.
 * 0→0, 1→10, 2→15, …, 5+→30.
 */
export function resolveFriendsContributingInitialLimit(contributingFriendCount) {
  const count = Math.max(0, Number(contributingFriendCount) || 0);
  if (count === 0) {
    return 0;
  }
  return Math.min(FRIENDS_RECOMMEND_SEE_ALL_MAX_INITIAL, 5 + count * 5);
}

/**
 * See All initial window: min(eligible ranked total, contributing-friend cap).
 */
export function resolveFriendsSeeAllInitialLimit(totalCandidates, contributingFriendCount = 0) {
  const total = Math.max(0, Number(totalCandidates) || 0);
  const cap = resolveFriendsContributingInitialLimit(contributingFriendCount);
  return Math.min(total, cap);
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
    const contributorKeys = Array.isArray(row.contributor_keys)
      ? row.contributor_keys
      : (Array.isArray(row.contributorKeys) ? row.contributorKeys : []);
    byId.set(id, {
      id,
      mediaKind: kind,
      friendCount,
      averageRating,
      daysSinceWatched: finiteNumber(row.daysSinceWatched ?? row.days_since_watched),
      friendUserIds: Array.isArray(row.friendUserIds) ? row.friendUserIds : [],
      contributorKeys: contributorKeys
        .map((value) => String(value || '').trim())
        .filter(Boolean),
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
 * Distinct contributors on the given candidate rows.
 * Uses friendUserIds (activity) or opaque contributorKeys (RPC) — never requires raw UUIDs.
 * Returns null when neither key set is present.
 */
export function countContributingFriendsFromCandidates(candidates) {
  const ids = new Set();
  let sawId = false;
  (Array.isArray(candidates) ? candidates : []).forEach((row) => {
    const userIds = Array.isArray(row?.friendUserIds) ? row.friendUserIds : [];
    const keys = Array.isArray(row?.contributorKeys) ? row.contributorKeys : [];
    const list = userIds.length ? userIds : keys;
    list.forEach((value) => {
      const id = String(value || '').trim();
      if (!id) {
        return;
      }
      sawId = true;
      ids.add(id);
    });
  });
  if (!sawId) {
    return null;
  }
  return ids.size;
}

/**
 * Resolve contributing-friend universe for limits / support score.
 * Prefer post-filter eligible keys/ids so excluded-only friends do not inflate limits.
 * Fall back to RPC pool count only when per-candidate keys are unavailable.
 */
export function resolveContributingFriendCount(candidates, explicitCount = null) {
  const fromKeys = countContributingFriendsFromCandidates(candidates);
  if (fromKeys != null) {
    return fromKeys;
  }
  if (explicitCount != null && Number.isFinite(Number(explicitCount))) {
    return Math.max(0, Number(explicitCount) || 0);
  }
  const list = Array.isArray(candidates) ? candidates : [];
  if (!list.length) {
    return 0;
  }
  let maxFriends = 0;
  list.forEach((row) => {
    maxFriends = Math.max(maxFriends, Math.max(0, Number(row.friendCount) || 0));
  });
  return maxFriends;
}

export function resolveContributingFriendCountSource(candidates, explicitCount = null) {
  if (countContributingFriendsFromCandidates(candidates) != null) {
    return 'eligible_keys';
  }
  if (explicitCount != null && Number.isFinite(Number(explicitCount))) {
    return 'rpc_pool';
  }
  return 'estimate_max_friend_count';
}

/**
 * Discover rail + See All pagination plan against production helpers.
 */
export function planFriendsDisplayWindows(totalCandidates, contributingFriendCount, {
  railLimit = FRIENDS_RECOMMEND_RAIL_LIMIT,
  pageSize = FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE,
} = {}) {
  const total = Math.max(0, Number(totalCandidates) || 0);
  const rail = Math.min(Math.max(0, Number(railLimit) || 0), total);
  const initial = resolveFriendsSeeAllInitialLimit(total, contributingFriendCount);
  const steps = [];
  let visible = initial;
  steps.push({
    visible,
    added: initial,
    hasMore: visible < total,
  });
  while (visible < total) {
    const next = resolveFriendsSeeAllNextLimit(visible, total, pageSize);
    const added = next - visible;
    visible = next;
    steps.push({
      visible,
      added,
      hasMore: visible < total,
    });
    if (added <= 0) {
      break;
    }
  }
  return {
    total,
    railCount: rail,
    seeAllInitial: initial,
    pageSize: Math.max(1, Number(pageSize) || FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE),
    steps,
    finalVisible: visible,
  };
}

export function clampFriendsSocialScore(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, value));
}

export function computeFriendsRatingScore(averageRating) {
  const avg = finiteNumber(averageRating);
  if (avg == null) {
    return 0;
  }
  return clampFriendsSocialScore(avg * 10);
}

export function computeFriendsSupportScore(friendCount, contributingFriendCount) {
  const friends = Math.max(0, Number(friendCount) || 0);
  const universe = Math.max(0, Number(contributingFriendCount) || 0);
  if (friends <= 0 || universe <= 0) {
    return 0;
  }
  const denom = Math.log1p(universe);
  if (!(denom > 0) || !Number.isFinite(denom)) {
    return 0;
  }
  return clampFriendsSocialScore((100 * Math.log1p(friends)) / denom);
}

/**
 * Reliable watch-age recency only. Invalid / missing dates return null (do not invent).
 * Note: Number(null)===0, so null/undefined must be rejected before coercion.
 */
export function computeFriendsRecencyScore(daysSinceWatched) {
  if (daysSinceWatched == null || daysSinceWatched === '') {
    return null;
  }
  const days = finiteNumber(daysSinceWatched);
  if (days == null || days < 0) {
    return null;
  }
  return clampFriendsSocialScore(100 * Math.exp(-days / 90));
}

/**
 * Social Recommendation Score (Most Liked only). Independent of V4.9 / Seenzo Match.
 * When recency is unavailable, rating+support weights are renormalized by /0.85.
 */
export function computeFriendsSocialScore({
  averageRating,
  friendCount,
  contributingFriendCount,
  daysSinceWatched = null,
  recencyAvailable = FRIENDS_SOCIAL_RECENCY_AVAILABLE,
} = {}) {
  const ratingScore = computeFriendsRatingScore(averageRating);
  const supportScore = computeFriendsSupportScore(friendCount, contributingFriendCount);
  let recencyScore = null;
  let usedRecency = false;
  if (recencyAvailable) {
    recencyScore = computeFriendsRecencyScore(daysSinceWatched);
    usedRecency = recencyScore != null;
  }

  let raw;
  if (usedRecency) {
    raw = ratingScore * FRIENDS_SOCIAL_WEIGHT_RATING
      + supportScore * FRIENDS_SOCIAL_WEIGHT_SUPPORT
      + recencyScore * FRIENDS_SOCIAL_WEIGHT_RECENCY;
  } else {
    raw = (ratingScore * FRIENDS_SOCIAL_WEIGHT_RATING
      + supportScore * FRIENDS_SOCIAL_WEIGHT_SUPPORT)
      / (FRIENDS_SOCIAL_WEIGHT_RATING + FRIENDS_SOCIAL_WEIGHT_SUPPORT);
  }

  return {
    socialScore: Math.round(clampFriendsSocialScore(raw)),
    ratingScore,
    supportScore,
    recencyScore: usedRecency ? recencyScore : null,
    usedRecency,
  };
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

/**
 * Bucket exclusion for diagnostics (no ranking change).
 * watched_or_rated | other_exclusion | null
 */
export function classifyFriendsExclusionReason(mediaId, {
  mediaKind = 'movie',
  moviesState = {},
  showsState = {},
  showRatings = {},
  resolveShow,
  media = null,
} = {}) {
  const kind = normalizeMediaKind(mediaKind);
  if (!isExcludedFromFriendsRecommendations(mediaId, {
    mediaKind: kind,
    moviesState,
    showsState,
    showRatings,
    resolveShow,
    media,
  })) {
    return null;
  }

  if (kind === 'show') {
    const entry = showsState?.[mediaId];
    const rated = finiteNumber(entry?.rating) != null
      || finiteNumber(showRatings?.[mediaId]) != null;
    const watched = Boolean(entry?.watched)
      || (Array.isArray(entry?.watchedEpisodeIds) && entry.watchedEpisodeIds.length > 0)
      || entry?.intent === 'watching'
      || entry?.intent === 'dropped';
    if (rated || watched) {
      return 'watched_or_rated';
    }
    return 'other_exclusion';
  }

  const entry = moviesState?.[mediaId];
  if (entry?.watched || finiteNumber(entry?.rating) != null) {
    return 'watched_or_rated';
  }
  return 'other_exclusion';
}

export function summarizeFriendsExclusionCounts(candidates, options = {}) {
  let watchedOrRated = 0;
  let otherExclusion = 0;
  let eligible = 0;
  (Array.isArray(candidates) ? candidates : []).forEach((row) => {
    const reason = classifyFriendsExclusionReason(row.id, {
      ...options,
      mediaKind: row.mediaKind || options.mediaKind,
      media: row.media || null,
    });
    if (!reason) {
      eligible += 1;
      return;
    }
    if (reason === 'watched_or_rated') {
      watchedOrRated += 1;
      return;
    }
    otherExclusion += 1;
  });
  return {
    total: Array.isArray(candidates) ? candidates.length : 0,
    eligible,
    watchedOrRated,
    otherExclusion,
  };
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
 * Most Liked ranking via Social Recommendation Score.
 * Does not use the viewer's preference profile / V4.9.
 */
export function rankFriendsMostLiked(candidates, {
  contributingFriendCount = null,
  recencyAvailable = FRIENDS_SOCIAL_RECENCY_AVAILABLE,
} = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  const universe = resolveContributingFriendCount(list, contributingFriendCount);
  const scored = list.map((row) => {
    const parts = computeFriendsSocialScore({
      averageRating: row.averageRating,
      friendCount: row.friendCount,
      contributingFriendCount: universe,
      daysSinceWatched: row.daysSinceWatched,
      recencyAvailable,
    });
    return {
      ...row,
      socialScore: parts.socialScore,
      socialScoreParts: {
        ratingScore: parts.ratingScore,
        supportScore: parts.supportScore,
        recencyScore: parts.recencyScore,
        usedRecency: parts.usedRecency,
        contributingFriendCount: universe,
      },
    };
  });

  scored.sort((left, right) => {
    const byScore = (right.socialScore || 0) - (left.socialScore || 0);
    if (byScore) {
      return byScore;
    }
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
  return scored;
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
  // Compact avg for card detail lines (avoids truncation of long "person you follow" copy).
  const averageLabel = Number.isInteger(avg) ? String(avg) : avg.toFixed(1);
  return `${liked} · ${t('discover.friendsRec.friendsAverage', {
    average: averageLabel,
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
      socialScore: row.socialScore ?? null,
      socialScoreParts: row.socialScoreParts || null,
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
  personalBuilder = buildDiscoverRecommendations,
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

  const ranked = personalBuilder(pool, {
    profile,
    mediaKind: kind,
    moviesState,
    showsState,
    showRatings,
    resolveShow,
    limit,
    t,
    // Friends pool + Most Liked stay social; personal For You keeps score order.
    applyInterestDiversity: false,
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
      // `reason` stays the personal reason when available.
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
  contributingFriendCount = null,
  recencyAvailable = FRIENDS_SOCIAL_RECENCY_AVAILABLE,
  t = null,
} = {}) {
  const ranked = rankFriendsMostLiked(candidates, {
    contributingFriendCount,
    recencyAvailable,
  });
  const sliced = Number.isFinite(limit) ? ranked.slice(0, Math.max(0, limit)) : ranked;
  return {
    ready: true,
    reason: null,
    total: ranked.length,
    contributingFriendCount: resolveContributingFriendCount(candidates, contributingFriendCount),
    recencyAvailable: Boolean(recencyAvailable) && ranked.some((row) => row.socialScoreParts?.usedRecency),
    items: mapFriendsCandidatesToRailItems(sliced, {
      resolveMedia,
      t,
      includeMatch: false,
    }),
  };
}
