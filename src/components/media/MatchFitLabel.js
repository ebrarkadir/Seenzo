import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { colors, radii, typography } from '../../theme';

/**
 * Seenzo Match Score label. Hides when unavailable (cold-start / no genres).
 * Not a Trakt rating. Not a like-probability. Render a 0–100 index,
 * never a percentage (which suggests a calibrated probability).
 *
 * variants:
 * - capsule: poster overlay (top-left premium pill)
 * - inline: list/title-adjacent compact pill
 * - text: legacy plain text (tests / fallbacks)
 */
export default function MatchFitLabel({
  percent = null,
  available = false,
  numberOfLines = 1,
  style = null,
  variant = 'text',
  showSparkle = true,
}) {
  const { t } = useTranslation();
  if (!available || percent == null) {
    return null;
  }
  const value = Math.max(1, Math.min(99, Math.round(Number(percent))));
  if (!Number.isFinite(value)) {
    return null;
  }
  // New keys have English fallbacks until the app's locale catalog is updated.
  // No existing numeric scoring or ranking logic is changed here.
  const a11y = t('match.indexBadgeA11y', {
    score: value,
    defaultValue: 'Personal fit index: {{score}} out of 100. Not a probability.',
  });
  // Compact poster overlays keep room for the bookmark and artwork.
  const label = variant === 'capsule'
    ? t('match.indexBadgeCompact', { score: value, defaultValue: '{{score}}/100' })
    : t('match.indexBadge', { score: value, defaultValue: '{{score}}/100 Fit' });

  if (variant === 'capsule' || variant === 'inline') {
    return (
      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={a11y}
        style={[
          styles.capsule,
          variant === 'inline' && styles.capsuleInline,
          style,
        ]}
      >
        {showSparkle ? (
          <Ionicons
            name="sparkles"
            size={variant === 'inline' ? 9 : 10}
            color={colors.text}
            style={styles.sparkle}
          />
        ) : null}
        <Text style={[styles.capsuleText, variant === 'inline' && styles.capsuleTextInline]} numberOfLines={1}>
          {label}
        </Text>
      </View>
    );
  }

  return (
    <Text
      style={[styles.label, style]}
      numberOfLines={numberOfLines}
      accessibilityLabel={a11y}
    >
      {label}
    </Text>
  );
}

const styles = StyleSheet.create({
  label: {
    ...typography.caption,
    color: colors.primary,
    fontWeight: '700',
  },
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    maxWidth: '78%',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: 'rgba(8, 10, 14, 0.72)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  capsuleInline: {
    maxWidth: '100%',
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    backgroundColor: 'rgba(8, 10, 14, 0.55)',
  },
  sparkle: {
    marginTop: 0.5,
  },
  capsuleText: {
    ...typography.label,
    color: colors.text,
    fontWeight: '700',
    letterSpacing: 0.2,
    flexShrink: 1,
  },
  capsuleTextInline: {
    fontSize: 11,
    lineHeight: 14,
  },
});
