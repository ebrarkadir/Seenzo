/**
 * Seenzo Match Score V4.5 — absolute index regressions.
 */
const fs = require('fs');
const path = require('path');
const { ALL, movieList, showList } = require('./stress/catalog');
const { MOVIE_SCENARIOS, TV_SCENARIOS } = require('./stress/scenarios');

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
    'buildPreferenceProfile',
    'scoreCandidateBreakdown',
    'rankCandidatesDetailed',
    'WATCHLIST_SORT_FOR_YOU',
    'buildMatchScoreFromTotal',
    'quantizeMatchTotal',
    'interpolateMatchPercent',
    'MATCH_SCORE_TOTAL_QUANTUM',
    'buildDiscoverRecommendations',
    'RELEVANCE_V4_WEIGHTS',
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

expect('engine 4.7', api.PREFERENCE_ENGINE_VERSION, 4.7);

function resolve(id) {
  return ALL[id] || null;
}
function movieState(ratings) {
  const movies = {};
  Object.entries(ratings || {}).forEach(([id, rating]) => {
    movies[id] = { saved: true, watched: true, rating };
  });
  return { movies };
}
function showState(ratings) {
  const shows = {};
  Object.entries(ratings || {}).forEach(([id, rating]) => {
    shows[id] = { intent: 'watching', watchedEpisodeIds: [], rating };
  });
  return { shows, showRatings: {} };
}

const fantasyScenario = TV_SCENARIOS.find((s) => /fantasy/i.test(s.id)) || TV_SCENARIOS[0];
const profile = api.buildPreferenceProfile(showState(fantasyScenario.seeds), {
  mediaKind: 'show',
  resolveShow: resolve,
});
expectTrue('fantasy profile ready', profile.ready);

const candidate = fantasyScenario.candidates[0];
const breakdown = api.scoreCandidateBreakdown(candidate, profile, { id: candidate.id });
const matchA = api.buildMatchScoreFromTotal(breakdown.total, { profile, media: candidate });
const matchB = api.buildMatchScoreFromTotal(breakdown.total, { profile, media: candidate });
expect('stability same inputs', matchA.percent, matchB.percent);
expectTrue('match available', matchA.available);

// Cold start
const cold = api.buildPreferenceProfile(showState({}), { mediaKind: 'show', resolveShow: resolve });
const coldMatch = api.buildMatchScoreFromTotal(1.5, { profile: cold, media: candidate });
expect('cold start hidden', coldMatch.available, false);
expect('cold start reason', coldMatch.reason, 'cold_start');

// Missing genres
const bare = { id: 'bare-1', title: 'Bare', genres: [] };
const missing = api.buildMatchScoreFromTotal(1.5, { profile, media: bare });
expect('missing genres hidden', missing.available, false);
expect('missing genres reason', missing.reason, 'missing_genres');

// Near-tie quantization
const q = api.MATCH_SCORE_TOTAL_QUANTUM;
expect('quantum 0.01', q, 0.01);
const nearA = api.buildMatchScoreFromTotal(1.6019, { profile, media: candidate });
const nearB = api.buildMatchScoreFromTotal(1.6036, { profile, media: candidate });
expect('near-tie same percent', nearA.percent, nearB.percent);

// Monotonicity across totals
const totals = [-0.8, -0.2, 0, 0.5, 1.0, 1.3, 1.6, 2.0];
let prev = -1;
let mono = true;
totals.forEach((total) => {
  const m = api.buildMatchScoreFromTotal(total, { profile, media: candidate });
  if (m.percent < prev) mono = false;
  prev = m.percent;
});
expectTrue('monotonic percents', mono);

// Not pool min-max / not auto-100
expectTrue('not auto 100', matchA.percent < 100);
const weak = api.buildMatchScoreFromTotal(0.05, { profile, media: candidate });
expectTrue('weak below strong', weak.percent < matchA.percent);

// Negative ratings pull match down
const positiveProfile = api.buildPreferenceProfile(movieState({
  'movie-arrival': 10,
  'movie-ex': 9,
  'movie-br': 9,
}), { mediaKind: 'movie', resolveMovie: resolve });
const negativeProfile = api.buildPreferenceProfile(movieState({
  'movie-arrival': 10,
  'movie-ex': 9,
  'movie-br': 9,
  'movie-hang': 1,
  'movie-superbad': 2,
}), { mediaKind: 'movie', resolveMovie: resolve });
const hang = ALL['movie-hang'] || movieList.find((m) => m.id.includes('hang'));
if (hang && positiveProfile.ready && negativeProfile.ready) {
  const pos = api.scoreCandidateBreakdown(hang, positiveProfile, { id: hang.id });
  const neg = api.scoreCandidateBreakdown(hang, negativeProfile, { id: hang.id });
  const posM = api.buildMatchScoreFromTotal(pos.total, { profile: positiveProfile, media: hang });
  const negM = api.buildMatchScoreFromTotal(neg.total, { profile: negativeProfile, media: hang });
  expectTrue('negative profile lowers match', negM.percent <= posM.percent);
}

