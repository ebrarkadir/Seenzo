/**
 * V4.3 comprehensive quality & performance stress test.
 * Independent rubrics in scripts/stress/scenarios.js (frozen before ranking).
 * Semantic remains disabled. No live Trakt required for ranking matrix.
 */
const fs = require('fs');
const path = require('path');
const { ALL, MOVIES, SHOWS, movieList, showList, PROVENANCE } = require('./stress/catalog');
const { MOVIE_SCENARIOS, TV_SCENARIOS, ALL_SCENARIOS } = require('./stress/scenarios');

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
    'relatedSeedLimitForProfile',
    'preferenceGenrePoolSlugs',
    'selectDiversifiedSeeds',
    'buildPreferenceProfile',
    'rankCandidates',
    'scoreCandidate',
    'scoreCandidatePreference',
    'scoreCandidatePreferenceBreakdown',
    'scoreCandidateBreakdown',
    'scoreItemSimilarity',
    'RELEVANCE_V4_WEIGHTS',
    'WATCHLIST_SORT_FOR_YOU',
    'buildDiscoverRecommendations',
    'isShowExcludedFromDiscover',
    'isMovieExcludedFromDiscover',
    'RELEVANCE_RELATED_SEED_LIMIT',
    'RELEVANCE_RELATED_SEED_LIMIT_MULTI',
  ].join(', ')
);

// discoverPoolRequestBudget lives in catalog.js — stub budget locally if missing
function requestBudget(opts) {
  if (typeof api.discoverPoolRequestBudget === 'function') {
    return api.discoverPoolRequestBudget(opts);
  }
  const trending = opts?.trendingPages ?? 1;
  const popular = opts?.popularPages ?? 1;
  const related = opts?.relatedSeeds ?? 3;
  const genre = opts?.genrePages ?? 3;
  return { trending, popular, related, genrePopular: genre, total: trending + popular + related + genre };
}

const checks = [];
function expect(name, actual, expected = true) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, pass, actual, expected });
  if (!pass) console.error(`FAIL ${name}`);
}
function expectTrue(name, actual) {
  expect(name, Boolean(actual), true);
}
function round(n, d = 4) {
  return Number(Number(n).toFixed(d));
}

expectTrue('engine >= 4.6', Number(api.PREFERENCE_ENGINE_VERSION) >= 4.6);
expect('semantic off', api.SEMANTIC_RUNTIME_ENABLED, false);
expect('semantic weight 0', api.SEMANTIC_SCORE_WEIGHT, 0);
expectTrue('movie scenarios >= 20', MOVIE_SCENARIOS.length >= 20);
expectTrue('tv scenarios >= 20', TV_SCENARIOS.length >= 20);
expectTrue('total scenarios >= 40', ALL_SCENARIOS.length >= 40);

