/**
 * V4.9.5 — continuous interest balance across list depth.
 * Measures Top8/20/40, sliding-8 mono windows, and longest same-family streak.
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
  prepareSimilarityIndex,
  meaningfulPositiveGenres,
  rankCandidatesDetailed,
  diversifyDiscoverRanking,
  WATCHLIST_SORT_FOR_YOU,
  PREFERENCE_CONFIDENCE_RATINGS,
  DISCOVER_DIVERSITY_STREAK_SOFT_CAP,
  DISCOVER_DIVERSITY_OVERFILL_PENALTY,
  DISCOVER_DIVERSITY_CONTINUITY_FAMILY_SCORE_GAP,
  DISCOVER_HISTORICAL_SUBGENRE_MARKERS,
};`)();

let checks = 0;
const failures = [];
function verify(ok, label, detail) {
  checks += 1;
  if (!ok) {
    failures.push({ label, detail });
    console.error(`FAIL ${label}:`, detail);
  }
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

function familySeq(rows, trace) {
  const famById = {};
  (trace || []).forEach((event) => {
    if (event?.id && event?.family) famById[event.id] = event.family;
  });
  return rows.map((row) => famById[row.id] || 'other');
}

function counts(seq) {
  return seq.reduce((map, family) => {
    map[family] = (map[family] || 0) + 1;
    return map;
  }, {});
}

function longestStreak(seq) {
  if (!seq.length) return 0;
  let best = 1;
  let cur = 1;
  for (let i = 1; i < seq.length; i += 1) {
    if (seq[i] === seq[i - 1]) {
      cur += 1;
      best = Math.max(best, cur);
    } else {
      cur = 1;
    }
  }
  return best;
}

function monoSlidingWindows(seq, windowSize = 8) {
  let n = 0;
  for (let i = 0; i <= seq.length - windowSize; i += 1) {
    if (new Set(seq.slice(i, i + windowSize)).size === 1) n += 1;
  }
  return n;
}

function runDiversify(profile, pool) {
  const trace = [];
  const ranked = api.diversifyDiscoverRanking(pool, profile, { auditTrace: trace });
  return { ranked, trace, seq: familySeq(ranked, trace) };
}

// --- Mono interest: no forced diversity ---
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
    ...Array.from({ length: 20 }, (_, i) => mkRow(`crime-${i}`, ['crime', 'thriller'], ['gangster'], 2 - i * 0.02)),
    ...Array.from({ length: 10 }, (_, i) => mkRow(`fan-${i}`, ['fantasy', 'adventure'], ['epic-fantasy'], 1.5 - i * 0.02)),
  ];
  const { ranked } = runDiversify(p, pool);
  verify(
    ranked.slice(0, 12).every((row, i) => row.id === pool[i].id),
    'mono crime keeps score order',
    ranked.slice(0, 12).map((r) => r.id)
  );
}

// --- Two equal interests ---
{
  const p = profileFrom([
    ['f1', ['fantasy', 'adventure'], 10, ['epic-fantasy']],
    ['f2', ['fantasy', 'drama'], 10, ['dark-fantasy']],
    ['f3', ['fantasy', 'adventure'], 9, ['epic-fantasy']],
    ['c1', ['crime', 'drama'], 10, ['gangster']],
    ['c2', ['crime', 'thriller'], 10, ['organized-crime']],
    ['c3', ['crime', 'mystery'], 9, ['neo-noir']],
  ]);
  const pool = [
    ...Array.from({ length: 15 }, (_, i) => mkRow(`crime-${i}`, ['crime', 'thriller'], ['gangster'], 2.0 - i * 0.01)),
    ...Array.from({ length: 15 }, (_, i) => mkRow(`fan-${i}`, ['fantasy', 'adventure'], ['epic-fantasy'], 1.95 - i * 0.01)),
  ];
  const { seq } = runDiversify(p, pool);
  const top20 = seq.slice(0, 20);
  const c = counts(top20);
  verify((c.crime || 0) >= 6 && (c.fantasy || 0) >= 6, 'equal interests both visible in top20', c);
  verify(longestStreak(top20) <= 4, 'equal interests longest streak <=4', longestStreak(top20));
  verify(monoSlidingWindows(top20, 8) === 0, 'equal interests no mono sliding-8', monoSlidingWindows(top20, 8));
}

// --- Three+ strong interests ---
{
  const p = profileFrom([
    ['f1', ['fantasy', 'adventure'], 10, ['epic-fantasy']],
    ['f2', ['fantasy', 'drama'], 9, ['dark-fantasy']],
    ['w1', ['history', 'war'], 10, ['historical-drama']],
    ['w2', ['war', 'drama'], 9, ['historical-epic']],
    ['c1', ['crime', 'drama'], 10, ['gangster']],
    ['c2', ['crime', 'thriller'], 9, ['organized-crime']],
  ]);
  const pool = [
    ...Array.from({ length: 12 }, (_, i) => mkRow(`crime-${i}`, ['crime', 'thriller'], ['gangster'], 2.0 - i * 0.01)),
    ...Array.from({ length: 10 }, (_, i) => mkRow(`fan-${i}`, ['fantasy', 'adventure'], ['epic-fantasy'], 1.7 - i * 0.01)),
    ...Array.from({ length: 10 }, (_, i) => mkRow(`hist-${i}`, ['history', 'war'], ['historical-drama'], 1.65 - i * 0.01)),
  ];
  const { seq } = runDiversify(p, pool);
  const top20 = seq.slice(0, 20);
  const c = counts(top20);
  const families = Object.keys(c).filter((key) => (c[key] || 0) > 0);
  verify(families.length >= 3, 'three interests appear in top20', c);
  verify(longestStreak(top20) <= 4, 'three-interest streak bound', longestStreak(top20));
  verify(monoSlidingWindows(top20, 8) === 0, 'three-interest no mono-8', monoSlidingWindows(top20, 8));
}

// --- Dominant + weak secondary: weak not forced ---
{
  const p = profileFrom([
    ['c1', ['crime', 'drama'], 10, ['gangster']],
    ['c2', ['crime', 'thriller'], 10, ['organized-crime']],
    ['c3', ['crime', 'mystery'], 9, ['neo-noir']],
    ['c4', ['crime', 'drama'], 9, ['police-procedural']],
    ['f1', ['fantasy', 'adventure'], 7, ['epic-fantasy']],
  ]);
  const pool = [
    ...Array.from({ length: 16 }, (_, i) => mkRow(`crime-${i}`, ['crime', 'thriller'], ['gangster'], 2.05 - i * 0.01)),
    ...Array.from({ length: 6 }, (_, i) => mkRow(`fan-${i}`, ['fantasy', 'adventure'], ['epic-fantasy'], 1.15 - i * 0.01)),
  ];
  const { ranked } = runDiversify(p, pool);
  verify(
    !ranked.slice(0, 8).some((row) => row.id.startsWith('fan-')),
    'weak secondary stays out of top8',
    ranked.slice(0, 8).map((r) => r.id)
  );
}

// --- Unbalanced pool (many crime, few fantasy) still seats fantasy repeatedly ---
{
  const p = profileFrom([
    ['f1', ['fantasy', 'adventure'], 10, ['epic-fantasy']],
    ['f2', ['fantasy', 'drama'], 10, ['dark-fantasy']],
    ['f3', ['fantasy', 'adventure'], 9, ['epic-fantasy']],
    ['c1', ['crime', 'drama'], 10, ['gangster']],
    ['c2', ['crime', 'thriller'], 9, ['organized-crime']],
    ['c3', ['crime', 'mystery'], 9, ['neo-noir']],
  ]);
  const pool = [
    ...Array.from({ length: 30 }, (_, i) => mkRow(`crime-${i}`, ['crime', 'thriller'], ['gangster'], 2.0 - i * 0.005)),
    ...Array.from({ length: 6 }, (_, i) => mkRow(`fan-${i}`, ['fantasy', 'adventure'], ['epic-fantasy'], 1.7 - i * 0.02)),
  ];
  const { seq } = runDiversify(p, pool);
  const top20 = seq.slice(0, 20);
  verify((counts(top20).fantasy || 0) >= 4, 'scarce fantasy still gets multiple seats', counts(top20));
  // Only 6 fantasy titles exist — after they are seated, crime may run; require
  // fantasy to appear through the first half and no full-rail mono early.
  verify(
    longestStreak(top20.slice(0, 12)) <= 4,
    'unbalanced pool early streak bound',
    { streak: longestStreak(top20.slice(0, 12)), seq: top20.join(',') }
  );
  verify(monoSlidingWindows(top20.slice(0, 12), 8) === 0, 'unbalanced pool no early mono-8');
}

// --- Strong negatives not promoted ---
{
  const p = profileFrom([
    ['f1', ['fantasy', 'adventure'], 10, ['epic-fantasy']],
    ['f2', ['fantasy', 'drama'], 10, ['dark-fantasy']],
    ['f3', ['fantasy', 'history'], 9, ['epic-fantasy']],
    ['f4', ['history', 'war'], 9, ['historical-drama']],
    ['h1', ['horror', 'thriller'], 2, ['slashers']],
    ['h2', ['horror', 'mystery'], 2, ['supernatural-horror']],
  ]);
  const pool = [
    ...Array.from({ length: 16 }, (_, i) => mkRow(`fan-${i}`, ['fantasy', 'adventure'], ['epic-fantasy'], 1.9 - i * 0.02)),
    ...Array.from({ length: 8 }, (_, i) => mkRow(`hor-${i}`, ['horror', 'thriller'], ['slashers'], 1.7 - i * 0.02, 0, 0)),
  ];
  const { ranked } = runDiversify(p, pool);
  verify(
    !ranked.slice(0, 12).some((row) => row.id.startsWith('hor-')),
    'negatives not promoted',
    ranked.slice(0, 12).map((r) => r.id)
  );
}

// --- Sparse vs dense ratings both stay multi-family when quality exists ---
{
  const sparse = profileFrom([
    ['f1', ['fantasy', 'adventure'], 10, ['epic-fantasy']],
    ['f2', ['fantasy', 'drama'], 9, ['dark-fantasy']],
    ['c1', ['crime', 'drama'], 10, ['gangster']],
  ]);
  const dense = profileFrom([
    ...Array.from({ length: 8 }, (_, i) => [`f${i}`, ['fantasy', 'adventure'], 10, ['epic-fantasy']]),
    ...Array.from({ length: 8 }, (_, i) => [`c${i}`, ['crime', 'thriller'], 9, ['gangster']]),
  ]);
  const pool = [
    ...Array.from({ length: 12 }, (_, i) => mkRow(`crime-${i}`, ['crime', 'thriller'], ['gangster'], 2.0 - i * 0.01)),
    ...Array.from({ length: 12 }, (_, i) => mkRow(`fan-${i}`, ['fantasy', 'adventure'], ['epic-fantasy'], 1.85 - i * 0.01)),
  ];
  [sparse, dense].forEach((profile, index) => {
    const { seq } = runDiversify(profile, pool);
    const top20 = seq.slice(0, 20);
    verify(
      (counts(top20).crime || 0) > 0 && (counts(top20).fantasy || 0) > 0,
      `rating-density case ${index} multi-family`,
      counts(top20)
    );
  });
}

// --- Historical adventure remaps; modern war+crime stays crime ---
{
  verify(
    !api.DISCOVER_HISTORICAL_SUBGENRE_MARKERS.has('military'),
    'military tag not a historical marker'
  );
  verify(
    api.DISCOVER_HISTORICAL_SUBGENRE_MARKERS.has('historicalepic'),
    'historicalepic marker present'
  );
}

// --- Real audit fixture continuous balance ---
function hydrate(snapshot, mediaKind) {
  const genreAffinity = {};
  const genreCounts = {};
  (snapshot.genreAffinities || []).forEach((row) => {
    genreAffinity[row.genre] = Number(row.rawAffinity) || 0;
    genreCounts[row.genre] = Number(row.count) || 0;
  });
  const pairAffinity = {};
  (snapshot.pairAffinities || []).forEach((row) => {
    pairAffinity[row.key] = Number(row.affinity) || 0;
  });
  const subgenreAffinity = {};
  const subgenreCounts = {};
  (snapshot.subgenreAffinities || []).forEach((row) => {
    subgenreAffinity[row.key] = Number(row.affinity) || 0;
    subgenreCounts[row.key] = Number(row.count) || 0;
  });
  const positiveSeeds = (snapshot.positiveSeeds || []).map((seed) => ({
    ...seed,
    weight: Number(seed.weight) || 0,
  }));
  const negativeSeeds = (snapshot.negativeSeeds || []).map((seed) => ({
    ...seed,
    weight: Number(seed.weight) || 0,
  }));
  const profile = {
    ready: true,
    confidence: snapshot.confidence || api.PREFERENCE_CONFIDENCE_RATINGS,
    mediaKind,
    softBroadDominates: Boolean(snapshot.softBroadDominates),
    topPositiveGenres: snapshot.topPositiveGenres || [],
    genreAffinity,
    genreCounts,
    pairAffinity,
    subgenreAffinity,
    subgenreCounts,
    interestClusters: (snapshot.interestClusters || []).map((cluster) => ({ ...cluster })),
    similaritySeeds: { positive: positiveSeeds, negative: negativeSeeds },
    similarityIndex: api.prepareSimilarityIndex({
      positive: positiveSeeds,
      negative: negativeSeeds,
    }),
    favoriteMovieIds: [],
    favoriteShowIds: [],
  };
  profile.primaryRelevantGenres = api.meaningfulPositiveGenres(profile);
  return profile;
}

function replayAudit(file, mediaKind) {
  const audit = JSON.parse(fs.readFileSync(file, 'utf8'));
  const profile = hydrate(audit.profile, mediaKind);
  const related = new Set();
  (audit.scoring?.candidates || []).forEach((cand) => {
    if (cand.relatedSeedIds?.length) related.add(cand.id);
  });
  const items = (audit.scoring?.candidates || [])
    .filter((cand) => cand.inPool && !cand.exclusionReason)
    .map((cand) => ({
      id: cand.id,
      title: cand.title,
      genres: cand.genres || [],
      subgenres: cand.subgenres || [],
      overview: `${cand.title} narrative synopsis.`,
      type: mediaKind,
    }));
  const ranked = api.rankCandidatesDetailed(items, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    relatedNeighborIds: related,
  });
  return runDiversify(profile, ranked);
}

{
  const show = replayAudit(
    path.join(root, 'audit-results/recommendation-audit-shows.json'),
    'show'
  );
  const movie = replayAudit(
    path.join(root, 'audit-results/recommendation-audit-movies.json'),
    'movie'
  );
  const show20 = show.seq.slice(0, 20);
  const show40 = show.seq.slice(0, 40);
  const movie20 = movie.seq.slice(0, 20);
  const movie40 = movie.seq.slice(0, 40);
  const showCounts20 = counts(show20);
  const movieCounts20 = counts(movie20);

  verify((showCounts20.fantasy || 0) >= 5, 'audit show fantasy seats', showCounts20);
  verify((showCounts20.war || 0) >= 3, 'audit show war seats', showCounts20);
  verify((showCounts20.crime || 0) >= 4, 'audit show crime seats', showCounts20);
  verify((showCounts20.crime || 0) <= 12, 'audit show crime not monopolize top20', showCounts20);
  verify(longestStreak(show20) <= 5, 'audit show longest streak <=5', {
    streak: longestStreak(show20),
    seq: show20.join(','),
  });
  verify(monoSlidingWindows(show20, 8) === 0, 'audit show no mono sliding-8', show20.join(','));
  // Beyond continuity-eligible historical/fantasy supply, score-order crime may
  // run — bound deep mono without inventing fake families.
  verify(longestStreak(show40) <= 16, 'audit show top40 streak bound', longestStreak(show40));
  verify(
    monoSlidingWindows(show40, 8) <= 10,
    'audit show top40 mono-8 windows bounded',
    monoSlidingWindows(show40, 8)
  );

  verify((movieCounts20.western || 0) >= 2, 'audit movie western seats', movieCounts20);
  verify((movieCounts20.horror || 0) >= 3, 'audit movie horror seats', movieCounts20);
  verify((movieCounts20.sciencefiction || 0) >= 3, 'audit movie scifi seats', movieCounts20);
  verify((movieCounts20.crime || 0) >= 3, 'audit movie crime seats', movieCounts20);
  verify(longestStreak(movie20) <= 3, 'audit movie longest streak', longestStreak(movie20));
  verify(monoSlidingWindows(movie20, 8) === 0, 'audit movie no mono sliding-8');
  verify(longestStreak(movie40) <= 4, 'audit movie top40 streak', longestStreak(movie40));

  console.log(JSON.stringify({
    show: {
      top8: counts(show.seq.slice(0, 8)),
      top20: showCounts20,
      top40: counts(show40),
      longest20: longestStreak(show20),
      longest40: longestStreak(show40),
      mono8: monoSlidingWindows(show20, 8),
      seq20: show20.join(','),
    },
    movie: {
      top8: counts(movie.seq.slice(0, 8)),
      top20: movieCounts20,
      top40: counts(movie40),
      longest20: longestStreak(movie20),
      longest40: longestStreak(movie40),
      mono8: monoSlidingWindows(movie20, 8),
      seq20: movie20.join(','),
    },
  }, null, 2));
}

verify(api.DISCOVER_DIVERSITY_STREAK_SOFT_CAP === 2, 'streak soft cap');
verify(api.DISCOVER_DIVERSITY_OVERFILL_PENALTY > 0, 'overfill is a penalty');
verify(api.DISCOVER_DIVERSITY_CONTINUITY_FAMILY_SCORE_GAP < 0.64, 'continuity tighter than weak-far');

console.log(`\nContinuous balance V4.9.5 ${checks - failures.length}/${checks} passed`);
if (failures.length) {
  process.exitCode = 1;
} else {
  console.log('Continuous balance V4.9.5 checks passed');
}
