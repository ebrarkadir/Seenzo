/**
 * DEV-only real-user Recommendation audit.
 * Uses signed-in TrackingContext state + production Discover pool/ranking.
 * Never writes ratings, never uses service role, never changes formulas.
 */

import { resolveMovie, resolveShow } from '../data/mediaLibrary';
import {
  clearTraktListCache,
  peekTraktListCacheSize,
  recommendationMoviePool,
  recommendationShowPool,
  searchMoviesPage,
  searchShowsPage,
} from '../services/trakt/catalog';
import {
  DISCOVER_DIVERSITY_MATCH_SLACK,
  DISCOVER_DIVERSITY_MAX_SCORE_GAP,
  DISCOVER_RECOMMEND_SEE_ALL_LIMIT,
  buildDiscoverRecommendations,
  discoverStrongTasteFamilies,
  explainDiscoverCoverageEligibility,
  isMovieExcludedFromDiscover,
  isShowExcludedFromDiscover,
} from '../tracking/discoverRecommendations';
import { distinctiveTasteFamily, mediaSubgenres } from '../tracking/itemSimilarity';
import {
  PREFERENCE_ENGINE_VERSION,
  buildPreferenceProfile,
  effectiveGenreAffinity,
  mediaGenres,
  preferenceGenrePoolSlugs,
  positiveGenreEvidenceMass,
  rankCandidatesDetailed,
  relatedSeedLimitForProfile,
  scoreCandidateBreakdown,
  WATCHLIST_SORT_FOR_YOU,
} from '../tracking/preferenceProfile';
import { MATCH_SCORE_VERSION, buildMatchScoreFromTotal } from '../tracking/seenzoMatchScore';

/** See All budget — matches src/app/discover/recommendations.js */
export const AUDIT_SEE_ALL_POOL = Object.freeze({ trendingPages: 2, popularPages: 2 });
/** Rail budget — matches src/app/(tabs)/discover.js */
export const AUDIT_RAIL_POOL = Object.freeze({ trendingPages: 1, popularPages: 1 });

const SHOW_TRACK_TITLES = [
  'Merlin',
  'A Knight of the Seven Kingdoms',
  'Vikings: Valhalla',
  'Arthdal Chronicles',
  'Marco Polo',
  'Black Sails',
  'The Winter King',
  'The Witcher: Blood Origin',
  'Knightfall',
  'Better Call Saul',
  'The Wire',
  'Sons of Anarchy',
];

const INTEREST_FOCUS_GENRES = [
  'fantasy', 'history', 'war', 'crime', 'western', 'horror', 'sciencefiction',
  'thriller', 'mystery', 'comedy', 'action', 'drama', 'adventure',
];

function round4(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Number(n.toFixed(4)) : null;
}

function round6(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Number(n.toFixed(6)) : null;
}

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function familyOfMedia(media) {
  return distinctiveTasteFamily(mediaGenres(media)) || null;
}

function countFamilies(rows, getMedia = (row) => row.media || row) {
  const counts = {};
  rows.forEach((row) => {
    const family = familyOfMedia(getMedia(row)) || 'other';
    counts[family] = (counts[family] || 0) + 1;
  });
  return counts;
}

function snapshotRatings(mediaKind, tracking) {
  if (mediaKind === 'movie') {
    return Object.entries(tracking.movies || {}).map(([id, entry]) => {
      const media = resolveMovie(id);
      return {
        id,
        title: media?.title || null,
        year: media?.year ?? null,
        rating: entry?.rating ?? null,
        watched: Boolean(entry?.watched),
        saved: Boolean(entry?.saved),
        genres: mediaGenres(media),
        subgenres: mediaSubgenres(media),
      };
    }).filter((row) => row.rating != null || row.watched || row.saved);
  }
  return Object.entries(tracking.shows || {}).map(([id, entry]) => {
    const media = resolveShow(id);
    const rating = entry?.rating ?? tracking.showRatings?.[id] ?? null;
    return {
      id,
      title: media?.title || null,
      year: media?.year ?? null,
      rating,
      watched: Boolean(entry?.watched),
      saved: Boolean(entry?.saved),
      intent: entry?.intent || null,
      watchedEpisodeCount: Array.isArray(entry?.watchedEpisodeIds)
        ? entry.watchedEpisodeIds.length
        : 0,
      genres: mediaGenres(media),
      subgenres: mediaSubgenres(media),
    };
  }).filter((row) => row.rating != null || row.watched || row.saved || row.watchedEpisodeCount);
}

