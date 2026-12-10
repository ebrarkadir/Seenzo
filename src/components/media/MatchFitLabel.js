import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { colors, radii, typography } from '../../theme';
import { matchBadgeTone } from './matchBadgeTone';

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
  const tone = matchBadgeTone(value);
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
          {
            backgroundColor: tone.background,
            borderColor: `${tone.foreground}33`,
          },
          style,
        ]}
      >
        {showSparkle ? (
          <Ionicons
            name="sparkles"
            size={variant === 'inline' ? 9 : 11}
            color={tone.foreground}
            style={styles.sparkle}
          />
        ) : null}
        <Text
          style={[
            styles.capsuleText,
            variant === 'inline' && styles.capsuleTextInline,
            { color: tone.foreground },
          ]}
          numberOfLines={1}
        >
          {label}
        </Text>
      </View>
    );
  }

  return (
    <Text
      style={[styles.label, { color: tone.foreground }, style]}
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
    maxWidth: '76%',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
  capsuleInline: {
    maxWidth: '100%',
    alignSelf: 'flex-start',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  sparkle: {
    marginTop: 0.5,
  },
  capsuleText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    letterSpacing: 0.15,
    flexShrink: 1,
  },
  capsuleTextInline: {
    fontSize: 11,
    lineHeight: 14,
  },
});
