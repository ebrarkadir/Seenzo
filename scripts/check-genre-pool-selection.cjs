/**
 * Discover genre-pool selection: skip drama, keep distinctive positives (fantasy/crime).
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
  ['src/tracking/status.js', 'src/tracking/itemSimilarity.js', 'src/tracking/semanticRelevance.js', 'src/tracking/preferenceProfile.js'],
  [
    'buildPreferenceProfile',
    'preferenceGenrePoolSlugs',
    'scoreCandidate',
    'rankCandidates',
    'WATCHLIST_SORT_FOR_YOU',
  ].join(', ')
);

const checks = [];
function expect(name, actual, expected = true) {
  checks.push({
    name,
    pass: JSON.stringify(actual) === JSON.stringify(expected),
    actual,
    expected,
  });
}

function expectTrue(name, actual) {
  expect(name, Boolean(actual), true);
}

// Legacy buggy selection: top2 then skip drama (can miss 3rd distinctive genre).
function legacyGenrePool(profile) {
  const out = [];
  (profile.topPositiveGenres || []).slice(0, 2).forEach((genre) => {
    if (genre === 'drama') return;
    out.push(genre);
  });
  return out;
}

const catalog = {
  bb: { id: 'bb', title: 'Breaking Bad', genres: ['crime', 'drama', 'thriller'], traktId: '1' },
  got: { id: 'got', title: 'Game of Thrones', genres: ['drama', 'fantasy', 'adventure'], traktId: '2' },
  hotd: { id: 'hotd', title: 'House of the Dragon', genres: ['drama', 'fantasy', 'action', 'adventure'], traktId: '3' },
  mob: { id: 'mob', title: 'MobLand', genres: ['crime', 'drama'], traktId: '4' },
  rop: { id: 'rop', title: 'Rings of Power', genres: ['action', 'adventure', 'drama', 'fantasy'], traktId: '5' },
  sp: { id: 'sp', title: 'South Park', genres: ['animation', 'comedy'], traktId: '6' },
  vq: { id: 'vq', title: 'VisionQuest', genres: ['drama'], traktId: '7' },
  mindhunter: { id: 'mh', title: 'Mindhunter', genres: ['crime', 'drama', 'thriller'] },
  ozark: { id: 'oz', title: 'Ozark', genres: ['crime', 'drama', 'thriller'] },
  witcher: { id: 'witcher', title: 'The Witcher', genres: ['drama', 'action', 'adventure', 'fantasy'] },
  wot: { id: 'wot', title: 'Wheel of Time', genres: ['drama', 'fantasy', 'adventure'] },
  sab: { id: 'sab', title: 'Shadow and Bone', genres: ['drama', 'fantasy', 'action', 'adventure'] },
  percy: { id: 'percy', title: 'Percy Jackson', genres: ['action', 'adventure', 'fantasy', 'family'] },
};
const resolve = (id) => catalog[id] || Object.values(catalog).find((item) => item.id === id) || null;

// Balanced / user-like hybrid profile
const hybridState = {
  shows: {
    bb: { intent: 'watching', watchedEpisodeIds: [], rating: 10 },
    got: { intent: 'watching', watchedEpisodeIds: ['e'], rating: 10 },
    hotd: { intent: 'watching', watchedEpisodeIds: [], rating: 9 },
    mob: { intent: 'watching', watchedEpisodeIds: [], rating: 8 },
    rop: { intent: 'watching', watchedEpisodeIds: [], rating: 7 },
    vq: { intent: 'watching', watchedEpisodeIds: [], rating: 3 },
    sp: { intent: 'watching', watchedEpisodeIds: [], rating: 2 },
  },
  showRatings: {},
};
const hybrid = api.buildPreferenceProfile(hybridState, { mediaKind: 'show', resolveShow: resolve });
expectTrue('hybrid ready', hybrid.ready);
expectTrue('hybrid fantasy positive', hybrid.genreAffinity.fantasy > 0);
expectTrue('hybrid crime positive', hybrid.genreAffinity.crime > 0);
const hybridPool = api.preferenceGenrePoolSlugs(hybrid);
const hybridLegacy = legacyGenrePool(hybrid);
expectTrue('hybrid pool includes fantasy', hybridPool.includes('fantasy'));
expectTrue('hybrid pool includes crime', hybridPool.includes('crime'));
expectTrue('hybrid pool skips drama', !hybridPool.includes('drama'));
expectTrue(
  'fixed pool recovers fantasy missed by legacy top2-skip',
  hybridLegacy.includes('fantasy') || hybridPool.includes('fantasy')
);
expectTrue(
  'legacy could miss fantasy while fixed keeps it',
  !hybridLegacy.includes('fantasy') ? hybridPool.includes('fantasy') : true
);

// Strong fantasy-only ratings
const fantasyState = {
  shows: {
    got: { intent: 'watching', watchedEpisodeIds: [], rating: 10 },
    hotd: { intent: 'watching', watchedEpisodeIds: [], rating: 10 },
    rop: { intent: 'watching', watchedEpisodeIds: [], rating: 9 },
  },
  showRatings: {},
};
const fantasy = api.buildPreferenceProfile(fantasyState, { mediaKind: 'show', resolveShow: resolve });
const fantasyPool = api.preferenceGenrePoolSlugs(fantasy);
expectTrue('fantasy profile pool has fantasy', fantasyPool.includes('fantasy'));
expectTrue('fantasy profile pool skips drama', !fantasyPool.includes('drama'));
const fantasyRank = api.rankCandidates(
  [catalog.mindhunter, catalog.ozark, catalog.witcher, catalog.wot, catalog.sab, catalog.percy],
  {
    profile: fantasy,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item,
  }
).map((item) => item.id);
expectTrue(
  'fantasy profile ranks fantasy titles above crime',
  fantasyRank.indexOf('witcher') < fantasyRank.indexOf('mh')
    && fantasyRank.indexOf('wot') < fantasyRank.indexOf('oz')
);

// Strong crime-only ratings
const crimeState = {
  shows: {
    bb: { intent: 'watching', watchedEpisodeIds: [], rating: 10 },
    mob: { intent: 'watching', watchedEpisodeIds: [], rating: 9 },
    mindhunter: { intent: 'watching', watchedEpisodeIds: [], rating: 9 },
  },
  showRatings: {},
};
const crime = api.buildPreferenceProfile(crimeState, {
  mediaKind: 'show',
  resolveShow: (id) => catalog[id] || catalog.mindhunter,
});
// mindhunter key in state is wrong - fix resolve for mh id
const crimeResolve = (id) => {
  if (id === 'mindhunter') return catalog.mindhunter;
  return catalog[id] || null;
};
const crimeFixed = api.buildPreferenceProfile({
  shows: {
    bb: { intent: 'watching', watchedEpisodeIds: [], rating: 10 },
    mob: { intent: 'watching', watchedEpisodeIds: [], rating: 9 },
    mh: { intent: 'watching', watchedEpisodeIds: [], rating: 8 },
  },
  showRatings: {},
}, {
  mediaKind: 'show',
  resolveShow: (id) => (id === 'mh' ? catalog.mindhunter : catalog[id]),
});
const crimePool = api.preferenceGenrePoolSlugs(crimeFixed);
expectTrue('crime profile pool has crime', crimePool.includes('crime'));
expectTrue('crime profile pool skips drama', !crimePool.includes('drama'));
const crimeRank = api.rankCandidates(
  [catalog.mindhunter, catalog.ozark, catalog.witcher, catalog.wot, catalog.sab],
  {
    profile: crimeFixed,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item,
  }
).map((item) => item.id);
expectTrue(
  'crime profile ranks crime above fantasy',
  crimeRank.indexOf('mh') < crimeRank.indexOf('witcher')
    && crimeRank.indexOf('oz') < crimeRank.indexOf('wot')
);

// Drama-first top positives must still expand non-drama genres
const dramaHeavy = {
  ready: true,
  topPositiveGenres: ['drama', 'fantasy', 'crime', 'adventure'],
};
expect(
  'drama-first still yields fantasy+crime (adventure soft-broad skipped)',
  api.preferenceGenrePoolSlugs(dramaHeavy),
  ['fantasy', 'crime']
);
expect(
  'legacy drama-first only yields fantasy (wastes slot)',
  legacyGenrePool(dramaHeavy),
  ['fantasy']
);

const catalogSource = fs.readFileSync(path.join(__dirname, '..', 'src/services/trakt/catalog.js'), 'utf8');
expectTrue('catalog uses preferenceGenrePoolSlugs', catalogSource.includes('preferenceGenrePoolSlugs'));
expectTrue('catalog no longer slices topPositiveGenres to 2 inline', !catalogSource.includes('topPositiveGenres || []).slice(0, 2)'));

const failed = checks.filter((item) => !item.pass);
if (failed.length) {
  failed.forEach((item) => {
    console.error(`FAIL ${item.name}: expected ${JSON.stringify(item.expected)} got ${JSON.stringify(item.actual)}`);
  });
  process.exit(1);
}

console.log('Hybrid pool', hybridPool, 'legacy', hybridLegacy);
console.log('Fantasy pool', fantasyPool, 'rank', fantasyRank);
console.log('Crime pool', crimePool, 'rank', crimeRank);
console.log(`Genre pool selection checks passed (${checks.length})`);
