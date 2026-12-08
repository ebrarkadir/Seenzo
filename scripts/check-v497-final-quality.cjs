/**
 * V4.9.7 — final recommendation quality gates.
 * PTM, historical/modern military, reasons, retrieval slugs, episode-rating
 * isolation, cold-start production behavior, expanded scenario matrix.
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
  'src/tracking/friendsRecommendations.js',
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
  recommendationReasonDescriptor,
  buildPreferenceProfile,
  buildDiscoverRecommendations,
  buildFriendsForYouRecommendations,
  buildFriendsMostLikedRecommendations,
  candidateMatchesDistinctiveSpecialty,
  profileWarInterestIsHistorical,
  hasHistoricalWarfareFraming,
  hasModernMilitarySignal,
  familyHistoricalVsWarfareFactor,
  PREFERENCE_CONFIDENCE_RATINGS,
  PREFERENCE_CONFIDENCE_HISTORY,
  PREFERENCE_CONFIDENCE_NONE,
  PREFERENCE_MIN_HISTORY_WITH_GENRES,
  PREFERENCE_MIN_RATED_WITH_GENRES,
  WATCHLIST_SORT_FOR_YOU,
  PREFERENCE_ENGINE_VERSION,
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

function t(key, vars = {}) {
  if (key === 'discover.becauseYouEnjoyCombo') return `Because you enjoy ${vars.combo}`;
  if (key === 'discover.becauseYouLike') return `Because you like ${vars.genre}`;
  if (key === 'discover.basedOnWatchingHistory') return 'Based on watching history';
  if (key === 'catalog.genres.drama') return 'Drama';
  if (key?.startsWith('catalog.genres.')) {
    const g = key.slice('catalog.genres.'.length);
    return g.charAt(0).toUpperCase() + g.slice(1);
  }
  return key;
}

function seed(id, genres, subgenres = [], title = id) {
  return {
    id,
    title,
    genres,
    subgenres,
    overview: `${title} ${genres.join(' ')} detailed synopsis text for overview tokens.`,
  };
}

function buildShow(entries) {
  const catalog = {};
  const shows = {};
  const showRatings = {};
  entries.forEach(({ media, rating, watchedEpisodeIds }) => {
    catalog[media.id] = media;
    shows[media.id] = {
      watched: true,
      rating: rating ?? null,
      watchedEpisodeIds: watchedEpisodeIds || ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'],
    };
    if (rating != null) showRatings[media.id] = rating;
  });
  return api.buildPreferenceProfile(
    { shows, showRatings },
    {
      mediaKind: 'show',
      resolveShow: (id) => catalog[id] || null,
    }
  );
}

function buildMovie(entries) {
  const catalog = {};
  const movies = {};
  entries.forEach(({ media, rating }) => {
    catalog[media.id] = media;
    movies[media.id] = { watched: true, rating };
  });
  return api.buildPreferenceProfile(
    { movies },
    { mediaKind: 'movie', resolveMovie: (id) => catalog[id] || null }
  );
}

function hydrateAudit(snapshot, mediaKind) {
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
  const positive = (snapshot.positiveSeeds || []).map((s) => ({
    id: s.id, rating: s.rating, weight: Number(s.weight) || 0,
    genres: s.genres || [], subgenres: s.subgenres || [], interestKey: s.interestKey || null,
  }));
  const negative = (snapshot.negativeSeeds || []).map((s) => ({
    id: s.id, rating: s.rating, weight: Number(s.weight) || 0,
    genres: s.genres || [], subgenres: s.subgenres || [], interestKey: s.interestKey || null,
  }));
  const profile = {
    ready: true,
    confidence: snapshot.confidence || api.PREFERENCE_CONFIDENCE_RATINGS,
    mediaKind,
    softBroadDominates: Boolean(snapshot.softBroadDominates),
    genreAffinity,
    genreCounts,
    pairAffinity,
    subgenreAffinity,
    subgenreCounts,
    interestClusters: (snapshot.interestClusters || []).map((c) => ({ ...c })),
    similaritySeeds: { positive, negative },
    similarityIndex: api.prepareSimilarityIndex({ positive, negative }),
    favoriteMovieIds: [],
    favoriteShowIds: [],
    primaryRelevantGenres: null,
  };
  profile.primaryRelevantGenres = api.meaningfulPositiveGenres(profile);
  profile.softBroadDominates = api.softBroadTasteDominates(profile);
  return profile;
}

function rescoreAudit(audit) {
  const profile = hydrateAudit(audit.profile, audit.mediaKind === 'show' ? 'show' : 'movie');
  const relatedNeighborIds = new Set();
  (audit.scoring?.candidates || []).forEach((c) => {
    if (Array.isArray(c.relatedSeedIds) && c.relatedSeedIds.length) relatedNeighborIds.add(c.id);
  });
  const items = (audit.scoring?.candidates || [])
    .filter((c) => c.inPool && !c.exclusionReason)
    .map((c) => ({
      id: c.id, title: c.title, genres: c.genres || [], subgenres: c.subgenres || [],
      overview: `${c.title} story synopsis text.`, type: audit.mediaKind,
    }));
  const ranked = api.rankCandidatesDetailed(items, {
    profile, mode: api.WATCHLIST_SORT_FOR_YOU, relatedNeighborIds,
  });
  const trace = [];
  const diversified = api.diversifyDiscoverRanking(ranked, profile, { auditTrace: trace });
  const fam = {};
  trace.forEach((e) => { if (e?.id && e?.family) fam[e.id] = e.family; });
  const rows = diversified.map((row, i) => {
    const media = row.media || row.item;
    const reason = api.recommendationReasonDescriptor(media, profile);
    return {
      rank: i + 1,
      id: row.id,
      title: media?.title || row.id,
      match: api.buildMatchScoreFromTotal(row.score, { profile, media }).percent,
      family: fam[row.id] || null,
      reason,
      genres: media?.genres || [],
    };
  });
  return { profile, rows };
}

function familyCounts(rows, n) {
  const c = {};
  rows.slice(0, n).forEach((r) => {
    const f = r.family || 'other';
    c[f] = (c[f] || 0) + 1;
  });
  return c;
}

function longestStreak(rows, n) {
  const seq = rows.slice(0, n).map((r) => r.family || '?');
  let best = 1;
  let cur = 1;
  for (let i = 1; i < seq.length; i += 1) {
    if (seq[i] === seq[i - 1]) {
      cur += 1;
      best = Math.max(best, cur);
    } else cur = 1;
  }
  return best;
}

function rankSynthetic(profile, pool, limit = 40) {
  const ranked = api.rankCandidatesDetailed(pool, { profile, mode: api.WATCHLIST_SORT_FOR_YOU });
  const trace = [];
  const div = api.diversifyDiscoverRanking(ranked, profile, { limit, auditTrace: trace });
  const fam = {};
  trace.forEach((e) => { if (e?.id && e?.family) fam[e.id] = e.family; });
  return div.map((row, i) => {
    const media = row.media || row.item;
    return {
      rank: i + 1,
      title: media?.title || row.id,
      match: api.buildMatchScoreFromTotal(row.score, { profile, media }).percent,
      family: fam[row.id] || null,
      reason: api.recommendationReasonDescriptor(media, profile),
    };
  });
}

const SHOW_POOL = [
  seed('soa', ['crime', 'drama'], ['gangster'], 'Sons of Anarchy'),
  seed('wire', ['crime', 'drama'], ['organizedcrime'], 'The Wire'),
  seed('saul', ['crime', 'drama'], ['legaldrama'], 'Better Call Saul'),
  seed('merlin', ['drama', 'action', 'adventure', 'fantasy'], ['magic', 'swordandsorcery', 'epic'], 'Merlin'),
  seed('witcher', ['action', 'adventure', 'fantasy', 'drama'], ['swordandsorcery', 'darkfantasy'], 'The Witcher'),
  seed('frieren', ['anime', 'adventure', 'drama', 'fantasy'], ['magic', 'shounen'], 'Frieren'),
  seed('op', ['anime', 'action', 'adventure', 'fantasy'], ['shounen'], 'One Piece Anime'),
  seed('valhalla', ['action', 'drama', 'adventure', 'war', 'history'], ['historicaldrama', 'historicalepic'], 'Vikings Valhalla'),
  seed('sails', ['drama', 'adventure', 'action'], ['historicaldrama', 'swashbuckler', 'epic'], 'Black Sails'),
  seed('marco', ['drama', 'action', 'adventure'], ['historicaldrama', 'historicalepic', 'peplum'], 'Marco Polo'),
  seed('fauda', ['action', 'drama', 'war', 'thriller'], ['military', 'espionage'], 'Fauda'),
  seed('paris', ['action', 'thriller', 'drama'], ['military', 'terror'], 'Paris Has Fallen'),
  seed('chosen', ['family', 'drama', 'action', 'adventure'], ['historicaldrama', 'historicalepic'], 'The Chosen'),
  seed('tlk', ['action', 'adventure', 'drama', 'history', 'war'], ['historicaldrama', 'historicalepic'], 'The Last Kingdom'),
  seed('rome', ['drama', 'action', 'adventure'], ['historicaldrama', 'peplum'], 'Rome'),
  seed('thriller1', ['thriller', 'mystery'], ['psychologicalthriller'], 'Pure Thriller'),
  seed('action1', ['action'], ['martialarts'], 'Pure Action'),
  seed('horror1', ['horror', 'thriller'], ['slasher'], 'Horror A'),
  seed('comedy1', ['comedy'], ['sitcom'], 'Sitcom A'),
];

// --- Episode ratings intentionally omitted (parity offline/runtime) ---
{
  const base = [
    { media: seed('c1', ['crime', 'drama'], ['gangster'], 'SOA'), rating: 10 },
    { media: seed('c2', ['crime', 'drama'], ['drugcrime'], 'BB'), rating: 9 },
    { media: seed('c3', ['crime', 'thriller'], ['organizedcrime'], 'Wire'), rating: 9 },
  ];
  const withoutEpisodes = buildShow(base);
  const catalog = {};
  const shows = {};
  const showRatings = {};
  base.forEach(({ media, rating }) => {
    catalog[media.id] = media;
    shows[media.id] = { watched: true, rating, watchedEpisodeIds: ['e1'] };
    showRatings[media.id] = rating;
  });
  const episodeRatings = {
    'ep-1': 10,
    'ep-2': 1,
    'ep-3': 10,
  };
  // Production buildPreferenceProfile does not accept episodeRatings — same as runtime.
  const withIgnored = api.buildPreferenceProfile(
    { shows, showRatings, episodeRatings },
    { mediaKind: 'show', resolveShow: (id) => catalog[id] || null }
  );
  verify(
    JSON.stringify(api.meaningfulDistinctiveGenres(withoutEpisodes))
      === JSON.stringify(api.meaningfulDistinctiveGenres(withIgnored)),
    'episode ratings do not alter distinctive genres (intentional omit)'
  );
  verify(
    Math.abs(
      api.scoreCandidateBreakdown(SHOW_POOL[0], withoutEpisodes, { id: 'soa' }).total
      - api.scoreCandidateBreakdown(SHOW_POOL[0], withIgnored, { id: 'soa' }).total
    ) < 1e-9,
    'episode ratings do not alter Match scoring (offline=runtime omit)'
  );
}

// --- Cold-start production behavior ---
{
  const empty = api.buildPreferenceProfile({ shows: {}, showRatings: {} }, {
    mediaKind: 'show',
    resolveShow: () => null,
  });
  verify(empty.ready === false, 'empty profile not ready');
  verify(empty.confidence === api.PREFERENCE_CONFIDENCE_NONE, 'empty confidence none');

  // Production history path: unrated watched movies with genres (weak contributions).
  const historyCatalog = {};
  const historyMovies = {};
  for (let i = 0; i < api.PREFERENCE_MIN_HISTORY_WITH_GENRES; i += 1) {
    const id = `hist-movie-${i}`;
    historyCatalog[id] = seed(id, i % 2 ? ['crime', 'drama'] : ['drama', 'thriller'], [], `Hist ${i}`);
    historyMovies[id] = { watched: true, rating: null };
  }
  const history = api.buildPreferenceProfile(
    { movies: historyMovies },
    { mediaKind: 'movie', resolveMovie: (id) => historyCatalog[id] || null }
  );
  verify(history.ready === true, 'history-only ready with enough genred titles', {
    ready: history.ready,
    confidence: history.confidence,
    reason: history.reason,
  });
  verify(
    history.confidence === api.PREFERENCE_CONFIDENCE_HISTORY,
    'history-only confidence is history',
    history.confidence
  );

  const few = buildShow([
    { media: seed('a', ['action'], [], 'A'), rating: 10 },
    { media: seed('b', ['action'], [], 'B'), rating: 9 },
  ]);
  verify(few.ready === false, 'fewer than min rated-with-genres not ready');
}

// --- Historical vs modern specialty ---
{
  const hist = buildShow([
    { media: seed('v1', ['drama', 'action', 'adventure', 'war'], ['historicaldrama', 'historicalepic', 'epic'], 'Vikings'), rating: 10 },
    { media: seed('v2', ['action', 'drama', 'war', 'history'], ['historicaldrama', 'historicalepic'], 'Valhalla'), rating: 10 },
    { media: seed('v3', ['action', 'adventure', 'drama', 'war'], ['historicaldrama', 'epic'], 'TLK'), rating: 9 },
  ]);
  verify(api.profileWarInterestIsHistorical(hist), 'hist profile flagged historical');
  const sailsSet = new Set(['drama', 'adventure', 'action']);
  const sailsSubs = new Set(['historicaldrama', 'swashbuckler', 'epic']);
  const chosenSet = new Set(['family', 'drama', 'action', 'adventure']);
  const chosenSubs = new Set(['historicaldrama', 'historicalepic']);
  const faudaSet = new Set(['action', 'drama', 'war', 'thriller']);
  const faudaSubs = new Set(['military', 'espionage']);
  verify(api.candidateMatchesDistinctiveSpecialty('war', sailsSet, sailsSubs, hist), 'Black Sails matches hist war');
  verify(api.candidateMatchesDistinctiveSpecialty('war', new Set(['drama', 'action', 'adventure']), new Set(['historicaldrama', 'peplum']), hist), 'Marco/Rome peplum matches');
  verify(!api.candidateMatchesDistinctiveSpecialty('war', chosenSet, chosenSubs, hist), 'Chosen does not match hist war');
  verify(!api.candidateMatchesDistinctiveSpecialty('war', faudaSet, faudaSubs, hist), 'Fauda does not match hist war');
  verify(api.familyHistoricalVsWarfareFactor(chosenSet, chosenSubs, hist) < 1, 'Chosen family warfare caution');

  const modern = buildShow([
    { media: seed('m1', ['action', 'war', 'thriller', 'drama'], ['military', 'espionage'], 'Fauda'), rating: 10 },
    { media: seed('m2', ['action', 'thriller', 'war'], ['military'], 'Paris'), rating: 9 },
    { media: seed('m3', ['action', 'war', 'drama'], ['military'], 'War Machine'), rating: 9 },
  ]);
  verify(!api.profileWarInterestIsHistorical(modern), 'modern military not historical');
  verify(api.candidateMatchesDistinctiveSpecialty('war', faudaSet, faudaSubs, modern), 'Fauda matches modern war');
  verify(
    !api.candidateMatchesDistinctiveSpecialty(
      'war',
      new Set(['action', 'adventure', 'drama', 'war', 'history']),
      new Set(['historicaldrama', 'historicalepic']),
      modern
    ),
    'period epic does not match modern military coverage'
  );

  const histTop = rankSynthetic(hist, SHOW_POOL, 20);
  const sailsRank = histTop.find((r) => /sails/i.test(r.title))?.rank;
  const chosenRank = histTop.find((r) => /chosen/i.test(r.title))?.rank;
  const faudaRank = histTop.find((r) => /fauda/i.test(r.title))?.rank;
  const tlkRank = histTop.find((r) => /last kingdom/i.test(r.title))?.rank;
  verify(tlkRank && tlkRank <= 5, 'TLK near top for historical warfare', tlkRank);
  verify(sailsRank && chosenRank && sailsRank < chosenRank, 'Sails outranks Chosen', { sailsRank, chosenRank });
  verify(faudaRank && sailsRank && sailsRank < faudaRank, 'Sails outranks Fauda on hist profile', { sailsRank, faudaRank });

  const sailsReason = api.recommendationReasonDescriptor(
    SHOW_POOL.find((m) => m.id === 'sails'),
    hist
  );
  const marcoReason = api.recommendationReasonDescriptor(
    SHOW_POOL.find((m) => m.id === 'marco'),
    hist
  );
  verify(
    sailsReason && (sailsReason.key === 'war' || String(sailsReason.key).includes('war')),
    'Black Sails reason cites war specialty',
    sailsReason
  );
  verify(
    marcoReason && (marcoReason.key === 'war' || String(marcoReason.key).includes('war')),
    'Marco Polo reason cites war specialty',
    marcoReason
  );

  const slugs = api.preferenceGenrePoolSlugs(hist);
  verify(slugs.includes('war') || slugs.includes('history'), 'hist retrieval includes war/history', slugs);
}

// --- Action / thriller / dual scenarios ---
{
  const actionPrimary = buildMovie(Array.from({ length: 6 }, (_, i) => ({
    media: seed(`a${i}`, i === 0 ? ['action', 'thriller'] : ['action'], ['martialarts'], `Action ${i}`),
    rating: 10,
  })));
  verify(api.softBroadTasteDominates(actionPrimary), 'mono action soft-dominates');
  verify(api.preferenceGenrePoolSlugs(actionPrimary).includes('action'), 'action slug');

  const thrillerPrimary = buildMovie([
    { media: seed('t1', ['thriller', 'mystery'], ['psychologicalthriller'], 'T1'), rating: 10 },
    { media: seed('t2', ['thriller', 'crime'], ['neo-noir'], 'T2'), rating: 10 },
    { media: seed('t3', ['thriller'], ['suspense'], 'T3'), rating: 9 },
    { media: seed('t4', ['thriller', 'drama'], ['psychologicalthriller'], 'T4'), rating: 9 },
  ]);
  verify(!api.softBroadTasteDominates(thrillerPrimary), 'thriller-primary not soft-broad dominate');
  verify(api.meaningfulDistinctiveGenres(thrillerPrimary).includes('thriller'), 'thriller distinctive');

  const actionThriller = buildMovie([
    { media: seed('at0', ['action', 'thriller', 'crime'], ['martialarts'], 'AT0'), rating: 10 },
    { media: seed('at1', ['action', 'adventure', 'sciencefiction'], ['carchase'], 'AT1'), rating: 10 },
    { media: seed('at2', ['action', 'thriller', 'crime'], ['martialarts'], 'AT2'), rating: 9 },
    { media: seed('at3', ['action', 'thriller'], ['mercenary'], 'AT3'), rating: 9 },
    { media: seed('at4', ['action', 'adventure', 'thriller'], ['spy'], 'AT4'), rating: 10 },
    { media: seed('at5', ['action', 'thriller', 'crime'], ['vigilante'], 'AT5'), rating: 9 },
  ]);
  verify(api.softBroadTasteDominates(actionThriller), 'action+thriller companion soft-dominates');
  verify(api.preferenceGenrePoolSlugs(actionThriller), ['action']);
  const pureA = api.scoreCandidateBreakdown(seed('pa', ['action'], ['martialarts'], 'PA'), actionThriller, { id: 'pa' }).total;
  const pureT = api.scoreCandidateBreakdown(seed('pt', ['thriller'], ['psychologicalthriller'], 'PT'), actionThriller, { id: 'pt' }).total;
  verify(pureA > pureT, 'pure action outranks pure thriller', { pureA, pureT });
}

// --- Comedy / comedy+crime ---
{
  const comedy = buildShow([
    { media: seed('c1', ['comedy'], ['sitcom'], 'C1'), rating: 10 },
    { media: seed('c2', ['comedy'], ['sitcom'], 'C2'), rating: 10 },
    { media: seed('c3', ['comedy'], ['sitcom'], 'C3'), rating: 9 },
    { media: seed('c4', ['comedy'], ['sitcom'], 'C4'), rating: 9 },
    { media: seed('c5', ['comedy'], ['sitcom'], 'C5'), rating: 10 },
    { media: seed('c6', ['comedy', 'crime'], ['sitcom'], 'C6'), rating: 10 },
  ]);
  verify(api.preferenceGenrePoolSlugs(comedy), ['comedy']);

  const dual = buildShow([
    ...Array.from({ length: 4 }, (_, i) => ({
      media: seed(`dc${i}`, ['comedy', 'crime'], ['sitcom'], `DC${i}`), rating: 10,
    })),
    ...Array.from({ length: 2 }, (_, i) => ({
      media: seed(`dco${i}`, ['comedy'], ['sitcom'], `DCO${i}`), rating: 8,
    })),
  ]);
  verify(api.softBroadTasteDominates(dual) === false, 'comedy+crime dual not soft-dominate');
  verify(api.meaningfulDistinctiveGenres(dual).includes('crime'), 'dual keeps crime distinctive');
}

// --- Real audit before/after Top20 ---
const showAudit = JSON.parse(fs.readFileSync(
  path.join(root, 'audit-results/recommendation-audit-shows.json'),
  'utf8'
));
const movieAudit = JSON.parse(fs.readFileSync(
  path.join(root, 'audit-results/recommendation-audit-movies.json'),
  'utf8'
));
const showReplay = rescoreAudit(showAudit);
const movieReplay = rescoreAudit(movieAudit);

const showTop20 = showReplay.rows.slice(0, 20);
const movieTop20 = movieReplay.rows.slice(0, 20);
const merlin = showTop20.find((r) => /merlin/i.test(r.title));
const sails = showReplay.rows.find((r) => /black sails/i.test(r.title));
const chosen = showReplay.rows.find((r) => /chosen/i.test(r.title));
const frieren = showReplay.rows.find((r) => /frieren/i.test(r.title));

verify(merlin && merlin.match >= 90, 'audit Merlin strong', merlin);
verify(
  merlin?.reason && (merlin.reason.key === 'action|fantasy' || String(merlin.reason.key).includes('fantasy')),
  'audit Merlin fantasy reason',
  merlin?.reason
);
verify(sails && sails.match >= 80, 'audit Black Sails improved', sails);
verify(
  sails?.reason && (sails.reason.key === 'war' || String(sails.reason.key).includes('war')),
  'audit Black Sails war reason',
  sails?.reason
);
verify(chosen && sails && chosen.match < sails.match, 'Chosen below Black Sails', {
  chosen: chosen?.match, sails: sails?.match,
});
verify(frieren && merlin && frieren.match <= merlin.match, 'Frieren <= Merlin', {
  frieren: frieren?.match, merlin: merlin?.match,
});
verify((familyCounts(showTop20, 8).fantasy || 0) >= 2, 'Top8 fantasy seats', familyCounts(showTop20, 8));
verify((familyCounts(showTop20, 8).war || 0) >= 1, 'Top8 war seats', familyCounts(showTop20, 8));
verify((familyCounts(showTop20, 20).fantasy || 0) >= 4, 'Top20 fantasy', familyCounts(showTop20, 20));
verify(longestStreak(showTop20, 20) <= 5, 'Top20 streak <=5', longestStreak(showTop20, 20));

const showSlugs = api.preferenceGenrePoolSlugs(showReplay.profile);
verify(
  showSlugs.includes('war') || showSlugs.includes('history'),
  'audit show retrieval includes war/history',
  showSlugs
);

// Friends / watchlist smoke
{
  const friends = [
    { id: 'soa', friendCount: 3, averageRating: 9, media: SHOW_POOL[0], likers: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
    { id: 'merlin', friendCount: 2, averageRating: 8, media: SHOW_POOL[3], likers: [{ id: 'a' }, { id: 'b' }] },
  ];
  const ml = api.buildFriendsMostLikedRecommendations(friends, {
    resolveMedia: (id) => friends.find((f) => f.id === id)?.media,
    limit: 8,
    t,
  });
  const fy = api.buildFriendsForYouRecommendations(friends, {
    profile: showReplay.profile,
    mediaKind: 'show',
    resolveMedia: (id) => friends.find((f) => f.id === id)?.media,
    limit: 8,
    t,
  });
  verify((ml.items || []).length >= 1, 'friends most liked returns items');
  verify((fy.items || []).length >= 1, 'friends for you returns items');
}

const report = {
  engine: api.PREFERENCE_ENGINE_VERSION,
  showTop20,
  movieTop20: movieTop20.slice(0, 20),
  showFamilies: {
    top8: familyCounts(showTop20, 8),
    top20: familyCounts(showTop20, 20),
    top40: familyCounts(showReplay.rows, 40),
    streak20: longestStreak(showTop20, 20),
  },
  movieFamilies: {
    top8: familyCounts(movieTop20, 8),
    top20: familyCounts(movieTop20, 20),
    streak20: longestStreak(movieTop20, 20),
  },
  showSlugs,
  movieSlugs: api.preferenceGenrePoolSlugs(movieReplay.profile),
  focus: { merlin, sails, chosen, frieren },
};
fs.writeFileSync(
  path.join(root, 'audit-results/v497-final-quality-report.json'),
  JSON.stringify(report, null, 2)
);

console.log(JSON.stringify({
  showTop20: showTop20.map((r) => `${r.rank}. ${r.match} [${r.family}] ${r.title} (${r.reason?.key || r.reason?.type || ''})`),
  families: report.showFamilies,
  slugs: showSlugs,
  focus: {
    merlin: merlin && { match: merlin.match, reason: merlin.reason },
    sails: sails && { match: sails.match, rank: sails.rank, reason: sails.reason },
    chosen: chosen && { match: chosen.match, rank: chosen.rank },
    frieren: frieren && { match: frieren.match, rank: frieren.rank },
  },
}, null, 2));

console.log(`\nV4.9.7 final quality checks: ${checks - failures.length}/${checks} passed`);
if (failures.length) process.exitCode = 1;
