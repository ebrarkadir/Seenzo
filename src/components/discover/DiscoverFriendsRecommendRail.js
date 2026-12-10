import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import PosterTile from '../media/PosterTile';
import { buildRecommendationCardMeta } from '../media/recommendationCardMeta';
import SegmentedControl from '../ui/SegmentedControl';
import { colors, spacing, typography } from '../../theme';
import {
  FRIENDS_REC_MODE_FOR_YOU,
  FRIENDS_REC_MODE_MOST_LIKED,
} from '../../hooks/useFriendsRecommendations';
import { discoverPreferenceMessage } from '../../tracking/discoverRecommendations';

const CARD_WIDTH = 112;
const CARD_HEIGHT = Math.round(CARD_WIDTH * 1.5);

export default function DiscoverFriendsRecommendRail({
  mode,
  onModeChange,
  loading = false,
  profile = null,
  items = [],
  candidateCount = 0,
  error = null,
  signedIn = false,
  showSeeAll = false,
  onSeeAll,
  getWatchState,
  onOpen,
  onBookmark,
}) {
  const { t } = useTranslation();

  if (!signedIn) {
    return null;
  }

  const forYouCold = mode === FRIENDS_REC_MODE_FOR_YOU
    && !loading
    && profile
    && !profile.ready;
  const emptyNoFriendsPool = !loading
    && !forYouCold
    && !error
    && candidateCount === 0;
  const emptyFiltered = !loading
    && !forYouCold
    && !error
    && candidateCount > 0
    && !items.length
    && mode === FRIENDS_REC_MODE_MOST_LIKED;

  let hint = null;
  if (error) {
    if (error.code === 'social_v5_unavailable' || error.code === 'unauthenticated') {
      hint = t('discover.friendsRec.unavailable');
    } else {
      hint = t('discover.friendsRec.error');
    }
  } else if (forYouCold) {
    hint = candidateCount > 0
      ? t('discover.friendsRec.forYouNeedTaste')
      : discoverPreferenceMessage(t, profile);
  } else if (emptyNoFriendsPool) {
    hint = t('discover.friendsRec.emptyNoLikes');
  } else if (emptyFiltered) {
    hint = t('discover.friendsRec.emptyAllSeen');
  }

  return (
    <View style={styles.section}>
      <View style={styles.headerRow}>
        <Text style={styles.title} numberOfLines={2}>
          {t('discover.friendsRec.title')}
        </Text>
        {showSeeAll ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('discover.seeAll')}
            onPress={onSeeAll}
            hitSlop={8}
            style={styles.seeAll}
          >
            <Text style={styles.seeAllLabel}>{t('discover.seeAll')}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.primary} />
          </Pressable>
        ) : null}
      </View>

      <Text style={styles.blurb} numberOfLines={2}>
        {t('discover.friendsRec.blurb')}
      </Text>

      <View style={styles.modeWrap}>
        <SegmentedControl
          value={mode}
          onChange={onModeChange}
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
      </View>

      {loading ? (
        <ActivityIndicator color={colors.primary} style={styles.loader} />
      ) : null}

      {!loading && hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}

      {!loading && items.length ? (
        <FlatList
          horizontal
          data={items}
          keyExtractor={(row) => row.id}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.list}
          renderItem={({ item: row }) => {
            const watch = typeof getWatchState === 'function' ? getWatchState(row) : {};
            const media = row.media || row.item;
            const matchAvailable = Boolean(row.match?.available) && row.matchPercent != null;
            const detail = mode === FRIENDS_REC_MODE_FOR_YOU
              ? (row.socialProof || row.friendsReason || null)
              : (row.socialProof || row.reason || null);
            const cardMeta = buildRecommendationCardMeta(t, media, row.genreLine);
            return (
              <View style={styles.card}>
                <PosterTile
                  variant="recommendation"
                  posterPath={media?.posterPath}
                  uri={media?.poster}
                  title={media?.title || ''}
                  metaLine={cardMeta.metaLine}
                  rating={cardMeta.rating}
                  detail={detail}
                  detailTone="social"
                  width={CARD_WIDTH}
                  height={CARD_HEIGHT}
                  badge={watch.tracked ? t('discover.inLibrary') : null}
                  watchlisted={Boolean(watch.watchlisted)}
                  bookmarkLabel={t(
                    watch.watchlisted ? 'watchlist.remove' : 'watchlist.add',
                    { title: media?.title || '' }
                  )}
                  onBookmark={watch.bookmark ? () => onBookmark?.(row) : null}
                  onPress={() => onOpen?.(row)}
                  matchPercent={mode === FRIENDS_REC_MODE_FOR_YOU ? row.matchPercent : null}
                  matchAvailable={mode === FRIENDS_REC_MODE_FOR_YOU ? matchAvailable : false}
                />
              </View>
            );
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginBottom: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
  },
  title: {
    ...typography.subtitle,
    color: colors.text,
    flex: 1,
    minWidth: 0,
  },
  seeAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
    marginTop: 2,
  },
  seeAllLabel: {
    ...typography.label,
    color: colors.primary,
    fontWeight: '700',
  },
  blurb: {
    ...typography.caption,
    color: colors.textSecondary,
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
  },
  modeWrap: {
    marginTop: spacing.sm,
    marginBottom: -spacing.sm,
  },
  hint: {
    ...typography.caption,
    color: colors.textMuted,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
  loader: {
    marginVertical: spacing.sm,
  },
  list: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  card: {
    marginRight: spacing.sm,
    width: CARD_WIDTH,
  },
});
