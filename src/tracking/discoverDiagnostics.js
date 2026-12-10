/**
 * Dev-only Discover / For You diagnostics. No secrets, no PII, no API keys.
 * Active only when __DEV__ is true. Does not change ranking.
 *
 * IMPORTANT: never do heavy work synchronously during React render/useMemo.
 * All logging is deferred so concurrent rendering cannot abort the UI tree.
 */
import { mediaSubgenres } from './itemSimilarity';
import {
  effectiveGenreAffinity,
  genreSpecificityWeight,
  mediaGenres,
  PREFERENCE_ENGINE_VERSION,
  preferenceGenrePoolSlugs,
  RELEVANCE_V4_WEIGHTS,
  scoreCandidateBreakdown,
} from './preferenceProfile';

/** Titles we always expand with full score/metadata lines when present. */
const FOCUS_TITLE_RE = /merlin|frieren|one piece|starfleet|knight of the seven|fallout|his dark materials|percy jackson|shadow and bone|wheel of time|witcher/i;

let affinityLogAt = 0;

function isDev() {
  return typeof __DEV__ !== 'undefined' && __DEV__;
}

function safeId(id) {
  return String(id || '').trim();
}

function round4(value) {
  return Number(Number(value || 0).toFixed(4));
}

function round6(value) {
  return Number(Number(value || 0).toFixed(6));
}

function isFocusTitle(title) {
  return FOCUS_TITLE_RE.test(String(title || ''));
}

/** Defer side effects out of render. Never throw into React. */
function deferDiag(work) {
  if (!isDev()) {
    return;
  }
  setTimeout(() => {
    try {
      work();
    } catch (error) {
      const message = error?.message || String(error);
      console.log('[seenzo:discover-diag] error', message);
    }
  }, 0);
}

function safeJson(value) {
  try {
    return JSON.stringify(value ?? null);
  } catch (_err) {
    return '"[unserializable]"';
  }
}

function profileAffinitySnapshot(profile) {
  if (!profile?.ready) {
    return null;
  }
  const top = Array.isArray(profile.topPositiveGenres) ? profile.topPositiveGenres : [];
  const genres = [...new Set([...top, 'fantasy', 'mystery', 'adventure', 'drama', 'action'])];
  const rows = genres.map((genre) => {
    const raw = Number(profile.genreAffinity?.[genre]) || 0;
    const weak = Number(profile.weakGenreAffinity?.[genre]) || 0;
    const count = Number(profile.genreCounts?.[genre]) || 0;
    const specificity = genreSpecificityWeight(genre, profile);
    const effective = effectiveGenreAffinity(genre, profile);
    return {
      genre,
      rawAffinity: round6(raw),
      weakAffinity: round6(weak),
      count,
      specificity: round6(specificity),
      effective: round6(effective),
    };
  }).filter((row) => row.rawAffinity !== 0 || row.weakAffinity !== 0 || top.includes(row.genre));

  const clusters = (Array.isArray(profile.interestClusters) ? profile.interestClusters : [])
    .slice(0, 4)
    .map((cluster) => ({
      key: cluster.key || null,
      distinctive: cluster.distinctive || [],
      genres: cluster.genres || [],
      seedIds: cluster.seedIds || [],
    }));

  const relatedSeeds = (Array.isArray(profile.topRatedSeeds) ? profile.topRatedSeeds : [])
    .map((seed) => ({
      id: seed.id || null,
      traktId: seed.traktId || null,
      rating: seed.rating ?? null,
      interestKey: seed.interestKey || null,
    }));

  const weakMystery = Object.values(profile.weakById || {})
    .filter((row) => Array.isArray(row.genres) && row.genres.includes('mystery'))
    .slice(0, 8)
    .map((row) => ({
      id: row.id,
      source: row.source,
      genres: row.genres,
      signal: round6(row.signal),
    }));

  const pairKeys = Object.keys(profile.pairAffinity || {})
    .filter((key) => (Number(profile.pairAffinity[key]) || 0) > 0)
    .sort((left, right) => (
      (Number(profile.pairAffinity[right]) || 0) - (Number(profile.pairAffinity[left]) || 0)
      || left.localeCompare(right)
    ))
    .slice(0, 8)
    .map((key) => ({ key, affinity: round6(profile.pairAffinity[key]) }));

  const seedSubgenres = (Array.isArray(profile.topRatedSeeds) ? profile.topRatedSeeds : []).map((seed) => ({
    id: seed.id || null,
    traktId: seed.traktId || null,
    rating: seed.rating ?? null,
    subgenres: Array.isArray(seed.subgenres) ? seed.subgenres : [],
  }));
  const subgenreKeys = Object.keys(profile.subgenreAffinity || {})
    .filter((key) => (Number(profile.subgenreAffinity[key]) || 0) > 0)
    .sort((left, right) => (
      (Number(profile.subgenreAffinity[right]) || 0) - (Number(profile.subgenreAffinity[left]) || 0)
      || left.localeCompare(right)
    ))
    .slice(0, 10)
    .map((key) => ({ key, affinity: round6(profile.subgenreAffinity[key]) }));

  return {
    engineVersion: profile.engineVersion || PREFERENCE_ENGINE_VERSION,
    topPositiveGenres: top,
    genrePoolSlugs: preferenceGenrePoolSlugs(profile),
    affinities: rows,
    topPairs: pairKeys,
    topSubgenres: subgenreKeys,
    seedSubgenres,
    seedsWithSubgenres: seedSubgenres.filter((row) => row.subgenres.length > 0).length,
    clusters,
    relatedSeeds,
    weakMysteryContributors: weakMystery,
    note: 'topPositiveGenres sorts by raw genreAffinity (not specificity-weighted effective). Soft-broad drama/action/adventure/animation are skipped for genre-popular pool.',
  };
}