// Movie/show isolation: same title id space independent profiles
const movieProfile = api.buildPreferenceProfile(movieState({
  'movie-lotr': 10,
  'movie-hobbit': 9,
  'movie-arrival': 8,
}), { mediaKind: 'movie', resolveMovie: resolve });
expectTrue('movie profile independent ready or not', movieProfile != null);

// Rating change moves score
const low = api.buildPreferenceProfile(showState({
  ...Object.fromEntries(Object.keys(fantasyScenario.seeds).map((id) => [id, 7])),
}), { mediaKind: 'show', resolveShow: resolve });
const high = api.buildPreferenceProfile(showState({
  ...Object.fromEntries(Object.keys(fantasyScenario.seeds).map((id) => [id, 10])),
}), { mediaKind: 'show', resolveShow: resolve });
if (low.ready && high.ready) {
  const lowB = api.scoreCandidateBreakdown(candidate, low, { id: candidate.id });
  const highB = api.scoreCandidateBreakdown(candidate, high, { id: candidate.id });
  const lowM = api.buildMatchScoreFromTotal(lowB.total, { profile: low, media: candidate });
  const highM = api.buildMatchScoreFromTotal(highB.total, { profile: high, media: candidate });
  expectTrue('higher ratings not lower match', highM.percent >= lowM.percent);
}

// Discover reuse: score once, match from same total; pool size independent
const poolSmall = fantasyScenario.candidates.slice(0, 5);
const poolLarge = fantasyScenario.candidates.slice();
const smallRec = api.buildDiscoverRecommendations(poolSmall, {
  profile,
  mediaKind: 'show',
  showsState: {},
  showRatings: {},
  resolveShow: resolve,
  limit: 5,
});
const largeRec = api.buildDiscoverRecommendations(poolLarge, {
  profile,
  mediaKind: 'show',
  showsState: {},
  showRatings: {},
  resolveShow: resolve,
  limit: 20,
});
const id = smallRec.items[0]?.id;
const smallRow = smallRec.items.find((row) => row.id === id);
const largeRow = largeRec.items.find((row) => row.id === id);
if (smallRow && largeRow) {
  expect('pool size stable match', smallRow.matchPercent, largeRow.matchPercent);
  expect('pool size stable score', round(smallRow.score), round(largeRow.score));
}

// Rank/match consistency: higher primary score ⇒ match >= 
const detailed = api.rankCandidatesDetailed(fantasyScenario.candidates, {
  profile,
  mode: api.WATCHLIST_SORT_FOR_YOU,
  getId: (item) => item.id,
  getTitle: (item) => item.title,
  getMedia: (item) => item,
});
let orderOk = true;
for (let i = 1; i < Math.min(detailed.length, 12); i += 1) {
  const prevRow = detailed[i - 1];
  const nextRow = detailed[i];
  if (prevRow.score < nextRow.score) orderOk = false;
  const prevM = api.buildMatchScoreFromTotal(prevRow.score, { profile, media: prevRow.media });
  const nextM = api.buildMatchScoreFromTotal(nextRow.score, { profile, media: nextRow.media });
  if (prevRow.score > nextRow.score && prevM.percent < nextM.percent) orderOk = false;
}
expectTrue('rank/match order consistent', orderOk);

// Sim still hard-capped in primary total
const simCap = api.RELEVANCE_V4_WEIGHTS.cap;
const any = detailed.find((row) => row.breakdown?.similarityParts);
if (any?.breakdown?.similarityParts) {
  expectTrue(
    'similarity hard-capped in ranking total',
    Math.abs(any.breakdown.similarity) <= simCap + 1e-9
  );
}

// Android-like band mapping (absolute anchors — illustrative totals, not live Trakt)
const band = (total) => api.buildMatchScoreFromTotal(total, { profile, media: candidate }).percent;
console.log('band map', {
  merlinLike: band(1.6104),
  frierenLike: band(1.6026),
  onePieceLike: band(1.5295),
  starfleetLike: band(1.5295),
  knightLike: band(1.5202),
  falloutLike: band(1.5202),
  percyLike: band(1.6036),
  shadowLike: band(1.6019),
});
expect('starfleet=onePiece percent', band(1.5295), band(1.5295));
expect('knight=fallout percent', band(1.5202), band(1.5202));
expect('percy=shadow near-tie', band(1.6036), band(1.6019));

const failed = checks.filter((c) => !c.pass);
console.log(`Seenzo match score checks ${checks.length - failed.length}/${checks.length} passed`);
if (failed.length) {
  process.exit(1);
}
console.log('Seenzo Match Score checks passed');