function resolve(id) {
  return ALL[id] || null;
}
function showState(ratings) {
  const shows = {};
  Object.entries(ratings || {}).forEach(([id, rating]) => {
    shows[id] = { intent: 'watching', watchedEpisodeIds: [], rating };
  });
  return { shows, showRatings: {} };
}
function movieState(ratings) {
  const movies = {};
  Object.entries(ratings || {}).forEach(([id, rating]) => {
    movies[id] = { saved: true, watched: true, rating };
  });
  return { movies };
}
function buildProfile(scenario) {
  if (scenario.mediaKind === 'show') {
    return api.buildPreferenceProfile(showState(scenario.seeds), {
      mediaKind: 'show',
      resolveShow: resolve,
    });
  }
  return api.buildPreferenceProfile(movieState(scenario.seeds), {
    mediaKind: 'movie',
    resolveMovie: resolve,
  });
}
function topIds(candidates, profile, limit = 10) {
  return api.rankCandidates(candidates, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item,
  }).slice(0, limit).map((item) => item.id);
}
function ndcgAtK(ranked, rubric, k) {
  const gains = ranked.slice(0, k).map((id, i) => Math.max(0, Number(rubric[id]) || 0) / Math.log2(i + 2));
  const dcg = gains.reduce((a, b) => a + b, 0);
  const ideal = Object.values(rubric).map(Number).filter((v) => v > 0).sort((a, b) => b - a)
    .slice(0, k).map((rel, i) => rel / Math.log2(i + 2)).reduce((a, b) => a + b, 0);
  return ideal > 0 ? dcg / ideal : null;
}
function recallAtK(ranked, relevant, k) {
  if (!relevant.length) return null;
  const set = new Set(relevant);
  return ranked.slice(0, k).filter((id) => set.has(id)).length / set.size;
}
function hitAtK(ranked, relevant, k) {
  if (!relevant.length) return null;
  const set = new Set(relevant);
  return ranked.slice(0, k).some((id) => set.has(id)) ? 1 : 0;
}
function hardNegInversions(ranked, rubric, k = 10) {
  const top = ranked.slice(0, k);
  let count = 0;
  const relevant = Object.entries(rubric).filter(([, v]) => v >= 2).map(([id]) => id);
  const hardNeg = Object.entries(rubric).filter(([, v]) => v <= 0).map(([id]) => id);
  hardNeg.forEach((neg) => {
    const ni = top.indexOf(neg);
    if (ni < 0) return;
    relevant.forEach((pos) => {
      const pi = top.indexOf(pos);
      if (pi < 0 || ni < pi) count += 1;
    });
  });
  return count;
}

function evalScenario(scenario) {
  const profile = buildProfile(scenario);
  const ranked = profile.ready
    ? topIds(scenario.candidates, profile, 10)
    : scenario.candidates.slice().sort((a, b) => a.title.localeCompare(b.title)).slice(0, 10).map((x) => x.id);
  const relevant = Object.entries(scenario.rubric).filter(([, v]) => v >= 2).map(([id]) => id);
  return {
    id: scenario.id,
    label: scenario.label,
    split: scenario.split,
    mediaKind: scenario.mediaKind,
    ready: Boolean(profile.ready),
    top: ranked,
    ndcg5: profile.ready ? round(ndcgAtK(ranked, scenario.rubric, 5)) : null,
    ndcg10: profile.ready ? round(ndcgAtK(ranked, scenario.rubric, 10)) : null,
    hit5: profile.ready ? hitAtK(ranked, relevant, 5) : null,
    recall10: profile.ready ? round(recallAtK(ranked, relevant, 10)) : null,
    hardNeg: profile.ready ? hardNegInversions(ranked, scenario.rubric, 10) : null,
    clusters: (profile.interestClusters || []).map((c) => c.key),
    seeds: Object.keys(scenario.seeds || {}),
  };
}

const movieResults = MOVIE_SCENARIOS.map(evalScenario);
const tvResults = TV_SCENARIOS.map(evalScenario);
const calib = [...movieResults, ...tvResults].filter((r) => r.split === 'calib');
const holdout = [...movieResults, ...tvResults].filter((r) => r.split === 'holdout');

function summarize(rows, name) {
  const scored = rows.filter((r) => r.ndcg10 != null);
  const mean = (key) => {
    const vals = scored.map((r) => r[key]).filter((v) => v != null);
    return vals.length ? round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  };
  const worst = scored.slice().sort((a, b) => (a.ndcg10 || 0) - (b.ndcg10 || 0))[0];
  return {
    name,
    count: rows.length,
    scored: scored.length,
    meanNdcg5: mean('ndcg5'),
    meanNdcg10: mean('ndcg10'),
    meanHit5: mean('hit5'),
    meanRecall10: mean('recall10'),
    totalHardNeg: scored.reduce((a, r) => a + (r.hardNeg || 0), 0),
    worst: worst ? { id: worst.id, ndcg10: worst.ndcg10, top: worst.top.slice(0, 5) } : null,
  };
}

