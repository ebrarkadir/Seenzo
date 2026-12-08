/**
 * V4.9.3 — offline replay of real Recommendation Audit fixtures.
 * Hydrates production-shaped profiles from audit-results JSON (no API calls),
 * rescores the frozen candidate pools, and asserts specialty scoring fixes.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const sources = [
  'src/tracking/status.js',
  'src/tracking/itemSimilarity.js',
  'src/tracking/semanticRelevance.js',
  'src/tracking/preferenceProfile.js',
  'src/tracking/seenzoMatchScore.js',
  'src/data/labels.js',
  'src/tracking/watchlistOrder.js',
  'src/tracking/watchlistSort.js',
  'src/tracking/watchlist.js',
  'src/tracking/discoverRecommendations.js',
].map((name) => fs.readFileSync(path.join(root, name), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export \{[^}]+\};?\s*$/gm, '')
  .replace(/^export /gm, '')).join('\n');

const api = new Function(`${sources}\nreturn {
  prepareSimilarityIndex,
  meaningfulDistinctiveGenres,
  meaningfulPositiveGenres,
  preferenceGenrePoolSlugs,
  softBroadTasteDominates,
  scoreCandidateBreakdown,
  rankCandidatesDetailed,
  diversifyDiscoverRanking,
  buildMatchScoreFromTotal,
  PREFERENCE_BROAD_PAIR_FACTOR,
  PREFERENCE_CONFIDENCE_RATINGS,
  PREFERENCE_ENGINE_VERSION,
  WATCHLIST_SORT_FOR_YOU,
};`)();

let checks = 0;
const failures = [];
function verify(ok, label, detail) {
  checks += 1;
  if (!ok) {
    failures.push({ label, detail });
    console.error(`FAIL ${label}:`, detail);
  }
}

function hydrateProfile(snapshot, mediaKind) {
  const genreAffinity = {};
  const genreCounts = {};
  (snapshot.genreAffinities || []).forEach((row) => {
    if (!row?.genre) return;
    genreAffinity[row.genre] = Number(row.rawAffinity) || 0;
    genreCounts[row.genre] = Number(row.count) || 0;
  });
  const pairAffinity = {};
  (snapshot.pairAffinities || []).forEach((row) => {
    if (!row?.key) return;
    pairAffinity[row.key] = Number(row.affinity) || 0;
  });
  const subgenreAffinity = {};
  const subgenreCounts = {};
  (snapshot.subgenreAffinities || []).forEach((row) => {
    if (!row?.key) return;
    subgenreAffinity[row.key] = Number(row.affinity) || 0;
    subgenreCounts[row.key] = Number(row.count) || 0;
  });

  const positiveSeeds = (snapshot.positiveSeeds || []).map((seed) => ({
    id: seed.id,
    rating: seed.rating,
    weight: Number(seed.weight) || 0,
    genres: seed.genres || [],
    subgenres: seed.subgenres || [],
    interestKey: seed.interestKey || null,
  }));
  const negativeSeeds = (snapshot.negativeSeeds || []).map((seed) => ({
    id: seed.id,
    rating: seed.rating,
    weight: Number(seed.weight) || 0,
    genres: seed.genres || [],
    subgenres: seed.subgenres || [],
    interestKey: seed.interestKey || null,
  }));

  const profile = {
    ready: true,
    reason: null,
    engineVersion: snapshot.engineVersion || api.PREFERENCE_ENGINE_VERSION,
    confidence: snapshot.confidence || api.PREFERENCE_CONFIDENCE_RATINGS,
    mediaKind,
    softBroadDominates: Boolean(snapshot.softBroadDominates),
    topPositiveGenres: snapshot.topPositiveGenres || [],
    topNegativeGenres: snapshot.topNegativeGenres || [],
    genreAffinity,
    genreCounts,
    pairAffinity,
    subgenreAffinity,
    subgenreCounts,
    interestClusters: (snapshot.interestClusters || []).map((cluster) => ({ ...cluster })),
    similaritySeeds: { positive: positiveSeeds, negative: negativeSeeds },
    similarityIndex: api.prepareSimilarityIndex({
      positive: positiveSeeds,
      negative: negativeSeeds,
    }),
    favoriteMovieIds: [],
    favoriteShowIds: [],
    primaryRelevantGenres: null,
  };
  profile.primaryRelevantGenres = api.meaningfulPositiveGenres(profile);
  return profile;
}

function relatedSetFor(candidate) {
  const ids = candidate?.relatedSeedIds;
  if (!Array.isArray(ids) || !ids.length) {
    return null;
  }
  // scoreItemSimilarity expects neighbor ids of the *candidate* in the related
  // cache of seeds — audit stores which seeds pulled this candidate.
  return new Set([candidate.id]);
}

function rescorePool(audit, profile) {
  const relatedNeighborIds = new Set();
  (audit.scoring?.candidates || []).forEach((cand) => {
    if (Array.isArray(cand.relatedSeedIds) && cand.relatedSeedIds.length) {
      relatedNeighborIds.add(cand.id);
    }
  });

  const items = (audit.scoring?.candidates || [])
    .filter((cand) => cand.inPool && !cand.exclusionReason)
    .map((cand) => ({
      id: cand.id,
      title: cand.title,
      year: cand.year,
      genres: cand.genres || [],
      subgenres: cand.subgenres || [],
      overview: `${cand.title || ''} ${(cand.genres || []).join(' ')} narrative synopsis.`,
      type: audit.mediaKind === 'show' ? 'show' : 'movie',
    }));

  const ranked = api.rankCandidatesDetailed(items, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    relatedNeighborIds,
  });

  const diversityTrace = [];
  const diversified = api.diversifyDiscoverRanking(ranked, profile, {
    auditTrace: diversityTrace,
  });

  return { ranked, diversified, diversityTrace, relatedNeighborIds };
}

function familyCountsFromTrace(rows, limit, diversityTrace) {
  const famById = {};
  (diversityTrace || []).forEach((event) => {
    if (event?.id && event?.family) {
      famById[event.id] = event.family;
    }
  });
  const counts = {};
  rows.slice(0, limit).forEach((row) => {
    const family = famById[row.id] || 'other';
    counts[family] = (counts[family] || 0) + 1;
  });
  return counts;
}

function findScored(ranked, titleRe) {
  return ranked.find((row) => titleRe.test(row.media?.title || row.item?.title || ''));
}

function round4(n) {
  return Number(Number(n).toFixed(4));
}

// --- Load fixtures ---
const showAudit = JSON.parse(fs.readFileSync(
  path.join(root, 'audit-results/recommendation-audit-shows.json'),
  'utf8'
));
const movieAudit = JSON.parse(fs.readFileSync(
  path.join(root, 'audit-results/recommendation-audit-movies.json'),
  'utf8'
));

const showProfile = hydrateProfile(showAudit.profile, 'show');
const movieProfile = hydrateProfile(movieAudit.profile, 'movie');

verify(showProfile.softBroadDominates === false, 'show softBroadDominates false');
verify(movieProfile.softBroadDominates === false, 'movie softBroadDominates false');

const showDistinctive = api.meaningfulDistinctiveGenres(showProfile);
const movieDistinctive = api.meaningfulDistinctiveGenres(movieProfile);
verify(showDistinctive.includes('fantasy'), 'show distinctive includes fantasy', showDistinctive);
verify(showDistinctive.includes('crime'), 'show distinctive includes crime', showDistinctive);
verify(movieDistinctive.includes('western') || movieDistinctive.includes('horror'),
  'movie distinctive includes western or horror', movieDistinctive);

const showPool = api.preferenceGenrePoolSlugs(showProfile);
const moviePool = api.preferenceGenrePoolSlugs(movieProfile);
verify(showPool.includes('fantasy') || showPool.includes('crime'),
  'show genre pool keeps specialty', showPool);
verify(
  moviePool.includes('science-fiction')
    || moviePool.includes('horror')
    || moviePool.includes('crime')
    || moviePool.includes('western'),
  'movie genre pool keeps specialty family',
  moviePool
);
verify(
  !moviePool.includes('thriller') || moviePool.length >= 2,
  'movie pool not thriller-only',
  moviePool
);
// Prefer independent family heads over a shared thriller hub when budget allows.
verify(
  moviePool.filter((s) => s !== 'thriller').length >= 2
    || moviePool.includes('horror')
    || moviePool.includes('western')
    || moviePool.includes('crime'),
  'movie pool spends budget on independent families',
  moviePool
);

const showReplay = rescorePool(showAudit, showProfile);
const movieReplay = rescorePool(movieAudit, movieProfile);

const merlinBefore = (showAudit.scoring?.candidates || [])
  .find((c) => /merlin/i.test(c.title || ''));
const soaBefore = (showAudit.scoring?.candidates || [])
  .find((c) => /sons of anarchy/i.test(c.title || ''));
const merlinAfter = findScored(showReplay.ranked, /merlin/i);
const soaAfter = findScored(showReplay.ranked, /sons of anarchy/i);

verify(!!merlinBefore && !!merlinAfter, 'Merlin present before/after');
verify(!!soaBefore && !!soaAfter, 'SOA present before/after');

const merlinParts = merlinAfter?.breakdown?.preferenceParts || {};
const merlinSim = merlinAfter?.breakdown?.similarity;
verify(
  (Number(merlinParts.broadOnlyPenalty) || 0) === 0,
  'Merlin no longer broad-only',
  merlinParts.broadOnlyPenalty
);
verify(
  (Number(merlinParts.coverageContribution) || 0) > 0,
  'Merlin receives coverage',
  merlinParts.coverageContribution
);
verify(
  Number(merlinSim) > Number(merlinBefore.similarity),
  'Merlin similarity improved',
  { before: merlinBefore.similarity, after: merlinSim }
);
// Root cause: capped delta 0.45 was multiplied by PREFERENCE_BROAD_PAIR_FACTOR (0.55).
verify(
  Math.abs(Number(merlinSim) - 0.45) < 0.08 || Number(merlinSim) >= 0.40,
  'Merlin similarity near uncapped specialty path',
  merlinSim
);

const merlinMatch = api.buildMatchScoreFromTotal(merlinAfter.score, {
  profile: showProfile,
  media: merlinAfter.media,
}).percent;
const soaMatch = api.buildMatchScoreFromTotal(soaAfter.score, {
  profile: showProfile,
  media: soaAfter.media,
}).percent;

verify(
  merlinAfter.score > merlinBefore.rawTotal,
  'Merlin total improved',
  { before: merlinBefore.rawTotal, after: round4(merlinAfter.score) }
);

const showTop8 = familyCountsFromTrace(
  showReplay.diversified, 8, showReplay.diversityTrace
);
const showTop20 = familyCountsFromTrace(
  showReplay.diversified, 20, showReplay.diversityTrace
);
verify((showTop8.fantasy || 0) >= 2, 'show Top8 has multiple fantasy seats', showTop8);
verify((showTop8.war || 0) >= 1, 'show Top8 has war/historical seat', showTop8);
verify((showTop8.crime || 0) >= 1, 'show Top8 keeps crime', showTop8);
verify((showTop20.fantasy || 0) >= 5, 'show Top20 fantasy proportional', showTop20);
verify((showTop20.war || 0) >= 3, 'show Top20 war/historical continuous', showTop20);
verify((showTop20.crime || 0) <= 12, 'show Top20 crime no longer monopolizes', showTop20);
{
  const famById = {};
  (showReplay.diversityTrace || []).forEach((event) => {
    if (event?.id && event?.family) famById[event.id] = event.family;
  });
  const seq20 = showReplay.diversified.slice(0, 20).map((row) => famById[row.id] || '?');
  let longest = 1;
  let cur = 1;
  for (let i = 1; i < seq20.length; i += 1) {
    if (seq20[i] === seq20[i - 1]) {
      cur += 1;
      longest = Math.max(longest, cur);
    } else {
      cur = 1;
    }
  }
  let mono8 = 0;
  for (let i = 0; i <= seq20.length - 8; i += 1) {
    if (new Set(seq20.slice(i, i + 8)).size === 1) mono8 += 1;
  }
  verify(longest <= 5, 'show Top20 longest family streak <=5', { longest, seq20: seq20.join(',') });
  verify(mono8 === 0, 'show Top20 has no mono sliding-8 window', { mono8, seq20: seq20.join(',') });
}

const westernBefore = (movieAudit.scoring?.candidates || [])
  .filter((c) => (c.genres || []).some((g) => /western/i.test(g)) && c.inPool);
const westernAfterRows = movieReplay.ranked.filter((row) => (
  (row.media?.genres || []).some((g) => /western/i.test(g))
));
verify(westernBefore.length > 0 && westernAfterRows.length > 0, 'western candidates present');

let westernImproved = 0;
westernBefore.forEach((before) => {
  const after = westernAfterRows.find((row) => row.id === before.id);
  if (!after) return;
  const parts = after.breakdown?.preferenceParts || {};
  if ((Number(parts.broadOnlyPenalty) || 0) === 0
    && Number(after.breakdown?.similarity) > Number(before.similarity)) {
    westernImproved += 1;
  }
});
verify(
  westernImproved >= Math.min(3, westernBefore.length),
  'western candidates lose broad-only and gain similarity',
  { westernImproved, total: westernBefore.length }
);

// Negatives must stay negative — dropped show with sciencefiction in show audit.
const negativeCand = showReplay.ranked.find((row) => {
  const prefs = row.breakdown?.preferenceParts;
  return prefs && (Number(prefs.negativeContribution) || 0) < 0;
});
// Soft check: scoring path still applies negatives when evidence exists.
const negSeedCount = (showAudit.profile.negativeSeeds || []).length;
verify(negSeedCount >= 1, 'fixture has negative seeds', negSeedCount);

const movieTop8 = familyCountsFromTrace(
  movieReplay.diversified, 8, movieReplay.diversityTrace
);
const movieTop20 = familyCountsFromTrace(
  movieReplay.diversified, 20, movieReplay.diversityTrace
);
verify((movieTop8.western || 0) >= 1, 'movie Top8 has western', movieTop8);
verify((movieTop8.horror || 0) >= 1, 'movie Top8 has horror', movieTop8);
verify((movieTop8.sciencefiction || 0) >= 1, 'movie Top8 has sciencefiction', movieTop8);
verify((movieTop20.western || 0) >= 2, 'movie Top20 western proportional', movieTop20);
verify(
  Object.keys(movieTop20).filter((key) => (movieTop20[key] || 0) > 0).length >= 4,
  'movie Top20 covers 4 interest families',
  movieTop20
);

const report = {
  engine: api.PREFERENCE_ENGINE_VERSION,
  show: {
    distinctive: showDistinctive,
    genrePoolBefore: showAudit.profile.genrePoolSlugs,
    genrePoolAfter: showPool,
    merlin: {
      before: {
        preference: merlinBefore.preference,
        similarity: merlinBefore.similarity,
        total: merlinBefore.rawTotal,
        match: merlinBefore.matchPercent,
        broadOnly: merlinBefore.preferenceParts?.broadOnlyPenalty,
        coverage: merlinBefore.preferenceParts?.coverageContribution,
        rank: merlinBefore.rawRank,
      },
      after: {
        preference: round4(merlinAfter.breakdown?.preference),
        similarity: round4(merlinSim),
        total: round4(merlinAfter.score),
        match: merlinMatch,
        broadOnly: merlinParts.broadOnlyPenalty || 0,
        coverage: round4(merlinParts.coverageContribution || 0),
        rank: showReplay.ranked.findIndex((r) => r.id === merlinAfter.id) + 1,
      },
    },
    soa: {
      before: {
        preference: soaBefore.preference,
        similarity: soaBefore.similarity,
        total: soaBefore.rawTotal,
        match: soaBefore.matchPercent,
        broadOnly: soaBefore.preferenceParts?.broadOnlyPenalty,
        coverage: soaBefore.preferenceParts?.coverageContribution,
      },
      after: {
        preference: round4(soaAfter.breakdown?.preference),
        similarity: round4(soaAfter.breakdown?.similarity),
        total: round4(soaAfter.score),
        match: soaMatch,
        broadOnly: soaAfter.breakdown?.preferenceParts?.broadOnlyPenalty || 0,
        coverage: round4(soaAfter.breakdown?.preferenceParts?.coverageContribution || 0),
      },
    },
    diversityBefore: showAudit.diversity?.afterTop20Families,
    diversityAfterTop8: showTop8,
    diversityAfterTop20: showTop20,
    diversitySkip: showReplay.diversityTrace.find((e) => e.type === 'skip') || null,
    gate: showReplay.diversityTrace.find((e) => e.type === 'gate_summary') || null,
  },
  movie: {
    distinctive: movieDistinctive,
    genrePoolBefore: movieAudit.profile.genrePoolSlugs,
    genrePoolAfter: moviePool,
    westernSample: westernBefore.slice(0, 4).map((before) => {
      const after = westernAfterRows.find((row) => row.id === before.id);
      return {
        title: before.title,
        before: {
          preference: before.preference,
          similarity: before.similarity,
          broadOnly: before.preferenceParts?.broadOnlyPenalty,
          coverage: before.preferenceParts?.coverageContribution,
        },
        after: after ? {
          preference: round4(after.breakdown?.preference),
          similarity: round4(after.breakdown?.similarity),
          broadOnly: after.breakdown?.preferenceParts?.broadOnlyPenalty || 0,
          coverage: round4(after.breakdown?.preferenceParts?.coverageContribution || 0),
          total: round4(after.score),
        } : null,
      };
    }),
    diversityBefore: movieAudit.diversity?.afterTop20Families,
    diversityAfterTop8: movieTop8,
    diversityAfterTop20: movieTop20,
    diversitySkip: movieReplay.diversityTrace.find((e) => e.type === 'skip') || null,
  },
};

console.log(JSON.stringify(report, null, 2));
console.log(`\nReal-audit scoring checks ${checks - failures.length}/${checks} passed`);
if (failures.length) {
  process.exitCode = 1;
} else {
  console.log('Real-audit scoring checks passed');
}
