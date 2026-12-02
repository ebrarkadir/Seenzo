/**
 * From Friends data layer.
 * Preferred source: list_following_liked_media (current media_entries ratings).
 * Fallback: list_following_activity_filtered ratings feed when RPC is missing.
 * Never merges the two sources in one pool.
 */

import { getSupabase } from './client';
import {
  isSocialV5FeedUnavailableError,
  normalizeActivityEventRow,
} from './socialActivity';
import { hydrateMovie, hydrateShow } from '../trakt/catalog';
import { parseTraktMovieKey, parseTraktShowKey } from '../trakt/normalize';
import {
  rememberMovie,
  rememberShow,
  resolveMovie,
  resolveShow,
} from '../../data/mediaLibrary';
import {
  FRIENDS_LIKE_MIN_RATING,
  aggregateFriendsLikedMedia,
  countHighRatedUniqueByKind,
  friendsFeedTargetsMet,
  normalizeFriendsLikedRows,
} from '../../tracking/friendsRecommendations';

export const FRIENDS_REC_ACTIVITY_PAGE_SIZE = 30;
/** Legacy activity-feed ceiling (fallback only). */
export const FRIENDS_REC_MAX_PAGES = 50;
export const FRIENDS_REC_TARGET_UNIQUE_PER_KIND = 120;
/** Max aggregated titles pulled per media kind from the new RPC. */
export const FRIENDS_REC_LIKED_MEDIA_MAX = 500;
export const FRIENDS_REC_LIKED_MEDIA_PAGE_SIZE = 100;
export const FRIENDS_REC_CACHE_TTL_MS = 3 * 60 * 1000;

export { countHighRatedUniqueByKind };

let cache = null;
let inflight = null;

function markCoded(code, cause) {
  const error = new Error(code);
  error.code = code;
  error.cause = cause;
  return error;
}

export function isFriendsLikedMediaRpcUnavailableError(error) {
  return error?.code === 'friends_liked_media_unavailable'
    || /list_following_liked_media|PGRST202|404|schema cache/i.test(`${error?.message || ''} ${error?.code || ''}`);
}

async function requireUserId(supabase) {
  const local = await supabase.auth.getSession();
  const localId = local.data?.session?.user?.id;
  if (localId) {
    return localId;
  }
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user?.id) {
    throw markCoded('unauthenticated', error);
  }
  return data.user.id;
}

function normalizeLitePage(rows, limit) {
  const items = [];
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const normalized = normalizeActivityEventRow(row);
    if (!normalized) {
      return;
    }
    items.push(normalized);
  });
  const pageSize = Math.min(30, Math.max(1, limit));
  const lastRaw = rows[rows.length - 1] || null;
  return {
    items,
    cursorCreatedAt: lastRaw?.created_at || lastRaw?.createdAt || null,
    cursorId: lastRaw?.id || null,
    hasMore: rows.length >= pageSize,
  };
}

async function fetchRatingsActivityPage({
  supabase,
  limit,
  cursorCreatedAt,
  cursorId,
}) {
  const { data, error } = await supabase.rpc('list_following_activity_filtered', {
    p_filter: 'ratings',
    p_limit: limit,
    p_cursor_created_at: cursorCreatedAt,
    p_cursor_id: cursorId,
  });
  if (error) {
    if (isSocialV5FeedUnavailableError(error) || /list_following_activity_filtered|PGRST202|404/i.test(`${error.message || ''} ${error.code || ''}`)) {
      throw markCoded('social_v5_unavailable', error);
    }
    throw markCoded('friends_rec_fetch_failed', error);
  }
  return normalizeLitePage(Array.isArray(data) ? data : [], limit);
}

/**
 * Drop cached following-rating snapshots (follow/unfollow / forced refresh).
 */
export function invalidateFriendsRecommendationsCache() {
  cache = null;
  inflight = null;
}

async function fetchLikedMediaPage({
  supabase,
  mediaKind,
  minRating,
  limit,
  cursorMediaId,
}) {
  const { data, error } = await supabase.rpc('list_following_liked_media', {
    p_media_type: mediaKind,
    p_min_rating: minRating,
    p_limit: limit,
    p_cursor_media_id: cursorMediaId,
  });
  if (error) {
    if (isFriendsLikedMediaRpcUnavailableError(error)) {
      throw markCoded('friends_liked_media_unavailable', error);
    }
    throw markCoded('friends_rec_fetch_failed', error);
  }
  const payload = data && typeof data === 'object' ? data : {};
  const items = Array.isArray(payload.items) ? payload.items : [];
  return {
    items,
    totalCount: Math.max(0, Number(payload.total_count ?? payload.totalCount) || 0),
    hasMore: Boolean(payload.has_more ?? payload.hasMore),
    nextCursor: payload.next_cursor_media_id || payload.nextCursorMediaId || null,
    source: payload.source || 'media_entries',
  };
}

