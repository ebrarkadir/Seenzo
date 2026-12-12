import { useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useTranslation } from 'react-i18next';

import RecommendationScreenHeader from '../../components/discover/RecommendationScreenHeader';
import PosterGrid from '../../components/media/PosterGrid';
import PosterTile, { RECOMMENDATION_GRID_GAP } from '../../components/media/PosterTile';
import { buildRecommendationCardMeta } from '../../components/media/recommendationCardMeta';
import EmptyState from '../../components/ui/EmptyState';
import SegmentedControl from '../../components/ui/SegmentedControl';
import {
  rememberMovie,
  rememberShow,
} from '../../data/mediaLibrary';
import useFriendsRecommendations, {
  FRIENDS_REC_MODE_FOR_YOU,
  FRIENDS_REC_MODE_MOST_LIKED,
  normalizeMode,
  resolveFriendsSeeAllNextLimit,
} from '../../hooks/useFriendsRecommendations';
import { colors, spacing, typography } from '../../theme';
import { discoverPreferenceMessage } from '../../tracking/discoverRecommendations';
import { useTracking } from '../../tracking/TrackingContext';
import {
  isMovieWatchlisted,
  isShowWatchlisted,
  movieBookmarkVisible,
  showBookmarkVisible,
} from '../../tracking/watchlist';

export default function DiscoverFriendsRecommendationsScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const params = useLocalSearchParams();
  const rawType = Array.isArray(params.type) ? params.type[0] : params.type;
  const mediaKind = rawType === 'show' || rawType === 'tv' ? 'show' : 'movie';
  const rawMode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const [mode, setMode] = useState(normalizeMode(rawMode));
  const [visibleCount, setVisibleCount] = useState(0);
  const {
    shows: trackedShows,
    movies: trackedMovies,
    toggleShowWatchlist,
    toggleMovieWatchlist,
  } = useTracking();

  const {
    signedIn,
    loading,
    error,
    profile,
    items,
    candidateCount,
    reason,
    seeAllInitialLimit,
    seeAllPageSize,
  } = useFriendsRecommendations({
    mediaKind,
    mode,
    surface: 'seeAll',
    enabled: true,
  });

  useLayoutEffect(() => {
    navigation.setOptions({ title: t('discover.friendsRec.title') });
  }, [navigation, t]);

  // Reset visible window when ranked list / mode / kind changes. Modes keep independent caps via reset.
  useEffect(() => {
    const initial = seeAllInitialLimit;
    let active = true;
    Promise.resolve().then(() => {
      if (active) {
        setVisibleCount(initial);
      }
    });
    return () => {
      active = false;
    };
  }, [seeAllInitialLimit, items, mode, mediaKind]);

  const openItem = (row) => {
    const item = row.media || row.item;
    if (mediaKind === 'show' || String(row.id || '').startsWith('trakt-show-')) {
      rememberShow(item);
      router.push(`/show/${row.id}`);
      return;
    }
    rememberMovie(item);
    router.push(`/movie/${row.id}`);
  };

  const bookmarkItem = (row) => {
    const item = row.media || row.item;
    if (mediaKind === 'show' || String(row.id || '').startsWith('trakt-show-')) {
      rememberShow(item);
      toggleShowWatchlist(row.id);
      return;
    }
    rememberMovie(item);
    toggleMovieWatchlist(row.id);
  };

  if (!signedIn) {
    return (
      <View style={styles.screen}>
        <EmptyState
          title={t('discover.friendsRec.signInTitle')}
          body={t('discover.friendsRec.signInBody')}
        />
      </View>
    );
  }

  const forYouCold = mode === FRIENDS_REC_MODE_FOR_YOU && !loading && profile && !profile.ready;
  const emptyTitle = error
    ? t('discover.friendsRec.errorTitle')
    : forYouCold
      ? t('discover.friendsRec.forYouTitle')
      : t('discover.friendsRec.emptyTitle');

  let emptyBody = t('discover.friendsRec.emptyNoLikes');
  if (error) {
    emptyBody = error.code === 'social_v5_unavailable'
      ? t('discover.friendsRec.unavailable')
      : t('discover.friendsRec.error');
  } else if (forYouCold) {
    emptyBody = candidateCount > 0
      ? t('discover.friendsRec.forYouNeedTaste')
      : discoverPreferenceMessage(t, profile) || t('discover.friendsRec.forYouNeedTaste');
  } else if (candidateCount > 0 && reason !== 'insufficient_ratings') {
    emptyBody = t('discover.friendsRec.emptyAllSeen');
  }

  const visibleItems = items.slice(0, Math.max(0, visibleCount));
  const hasMore = visibleCount < items.length;

  const loadMore = () => {
    if (!hasMore || loading) {
      return;
    }
    setVisibleCount((current) => resolveFriendsSeeAllNextLimit(
      current,
      items.length,
      seeAllPageSize
    ));
  };

  const header = (
    <View>
      <RecommendationScreenHeader
        blurb={t('discover.friendsRec.blurb')}
        showFitInfo={mode === FRIENDS_REC_MODE_FOR_YOU}
        fitExplanation={t('match.indexExplanation', {
          defaultValue: 'Fit is a 0–100 taste index, not a chance you will like a title.',
        })}
      />
      <SegmentedControl
        value={mode}
        onChange={setMode}
        options={[
          {
            value: FRIENDS_REC_MODE_MOST_LIKED,
            label: t('discover.friendsRec.modeMostLiked'),
          },
          {
            value: FRIENDS_REC_MODE_FOR_YOU,
            label: t('discover.friendsRec.modeForYou'),
          },
        ]}
      />
      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginBottom: spacing.sm }} />
      ) : null}
    </View>
  );

  return (
    <View style={styles.screen}>
      <PosterGrid
        data={visibleItems}
        keyExtractor={(row) => row.id}
        gap={RECOMMENDATION_GRID_GAP}
        ListHeaderComponent={header}
        contentBottom={spacing.lg}
        clearSystemInset
        onEndReached={loadMore}
        ListEmptyComponent={
          loading ? null : <EmptyState title={emptyTitle} body={emptyBody} />
        }
        ListFooterComponent={
          hasMore && !loading ? (
            <Text style={styles.loadMore} onPress={loadMore}>
              {t('discover.loadMore')}
            </Text>
          ) : null
        }
        renderItem={(row, size) => {
          const media = row.media || row.item || {};
          const entry = mediaKind === 'show' ? trackedShows[row.id] : trackedMovies[row.id];
          const tracked = mediaKind === 'show' ? Boolean(entry) : Boolean(entry?.saved);
          const watchlisted = mediaKind === 'show'
            ? isShowWatchlisted(entry)
            : isMovieWatchlisted(entry);
          const bookmark = mediaKind === 'show'
            ? showBookmarkVisible(entry)
            : movieBookmarkVisible(entry);
          const matchAvailable = mode === FRIENDS_REC_MODE_FOR_YOU
            && Boolean(row.match?.available)
            && row.matchPercent != null;
          const detail = mode === FRIENDS_REC_MODE_FOR_YOU
            ? (row.socialProof || row.friendsReason || null)
            : (row.socialProof || row.reason || null);
          const cardMeta = buildRecommendationCardMeta(t, media, row.genreLine);
          return (
            <PosterTile
              variant="recommendation"
              posterPath={media.posterPath}
              uri={media.poster}
              title={media.title || ''}
              metaLine={cardMeta.metaLine}
              rating={cardMeta.rating}
              detail={detail}
              detailTone="social"
              badge={tracked ? t('discover.inLibrary') : null}
              watchlisted={watchlisted}
              bookmarkLabel={t(
                watchlisted ? 'watchlist.remove' : 'watchlist.add',
                { title: media.title || '' }
              )}
              onBookmark={bookmark ? () => bookmarkItem(row) : null}
              width={size.width}
              height={size.height}
              onPress={() => openItem(row)}
              matchPercent={mode === FRIENDS_REC_MODE_FOR_YOU ? row.matchPercent : null}
              matchAvailable={matchAvailable}
            />
          );
        }}
      />
    </View>
  );
}

const styles = {
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  loadMore: {
    ...typography.body,
    color: colors.primary,
    textAlign: 'center',
    padding: spacing.md,
  },
};
