/**
 * P0-04 final correction — intra-interest subgenre diversity under the 8-seed cap.
 * Equal-weight mythology majority must not drop a unique epic seed by ID order.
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
    'scoreCandidateBreakdown',
    'scoreItemSimilarity',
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
function expectNear(name, actual, expected, eps = 1e-9) {
  const pass = Number.isFinite(actual) && Math.abs(actual - expected) <= eps;
  checks.push({ name, pass, actual, expected });
  if (!pass) console.error(`FAIL ${name}: got ${actual} expected ~${expected}`);
}

expectTrue('engine 4.9', api.PREFERENCE_ENGINE_VERSION === 4.9);
expect('max positive seeds 8', api.RELEVANCE_MAX_POSITIVE_SEEDS, 8);

function makeFantasy(id, subgenres) {
  return {
    id,
    genres: ['fantasy', 'adventure', 'drama'],
    subgenres: Array.isArray(subgenres) ? subgenres : [subgenres],
    overview: `Fantasy ${id}`,
  };
}

function makeCrime(id, subgenres = ['organized-crime']) {
  return {
    id,
    genres: ['crime', 'drama', 'thriller'],
    subgenres: Array.isArray(subgenres) ? subgenres : [subgenres],
    overview: `Crime ${id}`,
  };
}

function buildProfile(entries) {
  const catalog = {};
  const movies = {};
  entries.forEach(({ media, rating }) => {
    catalog[media.id] = media;
    movies[media.id] = { watched: true, saved: true, rating };
  });
  return api.buildPreferenceProfile({ movies }, {
    mediaKind: 'movie',
    resolveMovie: (id) => catalog[id] || null,
  });
}

function seedSubCounts(profile) {
  const counts = {};
  (profile.similarityIndex?.positive || []).forEach((seed) => {
    const key = (seed.subgenres || []).slice().sort().join('|') || '__none__';
    counts[key] = (counts[key] || 0) + 1;
  });
  return counts;
}

function fantasyMythEpicProfile(epicId) {
  const entries = [];
  for (let i = 0; i < 9; i += 1) {
    entries.push({
      media: makeFantasy(`myth-${String(i).padStart(2, '0')}`, ['mythology']),
      rating: 10,
    });
  }
  entries.push({ media: makeFantasy(epicId, ['epic']), rating: 10 });
  return buildProfile(entries);
}

const epicCand = {
  id: 'cand-epic',
  genres: ['fantasy', 'adventure'],
  subgenres: ['epic'],
  overview: 'Epic holdout',
};

const late = fantasyMythEpicProfile('zz-epic');
const early = fantasyMythEpicProfile('aa-epic');
const lateSeeds = late.similarityIndex.positive;
const earlySeeds = early.similarityIndex.positive;

expect('seed cap late', lateSeeds.length, 8);
expect('seed cap early', earlySeeds.length, 8);
expectTrue('late keeps epic facet', lateSeeds.some((s) => (s.subgenres || []).includes('epic')));
expectTrue('early keeps epic facet', earlySeeds.some((s) => (s.subgenres || []).includes('epic')));
expectTrue(
  'mythology still majority late',
  (seedSubCounts(late).mythology || 0) >= 6
);
expectTrue(
  'mythology still majority early',
  (seedSubCounts(early).mythology || 0) >= 6
);

const lateTotal = api.scoreCandidateBreakdown(epicCand, late, { id: epicCand.id }).total;
const earlyTotal = api.scoreCandidateBreakdown(epicCand, early, { id: epicCand.id }).total;
expectNear('epic candidate total ID-stable', lateTotal, earlyTotal, 1e-9);
expectTrue('epic candidate total finite', Number.isFinite(lateTotal) && lateTotal > 0);

const lateSim = Number(api.scoreItemSimilarity(epicCand, late, { id: epicCand.id })?.delta) || 0;
const earlySim = Number(api.scoreItemSimilarity(epicCand, early, { id: epicCand.id })?.delta) || 0;
expectNear('epic similarity ID-stable', lateSim, earlySim, 1e-9);

// Missing metadata fallback: seeds without subgenres still fill seats.
const missing = buildProfile([
  ...Array.from({ length: 6 }, (_, i) => ({
    media: {
      id: `bare-${i}`,
      genres: ['fantasy', 'adventure'],
      overview: `bare ${i}`,
    },
    rating: 10,
  })),
  { media: makeFantasy('has-epic', ['epic']), rating: 10 },
  { media: makeFantasy('has-myth', ['mythology']), rating: 10 },
]);
expect('missing-meta seed cap', missing.similarityIndex.positive.length, 8);
expectTrue(
  'missing-meta keeps epic',
  missing.similarityIndex.positive.some((s) => (s.subgenres || []).includes('epic'))
);
expectTrue(
  'missing-meta keeps mythology',
  missing.similarityIndex.positive.some((s) => (s.subgenres || []).includes('mythology'))
);

// 20 crime + 5 fantasy control: minority fantasy seats preserved, epic facet not required here.
const crimeFantasy = buildProfile([
  ...Array.from({ length: 20 }, (_, i) => ({
    media: makeCrime(`c-${String(i).padStart(2, '0')}`),
    rating: 10,
  })),
  ...Array.from({ length: 5 }, (_, i) => ({
    media: makeFantasy(`f-${String(i).padStart(2, '0')}`, ['epic', 'sword-and-sorcery']),
    rating: 10,
  })),
]);
const cfCounts = {};
crimeFantasy.similarityIndex.positive.forEach((seed) => {
  const key = seed.interestKey || '?';
  cfCounts[key] = (cfCounts[key] || 0) + 1;
});
const crimeSeats = cfCounts['pair:crime|thriller'] || 0;
const fantSeats = cfCounts['pair:adventure|fantasy'] || 0;
expect('crime+fantasy total seeds', crimeSeats + fantSeats, 8);
expectTrue('crime majority seats', crimeSeats > fantSeats);
expectTrue('fantasy minority kept', fantSeats >= 1 && fantSeats <= 4);

// Multi-facet within cluster: dark-fantasy singleton must survive equal-weight majority.
const multi = buildProfile([
  ...Array.from({ length: 8 }, (_, i) => ({
    media: makeFantasy(`m-${i}`, ['mythology']),
    rating: 10,
  })),
  { media: makeFantasy('dark-zz', ['dark-fantasy']), rating: 10 },
  { media: makeFantasy('epic-aa', ['epic']), rating: 10 },
]);
expect('multi facet seed cap', multi.similarityIndex.positive.length, 8);
expectTrue(
  'keeps dark-fantasy',
  multi.similarityIndex.positive.some((s) => (s.subgenres || []).includes('darkfantasy'))
);
expectTrue(
  'keeps epic among three facets',
  multi.similarityIndex.positive.some((s) => (s.subgenres || []).includes('epic'))
);

const failed = checks.filter((row) => !row.pass);
console.log({
  lateTotal,
  earlyTotal,
  lateSim,
  earlySim,
  lateSubs: seedSubCounts(late),
  crimeFantasySeats: { crimeSeats, fantSeats },
});
console.log(`\nP0 seed-subgenre-diversity checks ${checks.length - failed.length}/${checks.length} passed`);
if (failed.length) {
  process.exitCode = 1;
} else {
  console.log('P0 seed-subgenre-diversity checks passed');
}