function snapshotEpisodeRatings(tracking) {
  const ratings = tracking.episodeRatings || {};
  const meta = tracking.episodeMeta || {};
  const kept = tracking.keptEpisodes || {};
  return Object.entries(ratings).map(([episodeId, rating]) => {
    const info = meta[episodeId] || kept[episodeId] || {};
    return {
      episodeId,
      rating,
      showId: info.showId || info.show_media_id || null,
      season: info.season ?? info.seasonNumber ?? null,
      number: info.number ?? info.episodeNumber ?? null,
      title: info.title || null,
    };
  });
}

function snapshotProfile(profile) {
  if (!profile?.ready) {
    return {
      ready: false,
      reason: profile?.reason || 'not_ready',
      engineVersion: profile?.engineVersion || PREFERENCE_ENGINE_VERSION,
    };
  }
  const genreAffinities = Object.keys(profile.genreAffinity || {})
    .map((genre) => ({
      genre,
      rawAffinity: round6(profile.genreAffinity[genre]),
      effective: round6(effectiveGenreAffinity(genre, profile)),
      count: profile.genreCounts?.[genre] || 0,
      positiveEvidenceMass: round6(positiveGenreEvidenceMass(genre, profile)),
    }))
    .sort((a, b) => (b.effective || 0) - (a.effective || 0) || a.genre.localeCompare(b.genre));

  const focusGenres = INTEREST_FOCUS_GENRES.map((genre) => ({
    genre,
    rawAffinity: round6(profile.genreAffinity?.[genre] || 0),
    effective: round6(effectiveGenreAffinity(genre, profile)),
    count: profile.genreCounts?.[genre] || 0,
    positiveEvidenceMass: round6(positiveGenreEvidenceMass(genre, profile)),
  }));

  const subgenres = Object.keys(profile.subgenreAffinity || {})
    .map((key) => ({
      key,
      affinity: round6(profile.subgenreAffinity[key]),
      count: profile.subgenreCounts?.[key] || 0,
    }))
    .sort((a, b) => (b.affinity || 0) - (a.affinity || 0))
    .slice(0, 40);

  const pairs = Object.keys(profile.pairAffinity || {})
    .map((key) => ({ key, affinity: round6(profile.pairAffinity[key]) }))
    .filter((row) => (row.affinity || 0) !== 0)
    .sort((a, b) => (b.affinity || 0) - (a.affinity || 0))
    .slice(0, 30);

  return {
    ready: true,
    reason: null,
    engineVersion: profile.engineVersion || PREFERENCE_ENGINE_VERSION,
    confidence: profile.confidence || null,
    softBroadDominates: Boolean(profile.softBroadDominates),
    topPositiveGenres: profile.topPositiveGenres || [],
    topNegativeGenres: profile.topNegativeGenres || [],
    genrePoolSlugs: preferenceGenrePoolSlugs(profile),
    relatedSeedLimit: relatedSeedLimitForProfile(profile),
    strongTasteFamilies: [...discoverStrongTasteFamilies(profile)],
    genreAffinities,
    focusGenreAffinities: focusGenres,
    subgenreAffinities: subgenres,
    pairAffinities: pairs,
    interestClusters: (profile.interestClusters || []).map((cluster) => ({
      key: cluster.key,
      strength: round4(cluster.strength),
      bestRating: cluster.bestRating ?? null,
      genres: cluster.genres || [],
      distinctive: cluster.distinctive || [],
      tasteFamily: distinctiveTasteFamily(cluster.genres || cluster.distinctive || []),
      seedIds: cluster.seedIds || [],
    })),
    positiveSeeds: (profile.similaritySeeds?.positive || []).map((seed) => ({
      id: seed.id,
      rating: seed.rating,
      weight: round4(seed.weight),
      genres: seed.genres || [],
      subgenres: seed.subgenres || [],
      interestKey: seed.interestKey || null,
      tasteFamily: distinctiveTasteFamily(seed.genres || []),
    })),
    negativeSeeds: (profile.similaritySeeds?.negative || []).map((seed) => ({
      id: seed.id,
      rating: seed.rating,
      weight: round4(seed.weight),
      genres: seed.genres || [],
      subgenres: seed.subgenres || [],
      interestKey: seed.interestKey || null,
      tasteFamily: distinctiveTasteFamily(seed.genres || []),
    })),
    topRatedSeeds: (profile.topRatedSeeds || []).map((seed) => ({
      id: seed.id,
      traktId: seed.traktId,
      rating: seed.rating,
      interestKey: seed.interestKey || null,
      subgenres: seed.subgenres || [],
    })),
  };
}

