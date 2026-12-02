/**
 * DEV-only Recommendation Test screen.
 * Uses production Discover pool + ranking. Never writes tracking/Supabase.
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
import { Redirect, router, useNavigation } from 'expo-router';
import { useTranslation } from 'react-i18next';

import Artwork from '../../services/artwork/Artwork';
import MatchFitLabel from '../../components/media/MatchFitLabel';
import PrimaryButton from '../../components/ui/PrimaryButton';
import EmptyState from '../../components/ui/EmptyState';
import {
  RECOMMENDATION_TEST_PROFILES,
  getRecommendationTestProfile,
} from '../../dev/recommendationTestProfiles';
import {
  recommendationMoviePool,
  recommendationShowPool,
  searchMoviesPage,
  searchShowsPage,
} from '../../services/trakt/catalog';
import { getTraktConfigStatus } from '../../services/trakt/config';
import { colors, radii, spacing, typography } from '../../theme';
import {
  DISCOVER_RECOMMEND_SEE_ALL_LIMIT,
  buildDiscoverRecommendations,
} from '../../tracking/discoverRecommendations';
import {
  buildPreferenceProfile,
  preferenceGenrePoolSlugs,
  scoreCandidateBreakdown,
} from '../../tracking/preferenceProfile';

const IS_DEV = typeof __DEV__ !== 'undefined' && __DEV__;
const POOL = { trendingPages: 2, popularPages: 2 };
const RESULT_LIMIT = 20;

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function resolveSeedMedia(mediaKind, title) {
  const query = String(title || '').trim();
  if (!query) {
    return null;
  }
  const page = mediaKind === 'show'
    ? await searchShowsPage(query, 1)
    : await searchMoviesPage(query, 1);
  const items = Array.isArray(page?.items) ? page.items : [];
  if (!items.length) {
    return null;
  }
  const want = normalizeTitle(query);
  const exact = items.find((item) => normalizeTitle(item.title) === want);
  if (exact) {
    return exact;
  }
  const starts = items.find((item) => normalizeTitle(item.title).startsWith(want));
  return starts || items[0];
}

function buildSimulatedState(mediaKind, ratedMedia) {
  if (mediaKind === 'show') {
    const shows = {};
    const showRatings = {};
    ratedMedia.forEach(({ media, rating }) => {
      shows[media.id] = {
        watched: true,
        saved: false,
        rating,
        watchedEpisodeIds: [],
      };
      showRatings[media.id] = rating;
    });
    return { shows, showRatings, movies: {} };
  }
  const movies = {};
  ratedMedia.forEach(({ media, rating }) => {
    movies[media.id] = {
      watched: true,
      saved: false,
      rating,
    };
  });
  return { movies, shows: {}, showRatings: {} };
}

function formatDebug(breakdown, { relatedHit = false } = {}) {
  if (!breakdown) {
    return '';
  }
  const pref = Number(breakdown.preference);
  const sim = Number(breakdown.similarity);
  const total = Number(breakdown.total);
  const parts = [
    `total ${Number.isFinite(total) ? total.toFixed(3) : '—'}`,
    `pref ${Number.isFinite(pref) ? pref.toFixed(3) : '—'}`,
    `sim ${Number.isFinite(sim) ? sim.toFixed(3) : '—'}`,
  ];
  const pair = breakdown.preferenceParts?.bestPairKey;
  if (pair) {
    parts.push(`pair ${pair}`);
  }
  const focus = breakdown.preferenceParts?.focusFactor;
  if (Number.isFinite(focus) && focus < 1) {
    parts.push(`focus ${focus.toFixed(2)}`);
  }
  const related = Number(breakdown.similarityParts?.relatedContribution)
    || Number(breakdown.similarityParts?.related);
  if (relatedHit || (Number.isFinite(related) && related > 0)) {
    parts.push('related');
  }
  return parts.join(' · ');
}

export default function RecommendationTestScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const config = getTraktConfigStatus();
  const [profileId, setProfileId] = useState(RECOMMENDATION_TEST_PROFILES[0].id);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [seedSummary, setSeedSummary] = useState([]);
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: t('devRecTest.title') });
  }, [navigation, t]);

  const selected = useMemo(() => getRecommendationTestProfile(profileId), [profileId]);

  const runProfile = useCallback(async (profile) => {
    if (!profile || !config.ready) {
      return;
    }
    setLoading(true);
    setError(null);
    setRows([]);
    setMeta(null);
    try {
      const catalog = {};
      const ratedMedia = [];
      const unresolved = [];
      const allSeeds = [
        ...(profile.seeds || []).map((seed) => ({ ...seed, role: 'positive' })),
        ...(profile.negatives || []).map((seed) => ({ ...seed, role: 'negative' })),
      ];
      for (const seed of allSeeds) {
        const media = await resolveSeedMedia(profile.mediaKind, seed.title);
        if (!media?.id || !media.genres?.length) {
          unresolved.push(seed.title);
          continue;
        }
        catalog[media.id] = media;
        ratedMedia.push({ media, rating: seed.rating, role: seed.role, title: media.title });
      }
      if (ratedMedia.filter((row) => row.rating >= 7).length < 3) {
        throw new Error(`Could not resolve enough seeds (${unresolved.join(', ') || 'unknown'})`);
      }

      const state = buildSimulatedState(profile.mediaKind, ratedMedia);
      const resolveMovie = profile.mediaKind === 'movie'
        ? (id) => catalog[id] || null
        : undefined;
      const resolveShow = profile.mediaKind === 'show'
        ? (id) => catalog[id] || null
        : undefined;
      const preferenceProfile = buildPreferenceProfile(state, {
        mediaKind: profile.mediaKind,
        resolveMovie,
        resolveShow,
      });
      if (!preferenceProfile.ready) {
        throw new Error(`Profile not ready: ${preferenceProfile.reason || 'unknown'}`);
      }

      const pool = profile.mediaKind === 'show'
        ? await recommendationShowPool({
          ...POOL,
          profile: preferenceProfile,
        })
        : await recommendationMoviePool({
          ...POOL,
          profile: preferenceProfile,
        });

      const recommendations = buildDiscoverRecommendations(pool, {
        profile: preferenceProfile,
        mediaKind: profile.mediaKind,
        moviesState: state.movies,
        showsState: state.shows,
        showRatings: state.showRatings,
        resolveShow,
        limit: DISCOVER_RECOMMEND_SEE_ALL_LIMIT,
        t,
      });

      // Must reuse ranking breakdown / same relatedNeighborIds — a bare rescore
      // omits related-neighbor similarity and looks "out of order" vs the list.
      const relatedNeighborIds = recommendations.relatedNeighborIds
        || pool.relatedNeighborIds
        || null;
      const relatedSet = relatedNeighborIds instanceof Set
        ? relatedNeighborIds
        : new Set(Array.isArray(relatedNeighborIds) ? relatedNeighborIds : []);

      const items = (recommendations.items || []).slice(0, RESULT_LIMIT).map((row, index) => {
        const breakdown = row.breakdown || scoreCandidateBreakdown(row.media, preferenceProfile, {
          id: row.id,
          relatedNeighborIds,
        });
        return {
          rank: index + 1,
          id: row.id,
          title: row.media?.title || row.id,
          posterPath: row.media?.posterPath || null,
          genres: Array.isArray(row.media?.genres) ? row.media.genres.join(', ') : '',
          reason: row.reason || '—',
          matchPercent: row.matchPercent,
          matchAvailable: Boolean(row.match?.available),
          debug: formatDebug(breakdown, { relatedHit: relatedSet.has(row.id) }),
          sources: Array.isArray(row.discoverSources) ? row.discoverSources.join(',') : '',
        };
      });

      setSeedSummary(ratedMedia.map((row) => ({
        title: row.title,
        rating: row.rating,
        role: row.role,
        genres: (row.media.genres || []).slice(0, 3).join(', '),
      })));
      setRows(items);
      setMeta({
        mediaKind: profile.mediaKind,
        poolSize: Array.isArray(pool) ? pool.length : 0,
        rankedTotal: recommendations.total || 0,
        genreSlugs: preferenceGenrePoolSlugs(preferenceProfile),
        unresolved,
        engine: preferenceProfile.engineVersion,
      });
    } catch (err) {
      setError(err);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [config.ready, t]);

  if (!IS_DEV) {
    return <Redirect href="/(tabs)/profile" />;
  }

  if (!config.ready) {
    return (
      <View style={styles.screen}>
        <EmptyState title={t('devRecTest.unavailable')} body={t(`trakt.errors.${config.reason}`)} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.kicker}>{t('devRecTest.kicker')}</Text>
      <Text style={styles.body}>{t('devRecTest.blurb')}</Text>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {RECOMMENDATION_TEST_PROFILES.map((profile) => {
          const active = profile.id === profileId;
          return (
            <Pressable
              key={profile.id}
              accessibilityRole="button"
              onPress={() => {
                setProfileId(profile.id);
                runProfile(profile);
              }}
              style={[styles.chip, active && styles.chipActive]}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>{profile.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {selected ? (
        <Text style={styles.meta}>{selected.blurb} · {selected.mediaKind}</Text>
      ) : null}

      <PrimaryButton
        label={loading ? t('common.loading') : t('devRecTest.run')}
        disabled={loading}
        onPress={() => selected && runProfile(selected)}
      />

      {error ? (
        <Text style={styles.error}>{String(error.message || error)}</Text>
      ) : null}

      {meta ? (
        <Text style={styles.meta}>
          {t('devRecTest.meta', {
            pool: meta.poolSize,
            ranked: meta.rankedTotal,
            slugs: (meta.genreSlugs || []).join(', ') || '—',
            engine: meta.engine,
          })}
        </Text>
      ) : null}

      {seedSummary.length ? (
        <View style={styles.seedBox}>
          <Text style={styles.section}>{t('devRecTest.seeds')}</Text>
          {seedSummary.map((seed) => (
            <Text key={`${seed.title}-${seed.rating}`} style={styles.seedLine}>
              {seed.role === 'negative' ? '−' : '+'} {seed.title} ({seed.rating}/10)
              {seed.genres ? ` · ${seed.genres}` : ''}
            </Text>
          ))}
          {meta?.unresolved?.length ? (
            <Text style={styles.warn}>
              {t('devRecTest.unresolved', { titles: meta.unresolved.join(', ') })}
            </Text>
          ) : null}
        </View>
      ) : null}

      {loading ? (
        <ActivityIndicator color={colors.primary} style={styles.spinner} />
      ) : null}

      <Text style={styles.section}>{t('devRecTest.results', { count: rows.length })}</Text>
      {rows.map((row) => (
        <Pressable
          key={row.id}
          accessibilityRole="button"
          onPress={() => {
            if (selected?.mediaKind === 'show') {
              router.push(`/show/${row.id}`);
              return;
            }
            router.push(`/movie/${row.id}`);
          }}
          style={styles.card}
        >
          <View style={styles.cardRow}>
            <Artwork posterPath={row.posterPath} width={64} height={96} />
            <View style={styles.cardBody}>
              <Text style={styles.rank}>#{row.rank}</Text>
              <Text style={styles.title}>{row.title}</Text>
              <MatchFitLabel
                percent={row.matchPercent}
                available={row.matchAvailable}
                variant="inline"
              />
              <Text style={styles.reason}>{row.reason}</Text>
              {row.genres ? <Text style={styles.debug}>{row.genres}</Text> : null}
              <Text style={styles.debug}>{row.debug}</Text>
              {row.sources ? <Text style={styles.debug}>src {row.sources}</Text> : null}
            </View>
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: spacing.md,
    gap: spacing.sm,
    paddingBottom: spacing.xl,
  },
  kicker: {
    ...typography.caption,
    color: colors.textMuted,
    textTransform: 'uppercase',
  },
  body: {
    ...typography.body,
    color: colors.textSecondary,
  },
  chips: {
    gap: spacing.xs,
    paddingVertical: spacing.xs,
  },
  chip: {
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    marginRight: spacing.xs,
    backgroundColor: colors.surface,
  },
  chipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipText: {
    ...typography.caption,
    color: colors.text,
  },
  chipTextActive: {
    color: colors.onPrimary,
    fontWeight: '600',
  },
  meta: {
    ...typography.caption,
    color: colors.textMuted,
  },
  section: {
    ...typography.body,
    color: colors.text,
    fontWeight: '600',
    marginTop: spacing.sm,
  },
  seedBox: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.sm,
    gap: 4,
  },
  seedLine: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  warn: {
    ...typography.caption,
    color: colors.status.dropped,
  },
  error: {
    ...typography.body,
    color: colors.status.dropped,
  },
  spinner: {
    marginVertical: spacing.md,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.sm,
    marginTop: spacing.xs,
  },
  cardRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  cardBody: {
    flex: 1,
    gap: 4,
  },
  rank: {
    ...typography.caption,
    color: colors.textMuted,
  },
  title: {
    ...typography.body,
    color: colors.text,
    fontWeight: '600',
  },
  reason: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  debug: {
    ...typography.caption,
    color: colors.textMuted,
    fontSize: 11,
  },
});
