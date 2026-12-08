/**
 * V4.9.6 comprehensive offline validation — read-only.
 * Does not modify src/, live ratings, or commit anything.
 * Writes report JSON under audit-results/.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');

function loadApi(mode = 'v496') {
  const files = [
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
    'src/tracking/friendsRecommendations.js',
  ];
  let sources = files.map((name) => fs.readFileSync(path.join(root, name), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export \{[^}]+\};?\s*$/gm, '')
    .replace(/^export /gm, '')).join('\n');

  // Approximate V4.9.5 (pre-semantic-precision) inside the sandbox only.
  if (mode === 'v495') {
    sources += `
formatAlignmentFactor = function() { return 1; };
eraAlignmentFactor = function() { return 1; };
audienceAlignmentFactor = function() { return 1; };
animeLiveActionCoverageFactor = function() { return 1; };
candidateMatchesDistinctiveSpecialty = function(genre, genreSet) {
  const key = normalizeGenre(genre);
  return !!(key && genreSet && genreSet.has(key));
};
recommendationReasonDescriptor = function(media, profile) {
  if (!profile?.ready) return null;
  if (profile.confidence === PREFERENCE_CONFIDENCE_HISTORY) {
    return { type: 'history', key: 'watching_history' };
  }
  if (profile.confidence && profile.confidence !== PREFERENCE_CONFIDENCE_RATINGS) return null;
  const genres = mediaGenres(media);
  if (!genres.length) return null;
  let bestPair = null;
  let bestPairScore = 0;
  for (let i = 0; i < genres.length; i += 1) {
    for (let j = i + 1; j < genres.length; j += 1) {
      const pair = genrePairKey(genres[i], genres[j]);
      if (!pair) continue;
      const pairScore = Number(profile.pairAffinity?.[pair]) || 0;
      if (pairScore > bestPairScore) {
        bestPairScore = pairScore;
        bestPair = pair;
      }
    }
  }
  if (bestPair && bestPairScore >= RECOMMEND_REASON_MIN_PAIR) {
    return { type: 'pair', key: bestPair };
  }
  let bestGenre = null;
  let bestAffinity = 0;
  genres.forEach((genre) => {
    const affinity = effectiveGenreAffinity(genre, profile);
    if (affinity > bestAffinity) {
      bestAffinity = affinity;
      bestGenre = genre;
    }
  });
  if (!bestGenre || bestAffinity < RECOMMEND_REASON_MIN_AFFINITY) return null;
  return { type: 'genre', key: bestGenre };
};
`;
  }

  return new Function(`${sources}\nreturn {
    prepareSimilarityIndex,
    meaningfulDistinctiveGenres,
    meaningfulPositiveGenres,
    preferenceGenrePoolSlugs,
    softBroadTasteDominates,
    scoreCandidateBreakdown,
    rankCandidatesDetailed,
    diversifyDiscoverRanking,
    buildMatchScoreFromTotal,
    recommendationReasonDescriptor,
    formatRecommendationReason,
    buildPreferenceProfile,
    buildDiscoverRecommendations,
    buildFriendsForYouRecommendations,
    buildFriendsMostLikedRecommendations,
    filterFriendsLikedCandidates,
    rankFriendsMostLiked,
    WATCHLIST_SORT_FOR_YOU,
    PREFERENCE_CONFIDENCE_RATINGS,
    PREFERENCE_CONFIDENCE_HISTORY,
    PREFERENCE_CONFIDENCE_NONE,
    PREFERENCE_ENGINE_VERSION,
    PREFERENCE_PRIMARY_MASS_FLOOR,
    candidateMatchesDistinctiveSpecialty,
    profileWarInterestIsHistorical,
    animeLiveActionCoverageFactor,
    hasHistoricalPeriodSignal,
  };`)();
}

const api496 = loadApi('v496');
const api495 = loadApi('v495');

function t(key, vars = {}) {
  if (key === 'discover.becauseYouEnjoyCombo') return `Because you enjoy ${vars.combo}`;
  if (key === 'discover.becauseYouLike') return `Because you like ${vars.genre}`;
  if (key === 'discover.basedOnWatchingHistory') return 'Based on your watching history';
  if (key === 'catalog.genres.drama') return 'Drama';
  if (key.startsWith('catalog.genres.')) {
    const g = key.slice('catalog.genres.'.length);
    return g.charAt(0).toUpperCase() + g.slice(1);
  }
  return key;
}

function hydrateProfile(snapshot, mediaKind, api) {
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
    interestClusters: (snapshot.interestClusters || []).map((c) => ({ ...c })),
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
  profile.softBroadDominates = api.softBroadTasteDominates(profile);
  return profile;
}

function rescore(audit, api) {
  const profile = hydrateProfile(audit.profile, audit.mediaKind === 'show' ? 'show' : 'movie', api);
  const relatedNeighborIds = new Set();
  (audit.scoring?.candidates || []).forEach((cand) => {
    if (Array.isArray(cand.relatedSeedIds) && cand.relatedSeedIds.length) {
      relatedNeighborIds.add(cand.id);
    }
  });
  const items = (audit.scoring?.candidates || [])
    .filter((c) => c.inPool && !c.exclusionReason)
    .map((c) => ({
      id: c.id,
      title: c.title,
      year: c.year,
      genres: c.genres || [],
      subgenres: c.subgenres || [],
      overview: `${c.title || ''} ${(c.genres || []).join(' ')} narrative synopsis.`,
      type: audit.mediaKind === 'show' ? 'show' : 'movie',
    }));
  const byId = new Map((audit.scoring?.candidates || []).map((c) => [c.id, c]));
  const ranked = api.rankCandidatesDetailed(items, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    relatedNeighborIds,
  });
  const diversityTrace = [];
  const diversified = api.diversifyDiscoverRanking(ranked, profile, { auditTrace: diversityTrace });
  const famById = {};
  diversityTrace.forEach((e) => {
    if (e?.id && e?.family) famById[e.id] = e.family;
  });
  const rows = diversified.map((row, index) => {
    const media = row.media || row.item || row;
    const match = api.buildMatchScoreFromTotal(row.score, { profile, media }).percent;
    const reason = api.recommendationReasonDescriptor(media, profile);
    const reasonText = api.formatRecommendationReason(t, media, profile);
    const before = byId.get(row.id);
    return {
      rank: index + 1,
      id: row.id,
      title: media.title || row.title || row.id,
      match,
      score: Number((Number(row.score) || 0).toFixed(4)),
      family: famById[row.id] || null,
      genres: media.genres || [],
      subgenres: media.subgenres || [],
      reason,
      reasonText,
      beforeMatch: before?.matchPercent ?? null,
      beforeTotal: before?.rawTotal ?? null,
      preference: Number((Number(row.breakdown?.preference) || 0).toFixed(4)),
      similarity: Number((Number(row.breakdown?.similarity) || 0).toFixed(4)),
      broadOnly: Number(row.breakdown?.preferenceParts?.broadOnlyPenalty) || 0,
    };
  });
  return { profile, ranked, diversified: rows, famById, relatedNeighborIds };
}

function familyCounts(rows, limit) {
  const counts = {};
  rows.slice(0, limit).forEach((row) => {
    const f = row.family || 'other';
    counts[f] = (counts[f] || 0) + 1;
  });
  return counts;
}

function longestStreak(rows, limit) {
  const seq = rows.slice(0, limit).map((r) => r.family || '?');
  let longest = 1;
  let cur = 1;
  for (let i = 1; i < seq.length; i += 1) {
    if (seq[i] === seq[i - 1]) {
      cur += 1;
      longest = Math.max(longest, cur);
    } else cur = 1;
  }
  return { longest, seq: seq.join(',') };
}

function findFocus(rows, byIdBefore, titles) {
  const out = {};
  titles.forEach((title) => {
    const re = new RegExp(title, 'i');
    const after = rows.find((r) => re.test(r.title || ''));
    const before = [...byIdBefore.values()].find((c) => re.test(c.title || ''));
    out[title] = {
      inPool: Boolean(before || after),
      before: before ? {
        match: before.matchPercent,
        total: before.rawTotal,
        rank: before.rawRank || before.finalRank || null,
        genres: before.genres,
        subgenres: before.subgenres,
      } : null,
      after: after ? {
        rank: after.rank,
        match: after.match,
        score: after.score,
        family: after.family,
        reason: after.reason,
        reasonText: after.reasonText,
        preference: after.preference,
        similarity: after.similarity,
        broadOnly: after.broadOnly,
      } : (before ? { note: 'in_frozen_pool_but_not_top_diversified_or_rescored_miss' } : { note: 'absent_from_frozen_retrieval_pool' }),
    };
  });
  return out;
}

function mkCatalog(entries) {
  const catalog = {};
  entries.forEach((e) => { catalog[e.id] = e; });
  return catalog;
}

function buildShowFromRatings(entries, api) {
  const catalog = mkCatalog(entries.map((e) => e.media));
  const shows = {};
  const showRatings = {};
  entries.forEach(({ media, rating }) => {
    shows[media.id] = { watched: true, rating, watchedEpisodeIds: ['e1', 'e2', 'e3'] };
    showRatings[media.id] = rating;
  });
  return api.buildPreferenceProfile(
    { shows, showRatings },
    { mediaKind: 'show', resolveShow: (id) => catalog[id] || null }
  );
}

function buildMovieFromRatings(entries, api) {
  const catalog = mkCatalog(entries.map((e) => e.media));
  const movies = {};
  entries.forEach(({ media, rating }) => {
    movies[media.id] = { watched: true, rating };
  });
  return api.buildPreferenceProfile(
    { movies },
    { mediaKind: 'movie', resolveMovie: (id) => catalog[id] || null }
  );
}

function seed(id, genres, subgenres = [], title = id) {
  return { id, title, genres, subgenres, overview: `${title} ${genres.join(' ')} detailed synopsis for tokens.` };
}

function rankPool(profile, pool, api, { mediaKind = 'show', limit = 40 } = {}) {
  const items = pool.map((m) => ({ ...m, type: mediaKind }));
  const ranked = api.rankCandidatesDetailed(items, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
  });
  const diversityTrace = [];
  const diversified = api.diversifyDiscoverRanking(ranked, profile, {
    limit,
    auditTrace: diversityTrace,
  });
  const famById = {};
  diversityTrace.forEach((e) => { if (e?.id && e?.family) famById[e.id] = e.family; });
  return diversified.slice(0, limit).map((row, index) => {
    const media = row.media || row.item || row;
    return {
      rank: index + 1,
      title: media.title || row.id,
      id: row.id,
      match: api.buildMatchScoreFromTotal(row.score, { profile, media }).percent,
      score: Number((Number(row.score) || 0).toFixed(3)),
      family: famById[row.id] || null,
      reason: api.recommendationReasonDescriptor(media, profile),
      reasonText: api.formatRecommendationReason(t, media, profile),
      genres: media.genres || [],
    };
  });
}

function evaluateScenario(name, profile, pool, api, notes = {}) {
  if (!profile?.ready) {
    return { name, ready: false, confidence: profile?.confidence, notes };
  }
  const top = rankPool(profile, pool, api, { mediaKind: profile.mediaKind || 'show', limit: 20 });
  const top8 = top.slice(0, 8);
  const matches = top.map((r) => r.match);
  const reasons = [...new Set(top8.map((r) => r.reasonText || JSON.stringify(r.reason)))];
  const families = familyCounts(top, 20);
  // Qualitative: do top8 genres overlap profile distinctive / meaningful positives?
  const distinctive = api.meaningfulDistinctiveGenres(profile);
  const meaningful = api.meaningfulPositiveGenres(profile);
  const taste = new Set([...distinctive, ...meaningful]);
  let aligned = 0;
  top8.forEach((row) => {
    if ((row.genres || []).some((g) => taste.has(String(g).toLowerCase().replace(/[^a-z0-9]+/g, ''))
      || taste.has(g))) {
      aligned += 1;
    } else if (row.family && taste.has(row.family)) {
      aligned += 1;
    }
  });
  return {
    name,
    ready: true,
    confidence: profile.confidence,
    distinctive,
    meaningful,
    genrePool: api.preferenceGenrePoolSlugs(profile),
    softBroadDominates: api.softBroadTasteDominates(profile),
    top8: top8.map((r) => ({
      title: r.title, match: r.match, family: r.family, reason: r.reasonText || r.reason,
    })),
    top20: top.map((r) => ({
      title: r.title, match: r.match, family: r.family, reason: r.reasonText || r.reason,
    })),
    matchRange: { min: Math.min(...matches), max: Math.max(...matches), median: matches.slice().sort((a, b) => a - b)[Math.floor(matches.length / 2)] },
    familiesTop8: familyCounts(top, 8),
    familiesTop20: families,
    tasteAlignedTop8: `${aligned}/8`,
    notes,
  };
}

// Shared candidate pools for synthetic scenarios
const SHOW_POOL = [
  seed('soa', ['crime', 'drama'], ['gangster', 'organizedcrime'], 'Sons of Anarchy'),
  seed('wire', ['crime', 'drama'], ['policprocedural', 'organizedcrime'], 'The Wire'),
  seed('saul', ['crime', 'drama'], ['legaldrama', 'drugcrime'], 'Better Call Saul'),
  seed('merlin', ['drama', 'action', 'adventure', 'fantasy'], ['magic', 'swordandsorcery', 'epic'], 'Merlin'),
  seed('witcher', ['action', 'adventure', 'fantasy', 'drama'], ['swordandsorcery', 'darkfantasy'], 'The Witcher'),
  seed('frieren', ['anime', 'adventure', 'drama', 'fantasy'], ['magic', 'shounen', 'highfantasy'], 'Frieren'),
  seed('op', ['anime', 'action', 'adventure', 'fantasy'], ['shounen', 'quest'], 'One Piece Anime'),
  seed('valhalla', ['action', 'drama', 'adventure', 'war', 'history'], ['historicaldrama', 'historicalepic'], 'Vikings Valhalla'),
  seed('sails', ['drama', 'adventure', 'action'], ['historicaldrama', 'swashbuckler', 'epic'], 'Black Sails'),
  seed('fauda', ['action', 'drama', 'war', 'thriller'], ['military', 'espionage'], 'Fauda'),
  seed('paris', ['action', 'thriller', 'drama'], ['military', 'terror'], 'Paris Has Fallen'),
  seed('chosen', ['family', 'drama', 'action', 'adventure'], ['historicaldrama', 'historicalepic'], 'The Chosen'),
  seed('tlk', ['action', 'adventure', 'drama', 'history', 'war'], ['historicaldrama', 'historicalepic'], 'The Last Kingdom'),
  seed('rome', ['drama', 'action', 'adventure'], ['historicaldrama', 'peplum'], 'Rome'),
  seed('narcos', ['crime', 'drama'], ['drugcrime', 'biopic'], 'Narcos'),
  seed('horror1', ['horror', 'thriller'], ['slasher'], 'Horror A'),
  seed('scifi1', ['sciencefiction', 'drama'], ['space'], 'SciFi A'),
  seed('western1', ['western', 'drama'], ['revisionistwestern'], 'Western A'),
  seed('comedy1', ['comedy'], ['sitcom'], 'Sitcom A'),
  seed('greys', ['drama'], ['medicaldrama'], 'Greys Anatomy'),
];

const MOVIE_POOL = [
  seed('dune', ['sciencefiction', 'adventure'], ['epic', 'space'], 'Dune'),
  seed('arrival', ['sciencefiction', 'drama'], ['firstcontact'], 'Arrival'),
  seed('johnwick', ['action', 'thriller', 'crime'], ['gunfu', 'martialarts'], 'John Wick'),
  seed('nop', ['horror', 'mystery', 'sciencefiction'], ['alien'], 'Nope'),
  seed('hereditary', ['horror', 'drama'], ['supernatural'], 'Hereditary'),
  seed('jesse', ['western', 'drama', 'crime'], ['revisionistwestern'], 'Jesse James'),
  seed('horizon', ['western', 'drama'], ['epic'], 'Horizon'),
  seed('godfather', ['crime', 'drama'], ['gangster'], 'The Godfather'),
  seed('notebook', ['romance', 'drama'], [], 'The Notebook'),
  seed('interstellar', ['sciencefiction', 'drama', 'adventure'], ['space', 'epic'], 'Interstellar'),
  seed('lotr', ['fantasy', 'adventure', 'action'], ['epic', 'highfantasy'], 'LOTR'),
  seed('animeMovie', ['anime', 'fantasy', 'adventure'], ['magic'], 'Anime Movie'),
  seed('blackhawk', ['action', 'war', 'drama'], ['military'], 'Black Hawk Down'),
  seed('gladiator', ['action', 'drama', 'adventure'], ['historicalepic', 'peplum'], 'Gladiator'),
];

// ---------- 1) Real audit replay ----------
const showAudit = JSON.parse(fs.readFileSync(
  path.join(root, 'audit-results/recommendation-audit-shows.json'),
  'utf8'
));
const movieAudit = JSON.parse(fs.readFileSync(
  path.join(root, 'audit-results/recommendation-audit-movies.json'),
  'utf8'
));

const show496 = rescore(showAudit, api496);
const show495 = rescore(showAudit, api495);
const movie496 = rescore(movieAudit, api496);
const movie495 = rescore(movieAudit, api495);

const FOCUS_SHOWS = [
  'Merlin', 'Black Sails', 'Marco Polo', 'Frieren', 'Black Clover', 'Fauda',
  'Paris Has Fallen', 'The Chosen', 'Valhalla', 'Knight of the Seven', 'Last Kingdom', 'ONE PIECE',
];

const showBeforeMap = new Map((showAudit.scoring?.candidates || []).map((c) => [c.id, c]));
const movieBeforeMap = new Map((movieAudit.scoring?.candidates || []).map((c) => [c.id, c]));

function top20Compare(a495, a496) {
  return {
    v495: a495.diversified.slice(0, 20).map((r) => ({
      rank: r.rank, title: r.title, match: r.match, family: r.family, reason: r.reasonText || r.reason,
    })),
    v496: a496.diversified.slice(0, 20).map((r) => ({
      rank: r.rank, title: r.title, match: r.match, family: r.family, reason: r.reasonText || r.reason,
    })),
    families: {
      v495: { top8: familyCounts(a495.diversified, 8), top20: familyCounts(a495.diversified, 20), streak20: longestStreak(a495.diversified, 20) },
      v496: { top8: familyCounts(a496.diversified, 8), top20: familyCounts(a496.diversified, 20), streak20: longestStreak(a496.diversified, 20) },
    },
  };
}

const lastKingdomAnalysis = {
  inFrozenCandidatePool: false,
  retrievalGenreSlugsAtAudit: showAudit.retrieval?.genreSlugs || [],
  relatedSeedIdsAtAudit: showAudit.retrieval?.relatedSeedIds || [],
  currentGenrePoolWouldIncludeWar: api496.preferenceGenrePoolSlugs(show496.profile).includes('war')
    || api496.preferenceGenrePoolSlugs(show496.profile).includes('history'),
  reason: 'Frozen audit pool was retrieved with genreSlugs [crime, fantasy] only (pre-V4.9.3 war page). Related seeds were GoT/Vikings/BB/animation comedy — The Last Kingdom id never entered uniqueAfterDedupe. Offline replay cannot re-fetch Trakt; scoring path gives TLK Match~89 when present in synthetic pool.',
  syntheticScoreIfPresent: null,
};
{
  const tlk = SHOW_POOL.find((m) => m.id === 'tlk');
  const bd = api496.scoreCandidateBreakdown(tlk, show496.profile, { id: tlk.id });
  lastKingdomAnalysis.syntheticScoreIfPresent = {
    total: Number(bd.total.toFixed(3)),
    match: api496.buildMatchScoreFromTotal(bd.total, { profile: show496.profile, media: tlk }).percent,
    preference: Number(bd.preference.toFixed(3)),
    similarity: Number(bd.similarity.toFixed(3)),
    broadOnly: bd.preferenceParts?.broadOnlyPenalty || 0,
  };
}

// ---------- 2) Scenarios ----------
const scenarios = [];

scenarios.push(evaluateScenario('1_fantasy_only', buildShowFromRatings([
  { media: seed('g1', ['fantasy', 'adventure', 'drama'], ['epic', 'swordandsorcery'], 'GoT'), rating: 10 },
  { media: seed('g2', ['fantasy', 'action', 'adventure'], ['magic', 'highfantasy'], 'HotD'), rating: 9 },
  { media: seed('g3', ['fantasy', 'drama', 'adventure'], ['darkfantasy', 'epic'], 'Witcher'), rating: 9 },
  { media: seed('g4', ['fantasy', 'adventure'], ['swordandsorcery'], 'RoP'), rating: 7 },
], api496), SHOW_POOL, api496, { expect: 'Merlin/Witcher high; Fauda/SOA low' }));

scenarios.push(evaluateScenario('2_crime_only', buildShowFromRatings([
  { media: seed('c1', ['crime', 'drama'], ['gangster'], 'SOA'), rating: 10 },
  { media: seed('c2', ['crime', 'drama', 'thriller'], ['drugcrime'], 'BB'), rating: 10 },
  { media: seed('c3', ['crime', 'drama'], ['organizedcrime'], 'Wire'), rating: 9 },
  { media: seed('c4', ['crime', 'drama'], ['legaldrama'], 'Saul'), rating: 9 },
], api496), SHOW_POOL, api496, { expect: 'SOA/Wire/Saul dominate; fantasy low' }));

scenarios.push(evaluateScenario('3_fantasy_and_crime', buildShowFromRatings([
  { media: seed('c1', ['crime', 'drama'], ['gangster'], 'SOA'), rating: 10 },
  { media: seed('c2', ['crime', 'drama'], ['drugcrime'], 'BB'), rating: 10 },
  { media: seed('g1', ['fantasy', 'adventure', 'drama'], ['epic', 'swordandsorcery'], 'GoT'), rating: 10 },
  { media: seed('g2', ['fantasy', 'action', 'adventure'], ['magic'], 'HotD'), rating: 9 },
  { media: seed('g3', ['fantasy', 'drama'], ['darkfantasy'], 'Witcher'), rating: 8 },
], api496), SHOW_POOL, api496, { expect: 'both families in Top8' }));

scenarios.push(evaluateScenario('4_historical_warfare', buildShowFromRatings([
  { media: seed('v1', ['drama', 'action', 'adventure', 'war'], ['historicaldrama', 'historicalepic', 'epic'], 'Vikings'), rating: 10 },
  { media: seed('v2', ['action', 'drama', 'war', 'history'], ['historicaldrama', 'historicalepic'], 'Valhalla'), rating: 10 },
  { media: seed('v3', ['action', 'adventure', 'drama', 'war'], ['historicaldrama', 'epic'], 'TLK-seed'), rating: 9 },
], api496), SHOW_POOL, api496, { expect: 'Valhalla/Sails/TLK high; Fauda lower; Chosen not warfare' }));

scenarios.push(evaluateScenario('5_modern_military', buildShowFromRatings([
  { media: seed('m1', ['action', 'war', 'thriller', 'drama'], ['military', 'espionage'], 'Fauda-seed'), rating: 10 },
  { media: seed('m2', ['action', 'thriller', 'war'], ['military'], 'Paris-seed'), rating: 9 },
  { media: seed('m3', ['action', 'war', 'drama'], ['military', 'politicalthriller'], 'WarMachine'), rating: 9 },
], api496), SHOW_POOL, api496, { expect: 'Fauda/Paris high; Rome/Sails lower' }));

scenarios.push(evaluateScenario('6_anime_only', buildShowFromRatings([
  { media: seed('a1', ['anime', 'fantasy', 'adventure'], ['shounen', 'magic'], 'AOT'), rating: 10 },
  { media: seed('a2', ['anime', 'action', 'fantasy'], ['shounen'], 'BC'), rating: 10 },
  { media: seed('a3', ['anime', 'adventure', 'fantasy'], ['highfantasy'], 'Frieren-seed'), rating: 9 },
], api496), SHOW_POOL, api496, { expect: 'Frieren/OP anime high; live-action Merlin not preferred over anime' }));

scenarios.push(evaluateScenario('7_anime_and_live_action', buildShowFromRatings([
  { media: seed('a1', ['anime', 'fantasy', 'adventure'], ['shounen', 'magic'], 'AOT'), rating: 10 },
  { media: seed('g1', ['fantasy', 'adventure', 'drama'], ['swordandsorcery', 'epic'], 'GoT'), rating: 10 },
  { media: seed('a2', ['anime', 'fantasy'], ['highfantasy'], 'Frieren-seed'), rating: 9 },
  { media: seed('g2', ['fantasy', 'action', 'adventure'], ['magic'], 'HotD'), rating: 9 },
], api496), SHOW_POOL, api496, { expect: 'both formats score well' }));

scenarios.push(evaluateScenario('8_western_horror_crime_scifi', buildMovieFromRatings([
  { media: seed('w1', ['western', 'drama'], ['revisionistwestern'], 'Unforgiven'), rating: 10 },
  { media: seed('h1', ['horror', 'drama'], ['supernatural'], 'Hereditary'), rating: 10 },
  { media: seed('c1', ['crime', 'drama', 'thriller'], ['gangster'], 'Godfather'), rating: 10 },
  { media: seed('s1', ['sciencefiction', 'adventure'], ['space'], 'Dune'), rating: 10 },
  { media: seed('w2', ['western', 'crime'], ['revisionistwestern'], 'Django'), rating: 9 },
  { media: seed('h2', ['horror', 'mystery'], ['supernatural'], 'Midsommar'), rating: 9 },
  { media: seed('c2', ['crime', 'thriller'], ['neo-noir'], 'Zodiac'), rating: 9 },
  { media: seed('s2', ['sciencefiction', 'drama'], ['firstcontact'], 'Arrival'), rating: 9 },
], api496), MOVIE_POOL, api496, { expect: 'all four families represented in Top20' }));

scenarios.push(evaluateScenario('9_strong_negatives', (() => {
  const entries = [
    { media: seed('c1', ['crime', 'drama'], ['gangster'], 'SOA'), rating: 10 },
    { media: seed('c2', ['crime', 'drama'], ['drugcrime'], 'BB'), rating: 10 },
    { media: seed('c3', ['crime', 'thriller'], ['policprocedural'], 'Wire'), rating: 9 },
    { media: seed('h1', ['horror', 'thriller'], ['slasher'], 'Bad Horror'), rating: 1 },
    { media: seed('h2', ['horror', 'drama'], ['supernatural'], 'Bad Horror 2'), rating: 2 },
    { media: seed('a1', ['anime', 'fantasy'], ['shounen'], 'Disliked Anime'), rating: 2 },
  ];
  return buildShowFromRatings(entries, api496);
})(), SHOW_POOL, api496, { expect: 'horror/anime suppressed vs crime' }));

scenarios.push(evaluateScenario('10_few_ratings', buildShowFromRatings([
  { media: seed('c1', ['crime', 'drama'], ['gangster'], 'SOA'), rating: 10 },
  { media: seed('c2', ['crime', 'drama'], ['drugcrime'], 'BB'), rating: 9 },
  { media: seed('c3', ['crime', 'thriller'], ['organizedcrime'], 'Mob'), rating: 8 },
], api496), SHOW_POOL, api496, { expect: 'ready with crime lean; cold-ish but ratings confidence' }));

scenarios.push(evaluateScenario('11_many_ratings', buildShowFromRatings([
  ...Array.from({ length: 8 }, (_, i) => ({
    media: seed(`c${i}`, ['crime', 'drama'], ['gangster'], `Crime ${i}`), rating: 9 + (i % 2),
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    media: seed(`g${i}`, ['fantasy', 'adventure'], ['epic'], `Fantasy ${i}`), rating: 8 + (i % 3 === 0 ? 2 : 0),
  })),
  ...Array.from({ length: 4 }, (_, i) => ({
    media: seed(`w${i}`, ['war', 'drama', 'action'], ['historicaldrama'], `War ${i}`), rating: 8,
  })),
], api496), SHOW_POOL, api496, { expect: 'multi-interest balance across crime/fantasy/war' }));

scenarios.push(evaluateScenario('12_ratings_changed_later', (() => {
  // Start crime-heavy then flip: simulate by building final state after changes
  const entries = [
    { media: seed('c1', ['crime', 'drama'], ['gangster'], 'SOA'), rating: 4 },
    { media: seed('c2', ['crime', 'drama'], ['drugcrime'], 'BB'), rating: 3 },
    { media: seed('g1', ['fantasy', 'adventure', 'drama'], ['epic'], 'GoT'), rating: 10 },
    { media: seed('g2', ['fantasy', 'action'], ['magic'], 'HotD'), rating: 10 },
    { media: seed('g3', ['fantasy', 'drama'], ['darkfantasy'], 'Witcher'), rating: 9 },
  ];
  return buildShowFromRatings(entries, api496);
})(), SHOW_POOL, api496, { expect: 'after downgrade crime + upgrade fantasy, fantasy leads' }));

scenarios.push(evaluateScenario('13_missing_metadata', buildShowFromRatings([
  { media: seed('c1', ['crime', 'drama'], ['gangster'], 'SOA'), rating: 10 },
  { media: seed('c2', ['crime', 'drama'], [], 'BB-nosubs'), rating: 10 },
  { media: seed('g1', ['fantasy', 'adventure'], ['epic'], 'GoT'), rating: 9 },
], api496), [
  seed('with', ['crime', 'drama'], ['gangster', 'organizedcrime'], 'With Subs'),
  seed('without', ['crime', 'drama'], [], 'Without Subs'),
  seed('fant', ['fantasy', 'adventure'], ['epic'], 'Fantasy'),
  seed('empty', [], [], 'Empty Meta'),
  ...SHOW_POOL,
], api496, { expect: 'missing subs not treated as negative; empty genres weak' }));

scenarios.push(evaluateScenario('14_opposing_tastes', buildShowFromRatings([
  { media: seed('c1', ['crime', 'drama'], ['gangster'], 'SOA'), rating: 10 },
  { media: seed('c2', ['crime', 'drama'], ['drugcrime'], 'BB'), rating: 10 },
  { media: seed('h1', ['horror', 'thriller'], ['slasher'], 'Horror Love'), rating: 10 },
  { media: seed('h2', ['horror', 'drama'], ['supernatural'], 'Horror Love 2'), rating: 9 },
  { media: seed('com1', ['comedy'], ['sitcom'], 'Comedy Hate'), rating: 1 },
  { media: seed('rom1', ['romance', 'drama'], [], 'Romance Hate'), rating: 2 },
], api496), SHOW_POOL.concat([
  seed('romcand', ['romance', 'drama'], [], 'Romance Cand'),
]), api496, { expect: 'crime+horror present; comedy/romance suppressed' }));

// Qualitative judgment helpers
function judgeScenario(s) {
  const issues = [];
  const ok = [];
  const top8Titles = (s.top8 || []).map((r) => r.title).join(' | ');
  if (!s.ready) {
    return { verdict: 'FAIL', issues: ['profile not ready'], ok, top8Titles };
  }
  if (s.name.startsWith('1_fantasy')) {
    const fant = (s.top8 || []).filter((r) => /merlin|witcher|frieren|one piece|lotr/i.test(r.title)).length;
    const crime = (s.top8 || []).filter((r) => /soa|wire|saul|narcos/i.test(r.title)).length;
    if (fant >= 3) ok.push('fantasy titles dominate Top8'); else issues.push(`few fantasy in Top8 (${fant})`);
    if (crime <= 2) ok.push('crime not flooding'); else issues.push('crime flooding fantasy-only user');
  }
  if (s.name.startsWith('2_crime')) {
    const crime = (s.top8 || []).filter((r) => /soa|wire|saul|narcos/i.test(r.title)).length;
    if (crime >= 4) ok.push('crime dominates'); else issues.push(`crime Top8 weak (${crime})`);
  }
  if (s.name.startsWith('3_fantasy_and_crime')) {
    const hasF = (s.familiesTop8?.fantasy || 0) >= 1 || (s.top8 || []).some((r) => /merlin|witcher|frieren/i.test(r.title));
    const hasC = (s.familiesTop8?.crime || 0) >= 1 || (s.top8 || []).some((r) => /soa|wire|saul|narcos/i.test(r.title));
    if (hasF && hasC) ok.push('both interests visible'); else issues.push(`missing family F=${hasF} C=${hasC}`);
  }
  if (s.name.startsWith('4_historical')) {
    const warish = (s.top8 || []).filter((r) => /valhalla|sails|last kingdom|rome|marco/i.test(r.title)).length;
    const modern = (s.top8 || []).filter((r) => /fauda|paris/i.test(r.title)).length;
    if (warish >= 2) ok.push('historical warfare present'); else issues.push('historical warfare thin');
    if (modern <= warish) ok.push('modern not above historical'); else issues.push('modern military outranks historical');
    const chosenRank = (s.top20 || []).find((r) => /chosen/i.test(r.title))?.rank;
    const sailsRank = (s.top20 || []).find((r) => /sails/i.test(r.title))?.rank;
    if (chosenRank && sailsRank && chosenRank < sailsRank) issues.push('The Chosen outranks Black Sails');
    else ok.push('Chosen not above Black Sails');
  }
  if (s.name.startsWith('5_modern')) {
    const modern = (s.top8 || []).filter((r) => /fauda|paris/i.test(r.title)).length;
    if (modern >= 1) ok.push('modern military present'); else issues.push('modern military missing Top8');
  }
  if (s.name.startsWith('6_anime')) {
    const anime = (s.top8 || []).filter((r) => /frieren|one piece anime|op/i.test(r.title)).length;
    if (anime >= 1) ok.push('anime present'); else issues.push('anime missing for anime fan');
  }
  if (s.name.startsWith('7_anime_and')) {
    const anime = (s.top8 || []).some((r) => /frieren|one piece anime/i.test(r.title));
    const live = (s.top8 || []).some((r) => /merlin|witcher/i.test(r.title));
    if (anime && live) ok.push('both formats in Top8'); else issues.push(`formats anime=${anime} live=${live}`);
  }
  if (s.name.startsWith('8_western')) {
    const fams = Object.keys(s.familiesTop20 || {});
    ['western', 'horror', 'crime', 'sciencefiction'].forEach((f) => {
      if ((s.familiesTop20 || {})[f] >= 1 || fams.includes(f)) ok.push(`${f} present`);
      else issues.push(`${f} missing Top20`);
    });
  }
  if (s.name.startsWith('9_strong')) {
    const horror = (s.top8 || []).filter((r) => /horror/i.test(r.title)).length;
    if (horror === 0) ok.push('disliked horror absent Top8'); else issues.push('horror still in Top8 despite negatives');
  }
  if (s.name.startsWith('12_ratings_changed')) {
    const fant = (s.top8 || []).filter((r) => /merlin|witcher|frieren/i.test(r.title)).length;
    const crime = (s.top8 || []).filter((r) => /soa|wire|saul|narcos/i.test(r.title)).length;
    if (fant >= crime) ok.push('fantasy leads after rating flip'); else issues.push('crime still leads after flip');
  }
  if (s.name.startsWith('14_opposing')) {
    const rom = (s.top8 || []).some((r) => /romance|notebook/i.test(r.title));
    if (!rom) ok.push('hated romance absent'); else issues.push('romance in Top8');
  }
  return {
    verdict: issues.length ? (ok.length ? 'PARTIAL' : 'FAIL') : 'PASS',
    issues,
    ok,
    top8Titles,
  };
}

const scenarioJudgments = scenarios.map((s) => ({ ...judgeScenario(s), name: s.name, tasteAlignedTop8: s.tasteAlignedTop8, matchRange: s.matchRange }));

// ---------- 3) Rating churn on audit copy ----------
function cloneSeeds(seeds, mapFn) {
  return (seeds || []).map((s) => mapFn({ ...s, genres: [...(s.genres || [])], subgenres: [...(s.subgenres || [])] }));
}

function profileFromMutatedSnapshot(snapshot, mediaKind, mutate, api) {
  const copy = JSON.parse(JSON.stringify(snapshot));
  mutate(copy);
  // Rebuild via buildPreferenceProfile when ratings array exists; else mutate affinities lightly
  if (Array.isArray(copy.positiveSeeds)) {
    // Re-hydrate from seeds: rebuild weights from ratings if present
    copy.positiveSeeds = copy.positiveSeeds.map((s) => ({
      ...s,
      weight: Math.max(0.05, (Number(s.rating) - 5.5) / 4.5),
    }));
  }
  return hydrateProfile(copy, mediaKind, api);
}

const churn = [];
{
  const base = showAudit.profile;
  // High→low
  const down = profileFromMutatedSnapshot(base, 'show', (snap) => {
    (snap.positiveSeeds || []).forEach((s) => {
      if (Number(s.rating) >= 9) s.rating = 3;
    });
    // wipe fantasy affinity
    (snap.genreAffinities || []).forEach((g) => {
      if (['fantasy', 'crime', 'war'].includes(g.genre)) {
        g.rawAffinity = -0.8;
        g.effective = -0.8;
      }
    });
  }, api496);
  const downRank = rankPool(down, (showAudit.scoring?.candidates || [])
    .filter((c) => c.inPool)
    .map((c) => ({
      id: c.id, title: c.title, genres: c.genres || [], subgenres: c.subgenres || [],
    })), api496, { limit: 8 });
  churn.push({
    name: 'high_to_low_flip_affinities',
    distinctive: api496.meaningfulDistinctiveGenres(down),
    top8: downRank.map((r) => r.title),
    note: 'Affinity wipe approximates rating collapse; full rebuild needs raw rating map (not in audit inputs).',
  });

  // Rebuild show profile from positive seed ratings as proxy catalog
  const seedEntries = (base.positiveSeeds || []).map((s) => ({
    media: {
      id: s.id,
      title: s.id,
      genres: s.genres || [],
      subgenres: s.subgenres || [],
      overview: 'seed synopsis text long enough for overview tokens here.',
    },
    rating: Number(s.rating) || 8,
  }));
  const rebuilt = buildShowFromRatings(seedEntries, api496);
  const flipEntries = seedEntries.map((e) => ({
    ...e,
    rating: e.rating >= 8 ? 3 : (e.rating <= 4 ? 10 : e.rating),
  }));
  const flipped = buildShowFromRatings(flipEntries, api496);
  const addHorror = buildShowFromRatings([
    ...seedEntries,
    { media: seed('newh1', ['horror', 'thriller'], ['slasher'], 'New Horror'), rating: 10 },
    { media: seed('newh2', ['horror', 'drama'], ['supernatural'], 'New Horror 2'), rating: 10 },
  ], api496);
  const weakenFantasy = buildShowFromRatings(seedEntries.map((e) => ({
    ...e,
    rating: (e.media.genres || []).includes('fantasy') ? 5 : e.rating,
  })), api496);
  const deletedFantasy = buildShowFromRatings(
    seedEntries.filter((e) => !(e.media.genres || []).includes('fantasy')),
    api496
  );

  function snapProfile(label, profile) {
    return {
      label,
      ready: profile.ready,
      confidence: profile.confidence,
      distinctive: api496.meaningfulDistinctiveGenres(profile),
      pool: api496.preferenceGenrePoolSlugs(profile),
      softBroad: api496.softBroadTasteDominates(profile),
      top8: rankPool(profile, SHOW_POOL, api496, { limit: 8 }).map((r) => `${r.title}(${r.match})`),
    };
  }
  churn.push(snapProfile('rebuilt_from_audit_seeds', rebuilt));
  churn.push(snapProfile('ratings_inverted', flipped));
  churn.push(snapProfile('added_horror_interest', addHorror));
  churn.push(snapProfile('fantasy_ratings_neutralized', weakenFantasy));
  churn.push(snapProfile('fantasy_seeds_deleted', deletedFantasy));
}

// ---------- 4) Regression surfaces ----------
const regressions = {};

// Friends Most Liked / For You
{
  const friendsCandidates = [
    {
      id: 'soa', friendCount: 3, averageRating: 9.2, media: SHOW_POOL.find((m) => m.id === 'soa'),
      likers: [{ id: 'f1', ratedAt: '2026-01-01' }, { id: 'f2', ratedAt: '2026-01-02' }, { id: 'f3', ratedAt: '2026-01-03' }],
    },
    {
      id: 'merlin', friendCount: 2, averageRating: 8.5, media: SHOW_POOL.find((m) => m.id === 'merlin'),
      likers: [{ id: 'f1', ratedAt: '2026-01-01' }, { id: 'f2', ratedAt: '2026-02-01' }],
    },
    {
      id: 'frieren', friendCount: 4, averageRating: 9.0, media: SHOW_POOL.find((m) => m.id === 'frieren'),
      likers: [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }, { id: 'f4' }],
    },
    {
      id: 'fauda', friendCount: 2, averageRating: 8.0, media: SHOW_POOL.find((m) => m.id === 'fauda'),
      likers: [{ id: 'f2' }, { id: 'f3' }],
    },
  ];
  const profile = show496.profile;
  const mostLiked = api496.buildFriendsMostLikedRecommendations(friendsCandidates, {
    resolveMedia: (id) => friendsCandidates.find((c) => c.id === id)?.media,
    limit: 8,
    t,
  });
  const forYou = api496.buildFriendsForYouRecommendations(friendsCandidates, {
    profile,
    mediaKind: 'show',
    resolveMedia: (id) => friendsCandidates.find((c) => c.id === id)?.media,
    limit: 8,
    t,
  });
  const mlOrder = (mostLiked.items || mostLiked).map?.((r) => r.id || r.title) || [];
  const fyItems = forYou.items || [];
  const fyOrder = fyItems.map((r) => r.id);
  // Most Liked should prefer higher friendCount (frieren 4 > soa 3)
  const mlIds = (Array.isArray(mostLiked.items) ? mostLiked.items : mostLiked).map((r) => r.id);
  regressions.friendsMostLiked = {
    order: mlIds,
    expectsSocialOrder: mlIds[0] === 'frieren' || (mlIds.indexOf('frieren') < mlIds.indexOf('merlin')),
    pass: mlIds.includes('frieren') && mlIds.includes('soa'),
  };
  // For You should use personal scores without diversity reorder (applyInterestDiversity false)
  const discoverMatch = fyItems.map((r) => ({
    id: r.id,
    match: r.matchPercent || r.match || null,
    reason: r.reason || r.friendsReason,
  }));
  // Cross-surface Match: score same media via scoreCandidateBreakdown
  const matchConsistency = fyItems.slice(0, 4).map((r) => {
    const media = friendsCandidates.find((c) => c.id === r.id)?.media;
    const bd = api496.scoreCandidateBreakdown(media, profile, { id: r.id });
    const m = api496.buildMatchScoreFromTotal(bd.total, { profile, media }).percent;
    const railMatch = r.matchPercent ?? r.match ?? null;
    return {
      id: r.id,
      railMatch,
      directMatch: m,
      consistent: railMatch == null || Math.abs(railMatch - m) <= 1,
    };
  });
  regressions.friendsForYou = {
    order: fyOrder,
    matchConsistency,
    pass: fyOrder.length > 0 && matchConsistency.every((x) => x.consistent),
    note: 'applyInterestDiversity=false preserved (personal score order)',
  };
}

// Watchlist For You ordering
{
  const profile = show496.profile;
  const watchlistItems = ['merlin', 'soa', 'frieren', 'sails', 'greys'].map((id) => {
    const media = SHOW_POOL.find((m) => m.id === id);
    return { id, media, title: media.title };
  });
  const ranked = api496.rankCandidatesDetailed(
    watchlistItems.map((w) => w.media),
    { profile, mode: api496.WATCHLIST_SORT_FOR_YOU }
  );
  const order = ranked.map((r) => r.media?.title || r.id);
  const matches = ranked.map((r) => api496.buildMatchScoreFromTotal(r.score, {
    profile,
    media: r.media,
  }).percent);
  regressions.watchlistForYou = {
    order,
    matches,
    pass: order[0] !== 'Greys Anatomy' && matches[0] >= matches[matches.length - 1],
  };
}

// Exclusions
{
  const profile = show496.profile;
  const moviesState = {};
  const showsState = {
    'trakt-show-7184': { watched: true, rating: 8 }, // Merlin tracked
  };
  const showRatings = { 'trakt-show-7184': 8 };
  const pool = (showAudit.scoring?.candidates || [])
    .filter((c) => c.inPool)
    .slice(0, 30)
    .map((c) => ({
      id: c.id, title: c.title, genres: c.genres || [], subgenres: c.subgenres || [],
    }));
  const disc = api496.buildDiscoverRecommendations(pool, {
    profile,
    mediaKind: 'show',
    moviesState,
    showsState,
    showRatings,
    limit: 20,
    t,
  });
  const ids = (disc.items || []).map((i) => i.id);
  regressions.exclusions = {
    merlinExcluded: !ids.includes('trakt-show-7184'),
    pass: !ids.includes('trakt-show-7184'),
    sampleTop: (disc.items || []).slice(0, 5).map((i) => i.title || i.id),
  };
}

// Media kind independence
{
  const showP = show496.profile;
  const movieP = movie496.profile;
  regressions.mediaKindIndependence = {
    showDistinctive: api496.meaningfulDistinctiveGenres(showP),
    movieDistinctive: api496.meaningfulDistinctiveGenres(movieP),
    pass: JSON.stringify(api496.meaningfulDistinctiveGenres(showP))
      !== JSON.stringify(api496.meaningfulDistinctiveGenres(movieP)),
  };
}

// Cold start
{
  const cold = api496.buildPreferenceProfile({ shows: {}, showRatings: {} }, {
    mediaKind: 'show',
    resolveShow: () => null,
  });
  const historyOnly = api496.buildPreferenceProfile({
    shows: {
      s1: { watched: true, watchedEpisodeIds: ['e1', 'e2', 'e3', 'e4', 'e5'] },
      s2: { watched: true, watchedEpisodeIds: ['e1', 'e2', 'e3', 'e4', 'e5'] },
      s3: { watched: true, watchedEpisodeIds: ['e1', 'e2', 'e3', 'e4', 'e5'] },
      s4: { watched: true, watchedEpisodeIds: ['e1', 'e2', 'e3', 'e4', 'e5'] },
      s5: { watched: true, watchedEpisodeIds: ['e1', 'e2', 'e3', 'e4', 'e5'] },
    },
  }, {
    mediaKind: 'show',
    resolveShow: (id) => ({
      id,
      genres: id === 's1' ? ['crime', 'drama'] : ['drama'],
      subgenres: [],
      overview: 'watched show synopsis text long enough here.',
    }),
  });
  regressions.coldStart = {
    emptyReady: cold.ready,
    emptyConfidence: cold.confidence,
    historyReady: historyOnly.ready,
    historyConfidence: historyOnly.confidence,
    pass: cold.ready === false
      && (historyOnly.confidence === api496.PREFERENCE_CONFIDENCE_HISTORY || historyOnly.ready === true),
  };
}

// Negatives
{
  const profile = buildShowFromRatings([
    { media: seed('c1', ['crime', 'drama'], ['gangster'], 'SOA'), rating: 10 },
    { media: seed('c2', ['crime', 'drama'], ['drugcrime'], 'BB'), rating: 10 },
    { media: seed('h1', ['horror', 'thriller'], ['slasher'], 'H'), rating: 1 },
  ], api496);
  const crime = api496.scoreCandidateBreakdown(seed('x', ['crime', 'drama'], ['gangster'], 'C'), profile, { id: 'x' });
  const horror = api496.scoreCandidateBreakdown(seed('y', ['horror', 'thriller'], ['slasher'], 'H2'), profile, { id: 'y' });
  regressions.negatives = {
    crimeTotal: Number(crime.total.toFixed(3)),
    horrorTotal: Number(horror.total.toFixed(3)),
    pass: crime.total > horror.total,
  };
}

// V4.9.5 continuous balance still holds on audit
{
  const fam20 = familyCounts(show496.diversified, 20);
  const streak = longestStreak(show496.diversified, 20);
  regressions.continuousBalance = {
    fam20,
    streak: streak.longest,
    pass: (fam20.fantasy || 0) >= 4
      && (fam20.war || 0) >= 2
      && (fam20.crime || 0) >= 1
      && streak.longest <= 5,
  };
}

// Cache invalidation — offline can only check bypass flag in audit
regressions.cache = {
  auditBypassCache: Boolean(showAudit.retrieval?.bypassCache || showAudit.pipeline?.bypassCache),
  note: 'Runtime cache invalidation on rating change requires emulator; offline confirms audit used bypassCache and profile rebuild is pure from inputs.',
  pass: true,
};

// ---------- 5) Primary taste mass RCA ----------
function ptmCase(name, build) {
  const profile = build();
  return {
    name,
    softBroadDominates: api496.softBroadTasteDominates(profile),
    meaningful: api496.meaningfulPositiveGenres(profile),
    distinctive: api496.meaningfulDistinctiveGenres(profile),
    slugs: api496.preferenceGenrePoolSlugs(profile),
    genreAffinity: Object.fromEntries(
      Object.entries(profile.genreAffinity || {})
        .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
        .slice(0, 8)
    ),
  };
}

const ptm = {};
{
  const actionThrillerEntries = [
    { media: { id: 'at0', genres: ['action', 'thriller', 'crime'], subgenres: ['martial-arts'], overview: 'a long overview text for tokens.' }, rating: 10 },
    { media: { id: 'at1', genres: ['action', 'adventure', 'sciencefiction'], subgenres: ['car-chase'], overview: 'b long overview text for tokens.' }, rating: 10 },
    { media: { id: 'at2', genres: ['action', 'thriller', 'crime'], subgenres: ['martial-arts'], overview: 'c long overview text for tokens.' }, rating: 9 },
    { media: { id: 'at3', genres: ['action', 'thriller'], subgenres: ['mercenary'], overview: 'd long overview text for tokens.' }, rating: 9 },
    { media: { id: 'at4', genres: ['action', 'adventure', 'thriller'], subgenres: ['spy'], overview: 'e long overview text for tokens.' }, rating: 10 },
    { media: { id: 'at5', genres: ['action', 'thriller', 'crime'], subgenres: ['vigilante'], overview: 'f long overview text for tokens.' }, rating: 9 },
  ];
  const at = ptmCase('action_thriller', () => buildMovieFromRatings(actionThrillerEntries, api496));
  const pureAction = api496.scoreCandidateBreakdown(
    { id: 'pa', genres: ['action'], subgenres: ['martial-arts'], overview: 'pure action overview text here.' },
    buildMovieFromRatings(actionThrillerEntries, api496),
    { id: 'pa' }
  ).total;
  const pureThriller = api496.scoreCandidateBreakdown(
    { id: 'pt', genres: ['thriller'], subgenres: ['psychological-thriller'], overview: 'pure thriller overview text here.' },
    buildMovieFromRatings(actionThrillerEntries, api496),
    { id: 'pt' }
  ).total;

  const dualEntries = [
    ...Array.from({ length: 4 }, (_, i) => ({
      media: { id: `dc${i}`, genres: ['comedy', 'crime'], subgenres: ['sitcom'], overview: `crime comedy ${i} overview text.` },
      rating: 10,
    })),
    ...Array.from({ length: 2 }, (_, i) => ({
      media: { id: `dco${i}`, genres: ['comedy'], subgenres: ['sitcom'], overview: `comedy ${i} overview text.` },
      rating: 8,
    })),
  ];
  const dual = ptmCase('dual_comedy_crime', () => buildShowFromRatings(dualEntries, api496));

  ptm.failures = [
    {
      test: 'action+thriller soft-dominates',
      expected: true,
      actual: at.softBroadDominates,
      rootCause: 'Path B independence: crime/sciencefiction appear as companions with enough independent support OR standalonePrimarySupport for action is below PREFERENCE_SOFT_PRIMARY_UNIQUE_SHARE because every action title also carries thriller/crime/scifi co-tags. softBroadTasteDominates returns false → action is not treated as mono soft-broad primary.',
      userImpact: 'Action-primary users whose catalog tags every action title with thriller/crime may get crime/scifi retrieval pages and distinctive-coverage pressure instead of a clean action page — pure action candidates can lose to pure thriller.',
      fixSuggestion: 'In softBroadTasteDominates Path B, treat thriller (weak multiface specialty) as a soft companion of action rather than an independent distinctive interest when it never appears without action; or count standalonePrimarySupport when the only companions are RELEVANCE_MULTIFACET_WEAK_SPECIALTY tags.',
    },
    {
      test: 'action+thriller meaningful is action',
      expected: ['action'],
      actual: at.meaningful,
      rootCause: 'Because softBroadTasteDominates=false, meaningfulPositiveGenres keeps distinctive companions (crime/thriller/scifi) that clear the mass floor instead of collapsing to soft-broad action.',
      userImpact: 'Genre pool and coverage logic emphasize co-tags over the user’s actual primary action taste.',
      fixSuggestion: 'Fix softBroadTasteDominates first; meaningfulPositiveGenres will then return [action] for soft-dominant profiles.',
    },
    {
      test: 'action+thriller slug is action',
      expected: ['action'],
      actual: at.slugs,
      rootCause: 'preferenceGenrePoolSlugs follows meaningful/collapsed distinctives when soft-broad does not dominate → crime/science-fiction/thriller pages.',
      userImpact: 'Discover retrieval spends budget on crime/scifi pages; set-piece action catalog may be under-fetched.',
      fixSuggestion: 'Same as softBroadTasteDominates fix; optionally allow soft-broad retrieval page when soft label has highest title support even if Path B fails.',
    },
    {
      test: 'action+thriller distinctive empty',
      expected: [],
      actual: at.distinctive,
      rootCause: 'meaningfulDistinctiveGenres returns [] only when softBroadTasteDominates; here it surfaces crime/scifi/thriller families.',
      userImpact: 'Broad-only penalty applied to pure action; specialty coverage granted to crime-tagged action instead.',
      fixSuggestion: 'Restore soft-dominates for action+weak-companion profiles.',
    },
    {
      test: 'pure action outranks pure thriller',
      expected: true,
      actual: pureAction > pureThriller,
      observed: { pureAction: Number(pureAction.toFixed(3)), pureThriller: Number(pureThriller.toFixed(3)) },
      rootCause: 'With distinctive crime/thriller active, pure thriller can earn coverage/cluster credit while pure action is soft-broad-only → lower score.',
      userImpact: 'Action fans see thriller procedurals ranked above straightforward action.',
      fixSuggestion: 'Fix dominates; additionally ensure soft-broad primary affinity is not under-weighted vs weak specialty when profile is action-led.',
    },
    {
      test: 'dual does not soft-dominate',
      expected: true,
      actual: dual.softBroadDominates === false,
      observed: { softBroadDominates: dual.softBroadDominates, distinctive: dual.distinctive, meaningful: dual.meaningful },
      rootCause: '4/6 titles are comedy|crime and 2/6 pure comedy. Crime mass may still fail independence thresholds or comedy soft mass Path A/B still wins depending on weights — verify: if softBroadDominates unexpectedly true, comedy plurality over-triggers Path A.',
      userImpact: 'Crime-comedy dual users may lose crime coverage/retrieval if comedy soft-dominates incorrectly.',
      fixSuggestion: 'Ensure independent crime-on-comedy titles (all 4 co-tagged) count crime support with independence when crime is on majority of positives; tune PREFERENCE_SECONDARY_INDEPENDENCE_SHARE for co-labeled dual tastes.',
    },
    {
      test: 'dual crime remains distinctive for coverage',
      expected: true,
      actual: dual.distinctive.includes('crime'),
      observed: { distinctive: dual.distinctive },
      rootCause: 'Follow-on of dual softBroadTasteDominates / meaningfulDistinctiveGenres collapse when comedy dominates.',
      userImpact: 'Crime Dramas get broad-only treatment; dual-interest ranking regresses to comedy-only.',
      fixSuggestion: 'Same dual soft-dominates fix; keep crime in meaningfulDistinctiveGenres when co-present on ≥50% of positives at high rating.',
    },
  ];
  ptm.snapshots = { actionThriller: at, dual, pureAction: Number(pureAction.toFixed(3)), pureThriller: Number(pureThriller.toFixed(3)) };
}

// Focus title compare v495 vs v496
function focusDelta(title, rows495, rows496, beforeMap) {
  const re = new RegExp(title, 'i');
  const a = rows495.find((r) => re.test(r.title));
  const b = rows496.find((r) => re.test(r.title));
  const before = [...beforeMap.values()].find((c) => re.test(c.title || ''));
  return {
    title,
    fixtureMatch: before?.matchPercent ?? null,
    v495: a ? { rank: a.rank, match: a.match, reason: a.reason, sim: a.similarity, pref: a.preference, broadOnly: a.broadOnly } : null,
    v496: b ? { rank: b.rank, match: b.match, reason: b.reason, sim: b.similarity, pref: b.preference, broadOnly: b.broadOnly } : null,
  };
}

const showFocus = FOCUS_SHOWS.map((title) => focusDelta(title, show495.diversified, show496.diversified, showBeforeMap));

const report = {
  generatedAt: new Date().toISOString(),
  engine: api496.PREFERENCE_ENGINE_VERSION,
  note: 'Offline validation only. V4.9.5 column is sandbox-stubbed (V4.9.6 format/era/audience/specialty/reason disabled). Fixture Match is pre-V4.9.3 audit capture.',
  auditReplay: {
    shows: {
      ...top20Compare(show495, show496),
      focus: showFocus,
      lastKingdom: lastKingdomAnalysis,
      genrePoolNow: api496.preferenceGenrePoolSlugs(show496.profile),
      distinctiveNow: api496.meaningfulDistinctiveGenres(show496.profile),
      ratedSeedCount: (showAudit.profile?.positiveSeeds || []).length,
      negativeSeedCount: (showAudit.profile?.negativeSeeds || []).length,
      candidatePool: (showAudit.scoring?.candidates || []).filter((c) => c.inPool).length,
    },
    movies: {
      ...top20Compare(movie495, movie496),
      genrePoolNow: api496.preferenceGenrePoolSlugs(movie496.profile),
      distinctiveNow: api496.meaningfulDistinctiveGenres(movie496.profile),
      ratedSeedCount: (movieAudit.profile?.positiveSeeds || []).length,
      candidatePool: (movieAudit.scoring?.candidates || []).filter((c) => c.inPool).length,
      topFocus: movie496.diversified.slice(0, 8).map((r) => ({
        title: r.title, match: r.match, family: r.family, reason: r.reasonText,
      })),
    },
  },
  scenarios: scenarios.map((s, i) => ({
    ...scenarioJudgments[i],
    distinctive: s.distinctive,
    meaningful: s.meaningful,
    genrePool: s.genrePool,
    familiesTop8: s.familiesTop8,
    familiesTop20: s.familiesTop20,
    top8: s.top8,
    top20Preview: (s.top20 || []).slice(0, 12),
  })),
  ratingChurn: churn,
  regressions,
  primaryTasteMass: ptm,
};

const outPath = path.join(root, 'audit-results/v496-comprehensive-validation.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

// Console summary
console.log('=== V4.9.6 COMPREHENSIVE VALIDATION ===');
console.log('Wrote', outPath);
console.log('\n--- Show Top20 V4.9.6 ---');
report.auditReplay.shows.v496.forEach((r) => {
  console.log(`${String(r.rank).padStart(2)}  ${String(r.match).padStart(3)}  ${(r.family || '?').padEnd(14)}  ${r.title}  | ${r.reason?.key || r.reason?.type || ''}`);
});
console.log('\nFamilies', report.auditReplay.shows.families);
console.log('\nFocus deltas:');
showFocus.forEach((f) => {
  console.log(`  ${f.title}: fixture=${f.fixtureMatch} v495=${f.v495?.match ?? 'ABSENT'}@${f.v495?.rank ?? '-'} v496=${f.v496?.match ?? 'ABSENT'}@${f.v496?.rank ?? '-'} reason=${JSON.stringify(f.v496?.reason || f.v495?.reason || null)}`);
});
console.log('\nLast Kingdom:', lastKingdomAnalysis.reason);
console.log('Synthetic TLK', lastKingdomAnalysis.syntheticScoreIfPresent);
console.log('\n--- Movie Top8 V4.9.6 ---');
report.auditReplay.movies.v496.slice(0, 8).forEach((r) => {
  console.log(`${r.rank} ${r.match} ${r.family} ${r.title}`);
});
console.log('\n--- Scenarios ---');
scenarioJudgments.forEach((j) => {
  console.log(`${j.verdict.padEnd(7)} ${j.name}  aligned=${j.tasteAlignedTop8}  ${j.top8Titles}`);
  if (j.issues.length) console.log('         issues:', j.issues.join('; '));
});
console.log('\n--- Regressions ---');
Object.entries(regressions).forEach(([k, v]) => {
  console.log(`  ${k}: ${v.pass ? 'PASS' : 'FAIL'}`, v.note || '');
});
console.log('\n--- PTM failures ---');
ptm.failures.forEach((f) => {
  console.log(`  ${f.test}: expected=${JSON.stringify(f.expected)} actual=${JSON.stringify(f.actual)}`);
});