function similarityExplain(sim) {
  if (!sim) {
    return null;
  }
  const weights = RELEVANCE_V4_WEIGHTS;
  return {
    bestSeedId: sim.bestSeedId || null,
    distinctiveGenreJaccard: round6(sim.parts?.genre ?? 0),
    genrePairOverlap: round6(sim.parts?.pair ?? 0),
    subgenreOverlap: round6(sim.parts?.subgenre ?? 0),
    usedSubgenreBlend: Boolean(sim.parts?.usedSubgenreBlend),
    overviewToken: round6(sim.parts?.overview ?? 0),
    overviewWeight: weights.overview,
    bestPositive: round6(sim.bestPositive),
    relatedFlag: round6(sim.related),
    relatedContribution: round6(sim.relatedContribution ?? (sim.related || 0) * weights.related),
    bestNegative: round6(sim.bestNegative),
    negativeContribution: round6(sim.negativeContribution ?? (sim.bestNegative || 0) * weights.negative),
    rawBeforeCap: round6(sim.raw != null
      ? sim.raw
      : (sim.bestPositive || 0)
        + (sim.related || 0) * weights.related
        - (sim.bestNegative || 0) * weights.negative),
    cap: weights.cap,
    capped: Boolean(sim.capped),
    finalDelta: round6(sim.delta),
  };
}

function preferenceExplain(parts) {
  if (!parts) {
    return null;
  }
  return {
    genres: parts.genres || [],
    subgenres: parts.subgenres || [],
    effectiveByGenre: parts.effectiveByGenre || {},
    positiveBlend: round6(parts.positiveBlend),
    negativeContribution: round6(parts.negativeContribution),
    bestPairKey: parts.bestPairKey || null,
    pairContribution: round6(parts.pairContribution),
    subgenreContribution: round6(parts.subgenreContribution),
    bestSubgenre: parts.bestSubgenre || null,
    clusterContribution: round6(parts.clusterContribution),
    coverageContribution: round6(parts.coverageContribution),
    broadOnlyPenalty: round6(parts.broadOnlyPenalty),
    favoriteBoost: round6(parts.favoriteBoost),
    score: round6(parts.score),
  };
}

