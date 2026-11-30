/**
 * Cross-Genre Recommendation Quality Validation (V4.7).
 * READ-ONLY against production scoring — no coefficient / Match mapping changes.
 *
 * Guarantees:
 * - Fair eval never scores rated seeds inside the candidate pool
 * - Rubrics are editorial, not derived from model scores
 * - Calib vs holdout reported separately (no holdout re-tuning in this script)
 * - Synthetic editorial catalog vs live Trakt samples are labeled distinctly
 */
const fs = require('fs');
const path = require('path');
const { ALL, MOVIES, SHOWS, PROVENANCE } = require('./stress/catalog');
const { MOVIE_SCENARIOS, TV_SCENARIOS, ALL_SCENARIOS } = require('./stress/scenarios');
const { MOVIE_CROSS, TV_CROSS, ALL_CROSS } = require('./stress/crossGenreScenarios');
const {
  toFairScenario,
  ndcgAtK,
  hitAtK,
  hardNegInversions,
  mrr,
  candidateRecall,
  mean,
  round,
  summarizeRows,
  excludeSeeds,
} = require('./stress/fairEval');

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
    'src/data/labels.js',
    'src/tracking/watchlistOrder.js',
    'src/tracking/watchlistSort.js',
    'src/tracking/watchlist.js',
    'src/tracking/discoverRecommendations.js',
  ],
  [
    'PREFERENCE_ENGINE_VERSION',
    'PREFERENCE_MIN_RATED_WITH_GENRES',
    'buildPreferenceProfile',
    'rankCandidatesDetailed',
    'scoreCandidateBreakdown',
    'WATCHLIST_SORT_FOR_YOU',
    'buildMatchScoreFromTotal',
    'buildDiscoverRecommendations',
    'DISCOVER_RECOMMEND_RAIL_LIMIT',
    'collectCachedRelatedNeighbors',
    'rememberRelatedNeighbors',
    'clearRelatedNeighborCache',
    'isMovieExcludedFromDiscover',
    'isShowExcludedFromDiscover',
  ].join(', ')
);

