import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import SegmentedControl from '../ui/SegmentedControl';
import PrimaryButton from '../ui/PrimaryButton';
import { colors, radii, spacing, typography } from '../../theme';
import CircularScore from './CircularScore';
import {
  agreementToneKey,
  categoryForSegment,
  compatibilityScoreTone,
  confidenceKey,
  descriptorKeyForScore,
  isCategoryAvailable,
  mapErrorToUiKey,
} from './compatibilityCopy';

const AVATAR = 72;

function ParticipantAvatar({ profile, roleLabel }) {
  const name = profile?.username ? `@${profile.username}` : roleLabel;
  return (
    <View style={styles.participant} accessibilityLabel={`${roleLabel}: ${name}`}>
      {profile?.avatarUrl ? (
        <Image source={{ uri: profile.avatarUrl }} style={styles.avatar} />
      ) : (
        <View style={[styles.avatar, styles.avatarFallback]}>
          <Ionicons name="person" size={28} color={colors.primary} />
        </View>
      )}
      <Text style={styles.roleLabel} numberOfLines={1}>{roleLabel}</Text>
      <Text style={styles.username} numberOfLines={1}>{name}</Text>
    </View>
  );
}

function HorizontalScoreBar({ score }) {
  const hasScore = Number.isInteger(score);
  const widthPct = hasScore ? Math.max(0, Math.min(100, score)) : 0;
  const fill = hasScore ? compatibilityScoreTone(score).foreground : colors.border;
  return (
    <View style={styles.barTrack}>
      {hasScore ? (
        <View style={[styles.barFill, { width: `${widthPct}%`, backgroundColor: fill }]} />
      ) : null}
    </View>
  );
}

function CategorySummaryCard({ icon, label, category, unavailableCopy, t }) {
  const available = isCategoryAvailable(category);
  const score = available ? category.score : null;
  const tone = available ? compatibilityScoreTone(score) : null;
  return (
    <View style={styles.summaryCard}>
      <View style={styles.summaryTop}>
        <Ionicons name={icon} size={16} color={colors.textSecondary} />
        <Text style={styles.summaryLabel} numberOfLines={1}>{label}</Text>
      </View>
      <View style={styles.summaryScoreRow}>
        <Text
          style={[
            styles.summaryScore,
            !available && styles.summaryScoreMuted,
            available && tone ? { color: tone.foreground } : null,
          ]}
        >
          {available ? score : t('compatibility.scoreUnavailable')}
        </Text>
        {available ? (
          <Text style={styles.summaryOf}>/100</Text>
        ) : null}
      </View>
      <HorizontalScoreBar score={score} />
      <Text style={styles.summaryConfidence} numberOfLines={2}>
        {available && confidenceKey(category.confidence)
          ? t(confidenceKey(category.confidence))
          : unavailableCopy}
      </Text>
    </View>
  );
}

function InsightRow({ icon, text }) {
  return (
    <View style={styles.insightRow}>
      <View style={styles.insightIcon}>
        <Ionicons name={icon} size={16} color={colors.primary} />
      </View>
      <Text style={styles.insightText}>{text}</Text>
    </View>
  );
}

/**
 * Premium Taste Compatibility detail content.
 */