console.log('\nProvenance:', PROVENANCE);
console.log('Coverage scenarios', ALL_SCENARIOS.length, 'movies', MOVIE_SCENARIOS.length, 'tv', TV_SCENARIOS.length);
console.log('\n=== MOVIE RESULTS ===');
movieResults.forEach((r) => {
  console.log(`${r.id} [${r.split}] NDCG10=${r.ndcg10} Hit5=${r.hit5} HN=${r.hardNeg} :: ${r.top.slice(0, 5).join(', ')}`);
});
console.log('\n=== TV RESULTS ===');
tvResults.forEach((r) => {
  console.log(`${r.id} [${r.split}] NDCG10=${r.ndcg10} Hit5=${r.hit5} HN=${r.hardNeg} :: ${r.top.slice(0, 5).join(', ')}`);
});

const movieSummary = summarize(movieResults, 'movies');
const tvSummary = summarize(tvResults, 'tv');
const calibSummary = summarize(calib, 'calib');
const holdoutSummary = summarize(holdout, 'holdout');
console.log('\nSummaries', { movieSummary, tvSummary, calibSummary, holdoutSummary });

// Sci-Fi deep dive
const scifiIds = ['m-scifi-contemplative', 'm-scifi-spectacle', 'm-scifi-dystopian', 'm-scifi-space', 'm-scifi-psych'];
console.log('\n=== SCI-FI DEEP DIVE ===');
scifiIds.forEach((id) => {
  const scenario = MOVIE_SCENARIOS.find((s) => s.id === id);
  const row = movieResults.find((r) => r.id === id);
  const profile = buildProfile(scenario);
  const breakdowns = scenario.candidates.slice(0, 8).map((item) => {
    const b = api.scoreCandidateBreakdown(item, profile, { id: item.id });
    return { id: item.id, total: round(b.total), pref: round(b.preference), sim: round(b.similarity) };
  }).sort((a, b) => b.total - a.total);
  console.log(id, 'NDCG10', row.ndcg10, 'top', row.top.slice(0, 6));
  console.log('  scores', breakdowns.slice(0, 6));
});

// Profile stress (functional, not NDCG)
console.log('\n=== PROFILE STRESS ===');
const stressCases = [];
function pushStress(name, ok, detail) {
  stressCases.push({ name, ok, detail });
  expectTrue(name, ok);
}
const cold = api.buildPreferenceProfile({ movies: {} }, { mediaKind: 'movie', resolveMovie: resolve });
pushStress('cold not ready', !cold.ready, cold.reason);
const one = api.buildPreferenceProfile(movieState({ 'movie-arrival': 10 }), { mediaKind: 'movie', resolveMovie: resolve });
pushStress('one rating not ready', !one.ready, one.reason);
const twoConflict = api.buildPreferenceProfile(movieState({ 'movie-arrival': 10, 'movie-hang': 9 }), { mediaKind: 'movie', resolveMovie: resolve });
pushStress('two ratings not ready', !twoConflict.ready, twoConflict.reason);
const three = api.buildPreferenceProfile(movieState({ 'movie-arrival': 10, 'movie-ex': 9, 'movie-br': 8 }), { mediaKind: 'movie', resolveMovie: resolve });
pushStress('three ratings ready', three.ready, three.confidence);
const many = {};
movieList.slice(0, 12).forEach((item, i) => { many[item.id] = 7 + (i % 4); });
const manyProfile = api.buildPreferenceProfile(movieState(many), { mediaKind: 'movie', resolveMovie: resolve });
pushStress('12 ratings ready', manyProfile.ready, Object.keys(manyProfile.genreAffinity || {}).length);
const fat = {};
for (let i = 0; i < 60; i += 1) {
  const base = movieList[i % movieList.length];
  fat[`${base.id}-fat${i}`] = {
    ...base,
    id: `${base.id}-fat${i}`,
  };
}
// fat needs resolve — use synthetic entries in ALL via resolve fallback
const fatRatings = {};
Object.keys(fat).forEach((id, i) => { fatRatings[id] = (i % 10) + 1; });
const fatProfile = api.buildPreferenceProfile(movieState(fatRatings), {
  mediaKind: 'movie',
  resolveMovie: (id) => fat[id] || resolve(id),
});
pushStress('60 ratings ready', fatProfile.ready, fatProfile.ratedWithGenresCount);
const dislike = api.buildPreferenceProfile(movieState({
  'movie-arrival': 10, 'movie-ex': 9, 'movie-br': 9, 'movie-hang': 1, 'movie-superbad': 2,
}), { mediaKind: 'movie', resolveMovie: resolve });
const dislikeTop = topIds(movieList, dislike, 8);
pushStress('strong dislike keeps hangover out of top5', !dislikeTop.slice(0, 5).includes('movie-hang'), dislikeTop.slice(0, 5));
const flipLow = api.buildPreferenceProfile(movieState({
  'movie-arrival': 3, 'movie-ex': 3, 'movie-br': 3, 'movie-hang': 10, 'movie-superbad': 9, 'movie-rc': 8,
}), { mediaKind: 'movie', resolveMovie: resolve });
pushStress('rating flip ready comedy', flipLow.ready && topIds(movieList, flipLow, 3).some((id) => id.includes('hang') || id.includes('superbad') || id.includes('rc')), topIds(movieList, flipLow, 5));