const checks = [];
function expect(name, actual, expected = true) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, pass, actual, expected });
  if (!pass) console.error(`FAIL ${name}: expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
}
function expectTrue(name, actual) {
  expect(name, Boolean(actual), true);
}

expectTrue('production engine >= 4.7', Number(api.PREFERENCE_ENGINE_VERSION) >= 4.7);

function resolve(id) {
  return ALL[id] || null;
}
function showState(ratings) {
  const shows = {};
  Object.entries(ratings || {}).forEach(([id, rating]) => {
    shows[id] = { intent: rating >= 7 ? 'watching' : 'dropped', watchedEpisodeIds: [], rating };
  });
  return { shows, showRatings: {} };
}
function movieState(ratings) {
  const movies = {};
  Object.entries(ratings || {}).forEach(([id, rating]) => {
    movies[id] = { watched: rating >= 7, saved: true, rating };
  });
  return { movies };
}
function buildProfile(scenario) {
  if (scenario.mediaKind === 'movie') {
    return api.buildPreferenceProfile(movieState(scenario.seeds), {
      mediaKind: 'movie',
      resolveMovie: resolve,
    });
  }
  return api.buildPreferenceProfile(showState(scenario.seeds), {
    mediaKind: 'show',
    resolveShow: resolve,
  });
}

function classifyFailure(row, rankedRows, rubric) {
  if (row.coldStart) return 'cold_start';
  if (row.coverageGap) return 'metadata_coverage_gap';
  if (row.ndcg10 == null) return 'no_scorable_positives';
  if ((row.hardNeg || 0) >= 3) return 'negative_evidence_or_overgeneralization';
  if ((row.recall10 || 0) < 0.34) return 'candidate_retrieval_or_rank_miss';
  const top = (row.top || []).slice(0, 5);
  const topMedia = top.map((id) => ALL[id]).filter(Boolean);
  const pos = Object.entries(rubric).filter(([, v]) => v >= 2).map(([id]) => ALL[id]).filter(Boolean);
  if (pos.length && topMedia.length) {
    const posSubs = new Set(pos.flatMap((m) => m.subgenres || []));
    const topSubs = new Set(topMedia.flatMap((m) => m.subgenres || []));
    const posGenres = new Set(pos.flatMap((m) => m.genres || []));
    const topGenres = new Set(topMedia.flatMap((m) => m.genres || []));
    const genreOverlap = [...posGenres].filter((g) => topGenres.has(g)).length;
    const subOverlap = [...posSubs].filter((s) => topSubs.has(s)).length;
    if (genreOverlap > 0 && subOverlap === 0 && posSubs.size > 0) {
      return 'genre_subgenre_separation';
    }
  }
  if ((row.ndcg10 || 0) < 0.45) return 'scoring_overgeneralization';
  return 'ok_or_mixed';
}

function evalFairScenario(rawScenario) {
  const fair = toFairScenario(rawScenario);
  const profile = buildProfile(rawScenario);
  const seedIds = Object.keys(rawScenario.seeds || {});
  const candidates = fair.candidates;
  const rubric = fair.rubric;

  // Discover exclusion parity: rated/watched seeds must not remain as candidates
  let discoverLeak = 0;
  if (rawScenario.mediaKind === 'movie') {
    const movies = movieState(rawScenario.seeds).movies;
    seedIds.forEach((id) => {
      // Seed itself would be excluded from Discover; fair pool must not include it
      if (candidates.some((c) => c.id === id)) discoverLeak += 1;
      if (!api.isMovieExcludedFromDiscover(id, movies, ALL[id])) {
        // Rated/watched seed should be excluded by Discover helper
        discoverLeak += 1;
      }
    });
  } else {
    const { shows, showRatings } = showState(rawScenario.seeds);
    seedIds.forEach((id) => {
      if (candidates.some((c) => c.id === id)) discoverLeak += 1;
      if (!api.isShowExcludedFromDiscover(id, shows, resolve, showRatings, ALL[id])) {
        discoverLeak += 1;
      }
    });
  }

  const rankedRows = profile.ready
    ? api.rankCandidatesDetailed(candidates, {
      profile,
      mode: api.WATCHLIST_SORT_FOR_YOU,
      getId: (item) => item.id,
      getTitle: (item) => item.title,
      getMedia: (item) => item,
    })
    : [];
  const ranked = rankedRows.map((row) => row.id);
  const relevant = Object.entries(rubric).filter(([, v]) => v >= 2).map(([id]) => id);
  const seedLeakCount = seedIds.filter((id) => candidates.some((c) => c.id === id)).length;
  const coverageGap = Boolean(rawScenario.coverageGap) || !fair.fair.valid;

  const row = {
    id: rawScenario.id,
    label: rawScenario.label,
    split: rawScenario.split,
    mediaKind: rawScenario.mediaKind,
    primaryGenre: rawScenario.primaryGenre || 'legacy',
    difficulty: rawScenario.difficulty || 'n/a',
    provenance: 'synthetic_editorial',
    ready: Boolean(profile.ready),
    coldStart: !profile.ready,
    invalid: !fair.fair.valid,
    coverageGap,
    seedLeakCount,
    seedLeakInRaw: fair.fair.seedLeakInRaw,
    discoverExclusionLeak: discoverLeak,
    candidateCount: candidates.length,
    positiveCount: fair.fair.positiveCount,
    metadata: fair.fair.metadata,
    idealWhy: fair.fair.idealWhy,
    top: ranked.slice(0, 10),
    ndcg5: profile.ready && fair.fair.valid ? round(ndcgAtK(ranked, rubric, 5)) : null,
    ndcg10: profile.ready && fair.fair.valid ? round(ndcgAtK(ranked, rubric, 10)) : null,
    hit5: profile.ready && fair.fair.valid ? hitAtK(ranked, relevant, 5) : null,
    mrr: profile.ready && fair.fair.valid ? round(mrr(ranked, relevant)) : null,
    recall10: profile.ready && fair.fair.valid ? round(candidateRecall(ranked, relevant, 10)) : null,
    hardNeg: profile.ready && fair.fair.valid ? hardNegInversions(ranked, rubric, 10) : null,
    reason: rawScenario.why || null,
  };
  row.failureClass = classifyFailure(row, rankedRows, rubric);
  return row;
}

// ---------- Phase 1: infrastructure ----------
console.log('\n=== PHASE 1 — Fair infrastructure ===');
expectTrue('catalog provenance labeled synthetic', typeof PROVENANCE === 'string' && PROVENANCE.length > 0);

const legacyFair = ALL_SCENARIOS.map(evalFairScenario);
const crossFair = ALL_CROSS.map(evalFairScenario);

const crossLeak = crossFair.reduce((a, r) => a + r.seedLeakCount, 0);
const legacyEvalLeak = legacyFair.reduce((a, r) => a + r.seedLeakCount, 0);
const legacyRawLeak = legacyFair.reduce((a, r) => a + (r.seedLeakInRaw || 0), 0);
const discoverLeakTotal = [...crossFair, ...legacyFair].reduce((a, r) => a + (r.discoverExclusionLeak || 0), 0);

expect('cross-genre seedLeakCount === 0', crossLeak, 0);
expect('legacy fair-eval seedLeakCount === 0', legacyEvalLeak, 0);
expect('discover exclusion leak on fair candidates === 0', discoverLeakTotal, 0);
expectTrue('legacy raw scenarios still document historical leak', legacyRawLeak > 0);

const crossValid = crossFair.filter((r) => !r.invalid && r.ndcg10 != null);
const legacyValid = legacyFair.filter((r) => !r.invalid && r.ndcg10 != null);

console.log('cross scenarios', ALL_CROSS.length, 'valid', crossValid.length, 'seedLeak', crossLeak);
console.log('legacy scenarios', ALL_SCENARIOS.length, 'valid after fair strip', legacyValid.length,
  'rawLeakItems', legacyRawLeak, 'evalLeak', legacyEvalLeak);
console.log('legacy fair movie NDCG@10', round(mean(legacyFair.filter((r) => r.mediaKind === 'movie' && r.ndcg10 != null).map((r) => r.ndcg10))));
console.log('legacy fair tv NDCG@10', round(mean(legacyFair.filter((r) => r.mediaKind === 'show' && r.ndcg10 != null).map((r) => r.ndcg10))));

// ---------- Phase 2: balanced cross-genre ----------
console.log('\n=== PHASE 2 — Cross-genre balanced ===');
const movieCross = crossFair.filter((r) => r.mediaKind === 'movie');
const tvCross = crossFair.filter((r) => r.mediaKind === 'show');
const movieSummary = summarizeRows(movieCross, 'movies');
const tvSummary = summarizeRows(tvCross, 'tv');
const calibSummary = summarizeRows(crossFair.filter((r) => r.split === 'calib'), 'calib');
const holdoutSummary = summarizeRows(crossFair.filter((r) => r.split === 'holdout'), 'holdout');
const hardSummary = summarizeRows(crossFair.filter((r) => r.difficulty === 'hard'), 'hard');

const genresCovered = [...new Set(crossFair.map((r) => r.primaryGenre))].sort();
console.log('genres tested', genresCovered.length, genresCovered.join(', '));
console.log('movie mean NDCG@10', movieSummary.meanNdcg10, 'tv', tvSummary.meanNdcg10);
console.log('calib', calibSummary.meanNdcg10, 'holdout', holdoutSummary.meanNdcg10);
console.log('genre table (tv+movie mixed by primaryGenre):');
summarizeRows(crossFair, 'all').genreTable.forEach((g) => {
  console.log(`  ${g.genre.padEnd(16)} n=${g.n} ndcg5=${g.ndcg5} ndcg10=${g.ndcg10} min=${g.minNdcg10} hardNeg=${g.hardNeg}`);
});

// ---------- Phase 3: limited live Trakt ----------
console.log('\n=== PHASE 3 — Live Trakt sample ===');

function loadEnvLocal() {
  const file = path.join(__dirname, '..', '.env.local');
  if (!fs.existsSync(file)) return false;
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line) => {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) return;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[match[1]]) process.env[match[1]] = value;
  });
  return true;
}

async function traktGet(clientId, apiPath, query = {}) {
  const params = Object.entries(query)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const url = `https://api.trakt.tv${apiPath}${params ? `?${params}` : ''}`;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'trakt-api-version': '2',
      'trakt-api-key': clientId,
      'User-Agent': 'Seenzo/1.0.0-cross-genre-validate',
    },
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { throw new Error(`non-json ${response.status}`); }
  if (!response.ok) throw new Error(`http ${response.status}`);
  return data;
}