function scoreRow(media, profile, {
  id,
  relatedNeighborIds,
  rawRank = null,
  finalRank = null,
  exclusionReason = null,
  inPool = true,
  probeOutsidePool = false,
}) {
  const breakdown = profile?.ready
    ? scoreCandidateBreakdown(media, profile, { id, relatedNeighborIds })
    : null;
  const match = breakdown
    ? buildMatchScoreFromTotal(breakdown.total, { profile, media })
    : { available: false, percent: null };
  return {
    id,
    title: media?.title || null,
    year: media?.year ?? null,
    genres: mediaGenres(media),
    subgenres: mediaSubgenres(media),
    tasteFamily: familyOfMedia(media),
    discoverSources: Array.isArray(media?.discoverSources) ? media.discoverSources : null,
    relatedSeedIds: Array.isArray(media?.relatedSeedIds) ? media.relatedSeedIds : null,
    inPool,
    probeOutsidePool: Boolean(probeOutsidePool),
    exclusionReason,
    rawRank,
    finalRank,
    preference: round4(breakdown?.preference),
    similarity: round4(breakdown?.similarity),
    rawTotal: round4(breakdown?.total),
    matchPercent: match?.available ? match.percent : null,
    matchVersion: match?.version ?? MATCH_SCORE_VERSION,
    preferenceParts: breakdown?.preferenceParts ? {
      positiveBlend: round4(breakdown.preferenceParts.positiveBlend),
      negativeContribution: round4(breakdown.preferenceParts.negativeContribution),
      clusterContribution: round4(breakdown.preferenceParts.clusterContribution),
      coverageContribution: round4(breakdown.preferenceParts.coverageContribution),
      pairContribution: round4(breakdown.preferenceParts.pairContribution),
      subgenreContribution: round4(breakdown.preferenceParts.subgenreContribution),
      broadOnlyPenalty: round4(breakdown.preferenceParts.broadOnlyPenalty),
      bestPairKey: breakdown.preferenceParts.bestPairKey || null,
      bestSubgenre: breakdown.preferenceParts.bestSubgenre || null,
      effectiveByGenre: breakdown.preferenceParts.effectiveByGenre || {},
    } : null,
    similarityParts: breakdown?.similarityParts ? {
      bestSeedId: breakdown.similarityParts.bestSeedId || null,
      bestPositive: round4(breakdown.similarityParts.bestPositive),
      bestNegative: round4(breakdown.similarityParts.bestNegative),
      related: round4(breakdown.similarityParts.related),
      relatedContribution: round4(breakdown.similarityParts.relatedContribution),
      negativeContribution: round4(breakdown.similarityParts.negativeContribution),
      capped: Boolean(breakdown.similarityParts.capped),
      delta: round4(breakdown.similarityParts.delta),
      parts: breakdown.similarityParts.parts || null,
    } : null,
  };
}

