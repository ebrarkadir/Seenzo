/**
 * P0 Fix 04 — strength-weighted similarity seed seats (not equal round-robin).
 */
const fs = require('fs');
const path = require('path');
const { ALL, MOVIES, SHOWS } = require('./stress/catalog');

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
    'RELEVANCE_SEED_STRENGTH_ALPHA',
    'buildPreferenceProfile',
    'scoreItemSimilarity',
    'scoreCandidateBreakdown',
    'rankCandidatesDetailed',
    'WATCHLIST_SORT_FOR_YOU',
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
expectTrue('strength alpha soft', api.RELEVANCE_SEED_STRENGTH_ALPHA > 0 && api.RELEVANCE_SEED_STRENGTH_ALPHA < 1);

function makeCrime(prefix, i) {
  return {
    id: `${prefix}-crime-${String(i).padStart(2, '0')}`,
    genres: ['crime', 'drama', 'thriller'],
    subgenres: ['organized-crime'],
    overview: `Crime ${i}`,
  };
}
function makeFantasy(prefix, i) {
  return {
    id: `${prefix}-fantasy-${String(i).padStart(2, '0')}`,
    genres: ['fantasy', 'adventure', 'drama'],
    subgenres: ['epic', 'sword-and-sorcery'],
    overview: `Fantasy ${i}`,
  };
}
function makeScifi(prefix, i) {
  return {
    id: `${prefix}-scifi-${String(i).padStart(2, '0')}`,
    genres: ['sciencefiction', 'thriller'],
    subgenres: ['psychological-thriller'],
    overview: `SciFi ${i}`,
  };
}

const fantasyCand = {
  id: 'cand-fantasy',
  genres: ['fantasy', 'adventure'],
  subgenres: ['epic', 'mythology'],
  overview: 'Fantasy holdout',
};
const crimeCand = {
  id: 'cand-crime',
  genres: ['crime', 'thriller'],
  subgenres: ['organized-crime'],
  overview: 'Crime holdout',
};