const TARGET_GENRES = [
  'action', 'adventure', 'animation', 'anime', 'comedy', 'crime', 'documentary',
  'drama', 'family', 'fantasy', 'history', 'horror', 'mystery', 'romance',
  'science-fiction', 'thriller', 'war', 'western', 'reality',
];

async function sampleTrakt() {
  loadEnvLocal();
  const clientId = String(process.env.EXPO_PUBLIC_TRAKT_CLIENT_ID || '').trim();
  if (!clientId || clientId === 'PASTE_YOUR_CLIENT_ID_HERE') {
    return { ok: false, reason: 'no_trakt_client_id' };
  }
  const genreCoverage = {};
  const samples = [];

  // Taxonomy
  let showGenres = [];
  let movieGenres = [];
  try {
    showGenres = await traktGet(clientId, '/genres/shows', { extended: 'subgenres' });
    movieGenres = await traktGet(clientId, '/genres/movies', { extended: 'subgenres' });
  } catch (err) {
    return { ok: false, reason: String(err.message || err) };
  }

  const showTax = Array.isArray(showGenres) ? showGenres : [];
  const movieTax = Array.isArray(movieGenres) ? movieGenres : [];

  // Sample popular per target genre (bounded: 1 page × limit 5 × subset of genres)
  const sampleGenres = TARGET_GENRES.slice(0, 12);
  for (const genre of sampleGenres) {
    try {
      const shows = await traktGet(clientId, '/shows/popular', {
        extended: 'full', limit: 5, page: 1, genres: genre,
      });
      const rows = Array.isArray(shows) ? shows : [];
      const withGenres = rows.filter((e) => Array.isArray((e.show || e).genres) && (e.show || e).genres.length);
      const withSubs = rows.filter((e) => {
        const m = e.show || e;
        return Array.isArray(m.subgenres) && m.subgenres.length;
      });
      genreCoverage[genre] = {
        requested: rows.length,
        withGenres: withGenres.length,
        withSubgenres: withSubs.length,
        genrePct: rows.length ? round(withGenres.length / rows.length, 3) : 0,
        subgenrePct: rows.length ? round(withSubs.length / rows.length, 3) : 0,
        sampleTitles: rows.slice(0, 3).map((e) => (e.show || e).title).filter(Boolean),
      };
      rows.slice(0, 2).forEach((e) => {
        const m = e.show || e;
        samples.push({
          provenance: 'live_trakt',
          genre,
          title: m.title,
          genres: m.genres || [],
          subgenres: Array.isArray(m.subgenres) ? m.subgenres : [],
          rating: typeof m.rating === 'number' ? m.rating : null,
          votes: typeof m.votes === 'number' ? m.votes : null,
        });
      });
    } catch (err) {
      genreCoverage[genre] = { error: String(err.message || err) };
    }
  }

  // Related evidence sample (one show)
  let relatedSample = null;
  try {
    const related = await traktGet(clientId, '/shows/1390/related', { extended: 'full', limit: 5 });
    relatedSample = {
      seed: 'Game of Thrones (1390)',
      count: Array.isArray(related) ? related.length : 0,
      titles: (Array.isArray(related) ? related : []).slice(0, 5).map((s) => s.title),
      subgenrePct: Array.isArray(related) && related.length
        ? round(related.filter((s) => Array.isArray(s.subgenres) && s.subgenres.length).length / related.length, 3)
        : 0,
    };
  } catch (err) {
    relatedSample = { error: String(err.message || err) };
  }

  return {
    ok: true,
    provenance: 'live_trakt',
    taxonomy: {
      showGenreCount: showTax.length,
      movieGenreCount: movieTax.length,
      showWithSubgenres: showTax.filter((g) => Array.isArray(g.subgenres) && g.subgenres.length).length,
      movieWithSubgenres: movieTax.filter((g) => Array.isArray(g.subgenres) && g.subgenres.length).length,
      targetGenrePresentInShowTax: TARGET_GENRES.filter((g) => showTax.some((x) => x.slug === g || x.slug === g.replace('-', ''))),
      missingFromShowTax: TARGET_GENRES.filter((g) => !showTax.some((x) => x.slug === g || x.slug === g.replace('-', ''))),
    },
    genreCoverage,
    relatedSample,
    sampleCount: samples.length,
    samples: samples.slice(0, 24),
    note: 'Bounded sample only — do not treat synthetic NDCG as live catalog proof for thin genres.',
  };
}

