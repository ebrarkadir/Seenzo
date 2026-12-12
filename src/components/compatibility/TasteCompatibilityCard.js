import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { colors, radii, spacing, typography } from '../../theme';
import CircularScore from './CircularScore';
import {
  categoryScoreOrNull,
  compatibilityScoreTone,
  confidenceKey,
  descriptorKeyForScore,
  mapErrorToUiKey,
} from './compatibilityCopy';

/**
 * Compact premium Taste Compatibility card for other-user profiles.
 */
export default function TasteCompatibilityCard({
  result = null,
  uiState = 'idle',
  errorCode = null,
  loading = false,
  onCompare,
  onOpenDetail,
  disabled = false,
}) {
  const { t } = useTranslation();
  const ready = uiState === 'ready' && result;
  const available = ready && result.status === 'available';
  const insufficient = ready && result.status === 'insufficient_data';
  const unavailable = ready && result.status === 'unavailable';
  const errored = uiState === 'error';
  const idle = uiState === 'idle' || (!ready && !loading && !errored);

  const overallScore = available ? categoryScoreOrNull(result.overall) : null;
  const moviesScore = available ? categoryScoreOrNull(result.movies) : null;
  const showsScore = available ? categoryScoreOrNull(result.shows) : null;
  const partial = Boolean(result?.insights?.overallPartial);
  const confidence = available ? result.overall?.confidence : null;

  return (
    <View style={styles.card} accessibilityRole="summary">
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Ionicons name="sparkles-outline" size={16} color={colors.primary} />
          <Text style={styles.title} numberOfLines={1}>
            {t('compatibility.title')}
          </Text>
        </View>
      </View>

      {idle ? (
        <View style={styles.idleBody}>
          <Text style={styles.body}>{t('compatibility.card.readyBody')}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('compatibility.compareAction')}
            disabled={disabled || loading}
            onPress={onCompare}
            style={({ pressed }) => [
              styles.compareBtn,
              (pressed || disabled) && styles.pressed,
            ]}
          >
            <Text style={styles.compareText}>{t('compatibility.compareAction')}</Text>
          </Pressable>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.body}>{t('compatibility.card.loading')}</Text>
        </View>
      ) : null}

      {errored ? (
        <View style={styles.idleBody}>
          <Text style={styles.body}>{t(mapErrorToUiKey(errorCode))}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.retry')}
            onPress={onCompare}
            style={({ pressed }) => [styles.compareBtn, pressed && styles.pressed]}
          >
            <Text style={styles.compareText}>{t('common.retry')}</Text>
          </Pressable>
        </View>
      ) : null}

      {unavailable ? (
        <Text style={styles.body}>{t('compatibility.states.unavailable')}</Text>
      ) : null}

      {insufficient ? (
        <View style={styles.idleBody}>
          <Text style={styles.body}>{t('compatibility.states.insufficientData')}</Text>
        </View>
      ) : null}

      {available ? (
        <View style={styles.availableBody}>
          <View style={styles.scoreRow}>
            <View style={styles.ringSlot}>
              <CircularScore
                score={overallScore}
                size={100}
                stroke={7}
                showLabel
                compact
              />
            </View>
            <View style={styles.scoreCopy}>
              <Text
                style={[
                  styles.descriptor,
                  Number.isInteger(overallScore)
                    ? { color: compatibilityScoreTone(overallScore).foreground }
                    : null,
                ]}
                numberOfLines={2}
              >
                {t(descriptorKeyForScore(overallScore))}
              </Text>
              {confidenceKey(confidence) ? (
                <Text style={styles.confidence} numberOfLines={1}>
                  {t(confidenceKey(confidence))}
                </Text>
              ) : null}
              {partial ? (
                <Text style={styles.partial} numberOfLines={2}>
                  {t('compatibility.partialBanner')}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={styles.categoryList}>
            <CategoryRow
              icon="film-outline"
              label={t('compatibility.segment.movies')}
              score={moviesScore}
            />
            <CategoryRow
              icon="tv-outline"
              label={t('compatibility.segment.shows')}
              score={showsScore}
            />
          </View>
        </View>
      ) : null}

      {(available || insufficient) && onOpenDetail ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('compatibility.viewDetail')}
          onPress={onOpenDetail}
          style={({ pressed }) => [styles.footerBtn, pressed && styles.pressed]}
        >
          <Text style={styles.footerText} numberOfLines={1}>
            {t('compatibility.viewDetail')}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.primary} />
        </Pressable>
      ) : null}
    </View>
  );
}

function CategoryRow({ icon, label, score }) {
  const { t } = useTranslation();
  const hasScore = Number.isInteger(score);
  return (
    <View style={styles.categoryRow}>
      <View style={styles.categoryLeft}>
        <Ionicons name={icon} size={16} color={colors.textSecondary} />
        <Text style={styles.categoryLabel} numberOfLines={1}>{label}</Text>
      </View>
      <Text style={[styles.categoryScore, !hasScore && styles.categoryScoreMuted]}>
        {hasScore ? score : t('compatibility.scoreUnavailable')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    paddingTop: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  headerRow: {
    marginBottom: spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    ...typography.subtitle,
    fontSize: 16,
    color: colors.text,
    flexShrink: 1,
  },
  idleBody: {
    gap: spacing.sm,
    paddingBottom: spacing.md,
  },
  body: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  compareBtn: {
    alignSelf: 'stretch',
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    backgroundColor: 'rgba(121, 196, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(121, 196, 255, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  compareText: {
    ...typography.label,
    color: colors.primary,
    fontWeight: '700',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingBottom: spacing.md,
  },
  availableBody: {
    gap: spacing.md,
    paddingBottom: spacing.sm,
  },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  ringSlot: {
    width: 100,
    height: 100,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    justifyContent: 'center',
  },
  descriptor: {
    ...typography.subtitle,
    fontSize: 17,
    color: colors.text,
  },
  confidence: {
    ...typography.label,
    color: colors.textMuted,
  },
  partial: {
    ...typography.label,
    color: colors.status.completed,
  },
  categoryList: {
    gap: spacing.xs,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 36,
    paddingVertical: 6,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceElevated,
  },
  categoryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
    minWidth: 0,
    paddingRight: spacing.sm,
  },
  categoryLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    flexShrink: 1,
  },
  categoryScore: {
    ...typography.body,
    fontWeight: '700',
    color: colors.text,
  },
  categoryScoreMuted: {
    color: colors.textMuted,
  },
  footerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 48,
    marginHorizontal: -spacing.md,
    marginTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: 'rgba(121, 196, 255, 0.06)',
  },
  footerText: {
    ...typography.label,
    color: colors.primary,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.85,
  },
});
