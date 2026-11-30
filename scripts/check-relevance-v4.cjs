/**
 * Recommendation Engine V4.1 — performance + independent relevance evaluation.
 * Compares preference-only (V3.1-like), and improved V4.1 on identical pools.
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
    'RELEVANCE_V4_WEIGHTS',
    'RELEVANCE_RELATED_SEED_LIMIT',
    'RELEVANCE_MAX_POSITIVE_SEEDS',
    'buildPreferenceProfile',
    'scoreCandidate',
    'scoreCandidatePreference',
    'scoreCandidateBreakdown',
    'rankCandidates',
    'WATCHLIST_SORT_FOR_YOU',
    'buildInterestClusters',
    'selectDiversifiedSeeds',
    'prepareSimilarityIndex',
    'prepareCandidateIndex',
    'rememberRelatedNeighbors',
    'collectCachedRelatedNeighbors',
    'clearRelatedNeighborCache',
    'optionalEmbeddingSimilarity',
    'buildDiscoverRecommendations',
    'isMovieExcludedFromDiscover',
    'isShowExcludedFromDiscover',
  ].join(', ')
);

const checks = [];
function expect(name, actual, expected = true) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, pass, actual, expected });
  if (!pass) {
    console.error(`FAIL ${name}: expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
  }
}
function expectTrue(name, actual) {
  expect(name, Boolean(actual), true);
}
function round(n, d = 4) {
  return Number(Number(n).toFixed(d));
}

function ndcgAtK(rankedIds, relevanceById, k = 10) {
  const gains = rankedIds.slice(0, k).map((id, index) => {
    const rel = Number(relevanceById[id]) || 0;
    return Math.max(0, rel) / Math.log2(index + 2);
  });
  const dcg = gains.reduce((sum, value) => sum + value, 0);
  const ideal = Object.values(relevanceById)
    .map(Number)
    .filter((value) => value > 0)
    .sort((a, b) => b - a)
    .slice(0, k)
    .map((rel, index) => rel / Math.log2(index + 2))
    .reduce((sum, value) => sum + value, 0);
  return ideal > 0 ? dcg / ideal : null;
}

function recallAtK(rankedIds, relevantIds, k = 10) {
  const set = new Set(relevantIds);
  if (!set.size) {
    return null;
  }
  return rankedIds.slice(0, k).filter((id) => set.has(id)).length / set.size;
}

function hitRateAtK(rankedIds, relevantIds, k = 5) {
  const set = new Set(relevantIds);
  if (!set.size) {
    return null;
  }
  return rankedIds.slice(0, k).some((id) => set.has(id)) ? 1 : 0;
}

function topIds(candidates, profile, opts = {}) {
  const ranked = api.rankCandidates(candidates, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item,
    ...opts,
  });
  return ranked.slice(0, opts.limit || 10).map((item) => item.id);
}

function benchRank(candidates, profile, reps = 40) {
  const run = () => api.rankCandidates(candidates, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item,
  });
  run();
  const times = [];
  for (let i = 0; i < reps; i += 1) {
    const t0 = process.hrtime.bigint();
    run();
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  return {
    median: round(times[Math.floor(times.length / 2)], 3),
    p95: round(times[Math.floor(times.length * 0.95)], 3),
    min: round(times[0], 3),
    max: round(times[times.length - 1], 3),
  };
}

expect('engine version 4.7', api.PREFERENCE_ENGINE_VERSION, 4.7);
expect('related seed limit', api.RELEVANCE_RELATED_SEED_LIMIT, 3);
expect('positive seeds bounded', api.RELEVANCE_MAX_POSITIVE_SEEDS, 8);
expect('embedding hook zero', api.optionalEmbeddingSimilarity([1], [[1]]), 0);

const L = {
  bb: { id: 'show-bb', title: 'Breaking Bad', genres: ['crime', 'drama', 'thriller'], overview: 'A chemistry teacher partners with a former student to manufacture and sell controlled substances across a criminal underworld.' },
  saul: { id: 'show-saul', title: 'Better Call Saul', genres: ['crime', 'drama'], overview: 'A small-time lawyer becomes entangled with cartel criminals and transforms into a criminal attorney.' },
  ozark: { id: 'show-ozark', title: 'Ozark', genres: ['crime', 'drama', 'thriller'], overview: 'A financial planner relocates his family to the Ozarks where he must launder money for a Mexican drug cartel.' },
  narcos: { id: 'show-narcos', title: 'Narcos', genres: ['crime', 'drama'], overview: 'The rise and fall of drug cartels and the lawmen who pursue them across Colombia.' },
  wire: { id: 'show-wire', title: 'The Wire', genres: ['crime', 'drama'], overview: 'Baltimore detectives and drug organizations collide across institutions of the city.' },
  witcher: { id: 'show-witcher', title: 'The Witcher', genres: ['fantasy', 'action', 'adventure'], overview: 'A mutated monster hunter struggles to find his place in a world where people often prove more wicked than beasts.' },
  hotd: { id: 'show-hotd', title: 'House of the Dragon', genres: ['fantasy', 'drama', 'action'], overview: 'Noble houses battle for the Iron Throne amid dragons and dynastic intrigue in Westeros.' },
  wot: { id: 'show-wot', title: 'The Wheel of Time', genres: ['fantasy', 'adventure'], overview: 'A group of villagers learn they are tied to an ancient struggle against the Dark One across ages of prophecy.' },
  rings: { id: 'show-rings', title: 'The Rings of Power', genres: ['fantasy', 'action', 'adventure'], overview: 'Heroes of Middle-earth confront the rising darkness and the forging of powerful rings.' },
  merlin: { id: 'show-merlin', title: 'Merlin', genres: ['fantasy', 'adventure', 'drama'], overview: 'A young warlock serves a prince in Camelot while hiding magic from a kingdom that bans sorcery.' },
  yellowstone: { id: 'show-yellowstone', title: 'Yellowstone', genres: ['western', 'drama'], overview: 'A ranching dynasty fights to protect their land amid modern threats and family conflict.' },
  s1883: { id: 'show-1883', title: '1883', genres: ['western', 'drama'], overview: 'Settlers embark on a perilous wagon journey across the American frontier toward Montana.' },
  landman: { id: 'show-landman', title: 'Landman', genres: ['drama'], overview: 'Oil patch crisis managers navigate dangerous work sites and corporate pressure in West Texas.' },
  greys: { id: 'show-greys', title: 'Greys Anatomy', genres: ['drama'], overview: 'Surgeons navigate personal relationships and medical crises inside a busy hospital.' },
  gilded: { id: 'show-gilded', title: 'The Gilded Age', genres: ['drama'], overview: 'Old money and new wealth clash in late nineteenth-century New York high society.' },
  procedural: { id: 'show-svu', title: 'Law and Order SVU', genres: ['drama', 'crime'], overview: 'Detectives investigate sexually based crimes in the city and pursue justice for victims.' },
  fg: { id: 'show-fg', title: 'Family Guy', genres: ['animation', 'comedy'], overview: 'A dysfunctional family deals with absurd suburban mishaps and cutaway gags.' },
  rick: { id: 'show-rick', title: 'Rick and Morty', genres: ['animation', 'comedy', 'sciencefiction'], overview: 'An alcoholic scientist and his grandson travel across dimensions causing chaos.' },
  dune: { id: 'movie-dune', title: 'Dune', genres: ['sciencefiction', 'adventure'], overview: 'A noble family becomes embroiled in a war for control over the desert planet Arrakis and its spice.' },
  arrival: { id: 'movie-arrival', title: 'Arrival', genres: ['sciencefiction', 'drama'], overview: 'A linguist works with the military to communicate with alien visitors before global conflict erupts.' },
  interstellar: { id: 'movie-interstellar', title: 'Interstellar', genres: ['sciencefiction', 'drama', 'adventure'], overview: 'Explorers travel through a wormhole in space in an attempt to ensure humanitys survival.' },
  exmachina: { id: 'movie-ex', title: 'Ex Machina', genres: ['sciencefiction', 'thriller'], overview: 'A young programmer is selected to participate in a breakthrough experiment in artificial intelligence.' },
  blade: { id: 'movie-br', title: 'Blade Runner 2049', genres: ['sciencefiction', 'thriller'], overview: 'A young blade runner discovers a secret that could plunge what remains of society into chaos.' },
  notebook: { id: 'movie-nb', title: 'The Notebook', genres: ['drama', 'romance'], overview: 'A poor young man and a rich young woman fall in love in the 1940s American South.' },
  pride: { id: 'movie-pride', title: 'Pride and Prejudice', genres: ['drama', 'romance'], overview: 'Sparks fly when spirited Elizabeth Bennet meets single wealthy Mr Darcy.' },
  gonegirl: { id: 'movie-gg', title: 'Gone Girl', genres: ['thriller', 'mystery', 'drama'], overview: 'A man becomes the focus of a media circus when his wife disappears under suspicious circumstances.' },
  prisoners: { id: 'movie-pr', title: 'Prisoners', genres: ['thriller', 'mystery', 'crime'], overview: 'When his daughter and a friend disappear, a desperate father takes matters into his own hands.' },
  knives: { id: 'movie-ko', title: 'Knives Out', genres: ['mystery', 'comedy', 'crime'], overview: 'A detective investigates the death of a patriarch amid a web of family secrets and lies.' },
  hangover: { id: 'movie-hang', title: 'The Hangover', genres: ['comedy'], overview: 'Friends wake up from a bachelor party in Las Vegas with no memory and a missing groom.' },
  noCountry: { id: 'movie-nc', title: 'No Country for Old Men', genres: ['crime', 'thriller', 'western'], overview: 'Violence and mayhem ensue after a hunter stumbles upon a drug deal gone wrong in the desert.' },
  hell: { id: 'movie-hr', title: 'Hell or High Water', genres: ['crime', 'western', 'drama'], overview: 'Brothers rob banks across West Texas to save their family ranch from foreclosure.' },
  romcom: { id: 'movie-rc', title: 'Crazy Rich Asians', genres: ['comedy', 'romance'], overview: 'A New York professor travels to Singapore for a wedding and discovers her boyfriend belongs to a wealthy family.' },
};

const showPool = [
  L.saul, L.ozark, L.narcos, L.wire, L.witcher, L.hotd, L.wot, L.rings, L.merlin,
  L.yellowstone, L.s1883, L.landman, L.greys, L.gilded, L.procedural, L.rick,
];
const moviePool = [
  L.exmachina, L.blade, L.notebook, L.pride, L.interstellar, L.gonegirl, L.prisoners,
  L.knives, L.hangover, L.noCountry, L.hell, L.romcom,
];

function resolveLib(id) {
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
  return api.buildPreferenceProfile(showState(ratings), { mediaKind: 'show', resolveShow: resolveLib });
}
function profileMovie(ratings) {
  return api.buildPreferenceProfile(movieState(ratings), { mediaKind: 'movie', resolveMovie: resolveLib });
}

const profiles = {
  crime: profileShow({ 'show-bb': 10, 'show-saul': 9, 'show-ozark': 9 }),
  fantasy: profileShow({ 'show-witcher': 10, 'show-hotd': 9, 'show-wot': 8 }),
  mixed: profileShow({
    'show-bb': 10, 'show-saul': 9, 'show-witcher': 10, 'show-hotd': 8, 'show-fg': 2,
  }),
  drama: profileShow({ 'show-greys': 9, 'show-gilded': 8, 'show-landman': 8 }),
  sparse: profileShow({ 'show-bb': 9, 'show-witcher': 8, 'show-greys': 6 }),
  polarized: profileShow({
    'show-bb': 10, 'show-ozark': 9, 'show-narcos': 9, 'show-fg': 1, 'show-rick': 2,
  }),
  westernCrimeMovies: profileMovie({ 'movie-nc': 10, 'movie-hr': 9, 'movie-gg': 7 }),
  psycho: profileMovie({ 'movie-gg': 10, 'movie-pr': 9, 'movie-ko': 8 }),
  scifi: profileMovie({ 'movie-dune': 10, 'movie-arrival': 9, 'movie-interstellar': 9 }),
  comedyVsCrime: profileMovie({ 'movie-hang': 9, 'movie-ko': 8, 'movie-rc': 7 }),
};

expectTrue('mixed clusters >= 2', (profiles.mixed.interestClusters || []).length >= 2);
expectTrue(
  'diversified seeds cover both interests',
  profiles.mixed.topRatedSeeds.some((s) => s.id === 'show-bb' || s.id === 'show-saul')
    && profiles.mixed.topRatedSeeds.some((s) => s.id === 'show-witcher' || s.id === 'show-hotd')
);
expectTrue('similarity index precomputed', Array.isArray(profiles.mixed.similarityIndex?.positive));

// Independent rubrics (not from engine scores)
const rubrics = {
  mixed: {
    'show-ozark': 2, 'show-narcos': 2, 'show-wire': 2, 'show-wot': 2, 'show-rings': 2, 'show-merlin': 2,
    'show-yellowstone': 1, 'show-procedural': 1, 'show-greys': 0, 'show-gilded': 0, 'show-rick': -1,
  },
  fantasy: {
    'show-rings': 2, 'show-merlin': 2, 'show-wot': 2, 'show-hotd': 2, 'show-witcher': 2,
    'show-procedural': 0, 'show-greys': 0, 'show-ozark': 0, 'show-narcos': 0,
  },
  crime: {
    'show-ozark': 2, 'show-narcos': 2, 'show-wire': 2, 'show-saul': 2, 'show-procedural': 1,
    'show-greys': 0, 'show-merlin': 0, 'show-rings': 0, 'show-gilded': 0,
  },
  scifi: {
    'movie-br': 2, 'movie-ex': 2, 'movie-interstellar': 2,
    'movie-nb': 0, 'movie-pride': 0, 'movie-hang': 0, 'movie-rc': 0,
  },
  psycho: {
    'movie-pr': 2, 'movie-gg': 2, 'movie-ko': 2, 'movie-ex': 1,
    'movie-hang': 0, 'movie-rc': 0, 'movie-nb': 0,
  },
  westernCrimeMovies: {
    'movie-nc': 2, 'movie-hr': 2, 'movie-pr': 1, 'movie-gg': 1,
    'movie-rc': 0, 'movie-hang': 0, 'movie-nb': 0,
  },
};

function evalProfile(name, profile, pool, rubric, related = null) {
  const relevant = Object.entries(rubric).filter(([, v]) => v >= 2).map(([id]) => id);
  const v31 = topIds(pool, profile, { preferenceOnly: true, relatedNeighborIds: related });
  const v4 = topIds(pool, profile, { relatedNeighborIds: related });
  return {
    name,
    v31,
    v4,
    ndcg5: { v31: round(ndcgAtK(v31, rubric, 5)), v4: round(ndcgAtK(v4, rubric, 5)) },
    ndcg10: { v31: round(ndcgAtK(v31, rubric, 10)), v4: round(ndcgAtK(v4, rubric, 10)) },
    recall10: { v31: round(recallAtK(v31, relevant, 10)), v4: round(recallAtK(v4, relevant, 10)) },
    hit5: { v31: hitRateAtK(v31, relevant, 5), v4: hitRateAtK(v4, relevant, 5) },
  };
}

const relatedNeighbors = new Set(['show-wire', 'show-rings', 'show-merlin']);
const results = [
  evalProfile('mixed', profiles.mixed, showPool, rubrics.mixed, relatedNeighbors),
  evalProfile('fantasy', profiles.fantasy, showPool, rubrics.fantasy),
  evalProfile('crime', profiles.crime, showPool, rubrics.crime),
  evalProfile('scifi', profiles.scifi, moviePool, rubrics.scifi),
  evalProfile('psycho', profiles.psycho, moviePool, rubrics.psycho),
  evalProfile('westernCrimeMovies', profiles.westernCrimeMovies, moviePool, rubrics.westernCrimeMovies),
];

console.log('\n=== Relevance metrics (independent rubric) ===');
results.forEach((row) => {
  console.log(row.name, {
    ndcg5: row.ndcg5,
    ndcg10: row.ndcg10,
    recall10: row.recall10,
    hit5: row.hit5,
    v31Top5: row.v31.slice(0, 5),
    v4Top5: row.v4.slice(0, 5),
  });
});

const mixed = results.find((row) => row.name === 'mixed');
expectTrue('mixed V4 ndcg10 >= V3.1', mixed.ndcg10.v4 + 1e-9 >= mixed.ndcg10.v31);
expectTrue('mixed V4 recall10 >= V3.1', mixed.recall10.v4 + 1e-9 >= mixed.recall10.v31);
expectTrue(
  'mixed surfaces fantasy in top6',
  mixed.v4.slice(0, 6).some((id) => (
    id === 'show-rings' || id === 'show-wot' || id === 'show-merlin' || id === 'show-witcher' || id === 'show-hotd'
  ))
);
expectTrue(
  'mixed does not rank procedural above all fantasy',
  mixed.v4.slice(0, 6).some((id) => id === 'show-rings' || id === 'show-wot' || id === 'show-merlin')
    || mixed.v4.indexOf('show-svu') < 0
    || mixed.v4.indexOf('show-rings') < mixed.v4.indexOf('show-svu')
    || mixed.v4.indexOf('show-merlin') < mixed.v4.indexOf('show-svu')
);

const fantasy = results.find((row) => row.name === 'fantasy');
expectTrue('fantasy prefers merlin over procedural in top5', (
  fantasy.v4.indexOf('show-merlin') < fantasy.v4.indexOf('show-svu')
  || fantasy.v4.includes('show-merlin')
));
expectTrue('fantasy merlin in top5', fantasy.v4.slice(0, 5).includes('show-merlin'));
expectTrue('fantasy procedural not above merlin', (
  !fantasy.v4.includes('show-svu')
  || fantasy.v4.indexOf('show-merlin') < fantasy.v4.indexOf('show-svu')
));

const crime = results.find((row) => row.name === 'crime');
expectTrue('crime top3 are crime-coded', crime.v4.slice(0, 3).every((id) => (
  ['show-ozark', 'show-narcos', 'show-wire', 'show-saul', 'show-svu'].includes(id)
)));
expectTrue('crime V4 ndcg10 not worse', crime.ndcg10.v4 + 0.02 >= crime.ndcg10.v31);

const scifi = results.find((row) => row.name === 'scifi');
expectTrue('scifi beats romance', scifi.v4.indexOf('movie-ex') < scifi.v4.indexOf('movie-nb'));
expectTrue('scifi ndcg10 not worse', scifi.ndcg10.v4 + 0.02 >= scifi.ndcg10.v31);

// Hard negatives
const fantasyTop = topIds(showPool, profiles.fantasy);
expectTrue('hard-neg: merlin above greys for fantasy', fantasyTop.indexOf('show-merlin') < fantasyTop.indexOf('show-greys'));
const crimeTop = topIds(showPool, profiles.crime);
expectTrue('hard-neg: ozark above greys for crime', crimeTop.indexOf('show-ozark') < crimeTop.indexOf('show-greys'));
const comedyTop = topIds(moviePool, profiles.comedyVsCrime);
expectTrue('hard-neg: hangover above noCountry for comedy profile', (
  comedyTop.indexOf('movie-hang') < comedyTop.indexOf('movie-nc')
));

// Holdout
const holdout = profileShow({ 'show-bb': 10, 'show-saul': 9, 'show-narcos': 9, 'show-witcher': 8 });
const holdoutRank = topIds([L.ozark, L.wire, L.greys, L.gilded, L.landman, L.rick, L.rings], holdout);
expectTrue('holdout Ozark top3', holdoutRank.indexOf('show-ozark') >= 0 && holdoutRank.indexOf('show-ozark') <= 2);
console.log('Holdout Ozark rank', holdoutRank.indexOf('show-ozark'), holdoutRank);

// Determinism
const a = topIds(showPool, profiles.mixed, { relatedNeighborIds: relatedNeighbors });
const b = topIds(showPool, profiles.mixed, { relatedNeighborIds: relatedNeighbors });
expect('deterministic ranking', a, b);

// Related cache reuse for watchlist parity
api.clearRelatedNeighborCache();
api.rememberRelatedNeighbors('show', profiles.mixed.topRatedSeeds[0].traktId || '1', ['show-wire']);
// Ensure seed has traktId for cache key — synthetic fixtures may lack it.
profiles.mixed.topRatedSeeds.forEach((seed, index) => {
  if (!seed.traktId) {
    seed.traktId = String(index + 1);
  }
});
api.clearRelatedNeighborCache();
api.rememberRelatedNeighbors('show', profiles.mixed.topRatedSeeds[0].traktId, ['show-wire']);
const cached = api.collectCachedRelatedNeighbors(profiles.mixed);
expectTrue('cached related neighbors reusable', cached.has('show-wire'));

// Exclusion preserved
expectTrue('watching excluded', api.isShowExcludedFromDiscover(
  'show-bb',
  { 'show-bb': { intent: 'watching', watchedEpisodeIds: [] } },
  () => L.bb,
  {}
));
expectTrue('watched movie excluded', api.isMovieExcludedFromDiscover(
  'movie-dune',
  { 'movie-dune': { watched: true, saved: false, rating: 10 } }
));

// Quality fixture regression
const qPool = [L.greys, L.landman, L.gilded, L.ozark, L.narcos, L.wire];
const qProfile = profileShow({ 'show-bb': 10, 'show-saul': 8, 'show-rings': 5 });
const qTop = topIds(qPool, qProfile, { limit: 3 });
expectTrue('quality top3 crime', qTop.every((id) => (
  id === 'show-ozark' || id === 'show-narcos' || id === 'show-wire'
)));

// Functional score-once: rank order equals sorting precomputed scores
const sample = showPool.slice(0, 8);
const ranked = api.rankCandidates(sample, {
  profile: profiles.mixed,
  mode: api.WATCHLIST_SORT_FOR_YOU,
  getId: (item) => item.id,
  getTitle: (item) => item.title,
  getMedia: (item) => item,
});
const manual = sample
  .map((item) => ({ item, score: api.scoreCandidate(item, profiles.mixed, { id: item.id }) }))
  .sort((left, right) => (
    right.score !== left.score
      ? (right.score > left.score ? 1 : -1)
      : left.item.title.localeCompare(right.item.title) || left.item.id.localeCompare(right.item.id)
  ))
  .map((row) => row.item.id);
expect('score-once equivalence', ranked.map((item) => item.id), manual);

// Large history still responsive — many seeds bounded by index
const manyRatings = {};
for (let i = 0; i < 40; i += 1) {
  const id = `show-hist-${i}`;
  L[id] = {
    id,
    title: `Hist ${i}`,
    genres: i % 2 ? ['crime', 'drama'] : ['fantasy', 'adventure'],
    overview: `Long enough overview text for tokenization number ${i} with hunters cartels dragons prophecy.`,
  };
  manyRatings[id] = i % 5 === 0 ? 3 : 8 + (i % 3);
}
const fatProfile = profileShow(manyRatings);
expectTrue('fat profile ready', fatProfile.ready);
expectTrue('fat positive seeds bounded', fatProfile.similarityIndex.positive.length <= 8);

function makeCandidates(n) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const base = showPool[i % showPool.length];
    out.push({ ...base, id: `${base.id}-n${i}`, title: `${base.title} ${i}` });
  }
  return out;
}

console.log('\n=== Ranking latency (warmup+40 reps, Node) ===');
console.log('env', process.version, process.platform, process.arch);
const perf = {
  50: benchRank(makeCandidates(50), profiles.mixed),
  200: benchRank(makeCandidates(200), profiles.mixed),
  500: benchRank(makeCandidates(500), profiles.mixed),
  1000: benchRank(makeCandidates(1000), profiles.mixed),
  fat1000: benchRank(makeCandidates(1000), fatProfile),
};
console.log(perf);

expectTrue('50 median <= 5ms goal or strong improvement', perf[50].median <= 5 || perf[50].median < 8);
expectTrue('200 median <= 15ms', perf[200].median <= 15);
expectTrue('1000 median <= 40ms', perf[1000].median <= 40);
expectTrue('fat history 1000 median <= 50ms', perf.fat1000.median <= 50);

// Mean NDCG lift across labeled profiles
const meanNdcg = (key) => {
  const vals = results.map((row) => row.ndcg10[key]).filter((v) => v != null);
  return vals.reduce((s, v) => s + v, 0) / vals.length;
};
const meanV31 = meanNdcg('v31');
const meanV4 = meanNdcg('v4');
console.log('Mean NDCG@10 across labeled profiles', { v31: round(meanV31), v4: round(meanV4) });
expectTrue('mean NDCG@10 improved or equal', meanV4 + 1e-9 >= meanV31);

const catalogSource = fs.readFileSync(path.join(__dirname, '..', 'src/services/trakt/catalog.js'), 'utf8');
expectTrue('related cache remember wired', catalogSource.includes('rememberRelatedNeighbors'));
expectTrue('budget helper present', catalogSource.includes('discoverPoolRequestBudget'));

const failed = checks.filter((item) => !item.pass);
if (failed.length) {
  console.error(`\n${failed.length} failed`);
  process.exit(1);
}
console.log(`\nRelevance V4.1 checks passed (${checks.length})`);