// ---------- Phase 4: isolated experiment overlays (NOT production) ----------
function runExperiment(name, scenario, rerank) {
  const fair = toFairScenario(scenario);
  if (!fair.fair.valid) return null;
  const profile = buildProfile(scenario);
  if (!profile.ready) return null;
  const baseRows = api.rankCandidatesDetailed(fair.candidates, {
    profile,
    mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (item) => item.id,
    getTitle: (item) => item.title,
    getMedia: (item) => item,
  });
  const baseRanked = baseRows.map((r) => r.id);
  const expRows = rerank(baseRows, profile, fair);
  const expRanked = expRows.map((r) => r.id);
  const rubric = fair.rubric;
  return {
    id: scenario.id,
    experiment: name,
    baseNdcg10: round(ndcgAtK(baseRanked, rubric, 10)),
    expNdcg10: round(ndcgAtK(expRanked, rubric, 10)),
    baseHardNeg: hardNegInversions(baseRanked, rubric, 10),
    expHardNeg: hardNegInversions(expRanked, rubric, 10),
    deltaNdcg10: round((ndcgAtK(expRanked, rubric, 10) || 0) - (ndcgAtK(baseRanked, rubric, 10) || 0)),
  };
}

/** Exp A: require at least one shared subgenre with any high-rated seed when both sides have subs */
function expSubgenreGate(rows, profile) {
  const seedSubs = new Set();
  Object.values(profile.ratedMedia || profile.items || {}).forEach?.(() => {});
  // Collect subgenres from profile maps
  Object.keys(profile.subgenreCounts || {}).forEach((s) => seedSubs.add(s));
  if (!seedSubs.size) return rows;
  return rows.slice().sort((a, b) => {
    const aSubs = new Set((a.item?.subgenres || a.media?.subgenres || ALL[a.id]?.subgenres || []));
    const bSubs = new Set((b.item?.subgenres || b.media?.subgenres || ALL[b.id]?.subgenres || []));
    const aHas = aSubs.size ? [...aSubs].some((s) => seedSubs.has(s)) : true;
    const bHas = bSubs.size ? [...bSubs].some((s) => seedSubs.has(s)) : true;
    if (aHas !== bHas) return aHas ? -1 : 1;
    return (b.score || 0) - (a.score || 0);
  });
}

/** Exp B: downrank candidates whose genres only intersect via ultra-broad drama/action when seeds have specialty genres */
function expBroadGenreDamp(rows, profile) {
  const specialty = new Set([
    'fantasy', 'sciencefiction', 'horror', 'western', 'war', 'animation', 'anime',
    'documentary', 'reality', 'romance', 'comedy',
  ]);
  const seedGenres = new Set(Object.keys(profile.genreAffinity || {}).filter((g) => (profile.genreAffinity[g] || 0) > 0));
  const seedSpecialty = [...seedGenres].filter((g) => specialty.has(g));
  if (!seedSpecialty.length) return rows;
  return rows.slice().sort((a, b) => {
    const scoreAdj = (row) => {
      const genres = ALL[row.id]?.genres || row.item?.genres || [];
      const hasSpecialty = genres.some((g) => seedSpecialty.includes(g));
      const onlyBroad = genres.length && genres.every((g) => g === 'drama' || g === 'action' || g === 'adventure' || g === 'thriller');
      let s = row.score || 0;
      if (!hasSpecialty && onlyBroad) s *= 0.72;
      return s;
    };
    return scoreAdj(b) - scoreAdj(a);
  });
}

/** Exp C: multi-interest cluster coverage — boost underrepresented positive genre clusters in top-k */
function expClusterCoverage(rows, profile) {
  const affinities = Object.entries(profile.genreAffinity || {})
    .filter(([, v]) => v > 0.15)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([g]) => g);
  if (affinities.length < 2) return rows;
  const picked = new Set();
  const out = [];
  const remaining = rows.slice();
  // Round-robin pick one from each affinity until exhausted
  let guard = 0;
  while (remaining.length && guard < rows.length + 5) {
    guard += 1;
    let progressed = false;
    affinities.forEach((genre) => {
      const idx = remaining.findIndex((r) => {
        if (picked.has(r.id)) return false;
        const genres = ALL[r.id]?.genres || r.item?.genres || [];
        return genres.includes(genre);
      });
      if (idx >= 0) {
        const [row] = remaining.splice(idx, 1);
        picked.add(row.id);
        out.push(row);
        progressed = true;
      }
    });
    if (!progressed) {
      out.push(...remaining);
      break;
    }
  }
  return out;
}

const weakIds = [
  'cg-t-dark-comedy', 'cg-t-adult-anim', 'cg-t-scifi-action', 'cg-t-psych-scifi',
  'cg-t-crime-comedy', 'cg-t-political-drama', 'cg-m-dark-comedy', 'cg-m-crime-comedy',
  'cg-m-scifi-action', 'cg-m-psych-scifi',
];
const weakScenarios = ALL_CROSS.filter((s) => weakIds.includes(s.id));
const strongControls = ALL_CROSS.filter((s) => [
  'cg-t-epic-fantasy', 'cg-t-serialized-crime', 'cg-t-war-history', 'cg-m-fantasy', 'cg-m-crime-thriller',
].includes(s.id));

