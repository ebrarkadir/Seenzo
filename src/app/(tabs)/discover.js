import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import DiscoverFriendsRecommendRail from '../../components/discover/DiscoverFriendsRecommendRail';
import DiscoverRecommendRail, {
  DiscoverBrowseHeading,
  DiscoverSectionDivider,
} from '../../components/discover/DiscoverRecommendRail';
import PosterGrid from '../../components/media/PosterGrid';
import PosterTile from '../../components/media/PosterTile';
import EmptyState from '../../components/ui/EmptyState';
import SearchField from '../../components/ui/SearchField';
import SegmentedControl from '../../components/ui/SegmentedControl';
import { mediaGenreLine } from '../../data/labels';
import {
  rememberMovie,
  rememberMovieBatch,
  rememberShow,
  rememberShowBatch,
  resolveMovie,
  resolveShow,
  useMediaRevision,
} from '../../data/mediaLibrary';
import { beginDiscoverLoad } from '../../diagnostics/discoverLoad';
import useFriendsRecommendations, {
  FRIENDS_REC_MODE_MOST_LIKED,
} from '../../hooks/useFriendsRecommendations';
import { useProfile } from '../../profile/ProfileContext';
import {
  recommendationMoviePool,
  recommendationShowPool,
  searchMoviesPage,
  searchShowsPage,
  trendingMoviesPage,
  trendingShowsPage,
} from '../../services/trakt/catalog';
import { getTraktConfigStatus } from '../../services/trakt/config';
import { mergeCatalogPage } from '../../services/trakt/normalize';
import { createBrowseRequestGate, normalizeSearchQuery, rankSearchResults } from '../../services/trakt/searchRelevance';
import { colors, spacing, typography } from '../../theme';
import {
  DISCOVER_RECOMMEND_RAIL_LIMIT,
  discoverPreferenceMessage,
} from '../../tracking/discoverRecommendations';
import { logDiscoverRanking } from '../../tracking/discoverDiagnostics';
import {
  PREFERENCE_CONFIDENCE_HISTORY,
  buildPreferenceProfile,
  preferenceGenrePoolSlugs,
} from '../../tracking/preferenceProfile';
import {
  buildDiscoverRecommendationsRuntime,
  useRecommendEngine,
} from '../../tracking/recommendEngineRuntime';
import { useTracking } from '../../tracking/TrackingContext';
import {
  isMovieWatchlisted,
  isShowWatchlisted,
  movieBookmarkVisible,
  showBookmarkVisible,
} from '../../tracking/watchlist';

/** Spend budget on related+genre interest coverage; keep trending/popular as a thin base. */
const RAIL_POOL = { trendingPages: 1, popularPages: 1 };

