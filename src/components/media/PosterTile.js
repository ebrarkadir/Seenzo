import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import Artwork from '../../services/artwork/Artwork';
import { colors, radii, spacing, typography } from '../../theme';
import BookmarkButton from './BookmarkButton';
import MatchFitLabel from './MatchFitLabel';

const TITLE_LINES = 2;
const RATING_AMBER = '#FBBF24';
const DEFAULT_GRID_GAP = spacing.ms;
/** Row gap for recommendation See All grids (16 on the design scale). */
export const RECOMMENDATION_GRID_GAP = spacing.md;

export function posterSize(windowWidth, options = {}) {
  const gap = Number.isFinite(options.gap) ? options.gap : DEFAULT_GRID_GAP;
  const width = Math.floor((windowWidth - spacing.md * 2 - gap) / 2);
  return { width, height: Math.round(width * 1.5), gap };
}

function RecommendationMeta({ metaLine, rating }) {
  const hasMeta = typeof metaLine === 'string' && metaLine.trim().length > 0;
  const hasRating = rating != null && Number.isFinite(Number(rating));
  if (!hasMeta && !hasRating) {
    return null;
  }
  return (
    <View style={styles.recMetaRow}>
      {hasMeta ? (
        <Text style={styles.recMeta} numberOfLines={1}>
          {metaLine}
        </Text>
      ) : null}
      {hasMeta && hasRating ? <Text style={styles.metaSep}>·</Text> : null}
      {hasRating ? (
        <View style={styles.ratingChip} accessibilityLabel={`Trakt ${rating}`}>
          <Ionicons name="star" size={11} color={RATING_AMBER} />
          <Text style={styles.ratingText} numberOfLines={1}>
            {String(rating)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function RecommendationReason({ text, tone = 'personal' }) {
  if (typeof text !== 'string' || !text.trim()) {
    return null;
  }
  const isSocial = tone === 'social';
  return (
    <View style={[styles.reasonChip, isSocial && styles.reasonChipSocial]}>
      <Ionicons
        name={isSocial ? 'people' : 'sparkles'}
        size={11}
        color={isSocial ? colors.textSecondary : colors.primary}
        style={styles.reasonIcon}
      />
      <Text
        style={[styles.reasonText, isSocial && styles.reasonTextSocial]}
        numberOfLines={3}
      >
        {text}
      </Text>
    </View>
  );
}

export default function PosterTile({
  uri,
  posterPath,
  title,
  meta,
  detail = null,
  metaLine = null,
  rating = null,
  /** personal = taste reason; social = friends proof line */
  detailTone = 'personal',
  width,
  height,
  status,
  selected,
  selectable,
  badge,
  onPress,
  accessibilityLabel,
  accessibilityState,
  watchlisted,
  onBookmark,
  bookmarkLabel,
  bottomOverlay = null,
  matchPercent = null,
  matchAvailable = false,
  /**
   * default — browse/search/library cards.
   * recommendation — rails / See All / friends cards.
   */
  variant = 'default',
  /** @deprecated No longer reserves empty title height; kept for call-site compatibility. */
  alignText: _alignText = false,
}) {
  const isRecommendation = variant === 'recommendation';
  const hasLegacyMeta = typeof meta === 'string' ? meta.trim().length > 0 : Boolean(meta);
  const hasLegacyDetail = typeof detail === 'string' ? detail.trim().length > 0 : Boolean(detail);

  return (
    <View style={[styles.root, { width }]}>
      <View style={[styles.posterFrame, { width, height }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel || title}
          accessibilityState={accessibilityState}
          onPress={onPress}
          style={styles.posterPress}
        >
          <Artwork uri={uri} posterPath={posterPath} width={width} height={height} />
          {status ? <View style={[styles.indicator, { backgroundColor: colors.status[status] || colors.textMuted }]} /> : null}
          {selected || selectable ? (
            <View style={[styles.check, !selected && styles.checkIdle]}>
              {selected ? <Ionicons name="checkmark" size={16} color={colors.onPrimary} /> : null}
            </View>
          ) : null}
          {badge ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText} numberOfLines={1}>{badge}</Text>
            </View>
          ) : null}
        </Pressable>
        <MatchFitLabel
          percent={matchPercent}
          available={matchAvailable}
          variant="capsule"
          style={styles.matchCapsule}
        />
        {onBookmark ? (
          <BookmarkButton
            active={watchlisted}
            label={bookmarkLabel}
            onPress={onBookmark}
            style={styles.bookmark}
          />
        ) : null}
        {bottomOverlay ? (
          <View pointerEvents="box-none" style={styles.bottomOverlaySlot}>
            {bottomOverlay}
          </View>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel || title}
        accessibilityState={accessibilityState}
        onPress={onPress}
        style={styles.textPress}
      >
        <Text
          style={isRecommendation ? styles.recTitle : styles.title}
          numberOfLines={TITLE_LINES}
        >
          {title}
        </Text>

        {isRecommendation ? (
          <>
            <RecommendationMeta metaLine={metaLine} rating={rating} />
            <RecommendationReason text={detail} tone={detailTone} />
          </>
        ) : (
          <>
            {hasLegacyMeta ? (
              <Text style={styles.meta} numberOfLines={1}>
                {meta}
              </Text>
            ) : null}
            {hasLegacyDetail ? (
              <Text style={styles.detail} numberOfLines={1}>
                {detail}
              </Text>
            ) : null}
          </>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'relative',
  },
  posterFrame: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: radii.md,
    backgroundColor: colors.surfaceElevated,
  },
  posterPress: {
    width: '100%',
    height: '100%',
  },
  indicator: {
    height: 4,
    marginTop: -4,
    borderBottomLeftRadius: radii.md,
    borderBottomRightRadius: radii.md,
  },
  textPress: {
    width: '100%',
  },
  title: {
    ...typography.caption,
    fontSize: 13,
    lineHeight: 17,
    color: colors.text,
    fontWeight: '600',
    marginTop: spacing.sm - 1,
  },
  recTitle: {
    fontSize: 14,
    lineHeight: 18,
    color: colors.text,
    fontWeight: '700',
    marginTop: 7,
  },
  meta: {
    ...typography.label,
    color: colors.textSecondary,
    fontWeight: '500',
    marginTop: 3,
  },
  detail: {
    ...typography.label,
    color: colors.textMuted,
    fontWeight: '500',
    marginTop: 3,
  },
  recMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    gap: 4,
    marginTop: 3,
    minWidth: 0,
  },
  recMeta: {
    fontSize: 11,
    lineHeight: 14,
    color: colors.textSecondary,
    fontWeight: '500',
    flexShrink: 1,
    minWidth: 0,
  },
  metaSep: {
    fontSize: 11,
    lineHeight: 14,
    color: colors.textMuted,
    flexShrink: 0,
  },
  ratingChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  ratingText: {
    fontSize: 11,
    lineHeight: 14,
    color: RATING_AMBER,
    fontWeight: '700',
  },
  reasonChip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 5,
    marginTop: 4,
    paddingHorizontal: spacing.sm - 2,
    paddingVertical: spacing.xs,
    borderRadius: radii.sm + 2,
    backgroundColor: 'rgba(121, 196, 255, 0.12)',
    minWidth: 0,
  },
  reasonChipSocial: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  reasonIcon: {
    marginTop: 1,
  },
  reasonText: {
    fontSize: 11,
    lineHeight: 15,
    color: colors.textSecondary,
    fontWeight: '500',
    flex: 1,
    minWidth: 0,
  },
  reasonTextSocial: {
    color: colors.textSecondary,
  },
  check: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  checkIdle: {
    backgroundColor: 'rgba(12, 16, 21, 0.55)',
    borderWidth: 1.5,
    borderColor: colors.text,
  },
  badge: {
    position: 'absolute',
    left: spacing.sm,
    bottom: spacing.sm + 4,
    maxWidth: '70%',
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: 'rgba(12, 16, 21, 0.82)',
  },
  badgeText: {
    ...typography.label,
    fontSize: 11,
    color: colors.text,
  },
  matchCapsule: {
    position: 'absolute',
    top: spacing.sm,
    left: spacing.sm,
    zIndex: 2,
  },
  bottomOverlaySlot: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  bookmark: {
    position: 'absolute',
    top: 6,
    right: 6,
    zIndex: 3,
  },
});
