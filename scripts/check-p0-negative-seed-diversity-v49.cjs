/**
 * P0 Fix 05 — negative seed diversity (interestKey + subgenre facets, cap 6).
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
    'RELEVANCE_MAX_NEGATIVE_SEEDS',
    'RELEVANCE_MAX_POSITIVE_SEEDS',
    'buildPreferenceProfile',
    'scoreItemSimilarity',
    'scoreCandidateBreakdown',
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
expect('max negative seeds 6', api.RELEVANCE_MAX_NEGATIVE_SEEDS, 6);
expect('max positive seeds 8', api.RELEVANCE_MAX_POSITIVE_SEEDS, 8);

const GENRE_FIXTURES = {
  crime: { genres: ['crime', 'drama', 'thriller'], subgenres: ['organized-crime'] },
  comedy: { genres: ['comedy'], subgenres: ['sitcom'] },
  drama: { genres: ['drama'], subgenres: ['melodrama'] },
  romance: { genres: ['romance', 'drama'], subgenres: ['romantic-drama'] },
  horror: { genres: ['horror'], subgenres: ['supernatural'] },
  thriller: { genres: ['thriller', 'mystery'], subgenres: ['psychological-thriller'] },
  scifi: { genres: ['sciencefiction', 'thriller'], subgenres: ['space'] },
  fantasy: { genres: ['fantasy', 'adventure'], subgenres: ['epic'] },
  family: { genres: ['family', 'animation'], subgenres: ['kids'] },
  action: { genres: ['action', 'adventure'], subgenres: ['martial-arts'] },
  animation: { genres: ['animation', 'comedy'], subgenres: ['adult-animation'] },
};

function makeMedia(kind, id, subOverride) {
  const base = GENRE_FIXTURES[kind];
  if (!base) throw new Error(`unknown kind ${kind}`);
  return {
    id,
    genres: base.genres.slice(),
    subgenres: subOverride === null
      ? undefined
      : (subOverride || base.subgenres).slice(),
    overview: `${kind} ${id}`,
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

function negKeyCounts(profile) {
  const counts = {};
  (profile.similarityIndex?.negative || []).forEach((seed) => {
    const key = seed.interestKey || '?';
    counts[key] = (counts[key] || 0) + 1;
  });
  return counts;
}

function simDelta(profile, media) {
  return Number(api.scoreItemSimilarity(media, profile, { id: media.id })?.delta) || 0;
}

function negContrib(profile, media) {
  return Number(api.scoreItemSimilarity(media, profile, { id: media.id })?.negativeContribution) || 0;
}

// --- 20 Crime + 5 Sci-Fi negatives, ID order flip ---
function crimeScifiNeg(crimePrefix, scifiPrefix, crimeRating = 2, scifiRating = 2) {
  const entries = [
    { media: makeMedia('fantasy', 'pos-anchor'), rating: 10 },
  ];
  for (let i = 0; i < 20; i += 1) {
    entries.push({
      media: makeMedia('crime', `${crimePrefix}-c-${String(i).padStart(2, '0')}`),
      rating: crimeRating,
    });
  }
  for (let i = 0; i < 5; i += 1) {
    entries.push({
      media: makeMedia('scifi', `${scifiPrefix}-s-${String(i).padStart(2, '0')}`),
      rating: scifiRating,
    });
  }
  return buildProfile(entries);
}

const scifiCand = makeMedia('scifi', 'cand-scifi');
const lateScifi = crimeScifiNeg('aa', 'zz');
const earlyScifi = crimeScifiNeg('zz', 'aa');
const lateKeys = negKeyCounts(lateScifi);
const earlyKeys = negKeyCounts(earlyScifi);
const lateDelta = simDelta(lateScifi, scifiCand);
const earlyDelta = simDelta(earlyScifi, scifiCand);
const lateNeg = negContrib(lateScifi, scifiCand);
const earlyNeg = negContrib(earlyScifi, scifiCand);

expect('neg cap late', lateScifi.similarityIndex.negative.length, 6);
expect('neg cap early', earlyScifi.similarityIndex.negative.length, 6);
expectTrue('late keeps scifi neg', (lateKeys['pair:sciencefiction|thriller'] || 0) >= 1);
expectTrue('early keeps scifi neg', (earlyKeys['pair:sciencefiction|thriller'] || 0) >= 1);
expectTrue('late crime majority', (lateKeys['pair:crime|thriller'] || 0)
  > (lateKeys['pair:sciencefiction|thriller'] || 0));
expectTrue('not forced equal late', JSON.stringify(lateKeys) !== JSON.stringify({
  'pair:crime|thriller': 3,
  'pair:sciencefiction|thriller': 3,
}));
expectNear('scifi delta ID-stable', lateDelta, earlyDelta, 1e-9);
expectNear('scifi negContrib ID-stable', lateNeg, earlyNeg, 1e-9);
expectTrue('scifi still penalized', lateNeg > 0.05);

console.log({
  lateKeys,
  earlyKeys,
  lateDelta,
  earlyDelta,
  lateNeg,
  earlyNeg,
});

// --- Single negative genre ---
const single = buildProfile([
  { media: makeMedia('fantasy', 'pos-1'), rating: 10 },
  ...Array.from({ length: 10 }, (_, i) => ({
    media: makeMedia('horror', `h-${i}`),
    rating: 2,
  })),
]);
expect('single neg cap', single.similarityIndex.negative.length, 6);
expect(
  'single neg all horror-ish',
  Object.keys(negKeyCounts(single)).length,
  1
);

// --- Three negative interest clusters ---
const three = buildProfile([
  { media: makeMedia('fantasy', 'pos-2'), rating: 10 },
  ...Array.from({ length: 8 }, (_, i) => ({ media: makeMedia('crime', `3c-${i}`), rating: 2 })),
  ...Array.from({ length: 8 }, (_, i) => ({ media: makeMedia('horror', `3h-${i}`), rating: 2 })),
  ...Array.from({ length: 8 }, (_, i) => ({ media: makeMedia('romance', `3r-${i}`), rating: 2 })),
]);
const threeKeys = negKeyCounts(three);
expect('three neg seed cap', three.similarityIndex.negative.length, 6);
expectTrue('three keeps crime', (threeKeys['pair:crime|thriller'] || 0) >= 1);
expectTrue('three keeps horror', (threeKeys['genre:horror'] || 0) >= 1);
expectTrue(
  'three keeps romance',
  (threeKeys['genre:romance'] || threeKeys['pair:drama|romance'] || 0) >= 1
);
expect('three covers 3 interests', Object.keys(threeKeys).length, 3);

// --- Different rating strengths (stronger scifi dislike) ---
const strongScifi = crimeScifiNeg('mm', 'nn', 4, 1);
const strongKeys = negKeyCounts(strongScifi);
expectTrue(
  'stronger minority can gain seats',
  (strongKeys['pair:sciencefiction|thriller'] || 0)
    >= (lateKeys['pair:sciencefiction|thriller'] || 0)
);

// --- Missing subgenre on negatives ---
const missing = buildProfile([
  { media: makeMedia('fantasy', 'pos-3'), rating: 10 },
  ...Array.from({ length: 8 }, (_, i) => ({
    media: makeMedia('crime', `bare-c-${i}`, null),
    rating: 2,
  })),
  ...Array.from({ length: 4 }, (_, i) => ({
    media: makeMedia('scifi', `bare-s-${i}`, null),
    rating: 2,
  })),
]);
expect('missing-sub neg cap', missing.similarityIndex.negative.length, 6);
const missKeys = negKeyCounts(missing);
expectTrue('missing-sub keeps scifi', (missKeys['pair:sciencefiction|thriller'] || 0) >= 1);

// --- Intra-neg subgenre diversity (mythology vs epic under scifi? use fantasy negs) ---
const facet = buildProfile([
  { media: makeMedia('crime', 'pos-ok'), rating: 9 },
  ...Array.from({ length: 8 }, (_, i) => ({
    media: makeMedia('fantasy', `myth-${i}`, ['mythology']),
    rating: 2,
  })),
  { media: makeMedia('fantasy', 'zz-epic-neg', ['epic']), rating: 2 },
  { media: makeMedia('fantasy', 'aa-epic-neg', ['epic']), rating: 2 },
]);
const facetA = buildProfile([
  { media: makeMedia('crime', 'pos-ok2'), rating: 9 },
  ...Array.from({ length: 8 }, (_, i) => ({
    media: makeMedia('fantasy', `mythb-${i}`, ['mythology']),
    rating: 2,
  })),
  { media: makeMedia('fantasy', 'aa-only-epic', ['epic']), rating: 2 },
]);
expectTrue(
  'neg facet keeps epic zz',
  facet.similarityIndex.negative.some((s) => (s.subgenres || []).includes('epic'))
);
expectTrue(
  'neg facet keeps epic aa',
  facetA.similarityIndex.negative.some((s) => (s.subgenres || []).includes('epic'))
);
const epicCand = makeMedia('fantasy', 'cand-epic', ['epic']);
expectNear(
  'neg epic penalty ID-stable',
  negContrib(facet, epicCand),
  negContrib(facetA, epicCand),
  1e-6
);

// --- Mixed pos/neg across supported genres ---
const kinds = Object.keys(GENRE_FIXTURES);
kinds.forEach((kind, idx) => {
  const entries = [
    { media: makeMedia(kind, `mix-pos-${kind}`), rating: 10 },
    { media: makeMedia(kinds[(idx + 1) % kinds.length], `mix-neg-${kind}`), rating: 2 },
  ];
  // pad with another positive so cold-start unlikely
  entries.push({ media: makeMedia(kind, `mix-pos2-${kind}`), rating: 9 });
  const p = buildProfile(entries);
  expectTrue(`mix ${kind} builds`, Boolean(p?.similarityIndex));
  expectTrue(
    `mix ${kind} has <=6 neg`,
    (p.similarityIndex.negative || []).length <= 6
  );
  expectTrue(
    `mix ${kind} has <=8 pos`,
    (p.similarityIndex.positive || []).length <= 8
  );
});

// --- Positive path regression smoke (20c+5f positives still diversified) ---
const posControl = buildProfile([
  ...Array.from({ length: 20 }, (_, i) => ({ media: makeMedia('crime', `pc-${i}`), rating: 10 })),
  ...Array.from({ length: 5 }, (_, i) => ({ media: makeMedia('fantasy', `pf-${i}`), rating: 10 })),
]);
const posCounts = {};
posControl.similarityIndex.positive.forEach((seed) => {
  const key = seed.interestKey || '?';
  posCounts[key] = (posCounts[key] || 0) + 1;
});
expect('pos control seed cap', posControl.similarityIndex.positive.length, 8);
expectTrue('pos control fantasy kept', (posCounts['pair:adventure|fantasy'] || 0) >= 1);
expectTrue(
  'pos control crime majority',
  (posCounts['pair:crime|thriller'] || 0) > (posCounts['pair:adventure|fantasy'] || 0)
);

const failed = checks.filter((row) => !row.pass);
console.log(`\nP0 negative-seed-diversity checks ${checks.length - failed.length}/${checks.length} passed`);
if (failed.length) {
  process.exitCode = 1;
} else {
  console.log('P0 negative-seed-diversity checks passed');
}
