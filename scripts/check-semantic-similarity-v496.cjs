/**
 * V4.9.6 — semantic similarity & metadata precision regressions.
 * Covers anime↔live-action, historical↔modern military, reason evidence,
 * missing-metadata neutrality, and real-audit before/after snapshots.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const sources = [
  'src/tracking/status.js',
  'src/tracking/itemSimilarity.js',
  'src/tracking/semanticRelevance.js',
  'src/tracking/preferenceProfile.js',
  'src/data/labels.js',
  'src/tracking/watchlistOrder.js',
  'src/tracking/watchlistSort.js',
  'src/tracking/watchlist.js',
  'src/tracking/seenzoMatchScore.js',
  'src/tracking/discoverRecommendations.js',
].map((name) => fs.readFileSync(path.join(root, name), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export \{[^}]+\};?\s*$/gm, '')
  .replace(/^export /gm, '')).join('\n');

const api = new Function(`${sources}\nreturn {
  buildPreferenceProfile,
  prepareSimilarityIndex,
  scoreItemSimilarity,
  scoreCandidateBreakdown,
  scoreCandidatePreferenceBreakdown,
  recommendationReasonDescriptor,
  meaningfulDistinctiveGenres,
  meaningfulPositiveGenres,
  candidateMatchesDistinctiveSpecialty,
  profileWarInterestIsHistorical,
  hasHistoricalPeriodSignal,
  formatAlignmentFactor,
  eraAlignmentFactor,
  animeLiveActionCoverageFactor,
  diversifyDiscoverRanking,
  rankCandidatesDetailed,
  buildMatchScoreFromTotal,
  PREFERENCE_CONFIDENCE_RATINGS,
  RELEVANCE_FORMAT_MISMATCH_FACTOR,
  RELEVANCE_ERA_MISMATCH_FACTOR,
  DISCOVER_HISTORICAL_SUBGENRE_MARKERS,
  RELEVANCE_HISTORICAL_SUBGENRE_MARKERS,
};`)();

let checks = 0;
const failures = [];
function verify(ok, label, detail) {
  checks += 1;
  if (!ok) {
    failures.push({ label, detail });
    console.error(`FAIL ${label}:`, detail === undefined ? '' : detail);
  }
}

function mkSeed(id, genres, subgenres, weight = 0.9) {
  return {
    id,
    rating: 10,
    weight,
    genres,
    subgenres,
    interestKey: null,
  };
}

function profileFromSeeds(positive, { mediaKind = 'show', genreAffinity = {}, pairAffinity = {}, clusters = [] } = {}) {
  const affinity = { ...genreAffinity };
  positive.forEach((seed) => {
    (seed.genres || []).forEach((genre) => {
      affinity[genre] = Math.max(Number(affinity[genre]) || 0, 0.5);
    });
  });
  const similaritySeeds = { positive, negative: [] };
  const similarityIndex = api.prepareSimilarityIndex(similaritySeeds);
  return {
    ready: true,
    confidence: api.PREFERENCE_CONFIDENCE_RATINGS,
    mediaKind,
    genreAffinity: affinity,
    pairAffinity,
    subgenreAffinity: {},
    interestClusters: clusters,
    similaritySeeds,
    similarityIndex,
    topRatedSeeds: positive.slice(0, 4),
    favoriteMovieIds: [],
    favoriteShowIds: [],
  };
}

// --- Shared marker sync ---
verify(
  api.DISCOVER_HISTORICAL_SUBGENRE_MARKERS === api.RELEVANCE_HISTORICAL_SUBGENRE_MARKERS
    || [...api.DISCOVER_HISTORICAL_SUBGENRE_MARKERS].every((k) => api.RELEVANCE_HISTORICAL_SUBGENRE_MARKERS.has(k)),
  'historical markers shared between discover and similarity'
);

// --- Anime-only user: anime fantasy beats live-action-only mismatch path ---
{
  const animeSeeds = [
    mkSeed('a1', ['anime', 'fantasy', 'adventure'], ['magic', 'shounen', 'highfantasy'], 0.95),
    mkSeed('a2', ['anime', 'fantasy', 'action'], ['swordandsorcery', 'shounen'], 0.9),
    mkSeed('a3', ['anime', 'adventure', 'fantasy'], ['epic', 'quest'], 0.85),
  ];
  const profile = profileFromSeeds(animeSeeds, {
    genreAffinity: { anime: 1.4, fantasy: 1.1, adventure: 0.6 },
    pairAffinity: { 'adventure|fantasy': 2.0, 'anime|fantasy': 2.1 },
    clusters: [{ key: 'genre:anime', tasteFamily: 'anime', distinctive: ['anime', 'fantasy'], genres: ['anime', 'fantasy', 'adventure'], strength: 3 }],
  });
  const frieren = {
    id: 'frieren',
    genres: ['anime', 'adventure', 'drama', 'fantasy'],
    subgenres: ['magic', 'swordandsorcery', 'shounen', 'highfantasy'],
  };
  const merlin = {
    id: 'merlin',
    genres: ['drama', 'action', 'adventure', 'fantasy'],
    subgenres: ['magic', 'swordandsorcery', 'mythology', 'epic'],
  };
  const frierenScore = api.scoreCandidateBreakdown(frieren, profile, { id: frieren.id });
  const merlinScore = api.scoreCandidateBreakdown(merlin, profile, { id: merlin.id });
  verify(
    frierenScore.total > merlinScore.total,
    'anime fan: anime fantasy outranks live-action fantasy',
    { frieren: frierenScore.total, merlin: merlinScore.total }
  );
  verify(
    api.animeLiveActionCoverageFactor(new Set(['anime', 'fantasy']), profile) === 1,
    'anime fan: no anime coverage caution'
  );
}

// --- Live-action fantasy user: anime soft-dampened, not auto-negative ---
{
  const laSeeds = [
    mkSeed('g1', ['fantasy', 'drama', 'action', 'adventure'], ['swordandsorcery', 'epic', 'darkfantasy'], 0.98),
    mkSeed('g2', ['fantasy', 'action', 'adventure', 'drama'], ['magic', 'swordandsorcery', 'highfantasy'], 0.75),
    mkSeed('g3', ['fantasy', 'drama', 'action', 'adventure'], ['swordandsorcery', 'epic', 'darkfantasy'], 0.74),
  ];
  const profile = profileFromSeeds(laSeeds, {
    genreAffinity: { fantasy: 0.9, adventure: 0.7, action: 0.7, drama: 0.5, anime: 0 },
    pairAffinity: {
      'adventure|fantasy': 2.1,
      'action|fantasy': 2.1,
      'action|drama': 2.5,
      'action|adventure': 2.5,
    },
    clusters: [{ key: 'pair:adventure|fantasy', tasteFamily: 'fantasy', distinctive: ['fantasy'], genres: ['fantasy', 'adventure', 'action', 'drama'], strength: 4 }],
  });
  const frieren = {
    id: 'frieren',
    genres: ['anime', 'adventure', 'drama', 'fantasy'],
    subgenres: ['magic', 'swordandsorcery', 'shounen', 'highfantasy'],
  };
  const merlin = {
    id: 'merlin',
    genres: ['drama', 'action', 'adventure', 'fantasy'],
    subgenres: ['magic', 'swordandsorcery', 'mythology', 'epic'],
  };
  const frierenSim = api.scoreItemSimilarity(frieren, profile, { id: frieren.id });
  const merlinSim = api.scoreItemSimilarity(merlin, profile, { id: merlin.id });
  verify(
    frierenSim.delta < merlinSim.delta,
    'live-action fantasy: anime similarity below live-action peer',
    { frieren: frierenSim.delta, merlin: merlinSim.delta }
  );
  verify(
    api.animeLiveActionCoverageFactor(new Set(['anime', 'fantasy']), profile) < 1
      && api.animeLiveActionCoverageFactor(new Set(['anime', 'fantasy']), profile) >= 0.5,
    'live-action fantasy: soft anime caution (not hard negative)'
  );
  const frierenPref = api.scoreCandidatePreferenceBreakdown(frieren, profile, { id: frieren.id });
  verify(
    (Number(frierenPref.negativeContribution) || 0) === 0,
    'no anime history is not a negative preference',
    frierenPref.negativeContribution
  );
  const reason = api.recommendationReasonDescriptor(merlin, profile);
  verify(
    reason && (reason.key === 'adventure|fantasy' || reason.key === 'action|fantasy' || reason.key === 'fantasy'),
    'Merlin reason cites fantasy specialty, not action|drama',
    reason
  );
}

// --- Both anime + live-action fantasy ---
{
  const mixed = [
    mkSeed('g1', ['fantasy', 'drama', 'action', 'adventure'], ['swordandsorcery', 'epic'], 0.95),
    mkSeed('a1', ['anime', 'fantasy', 'adventure'], ['magic', 'shounen', 'highfantasy'], 0.92),
    mkSeed('g2', ['fantasy', 'action', 'adventure'], ['darkfantasy', 'epic'], 0.8),
  ];
  const profile = profileFromSeeds(mixed, {
    genreAffinity: { fantasy: 1.0, anime: 0.8, adventure: 0.6 },
    pairAffinity: { 'adventure|fantasy': 2.0 },
    clusters: [
      { key: 'genre:fantasy', tasteFamily: 'fantasy', distinctive: ['fantasy'], genres: ['fantasy', 'adventure'], strength: 2 },
      { key: 'genre:anime', tasteFamily: 'anime', distinctive: ['anime'], genres: ['anime', 'fantasy'], strength: 2 },
    ],
  });
  const frieren = {
    id: 'frieren',
    genres: ['anime', 'adventure', 'fantasy'],
    subgenres: ['magic', 'shounen', 'highfantasy'],
  };
  const merlin = {
    id: 'merlin',
    genres: ['drama', 'adventure', 'fantasy'],
    subgenres: ['magic', 'swordandsorcery', 'epic'],
  };
  const a = api.scoreCandidateBreakdown(frieren, profile, { id: frieren.id }).total;
  const b = api.scoreCandidateBreakdown(merlin, profile, { id: merlin.id }).total;
  verify(a > 0.8 && b > 0.8, 'mixed anime+live-action: both fantasy formats score well', { a, b });
  verify(api.animeLiveActionCoverageFactor(new Set(['anime', 'fantasy']), profile) === 1, 'mixed: no anime caution');
}

// --- Historical warfare vs modern military ---
{
  const histSeeds = [
    mkSeed('vik', ['drama', 'action', 'adventure', 'war'], ['historicaldrama', 'mythology', 'historicalepic', 'epic'], 0.98),
    mkSeed('vik2', ['action', 'drama', 'adventure', 'war', 'history'], ['historicaldrama', 'epic', 'historicalepic'], 0.9),
  ];
  const profile = profileFromSeeds(histSeeds, {
    genreAffinity: { war: 0.7, history: 0.3, adventure: 0.6, action: 0.6, fantasy: 0.2 },
    pairAffinity: { 'adventure|war': 1.8, 'action|drama': 2.4 },
    clusters: [{ key: 'pair:adventure|war', tasteFamily: 'war', distinctive: ['war'], genres: ['war', 'adventure', 'action', 'drama'], strength: 3 }],
  });
  verify(api.profileWarInterestIsHistorical(profile), 'vikings-shaped profile is historical warfare');

  const blackSails = {
    id: 'sails',
    genres: ['drama', 'adventure', 'action'],
    subgenres: ['historicaldrama', 'epic', 'swashbuckler'],
  };
  const fauda = {
    id: 'fauda',
    genres: ['action', 'drama', 'war', 'thriller'],
    subgenres: ['military', 'politicalthriller', 'espionage'],
  };
  const chosen = {
    id: 'chosen',
    genres: ['family', 'drama', 'action', 'adventure'],
    subgenres: ['historicaldrama', 'epic', 'historicalepic'],
  };
  const lastKingdom = {
    id: 'tlk',
    genres: ['action', 'adventure', 'drama', 'history', 'war'],
    subgenres: ['historicaldrama', 'epic', 'historicalepic'],
  };

  verify(
    api.candidateMatchesDistinctiveSpecialty('war', new Set(blackSails.genres), new Set(blackSails.subgenres), profile),
    'Black Sails period evidence matches historical war specialty'
  );
  verify(
    !api.candidateMatchesDistinctiveSpecialty('war', new Set(fauda.genres), new Set(fauda.subgenres), profile),
    'modern military war tag does not match historical war specialty'
  );
  verify(
    !api.candidateMatchesDistinctiveSpecialty('war', new Set(chosen.genres), new Set(chosen.subgenres), profile),
    'family historical drama does not match warfare specialty'
  );

  const sails = api.scoreCandidateBreakdown(blackSails, profile, { id: blackSails.id });
  const modern = api.scoreCandidateBreakdown(fauda, profile, { id: fauda.id });
  const tlk = api.scoreCandidateBreakdown(lastKingdom, profile, { id: lastKingdom.id });
  const sailsParts = sails.preferenceParts || {};
  verify(
    (Number(sailsParts.broadOnlyPenalty) || 0) === 0,
    'Black Sails no longer broad-only under historical war profile',
    sailsParts.broadOnlyPenalty
  );
  verify(
    tlk.total > modern.total,
    'historical warfare peer outranks modern military',
    { tlk: tlk.total, modern: modern.total }
  );
  verify(
    sails.total > modern.total * 0.9,
    'Black Sails competitive vs modern military',
    { sails: sails.total, modern: modern.total }
  );

  const seed = profile.similarityIndex.positive[0];
  verify(
    api.eraAlignmentFactor(seed, new Set(fauda.genres), new Set(fauda.subgenres))
      < 1,
    'era mismatch softens modern military vs historical seed'
  );
  verify(
    api.eraAlignmentFactor(seed, new Set(lastKingdom.genres), new Set(lastKingdom.subgenres)) === 1,
    'era aligned for historical peer'
  );
}

// --- Modern military user prefers modern war over period-only ---
{
  const modernSeeds = [
    mkSeed('m1', ['action', 'drama', 'war', 'thriller'], ['military', 'espionage'], 0.95),
    mkSeed('m2', ['action', 'war', 'thriller'], ['military', 'politicalthriller'], 0.9),
  ];
  const profile = profileFromSeeds(modernSeeds, {
    genreAffinity: { war: 1.1, thriller: 0.8, action: 0.7 },
    pairAffinity: { 'action|war': 2.0 },
    clusters: [{ key: 'genre:war', tasteFamily: 'war', distinctive: ['war'], genres: ['war', 'action', 'thriller'], strength: 3 }],
  });
  verify(!api.profileWarInterestIsHistorical(profile), 'modern military profile is not historical');
  const fauda = {
    id: 'fauda',
    genres: ['action', 'drama', 'war', 'thriller'],
    subgenres: ['military', 'espionage'],
  };
  const rome = {
    id: 'rome',
    genres: ['drama', 'action', 'adventure'],
    subgenres: ['historicaldrama', 'peplum'],
  };
  const a = api.scoreCandidateBreakdown(fauda, profile, { id: fauda.id }).total;
  const b = api.scoreCandidateBreakdown(rome, profile, { id: rome.id }).total;
  verify(a > b, 'modern military fan: modern war outranks period drama', { a, b });
}

// --- Historical drama (non-warfare) user ---
{
  const dramaSeeds = [
    mkSeed('d1', ['drama', 'history'], ['historicaldrama', 'perioddrama'], 0.9),
    mkSeed('d2', ['drama', 'history', 'romance'], ['historicaldrama'], 0.85),
  ];
  const profile = profileFromSeeds(dramaSeeds, {
    genreAffinity: { history: 1.0, drama: 0.8, romance: 0.4, war: 0 },
    pairAffinity: { 'drama|history': 1.8 },
    clusters: [{ key: 'genre:history', tasteFamily: 'history', distinctive: ['history'], genres: ['history', 'drama'], strength: 2 }],
  });
  const gilded = {
    id: 'gilded',
    genres: ['drama', 'history'],
    subgenres: ['historicaldrama', 'perioddrama'],
  };
  const vikingsLike = {
    id: 'warhist',
    genres: ['action', 'adventure', 'drama', 'war', 'history'],
    subgenres: ['historicaldrama', 'historicalepic', 'epic'],
  };
  const a = api.scoreCandidateBreakdown(gilded, profile, { id: gilded.id }).total;
  verify(a > 0.5, 'historical drama candidate scores for history profile', a);
  // Warfare-heavy title may still share history — just ensure period drama remains strong.
  const b = api.scoreCandidateBreakdown(vikingsLike, profile, { id: vikingsLike.id }).total;
  verify(a >= b * 0.85, 'period drama stays competitive vs warfare-tagged history', { a, b });
}

// --- Strong negative preferences preserved ---
{
  const seeds = [
    mkSeed('c1', ['crime', 'drama'], ['gangster', 'organizedcrime'], 0.95),
    mkSeed('c2', ['crime', 'thriller', 'drama'], ['psychologicalthriller', 'drugcrime'], 0.9),
  ];
  const profile = profileFromSeeds(seeds, {
    genreAffinity: { crime: 1.5, drama: 0.4, horror: -1.2, anime: -0.8 },
    pairAffinity: { 'crime|drama': 2.4 },
    clusters: [{ key: 'genre:crime', tasteFamily: 'crime', distinctive: ['crime'], genres: ['crime', 'drama'], strength: 3 }],
  });
  profile.similaritySeeds.negative = [
    mkSeed('neg1', ['horror', 'thriller'], ['slasher'], 0.8),
  ];
  profile.similarityIndex = api.prepareSimilarityIndex(profile.similaritySeeds);
  const horror = {
    id: 'horror1',
    genres: ['horror', 'thriller'],
    subgenres: ['slasher'],
  };
  const crime = {
    id: 'crime1',
    genres: ['crime', 'drama'],
    subgenres: ['gangster'],
  };
  const h = api.scoreCandidateBreakdown(horror, profile, { id: horror.id });
  const c = api.scoreCandidateBreakdown(crime, profile, { id: crime.id });
  verify(c.total > h.total, 'strong negatives still suppress disliked genres', { c: c.total, h: h.total });
}

// --- Missing metadata neutrality ---
{
  const seeds = [
    mkSeed('g1', ['fantasy', 'adventure', 'drama'], ['swordandsorcery', 'epic'], 0.95),
  ];
  const profile = profileFromSeeds(seeds, {
    genreAffinity: { fantasy: 1.0, adventure: 0.6 },
    pairAffinity: { 'adventure|fantasy': 2.0 },
    clusters: [{ key: 'genre:fantasy', tasteFamily: 'fantasy', distinctive: ['fantasy'], genres: ['fantasy', 'adventure'], strength: 2 }],
  });
  const withSubs = {
    id: 'with',
    genres: ['fantasy', 'adventure', 'drama'],
    subgenres: ['swordandsorcery', 'epic'],
  };
  const noSubs = {
    id: 'without',
    genres: ['fantasy', 'adventure', 'drama'],
    subgenres: [],
  };
  const a = api.scoreItemSimilarity(withSubs, profile, { id: withSubs.id });
  const b = api.scoreItemSimilarity(noSubs, profile, { id: noSubs.id });
  verify(
    b.delta > 0 && b.parts.usedSubgenreBlend === false,
    'missing subgenres skip evidence gate (not penalized as mismatch)',
    b.parts
  );
  verify(
    api.eraAlignmentFactor(profile.similarityIndex.positive[0], new Set(['war', 'action']), new Set()) === 1,
    'missing candidate subs → no era penalty'
  );
}

// --- Generic action/drama alone must not dominate thematic peers ---
{
  const seeds = [
    mkSeed('g1', ['fantasy', 'drama', 'action', 'adventure'], ['swordandsorcery', 'epic', 'darkfantasy'], 0.98),
  ];
  const profile = profileFromSeeds(seeds, {
    genreAffinity: { fantasy: 0.9, action: 0.7, adventure: 0.7, drama: 0.5 },
    pairAffinity: {
      'action|drama': 2.6,
      'adventure|fantasy': 2.1,
    },
    clusters: [{ key: 'pair:adventure|fantasy', tasteFamily: 'fantasy', distinctive: ['fantasy'], genres: ['fantasy', 'adventure', 'action', 'drama'], strength: 3 }],
  });
  const thematic = {
    id: 'thematic',
    genres: ['fantasy', 'adventure', 'drama'],
    subgenres: ['swordandsorcery', 'epic'],
  };
  const generic = {
    id: 'generic',
    genres: ['action', 'drama', 'adventure'],
    subgenres: ['martialarts'],
  };
  const tScore = api.scoreCandidateBreakdown(thematic, profile, { id: thematic.id }).total;
  const gScore = api.scoreCandidateBreakdown(generic, profile, { id: generic.id }).total;
  verify(tScore > gScore, 'specific thematic fantasy beats generic action/drama', { tScore, gScore });
  const reason = api.recommendationReasonDescriptor(thematic, profile);
  verify(
    reason && String(reason.key).includes('fantasy'),
    'thematic reason cites fantasy',
    reason
  );
}

// --- Real audit fixture before/after ---
{
  const showAudit = JSON.parse(fs.readFileSync(
    path.join(root, 'audit-results/recommendation-audit-shows.json'),
    'utf8'
  ));
  const snapshot = showAudit.profile;
  const genreAffinity = {};
  const genreCounts = {};
  (snapshot.genreAffinities || []).forEach((row) => {
    if (!row?.genre) return;
    genreAffinity[row.genre] = Number(row.rawAffinity) || 0;
    genreCounts[row.genre] = Number(row.count) || 0;
  });
  const pairAffinity = {};
  (snapshot.pairAffinities || []).forEach((row) => {
    if (row?.key) pairAffinity[row.key] = Number(row.affinity) || 0;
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
    confidence: snapshot.confidence || api.PREFERENCE_CONFIDENCE_RATINGS,
    mediaKind: 'show',
    softBroadDominates: Boolean(snapshot.softBroadDominates),
    topPositiveGenres: snapshot.topPositiveGenres || [],
    genreAffinity,
    genreCounts,
    pairAffinity,
    subgenreAffinity,
    subgenreCounts,
    interestClusters: (snapshot.interestClusters || []).map((cluster) => ({ ...cluster })),
    similaritySeeds: { positive: positiveSeeds, negative: negativeSeeds },
    similarityIndex: api.prepareSimilarityIndex({ positive: positiveSeeds, negative: negativeSeeds }),
    favoriteMovieIds: [],
    favoriteShowIds: [],
    primaryRelevantGenres: null,
  };
  profile.primaryRelevantGenres = api.meaningfulPositiveGenres(profile);

  const relatedNeighborIds = new Set();
  (showAudit.scoring?.candidates || []).forEach((cand) => {
    if (Array.isArray(cand.relatedSeedIds) && cand.relatedSeedIds.length) {
      relatedNeighborIds.add(cand.id);
    }
  });
  const pool = (showAudit.scoring?.candidates || []).filter((c) => c.inPool && !c.exclusionReason);
  const rows = pool.map((c) => {
    const media = {
      id: c.id,
      title: c.title,
      genres: c.genres || [],
      subgenres: c.subgenres || [],
    };
    const breakdown = api.scoreCandidateBreakdown(media, profile, {
      id: c.id,
      relatedNeighborIds,
    });
    const match = api.buildMatchScoreFromTotal(breakdown.total, { profile, media }).percent;
    return {
      id: c.id,
      title: c.title,
      media,
      score: breakdown.total,
      match,
      breakdown,
      beforeMatch: c.matchPercent,
      beforeTotal: c.rawTotal,
    };
  });
  rows.sort((a, b) => b.score - a.score);

  const find = (re) => rows.find((r) => re.test(r.title || ''));
  const merlin = find(/merlin/i);
  const sails = find(/black sails/i);
  const frieren = find(/frieren/i);
  const soa = find(/sons of anarchy/i);
  const chosen = find(/chosen/i);

  verify(!!merlin && !!sails && !!soa, 'audit candidates present', {
    merlin: !!merlin, sails: !!sails, soa: !!soa,
  });

  const merlinReason = api.recommendationReasonDescriptor(merlin.media, profile);
  verify(
    merlinReason && (
      merlinReason.key === 'adventure|fantasy'
      || merlinReason.key === 'action|fantasy'
      || merlinReason.key === 'drama|fantasy'
      || merlinReason.key === 'fantasy'
    ),
    'audit Merlin reason is fantasy-specialty',
    merlinReason
  );
  verify(
    (Number(merlin.breakdown.preferenceParts?.broadOnlyPenalty) || 0) === 0,
    'audit Merlin remains specialty (V4.9.3)'
  );
  verify(
    (Number(sails.breakdown.preferenceParts?.broadOnlyPenalty) || 0) === 0,
    'audit Black Sails gains historical war coverage',
    sails.breakdown.preferenceParts?.broadOnlyPenalty
  );
  verify(
    sails.match >= (sails.beforeMatch || 0),
    'audit Black Sails Match improved or equal',
    { before: sails.beforeMatch, after: sails.match, total: sails.score }
  );
  if (frieren) {
    verify(
      frieren.match < merlin.match,
      'audit Frieren below live-action fantasy peer (Merlin)',
      { frieren: frieren.match, merlin: merlin.match }
    );
    verify(
      (Number(frieren.breakdown.preferenceParts?.negativeContribution) || 0) === 0,
      'audit Frieren has no invented anime-negative preference',
      frieren.breakdown.preferenceParts?.negativeContribution
    );
  }
  if (chosen) {
    verify(
      (Number(chosen.breakdown.preferenceParts?.broadOnlyPenalty) || 0) > 0
        || chosen.match < sails.match,
      'The Chosen does not outrank Black Sails via false war coverage',
      { chosen: chosen.match, sails: sails.match, chosenBroad: chosen.breakdown.preferenceParts?.broadOnlyPenalty }
    );
  }
  verify(soa.match >= 90, 'SOA crime specialty preserved', soa.match);

  const ranked = rows.map((r) => ({
    id: r.id,
    score: r.score,
    media: r.media,
    item: r.media,
  }));
  const diversified = api.diversifyDiscoverRanking(ranked, profile, { limit: 40 });
  const top8 = diversified.slice(0, 8).map((r) => r.media?.title || r.id);
  const top20 = diversified.slice(0, 20).map((r) => r.media?.title || r.id);
  console.log(JSON.stringify({
    merlin: { match: merlin.match, before: merlin.beforeMatch, reason: merlinReason, total: +merlin.score.toFixed(3) },
    blackSails: { match: sails.match, before: sails.beforeMatch, total: +sails.score.toFixed(3), broadOnly: sails.breakdown.preferenceParts?.broadOnlyPenalty },
    frieren: frieren ? { match: frieren.match, before: frieren.beforeMatch, total: +frieren.score.toFixed(3) } : null,
    chosen: chosen ? { match: chosen.match, before: chosen.beforeMatch } : null,
    soa: { match: soa.match },
    top8,
    top20: top20.slice(0, 12),
  }, null, 2));
}

console.log(`\nV4.9.6 semantic checks: ${checks - failures.length}/${checks} passed`);
if (failures.length) {
  process.exitCode = 1;
}