function buildCandidateRow(row, {
  profile,
  neighborIds = null,
  rank = 1,
  getMedia = (item) => item?.media || item?.item || item,
  getId = (item) => item?.id,
  getTitle = (item) => item?.title || '',
} = {}) {
  const media = getMedia(row);
  const id = safeId(getId(row));
  const title = getTitle(row) || media?.title || '';
  const breakdown = profile?.ready
    ? scoreCandidateBreakdown(media, profile, { id, relatedNeighborIds: neighborIds })
    : { total: 0, preference: 0, similarity: 0, preferenceParts: null, similarityParts: null };
  const genres = mediaGenres(media);
  const subgenres = mediaSubgenres(media);
  const sources = row.discoverSources
    || media?.discoverSources
    || row.item?.discoverSources
    || null;
  const relatedSeeds = media?.relatedSeedIds || row.item?.relatedSeedIds || null;
  return {
    rank,
    id,
    title,
    year: media?.year ?? null,
    genres,
    subgenres,
    sources,
    relatedSeeds,
    pref: round4(breakdown.preference),
    sim: round4(breakdown.similarity),
    total: round4(breakdown.total),
    rowScore: row.score != null ? round4(row.score) : null,
    preferenceParts: preferenceExplain(breakdown.preferenceParts),
    similarityExplain: similarityExplain(breakdown.similarityParts),
  };
}

function logFocusRows(surface, rows) {
  rows.forEach((row) => {
    if (!isFocusTitle(row.title) && row.rank > 12) {
      return;
    }
    console.log(
      `[seenzo:discover-diag] candidate ${surface} #${row.rank}`,
      safeJson({
        id: row.id,
        title: row.title,
        year: row.year,
        genres: row.genres,
        subgenres: row.subgenres,
        sources: row.sources,
        relatedSeeds: row.relatedSeeds,
        pref: row.pref,
        sim: row.sim,
        total: row.total,
        preference: row.preferenceParts,
        similarity: row.similarityExplain,
      })
    );
  });
}

/**
 * Log pool construction: genre slugs, page provenance, cache summary.
 */
export function logDiscoverPoolBuild(payload = {}) {
  deferDiag(() => {
    console.log('[seenzo:discover-diag] pool', safeJson(payload));
  });
}

/**
 * Log ranked See All / rail top N with real genres + score breakdown.
 * Verifies UI order matches descending total score.
 */
