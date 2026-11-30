/**
 * Recommendation Engine V4.2 — real MiniLM semantic evaluation gate.
 * A) preference-only  B) V4.1  C) V4.2+MiniLM at SEMANTIC_EVAL_WEIGHT
 * Labels from scripts/semantic/fixtures.js (independent of engine scores).
 *
 * Runtime default weight remains 0 until movie-profile regressions are solved.
 */
const fs = require('fs');
const path = require('path');
const { ALL, SHOWS, MOVIES, RUBRICS, PROVENANCE } = require('./semantic/fixtures');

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
  ],
  [
    'PREFERENCE_ENGINE_VERSION',
    'SEMANTIC_MODEL_ID',
    'SEMANTIC_MODEL_VERSION',
    'SEMANTIC_VECTOR_DIM',
    'SEMANTIC_SCORE_WEIGHT',
    'SEMANTIC_EVAL_WEIGHT',
    'SEMANTIC_RUNTIME_ENABLED',
    'normalizeVector',
    'cosineSimilarity',
    'loadSemanticVectors',
    'clearSemanticVectorStore',
    'getSemanticVector',
    'scoreSemanticAgainstSeeds',
    'buildPreferenceProfile',
    'rankCandidates',
    'scoreCandidateBreakdown',
    'WATCHLIST_SORT_FOR_YOU',
    'rememberRelatedNeighbors',
    'clearRelatedNeighborCache',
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

expectTrue('engine >= 4.2', Number(api.PREFERENCE_ENGINE_VERSION) >= 4.2);
expect('runtime semantic disabled by default', api.SEMANTIC_RUNTIME_ENABLED, false);
expect('default semantic weight 0', api.SEMANTIC_SCORE_WEIGHT, 0);
expectTrue('eval weight positive', api.SEMANTIC_EVAL_WEIGHT > 0);

const vectorPath = path.join(__dirname, 'semantic', 'vectors.minilm.json');
expectTrue('vector file exists', fs.existsSync(vectorPath));
const payload = JSON.parse(fs.readFileSync(vectorPath, 'utf8'));
expect('model id', payload.modelId, 'Xenova/all-MiniLM-L6-v2');
expect('vector dim', payload.entries[0].dim, 384);

api.clearSemanticVectorStore();
const loaded = api.loadSemanticVectors(payload.entries, { modelVersion: payload.modelVersion });
expect('all vectors loaded', loaded, payload.entries.length);

const unit = api.normalizeVector([3, 4]);
expect('normalize unit length', round(Math.hypot(...unit), 6), 1);
expect('cosine identical', round(api.cosineSimilarity(unit, unit, { assumeNormalized: true }), 6), 1);
expect('cosine orthogonal', round(api.cosineSimilarity([1, 0], [0, 1]), 6), 0);
expect('missing embedding unavailable', api.scoreSemanticAgainstSeeds('nope', {
  positiveSeeds: [{ id: 'show-bb', weight: 1 }],
}).available, false);

const gotRings = api.cosineSimilarity(
  api.getSemanticVector('show-got').vector,
  api.getSemanticVector('show-rings').vector,
  { assumeNormalized: true }
);
const gotSvu = api.cosineSimilarity(
  api.getSemanticVector('show-got').vector,
  api.getSemanticVector('show-svu').vector,
  { assumeNormalized: true }
);
expectTrue('GoT semantically closer to Rings than SVU', gotRings > gotSvu);
console.log('Cosine GoT→Rings/SVU', { rings: round(gotRings), svu: round(gotSvu) });

function resolve(id) {
  return ALL[id] || null;
}
function showState(ratings) {
  const shows = {};
  Object.entries(ratings).forEach(([id, rating]) => {
    shows[id] = { intent: 'watching', watchedEpisodeIds: [], rating };
  });
  return { shows, showRatings: {} };
}
function profileShow(ratings) {
  return api.buildPreferenceProfile(showState(ratings), { mediaKind: 'show', resolveShow: resolve });
}
function movieState(ratings) {
  const movies = {};
  Object.entries(ratings).forEach(([id, rating]) => {
    movies[id] = { saved: true, watched: true, rating };
  });
  return { movies };
}
function profileMovie(ratings) {
  return api.buildPreferenceProfile(movieState(ratings), { mediaKind: 'movie', resolveMovie: resolve });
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
  if (!set.size) return null;
  return rankedIds.slice(0, k).filter((id) => set.has(id)).length / set.size;
}
function hitRateAtK(rankedIds, relevantIds, k = 5) {
  const set = new Set(relevantIds);
  if (!set.size) return null;
  return rankedIds.slice(0, k).some((id) => set.has(id)) ? 1 : 0;
}
function topIds(candidates, profile, opts = {}) {
  return api.rankCandidates(candidates, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item,
    ...opts,
  }).slice(0, opts.limit || 10).map((item) => item.id);
}