async function fetchAllLikedMediaForKind({
  supabase,
  mediaKind,
  minRating = FRIENDS_LIKE_MIN_RATING,
  pageSize = FRIENDS_REC_LIKED_MEDIA_PAGE_SIZE,
  maxItems = FRIENDS_REC_LIKED_MEDIA_MAX,
}) {
  const collected = [];
  let cursor = null;
  let totalCount = 0;
  let pageCount = 0;
  let truncated = false;

  while (collected.length < maxItems) {
    const remaining = maxItems - collected.length;
    const limit = Math.min(pageSize, remaining);
    const page = await fetchLikedMediaPage({
      supabase,
      mediaKind,
      minRating,
      limit,
      cursorMediaId: cursor,
    });
    pageCount += 1;
    totalCount = page.totalCount;
    collected.push(...page.items);
    if (!page.hasMore || !page.nextCursor || page.items.length === 0) {
      truncated = collected.length < totalCount;
      break;
    }
    if (page.nextCursor === cursor) {
      truncated = true;
      break;
    }
    cursor = page.nextCursor;
    if (collected.length >= maxItems && (page.hasMore || collected.length < totalCount)) {
      truncated = true;
      break;
    }
  }

  return {
    candidates: normalizeFriendsLikedRows(collected, { mediaKind }),
    totalCount,
    pageCount,
    truncated,
    poolComplete: !truncated && collected.length >= totalCount,
    source: 'media_entries',
  };
}

async function fetchActivityFeedFallback({
  maxPages = FRIENDS_REC_MAX_PAGES,
  pageSize = FRIENDS_REC_ACTIVITY_PAGE_SIZE,
  targetUniquePerKind = FRIENDS_REC_TARGET_UNIQUE_PER_KIND,
  supabase,
}) {
  const events = [];
  let cursorCreatedAt = null;
  let cursorId = null;
  let pageCount = 0;
  let truncated = false;
  let feedExhausted = false;
  const target = Math.max(20, Number(targetUniquePerKind) || FRIENDS_REC_TARGET_UNIQUE_PER_KIND);
  const STAGNANT_PAGES = 4;
  const MIN_PAGES_BEFORE_STAGNANT_STOP = 8;
  let prevMovie = 0;
  let prevShow = 0;
  let movieStagnant = 0;
  let showStagnant = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const result = await fetchRatingsActivityPage({
      supabase,
      limit: pageSize,
      cursorCreatedAt,
      cursorId,
    });
    pageCount += 1;
    events.push(...result.items);

    const uniqueCounts = countHighRatedUniqueByKind(events);
    if (uniqueCounts.movie > prevMovie) {
      movieStagnant = 0;
    } else {
      movieStagnant += 1;
    }
    if (uniqueCounts.show > prevShow) {
      showStagnant = 0;
    } else {
      showStagnant += 1;
    }
    prevMovie = uniqueCounts.movie;
    prevShow = uniqueCounts.show;

    if (!result.hasMore) {
      truncated = false;
      feedExhausted = true;
      break;
    }
    if (!result.cursorCreatedAt || !result.cursorId) {
      truncated = true;
      feedExhausted = false;
      break;
    }
    if (friendsFeedTargetsMet(uniqueCounts, target)) {
      truncated = true;
      feedExhausted = false;
      break;
    }
    if (pageCount >= MIN_PAGES_BEFORE_STAGNANT_STOP) {
      const movieSettled = uniqueCounts.movie >= target || movieStagnant >= STAGNANT_PAGES;
      const showSettled = uniqueCounts.show >= target || showStagnant >= STAGNANT_PAGES;
      if (movieSettled && showSettled) {
        truncated = true;
        feedExhausted = false;
        break;
      }
    }
    cursorCreatedAt = result.cursorCreatedAt;
    cursorId = result.cursorId;
    if (page === maxPages - 1) {
      truncated = true;
      feedExhausted = false;
    }
  }

  const uniqueCounts = countHighRatedUniqueByKind(events);
  return {
    events,
    truncated,
    pageCount,
    uniqueCounts,
    feedExhausted,
    source: 'activity_feed',
  };
}

/**
 * Load friend-liked candidates for one media kind.
 * Prefers media_entries RPC; falls back to activity feed without mixing.
 */
