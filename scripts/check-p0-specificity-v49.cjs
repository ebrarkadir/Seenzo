/**
 * P0 Fix 02 — genre/subgenre specificity must not punish repeated same-taste evidence.
 * Uses production buildPreferenceProfile / scoreCandidateBreakdown / genreSpecificityWeight.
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
    'buildPreferenceProfile',
    'scoreCandidateBreakdown',
    'scoreItemSimilarity',
    'genreSpecificityWeight',
    'subgenreSpecificityWeight',
    'interestKeyFromGenres',
  ].join(', ')
);

const checks = [];
function expect(name, actual, expected) {
  const pass = Object.is(actual, expected)
    || JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, pass, actual, expected });
  if (!pass) console.error(`FAIL ${name}: got ${JSON.stringify(actual)} expected ${JSON.stringify(expected)}`);
}
function expectTrue(name, actual) {
  expect(name, Boolean(actual), true);
}
function expectNear(name, actual, expected, eps = 1e-6) {
  const pass = Number.isFinite(actual) && Math.abs(actual - expected) <= eps;
  checks.push({ name, pass, actual, expected });
  if (!pass) console.error(`FAIL ${name}: got ${actual} expected ~${expected}`);
}

expectTrue('engine 4.9', api.PREFERENCE_ENGINE_VERSION === 4.9);

function makeFantasy(i, prefix = 'f') {
  return {
    id: `${prefix}-${String(i).padStart(3, '0')}`,
    genres: ['fantasy', 'adventure', 'drama'],
    subgenres: ['epic', 'sword-and-sorcery'],
    overview: `Fantasy ${i}`,
  };
}
function makeCrime(i, prefix = 'c') {
  return {
    id: `${prefix}-${String(i).padStart(3, '0')}`,
    genres: ['crime', 'drama', 'thriller'],
    subgenres: ['organized-crime'],
    overview: `Crime ${i}`,
  };
}

const candidate = {
  id: 'cand-fantasy',
  genres: ['fantasy', 'adventure', 'drama'],
  subgenres: ['epic', 'mythology'],
  overview: 'Holdout fantasy',
};

function profileFrom(rows, ratings = null) {
  const catalog = {};
  const movies = {};
  rows.forEach((row, index) => {
    catalog[row.id] = row;
    movies[row.id] = {
      watched: true,
      saved: true,
      rating: ratings ? ratings[index] : 10,
    };
  });
  return api.buildPreferenceProfile({ movies }, {
    mediaKind: 'movie',
    resolveMovie: (id) => catalog[id] || null,
  });
}

function totalFor(profile) {
  return Number(api.scoreCandidateBreakdown(candidate, profile, {
    id: candidate.id,
    disableSemantic: true,
  }).total) || 0;
}

// 1) Same-taste scale 3/5/10/30/100 — must not collapse
const scaleTotals = {};
[3, 5, 10, 30, 100].forEach((n) => {
  const rows = Array.from({ length: n }, (_, i) => makeFantasy(i));
  const profile = profileFrom(rows);
  scaleTotals[n] = totalFor(profile);
  expectNear(`spec fantasy@${n}`, api.genreSpecificityWeight('fantasy', profile), 1, 1e-9);
  expectNear(`spec drama@${n}`, api.genreSpecificityWeight('drama', profile), 1, 1e-9);
});
console.log('same-taste totals', scaleTotals);
expectTrue('3→5 not a large drop', scaleTotals[5] >= scaleTotals[3] - 0.05);
expectTrue('5→10 not a large drop', scaleTotals[10] >= scaleTotals[5] - 0.05);
expectTrue('10→30 not a large drop', scaleTotals[30] >= scaleTotals[10] - 0.05);
expectTrue('30→100 not a large drop', scaleTotals[100] >= scaleTotals[30] - 0.05);
expectTrue('100 still strong vs 3', scaleTotals[100] >= scaleTotals[3] - 0.05);
// P0-03: confirmed taste must not inflate into Match ceiling totals.
expectTrue('N=100 total below Match top anchor', scaleTotals[100] < 2.3);
expectTrue('N=3→100 growth bounded', scaleTotals[100] - scaleTotals[3] < 0.55);

// 2) Multi-genre: dominant drama softens; rarer crime stays full
const mixedRows = [
  ...Array.from({ length: 20 }, (_, i) => ({
    id: `d-${i}`,
    genres: ['drama', 'comedy'],
    subgenres: [],
    overview: 'Broad',
  })),
  ...Array.from({ length: 5 }, (_, i) => makeCrime(i, 'cr')),
];
const mixed = profileFrom(mixedRows);
expectTrue('mixed drama softened', api.genreSpecificityWeight('drama', mixed) < 0.8);
expectNear('mixed crime full', api.genreSpecificityWeight('crime', mixed), 1, 1e-9);

// 3) Mixed positive/negative
const signedRows = [
  ...Array.from({ length: 8 }, (_, i) => makeFantasy(i, 'pos')),
  ...Array.from({ length: 3 }, (_, i) => ({
    id: `neg-${i}`,
    genres: ['romance', 'drama'],
    subgenres: [],
    overview: 'Disliked',
  })),
];
const signedRatings = [...Array(8).fill(10), ...Array(3).fill(2)];
const signed = profileFrom(signedRows, signedRatings);
expectTrue('signed ready', signed.ready);
expectTrue('signed fantasy still strong', totalFor(signed) > 0.5);
expectTrue('signed keeps negatives', (signed.similarityIndex?.negative || []).length >= 1);

// 4) ID order independence (P0-01 preserved)
const aRows = Array.from({ length: 20 }, (_, i) => makeCrime(i, 'aa')).concat(
  Array.from({ length: 5 }, (_, i) => makeFantasy(i, 'zz'))
);
const bRows = Array.from({ length: 5 }, (_, i) => makeFantasy(i, 'aa')).concat(
  Array.from({ length: 20 }, (_, i) => makeCrime(i, 'zz'))
);
const pA = profileFrom(aRows);
const pB = profileFrom(bRows);
const fantCand = candidate;
const simA = Number(api.scoreItemSimilarity(fantCand, pA, { id: fantCand.id })?.delta) || 0;
const simB = Number(api.scoreItemSimilarity(fantCand, pB, { id: fantCand.id })?.delta) || 0;
expectNear('P0-01 fantasy sim ID-stable', simA, simB, 1e-9);
expectTrue('P0-01 fantasy sim > 0', simA > 0.05);

// 5) Missing subgenres
const thinRows = Array.from({ length: 10 }, (_, i) => ({
  id: `thin-${i}`,
  genres: ['fantasy', 'adventure'],
  overview: 'No subs',
}));
const thin = profileFrom(thinRows);
expectTrue('thin metadata scores', totalFor(thin) > 0.3);
expectNear('thin fantasy spec 1', api.genreSpecificityWeight('fantasy', thin), 1, 1e-9);

// 6) Interest key still order-stable
expect(
  'interestKey order',
  api.interestKeyFromGenres(['crime', 'thriller', 'mystery']),
  api.interestKeyFromGenres(['mystery', 'crime', 'thriller'])
);

const passed = checks.filter((c) => c.pass).length;
console.log(`\nP0 specificity checks ${passed}/${checks.length} passed`);
if (checks.some((c) => !c.pass)) process.exitCode = 1;
else console.log('P0 specificity checks passed');