export function logDiscoverRanking({
  mediaKind,
  surface,
  profile,
  recommendations,
  pool = null,
  limit = 20,
} = {}) {
  deferDiag(() => {
    const items = Array.isArray(recommendations?.items) ? recommendations.items : [];
    if (String(recommendations?.engineVersion || '').startsWith('5.')) {
      console.log('[seenzo:discover-diag] ranking-v5', safeJson({
        mediaKind, surface, engineVersion: recommendations.engineVersion,
        poolSize: Array.isArray(pool) ? pool.length : null,
        total: recommendations.total, resultCount: items.length,
        top: items.slice(0, limit).map((row, i) => ({
          rank: i + 1, id: row.id, title: row.media?.title,
          match: row.matchPercent, R: row.score, family: row.primaryFamily,
          parts: row.breakdown?.parts,
        })),
      }));
      return;
    }
    const neighborIds = Array.isArray(pool?.relatedNeighborIds) ? pool.relatedNeighborIds : null;
    const rows = items.slice(0, limit).map((row, index) => buildCandidateRow(row, {
      profile,
      neighborIds,
      rank: index + 1,
      getMedia: (item) => item.media || item.item,
      getId: (item) => item.id,
      getTitle: (item) => item.media?.title || item.title || '',
    }));

    let sortOk = true;
    for (let i = 1; i < rows.length; i += 1) {
      if (rows[i].total > rows[i - 1].total + 1e-9) {
        sortOk = false;
        break;
      }
    }
    let rowScoreMatches = true;
    for (let i = 1; i < rows.length; i += 1) {
      if (rows[i].rowScore == null || rows[i - 1].rowScore == null) {
        continue;
      }
      if (rows[i].rowScore > rows[i - 1].rowScore + 1e-9) {
        rowScoreMatches = false;
        break;
      }
    }

    const saturatedSimCount = rows.filter((row) => row.sim >= 0.45 - 1e-9).length;
    const compactTop = rows.slice(0, 12).map((row) => ({
      rank: row.rank,
      id: row.id,
      title: row.title,
      genres: row.genres,
      subgenres: row.subgenres,
      sources: row.sources,
      relatedSeeds: row.relatedSeeds,
      pref: row.pref,
      sim: row.sim,
      total: row.total,
      simCapped: Boolean(row.similarityExplain?.capped),
      simRaw: row.similarityExplain?.rawBeforeCap ?? null,
      bestSeedId: row.similarityExplain?.bestSeedId ?? null,
      subgenreSim: row.similarityExplain?.subgenreOverlap ?? null,
    }));

    const blendCount = rows.filter((row) => row.similarityExplain?.usedSubgenreBlend).length;
    console.log(
      '[seenzo:discover-diag] ranking',
      safeJson({
        mediaKind,
        surface,
        engineVersion: profile?.engineVersion || PREFERENCE_ENGINE_VERSION,
        ready: Boolean(profile?.ready),
        genrePoolSlugs: profile?.ready ? preferenceGenrePoolSlugs(profile) : [],
        topPositiveGenres: profile?.topPositiveGenres || [],
        seedsWithSubgenres: (profile?.topRatedSeeds || [])
          .filter((seed) => Array.isArray(seed.subgenres) && seed.subgenres.length > 0).length,
        candidatesWithSubgenres: rows.filter((row) => Array.isArray(row.subgenres) && row.subgenres.length > 0).length,
        usedSubgenreBlendCount: blendCount,
        poolSize: Array.isArray(pool) ? pool.length : (pool?.items?.length ?? null),
        resultCount: items.length,
        sortOkDescendingByBreakdownTotal: sortOk,
        sortOkDescendingByRowScore: rowScoreMatches,
        saturatedSimAtCap: saturatedSimCount,
        simCap: RELEVANCE_V4_WEIGHTS.cap,
        top12: compactTop,
      })
    );

    const now = Date.now();
    if (affinityLogAt === 0 || now - affinityLogAt > 4000) {
      affinityLogAt = now;
      const affinity = profileAffinitySnapshot(profile);
      if (affinity && (surface === 'see-all' || surface === 'rail')) {
        console.log('[seenzo:discover-diag] profile-affinity', safeJson(affinity));
      }
    }

    logFocusRows(surface, rows);
  });
}

/**
 * Log Watchlist For You order for a small list.
 */
export function logWatchlistForYou({
  mediaKind,
  profile,
  rankedItems,
  getId = (item) => item?.id,
  getTitle = (item) => item?.title || '',
  getMedia = (item) => item,
  limit = 10,
} = {}) {
  deferDiag(() => {
    const list = Array.isArray(rankedItems) ? rankedItems.slice(0, limit) : [];
    const rows = list.map((item, index) => buildCandidateRow(item, {
      profile,
      rank: index + 1,
      getMedia,
      getId,
      getTitle,
    }));

    console.log(
      '[seenzo:discover-diag] watchlist-for-you',
      safeJson({
        mediaKind,
        ready: Boolean(profile?.ready),
        count: list.length,
        top: rows.map((row) => ({
          rank: row.rank,
          id: row.id,
          title: row.title,
          genres: row.genres,
          subgenres: row.subgenres,
          pref: row.pref,
          sim: row.sim,
          total: row.total,
          simCapped: Boolean(row.similarityExplain?.capped),
          simRaw: row.similarityExplain?.rawBeforeCap ?? null,
        })),
      })
    );

    logFocusRows('watchlist', rows);
  });
}