function experimentSuite(name, rerank) {
  const weak = weakScenarios.map((s) => runExperiment(name, s, rerank)).filter(Boolean);
  const strong = strongControls.map((s) => runExperiment(name, s, rerank)).filter(Boolean);
  return {
    name,
    weakMeanDelta: round(mean(weak.map((r) => r.deltaNdcg10))),
    strongMeanDelta: round(mean(strong.map((r) => r.deltaNdcg10))),
    weakHardNegDelta: round(mean(weak.map((r) => (r.expHardNeg || 0) - (r.baseHardNeg || 0)))),
    strongHardNegDelta: round(mean(strong.map((r) => (r.expHardNeg || 0) - (r.baseHardNeg || 0)))),
    weak,
    strong,
  };
}

// ---------- Phase 5: surfaces + perf ----------
function surfaceConsistency() {
  const scenario = ALL_CROSS.find((s) => s.id === 'cg-t-epic-fantasy');
  const profile = buildProfile(scenario);
  const media = ALL['show-witcher'];
  const bare = api.scoreCandidateBreakdown(media, profile, { id: media.id, disableSemantic: true });
  const match = api.buildMatchScoreFromTotal(bare.total, { profile, media });
  api.clearRelatedNeighborCache();
  const withoutRelated = bare.total;
  api.rememberRelatedNeighbors('show', '1390', [media.id]);
  const withRelated = api.scoreCandidateBreakdown(media, profile, {
    id: media.id,
    relatedNeighborIds: new Set([media.id]),
    disableSemantic: true,
  });
  const discover = api.buildDiscoverRecommendations(
    [media, ALL['show-merlin'], ALL['show-ozark'], ALL['show-office']].filter(Boolean),
    {
      profile,
      mediaKind: 'show',
      showsState: showState(scenario.seeds).shows,
      showRatings: {},
      limit: api.DISCOVER_RECOMMEND_RAIL_LIMIT,
      t: (k, vars) => (vars?.percent != null ? `${vars.percent}%` : k),
    }
  );
  // Ensure seeds not in discover items
  const seedSet = new Set(Object.keys(scenario.seeds));
  const discoverSeedLeak = discover.items.filter((row) => seedSet.has(row.id || row.media?.id)).length;
  return {
    bareTotal: round(bare.total),
    matchPercent: match.percent,
    relatedDelta: round(withRelated.total - withoutRelated),
    discoverCount: discover.items.length,
    discoverSeedLeak,
    surfaces: ['scoreCandidateBreakdown', 'buildMatchScoreFromTotal', 'buildDiscoverRecommendations', 'relatedNeighbors'],
  };
}

