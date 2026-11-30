/**
 * READ analysis of Android V4.3 fantasy-profile ranking.
 * Genres are documented Trakt-style public labels — NOT a live pool replay.
 * Does not mutate user/Supabase data.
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
    'rankCandidates',
    'scoreCandidateBreakdown',
    'scoreCandidatePreference',
    'preferenceGenrePoolSlugs',
    'relatedSeedLimitForProfile',
    'WATCHLIST_SORT_FOR_YOU',
    'RELEVANCE_BROAD_GENRES',
    'mediaGenres',
  ].join(', ')
);

function round(n, d = 4) {
  return Number(Number(n).toFixed(d));
}

/** Documented typical Trakt genre tags (editorial). Live IDs unknown. */
const SEEDS = {
  got: {
    id: 'got', title: 'Game of Thrones', traktId: '1390',
    genres: ['drama', 'fantasy', 'adventure'],
  },
  hotd: {
    id: 'hotd', title: 'House of the Dragon', traktId: '185385',
    genres: ['drama', 'fantasy', 'action', 'adventure'],
  },
  rop: {
    id: 'rop', title: 'The Rings of Power', traktId: '158735',
    genres: ['action', 'adventure', 'drama', 'fantasy'],
  },
  vq: {
    id: 'vq', title: 'VisionQuest', traktId: 'vq',
    genres: ['drama'],
  },
  bb: {
    id: 'bb', title: 'Breaking Bad', traktId: '1388',
    genres: ['crime', 'drama', 'thriller'],
  },
  mob: {
    id: 'mob', title: 'MobLand', traktId: 'mob',
    genres: ['crime', 'drama'],
  },
  sp: {
    id: 'sp', title: 'South Park', traktId: 'sp',
    genres: ['animation', 'comedy'],
  },
};

const DISCOVER = [
  { id: 'merlin', title: 'Merlin', genres: ['fantasy', 'adventure', 'drama'], note: 'live-action fantasy' },
  { id: 'frieren', title: "Frieren: Beyond Journey's End", genres: ['anime', 'fantasy', 'adventure', 'drama', 'action'], note: 'anime fantasy' },
  { id: 'onepiece', title: 'ONE PIECE (2023)', genres: ['action', 'adventure', 'fantasy', 'drama'], note: 'live-action adaptation' },
  { id: 'starfleet', title: 'Star Trek: Starfleet Academy', genres: ['sciencefiction', 'action', 'adventure', 'drama'], note: 'scifi — no fantasy' },
  { id: 'knight', title: 'A Knight of the Seven Kingdoms', genres: ['fantasy', 'drama', 'adventure'], note: 'GoT universe' },
  { id: 'fallout', title: 'Fallout', genres: ['sciencefiction', 'action', 'adventure', 'drama'], note: 'scifi — no fantasy' },
  { id: 'hdm', title: 'His Dark Materials', genres: ['fantasy', 'adventure', 'drama', 'family'], note: 'live-action fantasy' },
  { id: 'monarch', title: 'Monarch: Legacy of Monsters', genres: ['sciencefiction', 'action', 'adventure', 'drama'], note: 'scifi/kaiju' },
  { id: 'pendragon', title: 'The Pendragon Cycle', genres: ['fantasy', 'drama', 'adventure'], note: 'Arthurian fantasy' },
  { id: 'winterking', title: 'The Winter King', genres: ['drama', 'fantasy', 'adventure', 'war'], note: 'Arthurian fantasy' },
  { id: 'bloodorigin', title: 'The Witcher: Blood Origin', genres: ['fantasy', 'action', 'adventure', 'drama'], note: 'Witcher universe' },
  { id: 'blackclover', title: 'Black Clover', genres: ['anime', 'animation', 'action', 'adventure', 'fantasy'], note: 'anime fantasy' },
  { id: 'daemons', title: 'Daemons of the Shadow Realm', genres: ['anime', 'fantasy', 'adventure', 'action'], note: 'anime fantasy' },
  { id: 'avatar', title: 'Avatar: The Last Airbender (2024)', genres: ['action', 'adventure', 'fantasy', 'family'], note: 'live-action adaptation' },
  { id: 'jojo', title: "JoJo's Bizarre Adventure", genres: ['anime', 'animation', 'action', 'adventure', 'fantasy'], note: 'anime fantasy' },
  { id: 'maul', title: 'Star Wars: Maul – Shadow Lord', genres: ['sciencefiction', 'action', 'adventure', 'fantasy'], note: 'scifi+fantasy hybrid' },
];

const WATCHLIST = [
  { id: 'percy', title: 'Percy Jackson and the Olympians', genres: ['action', 'adventure', 'fantasy', 'family'] },
  { id: 'sab', title: 'Shadow and Bone', genres: ['drama', 'fantasy', 'action', 'adventure'] },
  { id: 'wot', title: 'The Wheel of Time', genres: ['drama', 'fantasy', 'adventure'] },
  { id: 'witcher', title: 'The Witcher', genres: ['drama', 'action', 'adventure', 'fantasy'] },
];

const ALL = { ...SEEDS };
[...DISCOVER, ...WATCHLIST].forEach((item) => { ALL[item.id] = item; });

const state = {
  shows: {
    got: { intent: 'watching', watchedEpisodeIds: ['e1', 'e2', 'e3'], rating: 10 },
    hotd: { intent: 'watching', watchedEpisodeIds: ['e1'], rating: 9 },
    rop: { intent: 'watching', watchedEpisodeIds: [], rating: 7 },
    vq: { intent: 'watching', watchedEpisodeIds: [], rating: 3 },
    bb: { intent: 'watching', watchedEpisodeIds: ['e1', 'e2'], rating: 2 },
    mob: { intent: 'watching', watchedEpisodeIds: [], rating: 2 },
    sp: { intent: 'watching', watchedEpisodeIds: [], rating: 2 },
  },
  showRatings: {},
};