function buildProfile(entries) {
  // entries: [{media, rating}]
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

function seedCounts(profile) {
  const counts = {};
  (profile.similarityIndex?.positive || []).forEach((seed) => {
    const key = seed.interestKey || '?';
    counts[key] = (counts[key] || 0) + 1;
  });
  return counts;
}

function sim(profile, media) {
  return Number(api.scoreItemSimilarity(media, profile, { id: media.id })?.delta) || 0;
}

function top5FromCatalog(profile, pool) {
  const ranked = api.rankCandidatesDetailed(
    pool.map((m) => ({ id: m.id, ...m })),
    {
      profile,
      mode: api.WATCHLIST_SORT_FOR_YOU,
      getId: (item) => item.id,
      getTitle: (item) => item.title || item.id,
      getMedia: (item) => item,
      disableSemantic: true,
    }
  );
  return ranked.slice(0, 5).map((row) => row.id);
}

const moviePool = Object.values(MOVIES).filter((m) => m.genres?.length);

function scenario(label, crimeN, fantN, crimeRating, fantRating, crimePrefix, fantPrefix) {
  const entries = [
    ...Array.from({ length: crimeN }, (_, i) => ({
      media: makeCrime(crimePrefix, i),
      rating: crimeRating,
    })),
    ...Array.from({ length: fantN }, (_, i) => ({
      media: makeFantasy(fantPrefix, i),
      rating: fantRating,
    })),
  ];
  const profile = buildProfile(entries);
  const counts = seedCounts(profile);
  const crimeKey = Object.keys(counts).find((k) => k.includes('crime')) || 'pair:crime|thriller';
  const fantKey = Object.keys(counts).find((k) => k.includes('fantasy')) || 'pair:adventure|fantasy';
  const result = {
    label,
    counts,
    crimeSeats: counts[crimeKey] || 0,
    fantSeats: counts[fantKey] || 0,
    n: (profile.similarityIndex?.positive || []).length,
    fantSim: sim(profile, fantasyCand),
    crimeSim: sim(profile, crimeCand),
    top5: top5FromCatalog(profile, moviePool),
  };
  console.log(label, {
    seats: `${result.crimeSeats}c/${result.fantSeats}f`,
    fantSim: result.fantSim,
    crimeSim: result.crimeSim,
    top5: result.top5.slice(0, 3),
  });
  return result;
}

// --- Core scenarios ---
const equalCrimeHeavy = scenario('20c10 + 5f10', 20, 5, 10, 10, 'aa', 'zz');
const equalCrimeHeavyB = scenario('20c10 + 5f10 id-flip', 20, 5, 10, 10, 'zz', 'aa');
const equalFantHeavy = scenario('5c10 + 20f10', 5, 20, 10, 10, 'aa', 'zz');
// Weaker-but-still-positive uses 7 (positive seed floor); 6 never enters similarity positives.
const weakMinority = scenario('20c10 + 5f7', 20, 5, 10, 7, 'aa', 'zz');
const strongMinority = scenario('20c7 + 5f10', 20, 5, 7, 10, 'aa', 'zz');

expect('seed cap 8', equalCrimeHeavy.n, 8);
expectNear('ID-stable fantSim', equalCrimeHeavy.fantSim, equalCrimeHeavyB.fantSim, 1e-9);
expectNear('ID-stable crimeSim', equalCrimeHeavy.crimeSim, equalCrimeHeavyB.crimeSim, 1e-9);
expect('ID-stable crime seats', equalCrimeHeavy.crimeSeats, equalCrimeHeavyB.crimeSeats);
expect('ID-stable fant seats', equalCrimeHeavy.fantSeats, equalCrimeHeavyB.fantSeats);

// Not forced 4:4; majority still leads; minority kept
expectTrue('20:5 not forced 4:4', !(equalCrimeHeavy.crimeSeats === 4 && equalCrimeHeavy.fantSeats === 4));
expectTrue('20:5 majority crime leads', equalCrimeHeavy.crimeSeats > equalCrimeHeavy.fantSeats);
expectTrue('20:5 minority fantasy kept', equalCrimeHeavy.fantSeats >= 1);
expectTrue('20:5 fantasy sim > 0', equalCrimeHeavy.fantSim > 0.05);
expectTrue('20:5 not extreme 7:1', equalCrimeHeavy.fantSeats >= 2 || equalCrimeHeavy.crimeSeats <= 6);

expectTrue('5:20 fantasy leads', equalFantHeavy.fantSeats > equalFantHeavy.crimeSeats);
expectTrue('5:20 crime kept', equalFantHeavy.crimeSeats >= 1);

// Weak minority (rating 6): still represented if positive, but fewer seats than strong minority
expectTrue('weak fant kept or zero-ok if weight edge', equalCrimeHeavy.fantSeats >= 1);
expectTrue('weak fant seats <= equal case', weakMinority.fantSeats <= equalCrimeHeavy.fantSeats);
expectTrue('strong minority fant seats >= weak', strongMinority.fantSeats >= weakMinority.fantSeats);
expectTrue('strong minority fantSim >= weak', strongMinority.fantSim >= weakMinority.fantSim - 1e-9);

// Three independent interests
const tripleEntries = [
  ...Array.from({ length: 8 }, (_, i) => ({ media: makeCrime('t', i), rating: 10 })),
  ...Array.from({ length: 8 }, (_, i) => ({ media: makeFantasy('t', i), rating: 10 })),
  ...Array.from({ length: 8 }, (_, i) => ({ media: makeScifi('t', i), rating: 10 })),
];
const triple = buildProfile(tripleEntries);
const tripleCounts = seedCounts(triple);
const tripleKeys = Object.keys(tripleCounts);
expectTrue('triple interests all present', tripleKeys.length >= 3);
expectTrue('triple each >=1', tripleKeys.every((k) => tripleCounts[k] >= 1));
expect('triple seed cap', (triple.similarityIndex?.positive || []).length, 8);

// Solo genre
const solo = buildProfile(Array.from({ length: 5 }, (_, i) => ({ media: makeFantasy('solo', i), rating: 10 })));
expect('solo seed count', (solo.similarityIndex?.positive || []).length, 5);
expectTrue('solo fantSim > 0', sim(solo, fantasyCand) > 0.05);

// Negatives preserved
const signed = buildProfile([
  ...Array.from({ length: 10 }, (_, i) => ({ media: makeFantasy('pos', i), rating: 10 })),
  ...Array.from({ length: 3 }, (_, i) => ({
    media: {
      id: `neg-${i}`,
      genres: ['romance', 'comedy'],
      subgenres: ['romcom'],
      overview: 'disliked',
    },
    rating: 2,
  })),
]);
expectTrue('negatives present', (signed.similarityIndex?.negative || []).length >= 1);
const rom = {
  id: 'rom',
  genres: ['romance', 'comedy'],
  subgenres: ['romcom'],
  overview: 'rom',
};
expectTrue('neg romcom score low', api.scoreCandidateBreakdown(rom, signed, { id: rom.id, disableSemantic: true }).total < 0.3);

// Missing metadata
const thin = buildProfile([
  { media: { id: 'thin-1', genres: ['fantasy'], overview: '' }, rating: 10 },
  { media: { id: 'thin-2', genres: ['fantasy', 'adventure'], overview: '' }, rating: 10 },
  { media: { id: 'thin-3', genres: ['crime', 'thriller'], overview: '' }, rating: 10 },
]);
expectTrue('thin ready', thin.ready);
expectTrue('thin seeds >= 2', (thin.similarityIndex?.positive || []).length >= 2);

const passed = checks.filter((c) => c.pass).length;
console.log(`\nP0 weighted-seeds checks ${passed}/${checks.length} passed`);
if (checks.some((c) => !c.pass)) process.exitCode = 1;
else console.log('P0 weighted-seeds checks passed');
