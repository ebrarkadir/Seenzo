/**
 * Production recommender V4.3 — ranking quality + retrieval helpers + perf.
 * Semantic remains disabled. Labels are independent of engine scores.
 */
const fs = require('fs');
const path = require('path');

function loadModules(relativePaths, returned) {
  const code = relativePaths.map((relativePath) => {
    const file = path.join(__dirname, '..', relativePath);
    return fs.readFileSync(file, 'utf8')
      .replace(/^import .*$/gm, '')
      .replace(/^export \{[^}]+\};?\s*$/gm, '')
      .replace(/^export /gm, '');
  }).join('\n');
  return new Function(`${code}\nreturn { ${returned} };`)();
}

const api = loadModules(
  [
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
  ],
  [
    'PREFERENCE_ENGINE_VERSION',
    'SEMANTIC_SCORE_WEIGHT',
    'SEMANTIC_RUNTIME_ENABLED',
    'RELEVANCE_RELATED_SEED_LIMIT',
    'RELEVANCE_RELATED_SEED_LIMIT_MULTI',
    'relatedSeedLimitForProfile',
    'preferenceGenrePoolSlugs',
    'selectDiversifiedSeeds',
    'seedRetrievalQuality',
    'buildPreferenceProfile',
    'rankCandidates',
    'scoreCandidate',
    'scoreCandidateBreakdown',
    'WATCHLIST_SORT_FOR_YOU',
    'buildDiscoverRecommendations',
    'diversifyDiscoverRail',
    'DISCOVER_RECOMMEND_RAIL_LIMIT',
    'isShowExcludedFromDiscover',
    'isMovieExcludedFromDiscover',
  ].join(', ')
);

