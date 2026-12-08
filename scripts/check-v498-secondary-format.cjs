/**
 * V4.9.8 — secondary interest preservation + format awareness.
 * Scenarios A/B (manual emulator), mono/dual/sparse/dense/film matrix.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const sources = [
  'src/tracking/status.js',
  'src/tracking/itemSimilarity.js',
  'src/tracking/semanticRelevance.js',
  'src/tracking/preferenceProfile.js',
  'src/data/labels.js',
  'src/tracking/watchlistOrder.js',
  'src/tracking/watchlistSort.js',
  'src/tracking/watchlist.js',
  'src/tracking/seenzoMatchScore.js',
  'src/tracking/discoverRecommendations.js',
].map((name) => fs.readFileSync(path.join(root, name), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export \{[^}]+\};?\s*$/gm, '')
  .replace(/^export /gm, '')).join('\n');

const api = new Function(`${sources}\nreturn {
  buildPreferenceProfile,
  softBroadTasteDominates,
  meaningfulPositiveGenres,
  meaningfulDistinctiveGenres,
  preferenceGenrePoolSlugs,
  scoreCandidateBreakdown,
  rankCandidatesDetailed,
  diversifyDiscoverRanking,
  buildMatchScoreFromTotal,
  animeLiveActionCoverageFactor,
  discoverStrongTasteFamilies,
  WATCHLIST_SORT_FOR_YOU,
  PREFERENCE_ENGINE_VERSION,
  PREFERENCE_ANIMATED_FORMAT_CAUTION,
  RELEVANCE_FORMAT_MISMATCH_FACTOR,
};`)();

let checks = 0;
const failures = [];
function verify(ok, label, detail) {
  checks += 1;
  if (!ok) {
    failures.push({ label, detail });
    console.error(`FAIL ${label}:`, detail === undefined ? '' : detail);
  }
}

function seed(id, genres, subgenres = [], title = id) {
  return {
    id,
    title,
    genres,
    subgenres,
    overview: `${title} ${genres.join(' ')} detailed synopsis narrative characters world.`,
  };
}

function buildShow(entries) {
  const catalog = {};
  const shows = {};
  const showRatings = {};
  entries.forEach(({ media, rating }) => {
    catalog[media.id] = media;
    shows[media.id] = {
      watched: true,
      rating,
      watchedEpisodeIds: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'],
    };
    showRatings[media.id] = rating;
  });
  return api.buildPreferenceProfile(
    { shows, showRatings },
    { mediaKind: 'show', resolveShow: (id) => catalog[id] || null }
  );
}

function buildMovie(entries) {
  const catalog = {};
  const movies = {};
  entries.forEach(({ media, rating }) => {
    catalog[media.id] = media;
    movies[media.id] = { watched: true, rating };
  });
  return api.buildPreferenceProfile(
    { movies },
    { mediaKind: 'movie', resolveMovie: (id) => catalog[id] || null }
  );
}

const SEEDS = {
  got: seed('got', ['fantasy', 'drama', 'action', 'adventure'], ['swordandsorcery', 'epic', 'darkfantasy'], 'GoT'),
  hotd: seed('hotd', ['drama', 'action', 'adventure', 'fantasy'], ['swordandsorcery', 'epic', 'darkfantasy'], 'HotD'),
  rop: seed('rop', ['fantasy', 'action', 'adventure', 'drama'], ['magic', 'swordandsorcery', 'epic', 'highfantasy'], 'RoP'),
  bb: seed('bb', ['drama', 'crime', 'thriller'], ['darkcomedy', 'psychologicalthriller', 'drugcrime'], 'BB'),
  vq: seed('vq', ['fantasy', 'sciencefiction', 'drama'], ['artificialintelligenceai'], 'VQ'),
  mob: seed('mob', ['drama', 'crime'], ['gangster', 'organizedcrime'], 'Mob'),
  sp: seed('sp', ['animation', 'comedy'], ['adultanimation', 'satire', 'sitcom'], 'SP'),
  vikings: seed('vikings', ['drama', 'action', 'adventure', 'war'], ['historicaldrama', 'historicalepic', 'epic'], 'Vikings'),
};

const POOL = [
  seed('witcher', ['fantasy', 'action', 'adventure', 'drama'], ['swordandsorcery', 'magic', 'epic'], 'Witcher'),
  seed('merlin', ['drama', 'action', 'adventure', 'fantasy'], ['magic', 'swordandsorcery', 'mythology', 'epic'], 'Merlin'),
  seed('wot', ['fantasy', 'action', 'adventure', 'drama'], ['magic', 'epic', 'highfantasy'], 'Wheel'),
  seed('knight', ['drama', 'fantasy', 'action', 'adventure'], ['swordandsorcery', 'epic', 'darkfantasy'], 'Knight'),
  seed('frieren', ['anime', 'adventure', 'drama', 'fantasy'], ['magic', 'swordandsorcery', 'epic', 'highfantasy'], 'Frieren'),
  seed('blackclover', ['anime', 'action', 'adventure', 'fantasy'], ['magic', 'swordandsorcery'], 'BlackClover'),
  seed('avatar', ['animation', 'action', 'adventure', 'fantasy'], ['martialarts', 'mythology'], 'Avatar'),
  seed('wire', ['drama', 'crime'], ['gangster', 'organizedcrime', 'policeprocedural', 'drugcrime'], 'Wire'),
  seed('narcos', ['drama', 'crime', 'thriller'], ['drugcrime', 'biographical', 'organizedcrime'], 'Narcos'),
  seed('bcs', ['drama', 'crime'], ['darkcomedy', 'drugcrime', 'legaldrama'], 'BCS'),
  seed('soa', ['drama', 'crime'], ['gangster', 'organizedcrime'], 'SOA'),
  seed('ozark', ['drama', 'crime', 'thriller'], ['drugcrime', 'psychologicalthriller'], 'Ozark'),
  seed('sopranos', ['drama', 'crime'], ['gangster', 'organizedcrime'], 'Sopranos'),
  seed('peaky', ['drama', 'crime'], ['gangster', 'historicaldrama', 'organizedcrime'], 'Peaky'),
  seed('snowfall', ['crime', 'drama'], ['drugcrime', 'perioddrama'], 'Snowfall'),
  seed('power', ['drama', 'crime'], ['drugcrime', 'organizedcrime'], 'Power'),
  seed('office', ['comedy'], ['sitcom', 'mockumentary'], 'Office'),
  seed('deathnote', ['anime', 'crime', 'mystery', 'thriller'], ['psychologicalthriller', 'supernatural'], 'DeathNote'),
  seed('mobpsycho', ['anime', 'comedy', 'action'], ['supernatural', 'school'], 'MobPsycho'),
  seed('onepunch', ['anime', 'action', 'comedy', 'sciencefiction'], ['superhero', 'parody'], 'OnePunch'),
];

function formatOf(media) {
  const g = new Set((media.genres || []).map((x) => String(x).toLowerCase()));
  if (g.has('anime')) return 'anime';
  if (g.has('animation')) return 'animation';
  return 'live';
}

function familyOf(media, strong) {
  const g = new Set((media.genres || []).map((x) => String(x).toLowerCase()));
  if (strong.has('crime') && g.has('crime')) return 'crime';
  if (strong.has('fantasy') && g.has('fantasy')) return 'fantasy';
  if (strong.has('anime') && g.has('anime')) return 'anime';
  if (strong.has('thriller') && g.has('thriller')) return 'thriller';
  if (strong.has('war') && (g.has('war') || g.has('history'))) return 'war';
  if (strong.has('comedy') && g.has('comedy')) return 'comedy';
  return [...g].find((x) => strong.has(x)) || 'other';
}

function rankProfile(profile, pool = POOL) {
  const ranked = api.rankCandidatesDetailed(pool, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
  });
  const withMatch = ranked.map((row) => ({
    ...row,
    matchPercent: api.buildMatchScoreFromTotal(row.score, {
      profile,
      media: row.media || row.item,
    }).percent,
  }));
  const trace = [];
  const div = api.diversifyDiscoverRanking(withMatch, profile, { auditTrace: trace });
  const strong = api.discoverStrongTasteFamilies(profile);
  const rows = div.map((row, i) => {
    const media = row.media || row.item;
    return {
      rank: i + 1,
      title: media.title,
      match: row.matchPercent,
      score: row.score,
      family: familyOf(media, strong),
      format: formatOf(media),
    };
  });
  return { rows, strong, trace, profile };
}

function sliceStats(rows, n) {
  const slice = rows.slice(0, n);
  const family = {};
  const format = {};
  slice.forEach((r) => {
    family[r.family] = (family[r.family] || 0) + 1;
    format[r.format] = (format[r.format] || 0) + 1;
  });
  const matches = slice.map((r) => r.match).filter((x) => x != null);
  let streak = 1;
  let best = 1;
  for (let i = 1; i < slice.length; i += 1) {
    if (slice[i].family === slice[i - 1].family) {
      streak += 1;
      best = Math.max(best, streak);
    } else {
      streak = 1;
    }
  }
  return {
    family,
    format,
    match: matches.length ? { min: Math.min(...matches), max: Math.max(...matches) } : null,
    streak: best,
    titles: slice.map((r) => `${r.rank}.${r.title}[${r.family}/${r.format}/${r.match}]`),
  };
}

function reportScenario(name, profile, pool = POOL) {
  const ranked = rankProfile(profile, pool);
  return {
    name,
    softBroad: api.softBroadTasteDominates(profile),
    meaningful: api.meaningfulPositiveGenres(profile),
    distinctive: api.meaningfulDistinctiveGenres(profile),
    slugs: api.preferenceGenrePoolSlugs(profile),
    strong: [...ranked.strong],
    top8: sliceStats(ranked.rows, 8),
    top20: sliceStats(ranked.rows, 20),
    top40: sliceStats(ranked.rows, Math.min(40, ranked.rows.length)),
  };
}

verify(api.PREFERENCE_ENGINE_VERSION === 4.9, 'engine 4.9');
verify(api.PREFERENCE_ANIMATED_FORMAT_CAUTION < 0.72, 'stronger animated caution');
verify(api.RELEVANCE_FORMAT_MISMATCH_FACTOR <= 0.55, 'stronger format mismatch');

// --- Scenario A ---
const profileA = buildShow([
  { media: SEEDS.got, rating: 10 },
  { media: SEEDS.hotd, rating: 10 },
  { media: SEEDS.rop, rating: 9 },
  { media: SEEDS.bb, rating: 8 },
  { media: SEEDS.vq, rating: 3 },
  { media: SEEDS.mob, rating: 2 },
  { media: SEEDS.sp, rating: 2 },
  { media: SEEDS.vikings, rating: 2 },
]);
const reportA = reportScenario('A_fantasy_primary_crime_secondary', profileA);
verify(reportA.meaningful.includes('fantasy'), 'A keeps fantasy meaningful', reportA.meaningful);
verify(reportA.meaningful.includes('crime'), 'A keeps crime meaningful', reportA.meaningful);
verify(reportA.slugs.includes('crime'), 'A crime retrieval slug', reportA.slugs);
verify(reportA.strong.includes('crime'), 'A crime strong family', reportA.strong);
verify((reportA.top20.family.crime || 0) >= 2, 'A Top20 has crime seats', reportA.top20.family);
verify((reportA.top8.family.fantasy || 0) >= 3, 'A Top8 fantasy primary', reportA.top8.family);
verify(
  (reportA.top8.format.live || 0) >= (reportA.top8.format.anime || 0) + (reportA.top8.format.animation || 0),
  'A Top8 live-action leads animated',
  reportA.top8.format
);
verify(reportA.top8.match.max >= 85, 'A Top8 strong matches stay high', reportA.top8.match);
verify(
  reportA.top8.titles.filter((t) => t.includes('/fantasy/')).every((t) => {
    const match = Number((/\/(\d+)\]/.exec(t) || [])[1]);
    return !Number.isFinite(match) || match >= 70;
  }),
  'A fantasy Top8 seats stay strong',
  reportA.top8.titles
);
const frierenA = api.scoreCandidateBreakdown(POOL.find((m) => m.id === 'frieren'), profileA, { id: 'frieren' });
const merlinA = api.scoreCandidateBreakdown(POOL.find((m) => m.id === 'merlin'), profileA, { id: 'merlin' });
verify(merlinA.total > frierenA.total, 'A live fantasy outranks anime peer', {
  merlin: merlinA.total, frieren: frierenA.total,
});
verify(
  api.animeLiveActionCoverageFactor(new Set(['anime', 'fantasy']), profileA) < 0.72,
  'A anime format caution active'
);

// --- Scenario B ---
const profileB = buildShow([
  { media: SEEDS.got, rating: 2 },
  { media: SEEDS.hotd, rating: 10 },
  { media: SEEDS.rop, rating: 9 },
  { media: SEEDS.bb, rating: 10 },
  { media: SEEDS.vq, rating: 3 },
  { media: SEEDS.mob, rating: 10 },
  { media: SEEDS.sp, rating: 2 },
  { media: SEEDS.vikings, rating: 2 },
]);
const reportB = reportScenario('B_crime_primary_fantasy_secondary', profileB);
verify(!reportB.softBroad, 'B not softBroad drama lock', reportB.softBroad);
verify(reportB.meaningful.includes('fantasy'), 'B keeps fantasy meaningful', reportB.meaningful);
verify(reportB.meaningful.includes('crime'), 'B keeps crime meaningful', reportB.meaningful);
verify(reportB.slugs.includes('fantasy') && reportB.slugs.includes('crime'), 'B dual slugs', reportB.slugs);
verify((reportB.top8.family.fantasy || 0) >= 2, 'B Top8 fantasy secondary', reportB.top8.family);
verify((reportB.top8.family.crime || 0) >= 2, 'B Top8 crime primary', reportB.top8.family);
verify((reportB.top20.family.fantasy || 0) >= 4, 'B Top20 fantasy preserved', reportB.top20.family);
verify(reportB.top20.match.max <= 96, 'B match not fully saturated cluster', reportB.top20.match);
verify(reportB.top8.match.min >= 70, 'B Top8 secondary match healthy', reportB.top8.match);
verify(reportB.top8.streak <= 3, 'B Top8 streak controlled', reportB.top8.streak);

// --- Matrix ---
const matrix = [];

{
  const pureCrime = buildShow([
    { media: seed('c1', ['drama', 'crime'], ['drugcrime'], 'C1'), rating: 10 },
    { media: seed('c2', ['drama', 'crime', 'thriller'], ['organizedcrime'], 'C2'), rating: 10 },
    { media: seed('c3', ['crime', 'drama'], ['gangster'], 'C3'), rating: 9 },
    { media: seed('c4', ['crime', 'thriller'], ['neo-noir'], 'C4'), rating: 9 },
  ]);
  const r = reportScenario('pure_crime', pureCrime);
  matrix.push(r);
  verify(r.slugs.includes('crime'), 'pure crime slug');
  verify((r.top8.family.crime || 0) >= 5, 'pure crime Top8 crime-led', r.top8.family);
}

{
  const pureFantasy = buildShow([
    { media: SEEDS.got, rating: 10 },
    { media: SEEDS.hotd, rating: 10 },
    { media: SEEDS.rop, rating: 9 },
    { media: seed('f4', ['fantasy', 'adventure'], ['magic', 'epic'], 'F4'), rating: 9 },
  ]);
  const r = reportScenario('pure_fantasy_live', pureFantasy);
  matrix.push(r);
  verify(r.slugs.includes('fantasy'), 'pure fantasy slug');
  verify((r.top8.format.live || 0) >= 3, 'live fantasy Top8 mostly live-action', r.top8.format);
  const frieren = api.scoreCandidateBreakdown(POOL.find((m) => m.id === 'frieren'), pureFantasy, { id: 'frieren' });
  const merlin = api.scoreCandidateBreakdown(POOL.find((m) => m.id === 'merlin'), pureFantasy, { id: 'merlin' });
  verify(merlin.total > frieren.total * 1.15, 'live fantasy clearly outranks anime peer', {
    merlin: merlin.total, frieren: frieren.total,
  });
  verify(
    api.animeLiveActionCoverageFactor(new Set(['anime', 'fantasy']), pureFantasy) < 1,
    'live fantasy applies anime format caution'
  );
}

{
  const pureAnime = buildShow([
    { media: seed('a1', ['anime', 'fantasy', 'adventure'], ['magic', 'epic'], 'A1'), rating: 10 },
    { media: seed('a2', ['anime', 'action', 'adventure'], ['martialarts'], 'A2'), rating: 10 },
    { media: seed('a3', ['anime', 'drama', 'fantasy'], ['magic'], 'A3'), rating: 9 },
    { media: seed('a4', ['anime', 'comedy', 'action'], ['school'], 'A4'), rating: 9 },
  ]);
  const r = reportScenario('pure_anime', pureAnime);
  matrix.push(r);
  verify((r.top8.format.anime || 0) >= 3, 'anime user keeps anime Top8', r.top8.format);
  const caution = api.animeLiveActionCoverageFactor(new Set(['anime', 'fantasy']), pureAnime);
  verify(caution === 1, 'anime user no live-action caution', caution);
}

{
  const equal = buildShow([
    { media: SEEDS.got, rating: 10 },
    { media: SEEDS.hotd, rating: 10 },
    { media: SEEDS.bb, rating: 10 },
    { media: SEEDS.mob, rating: 10 },
  ]);
  const r = reportScenario('equal_crime_fantasy', equal);
  matrix.push(r);
  verify(r.slugs.includes('fantasy') && r.slugs.includes('crime'), 'equal dual slugs', r.slugs);
  verify((r.top8.family.fantasy || 0) >= 2 && (r.top8.family.crime || 0) >= 2, 'equal Top8 both', r.top8.family);
}

{
  const weakSec = buildShow([
    { media: SEEDS.got, rating: 10 },
    { media: SEEDS.hotd, rating: 10 },
    { media: SEEDS.rop, rating: 10 },
    { media: SEEDS.bb, rating: 7 },
  ]);
  const r = reportScenario('weak_secondary_crime', weakSec);
  matrix.push(r);
  verify(r.meaningful.includes('fantasy'), 'weak-sec keeps fantasy', r.meaningful);
}

{
  const mixed = buildShow([
    { media: SEEDS.bb, rating: 10 },
    { media: SEEDS.mob, rating: 2 },
    { media: seed('x1', ['drama', 'crime'], ['policeprocedural'], 'X1'), rating: 9 },
    { media: seed('x2', ['drama', 'crime', 'thriller'], ['gangster'], 'X2'), rating: 3 },
  ]);
  const r = reportScenario('mixed_pos_neg_same_genre', mixed);
  matrix.push(r);
  verify(r.meaningful.includes('crime') || r.slugs.includes('crime'), 'mixed keeps crime interest', r);
  const wire = api.scoreCandidateBreakdown(POOL.find((m) => m.id === 'wire'), mixed, { id: 'wire' });
  const bcs = api.scoreCandidateBreakdown(POOL.find((m) => m.id === 'bcs'), mixed, { id: 'bcs' });
  verify(bcs.total > wire.total || bcs.total > 0.2, 'content-specific neg does not wipe all crime', {
    bcs: bcs.total, wire: wire.total,
  });
}

{
  const sparse = buildShow([
    { media: SEEDS.got, rating: 10 },
    { media: SEEDS.bb, rating: 9 },
    { media: SEEDS.hotd, rating: 8 },
  ]);
  const r = reportScenario('sparse_multi', sparse);
  matrix.push(r);
  verify(r.slugs.length >= 1, 'sparse has retrieval', r.slugs);
}

{
  const dense = buildShow([
    ...['d1', 'd2', 'd3', 'd4'].map((id, i) => ({
      media: seed(id, ['fantasy', 'drama', 'adventure'], ['epic', 'magic'], `F${i}`),
      rating: 10 - (i % 2),
    })),
    ...['d5', 'd6', 'd7', 'd8'].map((id, i) => ({
      media: seed(id, ['crime', 'drama', 'thriller'], ['drugcrime', 'organizedcrime'], `C${i}`),
      rating: 10 - (i % 2),
    })),
  ]);
  const r = reportScenario('dense_multi', dense);
  matrix.push(r);
  verify(r.slugs.includes('fantasy') && r.slugs.includes('crime'), 'dense dual slugs', r.slugs);
  verify((r.top20.family.fantasy || 0) >= 3 && (r.top20.family.crime || 0) >= 3, 'dense Top20 both', r.top20.family);
}

{
  const film = buildMovie([
    { media: seed('m1', ['crime', 'drama'], ['neo-noir'], 'M1'), rating: 10 },
    { media: seed('m2', ['fantasy', 'adventure'], ['epic', 'highfantasy'], 'M2'), rating: 10 },
    { media: seed('m3', ['crime', 'thriller'], ['heist'], 'M3'), rating: 9 },
    { media: seed('m4', ['fantasy', 'action'], ['swordandsorcery'], 'M4'), rating: 9 },
  ]);
  const moviePool = [
    seed('mf1', ['fantasy', 'adventure'], ['epic', 'magic'], 'MF1'),
    seed('mf2', ['fantasy', 'action'], ['swordandsorcery'], 'MF2'),
    seed('mc1', ['crime', 'drama'], ['neo-noir'], 'MC1'),
    seed('mc2', ['crime', 'thriller'], ['heist'], 'MC2'),
    seed('ma1', ['anime', 'fantasy'], ['magic'], 'MA1'),
    seed('mx1', ['comedy'], ['sitcom'], 'MX1'),
  ];
  const r = reportScenario('film_multi', film, moviePool);
  matrix.push(r);
  verify(r.slugs.includes('fantasy') && r.slugs.includes('crime'), 'film dual slugs', r.slugs);
  verify((r.top8.family.fantasy || 0) >= 1 && (r.top8.family.crime || 0) >= 1, 'film Top8 both', r.top8.family);
}

{
  // Single-interest: no forced diversity
  const mono = buildShow([
    { media: SEEDS.bb, rating: 10 },
    { media: seed('c2', ['drama', 'crime'], ['drugcrime'], 'C2'), rating: 10 },
    { media: seed('c3', ['crime', 'thriller'], ['organizedcrime'], 'C3'), rating: 9 },
  ]);
  const r = reportScenario('mono_no_forced_diversity', mono);
  matrix.push(r);
  verify((r.top8.family.fantasy || 0) === 0, 'mono crime does not force fantasy', r.top8.family);
}

const out = {
  engine: api.PREFERENCE_ENGINE_VERSION,
  scenarioA: reportA,
  scenarioB: reportB,
  matrix,
  checks,
  failures,
};
fs.mkdirSync(path.join(root, 'audit-results'), { recursive: true });
fs.writeFileSync(
  path.join(root, 'audit-results/v498-secondary-format-report.json'),
  JSON.stringify(out, null, 2)
);

console.log(JSON.stringify({
  checks,
  failed: failures.length,
  A: {
    meaningful: reportA.meaningful,
    slugs: reportA.slugs,
    top8: reportA.top8.family,
    top20: reportA.top20.family,
    format20: reportA.top20.format,
    match20: reportA.top20.match,
    streak20: reportA.top20.streak,
  },
  B: {
    meaningful: reportB.meaningful,
    slugs: reportB.slugs,
    top8: reportB.top8.family,
    top20: reportB.top20.family,
    format20: reportB.top20.format,
    match20: reportB.top20.match,
    streak20: reportB.top20.streak,
  },
}, null, 2));

if (failures.length) {
  console.error(`FAILED ${failures.length}/${checks}`);
  process.exit(1);
}
console.log(`OK ${checks}/${checks}`);
