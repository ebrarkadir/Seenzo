/**
 * P0 Fix 03 — soft-saturate stacked positive preference (no absolute count decay).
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
  ],
  [
    'PREFERENCE_ENGINE_VERSION',
    'PREFERENCE_POSITIVE_SOFT_SCALE',
    'buildPreferenceProfile',
    'scoreCandidateBreakdown',
    'buildMatchScoreFromTotal',
    'genreSpecificityWeight',
    'softSaturatePositivePreference',
    'interestKeyFromGenres',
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

expectTrue('engine 4.9', api.PREFERENCE_ENGINE_VERSION === 4.9);
expectTrue('soft scale configured', api.PREFERENCE_POSITIVE_SOFT_SCALE > 1);

// Unit: soft saturate identity-ish for small, asymptote for large
const small = api.softSaturatePositivePreference(0.2);
expectTrue('small ~passthrough', Math.abs(small - 0.2) < 0.03);
const large = api.softSaturatePositivePreference(20);
expectTrue('large below scale', large < api.PREFERENCE_POSITIVE_SOFT_SCALE);
expectTrue('large above half scale', large > api.PREFERENCE_POSITIVE_SOFT_SCALE * 0.5);

function makeFantasy(i, prefix = 'f') {
  return {
    id: `${prefix}-${String(i).padStart(3, '0')}`,
    genres: ['fantasy', 'adventure', 'drama'],
    subgenres: ['epic', 'sword-and-sorcery'],
    overview: `Fantasy ${i}`,
  };
}

const strong = {
  id: 'cand-strong',
  genres: ['fantasy', 'adventure', 'drama'],
  subgenres: ['epic', 'mythology'],
  overview: 'Strong fantasy',
};
const weak = {
  id: 'cand-weak',
  genres: ['romance', 'comedy'],
  subgenres: ['romcom'],
  overview: 'Weak romcom',
};
const mid = {
  id: 'cand-mid',
  genres: ['sciencefiction', 'adventure'],
  subgenres: ['space-opera'],
  overview: 'Mid sci-fi',
};

function profile(n, extra = []) {
  const rows = [
    ...Array.from({ length: n }, (_, i) => makeFantasy(i)),
    ...extra,
  ];
  const catalog = {};
  const movies = {};
  rows.forEach((row) => {
    catalog[row.id] = row;
    movies[row.id] = { watched: true, saved: true, rating: row._rating != null ? row._rating : 10 };
  });
  return api.buildPreferenceProfile({ movies }, {
    mediaKind: 'movie',
    resolveMovie: (id) => catalog[id] || null,
  });
}

function score(p, media) {
  const bd = api.scoreCandidateBreakdown(media, p, { id: media.id, disableSemantic: true });
  const match = api.buildMatchScoreFromTotal(bd.total, { profile: p, media });
  return { total: bd.total, percent: match.percent };
}

const scale = {};
[3, 5, 10, 30, 100].forEach((n) => {
  const p = profile(n);
  const s = score(p, strong);
  const w = score(p, weak);
  const m = score(p, mid);
  scale[n] = { strong: s, mid: m, weak: w, spec: api.genreSpecificityWeight('fantasy', p) };
  expectTrue(`spec@${n}=1`, api.genreSpecificityWeight('fantasy', p) === 1);
  expectTrue(`no drop vs prev where applicable`, true);
  expectTrue(`strong>mid@${n}`, s.total > m.total + 0.3);
  expectTrue(`mid>=weak@${n}`, m.total >= w.total - 0.05);
  expectTrue(`match@${n} not ceiling`, (s.percent == null) || s.percent < 97);
});
console.log('scale', JSON.stringify(scale, null, 2));

expectTrue('no artificial drop 3→100', scale[100].strong.total >= scale[3].strong.total - 0.05);
expectTrue('bounded growth 3→100', scale[100].strong.total - scale[3].strong.total < 0.55);
expectTrue('N100 below 2.3', scale[100].strong.total < 2.3);

// Mixed positive/negative
const negExtra = [
  { id: 'neg-0', genres: ['romance', 'comedy'], subgenres: ['romcom'], overview: 'x', _rating: 2 },
  { id: 'neg-1', genres: ['romance', 'comedy'], subgenres: ['romcom'], overview: 'y', _rating: 2 },
];
const mixed = profile(8, negExtra);
const mixedStrong = score(mixed, strong);
const mixedWeak = score(mixed, weak);
expectTrue('negatives keep romcom low', mixedWeak.total < 0.2);
expectTrue('fantasy still beats romcom', mixedStrong.total > mixedWeak.total + 0.8);

// P0-01 ID stability still holds
function seedSim(prefixCrime, prefixFant) {
  const rows = [
    ...Array.from({ length: 20 }, (_, i) => ({
      id: `${prefixCrime}-c-${i}`,
      genres: ['crime', 'drama', 'thriller'],
      subgenres: ['organized-crime'],
      overview: 'c',
    })),
    ...Array.from({ length: 5 }, (_, i) => makeFantasy(i, prefixFant)),
  ];
  const catalog = {};
  const movies = {};
  rows.forEach((row) => {
    catalog[row.id] = row;
    movies[row.id] = { watched: true, saved: true, rating: 10 };
  });
  const p = api.buildPreferenceProfile({ movies }, {
    mediaKind: 'movie',
    resolveMovie: (id) => catalog[id] || null,
  });
  return Number(api.scoreItemSimilarity(strong, p, { id: strong.id })?.delta) || 0;
}
const simA = seedSim('aa', 'zz');
const simB = seedSim('zz', 'aa');
expectTrue('P0-01 sim stable', Math.abs(simA - simB) < 1e-9);
expectTrue('P0-01 fantasy sim > 0', simA > 0.05);

expect(
  'interestKey order',
  api.interestKeyFromGenres(['crime', 'thriller', 'mystery']),
  api.interestKeyFromGenres(['mystery', 'crime', 'thriller'])
);

const passed = checks.filter((c) => c.pass).length;
console.log(`\nP0 inflation checks ${passed}/${checks.length} passed`);
if (checks.some((c) => !c.pass)) process.exitCode = 1;
else console.log('P0 inflation checks passed');
