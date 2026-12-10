/**
 * DEV-only From Friends V3 diagnostics.
 * Uses the signed-in Supabase session. Never writes tracking / never uses service role.
 * Compare / uncached probes do not read or write the production friends-rec cache.
 */

import {
  FRIENDS_REC_ACTIVITY_PAGE_SIZE,
  FRIENDS_REC_LIKED_MEDIA_MAX,
  FRIENDS_REC_LIKED_MEDIA_PAGE_SIZE,
  FRIENDS_REC_MAX_PAGES,
  FRIENDS_REC_TARGET_UNIQUE_PER_KIND,
  fetchFriendsActivityCandidatesUncached,
  fetchFriendsLikedMediaRpcUncached,
  hydrateFriendsLikedMedia,
  peekFriendsRecommendationsCache,
  probeFriendsLikedMediaRpc,
  resolveFriendsMediaFromLibrary,
  resolveSupabaseProjectRef,
} from '../services/supabase/friendsRecommendations';
import { compareFriendsCandidateIdSets } from '../services/supabase/friendsLikedMediaRpc';
import {
  FRIENDS_LIKE_MIN_RATING,
  FRIENDS_RECOMMEND_RAIL_LIMIT,
  FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE,
  FRIENDS_SOCIAL_RECENCY_AVAILABLE,
  buildFriendsMostLikedRecommendations,
  filterFriendsLikedCandidates,
  resolveContributingFriendCount,
  resolveContributingFriendCountSource,
  resolveFriendsContributingInitialLimit,
  resolveFriendsSeeAllInitialLimit,
  summarizeFriendsExclusionCounts,
} from '../tracking/friendsRecommendations';
import { resolveMovie, resolveShow } from '../data/mediaLibrary';
import { buildPreferenceProfile } from '../tracking/preferenceProfile';

import { buildFriendsForYouRecommendationsRuntime } from '../tracking/recommendEngineRuntime';
import { V5_ENGINE_VERSION } from '../tracking/v5/constants';

const TOP_N = 20;

function kindLabel(kind) {
  return kind === 'show' ? 'show' : 'movie';
}

function attachMedia(candidates, mediaMap, mediaKind) {
  return (Array.isArray(candidates) ? candidates : []).map((row) => ({
    ...row,
    media: mediaMap.get(row.id)
      || resolveFriendsMediaFromLibrary(row.id, mediaKind)
      || null,
  }));
}

function mapRankedRows(items, { includeMatch = false } = {}) {
  return (Array.isArray(items) ? items : []).map((row, index) => ({
    position: index + 1,
    id: row.id,
    title: row.media?.title || row.item?.title || row.title || row.id,
    friendCount: row.friendCount ?? 0,
    averageRating: row.averageRating ?? null,
    socialScore: row.socialScore ?? null,
    socialScoreParts: row.socialScoreParts || null,
    matchPercent: includeMatch
      ? (row.matchPercent ?? (row.match?.available ? row.match.percent : null))
      : null,
    score: includeMatch ? (row.score ?? null) : null,
  }));
}

async function hydrateWithStats(candidates) {
  const list = Array.isArray(candidates) ? candidates : [];
  const mediaMap = await hydrateFriendsLikedMedia(list);
  let hydrationFailed = 0;
  list.forEach((row) => {
    if (!row?.id) {
      return;
    }
    const media = mediaMap.get(row.id)
      || resolveFriendsMediaFromLibrary(row.id, row.mediaKind);
    if (!media?.title) {
      hydrationFailed += 1;
    }
  });
  return { mediaMap, hydrationFailed };
}