export default function DiscoverScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams();
  const routeType = params.type === 'movie' || params.type === 'tv' ? params.type : 'tv';
  const [manualFilter, setManualFilter] = useState(null);
  const filter = manualFilter && manualFilter.routeType === routeType ? manualFilter.value : routeType;
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [moviePool, setMoviePool] = useState([]);
  const [showPool, setShowPool] = useState([]);
  const [moviePoolLoading, setMoviePoolLoading] = useState(routeType === 'movie');
  const [showPoolLoading, setShowPoolLoading] = useState(routeType !== 'movie');
  const [moviePoolError, setMoviePoolError] = useState(null);
  const [showPoolError, setShowPoolError] = useState(null);
  const [friendsMode, setFriendsMode] = useState(FRIENDS_REC_MODE_MOST_LIKED);
  const [requestGate] = useState(createBrowseRequestGate);
  const [resultKey, setResultKey] = useState(null);
  const recommendRunId = useRef(0);
  const recommendEngine = useRecommendEngine();
  const config = getTraktConfigStatus();
  const {
    shows: trackedShows,
    movies: trackedMovies,
    showRatings,
    toggleShowWatchlist,
    toggleMovieWatchlist,
  } = useTracking();
  const { favorites } = useProfile();
  const searchText = normalizeSearchQuery(query);
  const searching = searchText.length > 0;
  const pendingSearch = searchText !== debounced;
  const browseKey = JSON.stringify([filter, debounced]);
  const resultCurrent = !pendingSearch && resultKey === browseKey;
  const displayLoading = !resultCurrent || loading;
  const visibleItems = useMemo(() => {
    if (!resultCurrent) return [];
    return searching ? rankSearchResults(items, debounced) : items;
  }, [resultCurrent, searching, items, debounced]);
  const isMovieFilter = filter === 'movie';
  const friendsMediaKind = isMovieFilter ? 'movie' : 'show';
  const friendsRec = useFriendsRecommendations({
    mediaKind: friendsMediaKind,
    mode: friendsMode,
    surface: 'rail',
    enabled: !searching,
  });

  useFocusEffect(
    useCallback(() => {
      if (searching || !friendsRec.signedIn) {
        return undefined;
      }
      friendsRec.refresh({ force: false });
      return undefined;
      // refresh identity is stable enough via hook; avoid thrashing on every render.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [friendsRec.signedIn, searching])
  );

  const mediaRevision = useMediaRevision();
  const favoriteMovieIds = useMemo(
    () => (favorites?.movies || []).map((item) => item.mediaId).filter(Boolean),
    [favorites]
  );
  const favoriteShowIds = useMemo(
    () => (favorites?.shows || []).map((item) => item.mediaId).filter(Boolean),
    [favorites]
  );

  const movieProfile = useMemo(() => {
    if (mediaRevision < 0) {
      return { ready: false, reason: 'boot' };
    }
    return buildPreferenceProfile(
      { movies: trackedMovies },
      {
        mediaKind: 'movie',
        resolveMovie,
        favoriteMovieIds,
      }
    );
  }, [trackedMovies, favoriteMovieIds, mediaRevision]);

  const showProfile = useMemo(() => {
    if (mediaRevision < 0) {
      return { ready: false, reason: 'boot' };
    }
    return buildPreferenceProfile(
      { shows: trackedShows, showRatings },
      {
        mediaKind: 'show',
        resolveShow,
        favoriteShowIds,
      }
    );
  }, [favoriteShowIds, mediaRevision, showRatings, trackedShows]);

  const movieRecommendations = useMemo(() => {
    const engineKey = `${recommendEngine.mode}:${recommendEngine.revision}`;
    return buildDiscoverRecommendationsRuntime(moviePool, {
      profile: movieProfile,
      mediaKind: 'movie',
      moviesState: trackedMovies,
      limit: DISCOVER_RECOMMEND_RAIL_LIMIT,
      t,
      engineKey,
      engineMode: recommendEngine.mode,
    });
  }, [moviePool, movieProfile, recommendEngine.mode, recommendEngine.revision, t, trackedMovies]);

  const showRecommendations = useMemo(() => {
    const engineKey = `${recommendEngine.mode}:${recommendEngine.revision}`;
    const next = buildDiscoverRecommendationsRuntime(showPool, {
      profile: showProfile,
      mediaKind: 'show',
      showsState: trackedShows,
      showRatings,
      resolveShow,
      limit: DISCOVER_RECOMMEND_RAIL_LIMIT,
      t,
      engineKey,
      engineMode: recommendEngine.mode,
    });
    logDiscoverRanking({
      mediaKind: 'show',
      surface: 'rail',
      profile: showProfile,
      recommendations: next,
      pool: showPool,
      limit: 20,
    });
    return next;
  }, [recommendEngine.mode, recommendEngine.revision, showPool, showProfile, showRatings, t, trackedShows]);

  const onQuery = setQuery;

  useEffect(() => {
    if (!pendingSearch) return undefined;
    const timer = setTimeout(() => setDebounced(searchText), searching ? 400 : 0);
    return () => clearTimeout(timer);
  }, [pendingSearch, searchText, searching]);

  const moviePoolKey = movieProfile.ready
    ? `m:${recommendEngine.mode}:r${recommendEngine.revision}:${(movieProfile.topRatedSeeds || []).map((seed) => seed.traktId).join(',')}:${preferenceGenrePoolSlugs(movieProfile).join(',')}`
    : `m:${recommendEngine.mode}:r${recommendEngine.revision}:base`;
  const showPoolKey = showProfile.ready
    ? `s:${recommendEngine.mode}:r${recommendEngine.revision}:${(showProfile.topRatedSeeds || []).map((seed) => seed.traktId).join(',')}:${preferenceGenrePoolSlugs(showProfile).join(',')}`
    : `s:${recommendEngine.mode}:r${recommendEngine.revision}:base`;
  const activePoolKey = isMovieFilter ? moviePoolKey : showPoolKey;

  useEffect(() => {
    if (!config.ready || searching) {
      return undefined;
    }
    // Depend on activePoolKey only — not profile object identity. mediaRevision
    // rebuilds profiles for ranking via useMemo, but must not cancel in-flight
    // pool fetches (that left the recommend spinner stuck true forever).
    const runId = recommendRunId.current + 1;
    recommendRunId.current = runId;
    let cancelled = false;
    const mediaKind = isMovieFilter ? 'movie' : 'show';
    const profile = isMovieFilter ? movieProfile : showProfile;
    // Initial / SegmentedControl own the spinner; keep prior rail visible while
    // poolKey refreshes (stale-while-revalidate). Always clear in finally.
    const load = beginDiscoverLoad({
      surface: 'rail',
      mediaKind,
      poolKey: activePoolKey,
      mediaRevision,
      profileReady: profile.ready,
    });
    const task = isMovieFilter
      ? recommendationMoviePool({
        ...RAIL_POOL,
        profile: profile.ready ? profile : null,
      })
      : recommendationShowPool({
        ...RAIL_POOL,
        profile: profile.ready ? profile : null,
      });
    task
      .then((items) => {
        if (cancelled || recommendRunId.current !== runId) {
          load.end({ ok: true, cancelled: true, poolSize: items?.length ?? null });
          return;
        }
        if (isMovieFilter) {
          setMoviePool(items);
          setMoviePoolError(null);
          rememberMovieBatch(items);
        } else {
          setShowPool(items);
          setShowPoolError(null);
          rememberShowBatch(items);
        }
        load.end({ ok: true, poolSize: items?.length ?? 0 });
      })
      .catch((requestError) => {
        if (cancelled || recommendRunId.current !== runId) {
          load.end({
            ok: false,
            cancelled: true,
            errorCode: requestError?.code || 'error',
          });
          return;
        }
        if (isMovieFilter) {
          setMoviePoolError(requestError);
          setMoviePool([]);
        } else {
          setShowPoolError(requestError);
          setShowPool([]);
        }
        load.end({
          ok: false,
          errorCode: requestError?.code || 'error',
        });
      })
      .finally(() => {
        if (cancelled || recommendRunId.current !== runId) {
          return;
        }
        if (isMovieFilter) {
          setMoviePoolLoading(false);
        } else {
          setShowPoolLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // movieProfile/showProfile intentionally omitted: ranking useMemos track them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePoolKey, config.ready, isMovieFilter, searching]);

  useEffect(() => {
    if (!config.ready || pendingSearch) return undefined;
    const gate = requestGate;
    const generation = gate.begin();
    // Loading UI is derived via resultCurrent/displayLoading while browseKey is in flight.
    // Avoid synchronous setState here (react-hooks/set-state-in-effect).
    const task = debounced
      ? filter === 'tv'
        ? searchShowsPage(debounced, 1)
        : searchMoviesPage(debounced, 1)
      : filter === 'tv'
        ? trendingShowsPage(1)
        : trendingMoviesPage(1);
    task
      .then((result) => {
        if (!gate.isCurrent(generation)) return;
        gate.completeFirst(generation, result.page);
        setItems(mergeCatalogPage([], result.items));
        setPage(result.page);
        setPageCount(result.pageCount);
        setError(null);
        setResultKey(browseKey);
        setLoading(false);
      })
      .catch((requestError) => {
        if (!gate.isCurrent(generation)) return;
        setItems([]);
        setPage(1);
        setPageCount(1);
        setError(requestError);
        setResultKey(browseKey);
        setLoading(false);
      });
    return () => gate.cancel(generation);
  }, [config.ready, debounced, filter, pendingSearch, browseKey, requestGate]);

  const loadMore = () => {
    if (!config.ready || displayLoading || page >= pageCount) return;
    const gate = requestGate;
    const nextPage = page + 1;
    const generation = gate.tryNext(nextPage);
    if (generation === null) return;
    let loadedPage;
    const task = debounced
      ? filter === 'tv'
        ? searchShowsPage(debounced, nextPage)
        : searchMoviesPage(debounced, nextPage)
      : filter === 'tv'
        ? trendingShowsPage(nextPage)
        : trendingMoviesPage(nextPage);
    setLoading(true);
    task
      .then((result) => {
        if (!gate.isCurrent(generation)) return;
        loadedPage = result.page;
        setItems((current) => mergeCatalogPage(current, result.items));
        setPage(result.page);
        setPageCount(result.pageCount);
        setError(null);
      })
      .catch((requestError) => {
        if (gate.isCurrent(generation)) setError(requestError);
      })
      .finally(() => {
        if (gate.finishNext(generation, loadedPage)) setLoading(false);
      });
  };

  const openItem = (item) => {
    if (filter === 'tv') {
      rememberShow(item);
      router.push(`/show/${item.id}`);
      return;
    }
    rememberMovie(item);
    router.push(`/movie/${item.id}`);
  };

  const bookmarkItem = (item) => {
    if (filter === 'tv') {
      rememberShow(item);
      toggleShowWatchlist(item.id);
      return;
    }
    rememberMovie(item);
    toggleMovieWatchlist(item.id);
  };

  const openRecommended = (row) => {
    const item = row.media || row.item;
    if (String(row.id || '').startsWith('trakt-show-')) {
      rememberShow(item);
      router.push(`/show/${row.id}`);
      return;
    }
    rememberMovie(item);
    router.push(`/movie/${row.id}`);
  };

  const bookmarkRecommended = (row) => {
    const item = row.media || row.item;
    if (String(row.id || '').startsWith('trakt-show-')) {
      rememberShow(item);
      toggleShowWatchlist(row.id);
      return;
    }
    rememberMovie(item);
    toggleMovieWatchlist(row.id);
  };

  const openSeeAll = (type) => {
    router.push({
      pathname: '/discover/recommendations',
      params: { type },
    });
  };

  const openFriendsSeeAll = () => {
    router.push({
      pathname: '/discover/friends-recommendations',
      params: {
        type: isMovieFilter ? 'movie' : 'show',
        mode: friendsMode,
      },
    });
  };

  const poolLoading = isMovieFilter ? moviePoolLoading : showPoolLoading;
  const poolError = isMovieFilter ? moviePoolError : showPoolError;
  const activeProfile = isMovieFilter ? movieProfile : showProfile;
  const activeRecommendations = isMovieFilter ? movieRecommendations : showRecommendations;
  const canSeeAll = !searching
    && !poolLoading
    && activeProfile.ready
    && activeRecommendations.total > 0;

  const header = (
    <View>
      <SearchField value={query} onChangeText={onQuery} placeholder={t('discover.search')} />
      <SegmentedControl
        value={filter}
        onChange={(value) => {
          if (value === filter) return;
          setManualFilter({ routeType, value });
          if (value === 'movie' && moviePool.length === 0) {
            setMoviePoolLoading(true);
          }
          if (value === 'tv' && showPool.length === 0) {
            setShowPoolLoading(true);
          }
        }}
        options={[
          { value: 'tv', label: t('discover.shows') },
          { value: 'movie', label: t('discover.movies') },
        ]}
      />
      {!searching ? (
        <View>
          {isMovieFilter ? (
            <DiscoverRecommendRail
              title={t('discover.recommendedMovies')}
              loading={moviePoolLoading}
              subtitle={
                !moviePoolLoading
                && movieProfile.ready
                && movieProfile.confidence === PREFERENCE_CONFIDENCE_HISTORY
                  ? t('discover.basedOnWatchingHistory')
                  : null
              }
              coldStartMessage={
                !moviePoolLoading && !movieProfile.ready
                  ? discoverPreferenceMessage(t, movieProfile)
                  : null
              }
              emptyMessage={
                movieProfile.ready && !movieRecommendations.items.length
                  ? t('discover.noRecommendations')
                  : null
              }
              items={movieRecommendations.items}
              showSeeAll={canSeeAll}
              onSeeAll={() => openSeeAll('movie')}
              getWatchState={(row) => {
                const entry = trackedMovies[row.id];
                return {
                  tracked: Boolean(entry?.saved),
                  watchlisted: isMovieWatchlisted(entry),
                  bookmark: movieBookmarkVisible(entry),
                };
              }}
              onOpen={openRecommended}
              onBookmark={bookmarkRecommended}
            />
          ) : (
            <DiscoverRecommendRail
              title={t('discover.recommendedShows')}
              loading={showPoolLoading}
              subtitle={
                !showPoolLoading
                && showProfile.ready
                && showProfile.confidence === PREFERENCE_CONFIDENCE_HISTORY
                  ? t('discover.basedOnWatchingHistory')
                  : null
              }
              coldStartMessage={
                !showPoolLoading && !showProfile.ready
                  ? discoverPreferenceMessage(t, showProfile)
                  : null
              }
              emptyMessage={
                showProfile.ready && !showRecommendations.items.length
                  ? t('discover.noRecommendations')
                  : null
              }
              items={showRecommendations.items}
              showSeeAll={canSeeAll}
              onSeeAll={() => openSeeAll('show')}
              getWatchState={(row) => {
                const entry = trackedShows[row.id];
                return {
                  tracked: Boolean(entry),
                  watchlisted: isShowWatchlisted(entry),
                  bookmark: showBookmarkVisible(entry),
                };
              }}
              onOpen={openRecommended}
              onBookmark={bookmarkRecommended}
            />
          )}
          {poolError ? (
            <Text style={errorStyle}>
              {t(`trakt.errors.${poolError.code}`, {
                status: poolError.status ?? '',
                seconds: poolError.retryAfter ?? '',
              })}
            </Text>
          ) : null}
          {friendsRec.signedIn ? (
            <DiscoverFriendsRecommendRail
              mode={friendsMode}
              onModeChange={setFriendsMode}
              loading={friendsRec.loading}
              profile={friendsRec.profile}
              items={friendsRec.items}
              candidateCount={friendsRec.candidateCount}
              error={friendsRec.error}
              signedIn={friendsRec.signedIn}
              showSeeAll={
                !friendsRec.loading
                && friendsRec.candidateCount > 0
                && (
                  friendsMode === FRIENDS_REC_MODE_MOST_LIKED
                  || friendsRec.profile?.ready
                )
                && friendsRec.items.length > 0
              }
              onSeeAll={openFriendsSeeAll}
              getWatchState={(row) => {
                if (isMovieFilter) {
                  const entry = trackedMovies[row.id];
                  return {
                    tracked: Boolean(entry?.saved),
                    watchlisted: isMovieWatchlisted(entry),
                    bookmark: movieBookmarkVisible(entry),
                  };
                }
                const entry = trackedShows[row.id];
                return {
                  tracked: Boolean(entry),
                  watchlisted: isShowWatchlisted(entry),
                  bookmark: showBookmarkVisible(entry),
                };
              }}
              onOpen={openRecommended}
              onBookmark={bookmarkRecommended}
            />
          ) : null}
          <DiscoverSectionDivider />
          <DiscoverBrowseHeading label={t('discover.trendingNow')} />
        </View>
      ) : null}
      {displayLoading ? <ActivityIndicator color={colors.primary} style={{ marginBottom: spacing.sm }} /> : null}
      {resultCurrent && error ? (
        <Text style={errorStyle}>
          {t(`trakt.errors.${error.code}`, { status: error.status ?? '', seconds: error.retryAfter ?? '' })}
        </Text>
      ) : null}
    </View>
  );

  if (!config.ready) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <EmptyState title={t('discover.unavailableTitle')} body={t(`trakt.errors.${config.reason}`)} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <PosterGrid
        data={visibleItems}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        contentBottom={spacing.lg}
        onEndReached={loadMore}
        ListEmptyComponent={
          displayLoading ? null : <EmptyState title={t('discover.empty')} body={t('discover.emptyBody')} />
        }
        ListFooterComponent={
          resultCurrent && page < pageCount ? (
            <Text style={footerStyle} onPress={loadMore}>
              {t('discover.loadMore')}
            </Text>
          ) : null
        }
        renderItem={(item, size) => {
          const entry = filter === 'tv' ? trackedShows[item.id] : trackedMovies[item.id];
          const tracked = filter === 'tv' ? Boolean(entry) : Boolean(entry?.saved);
          const watchlisted = filter === 'tv' ? isShowWatchlisted(entry) : isMovieWatchlisted(entry);
          const bookmark = filter === 'tv' ? showBookmarkVisible(entry) : movieBookmarkVisible(entry);
          const genreLine = mediaGenreLine(t, item, { limit: 2 });
          const meta = [item.year, genreLine].filter(Boolean).join(' · ');
          return (
            <PosterTile
              posterPath={item.posterPath}
              title={item.title}
              meta={meta || null}
              badge={tracked ? t('discover.inLibrary') : null}
              watchlisted={watchlisted}
              bookmarkLabel={t(watchlisted ? 'watchlist.remove' : 'watchlist.add', { title: item.title })}
              onBookmark={bookmark ? () => bookmarkItem(item) : null}
              width={size.width}
              height={size.height}
              onPress={() => openItem(item)}
            />
          );
        }}
      />
    </View>
  );
}

const errorStyle = {
  ...typography.caption,
  color: colors.favorite,
  marginHorizontal: spacing.md,
  marginBottom: spacing.sm,
};


const footerStyle = {
  ...typography.body,
  color: colors.primary,
  textAlign: 'center',
  padding: spacing.md,
};