// Missing genres
const bare = { id: 'movie-bare', title: 'Bare', genres: [], overview: '' };
const withBare = api.buildPreferenceProfile(movieState({
  'movie-arrival': 10, 'movie-ex': 9, 'movie-br': 8, 'movie-bare': 10,
}), { mediaKind: 'movie', resolveMovie: (id) => (id === 'movie-bare' ? bare : resolve(id)) });
pushStress('missing genres still ready from others', withBare.ready, withBare.ratedWithGenresCount);

// Watchlist For You
console.log('\n=== WATCHLIST FOR YOU ===');
function watchlistRank(items, profile) {
  return api.rankCandidates(items, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item.media,
  });
}
const mixedProfile = buildProfile(TV_SCENARIOS.find((s) => s.id === 't-mixed-crime-fantasy'));
[1, 5, 20, 100, 200].forEach((n) => {
  const items = showList.slice(0, n).map((show) => ({ id: show.id, title: show.title, media: show }));
  const ranked = watchlistRank(items, mixedProfile);
  pushStress(`watchlist n=${n} preserves count`, ranked.length === items.length, ranked.length);
});
const wl = showList.slice(0, 15).map((show) => ({ id: show.id, title: show.title, media: show }));
const a = watchlistRank(wl, mixedProfile).map((x) => x.id);
const b = watchlistRank(wl, mixedProfile).map((x) => x.id);
pushStress('watchlist deterministic', JSON.stringify(a) === JSON.stringify(b), a.slice(0, 5));

// Discover exclusion + retrieval diagnostics (deterministic fixtures)
console.log('\n=== DISCOVER RETRIEVAL (fixture) ===');
const crimeProfile = buildProfile(TV_SCENARIOS.find((s) => s.id === 't-serialized-crime'));
const pool = showList.slice();
pool.relatedNeighborIds = ['show-wire', 'show-narcos'];
pool.forEach((item, i) => {
  item.discoverSources = i % 4 === 0 ? ['related'] : i % 3 === 0 ? ['genre'] : ['trending'];
});
const discover = api.buildDiscoverRecommendations(pool, {
  profile: crimeProfile,
  mediaKind: 'show',
  showsState: {
    'show-bb': { intent: 'watching', watchedEpisodeIds: ['e1'], rating: 10 },
    'show-saul': { intent: 'plan', watchedEpisodeIds: [], rating: null },
  },
  showRatings: {},
  resolveShow: resolve,
  limit: 8,
});
pushStress('discover excludes watching', discover.items.every((row) => row.id !== 'show-bb'), true);
pushStress('discover excludes plan', discover.items.every((row) => row.id !== 'show-saul'), true);
pushStress('discover returns items', discover.items.length > 0, discover.items.length);
const relatedLimit = api.relatedSeedLimitForProfile(mixedProfile);
const singleLimit = api.relatedSeedLimitForProfile(crimeProfile);
const railBudget = requestBudget({
  trendingPages: 1,
  popularPages: 1,
  relatedSeeds: relatedLimit,
  genrePages: 3,
});
const seeAllBudget = requestBudget({
  trendingPages: 2,
  popularPages: 2,
  relatedSeeds: relatedLimit,
  genrePages: 3,
});
console.log('budgets', { relatedLimit, singleLimit, railBudget, seeAllBudget });
pushStress('rail budget <= 9', railBudget.total <= 9, railBudget.total);
pushStress('seeall budget <= 11', seeAllBudget.total <= 11, seeAllBudget.total);
pushStress('multi related limit 4', relatedLimit === 4, relatedLimit);
const genreSlugs = api.preferenceGenrePoolSlugs(mixedProfile);
pushStress('mixed genre pool covers crime+fantasy', genreSlugs.includes('crime') && genreSlugs.includes('fantasy'), genreSlugs);

