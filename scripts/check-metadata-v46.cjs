/**
 * V4.6 metadata-aware quality gate.
 * Uses real Trakt summary subgenres sampled 2026-11-29 (scripts/stress/trakt-metadata-v46-sample.json).
 * Synthetic stress catalog remains separate — genre-only fixtures must not regress.
 */
const fs = require('fs');
const path = require('path');
const { ALL, movieList } = require('./stress/catalog');
const { ALL_SCENARIOS, MOVIE_SCENARIOS, TV_SCENARIOS } = require('./stress/scenarios');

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
    'src/services/trakt/normalize.js',
  ],
  [
    'PREFERENCE_ENGINE_VERSION',
    'buildPreferenceProfile',
    'scoreCandidateBreakdown',
    'rankCandidatesDetailed',
    'WATCHLIST_SORT_FOR_YOU',
    'mediaSubgenres',
    'normalizeSubgenres',
    'toAppShow',
    'buildMatchScoreFromTotal',
    'RELEVANCE_V4_WEIGHTS',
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

expectTrue('engine >= 4.6', Number(api.PREFERENCE_ENGINE_VERSION) >= 4.6);

// --- Normalization preserves subgenres from Trakt-shaped payloads ---
const rawShow = {
  title: 'Merlin',
  year: 2008,
  overview: 'A young warlock.',
  tagline: 'The legend begins',
  genres: ['drama', 'fantasy'],
  subgenres: ['magic', 'sword-and-sorcery', { slug: 'mythology', name: 'Mythology' }],
  rating: 8.1,
  votes: 5483,
  status: 'ended',
  ids: { trakt: 7184 },
  images: {},
};
const normalized = api.toAppShow(rawShow, [], true);
expectTrue('normalized keeps subgenres', Array.isArray(normalized.subgenres) && normalized.subgenres.includes('magic'));
expectTrue('normalized keeps votes', normalized.communityVotes === 5483);
expect('normalizeSubgenres objects', api.normalizeSubgenres([{ slug: 'space-opera' }, 'quest']), ['space-opera', 'quest']);
expect('missing subgenres empty', api.normalizeSubgenres(undefined), []);

// --- Real Trakt sample fixtures (not invented labels) ---
const REAL = {
  got: {
    id: 'trakt-show-1390',
    title: 'Game of Thrones',
    genres: ['drama', 'fantasy', 'adventure'],
    subgenres: ['epic', 'dark-fantasy', 'sword-and-sorcery', 'political'],
  },
  hotd: {
    id: 'trakt-show-154574',
    title: 'House of the Dragon',
    genres: ['drama', 'fantasy', 'action', 'adventure'],
    subgenres: ['epic', 'dark-fantasy', 'sword-and-sorcery', 'political'],
  },
  merlin: {
    id: 'trakt-show-7184',
    title: 'Merlin',
    genres: ['drama', 'action', 'adventure', 'fantasy'],
    subgenres: ['magic', 'supernatural', 'sword-and-sorcery', 'mythology', 'epic'],
  },
  frieren: {
    id: 'trakt-show-198225',
    title: 'Frieren: Beyond Journey\'s End',
    genres: ['anime', 'adventure', 'drama', 'fantasy'],
    subgenres: ['magic', 'sword-and-sorcery', 'epic', 'combat', 'shounen', 'slice-of-life', 'high-fantasy'],
  },
  onePiece: {
    id: 'trakt-show-184618',
    title: 'ONE PIECE',
    genres: ['action', 'adventure', 'fantasy', 'science-fiction'],
    subgenres: ['martial-arts', 'epic', 'swashbuckler', 'quest'],
  },
  starfleet: {
    id: 'trakt-show-203632',
    title: 'Star Trek: Starfleet Academy',
    genres: ['fantasy', 'science-fiction', 'action', 'adventure'],
    subgenres: ['coming-of-age', 'space-opera', 'space-travel'],
  },
  knight: {
    id: 'trakt-show-204141',
    title: 'A Knight of the Seven Kingdoms',
    genres: ['drama', 'fantasy', 'science-fiction', 'action', 'adventure'],
    subgenres: ['sword-and-sorcery', 'romcom', 'epic', 'dark-fantasy'],
  },
  fallout: {
    id: 'trakt-show-163965',
    title: 'Fallout',
    genres: ['action', 'adventure', 'fantasy', 'science-fiction', 'drama'],
    subgenres: ['dystopia', 'survival', 'dark-comedy', 'post-apocalyptic-future', 'alternate-history'],
  },
  percy: {
    id: 'trakt-show-194518',
    title: 'Percy Jackson and the Olympians',
    genres: ['action', 'adventure', 'drama', 'fantasy', 'family'],
    subgenres: ['monster', 'supernatural', 'mythology', 'epic', 'young-adult', 'quest', 'teen-fantasy'],
  },
  sab: {
    id: 'trakt-show-153023',
    title: 'Shadow and Bone',
    genres: ['drama', 'action', 'adventure', 'fantasy'],
    subgenres: ['magic', 'dark-fantasy', 'young-adult', 'epic'],
  },
  wot: {
    id: 'trakt-show-140100',
    title: 'The Wheel of Time',
    genres: ['drama', 'action', 'adventure', 'fantasy'],
    subgenres: ['magic', 'epic', 'high-fantasy', 'quest'],
  },
  witcher: {
    id: 'trakt-show-138163',
    title: 'The Witcher',
    genres: ['drama', 'action', 'adventure', 'fantasy'],
    subgenres: ['magic', 'monster', 'sword-and-sorcery', 'epic', 'dark-fantasy'],
  },
};

const catalog = { ...REAL };
function resolve(id) {
  return catalog[id] || ALL[id] || null;
}
function showState(ratings) {
  const shows = {};
  Object.entries(ratings || {}).forEach(([id, rating]) => {
    shows[id] = { intent: 'watching', watchedEpisodeIds: [], rating };
  });
  return { shows, showRatings: {} };
}

// Epic fantasy profile seeded on GoT / HotD / Witcher (positive) with a mild sci-fi dislike.
const fantasyProfile = api.buildPreferenceProfile(showState({
  got: 10,
  hotd: 9,
  witcher: 9,
  starfleet: 3,
}), { mediaKind: 'show', resolveShow: resolve });
expectTrue('fantasy profile ready', fantasyProfile.ready);
expectTrue('learned magic subgenre', Number(fantasyProfile.subgenreAffinity?.magic) > 0
  || Number(fantasyProfile.subgenreAffinity?.swordandsorcery) > 0
  || Number(fantasyProfile.subgenreAffinity?.darkfantasy) > 0);

const pool = [REAL.merlin, REAL.frieren, REAL.onePiece, REAL.starfleet, REAL.knight, REAL.fallout, REAL.percy, REAL.sab, REAL.wot];
const ranked = api.rankCandidatesDetailed(pool, {
  profile: fantasyProfile,
  mode: api.WATCHLIST_SORT_FOR_YOU,
  getId: (item) => item.id,
  getTitle: (item) => item.title,
  getMedia: (item) => item,
});
const byId = Object.fromEntries(ranked.map((row) => [row.id, row]));
const order = ranked.map((row) => row.id);
console.log('fantasy ranked', ranked.map((row) => ({
  title: row.title,
  total: round(row.score),
  pref: round(row.breakdown.preference),
  sim: round(row.breakdown.similarity),
  simRaw: round(row.breakdown.similarityParts?.raw),
  sub: round(row.breakdown.similarityParts?.parts?.subgenre),
  capped: row.breakdown.similarityParts?.capped,
})));

expectTrue('Merlin above Starfleet', order.indexOf(REAL.merlin.id) < order.indexOf(REAL.starfleet.id));
expectTrue('Knight above Starfleet', order.indexOf(REAL.knight.id) < order.indexOf(REAL.starfleet.id));
expectTrue('Witcher-like sab/wot above Starfleet',
  order.indexOf(REAL.sab.id) < order.indexOf(REAL.starfleet.id)
  || order.indexOf(REAL.wot.id) < order.indexOf(REAL.starfleet.id));

// Starfleet and ONE PIECE no longer forced to identical totals when subgenres differ.
const op = byId[REAL.onePiece.id];
const sf = byId[REAL.starfleet.id];
expectTrue('ONE PIECE vs Starfleet distinguishable or Starfleet lower',
  Math.abs(op.score - sf.score) > 1e-6 || sf.score < op.score);

const saturated = ranked.slice(0, 6).filter((row) => Math.abs(row.breakdown.similarity - api.RELEVANCE_V4_WEIGHTS.cap) < 1e-9).length;
console.log('top6 sim saturation count', saturated);

// Genre-only fallback: strip subgenres → still ranks without throw; scores finite.
const stripped = pool.map((item) => ({ ...item, subgenres: [] }));
const rankedFallback = api.rankCandidatesDetailed(stripped, {
  profile: fantasyProfile,
  mode: api.WATCHLIST_SORT_FOR_YOU,
  getId: (item) => item.id,
  getTitle: (item) => item.title,
  getMedia: (item) => item,
});
expectTrue('genre-only fallback ranks', rankedFallback.length === stripped.length);
expectTrue('fallback finite scores', rankedFallback.every((row) => Number.isFinite(row.score)));

// Match score consistency across pool sizes
const matchSmall = api.buildMatchScoreFromTotal(byId[REAL.merlin.id].score, {
  profile: fantasyProfile,
  media: REAL.merlin,
});
const matchAgain = api.buildMatchScoreFromTotal(byId[REAL.merlin.id].score, {
  profile: fantasyProfile,
  media: REAL.merlin,
});
expect('match stable', matchSmall.percent, matchAgain.percent);

// --- Original 40-scenario smoke (genre-only fixtures; should stay healthy) ---
function resolveStress(id) {
  return ALL[id] || null;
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
      resolveShow: resolveStress,
    });
  }
  return api.buildPreferenceProfile(movieState(scenario.seeds), {
    mediaKind: 'movie',
    resolveMovie: resolveStress,
  });
}
function ndcgAtK(rankedIds, rubric, k) {
  const gains = rankedIds.slice(0, k).map((id, i) => Math.max(0, Number(rubric[id]) || 0) / Math.log2(i + 2));
  const dcg = gains.reduce((a, b) => a + b, 0);
  const ideal = Object.values(rubric).map(Number).filter((v) => v > 0).sort((a, b) => b - a)
    .slice(0, k).map((rel, i) => rel / Math.log2(i + 2)).reduce((a, b) => a + b, 0);
  return ideal > 0 ? dcg / ideal : null;
}
const stressRows = ALL_SCENARIOS.map((scenario) => {
  const profile = buildProfile(scenario);
  if (!profile.ready) return { id: scenario.id, ndcg10: null };
  const rankedIds = api.rankCandidatesDetailed(scenario.candidates, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item,
  }).slice(0, 10).map((row) => row.id);
  return {
    id: scenario.id,
    split: scenario.split,
    ndcg10: round(ndcgAtK(rankedIds, scenario.rubric, 10)),
  };
});
const scored = stressRows.filter((r) => r.ndcg10 != null);
const meanNdcg = round(scored.reduce((a, r) => a + r.ndcg10, 0) / scored.length);
console.log('stress mean NDCG10 (genre-only fixtures)', meanNdcg, 'n', scored.length);
expectTrue('stress mean NDCG10 healthy', meanNdcg >= 0.84);

const failed = checks.filter((c) => !c.pass);
console.log(`Metadata V4.6 checks ${checks.length - failed.length}/${checks.length} passed`);
if (failed.length) process.exit(1);
console.log('Metadata V4.6 checks passed');