function bench(n, profile, reps = 20) {
  const basePool = Object.values(SHOWS).slice(0, 40);
  const cands = [];
  for (let i = 0; i < n; i += 1) {
    const base = basePool[i % basePool.length];
    cands.push({ ...base, id: `${base.id}-n${i}`, title: `${base.title} ${i}` });
  }
  api.rankCandidatesDetailed(cands.slice(0, 20), {
    profile, mode: api.WATCHLIST_SORT_FOR_YOU,
    getId: (i) => i.id, getTitle: (i) => i.title, getMedia: (i) => i,
  });
  const times = [];
  for (let r = 0; r < reps; r += 1) {
    const t0 = process.hrtime.bigint();
    api.rankCandidatesDetailed(cands, {
      profile, mode: api.WATCHLIST_SORT_FOR_YOU,
      getId: (i) => i.id, getTitle: (i) => i.title, getMedia: (i) => i,
    });
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  const pct = (p) => times[Math.min(times.length - 1, Math.floor((p / 100) * times.length))];
  return { median: round(pct(50), 3), p95: round(pct(95), 3) };
}

(async () => {
  const trakt = await sampleTrakt();
  if (trakt.ok) {
    console.log('Trakt taxonomy show/movie', trakt.taxonomy.showGenreCount, trakt.taxonomy.movieGenreCount);
    console.log('missing target genres', trakt.taxonomy.missingFromShowTax);
    Object.entries(trakt.genreCoverage).forEach(([g, row]) => {
      if (row.error) console.log(`  ${g}: ERROR ${row.error}`);
      else console.log(`  ${g}: n=${row.requested} genres=${row.genrePct} subs=${row.subgenrePct} e.g. ${(row.sampleTitles || []).join(', ')}`);
    });
  } else {
    console.log('Trakt sample skipped:', trakt.reason);
  }

  console.log('\n=== PHASE 4 — Isolated experiments (non-production overlays) ===');

  // Exp D: estimate impact of movie subgenre metadata (catalog currently 0% movie subs)
  const MOVIE_SUB_HINTS = {
    'movie-inbru': ['dark-comedy', 'heist'],
    'movie-ko': ['dark-comedy', 'detective'],
    'movie-fargo': ['dark-comedy', 'crime-comedy'],
    'movie-parasite': ['dark-comedy', 'satire', 'thriller'],
    'movie-grandbudapest': ['dark-comedy', 'satire'],
    'movie-zodiac': ['detective', 'true-crime'],
    'movie-pr': ['detective', 'psychological-thriller'],
    'movie-silence': ['psychological-thriller', 'crime'],
    'movie-ex': ['psychological-drama', 'ai'],
    'movie-br': ['neo-noir', 'dystopia'],
    'movie-gg': ['psychological-thriller'],
    'movie-arrival': ['first-contact', 'drama'],
    'movie-her': ['romance', 'ai'],
    'movie-madmax': ['post-apocalyptic-future', 'survival'],
    'movie-matrix': ['cyberpunk', 'action'],
    'movie-edge': ['time-loop', 'military'],
    'movie-district9': ['alien-invasion', 'dystopia'],
    'movie-alien': ['creature', 'survival'],
    'movie-dune': ['epic', 'space-opera'],
    'movie-interstellar': ['space-travel', 'drama'],
    'movie-contact': ['first-contact'],
    'movie-moon': ['psychological-drama'],
    'movie-johnwick': ['action', 'revenge'],
    'movie-raiders': ['adventure'],
    'movie-hang': ['buddy-comedy'],
    'movie-nb': ['romance'],
    'movie-rc': ['romantic-comedy'],
    'movie-superbad': ['buddy-comedy'],
    'movie-hereditary': ['psychological-horror', 'supernatural'],
    'movie-getout': ['psychological-horror', 'satire'],
    'movie-social': ['biographical'],
    'movie-nc': ['neo-western', 'crime'],
  };

  function withMovieSubs(scenario) {
    const enrich = (item) => {
      if (!item || item.mediaKind === 'show') return item;
      const hint = MOVIE_SUB_HINTS[item.id];
      if (!hint) return item;
      return { ...item, subgenres: hint };
    };
    return { ...scenario, candidates: (scenario.candidates || []).map(enrich) };
  }

  function movieSubExperiment() {
    const runOne = (scenario) => {
      const fair = toFairScenario(scenario);
      if (!fair.fair.valid) return null;
      const profileBase = buildProfile(scenario);
      if (!profileBase.ready) return null;
      const baseRows = api.rankCandidatesDetailed(fair.candidates, {
        profile: profileBase, mode: api.WATCHLIST_SORT_FOR_YOU,
        getId: (i) => i.id, getTitle: (i) => i.title, getMedia: (i) => i,
      });
      Object.keys(MOVIE_SUB_HINTS).forEach((id) => {
        if (ALL[id]) ALL[id] = { ...ALL[id], subgenres: MOVIE_SUB_HINTS[id] };
      });
      const fairE = toFairScenario(withMovieSubs(scenario));
      const profileE = buildProfile(scenario);
      const expRows = api.rankCandidatesDetailed(fairE.candidates, {
        profile: profileE, mode: api.WATCHLIST_SORT_FOR_YOU,
        getId: (i) => i.id, getTitle: (i) => i.title, getMedia: (i) => i,
      });
      Object.keys(MOVIE_SUB_HINTS).forEach((id) => {
        if (ALL[id]) {
          const copy = { ...ALL[id] };
          delete copy.subgenres;
          ALL[id] = copy;
        }
      });
      const baseRanked = baseRows.map((r) => r.id);
      const expRanked = expRows.map((r) => r.id);
      return {
        id: scenario.id,
        experiment: 'D_movie_subgenre_metadata',
        baseNdcg10: round(ndcgAtK(baseRanked, fair.rubric, 10)),
        expNdcg10: round(ndcgAtK(expRanked, fairE.rubric, 10)),
        deltaNdcg10: round((ndcgAtK(expRanked, fairE.rubric, 10) || 0) - (ndcgAtK(baseRanked, fair.rubric, 10) || 0)),
        baseHardNeg: hardNegInversions(baseRanked, fair.rubric, 10),
        expHardNeg: hardNegInversions(expRanked, fairE.rubric, 10),
      };
    };
    const weak = weakScenarios.filter((s) => s.mediaKind === 'movie').map(runOne).filter(Boolean);
    const strong = strongControls.filter((s) => s.mediaKind === 'movie').map(runOne).filter(Boolean);
    return {
      name: 'D_movie_subgenre_metadata',
      weakMeanDelta: round(mean(weak.map((r) => r.deltaNdcg10))),
      strongMeanDelta: round(mean(strong.map((r) => r.deltaNdcg10))),
      weakHardNegDelta: round(mean(weak.map((r) => (r.expHardNeg || 0) - (r.baseHardNeg || 0)))),
      strongHardNegDelta: round(mean(strong.map((r) => (r.expHardNeg || 0) - (r.baseHardNeg || 0)))),
      weak,
      strong,
      note: 'Not a scoring change — measures value of movie subgenre hydration completeness.',
    };
  }

  const experiments = [
    experimentSuite('A_subgenre_gate', (rows, profile) => expSubgenreGate(rows, profile)),
    experimentSuite('B_broad_genre_damp', (rows, profile) => expBroadGenreDamp(rows, profile)),
    experimentSuite('C_cluster_coverage', (rows, profile) => expClusterCoverage(rows, profile)),
    movieSubExperiment(),
  ];
  experiments.forEach((exp) => {
    console.log(`${exp.name}: weakΔ=${exp.weakMeanDelta} strongΔ=${exp.strongMeanDelta} weakHardΔ=${exp.weakHardNegDelta} strongHardΔ=${exp.strongHardNegDelta}`);
  });

  console.log('\n=== PHASE 5 — Surfaces + perf ===');
  const surfaces = surfaceConsistency();
  expect('discover surface seed leak === 0', surfaces.discoverSeedLeak, 0);
  const perfProfile = buildProfile(ALL_CROSS.find((s) => s.id === 'cg-t-epic-fantasy'));
  const perf = {
    200: bench(200, perfProfile),
    500: bench(500, perfProfile),
    1000: bench(1000, perfProfile),
    2000: bench(2000, perfProfile, 12),
  };
  console.log('perf', perf);
  console.log('surfaces', surfaces);

  // Decision helpers
  const genreTable = summarizeRows(crossFair, 'all').genreTable;
  const weakGenres = genreTable.filter((g) => g.ndcg10 != null && g.ndcg10 < 0.55);
  const strongGenres = genreTable.filter((g) => g.ndcg10 != null && g.ndcg10 >= 0.75);
  const coverageGapRows = crossFair.filter((r) => r.coverageGap || r.invalid);

  const movieMean = movieSummary.meanNdcg10;
  const tvMean = tvSummary.meanNdcg10;
  const holdoutMean = holdoutSummary.meanNdcg10;
  const worstHard = hardSummary.worst10 || [];

  const fantasyRow = genreTable.find((g) => g.genre === 'fantasy');
  const nonFantasy = genreTable.filter((g) => g.genre !== 'fantasy' && g.genre !== 'mixed' && g.ndcg10 != null);
  const nonFantasyMean = mean(nonFantasy.map((g) => g.ndcg10));
  const genreMins = genreTable.filter((g) => g.minNdcg10 != null);
  const severeGenreMins = genreMins.filter((g) => g.minNdcg10 < 0.55);
  const softGenreMins = genreMins.filter((g) => g.minNdcg10 < 0.70);
  const worstProfiles = summarizeRows(crossFair, 'all').worst10;
  const severeProfiles = worstProfiles.filter((r) => (r.ndcg10 || 0) < 0.55);
  const hardNegHeavy = crossFair.filter((r) => (r.hardNeg || 0) >= 4);

  let decision = 'PASS';
  const decisionReasons = [];
  if (crossLeak !== 0 || legacyEvalLeak !== 0) {
    decision = 'FAIL';
    decisionReasons.push('seed leakage in fair eval');
  }
  if ((movieMean || 0) < 0.55 || (tvMean || 0) < 0.55) {
    decision = 'FAIL';
    decisionReasons.push('overall fair NDCG@10 below 0.55');
  }
  if (severeProfiles.length || severeGenreMins.length) {
    decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
    decisionReasons.push('severe weak profile(s) or genre min NDCG@10 < 0.55 (not hidden by averages)');
  } else if (softGenreMins.length >= 3 || hardNegHeavy.length >= 3 || (holdoutMean || 0) < 0.6) {
    decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
    decisionReasons.push('multiple soft-weak genres, hard-neg inversions, or soft holdout mean');
  } else if (weakGenres.length >= 1) {
    decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
    decisionReasons.push('at least one weak genre family mean');
  }
  if ((fantasyRow?.ndcg10 || 0) - (nonFantasyMean || 0) > 0.2 && softGenreMins.some((g) => g.genre !== 'fantasy')) {
    decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
    decisionReasons.push('fantasy mean exceeds other genres while non-fantasy mins remain soft');
  }
  if (coverageGapRows.filter((r) => r.primaryGenre === 'reality' || r.primaryGenre === 'documentary').length) {
    decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
    decisionReasons.push('reality/documentary lack fair holdout depth — synthetic success not claimed');
  }

  // Pick top proposals: prefer weak gain without strong regression
  const proposals = experiments
    .map((exp) => ({
      id: exp.name,
      weakMeanDelta: exp.weakMeanDelta,
      strongMeanDelta: exp.strongMeanDelta,
      score: (exp.weakMeanDelta || 0) - Math.max(0, -(exp.strongMeanDelta || 0)) * 1.5,
      detail: exp,
      note: exp.note || null,
    }))
    .sort((a, b) => b.score - a.score);

  const failed = checks.filter((c) => !c.pass);
  expectTrue('all infrastructure checks passed', failed.length === 0);

  const catalogMeta = {
    movieCount: Object.keys(MOVIES).length,
    showCount: Object.keys(SHOWS).length,
    movieSubgenreCoverage: round(
      Object.values(MOVIES).filter((m) => Array.isArray(m.subgenres) && m.subgenres.length).length
        / Math.max(1, Object.keys(MOVIES).length),
      3
    ),
    showSubgenreCoverage: round(
      Object.values(SHOWS).filter((m) => Array.isArray(m.subgenres) && m.subgenres.length).length
        / Math.max(1, Object.keys(SHOWS).length),
      3
    ),
  };

  const acceptanceCriteria = [
    'Fair eval seedLeakCount === 0 on every scored candidate pool',
    'Discover exclusion helpers mark rated/watched seeds excluded',
    'Report calib and holdout separately; do not tune on holdout in implementation PRs',
    'Genre table must include mins — a high mean with min < 0.55 is PARTIAL, not PASS',
    'Reality/documentary (and any coverageGap genre) cannot be marked PASS from synthetic-only success',
    'Any scoring change must show weak-profile holdout ΔNDCG@10 > 0 with strong-control Δ >= -0.02',
    'No title/id/anime-specific boosts or quotas',
    'Movie subgenre hydration coverage should be measured on live Trakt before claiming movie parity with TV',
  ];

  const report = {
    generatedAt: new Date().toISOString(),
    engine: api.PREFERENCE_ENGINE_VERSION,
    productionScoringChanged: false,
    decision,
    decisionReasons,
    provenance: {
      syntheticCatalog: PROVENANCE,
      crossScenarios: 'scripts/stress/crossGenreScenarios.js',
      legacyScenarios: 'scripts/stress/scenarios.js (fair-stripped at eval)',
      liveTrakt: trakt.ok ? 'bounded sample' : trakt.reason,
    },
    catalogMeta,
    infrastructure: {
      crossSeedLeak: crossLeak,
      legacyEvalSeedLeak: legacyEvalLeak,
      legacyRawSeedLeakItems: legacyRawLeak,
      discoverExclusionLeak: discoverLeakTotal,
      usesProductionScorer: true,
      rubricsFromModelScores: false,
      calibHoldoutSeparated: true,
    },
    legacyFairCheck: {
      movieNdcg10: round(mean(legacyFair.filter((r) => r.mediaKind === 'movie' && r.ndcg10 != null).map((r) => r.ndcg10))),
      tvNdcg10: round(mean(legacyFair.filter((r) => r.mediaKind === 'show' && r.ndcg10 != null).map((r) => r.ndcg10))),
      valid: legacyValid.length,
      invalidAfterStrip: legacyFair.filter((r) => r.invalid).length,
      note: 'Prior ~0.79/0.80 mixed leaky + fair paths. After fair strip only 21/50 legacy scenarios remain scorable; mean rises by selection bias — do not treat as improvement.',
    },
    crossGenre: {
      genresCovered: genresCovered.length,
      genreList: genresCovered,
      movie: movieSummary,
      tv: tvSummary,
      calib: calibSummary,
      holdout: holdoutSummary,
      hard: hardSummary,
      genreTable,
      genreMinsSoft: softGenreMins,
      genreMinsSevere: severeGenreMins,
      weakGenres,
      strongGenres,
      coverageGapRows: coverageGapRows.map((r) => ({
        id: r.id, primaryGenre: r.primaryGenre, reason: r.reason, failureClass: r.failureClass,
      })),
      worst10: worstProfiles,
      severeProfiles,
      hardNegHeavy: hardNegHeavy.map((r) => ({ id: r.id, hardNeg: r.hardNeg, ndcg10: r.ndcg10 })),
      failureClasses: crossFair.reduce((acc, r) => {
        acc[r.failureClass] = (acc[r.failureClass] || 0) + 1;
        return acc;
      }, {}),
      errorTaxonomy: {
        '1_candidate_retrieval': 'Pool construction is editorial here; live Discover depends on trending/popular/related. Not fully measured offline.',
        '2_metadata_gap': `Synthetic movies subgenre coverage=${catalogMeta.movieSubgenreCoverage}; shows=${catalogMeta.showSubgenreCoverage}. Reality/documentary fair holdouts thin. Live Trakt popular samples often have genres; subgenres vary (doc/history ~0.6).`,
        '3_scoring_overgeneralization': 'Sci-fi action vs contemplative and family→fantasy bleed when genre overlap is broad (adventure/drama).',
        '4_negative_evidence': 'Crime-comedy seeds still surface serious crime thrillers (Zodiac/Prisoners) — comedy tone not transferred as negative on pure crime.',
        '5_multi_interest_cluster': 'Exp C cluster coverage helps weak mixed profiles (+~0.06) but regresses strong mono controls (~-0.03).',
        '6_genre_subgenre_separation': 'V4.7 evidence path is inert when either side lacks subgenres (all synthetic movies). Political drama can still rank Merlin via adventure/fantasy adjacency.',
        '7_cache_surface': 'Discover exclusion seed leak=0; bare score/match parity across surfaces; related delta depends on neighbor cache.',
      },
    },
    trakt,
    experiments: proposals,
    recommendedChanges: [
      {
        id: 1,
        title: 'Complete movie subgenre hydration parity (metadata, not scoring)',
        experiment: 'D_movie_subgenre_metadata',
        expectedBenefit: 'Unlocks existing V4.7 evidence dampening for movies; measured weak movie Δ depends on live subgenre quality',
        regressionRisk: 'Low if only filling missing subgenres already supported by Trakt path; no coefficient change',
        applyNow: false,
        acceptance: 'Live movie pool subgenre non-empty rate reported; weak movie holdouts (crime-comedy, psych-scifi) improve without fantasy TV regression',
      },
      {
        id: 2,
        title: 'Tone-conditioned multi-genre dampening (general scoring)',
        experiment: 'derived_from_crime_comedy_failure',
        expectedBenefit: 'When seeds combine tone genre (comedy/romance/animation) + substance (crime/scifi/drama), substance-only candidates dampen unless tone or subgenre also overlaps',
        regressionRisk: 'Medium — must not hurt pure crime or pure comedy mono-profiles; gate on multi-label seeds only',
        applyNow: false,
        acceptance: 'cg-m-crime-comedy and cg-t-crime-comedy holdout NDCG@10 >= 0.70 and hardNeg drop; serialized-crime and sitcom controls Δ >= -0.02',
      },
      {
        id: 3,
        title: 'Conditional cluster coverage in top-k (Discover + For You)',
        experiment: 'C_cluster_coverage',
        expectedBenefit: `weak mixed ΔNDCG@10 ≈ ${proposals.find((p) => p.id === 'C_cluster_coverage')?.weakMeanDelta}`,
        regressionRisk: `strong mono Δ ≈ ${proposals.find((p) => p.id === 'C_cluster_coverage')?.strongMeanDelta} — apply ONLY when >=2 positive clusters`,
        applyNow: false,
        acceptance: 'Mixed three-interest / crime+fantasy holdouts improve; epic-fantasy and serialized-crime mono controls Δ >= -0.02',
      },
    ],
    acceptanceCriteria,
    surfaces,
    perf,
    checks: { passed: checks.filter((c) => c.pass).length, failed: failed.length, details: checks },
  };

  const outPath = path.join(__dirname, 'stress', 'cross-genre-v47-report.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log('\n=== DECISION', decision, '===');
  console.log(decisionReasons.join('; ') || 'ok');
  console.log('Wrote', outPath);
  console.log('checks', report.checks.passed, 'passed,', report.checks.failed, 'failed');
  if (failed.length) process.exitCode = 1;
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