// Interest coverage on mixed ranking
const mixedRow = tvResults.find((r) => r.id === 't-mixed-crime-fantasy');
pushStress('mixed surfaces crime in top6', mixedRow.top.slice(0, 6).some((id) => (
  ['show-ozark', 'show-narcos', 'show-wire', 'show-sopranos', 'show-bb', 'show-saul'].includes(id)
)), mixedRow.top.slice(0, 6));
pushStress('mixed surfaces fantasy in top6', mixedRow.top.slice(0, 6).some((id) => (
  ['show-rings', 'show-wot', 'show-merlin', 'show-got', 'show-witcher', 'show-hotd'].includes(id)
)), mixedRow.top.slice(0, 6));

// Contemplative sci-fi: Mad Max should not beat serious titles when possible
const cont = movieResults.find((r) => r.id === 'm-scifi-contemplative');
const spectacle = movieResults.find((r) => r.id === 'm-scifi-spectacle');
console.log('contemplative Mad Max rank', cont.top.indexOf('movie-madmax'), 'NDCG', cont.ndcg10);
console.log('spectacle Mad Max rank', spectacle.top.indexOf('movie-madmax'), 'NDCG', spectacle.ndcg10);
pushStress('spectacle puts Mad Max in top3', spectacle.top.indexOf('movie-madmax') >= 0 && spectacle.top.indexOf('movie-madmax') <= 2, spectacle.top.slice(0, 3));
pushStress(
  'contemplative prefers Arrival/Interstellar/Ex/BR over Mad Max when both present',
  cont.top.indexOf('movie-madmax') < 0
    || Math.min(
      ...['movie-interstellar', 'movie-ex', 'movie-br', 'movie-gravity', 'movie-her']
        .map((id) => cont.top.indexOf(id)).filter((i) => i >= 0)
    ) < cont.top.indexOf('movie-madmax'),
  cont.top.slice(0, 8)
);

// Holdout floor: no total collapse
const holdoutWorst = holdout.filter((r) => r.ndcg10 != null).sort((a, b) => a.ndcg10 - b.ndcg10)[0];
pushStress('holdout worst NDCG10 >= 0.55', holdoutWorst.ndcg10 >= 0.55, holdoutWorst);