async function resolveTitleProbe(mediaKind, title) {
  const page = mediaKind === 'show'
    ? await searchShowsPage(title, 1)
    : await searchMoviesPage(title, 1);
  const items = Array.isArray(page?.items) ? page.items : [];
  if (!items.length) {
    return null;
  }
  const want = normalizeTitle(title);
  const exact = items.find((item) => normalizeTitle(item.title) === want);
  if (exact) {
    return exact;
  }
  const starts = items.find((item) => normalizeTitle(item.title).startsWith(want));
  return starts || items[0];
}

function findInPoolByTitle(pool, title) {
  const want = normalizeTitle(title);
  return (Array.isArray(pool) ? pool : []).find((item) => {
    const got = normalizeTitle(item?.title);
    return got === want || got.includes(want) || want.includes(got);
  }) || null;
}

function bestCandidatesByFamily(scoredRows, limitPerFamily = 5) {
  const byFamily = {};
  scoredRows.forEach((row) => {
    if (row.exclusionReason || row.probeOutsidePool) {
      return;
    }
    const family = row.tasteFamily || 'other';
    if (!byFamily[family]) {
      byFamily[family] = [];
    }
    byFamily[family].push(row);
  });
  const out = {};
  Object.keys(byFamily).forEach((family) => {
    out[family] = byFamily[family]
      .slice()
      .sort((a, b) => (b.rawTotal || 0) - (a.rawTotal || 0))
      .slice(0, limitPerFamily)
      .map((row) => ({
        id: row.id,
        title: row.title,
        matchPercent: row.matchPercent,
        rawTotal: row.rawTotal,
        rawRank: row.rawRank,
        finalRank: row.finalRank,
        genres: row.genres,
        subgenres: row.subgenres,
      }));
  });
  return out;
}

/**
 * Run production Recommended audit for one media kind using live tracking state.
 */
