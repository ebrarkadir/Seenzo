/**
 * DEV-only: Export Recommendation Audit for the signed-in user's real tracking.
 */
import { useCallback, useLayoutEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Redirect, useNavigation } from 'expo-router';
import { useTranslation } from 'react-i18next';

import EmptyState from '../../components/ui/EmptyState';
import PrimaryButton from '../../components/ui/PrimaryButton';
import { useAuth } from '../../auth/AuthContext';
import { runRealUserRecommendationAudit } from '../../dev/recommendationAudit';
import {
  shareRecommendationAuditFiles,
  writeRecommendationAuditFiles,
} from '../../dev/recommendationAuditExport';
import { useProfile } from '../../profile/ProfileContext';
import { getTraktConfigStatus } from '../../services/trakt/config';
import { colors, radii, spacing, typography } from '../../theme';
import { useTracking } from '../../tracking/TrackingContext';

const IS_DEV = typeof __DEV__ !== 'undefined' && __DEV__;

function Line({ label, value }) {
  return (
    <View style={styles.line}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={styles.lineValue}>{value == null || value === '' ? '—' : String(value)}</Text>
    </View>
  );
}

function Section({ title, children }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function formatFamilies(map) {
  if (!map || typeof map !== 'object') {
    return '—';
  }
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => `${key}:${count}`)
    .join(' · ') || '—';
}

export default function RecommendationAuditScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const { session } = useAuth();
  const tracking = useTracking();
  const { favorites } = useProfile();
  const config = getTraktConfigStatus();
  const [busy, setBusy] = useState(false);
  const [bypassCache, setBypassCache] = useState(true);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [exportPaths, setExportPaths] = useState(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: t('devRecAudit.title') });
  }, [navigation, t]);

  const runExport = useCallback(async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    setExportPaths(null);
    try {
      const audit = await runRealUserRecommendationAudit({
        tracking,
        favorites: {
          movieIds: (favorites?.movies || []).map((item) => item.mediaId).filter(Boolean),
          showIds: (favorites?.shows || []).map((item) => item.mediaId).filter(Boolean),
        },
        t,
        bypassCache,
      });
      const written = await writeRecommendationAuditFiles(audit.files);
      setResult(audit.summary);
      setExportPaths(written);
      await shareRecommendationAuditFiles(written.written, {
        summaryPath: written.written.find((row) => row.name.includes('summary'))?.path,
      });
      if (typeof __DEV__ !== 'undefined' && __DEV__) {
        console.log('[seenzo:rec-audit] written', written.dir);
        written.written.forEach((row) => {
          console.log('[seenzo:rec-audit] file', row.path);
        });
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }, [bypassCache, favorites, t, tracking]);

  if (!IS_DEV) {
    return <Redirect href="/(tabs)/profile" />;
  }

  if (!session?.user) {
    return (
      <View style={styles.screen}>
        <EmptyState
          title={t('devRecAudit.signInTitle')}
          body={t('devRecAudit.signInBody')}
        />
      </View>
    );
  }

  if (!config.ready) {
    return (
      <View style={styles.screen}>
        <EmptyState title={t('devRecAudit.unavailable')} body={t(`trakt.errors.${config.reason}`)} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.kicker}>{t('devRecAudit.kicker')}</Text>
      <Text style={styles.body}>{t('devRecAudit.blurb')}</Text>

      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: bypassCache }}
        onPress={() => setBypassCache((value) => !value)}
        style={styles.checkRow}
      >
        <Text style={styles.checkMark}>{bypassCache ? '☑' : '☐'}</Text>
        <Text style={styles.checkLabel}>{t('devRecAudit.bypassCache')}</Text>
      </Pressable>

      <PrimaryButton
        label={busy ? t('devRecAudit.busy') : t('devRecAudit.export')}
        onPress={runExport}
        disabled={busy}
      />

      {busy ? (
        <View style={styles.busyRow}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.muted}>{t('devRecAudit.busyHint')}</Text>
        </View>
      ) : null}

      {error ? (
        <Section title={t('devRecAudit.error')}>
          <Text style={styles.errorText}>{String(error?.message || error)}</Text>
        </Section>
      ) : null}

      {exportPaths ? (
        <Section title={t('devRecAudit.files')}>
          <Line label="Directory" value={exportPaths.dir} />
          {exportPaths.written.map((row) => (
            <Line key={row.name} label={row.name} value={row.path} />
          ))}
          <Text style={styles.muted}>{t('devRecAudit.filesHint')}</Text>
        </Section>
      ) : null}

      {result ? (
        <>
          <Section title={t('devRecAudit.shows')}>
            <Line label="Engine" value={result.engineVersion} />
            <Line label="Match version" value={result.matchScoreVersion} />
            <Line label="Genre pages" value={(result.shows?.genrePoolSlugs || []).join(', ')} />
            <Line label="Strong families" value={(result.shows?.strongFamilies || []).join(', ')} />
            <Line label="Pool / eligible" value={`${result.shows?.poolSize} / ${result.shows?.eligible}`} />
            <Line label="Top8 before" value={formatFamilies(result.shows?.top8FamiliesBefore)} />
            <Line label="Top8 after" value={formatFamilies(result.shows?.top8FamiliesAfter)} />
            <Line label="Top20 after" value={formatFamilies(result.shows?.top20FamiliesAfter)} />
            {(result.shows?.finalTop12 || []).slice(0, 8).map((row) => (
              <Text key={`s-${row.id}`} style={styles.rankLine}>
                #{row.finalRank} {row.title} · {row.matchPercent ?? '—'} · {row.tasteFamily || '—'}
              </Text>
            ))}
          </Section>
          <Section title={t('devRecAudit.movies')}>
            <Line label="Genre pages" value={(result.movies?.genrePoolSlugs || []).join(', ')} />
            <Line label="Strong families" value={(result.movies?.strongFamilies || []).join(', ')} />
            <Line label="Pool / eligible" value={`${result.movies?.poolSize} / ${result.movies?.eligible}`} />
            <Line label="Top8 before" value={formatFamilies(result.movies?.top8FamiliesBefore)} />
            <Line label="Top8 after" value={formatFamilies(result.movies?.top8FamiliesAfter)} />
            <Line label="Top20 after" value={formatFamilies(result.movies?.top20FamiliesAfter)} />
            {(result.movies?.finalTop12 || []).slice(0, 8).map((row) => (
              <Text key={`m-${row.id}`} style={styles.rankLine}>
                #{row.finalRank} {row.title} · {row.matchPercent ?? '—'} · {row.tasteFamily || '—'}
              </Text>
            ))}
          </Section>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
  kicker: { ...typography.caption, color: colors.textMuted, textTransform: 'uppercase' },
  body: { ...typography.body, color: colors.text },
  muted: { ...typography.caption, color: colors.textMuted },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  checkMark: { ...typography.body, color: colors.text, width: 24 },
  checkLabel: { ...typography.body, color: colors.text, flex: 1 },
  busyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  section: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  sectionTitle: { ...typography.subtitle, color: colors.text, marginBottom: spacing.xs },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  lineLabel: { ...typography.caption, color: colors.textMuted, flex: 1 },
  lineValue: { ...typography.caption, color: colors.text, flex: 1.4, textAlign: 'right' },
  rankLine: { ...typography.caption, color: colors.text },
  errorText: { ...typography.body, color: '#b00020' },
});
