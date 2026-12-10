import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { colors, radii, spacing, typography } from '../../theme';

/**
 * Compact discovery header for Recommended / Friends See All screens.
 * Fit technical copy lives behind an info control — not a tall banner.
 */
export default function RecommendationScreenHeader({
  blurb = null,
  showFitInfo = false,
  fitExplanation = null,
  footnote = null,
  trailing = null,
  loading = false,
}) {
  const { t } = useTranslation();

  const openFitInfo = () => {
    Alert.alert(
      t('match.fitInfoTitle', { defaultValue: 'About Fit' }),
      fitExplanation
        || t('match.indexExplanation', {
          defaultValue: 'Fit is a 0–100 taste index, not a chance you will like a title.',
        })
    );
  };

  return (
    <View style={styles.wrap}>
      {blurb || showFitInfo ? (
        <View style={styles.row}>
          {blurb ? (
            <Text style={styles.blurb} numberOfLines={2}>
              {blurb}
            </Text>
          ) : (
            <View style={styles.blurbSpacer} />
          )}
          {showFitInfo ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('match.fitInfoA11y', {
                defaultValue: 'About the Fit score',
              })}
              hitSlop={10}
              onPress={openFitInfo}
              style={styles.infoButton}
            >
              <Ionicons name="information-circle-outline" size={20} color={colors.primary} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {footnote ? (
        <Text style={styles.footnote} numberOfLines={2}>
          {footnote}
        </Text>
      ) : null}
      {trailing}
      {loading ? <View style={styles.loadingGap} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    gap: spacing.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  blurb: {
    ...typography.caption,
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
    flex: 1,
    minWidth: 0,
  },
  blurbSpacer: {
    flex: 1,
  },
  infoButton: {
    width: 32,
    height: 32,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    marginTop: -2,
  },
  footnote: {
    ...typography.label,
    fontSize: 11,
    lineHeight: 14,
    color: colors.textMuted,
    fontWeight: '500',
  },
  loadingGap: {
    height: spacing.xs,
  },
});