export async function runMediaKindRecommendationAudit({
  mediaKind,
  tracking,
  favorites = { movieIds: [], showIds: [] },
  t = null,
  bypassCache = true,
  poolBudget = AUDIT_SEE_ALL_POOL,
  trackTitles = null,
} = {}) {
  const kind = mediaKind === 'show' ? 'show' : 'movie';
  const cacheSizeBefore = peekTraktListCacheSize();
  if (bypassCache) {
    clearTraktListCache();
  }

  const moviesState = tracking.movies || {};
  const showsState = tracking.shows || {};
  const showRatings = tracking.showRatings || {};
  const profile = buildPreferenceProfile(
    {
      movies: moviesState,
      shows: showsState,
      showRatings,
    },
    {
      mediaKind: kind,
      resolveMovie,
      resolveShow,
      favoriteMovieIds: favorites.movieIds || [],
      favoriteShowIds: favorites.showIds || [],
    }
  );

  const retrievalTrace = {
    bypassCache: Boolean(bypassCache),
    cacheSizeBefore,
    cacheSizeAfterClear: bypassCache ? 0 : peekTraktListCacheSize(),
  };

  const pool = kind === 'show'
    ? await recommendationShowPool({
      ...poolBudget,
      profile: profile.ready ? profile : null,
      auditCollector: retrievalTrace,
    })
    : await recommendationMoviePool({
      ...poolBudget,
      profile: profile.ready ? profile : null,
      auditCollector: retrievalTrace,
    });

  const relatedNeighborIds = pool.relatedNeighborIds || [];
  const neighborSet = new Set(
    Array.isArray(relatedNeighborIds) ? relatedNeighborIds : [...relatedNeighborIds]
  );

  const excluded = [];
  const eligiblePool = [];
  (Array.isArray(pool) ? pool : []).forEach((item) => {
    const id = String(item?.id || '').trim();
    if (!id) {
      return;
    }
    let reason = null;
    if (kind === 'movie' && isMovieExcludedFromDiscover(id, moviesState, item)) {
      reason = 'excluded_movie_tracked_or_rated';
    }
    if (kind === 'show' && isShowExcludedFromDiscover(id, showsState, resolveShow, showRatings, item)) {
      reason = 'excluded_show_tracked_or_rated';
    }
    if (reason) {
      excluded.push({
        id,
        title: item.title || null,
        reason,
        tasteFamily: familyOfMedia(item),
        sources: item.discoverSources || null,
      });
      return;
    }
    eligiblePool.push(item);
  });

  const rawRanked = profile.ready
    ? rankCandidatesDetailed(eligiblePool, {
      profile,
      mode: WATCHLIST_SORT_FOR_YOU,
      getId: (item) => item.id,
      getTitle: (item) => item.title || '',
      getMedia: (item) => item,
      relatedNeighborIds: neighborSet,
    })
    : [];

  const diversityAuditTrace = [];
  const recommendations = buildDiscoverRecommendations(pool, {
    profile,
    mediaKind: kind,
    moviesState,
    showsState,
    showRatings,
    resolveShow,
    limit: DISCOVER_RECOMMEND_SEE_ALL_LIMIT,
    t,
    applyInterestDiversity: true,
    diversityAuditTrace,
  });

  const rawRankById = new Map(rawRanked.map((row, index) => [row.id, index + 1]));
  const finalRankById = new Map(
    (recommendations.items || []).map((row, index) => [row.id, index + 1])
  );

  const topScore = rawRanked[0]?.score;
  const topMatch = rawRanked[0]
    ? buildMatchScoreFromTotal(rawRanked[0].score, {
      profile,
      media: rawRanked[0].media || rawRanked[0].item,
    }).percent
    : null;

  const scoredCandidates = rawRanked.map((row) => {
    const media = row.media || row.item;
    const scored = scoreRow(media, profile, {
      id: row.id,
      relatedNeighborIds: neighborSet,
      rawRank: rawRankById.get(row.id) || null,
      finalRank: finalRankById.get(row.id) || null,
      inPool: true,
    });
    // Prefer production ranking breakdown totals when present.
    if (row.breakdown) {
      scored.preference = round4(row.breakdown.preference);
      scored.similarity = round4(row.breakdown.similarity);
      scored.rawTotal = round4(row.score);
      const match = buildMatchScoreFromTotal(row.score, { profile, media });
      scored.matchPercent = match.available ? match.percent : null;
    }
    if (topScore != null && topMatch != null) {
      scored.coverageGate = explainDiscoverCoverageEligibility(
        row,
        profile,
        topScore,
        topMatch
      );
    }
    return scored;
  });

  const titlesToTrack = Array.isArray(trackTitles)
    ? trackTitles
    : (kind === 'show' ? SHOW_TRACK_TITLES : []);

  const trackedTitles = [];
  for (const title of titlesToTrack) {
    const inPool = findInPoolByTitle(pool, title);
    if (inPool) {
      const excludedHit = excluded.find((row) => row.id === inPool.id);
      const scored = scoredCandidates.find((row) => row.id === inPool.id)
        || scoreRow(inPool, profile, {
          id: inPool.id,
          relatedNeighborIds: neighborSet,
          rawRank: rawRankById.get(inPool.id) || null,
          finalRank: finalRankById.get(inPool.id) || null,
          exclusionReason: excludedHit?.reason || null,
          inPool: true,
        });
      trackedTitles.push({
        requestedTitle: title,
        status: excludedHit ? 'in_pool_excluded' : 'in_pool',
        ...scored,
      });
      continue;
    }
    let probe = null;
    try {
      probe = await resolveTitleProbe(kind, title);
    } catch (_err) {
      probe = null;
    }
    if (!probe) {
      trackedTitles.push({
        requestedTitle: title,
        status: 'not_found_in_pool_or_search',
        inPool: false,
        probeOutsidePool: false,
      });
      continue;
    }
    const probeScore = scoreRow(probe, profile, {
      id: probe.id,
      relatedNeighborIds: neighborSet,
      inPool: false,
      probeOutsidePool: true,
    });
    trackedTitles.push({
      requestedTitle: title,
      status: 'missing_from_retrieval_pool_probe_only',
      note: 'Scored outside production pool — not a Recommended result.',
      resolvedProbeTitle: probe.title || null,
      ...probeScore,
    });
  }

  // For movies without a fixed title list, track best western/horror/scifi/crime.
  const familyLeaders = bestCandidatesByFamily(scoredCandidates, 5);

  const finalTop20 = (recommendations.items || []).slice(0, 20).map((row, index) => ({
    finalRank: index + 1,
    id: row.id,
    title: row.media?.title || row.id,
    matchPercent: row.matchPercent,
    rawTotal: round4(row.score),
    tasteFamily: familyOfMedia(row.media),
    genres: mediaGenres(row.media),
    subgenres: mediaSubgenres(row.media),
    sources: row.discoverSources || null,
    rawRank: rawRankById.get(row.id) || null,
  }));

  const rawTop20 = rawRanked.slice(0, 20).map((row, index) => ({
    rawRank: index + 1,
    id: row.id,
    title: (row.media || row.item)?.title || row.id,
    score: round4(row.score),
    matchPercent: buildMatchScoreFromTotal(row.score, {
      profile,
      media: row.media || row.item,
    }).percent,
    tasteFamily: familyOfMedia(row.media || row.item),
    genres: mediaGenres(row.media || row.item),
  }));

  const familyFromPages = {};
  (retrievalTrace.pages || []).forEach((page) => {
    const key = page.genreSlug || page.source || 'unknown';
    familyFromPages[key] = {
      source: page.source,
      genreSlug: page.genreSlug,
      seedId: page.seedId,
      count: page.count,
      cacheHit: page.cacheHit,
      familyHintCounts: countFamilies(page.items || [], (item) => item),
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    mediaKind: kind,
    pipeline: {
      surface: 'discover_recommended_see_all',
      poolBudget,
      applyInterestDiversity: true,
      engineVersion: PREFERENCE_ENGINE_VERSION,
      matchScoreVersion: MATCH_SCORE_VERSION,
      bypassCache: Boolean(bypassCache),
    },
    inputs: {
      ratings: snapshotRatings(kind, tracking),
      episodeRatings: kind === 'show' ? snapshotEpisodeRatings(tracking) : [],
      episodeRatingCount: kind === 'show' ? Object.keys(tracking.episodeRatings || {}).length : 0,
    },
    profile: snapshotProfile(profile),
    retrieval: {
      ...retrievalTrace,
      excludedCount: excluded.length,
      excludedSample: excluded.slice(0, 40),
      eligibleCount: eligiblePool.length,
      poolFamilyDistribution: countFamilies(eligiblePool),
      pageFamilyHints: familyFromPages,
    },
    diversity: {
      applyInterestDiversity: true,
      thresholds: {
        maxScoreGap: DISCOVER_DIVERSITY_MAX_SCORE_GAP,
        maxMatchGap: DISCOVER_DIVERSITY_MATCH_SLACK,
      },
      topScore: round4(topScore),
      topMatch,
      beforeTop8Families: countFamilies(rawRanked.slice(0, 8), (row) => row.media || row.item),
      afterTop8Families: countFamilies(finalTop20.slice(0, 8)),
      beforeTop20Families: countFamilies(rawRanked.slice(0, 20), (row) => row.media || row.item),
      afterTop20Families: countFamilies(finalTop20),
      events: diversityAuditTrace,
    },
    ranking: {
      rawTop20,
      finalTop20,
      recommendationsReady: Boolean(recommendations.ready),
      recommendationsReason: recommendations.reason || null,
      rankedTotal: recommendations.total || 0,
      uiOrderMatchesAuditFinal: true,
    },
    scoring: {
      candidateCount: scoredCandidates.length,
      // Full candidate score table for offline analysis (may be large).
      candidates: scoredCandidates,
      bestByFamily: familyLeaders,
    },
    trackedTitles,
  };
}

export async function runRealUserRecommendationAudit({
  tracking,
  favorites = { movieIds: [], showIds: [] },
  t = null,
  bypassCache = true,
} = {}) {
  const shows = await runMediaKindRecommendationAudit({
    mediaKind: 'show',
    tracking,
    favorites,
    t,
    bypassCache,
    poolBudget: AUDIT_SEE_ALL_POOL,
    trackTitles: SHOW_TRACK_TITLES,
  });
  const movies = await runMediaKindRecommendationAudit({
    mediaKind: 'movie',
    tracking,
    favorites,
    t,
    bypassCache,
    poolBudget: AUDIT_SEE_ALL_POOL,
    trackTitles: null,
  });

  const summary = {
    generatedAt: new Date().toISOString(),
    note: 'PII stripped: no email, user UUID, tokens, or friend ids. Media trakt ids retained for diagnosis.',
    engineVersion: PREFERENCE_ENGINE_VERSION,
    matchScoreVersion: MATCH_SCORE_VERSION,
    bypassCache: Boolean(bypassCache),
    shows: {
      ready: shows.profile?.ready,
      genrePoolSlugs: shows.profile?.genrePoolSlugs || [],
      strongFamilies: shows.profile?.strongTasteFamilies || [],
      poolSize: shows.retrieval?.uniqueAfterDedupe ?? null,
      eligible: shows.retrieval?.eligibleCount ?? null,
      top8FamiliesBefore: shows.diversity?.beforeTop8Families || {},
      top8FamiliesAfter: shows.diversity?.afterTop8Families || {},
      top20FamiliesAfter: shows.diversity?.afterTop20Families || {},
      diversitySkip: (shows.diversity?.events || []).filter((e) => e.type === 'skip'),
      trackedTitleStatuses: (shows.trackedTitles || []).map((row) => ({
        title: row.requestedTitle,
        status: row.status,
        inPool: row.inPool,
        matchPercent: row.matchPercent ?? null,
        rawRank: row.rawRank ?? null,
        finalRank: row.finalRank ?? null,
        tasteFamily: row.tasteFamily ?? null,
        coverageReasons: row.coverageGate?.reasons || null,
      })),
      finalTop12: (shows.ranking?.finalTop20 || []).slice(0, 12),
    },
    movies: {
      ready: movies.profile?.ready,
      genrePoolSlugs: movies.profile?.genrePoolSlugs || [],
      strongFamilies: movies.profile?.strongTasteFamilies || [],
      poolSize: movies.retrieval?.uniqueAfterDedupe ?? null,
      eligible: movies.retrieval?.eligibleCount ?? null,
      top8FamiliesBefore: movies.diversity?.beforeTop8Families || {},
      top8FamiliesAfter: movies.diversity?.afterTop8Families || {},
      top20FamiliesAfter: movies.diversity?.afterTop20Families || {},
      diversitySkip: (movies.diversity?.events || []).filter((e) => e.type === 'skip'),
      bestByFamily: movies.scoring?.bestByFamily || {},
      finalTop12: (movies.ranking?.finalTop20 || []).slice(0, 12),
    },
  };

  return {
    summary,
    shows,
    movies,
    files: {
      'recommendation-audit-summary.json': summary,
      'recommendation-audit-shows.json': shows,
      'recommendation-audit-movies.json': movies,
    },
  };
}
