/**
 * V4.9.4 — proportional interest ranking regressions.
 * Builds on V4.9.2 hard quality gates; adds weighted multi-seat coverage and
 * historical/adventure remapping. Match / score rows must not be mutated.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const sources = [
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
].map((name) => fs.readFileSync(path.join(root, name), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export \{[^}]+\};?\s*$/gm, '')
  .replace(/^export /gm, '')).join('\n');

const api = new Function(`${sources}\nreturn {
  buildPreferenceProfile,
  diversifyDiscoverRanking,
  discoverStrongTasteFamilies,
  DISCOVER_DIVERSITY_PROTECTED_TOP,
  DISCOVER_DIVERSITY_PROPORTIONAL_SCORE_GAP,
  DISCOVER_DIVERSITY_PROPORTIONAL_MATCH_SLACK,
  DISCOVER_HISTORICAL_SUBGENRE_MARKERS,
};`)();

let checks = 0;
function verify(ok, label, detail) {
  if (!ok) {
    throw new Error(`${label}: ${JSON.stringify(detail)}`);
  }
  checks += 1;
}

function profileFrom(seeds, mediaKind = 'show') {
  const bag = { movies: {}, shows: {} };
  const media = {};
  seeds.forEach(([id, tags, rating = 10, subs = []]) => {
    media[id] = {
      id,
      title: id,
      type: mediaKind === 'movie' ? 'movie' : 'show',
      genres: tags,
      subgenres: subs,
      overview: `${id} ${tags.join(' ')} narrative synopsis characters storyline world.`,
    };
    if (mediaKind === 'movie') {
      bag.movies[id] = { watched: true, saved: true, rating };
    } else {
      bag.shows[id] = { watched: true, saved: true, rating };
    }
  });
  return api.buildPreferenceProfile(bag, {
    mediaKind,
    resolveMovie: (id) => media[id] || null,
    resolveShow: (id) => media[id] || null,
  });
}

function mkRow(id, genres, subgenres, score, preference = 0.85, similarity = 0.4) {
  const media = { id, title: id, genres, subgenres };
  return {
    id,
    score,
    item: media,
    media,
    breakdown: { preference, similarity, total: score },
  };
}

function familyCountsFromTrace(rows, trace) {
  const famById = {};
  (trace || []).forEach((event) => {
    if (event?.id && event?.family) {
      famById[event.id] = event.family;
    }
  });
  return rows.reduce((map, row) => {
    const family = famById[row.id] || 'other';
    map[family] = (map[family] || 0) + 1;
    return map;
  }, {});
}

const fantasyHistoryThenCrime = [
  ['got', ['fantasy', 'drama'], 10, ['epic-fantasy']],
  ['vik', ['history', 'drama', 'war'], 10, ['historical-drama']],
  ['hotd', ['fantasy', 'drama'], 9, ['epic-fantasy']],
  ['rop', ['fantasy', 'adventure'], 7, ['epic-fantasy']],
  ['bb', ['crime', 'drama'], 10, ['organized-crime']],
  ['mob', ['crime', 'drama'], 9, ['gangster']],
  ['sp', ['comedy', 'animation'], 7, ['adult-animation']],
  ['vq', ['drama'], 3, []],
];

function multiInterestCrimeLedPool() {
  return [
    ...Array.from({ length: 16 }, (_, i) => mkRow(
      `crime-${i}`, ['crime', 'thriller'], ['gangster'], 2.05 - i * 0.01
    )),
    ...Array.from({ length: 8 }, (_, i) => mkRow(
      `fan-${i}`, ['fantasy', 'adventure'], ['epic-fantasy'], 1.55 - i * 0.01
    )),
    ...Array.from({ length: 4 }, (_, i) => mkRow(
      `hist-${i}`, ['history', 'war'], ['historical-drama'], 1.50 - i * 0.01
    )),
  ];
}

// --- Proportional: dominant family must not keep 17/20 when secondaries are quality ---
{
  const p = profileFrom(fantasyHistoryThenCrime);
  const pool = multiInterestCrimeLedPool();
  const trace = [];
  const ranked = api.diversifyDiscoverRanking(pool, p, { auditTrace: trace });
  const top20 = ranked.slice(0, 20);
  const counts = familyCountsFromTrace(top20, trace);
  verify(ranked[0].id === 'crime-0', 'P0 #1 stays dominant best', ranked[0].id);
  verify((counts.fantasy || 0) >= 4, 'P0 fantasy gets multiple seats', counts);
  verify((counts.war || 0) + (counts.history || 0) >= 2, 'P0 historical/war gets multiple seats', counts);
  verify((counts.crime || 0) <= 12, 'P0 crime no longer monopolizes top20', counts);
  verify(
    top20.find((row) => row.id === 'fan-0')?.score === 1.55,
    'P0 scores not mutated',
    top20.find((row) => row.id === 'fan-0')
  );
}

// --- Historical adventure remaps to war when war is strong ---
{
  const p = profileFrom([
    ['vik', ['action', 'adventure', 'drama', 'war'], 10, ['historicaldrama', 'historicalepic']],
    ['got', ['fantasy', 'adventure'], 10, ['epic-fantasy']],
    ['bb', ['crime', 'drama'], 10, ['gangster']],
    ['rop', ['fantasy', 'drama'], 9, ['epic-fantasy']],
    ['mob', ['crime', 'thriller'], 9, ['organized-crime']],
    ['hotd', ['fantasy', 'drama'], 8, ['dark-fantasy']],
  ]);
  const strong = api.discoverStrongTasteFamilies(p);
  verify(strong.has('war') || strong.has('history'), 'H1 profile has war/history', [...strong]);
  const pool = [
    ...Array.from({ length: 10 }, (_, i) => mkRow(
      `crime-${i}`, ['crime', 'thriller'], ['gangster'], 2.0 - i * 0.01
    )),
    mkRow('valhalla', ['action', 'drama', 'adventure', 'war', 'history'], ['historicaldrama', 'epic'], 1.55),
    mkRow('sails', ['drama', 'adventure', 'action'], ['historicaldrama', 'swashbuckler'], 1.45),
    mkRow('marco', ['drama', 'action', 'adventure'], ['historicaldrama', 'historicalepic'], 1.42),
    mkRow('merlin', ['fantasy', 'adventure'], ['swordandsorcery'], 1.58),
  ];
  const trace = [];
  const ranked = api.diversifyDiscoverRanking(pool, p, { auditTrace: trace });
  const famById = {};
  trace.forEach((event) => {
    if (event?.id && event?.family) famById[event.id] = event.family;
  });
  verify(famById.sails === 'war' || famById.sails === 'history', 'H2 Black-Sails-like → historical family', famById);
  verify(famById.marco === 'war' || famById.marco === 'history', 'H3 Marco-Polo-like → historical family', famById);
  verify(famById.valhalla === 'war' || famById.valhalla === 'history', 'H4 Valhalla → historical family', famById);
  // Crime+war thriller must stay crime
  const trinity = mkRow('trinity', ['drama', 'thriller', 'war', 'crime'], ['politicalthriller'], 1.4);
  const mixed = api.diversifyDiscoverRanking([
    mkRow('c0', ['crime', 'thriller'], ['gangster'], 2.0),
    trinity,
    mkRow('f0', ['fantasy', 'adventure'], ['epic'], 1.6),
  ].concat(pool.slice(0, 8)), p, { auditTrace: [] });
  // just ensure diversify does not throw on crime|war
  verify(mixed.length >= 3, 'H5 crime|war pool ranks', mixed.length);
}

// --- Mono crime: no forced diversity ---
{
  const p = profileFrom([
    ['c1', ['crime', 'drama'], 10, ['gangster']],
    ['c2', ['crime', 'thriller'], 10, ['organized-crime']],
    ['c3', ['crime', 'mystery'], 9, ['neo-noir']],
    ['c4', ['crime', 'drama'], 9, ['police-procedural']],
    ['c5', ['crime', 'thriller'], 8, ['heist']],
    ['c6', ['crime', 'action'], 10, ['gangster']],
  ]);
  const pool = [
    ...Array.from({ length: 10 }, (_, i) => mkRow(`crime-${i}`, ['crime', 'thriller'], ['gangster'], 2 - i * 0.02)),
    ...Array.from({ length: 6 }, (_, i) => mkRow(`fan-${i}`, ['fantasy', 'adventure'], ['epic-fantasy'], 1.7 - i * 0.02)),
  ];
  const ranked = api.diversifyDiscoverRanking(pool, p);
  verify(
    ranked.slice(0, 8).every((row, i) => row.id === pool[i].id),
    'M mono crime keeps score order',
    ranked.slice(0, 8).map((r) => r.id)
  );
}

// --- Weak far secondary still not introduced ---
{
  const p = profileFrom([
    ['f1', ['crime', 'drama'], 10, ['gangster']],
    ['f2', ['crime', 'thriller'], 10, ['organized-crime']],
    ['f3', ['crime', 'mystery'], 9, ['neo-noir']],
    ['f4', ['crime', 'drama'], 9, ['police-procedural']],
    ['f5', ['fantasy', 'adventure'], 7, ['epic-fantasy']],
  ]);
  const pool = [
    ...Array.from({ length: 10 }, (_, i) => mkRow(`crime-${i}`, ['crime', 'thriller'], ['gangster'], 2.05 - i * 0.01)),
    ...Array.from({ length: 4 }, (_, i) => mkRow(`fan-${i}`, ['fantasy', 'adventure'], ['epic-fantasy'], 1.2 - i * 0.01)),
  ];
  const ranked = api.diversifyDiscoverRanking(pool, p);
  verify(
    !ranked.slice(0, 8).some((row) => row.id.startsWith('fan-')),
    'W weak far secondary not promoted',
    ranked.slice(0, 8).map((r) => r.id)
  );
}

verify(api.DISCOVER_DIVERSITY_PROTECTED_TOP === 1, 'protected top unchanged');
verify(api.DISCOVER_DIVERSITY_PROPORTIONAL_SCORE_GAP > 0.55, 'soft gap wider than hard');
verify(api.DISCOVER_DIVERSITY_PROPORTIONAL_MATCH_SLACK > 10, 'soft match slack wider than hard');
verify(api.DISCOVER_HISTORICAL_SUBGENRE_MARKERS.has('historicaldrama'), 'historical markers present');

console.log(`Proportional ranking V4.9.4 ${checks}/${checks} PASS`);