const resolve = (id) => ALL[id] || null;
const profile = api.buildPreferenceProfile(state, { mediaKind: 'show', resolveShow: resolve });

console.log('=== ENGINE', api.PREFERENCE_ENGINE_VERSION, '===');
console.log('PROVENANCE: Editorial Trakt-like genres for diagnosis; NOT live Android pool replay.');
console.log('ready', profile.ready, 'confidence', profile.confidence);
console.log('topPositiveGenres', profile.topPositiveGenres);
console.log('genreAffinity (top)', Object.entries(profile.genreAffinity)
  .sort((a, b) => b[1] - a[1]).slice(0, 10)
  .map(([g, v]) => [g, round(v)]));
console.log('pairAffinity (top)', Object.entries(profile.pairAffinity)
  .sort((a, b) => b[1] - a[1]).slice(0, 8)
  .map(([g, v]) => [g, round(v)]));
console.log('clusters', (profile.interestClusters || []).map((c) => ({
  key: c.key, distinctive: c.distinctive, strength: round(c.strength), seeds: c.seedIds,
})));
console.log('topRatedSeeds', profile.topRatedSeeds);
console.log('genrePoolSlugs', api.preferenceGenrePoolSlugs(profile));
console.log('relatedSeedLimit', api.relatedSeedLimitForProfile(profile));
console.log('broad genres', [...api.RELEVANCE_BROAD_GENRES]);

function explain(item, relatedNeighborIds = null) {
  const b = api.scoreCandidateBreakdown(item, profile, {
    id: item.id,
    relatedNeighborIds,
  });
  const genres = api.mediaGenres(item);
  const hasFantasy = genres.includes('fantasy');
  const hasAnime = genres.includes('anime');
  const hasScifi = genres.includes('sciencefiction');
  return {
    id: item.id,
    title: item.title,
    genres,
    flags: { fantasy: hasFantasy, anime: hasAnime, scifi: hasScifi },
    total: round(b.total),
    preference: round(b.preference),
    similarity: round(b.similarity),
    semantic: round(b.semantic),
    note: item.note || '',
  };
}

console.log('\n=== DISCOVER observed order with CURRENT scores ===');
const discoverExplained = DISCOVER.map((item) => explain(item));
discoverExplained.forEach((row, i) => {
  console.log(
    `${String(i + 1).padStart(2)}. ${row.title.padEnd(42)} tot=${row.total} pref=${row.preference} sim=${row.similarity}`
    + ` F=${row.flags.fantasy ? 1 : 0} A=${row.flags.anime ? 1 : 0} SF=${row.flags.scifi ? 1 : 0}`
  );
});

const reranked = api.rankCandidates(DISCOVER, {
  profile,
  mode: api.WATCHLIST_SORT_FOR_YOU,
  getId: (x) => x.id,
  getTitle: (x) => x.title,
  getMedia: (x) => x,
}).map((x) => x.id);
console.log('\nDeterministic rerank of same 16:', reranked);

console.log('\n=== Non-fantasy in observed top8 ===');
discoverExplained.slice(0, 8).filter((r) => !r.flags.fantasy).forEach((r) => {
  console.log(' ', r.title, 'tot', r.total, 'genres', r.genres.join(','));
});

console.log('\n=== WATCHLIST For You ===');
const wlExplained = WATCHLIST.map((item) => explain(item));
const wlRank = api.rankCandidates(WATCHLIST, {
  profile,
  mode: api.WATCHLIST_SORT_FOR_YOU,
  getId: (x) => x.id,
  getTitle: (x) => x.title,
  getMedia: (x) => x,
}).map((x) => x.id);
wlExplained.forEach((row) => {
  console.log(`${row.title.padEnd(42)} tot=${row.total} pref=${row.preference} sim=${row.similarity} genres=${row.genres.join(',')}`);
});
console.log('Watchlist rank:', wlRank);

// Compare fantasy vs adventure-only contribution conceptually
console.log('\n=== Score gap: pure fantasy vs scifi-adventure ===');
const samples = ['merlin', 'frieren', 'starfleet', 'fallout', 'knight', 'percy', 'witcher'];
samples.forEach((id) => {
  const row = explain(ALL[id]);
  console.log(id, 'tot', row.total, 'pref', row.preference, 'sim', row.similarity, row.genres.join('|'));
});

// Hard-neg: crime titles should be low
const crimeProbe = [
  { id: 'ozark', title: 'Ozark', genres: ['crime', 'drama', 'thriller'] },
  { id: 'wire', title: 'The Wire', genres: ['crime', 'drama'] },
];
console.log('\n=== Crime probes (should be low) ===');
crimeProbe.forEach((item) => {
  const row = explain(item);
  console.log(row.title, row.total, row.preference);
});

fs.writeFileSync(
  path.join(__dirname, 'stress', 'android-fantasy-diag.json'),
  JSON.stringify({
    provenance: 'Editorial genres; not live Android pool',
    engine: api.PREFERENCE_ENGINE_VERSION,
    profile: {
      topPositiveGenres: profile.topPositiveGenres,
      genreAffinity: profile.genreAffinity,
      pairAffinity: profile.pairAffinity,
      clusters: profile.interestClusters,
      seeds: profile.topRatedSeeds,
      genrePool: api.preferenceGenrePoolSlugs(profile),
    },
    discoverObservedScores: discoverExplained,
    discoverRerank: reranked,
    watchlist: wlExplained,
    watchlistRank: wlRank,
  }, null, 2)
);
console.log('\nWrote scripts/stress/android-fantasy-diag.json');
