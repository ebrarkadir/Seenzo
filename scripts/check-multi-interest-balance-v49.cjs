/**
 * Multi-interest balance + Match calibration regressions (V4.9.1).
 * Deterministic fixtures — no Trakt / live user data / hardcoded title favoritism.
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
  preferenceGenrePoolSlugs,
  meaningfulDistinctiveGenres,
  collapseCoLabeledRetrievalGenres,
  buildInterestClusters,
  diversifyClustersByTasteFamily,
  distinctiveTasteFamily,
  diversifyDiscoverRanking,
  buildDiscoverRecommendations,
  scoreCandidateBreakdown,
  buildMatchScoreFromTotal,
  MATCH_SCORE_ANCHORS,
  MATCH_SCORE_VERSION,
  DISCOVER_DIVERSITY_MAX_SCORE_GAP,
  DISCOVER_DIVERSITY_MATCH_SLACK,
  PREFERENCE_ENGINE_VERSION,
};`)();

let checks = 0;
function verify(ok, label, detail) {
  if (!ok) {
    throw new Error(`${label}: ${JSON.stringify(detail)}`);
  }
  checks += 1;
}

function showProfile(seeds, mediaKind = 'show') {
  const bag = mediaKind === 'movie' ? { movies: {}, shows: {} } : { movies: {}, shows: {} };
  const media = {};
  seeds.forEach(([id, tags, rating = 10, subs = []]) => {
    media[id] = {
      id, title: id, type: mediaKind === 'movie' ? 'movie' : 'show',
      genres: tags, subgenres: subs,
      overview: `${id} ${tags.join(' ')} narrative synopsis for token coverage tests.`,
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

function familySet(pages) {
  return new Set((pages || []).map((slug) => {
    if (slug === 'science-fiction') return 'sciencefiction';
    return slug;
  }).map((g) => api.distinctiveTasteFamily([g]) || g));
}

function score(profile, media) {
  const bd = api.scoreCandidateBreakdown(media, profile, { id: media.id, disableSemantic: true });
  const match = api.buildMatchScoreFromTotal(bd.total, { profile, media });
  return { total: bd.total, percent: match.percent, preference: bd.preference, similarity: bd.similarity };
}

function mkCandidate(id, genres, subgenres, scoreTotal, preference = 0.5, similarity = 0.3) {
  return {
    id,
    score: scoreTotal,
    media: { id, title: id, genres, subgenres },
    breakdown: { preference, similarity },
  };
}

// --- Calibration primitives ---
verify(api.MATCH_SCORE_VERSION >= 2, 'match version bumped for recalibration');
verify(api.DISCOVER_DIVERSITY_MAX_SCORE_GAP >= 0.45, 'diversity gap allows ~5–10 Match points');
verify(api.DISCOVER_DIVERSITY_MATCH_SLACK >= 8, 'diversity Match slack allows multi-point gaps');
const anchors = api.MATCH_SCORE_ANCHORS;
verify(anchors.some((a) => a.total === 1.75 && a.percent === 92), 'upper band 1.75→92');
verify(anchors.some((a) => a.total === 1.9 && a.percent === 94), 'upper band 1.9→94');
verify(anchors.some((a) => a.total === 2.1 && a.percent === 96), 'upper band 2.1→96');
const p92 = api.buildMatchScoreFromTotal(1.75, {
  profile: { ready: true }, media: { genres: ['fantasy'] },
}).percent;
const p94 = api.buildMatchScoreFromTotal(1.9, {
  profile: { ready: true }, media: { genres: ['fantasy'] },
}).percent;
const p96 = api.buildMatchScoreFromTotal(2.1, {
  profile: { ready: true }, media: { genres: ['fantasy'] },
}).percent;
verify(p92 === 92 && p94 === 94 && p96 === 96, 'anchor interpolation exact', { p92, p94, p96 });
verify(
  api.buildMatchScoreFromTotal(1.82, { profile: { ready: true }, media: { genres: ['crime'] } }).percent
    !== api.buildMatchScoreFromTotal(2.05, { profile: { ready: true }, media: { genres: ['crime'] } }).percent,
  'near-ceiling totals no longer collapse to one Match'
);

// --- A: fantasy/history only ---
{
  const p = showProfile([
    ['a1', ['fantasy', 'drama'], 10, ['epic-fantasy']],
    ['a2', ['fantasy', 'adventure'], 10, ['epic-fantasy']],
    ['a3', ['history', 'drama'], 9, ['historical-drama']],
    ['a4', ['fantasy', 'history'], 9, ['epic-fantasy']],
    ['a5', ['history', 'war'], 8, ['historical-drama']],
    ['a6', ['fantasy', 'drama'], 10, ['dark-fantasy']],
  ]);
  const pages = api.preferenceGenrePoolSlugs(p);
  const families = familySet(pages);
  verify(pages.includes('fantasy') || pages.includes('history'), 'A retrieval keeps specialty', pages);
  verify(!pages.includes('crime'), 'A no crime page without evidence', pages);
  verify(families.size >= 1, 'A at least one family', [...families]);
  const fantasyCand = score(p, {
    id: 'cand-fantasy', genres: ['fantasy', 'adventure'], subgenres: ['epic-fantasy'],
    overview: 'epic fantasy kingdom war dragons magic destiny chronicle.',
  });
  const crimeCand = score(p, {
    id: 'cand-crime', genres: ['crime', 'thriller'], subgenres: ['gangster'],
    overview: 'organized crime family violence drugs city underworld.',
  });
  verify(fantasyCand.total > crimeCand.total + 0.35, 'A fantasy beats crime', {
    fantasy: fantasyCand, crime: crimeCand,
  });
}

// --- B: fantasy/history then add crime (multi-interest preservation) ---
{
  const original = showProfile([
    ['b1', ['fantasy', 'drama'], 10, ['epic-fantasy']],
    ['b2', ['fantasy', 'adventure'], 10, ['epic-fantasy']],
    ['b3', ['history', 'drama'], 9, ['historical-drama']],
    ['b4', ['fantasy', 'history'], 9, ['epic-fantasy']],
    ['b5', ['history', 'war'], 8, ['historical-drama']],
  ]);
  const updated = showProfile([
    ['b1', ['fantasy', 'drama'], 10, ['epic-fantasy']],
    ['b2', ['fantasy', 'adventure'], 10, ['epic-fantasy']],
    ['b3', ['history', 'drama'], 9, ['historical-drama']],
    ['b4', ['fantasy', 'history'], 9, ['epic-fantasy']],
    ['b5', ['history', 'war'], 8, ['historical-drama']],
    ['b6', ['crime', 'drama'], 10, ['gangster']],
    ['b7', ['crime', 'thriller'], 10, ['organized-crime']],
    ['b8', ['crime', 'mystery'], 9, ['neo-noir']],
    ['b9', ['comedy'], 7, ['adult-animation']],
  ]);
  const origPages = api.preferenceGenrePoolSlugs(original);
  const pages = api.preferenceGenrePoolSlugs(updated);
  const clusters = updated.interestClusters || [];
  const clusterFamilies = new Set(clusters.map((c) => api.distinctiveTasteFamily(c.genres || []) || c.key));
  verify(pages.includes('crime'), 'B crime retrieval present', pages);
  verify(
    pages.includes('fantasy') || pages.includes('history') || pages.includes('war'),
    'B prior specialty still has a retrieval page',
    { pages, origPages, clusterFamilies: [...clusterFamilies] }
  );
  verify(clusterFamilies.size >= 2, 'B clusters span 2+ taste families', {
    clusters: clusters.map((c) => c.key), families: [...clusterFamilies],
  });
  const meaningful = api.meaningfulDistinctiveGenres(updated);
  verify(
    meaningful.some((g) => ['fantasy', 'history', 'war'].includes(g)),
    'B meaningful distinctives keep prior interest',
    meaningful
  );
  verify(
    !(['thriller', 'mystery', 'crime'].every((g) => pages.includes(g))),
    'B crime companions do not fill entire genre budget',
    pages
  );

  const fantasyCand = score(updated, {
    id: 'b-fan', genres: ['fantasy', 'adventure'], subgenres: ['epic-fantasy'],
    overview: 'epic fantasy kingdom magic dragons chronicle war destiny.',
  });
  const crimeCand = score(updated, {
    id: 'b-crm', genres: ['crime', 'thriller'], subgenres: ['gangster'],
    overview: 'organized crime family violence drugs city underworld power.',
  });
  // Prior interest must remain competitive — not disappear from scoring.
  verify(fantasyCand.total > 0.8, 'B fantasy candidate stays strong', fantasyCand);
  verify(crimeCand.total > 0.8, 'B crime candidate recognized', crimeCand);
  verify(
    Math.abs(fantasyCand.total - crimeCand.total) < 1.2,
    'B dual interests both competitive (not one wiped)',
    { fantasy: fantasyCand.total, crime: crimeCand.total }
  );

  // Diversity V4.9.2: quality secondary family must appear in visible top 8.
  const ranked = [
    ...Array.from({ length: 12 }, (_, i) => mkCandidate(
      `crime-${i}`, ['crime', 'thriller'], ['gangster'], 2 - i * 0.02
    )),
    mkCandidate('fantasy-near', ['fantasy', 'adventure'], ['epic-fantasy'], 1.84),
    mkCandidate('fantasy-far', ['fantasy', 'adventure'], ['epic-fantasy'], 1.2),
  ];
  const diversified = api.diversifyDiscoverRanking(ranked, updated);
  verify(diversified[0].id === ranked[0].id, 'B absolute best stays #1');
  verify(
    diversified.slice(0, 8).some((row) => row.id === 'fantasy-near'),
    'B secondary family visible in top 8',
    diversified.slice(0, 8).map((r) => r.id)
  );
  verify(
    !diversified.slice(0, 8).some((row) => row.id === 'fantasy-far'),
    'B far/weak secondary stays out of rail',
    diversified.slice(0, 8).map((r) => r.id)
  );
}

// --- C: crime-only ---
{
  const p = showProfile([
    ['c1', ['crime', 'drama'], 10, ['gangster']],
    ['c2', ['crime', 'thriller'], 10, ['organized-crime']],
    ['c3', ['crime', 'mystery'], 9, ['neo-noir']],
    ['c4', ['crime', 'drama'], 9, ['police-procedural']],
    ['c5', ['thriller', 'mystery'], 8, ['neo-noir']],
    ['c6', ['crime', 'action'], 10, ['heist']],
  ]);
  const pages = api.preferenceGenrePoolSlugs(p);
  verify(pages.includes('crime'), 'C crime retrieval', pages);
  verify(!pages.includes('fantasy'), 'C no forced fantasy diversity', pages);
  const crimeCand = score(p, {
    id: 'c-crm', genres: ['crime', 'thriller'], subgenres: ['gangster'],
    overview: 'organized crime family violence drugs city underworld.',
  });
  const fantasyCand = score(p, {
    id: 'c-fan', genres: ['fantasy', 'adventure'], subgenres: ['epic-fantasy'],
    overview: 'epic fantasy kingdom magic dragons chronicle war destiny.',
  });
  verify(crimeCand.total > fantasyCand.total + 0.35, 'C mono crime stays dominant', {
    crime: crimeCand, fantasy: fantasyCand,
  });
}

// --- D: multi-genre movies ---
{
  const p = showProfile([
    ['d1', ['western', 'drama'], 10, ['revisionist-western']],
    ['d2', ['western', 'crime'], 10, ['revisionist-western']],
    ['d3', ['crime', 'thriller'], 10, ['neo-noir']],
    ['d4', ['horror', 'thriller'], 9, ['psychological-horror']],
    ['d5', ['sciencefiction', 'adventure'], 9, ['space-opera']],
    ['d6', ['sciencefiction', 'action'], 8, ['space-opera']],
    ['d7', ['horror', 'mystery'], 8, ['supernatural-horror']],
    ['d8', ['western', 'action'], 9, ['revisionist-western']],
  ], 'movie');
  const pages = api.preferenceGenrePoolSlugs(p);
  const families = familySet(pages);
  verify(families.size >= 2, 'D retrieval spans 2+ families', { pages, families: [...families] });
  verify(
    ['western', 'crime', 'horror', 'science-fiction', 'sciencefiction']
      .filter((g) => pages.includes(g) || pages.includes(g.replace('sciencefiction', 'science-fiction')))
      .length >= 2,
    'D at least two specialty pages',
    pages
  );
}

// --- E: franchise-heavy + other interests ---
{
  const p = showProfile([
    ['e1', ['sciencefiction', 'action'], 10, ['superhero']],
    ['e2', ['sciencefiction', 'action'], 10, ['superhero']],
    ['e3', ['sciencefiction', 'adventure'], 9, ['superhero']],
    ['e4', ['sciencefiction', 'action'], 9, ['superhero']],
    ['e5', ['crime', 'drama'], 10, ['gangster']],
    ['e6', ['crime', 'thriller'], 9, ['organized-crime']],
    ['e7', ['fantasy', 'adventure'], 9, ['epic-fantasy']],
  ], 'movie');
  const pages = api.preferenceGenrePoolSlugs(p);
  const clusters = p.interestClusters || [];
  const families = new Set(clusters.map((c) => api.distinctiveTasteFamily(c.genres || []) || c.key));
  verify(families.size >= 2, 'E franchise does not erase other cluster families', {
    families: [...families], pages, keys: clusters.map((c) => c.key),
  });
  verify(
    pages.includes('crime') || pages.includes('fantasy')
      || pages.includes('science-fiction'),
    'E non-franchise interest can still retrieve',
    pages
  );
}

// --- F: explicit negative genre ---
{
  const p = showProfile([
    ['f1', ['fantasy', 'adventure'], 10, ['epic-fantasy']],
    ['f2', ['fantasy', 'drama'], 10, ['dark-fantasy']],
    ['f3', ['fantasy', 'history'], 9, ['epic-fantasy']],
    ['f4', ['history', 'war'], 9, ['historical-drama']],
    ['f5', ['horror', 'thriller'], 2, ['slashers']],
    ['f6', ['horror', 'mystery'], 2, ['supernatural-horror']],
  ]);
  const pages = api.preferenceGenrePoolSlugs(p);
  verify(!pages.includes('horror'), 'F negative horror not retrieved', pages);
  const horrorCand = score(p, {
    id: 'f-hor', genres: ['horror', 'thriller'], subgenres: ['slashers'],
    overview: 'horror killer fear blood night nightmare terror stalking.',
  });
  const fantasyCand = score(p, {
    id: 'f-fan', genres: ['fantasy', 'adventure'], subgenres: ['epic-fantasy'],
    overview: 'epic fantasy kingdom magic dragons chronicle war destiny.',
  });
  verify(fantasyCand.total > horrorCand.total + 0.5, 'F negatives suppress disliked genre', {
    fantasy: fantasyCand, horror: horrorCand,
  });
}

// --- G: cold-start / sparse ---
{
  const p = showProfile([
    ['g1', ['comedy'], 8],
    ['g2', ['drama'], 7],
  ]);
  verify(p.ready === true || p.ready === false, 'G profile builds', p.confidence);
  const match = api.buildMatchScoreFromTotal(1.5, {
    profile: p.ready ? p : { ready: false },
    media: { genres: ['comedy'] },
  });
  if (!p.ready) {
    verify(!match.available, 'G cold match hidden');
  }
}

// --- H: many pos/neg ---
{
  const seeds = [];
  for (let i = 0; i < 12; i += 1) {
    seeds.push([`h-pos-${i}`, i % 2 ? ['crime', 'thriller'] : ['fantasy', 'adventure'], 9 + (i % 2),
      i % 2 ? ['gangster'] : ['epic-fantasy']]);
  }
  for (let i = 0; i < 6; i += 1) {
    seeds.push([`h-neg-${i}`, ['romance', 'comedy'], 2, ['romcom']]);
  }
  const p = showProfile(seeds);
  const pages = api.preferenceGenrePoolSlugs(p);
  verify(
    (pages.includes('crime') || pages.includes('fantasy'))
      && !pages.includes('romance'),
    'H large library keeps positives, skips negative romance',
    pages
  );
  const rom = score(p, {
    id: 'h-rom', genres: ['romance', 'comedy'], subgenres: ['romcom'],
    overview: 'romance love couple dating comedy heart wedding feelings.',
  });
  verify(rom.total < 0.35, 'H negatives keep romcom weak', rom);
}

// --- I: movie vs show preferences separated by mediaKind ---
{
  const movieP = showProfile([
    ['i-m1', ['western', 'drama'], 10],
    ['i-m2', ['western', 'action'], 10],
    ['i-m3', ['western', 'crime'], 9],
    ['i-m4', ['horror', 'thriller'], 9],
    ['i-m5', ['horror', 'mystery'], 8],
  ], 'movie');
  const showP = showProfile([
    ['i-s1', ['fantasy', 'drama'], 10],
    ['i-s2', ['fantasy', 'adventure'], 10],
    ['i-s3', ['history', 'war'], 9],
    ['i-s4', ['fantasy', 'history'], 9],
    ['i-s5', ['history', 'drama'], 8],
  ], 'show');
  const moviePages = api.preferenceGenrePoolSlugs(movieP);
  const showPages = api.preferenceGenrePoolSlugs(showP);
  verify(
    moviePages.includes('western') || moviePages.includes('horror'),
    'I movie profile western/horror',
    moviePages
  );
  verify(
    showPages.includes('fantasy') || showPages.includes('history'),
    'I show profile fantasy/history',
    showPages
  );
  verify(
    !showPages.includes('western'),
    'I show profile not polluted by movie western',
    showPages
  );
}

// --- J: large multi-interest library ---
{
  const seeds = [];
  const packs = [
    [['fantasy', 'adventure'], 'epic-fantasy'],
    [['crime', 'thriller'], 'gangster'],
    [['horror', 'mystery'], 'supernatural-horror'],
    [['sciencefiction', 'action'], 'space-opera'],
  ];
  packs.forEach(([tags, sub], pi) => {
    for (let i = 0; i < 5; i += 1) {
      seeds.push([`j-${pi}-${i}`, tags, 8 + (i % 3), [sub]]);
    }
  });
  const p = showProfile(seeds, 'movie');
  const pages = api.preferenceGenrePoolSlugs(p);
  const families = familySet(pages);
  verify(families.size >= 2, 'J large library retrieval multi-family', {
    pages, families: [...families],
  });
  const clusterFamilies = new Set(
    (p.interestClusters || []).map((c) => api.distinctiveTasteFamily(c.genres || []) || c.key)
  );
  verify(clusterFamilies.size >= 2, 'J clusters multi-family', [...clusterFamilies]);
}

// Collapse helper unit: co-labeled weak companions drop
{
  const p = showProfile([
    ['k1', ['crime', 'thriller', 'mystery'], 10],
    ['k2', ['crime', 'thriller'], 10],
    ['k3', ['crime', 'mystery'], 9],
    ['k4', ['crime', 'thriller', 'drama'], 9],
    ['k5', ['crime', 'action'], 8],
    ['k6', ['fantasy', 'adventure'], 10],
    ['k7', ['fantasy', 'drama'], 9],
  ]);
  const collapsed = api.collapseCoLabeledRetrievalGenres(
    ['crime', 'thriller', 'mystery', 'fantasy'],
    p
  );
  verify(collapsed.includes('crime'), 'collapse keeps crime', collapsed);
  verify(collapsed.includes('fantasy'), 'collapse keeps independent fantasy', collapsed);
  verify(
    !(collapsed.includes('thriller') && collapsed.includes('mystery') && collapsed.includes('crime')),
    'collapse drops co-labeled companions',
    collapsed
  );
}

console.log(`Multi-interest balance V4.9.1 ${checks}/${checks} PASS`);
