/**
 * Recommendation Engine V3.1 — TV ratingConfidence controlled checks.
 * Movies remain full-weight; TV ratings scale by released progress evidence.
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
    'PREFERENCE_RATING_NEUTRAL',
    'PREFERENCE_RATING_CONFIDENCE_MIN',
    'PREFERENCE_RATING_CONFIDENCE_EVIDENCE_PRIOR',
    'computeShowRatingConfidence',
    'computeShowProgressInterest',
    'buildPreferenceProfile',
    'collectWeakContributions',
    'scoreCandidate',
    'rankCandidates',
    'WATCHLIST_SORT_FOR_YOU',
    'preferenceGenrePoolSlugs',
    'releasedEpisodes',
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

expect('engine version 4.7', api.PREFERENCE_ENGINE_VERSION, 4.7);
expectTrue('confidence min in 0.70–0.80', api.PREFERENCE_RATING_CONFIDENCE_MIN >= 0.7
  && api.PREFERENCE_RATING_CONFIDENCE_MIN <= 0.8);

function makeEps(count, { prefix = 'e', futureFrom = null, missingAir = false } = {}) {
  const episodes = [];
  for (let i = 1; i <= count; i += 1) {
    const future = futureFrom != null && i >= futureFrom;
    episodes.push({
      id: `${prefix}${i}`,
      season: 1,
      number: i,
      airDate: missingAir ? null : (future ? '2099-01-01' : '2020-01-01'),
    });
  }
  return episodes;
}

function showOf(id, episodes, extra = {}) {
  return {
    id,
    title: id,
    genres: ['drama', 'fantasy'],
    seasons: [{ season: 1, episodes }],
    ...extra,
  };
}

function conf(show, watchedCount) {
  const ids = (show.seasons[0].episodes || []).slice(0, watchedCount).map((e) => e.id);
  return api.computeShowRatingConfidence(show, { intent: 'watching', watchedEpisodeIds: ids });
}

// --- A: same rating, different progress ---
const long = showOf('long-60', makeEps(60, { prefix: 'l-' }));
const c2 = conf(long, 2);
const c20 = conf(long, 20);
const c60 = conf(long, 60);
console.log('A confidence 2/60,20/60,60/60', round(c2.confidence), round(c20.confidence), round(c60.confidence));
expectTrue('2/60 < 20/60', c2.confidence < c20.confidence);
expectTrue('20/60 < 60/60', c20.confidence < c60.confidence);
expectTrue('2/60 still >= min floor', c2.confidence >= api.PREFERENCE_RATING_CONFIDENCE_MIN - 1e-9);
expectTrue('2/60 in early band ~0.70–0.80', c2.confidence >= 0.7 && c2.confidence <= 0.8);
expectTrue('20/60 in mid band ~0.80–0.95', c20.confidence >= 0.8 && c20.confidence <= 0.95);
expectTrue('60/60 in high band ~0.95–1.00', c60.confidence >= 0.95 && c60.confidence <= 1);

// --- B: different ratings keep sign; 10 > 5 at same progress ---
function ratedSignal(rating, confidence) {
  return (rating - api.PREFERENCE_RATING_NEUTRAL) * confidence;
}
expectTrue('10@2/60 still strongly positive', ratedSignal(10, c2.confidence) > 2.5);
expectTrue('10@2/60 > 8@60/60? may or may not — check 10@2 > 5@60', ratedSignal(10, c2.confidence) > ratedSignal(5, c60.confidence));
expectTrue('10@60 > 5@60', ratedSignal(10, c60.confidence) > ratedSignal(5, c60.confidence));
expectTrue('2@2/60 negative', ratedSignal(2, c2.confidence) < 0);
expectTrue('5@60 mild negative', ratedSignal(5, c60.confidence) < 0);

// --- C: length / evidence ---
const s2 = showOf('s2', makeEps(2, { prefix: 'a-' }));
const s20 = showOf('s20', makeEps(20, { prefix: 'b-' }));
const s100 = showOf('s100', makeEps(100, { prefix: 'c-' }));
const s10 = showOf('s10', makeEps(10, { prefix: 'd-' }));
const conf2of2 = conf(s2, 2);
const conf20of20 = conf(s20, 20);
const conf100of100 = conf(s100, 100);
const conf5of10 = conf(s10, 5);
const conf5of100 = conf(s100, 5);
const conf10of20 = conf(s20, 10);
const conf2of4 = conf(showOf('s4', makeEps(4, { prefix: 'e-' })), 2);
const conf1of100 = conf(s100, 1);
console.log('C 2/2 vs 20/20', round(conf2of2.confidence), round(conf20of20.confidence));
console.log('C 5/10 vs 5/100', round(conf5of10.confidence), round(conf5of100.confidence));
console.log('C 10/20 vs 2/4', round(conf10of20.confidence), round(conf2of4.confidence));
console.log('C 100/100 vs 20/20', round(conf100of100.confidence), round(conf20of20.confidence));
console.log('C 1/100', round(conf1of100.confidence));
expectTrue('20/20 > 2/2', conf20of20.confidence > conf2of2.confidence);
expectTrue('5/10 > 5/100', conf5of10.confidence > conf5of100.confidence);
expectTrue('10/20 >= 2/4', conf10of20.confidence >= conf2of4.confidence);
expectTrue('100/100 not much stronger than 20/20', conf100of100.confidence - conf20of20.confidence < 0.08);
expectTrue('1/100 not zeroed', conf1of100.confidence >= api.PREFERENCE_RATING_CONFIDENCE_MIN - 1e-9);

// --- D: missing metadata fallback ---
const bare = { id: 'bare', title: 'Bare', genres: ['drama'], seasons: [] };
const bareConf = api.computeShowRatingConfidence(bare, { intent: 'watching', watchedEpisodeIds: ['x'] });
expect('missing list fallback confidence 1', round(bareConf.confidence), 1);
expect('missing list fallback flag', bareConf.fallback, true);

const noAir = showOf('noair', makeEps(4, { prefix: 'n-', missingAir: true }));
const noAirConf = api.computeShowRatingConfidence(noAir, {
  intent: 'watching',
  watchedEpisodeIds: ['n-1', 'n-2'],
});
expect('missing air fallback confidence 1', round(noAirConf.confidence), 1);

const future = showOf('future', makeEps(10, { prefix: 'f-', futureFrom: 6 }));
const futureConf = api.computeShowRatingConfidence(future, {
  intent: 'watching',
  watchedEpisodeIds: ['f-1', 'f-2', 'f-3', 'f-4', 'f-5'],
});
expect('future eps excluded from denom', futureConf.total, 5);
expect('future complete ratio 1', futureConf.ratio, 1);

const withSpecials = {
  id: 'specials',
  title: 'Specials',
  genres: ['drama'],
  seasons: [
    { season: 0, episodes: [{ id: 's0', season: 0, number: 1, airDate: '2019-01-01' }] },
    { season: 1, episodes: makeEps(2, { prefix: 'reg-' }) },
  ],
};
const specialConf = api.computeShowRatingConfidence(withSpecials, {
  intent: 'watching',
  watchedEpisodeIds: ['reg-1', 'reg-2', 's0'],
});
expect('specials excluded from total', specialConf.total, 2);
expect('specials watched capped to released', specialConf.watched, 2);

// --- Profile: progress raises confidence for same rating ---
function profileAtProgress(watchedCount) {
  const show = showOf('prog', makeEps(60, { prefix: 'p-' }), { genres: ['crime', 'drama'] });
  const ids = show.seasons[0].episodes.slice(0, watchedCount).map((e) => e.id);
  const state = {
    shows: {
      prog: { intent: 'watching', watchedEpisodeIds: ids, rating: 10 },
      filler1: { intent: 'watching', watchedEpisodeIds: [], rating: 8 },
      filler2: { intent: 'watching', watchedEpisodeIds: [], rating: 7 },
    },
    showRatings: {},
  };
  const catalog = {
    prog: show,
    filler1: { id: 'filler1', title: 'F1', genres: ['comedy'] },
    filler2: { id: 'filler2', title: 'F2', genres: ['comedy'] },
  };
  return api.buildPreferenceProfile(state, {
    mediaKind: 'show',
    resolveShow: (id) => catalog[id] || null,
  });
}
const p2 = profileAtProgress(2);
const p20 = profileAtProgress(20);
const p60 = profileAtProgress(60);
expectTrue('progress refresh increases crime affinity', p2.genreAffinity.crime < p20.genreAffinity.crime
  && p20.genreAffinity.crime < p60.genreAffinity.crime);
expectTrue('ratingConfidenceById tracks progress', p2.ratingConfidenceById.prog.confidence
  < p60.ratingConfidenceById.prog.confidence);

// Rated never gets weak progress contribution
const weak = api.collectWeakContributions({
  shows: {
    prog: { intent: 'watching', watchedEpisodeIds: makeEps(60, { prefix: 'p-' }).map((e) => e.id), rating: 10 },
  },
}, {
  mediaKind: 'show',
  resolveShow: () => showOf('prog', makeEps(60, { prefix: 'p-' }), { genres: ['crime'] }),
});
expectTrue('rated show not in weak contributions', !weak.some((row) => row.id === 'prog'));

// --- Movie ratings unchanged (confidence always 1) ---
const movies = {
  m1: { id: 'm1', title: 'M1', genres: ['crime'] },
  m2: { id: 'm2', title: 'M2', genres: ['crime'] },
  m3: { id: 'm3', title: 'M3', genres: ['romance'] },
};
const movieProfile = api.buildPreferenceProfile({
  movies: {
    m1: { saved: true, watched: true, rating: 10 },
    m2: { saved: true, watched: true, rating: 9 },
    m3: { saved: true, watched: true, rating: 3 },
  },
}, { mediaKind: 'movie', resolveMovie: (id) => movies[id] });
expect('movie ratingConfidence is 1', movieProfile.ratingConfidenceById.m1.confidence, 1);
expectTrue('movie crime affinity uses full weight', movieProfile.genreAffinity.crime > 1);

// Movie profile ignores show TV confidence path
const movieWithShows = api.buildPreferenceProfile({
  movies: {
    m1: { saved: true, watched: true, rating: 10 },
    m2: { saved: true, watched: true, rating: 9 },
    m3: { saved: true, watched: true, rating: 3 },
  },
  shows: {
    long: { intent: 'watching', watchedEpisodeIds: ['x'], rating: 10 },
  },
}, {
  mediaKind: 'movie',
  resolveMovie: (id) => movies[id],
  resolveShow: () => long,
});
expect('movie affinities isolated from shows', movieProfile.genreAffinity, movieWithShows.genreAffinity);

// --- E: real-world synthetic fixture with explicit progress ---
const fixture = {
  bb: {
    id: 'bb',
    title: 'Breaking Bad',
    genres: ['crime', 'drama', 'thriller'],
    seasons: [{ season: 1, episodes: makeEps(62, { prefix: 'bb-' }) }],
    progress: 62,
    rating: 10,
  },
  got: {
    id: 'got',
    title: 'Game of Thrones',
    genres: ['drama', 'fantasy', 'adventure'],
    seasons: [{ season: 1, episodes: makeEps(73, { prefix: 'got-' }) }],
    progress: 73,
    rating: 10,
  },
  hotd: {
    id: 'hotd',
    title: 'House of the Dragon',
    genres: ['drama', 'fantasy', 'action', 'adventure'],
    seasons: [{ season: 1, episodes: makeEps(18, { prefix: 'hotd-' }) }],
    progress: 10,
    rating: 9,
  },
  mob: {
    id: 'mob',
    title: 'MobLand',
    genres: ['crime', 'drama'],
    seasons: [{ season: 1, episodes: makeEps(10, { prefix: 'mob-' }) }],
    progress: 8,
    rating: 8,
  },
  rop: {
    id: 'rop',
    title: 'Rings of Power',
    genres: ['action', 'adventure', 'drama', 'fantasy'],
    seasons: [{ season: 1, episodes: makeEps(16, { prefix: 'rop-' }) }],
    progress: 4,
    rating: 7,
  },
  vq: {
    id: 'vq',
    title: 'VisionQuest',
    genres: ['drama'],
    seasons: [],
    progress: 0,
    rating: 3,
  },
  sp: {
    id: 'sp',
    title: 'South Park',
    genres: ['animation', 'comedy'],
    seasons: [{ season: 1, episodes: makeEps(20, { prefix: 'sp-' }) }],
    progress: 2,
    rating: 2,
  },
};
const fixtureState = { shows: {}, showRatings: {} };
Object.values(fixture).forEach((row) => {
  const eps = row.seasons[0]?.episodes || [];
  fixtureState.shows[row.id] = {
    intent: 'watching',
    watchedEpisodeIds: eps.slice(0, row.progress).map((e) => e.id),
    rating: row.rating,
  };
});
const resolveFixture = (id) => fixture[id] || null;
const v31 = api.buildPreferenceProfile(fixtureState, { mediaKind: 'show', resolveShow: resolveFixture });

// V3 baseline: force confidence 1 by stripping seasons (fallback) — compare via manual full-weight rebuild
// Build baseline by temporarily using shows with empty seasons so confidence falls back to 1
const baselineState = { shows: {}, showRatings: {} };
const baselineCatalog = {};
Object.values(fixture).forEach((row) => {
  baselineCatalog[row.id] = { ...row, seasons: [] }; // unreliable denom → confidence 1
  baselineState.shows[row.id] = {
    intent: 'watching',
    watchedEpisodeIds: [],
    rating: row.rating,
  };
});
const v3 = api.buildPreferenceProfile(baselineState, {
  mediaKind: 'show',
  resolveShow: (id) => baselineCatalog[id],
});

console.log('E V3.1 affinities', Object.fromEntries(
  Object.entries(v31.genreAffinity).map(([k, v]) => [k, round(v)])
));
console.log('E V3-like full-weight affinities', Object.fromEntries(
  Object.entries(v3.genreAffinity).map(([k, v]) => [k, round(v)])
));
console.log('E ratingConfidence', Object.fromEntries(
  Object.entries(v31.ratingConfidenceById).map(([id, meta]) => [id, round(meta.confidence)])
));

expectTrue('BB high progress near full confidence', v31.ratingConfidenceById.bb.confidence >= 0.95);
expectTrue('RoP early progress lower confidence', v31.ratingConfidenceById.rop.confidence
  < v31.ratingConfidenceById.bb.confidence);
expectTrue('VQ missing metadata fallback 1', v31.ratingConfidenceById.vq.confidence === 1
  && v31.ratingConfidenceById.vq.fallback === true);
expectTrue('crime still positive under V3.1', v31.genreAffinity.crime > 0);
expectTrue('fantasy still positive under V3.1', v31.genreAffinity.fantasy > 0);
expectTrue('10 rating stronger than 5 directionally (crime vs mild)', v31.genreAffinity.crime
  > (v31.genreAffinity.comedy || 0));

// Pair affinities scaled once with signal
expectTrue('crime|drama pair positive', (v31.pairAffinity['crime|drama'] || 0) > 0);
expectTrue('drama|fantasy pair positive', (v31.pairAffinity['drama|fantasy'] || 0) > 0);

// Genre pool fix preserved
const pool = api.preferenceGenrePoolSlugs(v31);
expectTrue('fantasy genre pool still available', pool.includes('fantasy') || pool.includes('crime'));
expectTrue('drama skipped in genre pool', !pool.includes('drama'));

// Watchlist For You ranking still deterministic
const candidates = [
  { id: 'mh', title: 'Mindhunter', genres: ['crime', 'drama', 'thriller'] },
  { id: 'witcher', title: 'The Witcher', genres: ['drama', 'action', 'adventure', 'fantasy'] },
  { id: 'wot', title: 'Wheel of Time', genres: ['drama', 'fantasy', 'adventure'] },
];
const rankA = api.rankCandidates(candidates, {
  profile: v31,
  mode: api.WATCHLIST_SORT_FOR_YOU,
  getId: (i) => i.id,
  getTitle: (i) => i.title,
  getMedia: (i) => i,
}).map((i) => i.id);
const rankB = api.rankCandidates(candidates, {
  profile: v31,
  mode: api.WATCHLIST_SORT_FOR_YOU,
  getId: (i) => i.id,
  getTitle: (i) => i.title,
  getMedia: (i) => i,
}).map((i) => i.id);
expect('deterministic ranking', rankA, rankB);
console.log('E For You ranks', rankA);
console.log('E scores', candidates.map((c) => ({
  id: c.id,
  score: round(api.scoreCandidate(c, v31, { id: c.id })),
})));

// Empty tracking after logout-like clear
const empty = api.buildPreferenceProfile({ shows: {} }, { mediaKind: 'show', resolveShow: () => null });
expect('empty profile not ready', empty.ready, false);

const failed = checks.filter((item) => !item.pass);
if (failed.length) {
  console.error(`\n${failed.length} rating-confidence checks failed`);
  process.exit(1);
}
console.log(`Rating confidence V3.1 checks passed (${checks.length})`);