function buildKindReport({
  mediaKind,
  activityCandidates,
  rpcResult,
  activityMeta,
  moviesState,
  showsState,
  showRatings,
  profile,
  t,
}) {
  const kind = kindLabel(mediaKind);
  const rpcCandidates = rpcResult?.candidates || [];
  const compare = compareFriendsCandidateIdSets(activityCandidates, rpcCandidates);

  const exclusion = summarizeFriendsExclusionCounts(rpcCandidates, {
    mediaKind: kind,
    moviesState,
    showsState,
    showRatings,
    resolveShow,
  });

  const withMedia = attachMedia(rpcCandidates, new Map(), kind);
  const eligible = filterFriendsLikedCandidates(withMedia, {
    mediaKind: kind,
    moviesState,
    showsState,
    showRatings,
    resolveShow,
  });

  const contributingFriendCount = resolveContributingFriendCount(
    eligible,
    rpcResult?.contributingFriendCount
  );

  return {
    mediaKind: kind,
    minRating: FRIENDS_LIKE_MIN_RATING,
    contributingFriendCount,
    contributingFriendCountSource: resolveContributingFriendCountSource(
      eligible,
      rpcResult?.contributingFriendCount
    ),
    rpcPoolContributingFriendCount: rpcResult?.contributingFriendCount ?? null,
    initialDisplayLimit: resolveFriendsContributingInitialLimit(contributingFriendCount),
    recencyAvailable: FRIENDS_SOCIAL_RECENCY_AVAILABLE,
    ceilings: {
      rpcMaxItems: FRIENDS_REC_LIKED_MEDIA_MAX,
      rpcPageSize: FRIENDS_REC_LIKED_MEDIA_PAGE_SIZE,
      activityMaxPages: FRIENDS_REC_MAX_PAGES,
      activityPageSize: FRIENDS_REC_ACTIVITY_PAGE_SIZE,
      activityTargetUniquePerKind: FRIENDS_REC_TARGET_UNIQUE_PER_KIND,
      activityTruncated: Boolean(activityMeta?.truncated),
      activityFeedExhausted: Boolean(activityMeta?.feedExhausted),
      rpcTruncated: Boolean(rpcResult?.truncated),
      rpcPoolComplete: Boolean(rpcResult?.poolComplete),
      note: 'Ceilings differ: activity may stop early; RPC caps at 500/kind. Counts are loaded samples, not a full DB census.',
    },
    activityCandidateCount: compare.activityCount,
    rpcCandidateCount: compare.rpcCount,
    rpcTotalCount: rpcResult?.totalCount ?? null,
    rpcContributingFriendCount: rpcResult?.contributingFriendCount ?? null,
    rpcPageCount: rpcResult?.pageCount ?? null,
    rpcLoadedUnique: rpcCandidates.length,
    sharedCount: compare.sharedCount,
    onlyActivityCount: compare.onlyActivityCount,
    onlyRpcCount: compare.onlyRpcCount,
    excludedWatchedOrRated: exclusion.watchedOrRated,
    excludedOther: exclusion.otherExclusion,
    eligibleBeforeHydration: exclusion.eligible,
    eligible,
    profileReady: Boolean(profile?.ready),
    profileReason: profile?.reason || null,
    engineVersion: V5_ENGINE_VERSION,
    t,
  };
}

async function rankKindReport(base, {
  moviesState,
  showsState,
  showRatings,
  profile,
  t,
}) {
  const kind = base.mediaKind;
  const { mediaMap, hydrationFailed } = await hydrateWithStats(base.eligible);
  const hydratedEligible = attachMedia(base.eligible, mediaMap, kind).map((row) => ({
    ...row,
    media: row.media || mediaMap.get(row.id) || null,
  }));
  const filteredEligible = filterFriendsLikedCandidates(hydratedEligible, {
    mediaKind: kind,
    moviesState,
    showsState,
    showRatings,
    resolveShow,
  });

  const mostLiked = buildFriendsMostLikedRecommendations(filteredEligible, {
    resolveMedia: (id) => mediaMap.get(id) || resolveFriendsMediaFromLibrary(id, kind),
    limit: filteredEligible.length,
    contributingFriendCount: base.contributingFriendCount,
    recencyAvailable: FRIENDS_SOCIAL_RECENCY_AVAILABLE,
    t,
  });

  let forYou = {
    ready: false,
    reason: profile?.ready ? null : (profile?.reason || 'insufficient_ratings'),
    items: [],
    total: 0,
    candidateCount: filteredEligible.length,
  };
  let forYouDroppedByEngine = 0;

  if (profile?.ready) {
    forYou = {
      ...buildFriendsForYouRecommendationsRuntime(filteredEligible, {
        profile,
        mediaKind: kind,
        moviesState,
        showsState,
        showRatings,
        resolveShow,
        resolveMedia: (id) => mediaMap.get(id) || resolveFriendsMediaFromLibrary(id, kind),
        limit: filteredEligible.length,
        t,
      }),
      candidateCount: filteredEligible.length,
    };
    forYouDroppedByEngine = Math.max(0, filteredEligible.length - (forYou.total || forYou.items.length || 0));
  }

  const mostLikedTop = mapRankedRows(mostLiked.items.slice(0, TOP_N), { includeMatch: false });
  const forYouTop = mapRankedRows((forYou.items || []).slice(0, TOP_N), { includeMatch: true });

  return {
    ...base,
    hydrationFailed,
    mostLikedEligibleCount: mostLiked.total ?? mostLiked.items.length,
    forYouEligibleCount: forYou.total ?? (forYou.items || []).length,
    forYouInputCount: filteredEligible.length,
    forYouDroppedByEngine,
    discoverRailCount: Math.min(FRIENDS_RECOMMEND_RAIL_LIMIT, mostLiked.items.length),
    seeAllTotalCount: mostLiked.total ?? mostLiked.items.length,
    seeAllInitialWindow: resolveFriendsSeeAllInitialLimit(
      mostLiked.items.length,
      base.contributingFriendCount
    ),
    seeAllPageSize: FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE,
    mostLikedTop,
    forYouTop,
    forYouReady: forYou.ready !== false,
    forYouReason: forYou.reason || null,
  };
}