export async function fetchFollowingLikedCandidates({
  mediaKind = 'movie',
  forceRefresh = false,
} = {}) {
  const kind = mediaKind === 'show' || mediaKind === 'tv' ? 'show' : 'movie';
  const supabase = getSupabase();
  if (!supabase) {
    throw markCoded('config');
  }
  const userId = await requireUserId(supabase);
  const now = Date.now();

  if (
    !forceRefresh
    && cache
    && cache.userId === userId
    && (now - cache.fetchedAt) < FRIENDS_REC_CACHE_TTL_MS
    && cache.byKind?.[kind]
  ) {
    return {
      ...cache.byKind[kind],
      fromCache: true,
      source: cache.source,
    };
  }

  if (!forceRefresh && inflight && inflight.userId === userId && inflight.kind === kind) {
    return inflight.promise;
  }

  const promise = (async () => {
    try {
      const liked = await fetchAllLikedMediaForKind({
        supabase,
        mediaKind: kind,
      });
      const nextKind = {
        candidates: liked.candidates,
        totalCount: liked.totalCount,
        truncated: liked.truncated,
        poolComplete: liked.poolComplete,
        pageCount: liked.pageCount,
        uniqueCounts: {
          movie: kind === 'movie' ? liked.candidates.length : (cache?.uniqueCounts?.movie || 0),
          show: kind === 'show' ? liked.candidates.length : (cache?.uniqueCounts?.show || 0),
        },
      };
      cache = {
        userId,
        fetchedAt: Date.now(),
        source: 'media_entries',
        byKind: {
          ...(cache?.userId === userId ? cache.byKind : {}),
          [kind]: nextKind,
        },
        uniqueCounts: nextKind.uniqueCounts,
        events: null,
      };
      return {
        ...nextKind,
        fromCache: false,
        source: 'media_entries',
      };
    } catch (error) {
      if (!isFriendsLikedMediaRpcUnavailableError(error)) {
        throw error;
      }
      // Controlled fallback — activity feed only, never merged with media_entries.
      const fallback = await fetchActivityFeedFallback({ supabase });
      const movieCandidates = aggregateFriendsLikedMedia(fallback.events, { mediaKind: 'movie' });
      const showCandidates = aggregateFriendsLikedMedia(fallback.events, { mediaKind: 'show' });
      const byKind = {
        movie: {
          candidates: movieCandidates,
          totalCount: movieCandidates.length,
          truncated: fallback.truncated,
          poolComplete: fallback.feedExhausted && !fallback.truncated,
          pageCount: fallback.pageCount,
          uniqueCounts: fallback.uniqueCounts,
        },
        show: {
          candidates: showCandidates,
          totalCount: showCandidates.length,
          truncated: fallback.truncated,
          poolComplete: fallback.feedExhausted && !fallback.truncated,
          pageCount: fallback.pageCount,
          uniqueCounts: fallback.uniqueCounts,
        },
      };
      cache = {
        userId,
        fetchedAt: Date.now(),
        source: 'activity_feed',
        byKind,
        uniqueCounts: fallback.uniqueCounts,
        events: fallback.events,
        feedExhausted: fallback.feedExhausted,
        truncated: fallback.truncated,
        pageCount: fallback.pageCount,
      };
      return {
        ...byKind[kind],
        fromCache: false,
        source: 'activity_feed',
      };
    }
  })();

  inflight = { userId, kind, promise };
  try {
    return await promise;
  } finally {
    if (inflight?.promise === promise) {
      inflight = null;
    }
  }
}

/** @deprecated Prefer fetchFollowingLikedCandidates. Kept for transitional callers. */
export async function fetchFollowingRatingEvents(options = {}) {
  const result = await fetchFollowingLikedCandidates({
    mediaKind: 'movie',
    forceRefresh: options.forceRefresh,
  });
  if (cache?.source === 'activity_feed' && Array.isArray(cache.events)) {
    return {
      events: cache.events,
      fromCache: result.fromCache,
      truncated: cache.truncated,
      pageCount: cache.pageCount,
      uniqueCounts: cache.uniqueCounts,
      feedExhausted: cache.feedExhausted,
      source: 'activity_feed',
    };
  }
  // Synthetic events for callers that still aggregate — one synthetic actor per friend_count unit is wrong.
  // Return empty events and expose candidates via fetchFollowingLikedCandidates instead.
  return {
    events: [],
    candidates: result.candidates,
    fromCache: result.fromCache,
    truncated: result.truncated,
    pageCount: result.pageCount,
    uniqueCounts: result.uniqueCounts,
    feedExhausted: result.poolComplete,
    source: result.source,
  };
}

async function hydrateOne(mediaId, mediaKind) {
  if (mediaKind === 'show') {
    const cached = resolveShow(mediaId);
    if (cached?.title) {
      return cached;
    }
    const traktId = parseTraktShowKey(mediaId);
    if (!traktId) {
      return cached || null;
    }
    try {
      const media = await hydrateShow(traktId);
      if (media) {
        rememberShow(media);
      }
      return media || cached || null;
    } catch {
      return cached || null;
    }
  }

  const cached = resolveMovie(mediaId);
  if (cached?.title) {
    return cached;
  }
  const traktId = parseTraktMovieKey(mediaId);
  if (!traktId) {
    return cached || null;
  }
  try {
    const media = await hydrateMovie(traktId);
    if (media) {
      rememberMovie(media);
    }
    return media || cached || null;
  } catch {
    return cached || null;
  }
}

export async function hydrateFriendsLikedMedia(candidates, { concurrency = 6 } = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  const byId = new Map();
  let index = 0;

  async function worker() {
    while (index < list.length) {
      const current = index;
      index += 1;
      const row = list[current];
      if (!row?.id) {
        continue;
      }
      const media = await hydrateOne(row.id, row.mediaKind === 'show' ? 'show' : 'movie');
      if (media) {
        byId.set(row.id, media);
      }
    }
  }

  const workers = [];
  const count = Math.max(1, Math.min(concurrency, list.length || 1));
  for (let i = 0; i < count; i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return byId;
}

export function resolveFriendsMediaFromLibrary(mediaId, mediaKind) {
  if (mediaKind === 'show') {
    return resolveShow(mediaId) || null;
  }
  return resolveMovie(mediaId) || null;
}
