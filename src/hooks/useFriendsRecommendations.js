import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAuth } from '../auth/AuthContext';
import {
  fetchFollowingLikedCandidates,
  hydrateFriendsLikedMedia,
  invalidateFriendsRecommendationsCache,
  resolveFriendsMediaFromLibrary,
} from '../services/supabase/friendsRecommendations';
import { useTracking } from '../tracking/TrackingContext';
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
  resolveFriendsSeeAllNextLimit,
} from '../tracking/friendsRecommendations';
import {
  resolveMovie,
  resolveShow,
  useMediaRevision,
} from '../data/mediaLibrary';
import { buildPreferenceProfile } from '../tracking/preferenceProfile';
import { buildFriendsForYouRecommendationsRuntime } from '../tracking/recommendEngineRuntime';
import { useProfile } from '../profile/ProfileContext';

export const FRIENDS_REC_MODE_MOST_LIKED = 'mostLiked';
export const FRIENDS_REC_MODE_FOR_YOU = 'forYou';

function normalizeMode(value) {
  return value === FRIENDS_REC_MODE_FOR_YOU
    ? FRIENDS_REC_MODE_FOR_YOU
    : FRIENDS_REC_MODE_MOST_LIKED;
}

/**
 * Shared Discover + See All data for "From friends" recommendations.
 * Pool source: media_entries RPC when deployed, else activity-feed fallback.
 */
