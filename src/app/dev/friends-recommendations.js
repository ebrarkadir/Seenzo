/**
 * DEV-only From Friends V2 diagnostics.
 * Authenticated session only. Hidden from production/release builds.
 */
import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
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
import {
  getFriendsDiagnosticsConnectionStub,
  runFriendsDiagnosticsProbe,
  runFriendsDiagnosticsRefreshUncached,
  runFriendsSourcesCompare,
} from '../../dev/friendsRecommendationsDiagnostics';
import { useProfile } from '../../profile/ProfileContext';
import { colors, radii, spacing, typography } from '../../theme';
import { useTracking } from '../../tracking/TrackingContext';
import { invalidateFriendsRecommendationsCache } from '../../services/supabase/friendsRecommendations';
import {
  FRIENDS_LIKE_MIN_RATING,
  FRIENDS_SOCIAL_RECENCY_AVAILABLE,
} from '../../tracking/friendsRecommendations';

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

function RankTable({ title, rows, showMatch }) {
  if (!rows?.length) {
    return (
      <View style={styles.tableBlock}>
        <Text style={styles.tableTitle}>{title}</Text>
        <Text style={styles.muted}>No rows</Text>
      </View>
    );
  }
  return (
    <View style={styles.tableBlock}>
      <Text style={styles.tableTitle}>{title}</Text>
      {rows.map((row) => (
        <View key={`${title}-${row.id}`} style={styles.rankRow}>
          <Text style={styles.rankPos}>#{row.position}</Text>
          <View style={styles.rankBody}>
            <Text style={styles.rankTitle} numberOfLines={2}>{row.title}</Text>
            <Text style={styles.rankMeta} numberOfLines={3}>
              {row.id}
              {' · '}
              friends {row.friendCount}
              {' · '}
              avg {row.averageRating == null ? '—' : Number(row.averageRating).toFixed(1)}
              {!showMatch && row.socialScore != null ? ` · social ${row.socialScore}` : ''}
              {showMatch ? ` · match ${row.matchPercent == null ? '—' : `${row.matchPercent}%`}` : ''}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function KindStats({ label, kind }) {
  if (!kind) {
    return null;
  }
  return (
    <Section title={label}>
      <Line label="Min rating" value={kind.minRating} />
      <Line label="Contributing friends (eligible)" value={kind.contributingFriendCount} />
      <Line label="Contributor count source" value={kind.contributingFriendCountSource} />
      <Line label="RPC pool contributing friends" value={kind.rpcPoolContributingFriendCount} />
      <Line label="Initial display limit" value={kind.initialDisplayLimit} />
      <Line label="Recency available" value={kind.recencyAvailable ? 'yes' : 'no'} />
      <Line label="Activity candidates" value={kind.activityCandidateCount} />
      <Line label="RPC candidates (loaded)" value={kind.rpcCandidateCount} />
      <Line label="RPC total_count" value={kind.rpcTotalCount} />
      <Line label="RPC contributing_friend_count" value={kind.rpcContributingFriendCount} />
      <Line label="RPC pages loaded" value={kind.rpcPageCount} />
      <Line label="Shared IDs" value={kind.sharedCount} />
      <Line label="Only activity" value={kind.onlyActivityCount} />
      <Line label="Only RPC" value={kind.onlyRpcCount} />
      <Line label="Excluded watched/rated" value={kind.excludedWatchedOrRated} />
      <Line label="Excluded other rules" value={kind.excludedOther} />
      <Line label="Hydration failures" value={kind.hydrationFailed} />
      <Line label="Most Liked eligible" value={kind.mostLikedEligibleCount} />
      <Line label="For You input pool" value={kind.forYouInputCount} />
      <Line label="For You ranked total" value={kind.forYouEligibleCount} />
      <Line label="Dropped inside personal ranking filters" value={kind.forYouDroppedByEngine} />
      <Line label="Discover rail cards" value={kind.discoverRailCount} />
      <Line label="See All total" value={kind.seeAllTotalCount} />
      <Line label="See All initial window" value={kind.seeAllInitialWindow} />
      <Line label="See All page size" value={kind.seeAllPageSize} />
      <Line label="Profile ready" value={kind.profileReady ? 'yes' : `no (${kind.profileReason || '—'})`} />
      <Line label="Engine" value={kind.engineVersion} />
      <Text style={styles.ceilingNote}>{kind.ceilings?.note}</Text>
      <RankTable title="Most Liked top 20" rows={kind.mostLikedTop} showMatch={false} />
      <RankTable title="For You top 20" rows={kind.forYouTop} showMatch />
    </Section>
  );
}

export default function DevFriendsRecommendationsScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const { session } = useAuth();
  const {
    movies: trackedMovies,
    shows: trackedShows,
    showRatings,
    demoMode,
  } = useTracking();
  const { favorites } = useProfile();

  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [probe, setProbe] = useState(null);
  const [refreshResult, setRefreshResult] = useState(null);
  const [compare, setCompare] = useState(null);

  const stub = useMemo(() => getFriendsDiagnosticsConnectionStub(), []);
  const signedIn = Boolean(session?.user?.id) && !demoMode;

  const favoriteMovieIds = useMemo(
    () => (favorites?.movies || []).map((item) => item.mediaId).filter(Boolean),
    [favorites]
  );
  const favoriteShowIds = useMemo(
    () => (favorites?.shows || []).map((item) => item.mediaId).filter(Boolean),
    [favorites]
  );

  useLayoutEffect(() => {
    navigation.setOptions({ title: t('devFriendsRec.title') });
  }, [navigation, t]);

  const runProbe = useCallback(async () => {
    setBusy('probe');
    setError(null);
    try {
      const result = await runFriendsDiagnosticsProbe({ mediaKind: 'movie' });
      setProbe(result);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(null);
    }
  }, []);

  const runRefresh = useCallback(async () => {
    setBusy('refresh');
    setError(null);
    try {
      const [movie, show] = await Promise.all([
        runFriendsDiagnosticsRefreshUncached({ mediaKind: 'movie' }),
        runFriendsDiagnosticsRefreshUncached({ mediaKind: 'show' }),
      ]);
      setRefreshResult({ movie, show, at: Date.now() });
      setProbe(await runFriendsDiagnosticsProbe({ mediaKind: 'movie' }));
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(null);
    }
  }, []);

  const runCompare = useCallback(async () => {
    setBusy('compare');
    setError(null);
    try {
      const result = await runFriendsSourcesCompare({
        moviesState: trackedMovies,
        showsState: trackedShows,
        showRatings,
        favoriteMovieIds,
        favoriteShowIds,
        t,
      });
      setCompare(result);
      setProbe(result.connection);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(null);
    }
  }, [
    favoriteMovieIds,
    favoriteShowIds,
    showRatings,
    t,
    trackedMovies,
    trackedShows,
  ]);

  const clearProductionCache = useCallback(() => {
    invalidateFriendsRecommendationsCache();
    setProbe((prev) => (prev
      ? { ...prev, productionCache: getFriendsDiagnosticsConnectionStub().productionCache }
      : prev));
  }, []);

  if (!IS_DEV) {
    return <Redirect href="/(tabs)/profile" />;
  }

  const connection = probe || stub;
  const cache = connection.productionCache || stub.productionCache;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.kicker}>{t('devFriendsRec.kicker')}</Text>
      <Text style={styles.blurb}>{t('devFriendsRec.blurb')}</Text>

      {!signedIn ? (
        <EmptyState
          title={t('devFriendsRec.signInTitle')}
          body={t('devFriendsRec.signInBody')}
        />
      ) : (
        <>
          <View style={styles.actions}>
            <PrimaryButton
              label={t('devFriendsRec.probe')}
              onPress={runProbe}
              disabled={Boolean(busy)}
            />
            <PrimaryButton
              label={t('devFriendsRec.compare')}
              variant="secondary"
              onPress={runCompare}
              disabled={Boolean(busy)}
            />
            <PrimaryButton
              label={t('devFriendsRec.refreshUncached')}
              variant="secondary"
              onPress={runRefresh}
              disabled={Boolean(busy)}
            />
            <Pressable
              accessibilityRole="button"
              onPress={clearProductionCache}
              style={({ pressed }) => [styles.linkBtn, pressed && styles.linkPressed]}
            >
              <Text style={styles.linkText}>{t('devFriendsRec.invalidateCache')}</Text>
            </Pressable>
          </View>

          {busy ? (
            <View style={styles.busyRow}>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.muted}>{t(`devFriendsRec.busy.${busy}`)}</Text>
            </View>
          ) : null}

          {error ? (
            <Text style={styles.error}>
              {t('devFriendsRec.error')}: {String(error.code || error.message || error)}
            </Text>
          ) : null}

          <Section title={t('devFriendsRec.connection')}>
            <Line label="Project ref" value={connection.projectRef} />
            <Line label="Authenticated" value={signedIn ? 'yes' : 'no'} />
            <Line label="Min rating (client V3)" value={FRIENDS_LIKE_MIN_RATING} />
            <Line label="Recency available" value={FRIENDS_SOCIAL_RECENCY_AVAILABLE ? 'yes' : 'no'} />
            <Line label="RPC status" value={connection.rpcStatus} />
            <Line label="Active source (probe)" value={connection.source} />
            <Line label="Fallback used" value={connection.fallbackUsed ? 'yes' : 'no'} />
            <Line label="Fallback reason" value={connection.fallbackReason} />
            <Line label="Safe error code" value={connection.rpcErrorCode} />
            <Line label="RPC total_count (probe)" value={connection.totalCount} />
            <Line label="Prod cache present" value={cache?.present ? 'yes' : 'no'} />
            <Line label="Prod cache version" value={cache?.version} />
            <Line label="Prod cache source" value={cache?.source} />
            <Line label="Prod cache fallback" value={cache?.fallbackUsed ? 'yes' : 'no'} />
            <Line label="Prod cache age ms" value={cache?.ageMs} />
            <Line label="Prod cache hit keys" value={(cache?.byKindKeys || []).join(',') || '—'} />
          </Section>

          {refreshResult ? (
            <Section title={t('devFriendsRec.refreshResult')}>
              <Line label="Movie RPC ok" value={refreshResult.movie?.ok ? 'yes' : 'no'} />
              <Line label="Movie loaded" value={refreshResult.movie?.loadedUnique} />
              <Line label="Movie total_count" value={refreshResult.movie?.totalCount} />
              <Line label="Show RPC ok" value={refreshResult.show?.ok ? 'yes' : 'no'} />
              <Line label="Show loaded" value={refreshResult.show?.loadedUnique} />
              <Line label="Show total_count" value={refreshResult.show?.totalCount} />
              <Text style={styles.ceilingNote}>
                Uncached probe does not write the production friends-rec module cache.
              </Text>
            </Section>
          ) : null}

          {compare ? (
            <>
              <Section title={t('devFriendsRec.compareMeta')}>
                <Line label="Elapsed ms" value={compare.elapsedMs} />
                <Line label="Activity pages" value={compare.activityMeta?.pageCount} />
                <Line label="Activity truncated" value={compare.activityMeta?.truncated ? 'yes' : 'no'} />
                <Text style={styles.ceilingNote}>{compare.ceilingsNote}</Text>
              </Section>
              <KindStats label={t('devFriendsRec.movies')} kind={compare.movie} />
              <KindStats label={t('devFriendsRec.shows')} kind={compare.show} />
            </>
          ) : (
            <Text style={styles.muted}>{t('devFriendsRec.compareHint')}</Text>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  kicker: {
    ...typography.caption,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  blurb: {
    ...typography.body,
    color: colors.textSecondary,
  },
  actions: {
    gap: spacing.sm,
  },
  linkBtn: {
    paddingVertical: spacing.sm,
  },
  linkPressed: {
    opacity: 0.7,
  },
  linkText: {
    ...typography.body,
    color: colors.primary,
  },
  busyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  error: {
    ...typography.body,
    color: colors.status.dropped,
  },
  section: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.xs,
    backgroundColor: colors.surface,
  },
  sectionTitle: {
    ...typography.subtitle,
    color: colors.text,
    marginBottom: spacing.xs,
  },
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  lineLabel: {
    ...typography.caption,
    color: colors.textMuted,
    flex: 1,
  },
  lineValue: {
    ...typography.caption,
    color: colors.text,
    flex: 1,
    textAlign: 'right',
  },
  muted: {
    ...typography.caption,
    color: colors.textMuted,
  },
  ceilingNote: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  tableBlock: {
    marginTop: spacing.md,
    gap: spacing.xs,
  },
  tableTitle: {
    ...typography.body,
    color: colors.text,
    fontWeight: '600',
  },
  rankRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingVertical: 4,
  },
  rankPos: {
    ...typography.caption,
    color: colors.textMuted,
    width: 28,
  },
  rankBody: {
    flex: 1,
    gap: 2,
  },
  rankTitle: {
    ...typography.caption,
    color: colors.text,
  },
  rankMeta: {
    ...typography.caption,
    color: colors.textMuted,
  },
});