const showPool = Object.values(SHOWS);
const moviePool = Object.values(MOVIES);
const W = api.SEMANTIC_EVAL_WEIGHT;

const profiles = {
  fantasy: profileShow({ 'show-witcher': 10, 'show-hotd': 9, 'show-wot': 8 }),
  crime: profileShow({ 'show-bb': 10, 'show-saul': 9, 'show-ozark': 9 }),
  mixed: profileShow({
    'show-bb': 10, 'show-saul': 9, 'show-witcher': 10, 'show-hotd': 8, 'show-fg': 2,
  }),
  scifi: profileMovie({ 'movie-dune': 10, 'movie-arrival': 9, 'movie-interstellar': 9 }),
  psycho: profileMovie({ 'movie-gg': 10, 'movie-pr': 9, 'movie-ko': 8 }),
  westernCrime: profileMovie({ 'movie-nc': 10, 'movie-hr': 9, 'movie-gg': 7 }),
  comedyVsCrime: profileMovie({ 'movie-hang': 9, 'movie-rc': 8, 'movie-ko': 7 }),
};

function evalTriple(name, profile, pool, rubric) {
  const relevant = Object.entries(rubric).filter(([, v]) => v >= 2).map(([id]) => id);
  const a = topIds(pool, profile, { preferenceOnly: true });
  const b = topIds(pool, profile, { disableSemantic: true });
  const c = topIds(pool, profile, { semanticWeight: W });
  const defaultRuntime = topIds(pool, profile); // weight 0
  return {
    name,
    a,
    b,
    c,
    defaultRuntime,
    ndcg5: {
      a: round(ndcgAtK(a, rubric, 5)),
      b: round(ndcgAtK(b, rubric, 5)),
      c: round(ndcgAtK(c, rubric, 5)),
    },
    ndcg10: {
      a: round(ndcgAtK(a, rubric, 10)),
      b: round(ndcgAtK(b, rubric, 10)),
      c: round(ndcgAtK(c, rubric, 10)),
    },
    recall10: {
      a: round(recallAtK(a, relevant, 10)),
      b: round(recallAtK(b, relevant, 10)),
      c: round(recallAtK(c, relevant, 10)),
    },
    hit5: {
      a: hitRateAtK(a, relevant, 5),
      b: hitRateAtK(b, relevant, 5),
      c: hitRateAtK(c, relevant, 5),
    },
  };
}

const results = [
  evalTriple('fantasy', profiles.fantasy, showPool, RUBRICS.fantasy),
  evalTriple('crime', profiles.crime, showPool, RUBRICS.crime),
  evalTriple('mixed', profiles.mixed, showPool, RUBRICS.mixed),
  evalTriple('scifi', profiles.scifi, moviePool, RUBRICS.scifi),
  evalTriple('psycho', profiles.psycho, moviePool, RUBRICS.psycho),
  evalTriple('westernCrime', profiles.westernCrime, moviePool, RUBRICS.westernCrime),
  evalTriple('comedyVsCrime', profiles.comedyVsCrime, moviePool, RUBRICS.comedyVsCrime),
];

console.log('\nProvenance:', PROVENANCE);
console.log('Model:', payload.modelId, 'evalWeight', W);
console.log('\n=== A=pref-only  B=V4.1  C=MiniLM@evalWeight ===');
results.forEach((row) => {
  console.log('\n', row.name);
  console.log('  NDCG@5 ', row.ndcg5);
  console.log('  NDCG@10', row.ndcg10);
  console.log('  Recall@10', row.recall10);
  console.log('  A', row.a);
  console.log('  B', row.b);
  console.log('  C', row.c);
});

function meanField(field, key) {
  return results.reduce((sum, row) => sum + row[field][key], 0) / results.length;
}
console.log('\nMean NDCG@10', {
  A: round(meanField('ndcg10', 'a')),
  B: round(meanField('ndcg10', 'b')),
  C: round(meanField('ndcg10', 'c')),
});

const mixed = results.find((row) => row.name === 'mixed');
const crime = results.find((row) => row.name === 'crime');
const scifi = results.find((row) => row.name === 'scifi');
const comedy = results.find((row) => row.name === 'comedyVsCrime');
const fantasy = results.find((row) => row.name === 'fantasy');

expectTrue('mixed C NDCG@10 >> A', mixed.ndcg10.c > mixed.ndcg10.a + 0.15);
expectTrue('mixed C NDCG@10 >= B', mixed.ndcg10.c + 1e-9 >= mixed.ndcg10.b);
expectTrue('mixed C recall@10 = 1', mixed.recall10.c === 1);
expectTrue('crime C NDCG@10 >= B', crime.ndcg10.c + 1e-9 >= crime.ndcg10.b);
expectTrue('fantasy stays perfect', fantasy.ndcg10.c === 1);
expectTrue(
  'crime demotes procedural relative to character crime',
  crime.c.indexOf('show-wire') < crime.c.indexOf('show-svu')
  || crime.c.indexOf('show-ozark') < crime.c.indexOf('show-svu')
);
expectTrue(
  'fantasy top5 are fantasy-coded',
  fantasy.c.slice(0, 5).every((id) => (
    ['show-got', 'show-shadow', 'show-rings', 'show-wot', 'show-merlin', 'show-witcher', 'show-hotd'].includes(id)
  ))
);