export default function TasteCompatibilityDetailView({
  actorProfile,
  peerProfile,
  result,
  uiState,
  errorCode,
  loading,
  refreshing = false,
  onCompare,
  onRefresh,
  onBack,
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [segment, setSegment] = useState('overall');
  const [infoOpen, setInfoOpen] = useState(false);

  const segmentOptions = useMemo(() => ([
    { value: 'overall', label: t('compatibility.segment.overall') },
    { value: 'movies', label: t('compatibility.segment.movies') },
    { value: 'shows', label: t('compatibility.segment.shows') },
  ]), [t]);

  const ready = uiState === 'ready' && result;
  const available = ready && result.status === 'available';
  const insufficient = ready && result.status === 'insufficient_data';
  const unavailable = ready && result.status === 'unavailable';
  const category = categoryForSegment(result, segment);
  const categoryAvailable = available && isCategoryAvailable(category);
  const heroScore = categoryAvailable ? category.score : null;
  const heroConfidence = categoryAvailable ? category.confidence : null;
  const partial = Boolean(result?.insights?.overallPartial);
  const metadataIncomplete = Boolean(result?.insights?.metadataIncomplete);
  const insightKey = agreementToneKey(result?.insights?.agreementTone);

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          onPress={onBack}
          hitSlop={8}
          style={styles.headerBtn}
        >
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {t('compatibility.title')}
        </Text>
        <View style={styles.headerRight}>
          {ready && typeof onRefresh === 'function' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('compatibility.refreshAction')}
              onPress={onRefresh}
              disabled={refreshing || loading}
              hitSlop={8}
              style={styles.headerBtn}
            >
              {refreshing ? (
                <ActivityIndicator color={colors.primary} size="small" />
              ) : (
                <Ionicons name="refresh-outline" size={22} color={colors.primary} />
              )}
            </Pressable>
          ) : (
            <View style={styles.headerBtn} />
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('compatibility.info.title')}
            onPress={() => setInfoOpen(true)}
            hitSlop={8}
            style={styles.headerBtn}
          >
            <Ionicons name="information-circle-outline" size={22} color={colors.primary} />
          </Pressable>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.participants}>
          <ParticipantAvatar
            profile={actorProfile}
            roleLabel={t('compatibility.you')}
          />
          <View style={styles.connection}>
            <View style={styles.connectionLine} />
            <View style={styles.connectionIcon}>
              <Ionicons name="git-compare-outline" size={18} color={colors.primary} />
            </View>
            <View style={styles.connectionLine} />
          </View>
          <ParticipantAvatar
            profile={peerProfile}
            roleLabel={t('compatibility.peer')}
          />
        </View>

        {uiState === 'idle' ? (
          <View style={styles.stateBlock}>
            <Text style={styles.stateTitle}>{t('compatibility.card.readyTitle')}</Text>
            <Text style={styles.stateBody}>{t('compatibility.card.readyBody')}</Text>
            <PrimaryButton label={t('compatibility.compareAction')} onPress={onCompare} />
          </View>
        ) : null}

        {loading ? (
          <View style={styles.stateBlock}>
            <ActivityIndicator color={colors.primary} size="large" />
            <Text style={styles.stateBody}>{t('compatibility.card.loading')}</Text>
          </View>
        ) : null}

        {uiState === 'error' ? (
          <View style={styles.stateBlock}>
            <Text style={styles.stateTitle}>{t('compatibility.errors.title')}</Text>
            <Text style={styles.stateBody}>{t(mapErrorToUiKey(errorCode))}</Text>
            <PrimaryButton label={t('common.retry')} onPress={onCompare} />
          </View>
        ) : null}

        {unavailable ? (
          <View style={styles.stateBlock}>
            <Text style={styles.stateTitle}>{t('compatibility.states.unavailableTitle')}</Text>
            <Text style={styles.stateBody}>{t('compatibility.states.unavailable')}</Text>
          </View>
        ) : null}

        {insufficient ? (
          <View style={styles.stateBlock}>
            <Text style={styles.stateTitle}>{t('compatibility.states.insufficientTitle')}</Text>
            <Text style={styles.stateBody}>{t('compatibility.states.insufficientData')}</Text>
            {metadataIncomplete ? (
              <Text style={styles.stateBody}>{t('compatibility.states.metadataIncomplete')}</Text>
            ) : null}
            <PrimaryButton label={t('common.retry')} onPress={onCompare} />
          </View>
        ) : null}

        {available ? (
          <>
            <SegmentedControl
              options={segmentOptions}
              value={segment}
              onChange={setSegment}
            />

            <View style={styles.hero}>
              <View style={styles.heroRing}>
                <CircularScore
                  score={heroScore}
                  size={212}
                  stroke={12}
                  showLabel
                  showTicks
                />
              </View>
              <Text
                style={[
                  styles.heroDescriptor,
                  categoryAvailable
                    ? { color: compatibilityScoreTone(heroScore).foreground }
                    : null,
                ]}
              >
                {t(descriptorKeyForScore(heroScore))}
              </Text>
              <Text style={styles.heroExplain}>
                {segment === 'movies'
                  ? t('compatibility.hero.moviesExplain')
                  : segment === 'shows'
                    ? t('compatibility.hero.showsExplain')
                    : t('compatibility.hero.overallExplain')}
              </Text>
              {categoryAvailable && confidenceKey(heroConfidence) ? (
                <View style={styles.confidencePill}>
                  <Ionicons name="pulse-outline" size={14} color={colors.textMuted} />
                  <Text style={styles.heroConfidence}>
                    {t(confidenceKey(heroConfidence))}
                  </Text>
                </View>
              ) : null}
              {partial && segment === 'overall' ? (
                <Text style={styles.partial}>{t('compatibility.partialBanner')}</Text>
              ) : null}
              {!categoryAvailable ? (
                <Text style={styles.partial}>
                  {segment === 'movies'
                    ? t('compatibility.states.moviesUnavailable')
                    : segment === 'shows'
                      ? t('compatibility.states.showsUnavailable')
                      : t('compatibility.states.insufficientData')}
                </Text>
              ) : null}
            </View>

            <View style={styles.summaryRow}>
              <CategorySummaryCard
                icon="film-outline"
                label={t('compatibility.segment.movies')}
                category={result.movies}
                unavailableCopy={t('compatibility.states.moviesUnavailable')}
                t={t}
              />
              <CategorySummaryCard
                icon="tv-outline"
                label={t('compatibility.segment.shows')}
                category={result.shows}
                unavailableCopy={t('compatibility.states.showsUnavailable')}
                t={t}
              />
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{t('compatibility.insights.title')}</Text>
              {categoryAvailable ? (
                <>
                  <InsightRow
                    icon="sparkles-outline"
                    text={insightKey ? t(insightKey) : t('compatibility.insights.generic')}
                  />
                  {heroConfidence === 'low' ? (
                    <InsightRow
                      icon="information-circle-outline"
                      text={t('compatibility.insights.lowConfidence')}
                    />
                  ) : null}
                  {metadataIncomplete ? (
                    <InsightRow
                      icon="cloud-offline-outline"
                      text={t('compatibility.states.metadataIncomplete')}
                    />
                  ) : null}
                  <InsightRow
                    icon="eye-off-outline"
                    text={t('compatibility.insights.noTitles')}
                  />
                </>
              ) : (
                <InsightRow
                  icon="alert-circle-outline"
                  text={
                    segment === 'movies'
                      ? t('compatibility.states.moviesUnavailable')
                      : segment === 'shows'
                        ? t('compatibility.states.showsUnavailable')
                        : t('compatibility.states.insufficientData')
                  }
                />
              )}
            </View>
          </>
        ) : null}

        <View style={styles.privacyFooter}>
          <Ionicons name="shield-checkmark-outline" size={18} color={colors.textMuted} />
          <Text style={styles.privacyText}>{t('compatibility.privacyFooter')}</Text>
        </View>
      </ScrollView>

      <Modal
        visible={infoOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setInfoOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setInfoOpen(false)}>
          <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation?.()}>
            <Text style={styles.modalTitle}>{t('compatibility.info.title')}</Text>
            <Text style={styles.modalBody}>{t('compatibility.info.what')}</Text>
            <Text style={styles.modalBody}>{t('compatibility.info.confidence')}</Text>
            <Text style={styles.modalBody}>{t('compatibility.info.changes')}</Text>
            <Text style={styles.modalBody}>{t('compatibility.info.metadata')}</Text>
            <Text style={styles.modalBody}>{t('compatibility.info.notProbability')}</Text>
            <PrimaryButton
              label={t('common.dismiss')}
              onPress={() => setInfoOpen(false)}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  headerBtn: {
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerTitle: {
    ...typography.subtitle,
    color: colors.text,
    flex: 1,
    textAlign: 'center',
  },
  content: {
    gap: spacing.md,
  },
  participants: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.lg,
  },
  participant: {
    alignItems: 'center',
    width: 118,
    gap: 4,
  },
  avatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    borderWidth: 2,
    borderColor: colors.primary,
  },
  avatarFallback: {
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleLabel: {
    ...typography.label,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  username: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: 'center',
    fontWeight: '600',
  },
  connection: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 56,
    gap: 4,
  },
  connectionLine: {
    width: 1,
    height: 10,
    backgroundColor: colors.border,
  },
  connectionIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  stateBlock: {
    marginHorizontal: spacing.md,
    padding: spacing.lg,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  stateTitle: {
    ...typography.subtitle,
    color: colors.text,
  },
  stateBody: {
    ...typography.body,
    color: colors.textSecondary,
  },
  hero: {
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  heroRing: {
    width: 212,
    height: 212,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroDescriptor: {
    ...typography.title,
    fontSize: 24,
    color: colors.text,
    textAlign: 'center',
  },
  heroExplain: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 320,
  },
  confidencePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  heroConfidence: {
    ...typography.label,
    color: colors.textMuted,
  },
  partial: {
    ...typography.label,
    color: colors.status.completed,
    textAlign: 'center',
  },
  summaryRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  summaryCard: {
    flex: 1,
    minWidth: 0,
    padding: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  summaryTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryLabel: {
    ...typography.label,
    color: colors.textSecondary,
    flexShrink: 1,
  },
  summaryScoreRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 2,
  },
  summaryScore: {
    ...typography.title,
    fontSize: 28,
    lineHeight: 32,
    color: colors.text,
  },
  summaryScoreMuted: {
    color: colors.textMuted,
  },
  summaryOf: {
    ...typography.caption,
    color: colors.textMuted,
  },
  barTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.1)',
    overflow: 'hidden',
  },
  barFill: {
    height: 4,
    borderRadius: 2,
  },
  summaryConfidence: {
    ...typography.label,
    color: colors.textMuted,
  },
  section: {
    marginHorizontal: spacing.md,
    padding: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  sectionTitle: {
    ...typography.subtitle,
    fontSize: 16,
    color: colors.text,
    marginBottom: 2,
  },
  insightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  insightIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(121, 196, 255, 0.12)',
  },
  insightText: {
    ...typography.body,
    color: colors.textSecondary,
    flex: 1,
  },
  privacyFooter: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
    padding: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  privacyText: {
    ...typography.caption,
    color: colors.textMuted,
    flex: 1,
    lineHeight: 18,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalTitle: {
    ...typography.subtitle,
    color: colors.text,
    marginBottom: spacing.xs,
  },
  modalBody: {
    ...typography.body,
    color: colors.textSecondary,
  },
});
