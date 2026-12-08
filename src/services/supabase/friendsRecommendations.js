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
import {
  isFriendsLikedMediaRpcUnavailableError as classifyFriendsLikedMediaRpcUnavailableError,
  parseFriendsLikedMediaRpcPayload,
  resolveSupabaseProjectRef,
  safeFriendsRpcErrorCode,
} from './friendsLikedMediaRpc';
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
/** Bump when pool rules / scoring contract change so V2 cache cannot mix with V3. */
export const FRIENDS_REC_CACHE_VERSION = 3;

export {
  countHighRatedUniqueByKind,
  classifyFriendsLikedMediaRpcUnavailableError as isFriendsLikedMediaRpcUnavailableError,
  parseFriendsLikedMediaRpcPayload,
  resolveSupabaseProjectRef,
  safeFriendsRpcErrorCode,
};

let cache = null;
let inflight = null;

function markCoded(code, cause) {
  const error = new Error(code);
  error.code = code;
  error.cause = cause;
  return error;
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

/**
 * Read-only production cache snapshot for DEV diagnostics (no secrets / no user PII).
 */
export function peekFriendsRecommendationsCache() {
  if (!cache || cache.version !== FRIENDS_REC_CACHE_VERSION) {
    return {
      present: false,
      hit: false,
      source: null,
      fallbackUsed: false,
      fallbackReason: null,
      rpcErrorCode: null,
      fetchedAt: null,
      ageMs: null,
      userMatched: null,
      byKindKeys: [],
      version: FRIENDS_REC_CACHE_VERSION,
      minRating: FRIENDS_LIKE_MIN_RATING,
    };
  }
  return {
    present: true,
    hit: true,
    source: cache.source || null,
    fallbackUsed: Boolean(cache.fallbackUsed),
    fallbackReason: cache.fallbackReason || null,
    rpcErrorCode: cache.rpcErrorCode || null,
    fetchedAt: cache.fetchedAt || null,
    ageMs: cache.fetchedAt ? Math.max(0, Date.now() - cache.fetchedAt) : null,
    ttlMs: FRIENDS_REC_CACHE_TTL_MS,
    byKindKeys: Object.keys(cache.byKind || {}),
    uniqueCounts: cache.uniqueCounts || null,
    version: cache.version,
    minRating: cache.minRating ?? FRIENDS_LIKE_MIN_RATING,
  };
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
    if (classifyFriendsLikedMediaRpcUnavailableError(error)) {
      throw markCoded('friends_liked_media_unavailable', error);
    }
    throw markCoded('friends_rec_fetch_failed', error);
  }
  let payload;
  try {
    payload = parseFriendsLikedMediaRpcPayload(data);
  } catch (parseError) {
    throw markCoded('friends_liked_media_invalid_payload', parseError);
  }
  return {
    items: payload.items,
    totalCount: payload.totalCount,
    contributingFriendCount: payload.contributingFriendCount,
    hasMore: payload.hasMore,
    nextCursor: payload.nextCursor,
    source: payload.source || 'media_entries',
    minRating: payload.minRating,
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
  let contributingFriendCount = null;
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
    if (page.contributingFriendCount != null) {
      contributingFriendCount = page.contributingFriendCount;
    }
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
    contributingFriendCount,
    pageCount,
    truncated,
    poolComplete: !truncated && collected.length >= totalCount,
    source: 'media_entries',
    minRating,
    cacheVersion: FRIENDS_REC_CACHE_VERSION,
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
    && cache.version === FRIENDS_REC_CACHE_VERSION
    && cache.minRating === FRIENDS_LIKE_MIN_RATING
    && cache.userId === userId
    && (now - cache.fetchedAt) < FRIENDS_REC_CACHE_TTL_MS
    && cache.byKind?.[kind]
  ) {
    return {
      ...cache.byKind[kind],
      fromCache: true,
      source: cache.source,
      fallbackUsed: Boolean(cache.fallbackUsed),
      fallbackReason: cache.fallbackReason || null,
      rpcErrorCode: cache.rpcErrorCode || null,
      cacheAgeMs: Math.max(0, now - cache.fetchedAt),
      cacheVersion: cache.version,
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
        contributingFriendCount: liked.contributingFriendCount,
        truncated: liked.truncated,
        poolComplete: liked.poolComplete,
        pageCount: liked.pageCount,
        uniqueCounts: {
          movie: kind === 'movie' ? liked.candidates.length : (cache?.uniqueCounts?.movie || 0),
          show: kind === 'show' ? liked.candidates.length : (cache?.uniqueCounts?.show || 0),
        },
      };
      cache = {
        version: FRIENDS_REC_CACHE_VERSION,
        minRating: FRIENDS_LIKE_MIN_RATING,
        userId,
        fetchedAt: Date.now(),
        source: 'media_entries',
        fallbackUsed: false,
        fallbackReason: null,
        rpcErrorCode: null,
        byKind: {
          ...(cache?.userId === userId && cache?.version === FRIENDS_REC_CACHE_VERSION
            ? cache.byKind
            : {}),
          [kind]: nextKind,
        },
        uniqueCounts: nextKind.uniqueCounts,
        events: null,
      };
      return {
        ...nextKind,
        fromCache: false,
        source: 'media_entries',
        fallbackUsed: false,
        fallbackReason: null,
        rpcErrorCode: null,
        cacheVersion: FRIENDS_REC_CACHE_VERSION,
      };
    } catch (error) {
      if (!classifyFriendsLikedMediaRpcUnavailableError(error)) {
        throw error;
      }
      // Controlled fallback — activity feed only, never merged with media_entries.
      const rpcErrorCode = safeFriendsRpcErrorCode(error.cause || error);
      const fallback = await fetchActivityFeedFallback({ supabase });
      const movieCandidates = aggregateFriendsLikedMedia(fallback.events, {
        mediaKind: 'movie',
        minRating: FRIENDS_LIKE_MIN_RATING,
      });
      const showCandidates = aggregateFriendsLikedMedia(fallback.events, {
        mediaKind: 'show',
        minRating: FRIENDS_LIKE_MIN_RATING,
      });
      const byKind = {
        movie: {
          candidates: movieCandidates,
          totalCount: movieCandidates.length,
          contributingFriendCount: null,
          truncated: fallback.truncated,
          poolComplete: fallback.feedExhausted && !fallback.truncated,
          pageCount: fallback.pageCount,
          uniqueCounts: fallback.uniqueCounts,
        },
        show: {
          candidates: showCandidates,
          totalCount: showCandidates.length,
          contributingFriendCount: null,
          truncated: fallback.truncated,
          poolComplete: fallback.feedExhausted && !fallback.truncated,
          pageCount: fallback.pageCount,
          uniqueCounts: fallback.uniqueCounts,
        },
      };
      cache = {
        version: FRIENDS_REC_CACHE_VERSION,
        minRating: FRIENDS_LIKE_MIN_RATING,
        userId,
        fetchedAt: Date.now(),
        source: 'activity_feed',
        fallbackUsed: true,
        fallbackReason: 'rpc_unavailable',
        rpcErrorCode,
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
        fallbackUsed: true,
        fallbackReason: 'rpc_unavailable',
        rpcErrorCode,
        cacheVersion: FRIENDS_REC_CACHE_VERSION,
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

/**
 * DEV/diagnostics: fetch media_entries RPC for one kind without reading/writing production cache.
 */
export async function fetchFriendsLikedMediaRpcUncached({
  mediaKind = 'movie',
  minRating = FRIENDS_LIKE_MIN_RATING,
  pageSize = FRIENDS_REC_LIKED_MEDIA_PAGE_SIZE,
  maxItems = FRIENDS_REC_LIKED_MEDIA_MAX,
} = {}) {
  const supabase = getSupabase();
  if (!supabase) {
    throw markCoded('config');
  }
  await requireUserId(supabase);
  return fetchAllLikedMediaForKind({
    supabase,
    mediaKind,
    minRating,
    pageSize,
    maxItems,
  });
}

/**
 * DEV/diagnostics: fetch activity-feed candidates without reading/writing production cache.
 */
export async function fetchFriendsActivityCandidatesUncached({
  maxPages = FRIENDS_REC_MAX_PAGES,
  pageSize = FRIENDS_REC_ACTIVITY_PAGE_SIZE,
  targetUniquePerKind = FRIENDS_REC_TARGET_UNIQUE_PER_KIND,
  mediaKind = null,
} = {}) {
  const supabase = getSupabase();
  if (!supabase) {
    throw markCoded('config');
  }
  await requireUserId(supabase);
  const fallback = await fetchActivityFeedFallback({
    supabase,
    maxPages,
    pageSize,
    targetUniquePerKind,
  });
  const movieCandidates = aggregateFriendsLikedMedia(fallback.events, { mediaKind: 'movie' });
  const showCandidates = aggregateFriendsLikedMedia(fallback.events, { mediaKind: 'show' });
  const byKind = {
    movie: movieCandidates,
    show: showCandidates,
  };
  const kind = mediaKind === 'show' || mediaKind === 'tv'
    ? 'show'
    : (mediaKind === 'movie' ? 'movie' : null);
  return {
    events: fallback.events,
    truncated: fallback.truncated,
    pageCount: fallback.pageCount,
    uniqueCounts: fallback.uniqueCounts,
    feedExhausted: fallback.feedExhausted,
    source: 'activity_feed',
    byKind,
    candidates: kind ? byKind[kind] : null,
    ceilings: {
      maxPages,
      pageSize,
      targetUniquePerKind,
      note: 'Activity feed stops early when unique ≥8 targets are met or pages stagnate; not a full DB dump.',
    },
  };
}

/**
 * DEV/diagnostics: one-shot RPC health probe (authenticated session). Does not touch production cache.
 */
export async function probeFriendsLikedMediaRpc({ mediaKind = 'movie' } = {}) {
  const supabase = getSupabase();
  const projectRef = resolveSupabaseProjectRef(process.env.EXPO_PUBLIC_SUPABASE_URL);
  if (!supabase) {
    return {
      projectRef,
      authenticated: false,
      rpcStatus: 'config',
      source: null,
      fallbackUsed: false,
      fallbackReason: null,
      rpcErrorCode: 'config',
      totalCount: null,
      itemCount: null,
    };
  }

  let authenticated = false;
  try {
    await requireUserId(supabase);
    authenticated = true;
  } catch (error) {
    return {
      projectRef,
      authenticated: false,
      rpcStatus: 'unauthenticated',
      source: null,
      fallbackUsed: false,
      fallbackReason: null,
      rpcErrorCode: safeFriendsRpcErrorCode(error),
      totalCount: null,
      itemCount: null,
    };
  }

  try {
    const page = await fetchLikedMediaPage({
      supabase,
      mediaKind: mediaKind === 'show' || mediaKind === 'tv' ? 'show' : 'movie',
      minRating: FRIENDS_LIKE_MIN_RATING,
      limit: 1,
      cursorMediaId: null,
    });
    return {
      projectRef,
      authenticated,
      rpcStatus: 'ok',
      source: page.source || 'media_entries',
      fallbackUsed: false,
      fallbackReason: null,
      rpcErrorCode: null,
      totalCount: page.totalCount,
      itemCount: page.items.length,
      hasMore: page.hasMore,
    };
  } catch (error) {
    const unavailable = classifyFriendsLikedMediaRpcUnavailableError(error);
    return {
      projectRef,
      authenticated,
      rpcStatus: unavailable ? 'unavailable' : 'error',
      source: null,
      fallbackUsed: false,
      fallbackReason: unavailable ? 'rpc_unavailable' : null,
      rpcErrorCode: safeFriendsRpcErrorCode(error.cause || error),
      totalCount: null,
      itemCount: null,
    };
  }
}
