import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { useTranslation } from 'react-i18next';

import { colors, typography } from '../../theme';
import { compatibilityScoreTone, ringProgressMetrics } from './compatibilityCopy';

const TRACK_COLOR = 'rgba(255, 255, 255, 0.12)';
const TICK_COLOR = 'rgba(255, 255, 255, 0.18)';

/**
 * Proportional circular progress with centered score overlay.
 * Missing scores → neutral ring + dash (never 0).
 *
 * Layout: fixed-size relative parent; SVG and label are both absolute so
 * Android cannot push the score into document flow below the ring.
 */
export default function CircularScore({
  score = null,
  size = 100,
  stroke = 8,
  compact = false,
  showLabel = false,
  showTicks = false,
  labelKey = 'compatibility.ringLabel',
}) {
  const { t } = useTranslation();
  const metrics = ringProgressMetrics(score, size, stroke);
  const tone = compatibilityScoreTone(metrics.hasScore ? metrics.score : null);
  const progressColor = metrics.hasScore ? tone.foreground : colors.border;
  const scoreColor = metrics.hasScore ? tone.foreground : colors.textMuted;
  const scoreFont = compact
    ? Math.round(metrics.size * 0.28)
    : Math.round(metrics.size * 0.26);
  const percentFont = Math.max(10, Math.round(scoreFont * 0.40));
  const labelFont = Math.max(9, Math.round(metrics.size * 0.072));
  const tickStroke = Math.max(1, metrics.stroke * 0.35);
  const tickRadius = metrics.radius + metrics.stroke * 0.85 + tickStroke;
  const tickCircumference = 2 * Math.PI * tickRadius;
  const tickDash = Math.max(1.2, tickCircumference / 120);
  const tickGap = Math.max(2.4, tickCircumference / 60 - tickDash);
  const inset = Math.ceil(metrics.stroke + (showTicks ? tickStroke + 4 : 2));

  return (
    <View
      style={[
        styles.root,
        {
          width: metrics.size,
          height: metrics.size,
        },
      ]}
      accessibilityRole="text"
      accessibilityLabel={
        metrics.hasScore
          ? t('compatibility.ringA11y', { score: metrics.score })
          : t('compatibility.scoreUnavailable')
      }
    >
      <Svg
        width={metrics.size}
        height={metrics.size}
        viewBox={`0 0 ${metrics.size} ${metrics.size}`}
        style={styles.svg}
      >
        <G transform={`rotate(-90 ${metrics.center} ${metrics.center})`}>
          {showTicks ? (
            <Circle
              cx={metrics.center}
              cy={metrics.center}
              r={tickRadius}
              stroke={TICK_COLOR}
              strokeWidth={tickStroke}
              strokeDasharray={`${tickDash} ${tickGap}`}
              fill="none"
              pointerEvents="none"
            />
          ) : null}
          <Circle
            cx={metrics.center}
            cy={metrics.center}
            r={metrics.radius}
            stroke={TRACK_COLOR}
            strokeWidth={metrics.stroke}
            fill="none"
            pointerEvents="none"
          />
          {metrics.hasScore && metrics.progress > 0 && metrics.progress < 1 ? (
            <Circle
              cx={metrics.center}
              cy={metrics.center}
              r={metrics.radius}
              stroke={progressColor}
              strokeWidth={metrics.stroke}
              strokeLinecap="round"
              strokeDasharray={`${metrics.filledLength} ${metrics.circumference}`}
              fill="none"
              pointerEvents="none"
            />
          ) : null}
          {metrics.hasScore && metrics.progress >= 1 ? (
            <Circle
              cx={metrics.center}
              cy={metrics.center}
              r={metrics.radius}
              stroke={progressColor}
              strokeWidth={metrics.stroke}
              strokeLinecap="round"
              fill="none"
              pointerEvents="none"
            />
          ) : null}
        </G>
      </Svg>

      <View
        pointerEvents="none"
        style={[
          styles.overlay,
          {
            width: metrics.size,
            height: metrics.size,
            paddingHorizontal: inset,
          },
        ]}
      >
        <View style={styles.scoreBlock}>
          <View style={styles.scoreRow}>
            <Text
              style={[
                styles.score,
                {
                  fontSize: scoreFont,
                  lineHeight: scoreFont + 2,
                  color: scoreColor,
                },
              ]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {metrics.hasScore ? String(metrics.score) : '—'}
            </Text>
            {metrics.hasScore ? (
              <Text
                style={[
                  styles.percent,
                  {
                    fontSize: percentFont,
                    lineHeight: percentFont + 2,
                    color: progressColor,
                    marginTop: Math.round(scoreFont * 0.12),
                  },
                ]}
                allowFontScaling={false}
              >
                %
              </Text>
            ) : null}
          </View>
          {showLabel ? (
            <Text
              style={[
                styles.label,
                {
                  fontSize: labelFont,
                  lineHeight: labelFont + 2,
                  color: metrics.hasScore ? tone.foreground : colors.textMuted,
                  opacity: 0.85,
                },
              ]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {t(labelKey)}
            </Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  svg: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreBlock: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  score: {
    ...typography.title,
    fontWeight: '700',
    textAlign: 'center',
    includeFontPadding: false,
  },
  percent: {
    fontWeight: '700',
    marginLeft: 1,
    includeFontPadding: false,
  },
  label: {
    ...typography.label,
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginTop: 2,
    textAlign: 'center',
    includeFontPadding: false,
  },
});