export function getFriendsDiagnosticsConnectionStub() {
  return {
    projectRef: resolveSupabaseProjectRef(process.env.EXPO_PUBLIC_SUPABASE_URL),
    productionCache: peekFriendsRecommendationsCache(),
  };
}

/**
 * Probe RPC + production cache snapshot. Does not mutate production cache.
 */
export async function runFriendsDiagnosticsProbe({ mediaKind = 'movie' } = {}) {
  const probe = await probeFriendsLikedMediaRpc({ mediaKind });
  return {
    ...probe,
    productionCache: peekFriendsRecommendationsCache(),
    probedAt: Date.now(),
  };
}

/**
 * Uncached RPC refresh for diagnostics (does not write production cache).
 */
export async function runFriendsDiagnosticsRefreshUncached({ mediaKind = 'movie' } = {}) {
  const kind = kindLabel(mediaKind);
  const started = Date.now();
  try {
    const rpc = await fetchFriendsLikedMediaRpcUncached({ mediaKind: kind });
    return {
      ok: true,
      mediaKind: kind,
      source: 'media_entries',
      fallbackUsed: false,
      rpcStatus: 'ok',
      totalCount: rpc.totalCount,
      loadedUnique: rpc.candidates.length,
      pageCount: rpc.pageCount,
      truncated: rpc.truncated,
      poolComplete: rpc.poolComplete,
      elapsedMs: Date.now() - started,
      productionCache: peekFriendsRecommendationsCache(),
    };
  } catch (error) {
    return {
      ok: false,
      mediaKind: kind,
      source: null,
      fallbackUsed: false,
      rpcStatus: error?.code || 'error',
      rpcErrorCode: error?.code || error?.cause?.code || 'unknown',
      elapsedMs: Date.now() - started,
      productionCache: peekFriendsRecommendationsCache(),
    };
  }
}

/**
 * Full activity vs RPC compare + Most Liked / For You tops. No production cache I/O.
 */
export async function runFriendsSourcesCompare({
  moviesState = {},
  showsState = {},
  showRatings = {},
  favoriteMovieIds = [],
  favoriteShowIds = [],
  t = null,
} = {}) {
  const started = Date.now();
  const connection = await probeFriendsLikedMediaRpc({ mediaKind: 'movie' });

  const [activity, rpcMovie, rpcShow] = await Promise.all([
    fetchFriendsActivityCandidatesUncached(),
    fetchFriendsLikedMediaRpcUncached({ mediaKind: 'movie' }),
    fetchFriendsLikedMediaRpcUncached({ mediaKind: 'show' }),
  ]);

  const movieProfile = buildPreferenceProfile(
    { movies: moviesState },
    {
      mediaKind: 'movie',
      resolveMovie,
      favoriteMovieIds,
    }
  );
  const showProfile = buildPreferenceProfile(
    { shows: showsState, showRatings },
    {
      mediaKind: 'show',
      resolveShow,
      favoriteShowIds,
    }
  );

  const movieBase = buildKindReport({
    mediaKind: 'movie',
    activityCandidates: activity.byKind.movie,
    rpcResult: rpcMovie,
    activityMeta: activity,
    moviesState,
    showsState,
    showRatings,
    profile: movieProfile,
    t,
  });
  const showBase = buildKindReport({
    mediaKind: 'show',
    activityCandidates: activity.byKind.show,
    rpcResult: rpcShow,
    activityMeta: activity,
    moviesState,
    showsState,
    showRatings,
    profile: showProfile,
    t,
  });

  const [movie, show] = await Promise.all([
    rankKindReport(movieBase, {
      moviesState,
      showsState,
      showRatings,
      profile: movieProfile,
      t,
    }),
    rankKindReport(showBase, {
      moviesState,
      showsState,
      showRatings,
      profile: showProfile,
      t,
    }),
  ]);

  return {
    connection: {
      ...connection,
      productionCache: peekFriendsRecommendationsCache(),
    },
    ceilingsNote: movie.ceilings.note,
    activityMeta: {
      pageCount: activity.pageCount,
      truncated: activity.truncated,
      feedExhausted: activity.feedExhausted,
      uniqueCounts: activity.uniqueCounts,
      ceilings: activity.ceilings,
    },
    movie,
    show,
    elapsedMs: Date.now() - started,
    comparedAt: Date.now(),
  };
}