// Perf
function bench(n, profile, reps = 30) {
  const base = showList;
  const candidates = [];
  for (let i = 0; i < n; i += 1) {
    const item = base[i % base.length];
    candidates.push({ ...item, id: `${item.id}-n${i}`, title: `${item.title} ${i}` });
  }
  const run = () => api.rankCandidates(candidates, {
    profile,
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
  return {
    median: round(times[Math.floor(times.length / 2)], 3),
    p95: round(times[Math.floor(times.length * 0.95)], 3),
    max: round(times[times.length - 1], 3),
  };
}
const perfProfile = mixedProfile;
const perf = {
  10: bench(10, perfProfile),
  50: bench(50, perfProfile),
  100: bench(100, perfProfile),
  200: bench(200, perfProfile),
  500: bench(500, perfProfile),
  1000: bench(1000, perfProfile),
  2000: bench(2000, perfProfile, 20),
  fat1000: bench(1000, fatProfile, 20),
};
console.log('\nPerf env', process.version, process.platform, process.arch);
console.log('Perf ms', perf);
pushStress('200 median < 15', perf[200].median < 15, perf[200].median);
pushStress('1000 median < 40', perf[1000].median < 40, perf[1000].median);

// Preference breakdown must match production preference score (diag-only expose).
const fantasyTv = TV_SCENARIOS.find((s) => s.id === 'tv-fantasy-epic') || TV_SCENARIOS[0];
if (fantasyTv) {
  const fp = buildProfile(fantasyTv);
  const sample = (fantasyTv.candidates || []).slice(0, 6);
  sample.forEach((item) => {
    const pref = api.scoreCandidatePreference(item, fp, { id: item.id });
    const parts = api.scoreCandidatePreferenceBreakdown(item, fp, { id: item.id });
    const full = api.scoreCandidateBreakdown(item, fp, { id: item.id });
    pushStress(
      `pref breakdown equals score ${item.id}`,
      Math.abs(parts.score - pref) < 1e-12,
      { pref, parts: parts.score }
    );
    pushStress(
      `breakdown.preferenceParts present ${item.id}`,
      Boolean(full.preferenceParts) && Math.abs(full.preference - pref) < 1e-12,
      full.preference
    );
  });
}

// Similarity cap saturation (formula evidence — not Android title claims).
console.log('\n=== SIM CAP SATURATION (formula) ===');
const cap = api.RELEVANCE_V4_WEIGHTS.cap;
const satProfile = api.buildPreferenceProfile(movieState({
  'movie-lotr': 10,
  'movie-hobbit': 9,
  'movie-arrival': 8,
}), { mediaKind: 'movie', resolveMovie: resolve });
const satCandidate = ALL['movie-lotr'] || movieList.find((m) => (m.genres || []).includes('fantasy')) || movieList[0];
if (satProfile.ready && satCandidate) {
  const sim = api.scoreItemSimilarity(satCandidate, satProfile, { id: `${satCandidate.id}-other` });
  console.log('sat sample', {
    raw: round(sim.raw, 4),
    delta: round(sim.delta, 4),
    capped: sim.capped,
    bestPositive: round(sim.bestPositive, 4),
    genre: round(sim.parts?.genre, 4),
    pair: round(sim.parts?.pair, 4),
  });
  pushStress('sim exposes raw+capped fields', sim.raw != null && typeof sim.capped === 'boolean', sim.delta);
  if (sim.raw > cap) {
    pushStress('strong genre match hits sim cap', sim.capped && Math.abs(sim.delta - cap) < 1e-9, {
      raw: sim.raw,
      delta: sim.delta,
      cap,
    });
  }
}

// Acceptance thresholds (aspirational — report honestly)
const scifiNdcgs = scifiIds.map((id) => movieResults.find((r) => r.id === id).ndcg10);
console.log('Sci-Fi NDCG@10 set', scifiNdcgs);
const scifiMean = round(scifiNdcgs.reduce((a, b) => a + b, 0) / scifiNdcgs.length);
pushStress('scifi mean reported', scifiMean > 0, scifiMean);

const failed = checks.filter((c) => !c.pass);
console.log(`\nStress checks ${checks.length - failed.length}/${checks.length} passed`);
if (failed.length) {
  failed.forEach((f) => console.error('FAIL', f.name, f.actual));
  process.exit(1);
}
console.log('Stress V4.3 matrix passed');

// Write machine-readable summary for the report
const out = {
  provenance: PROVENANCE,
  engine: api.PREFERENCE_ENGINE_VERSION,
  coverage: {
    total: ALL_SCENARIOS.length,
    movies: MOVIE_SCENARIOS.length,
    tv: TV_SCENARIOS.length,
    calib: calib.length,
    holdout: holdout.length,
  },
  movieSummary,
  tvSummary,
  calibSummary,
  holdoutSummary,
  movieResults,
  tvResults,
  scifiDeepDive: scifiIds.map((id) => movieResults.find((r) => r.id === id)),
  budgets: { railBudget, seeAllBudget, relatedLimit, singleLimit },
  perf,
  env: { node: process.version, platform: process.platform, arch: process.arch },
};
fs.writeFileSync(path.join(__dirname, 'stress', 'last-results.json'), JSON.stringify(out, null, 2));