const checks = [];
function expect(name, actual, expected = true) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, pass, actual, expected });
  if (!pass) console.error(`FAIL ${name}: expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
}
function expectTrue(name, actual) {
  expect(name, Boolean(actual), true);
}
function round(n, d = 4) {
  return Number(Number(n).toFixed(d));
}

expect('engine 4.7', api.PREFERENCE_ENGINE_VERSION, 4.7);
expect('semantic disabled', api.SEMANTIC_RUNTIME_ENABLED, false);
expect('semantic weight 0', api.SEMANTIC_SCORE_WEIGHT, 0);

const L = {
  bb: { id: 'show-bb', title: 'Breaking Bad', genres: ['crime', 'drama', 'thriller'], overview: 'Chemistry teacher manufactures drugs with a former student in a criminal underworld.' },
  saul: { id: 'show-saul', title: 'Better Call Saul', genres: ['crime', 'drama'], overview: 'A lawyer becomes entangled with cartel criminals.' },
  ozark: { id: 'show-ozark', title: 'Ozark', genres: ['crime', 'drama', 'thriller'], overview: 'A planner launders money for a Mexican cartel in the Ozarks.' },
  narcos: { id: 'show-narcos', title: 'Narcos', genres: ['crime', 'drama'], overview: 'Drug cartels and lawmen collide in Colombia.' },
  wire: { id: 'show-wire', title: 'The Wire', genres: ['crime', 'drama'], overview: 'Baltimore institutions and drug organizations collide.' },
  svu: { id: 'show-svu', title: 'SVU', genres: ['drama', 'crime'], overview: 'Detectives investigate sexually based crimes each week.' },
  greys: { id: 'show-greys', title: 'Greys', genres: ['drama'], overview: 'Hospital surgeons navigate medical and romantic crises.' },
  witcher: { id: 'show-witcher', title: 'Witcher', genres: ['fantasy', 'action', 'adventure'], overview: 'A monster hunter travels a war-torn fantasy continent.' },
  hotd: { id: 'show-hotd', title: 'HotD', genres: ['fantasy', 'drama', 'action'], overview: 'Royal houses wage dragon warfare for a fantasy throne.' },
  wot: { id: 'show-wot', title: 'WoT', genres: ['fantasy', 'adventure'], overview: 'Villagers face prophecy and an ancient dark force.' },
  rings: { id: 'show-rings', title: 'Rings', genres: ['fantasy', 'action', 'adventure'], overview: 'Middle-earth heroes confront rising darkness and forged rings.' },
  merlin: { id: 'show-merlin', title: 'Merlin', genres: ['fantasy', 'adventure', 'drama'], overview: 'A young warlock hides magic while serving a prince in Camelot.' },
  rick: { id: 'show-rick', title: 'Rick', genres: ['animation', 'comedy', 'sciencefiction'], overview: 'A scientist and grandson travel chaotic dimensions.' },
  dune: { id: 'movie-dune', title: 'Dune', genres: ['sciencefiction', 'adventure'], overview: 'A noble house wars over a desert planet and its spice.' },
  arrival: { id: 'movie-arrival', title: 'Arrival', genres: ['sciencefiction', 'drama'], overview: 'A linguist communicates with aliens to prevent war.' },
  interstellar: { id: 'movie-interstellar', title: 'Interstellar', genres: ['sciencefiction', 'drama', 'adventure'], overview: 'Explorers travel a wormhole to save humanity.' },
  ex: { id: 'movie-ex', title: 'Ex Machina', genres: ['sciencefiction', 'thriller'], overview: 'A programmer tests an advanced humanoid AI.' },
  br: { id: 'movie-br', title: 'Blade Runner', genres: ['sciencefiction', 'thriller'], overview: 'A blade runner uncovers a secret about replicants.' },
  madmax: { id: 'movie-madmax', title: 'Mad Max', genres: ['action', 'adventure', 'sciencefiction'], overview: 'A wasteland chase across desert war parties.' },
  hang: { id: 'movie-hang', title: 'Hangover', genres: ['comedy'], overview: 'Friends reconstruct a chaotic Las Vegas bachelor party.' },
  rc: { id: 'movie-rc', title: 'Crazy Rich Asians', genres: ['comedy', 'romance'], overview: 'A professor meets an ultra-wealthy family in Singapore.' },
  nb: { id: 'movie-nb', title: 'Notebook', genres: ['drama', 'romance'], overview: 'A poor man and rich woman fall in love in the 1940s South.' },
  nc: { id: 'movie-nc', title: 'No Country', genres: ['crime', 'thriller', 'western'], overview: 'A hunter takes drug money and is pursued by a killer.' },
  hr: { id: 'movie-hr', title: 'Hell or High Water', genres: ['crime', 'western', 'drama'], overview: 'Brothers rob banks to save a family ranch.' },
  gg: { id: 'movie-gg', title: 'Gone Girl', genres: ['thriller', 'mystery', 'drama'], overview: 'A disappearance becomes a media and marriage psych battle.' },
  pr: { id: 'movie-pr', title: 'Prisoners', genres: ['thriller', 'mystery', 'crime'], overview: 'A father and detective hunt for missing girls.' },
  johnwick: { id: 'movie-johnwick', title: 'John Wick', genres: ['action', 'thriller'], overview: 'A hitman returns after criminals kill his dog.' },
};

function resolve(id) {
  return Object.values(L).find((item) => item.id === id) || null;
}
function showState(ratings) {
  const shows = {};
  Object.entries(ratings).forEach(([id, rating]) => {
    shows[id] = { intent: 'watching', watchedEpisodeIds: [], rating };
  });
  return { shows, showRatings: {} };
}
function movieState(ratings) {
  const movies = {};
  Object.entries(ratings).forEach(([id, rating]) => {
    movies[id] = { saved: true, watched: true, rating };
  });
  return { movies };
}
function profileShow(ratings) {
  return api.buildPreferenceProfile(showState(ratings), { mediaKind: 'show', resolveShow: resolve });
}
function profileMovie(ratings) {
  return api.buildPreferenceProfile(movieState(ratings), { mediaKind: 'movie', resolveMovie: resolve });
}
function topIds(pool, profile, limit = 10) {
  return api.rankCandidates(pool, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item,
  }).slice(0, limit).map((item) => item.id);
}
function ndcg(ranked, rubric, k = 10) {
  const gains = ranked.slice(0, k).map((id, i) => Math.max(0, Number(rubric[id]) || 0) / Math.log2(i + 2));
  const dcg = gains.reduce((a, b) => a + b, 0);
  const ideal = Object.values(rubric).map(Number).filter((v) => v > 0).sort((a, b) => b - a)
    .slice(0, k).map((rel, i) => rel / Math.log2(i + 2)).reduce((a, b) => a + b, 0);
  return ideal ? dcg / ideal : null;
}

const showPool = [L.saul, L.ozark, L.narcos, L.wire, L.svu, L.greys, L.witcher, L.hotd, L.wot, L.rings, L.merlin, L.rick];
const moviePool = [L.ex, L.br, L.madmax, L.hang, L.rc, L.nb, L.nc, L.hr, L.gg, L.pr, L.johnwick, L.interstellar, L.arrival];

const profiles = {
  mixed: profileShow({ 'show-bb': 10, 'show-saul': 9, 'show-witcher': 10, 'show-hotd': 8, 'show-fg': 2 }),
  crime: profileShow({ 'show-bb': 10, 'show-saul': 9, 'show-ozark': 9 }),
  fantasy: profileShow({ 'show-witcher': 10, 'show-hotd': 9, 'show-wot': 8 }),
  scifi: profileMovie({ 'movie-dune': 10, 'movie-arrival': 9, 'movie-interstellar': 9 }),
  westernCrime: profileMovie({ 'movie-nc': 10, 'movie-hr': 9, 'movie-gg': 7 }),
  comedy: profileMovie({ 'movie-hang': 9, 'movie-rc': 8, 'movie-ko': 7 }),
};
// fg missing in L for mixed dislike — add
L.fg = { id: 'show-fg', title: 'Family Guy', genres: ['animation', 'comedy'], overview: 'Dysfunctional suburban family comedy.' };
profiles.mixed = profileShow({ 'show-bb': 10, 'show-saul': 9, 'show-witcher': 10, 'show-hotd': 8, 'show-fg': 2 });
L.ko = { id: 'movie-ko', title: 'Knives Out', genres: ['mystery', 'comedy', 'crime'], overview: 'A detective investigates a patriarch death.' };
profiles.comedy = profileMovie({ 'movie-hang': 9, 'movie-rc': 8, 'movie-ko': 7 });

expectTrue('mixed clusters >= 2', profiles.mixed.interestClusters.length >= 2);
expect('multi related limit', api.relatedSeedLimitForProfile(profiles.mixed), 4);
expect('single related limit', api.relatedSeedLimitForProfile(profiles.crime), 3);

const seeds = profiles.mixed.topRatedSeeds.map((s) => s.id);
expectTrue('seeds cover crime and fantasy', (
  seeds.some((id) => id === 'show-bb' || id === 'show-saul')
  && seeds.some((id) => id === 'show-witcher' || id === 'show-hotd')
));
const genreSlugs = api.preferenceGenrePoolSlugs(profiles.mixed);
expectTrue('genre pool has crime and fantasy', genreSlugs.includes('crime') && genreSlugs.includes('fantasy'));
console.log('mixed seeds', seeds, 'genreSlugs', genreSlugs);

const rubrics = {
  mixed: {
    'show-ozark': 2, 'show-narcos': 2, 'show-wire': 2, 'show-rings': 2, 'show-wot': 2, 'show-merlin': 2,
    'show-svu': 0, 'show-greys': 0, 'show-rick': -1,
  },
  crime: {
    'show-ozark': 2, 'show-narcos': 2, 'show-wire': 2, 'show-saul': 2, 'show-svu': 1, 'show-greys': 0, 'show-merlin': 0,
  },
  fantasy: {
    'show-rings': 2, 'show-merlin': 2, 'show-wot': 2, 'show-witcher': 2, 'show-hotd': 2, 'show-svu': 0, 'show-greys': 0,
  },
  scifi: {
    'movie-br': 2, 'movie-ex': 2, 'movie-interstellar': 2, 'movie-arrival': 2, 'movie-madmax': 1,
    'movie-hang': 0, 'movie-nb': 0, 'movie-johnwick': 0,
  },
  westernCrime: {
    'movie-nc': 2, 'movie-hr': 2, 'movie-pr': 1, 'movie-gg': 1, 'movie-rc': 0, 'movie-hang': 0,
  },
};

function report(name, pool, profile, rubric) {
  const top = topIds(pool, profile);
  return {
    name,
    top,
    ndcg5: round(ndcg(top, rubric, 5)),
    ndcg10: round(ndcg(top, rubric, 10)),
  };
}

const results = [
  report('mixed', showPool, profiles.mixed, rubrics.mixed),
  report('crime', showPool, profiles.crime, rubrics.crime),
  report('fantasy', showPool, profiles.fantasy, rubrics.fantasy),
  report('scifi', moviePool, profiles.scifi, rubrics.scifi),
  report('westernCrime', moviePool, profiles.westernCrime, rubrics.westernCrime),
];

console.log('\n=== V4.3 production rankings ===');
results.forEach((row) => console.log(row.name, row.ndcg5, row.ndcg10, row.top.slice(0, 8)));

const mixed = results.find((r) => r.name === 'mixed');
const crime = results.find((r) => r.name === 'crime');
const fantasy = results.find((r) => r.name === 'fantasy');
const scifi = results.find((r) => r.name === 'scifi');

expectTrue('mixed NDCG@10 strong', mixed.ndcg10 >= 0.85);
expectTrue('mixed surfaces fantasy in top6', mixed.top.slice(0, 6).some((id) => (
  ['show-rings', 'show-wot', 'show-merlin', 'show-witcher', 'show-hotd'].includes(id)
)));
expectTrue('mixed surfaces crime in top6', mixed.top.slice(0, 6).some((id) => (
  ['show-ozark', 'show-narcos', 'show-wire', 'show-saul'].includes(id)
)));
expectTrue('crime prefers ozark/wire over greys', crime.top.indexOf('show-ozark') < crime.top.indexOf('show-greys'));
expectTrue('crime svu not above ozark', crime.top.indexOf('show-ozark') < crime.top.indexOf('show-svu') || !crime.top.includes('show-svu'));
expectTrue('fantasy merlin above svu', fantasy.top.indexOf('show-merlin') < fantasy.top.indexOf('show-svu') || !fantasy.top.includes('show-svu'));
expectTrue('scifi ex above hangover', scifi.top.indexOf('movie-ex') < scifi.top.indexOf('movie-hang'));
expectTrue(
  'scifi blade not below john wick when both present',
  !scifi.top.includes('movie-johnwick')
    || scifi.top.indexOf('movie-br') < scifi.top.indexOf('movie-johnwick')
);
expectTrue(
  'serious scifi present in top5',
  scifi.top.slice(0, 5).filter((id) => (
    ['movie-br', 'movie-ex', 'movie-interstellar', 'movie-arrival'].includes(id)
  )).length >= 2
);

// Holdout
const holdout = profileShow({ 'show-bb': 10, 'show-saul': 9, 'show-narcos': 9, 'show-witcher': 8 });
const holdoutTop = topIds([L.ozark, L.wire, L.greys, L.svu, L.rings, L.rick], holdout);
expectTrue('holdout ozark top3', holdoutTop.indexOf('show-ozark') <= 2);

// Rail diversification keeps both interests in top8 for mixed
const scored = showPool.map((item) => ({ item, score: api.scoreCandidate(item, profiles.mixed, { id: item.id }) }))
  .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
  .map((row) => row.item);
const scoresById = {};
scored.forEach((item) => {
  scoresById[item.id] = api.scoreCandidate(item, profiles.mixed, { id: item.id });
});
const diversified = api.diversifyDiscoverRail(scored, {
  limit: 8,
  profile: profiles.mixed,
  getMedia: (item) => item,
  getId: (item) => item.id,
  scoresById,
});
const divIds = diversified.map((item) => item.id);
expectTrue('rail diversify keeps crime', divIds.some((id) => ['show-ozark', 'show-narcos', 'show-wire', 'show-saul'].includes(id)));
expectTrue('rail diversify keeps fantasy', divIds.some((id) => ['show-rings', 'show-wot', 'show-merlin', 'show-witcher', 'show-hotd'].includes(id)));
console.log('diversified rail', divIds);

// Discover builder + exclusion
const discover = api.buildDiscoverRecommendations(showPool, {
  profile: profiles.crime,
  mediaKind: 'show',
  showsState: { 'show-bb': { intent: 'watching', watchedEpisodeIds: [] } },
  showRatings: {},
  resolveShow: resolve,
  limit: 8,
});
expectTrue('discover ready', discover.ready);
expectTrue('watching excluded from discover', discover.items.every((row) => row.id !== 'show-bb'));

// Watchlist For You does not drop items
const watchlist = [
  { id: 'show-wire', title: 'Wire', show: L.wire },
  { id: 'show-greys', title: 'Greys', show: L.greys },
  { id: 'show-rings', title: 'Rings', show: L.rings },
];
const wlRanked = api.rankCandidates(watchlist, {
  profile: profiles.mixed,
  mode: api.WATCHLIST_SORT_FOR_YOU,
  getId: (item) => item.id,
  getTitle: (item) => item.title,
  getMedia: (item) => item.show,
});
expect('watchlist length preserved', wlRanked.length, 3);

// Perf
function bench(n, reps = 35) {
  const candidates = [];
  for (let i = 0; i < n; i += 1) {
    const base = showPool[i % showPool.length];
    candidates.push({ ...base, id: `${base.id}-n${i}`, title: `${base.title} ${i}` });
  }
  const run = () => api.rankCandidates(candidates, {
    profile: profiles.mixed,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (x) => x.id,
    getTitle: (x) => x.title,
    getMedia: (x) => x,
  });
  run();
  const times = [];
  for (let i = 0; i < reps; i += 1) {
    const t0 = process.hrtime.bigint();
    run();
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  return { median: round(times[Math.floor(times.length / 2)], 3), p95: round(times[Math.floor(times.length * 0.95)], 3) };
}
const perf = { 50: bench(50), 200: bench(200), 500: bench(500), 1000: bench(1000) };
console.log('perf', perf);
expectTrue('200 < 15ms', perf[200].median < 15);
expectTrue('1000 < 40ms', perf[1000].median < 40);

const catalog = fs.readFileSync(path.join(__dirname, '..', 'src/services/trakt/catalog.js'), 'utf8');
expectTrue('provenance related source', catalog.includes("source: 'related'"));
expectTrue('relatedSeedLimitForProfile used', catalog.includes('relatedSeedLimitForProfile'));

const failed = checks.filter((c) => !c.pass);
if (failed.length) {
  console.error(`${failed.length} failed`);
  process.exit(1);
}
console.log(`Production rec checks passed (${checks.length})`);
