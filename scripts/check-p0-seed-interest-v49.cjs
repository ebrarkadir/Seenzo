/**
 * P0 Fix 01 — seed selection + interestKey order independence.
 * Calls production buildPreferenceProfile / scoreItemSimilarity / interestKeyFromGenres.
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
  ],
  [
    'PREFERENCE_ENGINE_VERSION',
    'RELEVANCE_MAX_POSITIVE_SEEDS',
    'buildPreferenceProfile',
    'scoreItemSimilarity',
    'scoreCandidateBreakdown',
    'interestKeyFromGenres',
    'prepareSimilarityIndex',
    'buildInterestClusters',
  ].join(', ')
);

const checks = [];
function expect(name, actual, expected) {
  const pass = Object.is(actual, expected)
    || JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, pass, actual, expected });
  if (!pass) {
    console.error(`FAIL ${name}: got ${JSON.stringify(actual)} expected ${JSON.stringify(expected)}`);
  }
}
function expectTrue(name, actual) {
  expect(name, Boolean(actual), true);
}
function expectNear(name, actual, expected, eps = 1e-6) {
  const pass = Number.isFinite(actual) && Math.abs(actual - expected) <= eps;
  checks.push({ name, pass, actual, expected });
  if (!pass) {
    console.error(`FAIL ${name}: got ${actual} expected ~${expected}`);
  }
}

expectTrue('engine 4.9', api.PREFERENCE_ENGINE_VERSION === 4.9);
expect('max positive seeds still 8', api.RELEVANCE_MAX_POSITIVE_SEEDS, 8);

// --- interestKey order independence ---
const keyA = api.interestKeyFromGenres(['crime', 'thriller', 'mystery']);
const keyB = api.interestKeyFromGenres(['mystery', 'crime', 'thriller']);
const keyC = api.interestKeyFromGenres(['thriller', 'mystery', 'crime']);
expect('interestKey crime/mystery/thriller order A=B', keyA, keyB);
expect('interestKey crime/mystery/thriller order B=C', keyB, keyC);

const fantA = api.interestKeyFromGenres(['fantasy', 'adventure', 'drama']);
const fantB = api.interestKeyFromGenres(['drama', 'fantasy', 'adventure']);
expect('interestKey fantasy order-stable', fantA, fantB);

const subA = api.interestKeyFromGenres(['drama', 'action'], ['epic', 'mythology']);
const subB = api.interestKeyFromGenres(['action', 'drama'], ['mythology', 'epic']);
expect('interestKey broad+sub order-stable', subA, subB);

expect('interestKey empty genres', api.interestKeyFromGenres([]), null);
expect('interestKey missing metadata genres', api.interestKeyFromGenres(null), null);

// --- 20 crime + 5 fantasy helpers ---
function makeCrime(prefix, i) {
  return {
    id: `${prefix}-crime-${String(i).padStart(2, '0')}`,
    genres: ['crime', 'drama', 'thriller'],
    subgenres: ['organized-crime'],
    overview: `Crime title ${i}`,
  };
}
function makeFantasy(prefix, i) {
  return {
    id: `${prefix}-fantasy-${String(i).padStart(2, '0')}`,
    genres: ['fantasy', 'adventure', 'drama'],
    subgenres: ['epic', 'sword-and-sorcery'],
    overview: `Fantasy title ${i}`,
  };
}

function buildCatalog(crimePrefix, fantasyPrefix) {
  const catalog = {};
  const crimeIds = [];
  const fantasyIds = [];
  for (let i = 0; i < 20; i += 1) {
    const row = makeCrime(crimePrefix, i);
    catalog[row.id] = row;
    crimeIds.push(row.id);
  }
  for (let i = 0; i < 5; i += 1) {
    const row = makeFantasy(fantasyPrefix, i);
    catalog[row.id] = row;
    fantasyIds.push(row.id);
  }
  return { catalog, crimeIds, fantasyIds };
}

function movieState(ids) {
  const movies = {};
  ids.forEach((id) => {
    movies[id] = { watched: true, saved: true, rating: 10 };
  });
  return { movies };
}

const fantasyCandidate = {
  id: 'cand-fantasy-hold',
  genres: ['fantasy', 'adventure'],
  subgenres: ['epic', 'mythology'],
  overview: 'A fantasy holdout candidate',
};
const crimeCandidate = {
  id: 'cand-crime-hold',
  genres: ['crime', 'thriller'],
  subgenres: ['organized-crime'],
  overview: 'A crime holdout candidate',
};

function profileFor(catalog, ids) {
  return api.buildPreferenceProfile(movieState(ids), {
    mediaKind: 'movie',
    resolveMovie: (id) => catalog[id] || null,
  });
}

function fantasySim(profile) {
  return Number(api.scoreItemSimilarity(fantasyCandidate, profile, { id: fantasyCandidate.id })?.delta) || 0;
}

function seedInterestCounts(profile) {
  const counts = {};
  (profile.similarityIndex?.positive || []).forEach((seed) => {
    const key = seed.interestKey || 'unknown';
    counts[key] = (counts[key] || 0) + 1;
  });
  return counts;
}

// Same ratings/metadata; ID namespaces that previously flipped fantasy into/out of top-8.
const crimeFirst = buildCatalog('aa', 'zz'); // crime IDs sort before fantasy
const fantasyFirst = buildCatalog('zz', 'aa'); // fantasy IDs sort before crime

const orderCrimeFirst = [...crimeFirst.crimeIds, ...crimeFirst.fantasyIds];
const orderFantasyFirst = [...fantasyFirst.fantasyIds, ...fantasyFirst.crimeIds];
const orderInterleaved = crimeFirst.crimeIds.flatMap((id, index) => (
  crimeFirst.fantasyIds[index] ? [id, crimeFirst.fantasyIds[index]] : [id]
));

const pCrimeFirst = profileFor(crimeFirst.catalog, orderCrimeFirst);
const pFantasyFirst = profileFor(fantasyFirst.catalog, orderFantasyFirst);
const pInterleaved = profileFor(crimeFirst.catalog, orderInterleaved);

const simCrimeFirst = fantasySim(pCrimeFirst);
const simFantasyFirst = fantasySim(pFantasyFirst);
const simInterleaved = fantasySim(pInterleaved);

console.log('20c+5f fantasy sim', {
  crimeFirstIds: simCrimeFirst,
  fantasyFirstIds: simFantasyFirst,
  interleaved: simInterleaved,
  seedsCrimeFirst: seedInterestCounts(pCrimeFirst),
  seedsFantasyFirst: seedInterestCounts(pFantasyFirst),
  seedLimit: (pCrimeFirst.similarityIndex?.positive || []).length,
});

expectTrue('seed cap still <= 8', (pCrimeFirst.similarityIndex?.positive || []).length <= 8);
expect('seed cap uses 8 when available', (pCrimeFirst.similarityIndex?.positive || []).length, 8);

expectTrue('crime-first keeps fantasy interest seed', (seedInterestCounts(pCrimeFirst)['pair:adventure|fantasy'] || 0) >= 1);
expectTrue('fantasy-first keeps crime interest seed', (seedInterestCounts(pFantasyFirst)['pair:crime|thriller'] || 0) >= 1);
expectTrue('crime-first keeps crime interest seed', (seedInterestCounts(pCrimeFirst)['pair:crime|thriller'] || 0) >= 1);

expectNear('fantasy sim stable across ID namespaces', simCrimeFirst, simFantasyFirst, 1e-9);
expectNear('fantasy sim stable vs interleaved order', simCrimeFirst, simInterleaved, 1e-9);
expectTrue('fantasy sim > 0 with majority crime', simCrimeFirst > 0.05);

// Multi-interest clusters preserved
expectTrue('clusters include crime', (pCrimeFirst.interestClusters || []).some((c) => String(c.key).includes('crime')));
expectTrue('clusters include fantasy', (pCrimeFirst.interestClusters || []).some((c) => String(c.key).includes('fantasy')));

// Single-genre lover: all fantasy — still works, cap 8
const onlyFantasy = buildCatalog('solo', 'solo');
const pSolo = profileFor(
  Object.fromEntries(onlyFantasy.fantasyIds.map((id) => [id, onlyFantasy.catalog[id]])),
  onlyFantasy.fantasyIds
);
expectTrue('solo fantasy ready', pSolo.ready);
expectTrue('solo fantasy sim > 0', fantasySim(pSolo) > 0.05);
expect('solo fantasy seed count', (pSolo.similarityIndex?.positive || []).length, 5);

// Mixed positive/negative
const mixedCatalog = { ...crimeFirst.catalog };
mixedCatalog['neg-rom'] = {
  id: 'neg-rom',
  genres: ['romance', 'drama'],
  subgenres: [],
  overview: 'Disliked romance',
};
const mixedIds = [...crimeFirst.crimeIds.slice(0, 8), ...crimeFirst.fantasyIds, 'neg-rom'];
const mixedMovies = {};
mixedIds.forEach((id) => {
  mixedMovies[id] = {
    watched: true,
    saved: true,
    rating: id === 'neg-rom' ? 2 : 10,
  };
});
const pMixed = api.buildPreferenceProfile({ movies: mixedMovies }, {
  mediaKind: 'movie',
  resolveMovie: (id) => mixedCatalog[id] || null,
});
expectTrue('mixed profile ready', pMixed.ready);
expectTrue('mixed keeps negative seeds', (pMixed.similarityIndex?.negative || []).length >= 1);
expectTrue('mixed fantasy still > 0', fantasySim(pMixed) > 0.05);
const crimeBd = api.scoreCandidateBreakdown(crimeCandidate, pMixed, { id: crimeCandidate.id, disableSemantic: true });
const fantBd = api.scoreCandidateBreakdown(fantasyCandidate, pMixed, { id: fantasyCandidate.id, disableSemantic: true });
expectTrue('mixed crime candidate scores', crimeBd.total > 0);
expectTrue('mixed fantasy candidate scores', fantBd.total > 0);

// Missing subgenres — still get interest key from genres
expectTrue(
  'missing subgenres key',
  api.interestKeyFromGenres(['fantasy', 'adventure']) === fantA
);
const thinCatalog = {
  'thin-1': { id: 'thin-1', genres: ['fantasy'], subgenres: [], overview: '' },
  'thin-2': { id: 'thin-2', genres: ['fantasy', 'adventure'], overview: '' },
  'thin-3': { id: 'thin-3', genres: ['crime', 'thriller'], overview: '' },
};
const pThin = api.buildPreferenceProfile({
  movies: {
    'thin-1': { watched: true, saved: true, rating: 10 },
    'thin-2': { watched: true, saved: true, rating: 10 },
    'thin-3': { watched: true, saved: true, rating: 10 },
  },
}, { mediaKind: 'movie', resolveMovie: (id) => thinCatalog[id] || null });
expectTrue('thin metadata ready', pThin.ready);
expectTrue('thin still has positive seeds', (pThin.similarityIndex?.positive || []).length >= 2);

// Fantasy/historical-style strong control (GoT-like + war)
const controlCatalog = {
  'ctrl-got': {
    id: 'ctrl-got', genres: ['fantasy', 'drama', 'action', 'adventure'],
    subgenres: ['epic', 'sword-and-sorcery'], overview: 'Epic fantasy',
  },
  'ctrl-hotd': {
    id: 'ctrl-hotd', genres: ['fantasy', 'drama', 'action'],
    subgenres: ['epic', 'dragons'], overview: 'Dragon fantasy',
  },
  'ctrl-vik': {
    id: 'ctrl-vik', genres: ['war', 'drama', 'action', 'adventure'],
    subgenres: ['historical-drama', 'epic'], overview: 'Historical war',
  },
  'ctrl-lk': {
    id: 'ctrl-lk', genres: ['war', 'history', 'action', 'drama'],
    subgenres: ['historical-drama', 'epic'], overview: 'Kingdom war',
  },
};
const pControl = api.buildPreferenceProfile({
  movies: {
    'ctrl-got': { watched: true, saved: true, rating: 10 },
    'ctrl-hotd': { watched: true, saved: true, rating: 9 },
    'ctrl-vik': { watched: true, saved: true, rating: 10 },
  },
}, { mediaKind: 'movie', resolveMovie: (id) => controlCatalog[id] || null });
const lkScore = api.scoreCandidateBreakdown(controlCatalog['ctrl-lk'], pControl, {
  id: 'ctrl-lk',
  disableSemantic: true,
});
expectTrue('fantasy/war control scores LK', lkScore.total > 0.2);
expectTrue(
  'control clusters cover fantasy and war',
  (pControl.interestClusters || []).length >= 2
);

const passed = checks.filter((c) => c.pass).length;
const failed = checks.filter((c) => !c.pass).length;
console.log(`\nP0 seed/interest checks ${passed}/${checks.length} passed`);
if (failed) {
  process.exitCode = 1;
} else {
  console.log('P0 seed/interest checks passed');
}