export default function useFriendsRecommendations({
  mediaKind = 'movie',
  mode: modeProp = FRIENDS_REC_MODE_MOST_LIKED,
  limit: limitProp = null,
  surface = 'rail',
  enabled = true,
} = {}) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const {
    shows: trackedShows,
    movies: trackedMovies,
    showRatings,
    demoMode,
  } = useTracking();
  const { favorites } = useProfile();
  const mediaRevision = useMediaRevision();
  const userId = session?.user?.id || null;
  const signedIn = Boolean(userId) && !demoMode;
  const kind = mediaKind === 'show' || mediaKind === 'tv' ? 'show' : 'movie';
  const mode = normalizeMode(modeProp);
  const isSeeAll = surface === 'seeAll';

  const [rawCandidates, setRawCandidates] = useState([]);
  const [hydrated, setHydrated] = useState({});
  const [loading, setLoading] = useState(Boolean(enabled && signedIn));
  const [hydrating, setHydrating] = useState(false);
  const [error, setError] = useState(null);
  const [truncated, setTruncated] = useState(false);
  const [poolComplete, setPoolComplete] = useState(true);
  const [source, setSource] = useState(null);
  const [fallbackUsed, setFallbackUsed] = useState(false);
  const [fallbackReason, setFallbackReason] = useState(null);
  const [rpcErrorCode, setRpcErrorCode] = useState(null);
  const [rpcContributingFriendCount, setRpcContributingFriendCount] = useState(null);
  const [poolTruncated, setPoolTruncated] = useState(false);
  const [uniqueCounts, setUniqueCounts] = useState({ movie: 0, show: 0 });
  const runId = useRef(0);
  const hydrateRunId = useRef(0);

  const favoriteIds = useMemo(() => {
    const list = kind === 'show' ? favorites?.shows : favorites?.movies;
    return (list || []).map((item) => item.mediaId).filter(Boolean);
  }, [favorites, kind]);

  const profile = useMemo(() => {
    if (!signedIn || mediaRevision < 0) {
      return { ready: false, reason: 'boot' };
    }
    if (kind === 'show') {
      return buildPreferenceProfile(
        { shows: trackedShows, showRatings },
        {
          mediaKind: 'show',
          resolveShow,
          favoriteShowIds: favoriteIds,
        }
      );
    }
    return buildPreferenceProfile(
      { movies: trackedMovies },
      {
        mediaKind: 'movie',
        resolveMovie,
        favoriteMovieIds: favoriteIds,
      }
    );
  }, [
    favoriteIds,
    kind,
    mediaRevision,
    showRatings,
    signedIn,
    trackedMovies,
    trackedShows,
  ]);

  const refresh = useCallback(async ({ force = false } = {}) => {
    if (!enabled || !signedIn) {
      setRawCandidates([]);
      setHydrated({});
      setError(null);
      setLoading(false);
      setHydrating(false);
      setUniqueCounts({ movie: 0, show: 0 });
      setPoolComplete(true);
      setSource(null);
      setFallbackUsed(false);
      setFallbackReason(null);
      setRpcErrorCode(null);
      setRpcContributingFriendCount(null);
      setPoolTruncated(false);
      return;
    }
    const current = runId.current + 1;
    runId.current = current;
    setLoading((prev) => (force || rawCandidates.length === 0 ? true : prev));
    try {
      if (force) {
        invalidateFriendsRecommendationsCache();
      }
      const result = await fetchFollowingLikedCandidates({
        mediaKind: kind,
        forceRefresh: force,
      });
      if (runId.current !== current) {
        return;
      }
      setRawCandidates(result.candidates || []);
      setTruncated(Boolean(result.truncated));
      setPoolTruncated(Boolean(result.truncated));
      setPoolComplete(Boolean(result.poolComplete));
      setUniqueCounts(result.uniqueCounts || { movie: 0, show: 0 });
      setSource(result.source || null);
      setFallbackUsed(Boolean(result.fallbackUsed));
      setFallbackReason(result.fallbackReason || null);
      setRpcErrorCode(result.rpcErrorCode || null);
      setRpcContributingFriendCount(
        result.contributingFriendCount == null ? null : result.contributingFriendCount
      );
      setError(null);
    } catch (requestError) {
      if (runId.current !== current) {
        return;
      }
      setRawCandidates([]);
      setHydrated({});
      setUniqueCounts({ movie: 0, show: 0 });
      setPoolComplete(true);
      setSource(null);
      setFallbackUsed(false);
      setFallbackReason(null);
      setRpcErrorCode(requestError?.code || requestError?.cause?.code || null);
      setRpcContributingFriendCount(null);
      setPoolTruncated(false);
      setError(requestError);
    } finally {
      if (runId.current === current) {
        setLoading(false);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, kind, signedIn]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) {
        refresh({ force: false });
      }
    });
    return () => {
      active = false;
    };
  }, [refresh]);

  useEffect(() => {
    if (!enabled || !signedIn || loading) {
      return undefined;
    }
    const list = Array.isArray(rawCandidates) ? rawCandidates : [];
    const current = hydrateRunId.current + 1;
    hydrateRunId.current = current;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled || hydrateRunId.current !== current) {
        return;
      }
      if (!list.length) {
        setHydrated({});
        setHydrating(false);
        return;
      }
      setHydrating(true);
      hydrateFriendsLikedMedia(list)
        .then((mediaMap) => {
          if (cancelled || hydrateRunId.current !== current) {
            return;
          }
          const next = {};
          mediaMap.forEach((media, id) => {
            next[id] = media;
          });
          setHydrated(next);
        })
        .catch(() => {
          // Keep prior hydrated map; missing titles still render safely.
        })
        .finally(() => {
          if (!cancelled && hydrateRunId.current === current) {
            setHydrating(false);
          }
        });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, loading, rawCandidates, signedIn]);

  const candidates = useMemo(() => {
    const withMedia = (Array.isArray(rawCandidates) ? rawCandidates : []).map((row) => ({
      ...row,
      media: hydrated[row.id]
        || resolveFriendsMediaFromLibrary(row.id, kind)
        || null,
    }));
    return filterFriendsLikedCandidates(withMedia, {
      mediaKind: kind,
      moviesState: trackedMovies,
      showsState: trackedShows,
      showRatings,
      resolveShow,
    });
  }, [hydrated, kind, rawCandidates, showRatings, trackedMovies, trackedShows]);

  const resolveMedia = useCallback((id) => (
    hydrated[id]
    || resolveFriendsMediaFromLibrary(id, kind)
    || null
  ), [hydrated, kind]);

  const contributingFriendCount = useMemo(
    () => resolveContributingFriendCount(candidates, rpcContributingFriendCount),
    [candidates, rpcContributingFriendCount]
  );

  const contributingFriendCountSource = useMemo(
    () => resolveContributingFriendCountSource(candidates, rpcContributingFriendCount),
    [candidates, rpcContributingFriendCount]
  );

  const initialDisplayLimit = useMemo(
    () => resolveFriendsContributingInitialLimit(contributingFriendCount),
    [contributingFriendCount]
  );

  // Always rank the full eligible pool; apply Discover rail / See All caps after ranking.
  const rankLimit = useMemo(() => {
    if (limitProp != null && Number.isFinite(limitProp)) {
      return Math.max(0, limitProp);
    }
    if (isSeeAll) {
      return candidates.length;
    }
    return FRIENDS_RECOMMEND_RAIL_LIMIT;
  }, [candidates.length, isSeeAll, limitProp]);

  const result = useMemo(() => {
    if (!signedIn) {
      return {
        ready: false,
        reason: 'signed_out',
        items: [],
        total: 0,
        candidateCount: 0,
      };
    }
    if (mode === FRIENDS_REC_MODE_FOR_YOU) {
      if (!profile.ready) {
        return {
          ready: false,
          reason: profile.reason || 'insufficient_ratings',
          items: [],
          total: candidates.length,
          candidateCount: candidates.length,
        };
      }
      return {
        ...buildFriendsForYouRecommendationsRuntime(candidates, {
          profile,
          mediaKind: kind,
          moviesState: trackedMovies,
          showsState: trackedShows,
          showRatings,
          resolveShow,
          resolveMedia,
          limit: rankLimit,
          t,
        }),
        candidateCount: candidates.length,
      };
    }
    return {
      ...buildFriendsMostLikedRecommendations(candidates, {
        resolveMedia,
        limit: rankLimit,
        contributingFriendCount,
        recencyAvailable: FRIENDS_SOCIAL_RECENCY_AVAILABLE,
        t,
      }),
      candidateCount: candidates.length,
    };
  }, [
    candidates,
    contributingFriendCount,
    kind,
    mode,
    profile,
    rankLimit,
    resolveMedia,
    showRatings,
    signedIn,
    t,
    trackedMovies,
    trackedShows,
  ]);

  const items = result.items || [];
  const seeAllInitialLimit = resolveFriendsSeeAllInitialLimit(
    items.length,
    contributingFriendCount
  );

  return {
    signedIn,
    loading: loading || hydrating,
    error,
    truncated: truncated || poolTruncated,
    poolComplete,
    feedExhausted: poolComplete,
    uniqueCounts,
    source,
    fallbackUsed,
    fallbackReason,
    rpcErrorCode,
    contributingFriendCount,
    contributingFriendCountSource,
    initialDisplayLimit,
    minRating: FRIENDS_LIKE_MIN_RATING,
    recencyAvailable: FRIENDS_SOCIAL_RECENCY_AVAILABLE,
    mode,
    mediaKind: kind,
    profile,
    candidates,
    items,
    ready: result.ready !== false || mode === FRIENDS_REC_MODE_MOST_LIKED,
    reason: result.reason || null,
    total: result.total ?? items.length,
    candidateCount: result.candidateCount ?? candidates.length,
    seeAllInitialLimit,
    seeAllPageSize: FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE,
    refresh,
  };
}

export {
  FRIENDS_RECOMMEND_RAIL_LIMIT,
  FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE,
  normalizeMode,
  resolveFriendsContributingInitialLimit,
  resolveFriendsSeeAllInitialLimit,
  resolveFriendsSeeAllNextLimit,
};