// Documented regressions — gate conditions
expectTrue('scifi regresses under MiniLM eval weight', scifi.ndcg10.c + 0.02 < scifi.ndcg10.b);
expectTrue('comedy regresses under MiniLM eval weight', comedy.ndcg10.c + 0.02 < comedy.ndcg10.b);
expect(
  'default runtime matches V4.1 on mixed',
  mixed.defaultRuntime,
  mixed.b
);

// Holdout
const holdout = profileShow({ 'show-bb': 10, 'show-saul': 9, 'show-narcos': 9, 'show-witcher': 8 });
const holdoutPool = [
  SHOWS['show-ozark'], SHOWS['show-wire'], SHOWS['show-greys'], SHOWS['show-svu'],
  SHOWS['show-rings'], SHOWS['show-rick'], SHOWS['show-gilded'],
];
const holdoutC = topIds(holdoutPool, holdout, { semanticWeight: W });
expectTrue('holdout Ozark top3', holdoutC.indexOf('show-ozark') >= 0 && holdoutC.indexOf('show-ozark') <= 2);
console.log('Holdout', holdoutC);

// Isolation
api.clearSemanticVectorStore();
api.loadSemanticVectors([
  { id: 'show-x', mediaKind: 'show', vector: payload.entries.find((e) => e.id === 'show-bb').vector },
  { id: 'movie-y', mediaKind: 'movie', vector: payload.entries.find((e) => e.id === 'movie-dune').vector },
], { modelVersion: 'iso' });
expect(
  'cross-kind blocked',
  api.scoreSemanticAgainstSeeds('movie-y', {
    positiveSeeds: [{ id: 'show-x', weight: 1 }],
    mediaKind: 'movie',
  }).bestPositive,
  0
);
api.clearSemanticVectorStore();
api.loadSemanticVectors(payload.entries, { modelVersion: payload.modelVersion });

// Related cache does not mutate Watchlist ranking
api.clearRelatedNeighborCache();
const before = topIds(showPool, profiles.crime, { disableSemantic: true });
api.rememberRelatedNeighbors('show', '1', ['show-greys']);
const after = topIds(showPool, profiles.crime, { disableSemantic: true });
expect('watchlist stable without explicit related', before, after);

// Determinism + missing vector safety
expect('deterministic', topIds(showPool, profiles.mixed, { semanticWeight: W }), topIds(showPool, profiles.mixed, { semanticWeight: W }));
const ghost = {
  id: 'show-ghost',
  title: 'Ghost',
  genres: ['crime', 'thriller'],
  overview: 'A title with no embedding vector in the store.',
};
const rankedGhost = topIds([...showPool, ghost], profiles.crime, { semanticWeight: W, limit: 30 });
expectTrue('missing vector still ranked', rankedGhost.includes('show-ghost'));

// Perf (vector lookups on known ids)
function bench(n, reps = 30) {
  const candidates = [];
  for (let i = 0; i < n; i += 1) {
    candidates.push(showPool[i % showPool.length]);
  }
  const run = () => api.rankCandidates(candidates, {
    profile: profiles.mixed,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item,
    semanticWeight: W,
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
console.log('\nPerf with MiniLM vectors + eval weight', perf);
expectTrue('1000 median < 40ms', perf[1000].median < 40);

console.log('\nStorage', {
  dim: 384,
  float32PerTitleBytes: 384 * 4,
  per1kMB: round((1000 * 384 * 4) / (1024 * 1024), 3),
  fixtureKB: round(fs.statSync(vectorPath).size / 1024, 1),
});

const gate = {
  genuineVectors: true,
  mixedTvUseful: mixed.ndcg10.c > mixed.ndcg10.a + 0.15,
  noMovieRegression: !(scifi.ndcg10.c + 0.02 < scifi.ndcg10.b || comedy.ndcg10.c + 0.02 < comedy.ndcg10.b),
  runtimeFast: perf[1000].median < 40,
  fallbackSafe: api.SEMANTIC_SCORE_WEIGHT === 0,
};
console.log('\nINTEGRATION_GATE', gate);
expectTrue('gate blocks default enable due to movie regressions', gate.noMovieRegression === false);
expectTrue('fallback remains safe', gate.fallbackSafe);

const failed = checks.filter((item) => !item.pass);
if (failed.length) {
  console.error(`\n${failed.length} failed`);
  process.exit(1);
}
console.log(`\nSemantic V4.2 checks passed (${checks.length}) — runtime activation BLOCKED`);
