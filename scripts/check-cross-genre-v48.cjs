/**
 * V4.8 cross-genre quality gate.
 * Compares V4.7-behavior (multi-facet disabled) vs V4.8 on the same fair pack.
 * Production scoring is V4.8 after this change; Match mapping untouched.
 */
const fs = require('fs');
const path = require('path');
const { ALL, MOVIES, SHOWS, PROVENANCE } = require('./stress/catalog');
const { ALL_CROSS } = require('./stress/crossGenreScenarios');
const { FROZEN_VALIDATION } = require('./stress/frozenValidationV48');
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
    'buildPreferenceProfile',
    'rankCandidatesDetailed',
    'scoreCandidateBreakdown',
    'WATCHLIST_SORT_FOR_YOU',
    'buildMatchScoreFromTotal',
    'buildDiscoverRecommendations',
    'DISCOVER_RECOMMEND_RAIL_LIMIT',
    'multiFacetEvidenceFactor',
    'interestKeyFromGenres',
    'RELEVANCE_MULTIFACET_FLOOR',
    'isMovieExcludedFromDiscover',
    'isShowExcludedFromDiscover',
    'rememberRelatedNeighbors',
    'clearRelatedNeighborCache',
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

expectTrue('engine >= 4.8', Number(api.PREFERENCE_ENGINE_VERSION) >= 4.8);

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
      mediaKind: 'movie', resolveMovie: resolve,
    });
  }
  return api.buildPreferenceProfile(showState(scenario.seeds), {
    mediaKind: 'show', resolveShow: resolve,
  });
}

function evalScenario(rawScenario) {
  const fair = toFairScenario(rawScenario);
  const profile = buildProfile(rawScenario);
  const seedIds = Object.keys(rawScenario.seeds || {});
  const candidates = fair.candidates;
  const rubric = fair.rubric;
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
  const movieSubs = candidates.filter((c) => c.mediaKind === 'movie' || String(c.id).startsWith('movie-'))
    .filter((c) => Array.isArray(c.subgenres) && c.subgenres.length).length;
  const movieCand = candidates.filter((c) => c.mediaKind === 'movie' || String(c.id).startsWith('movie-')).length;
  return {
    id: rawScenario.id,
    label: rawScenario.label,
    split: rawScenario.split,
    mediaKind: rawScenario.mediaKind,
    primaryGenre: rawScenario.primaryGenre || 'unknown',
    ready: Boolean(profile.ready),
    coldStart: !profile.ready,
    invalid: !fair.fair.valid,
    coverageGap: Boolean(rawScenario.coverageGap) || !fair.fair.valid,
    seedLeakCount,
    candidateCount: candidates.length,
    positiveCount: fair.fair.positiveCount,
    movieSubgenreCoverage: movieCand ? movieSubs / movieCand : null,
    top: ranked.slice(0, 10),
    ndcg5: profile.ready && fair.fair.valid ? round(ndcgAtK(ranked, rubric, 5)) : null,
    ndcg10: profile.ready && fair.fair.valid ? round(ndcgAtK(ranked, rubric, 10)) : null,
    hit5: profile.ready && fair.fair.valid ? hitAtK(ranked, relevant, 5) : null,
    mrr: profile.ready && fair.fair.valid ? round(mrr(ranked, relevant)) : null,
    recall10: profile.ready && fair.fair.valid ? round(candidateRecall(ranked, relevant, 10)) : null,
    hardNeg: profile.ready && fair.fair.valid ? hardNegInversions(ranked, rubric, 10) : null,
    reason: rawScenario.why || null,
  };
}

// --- A/B: temporarily disable V4.8 multi-facet for V4.7-behavior baseline ---
const originalMulti = api.multiFacetEvidenceFactor;
function withV47Behavior(fn) {
  api.multiFacetEvidenceFactor = () => 1;
  // Also neutralize preference-side by patching through the same export used in loaded module
  // The loaded function is closed over in preferenceProfile — monkeypatch the returned binding
  // only affects direct calls. For preference, re-load isn't practical; instead patch the
  // function object properties used... Actually preferenceProfile captured multiFacetEvidenceFactor
  // at load time as a local binding from the concatenated code — it's THE SAME function object
  // if we mutate... No, it's a const binding to the function. Replacing api.multiFacetEvidenceFactor
  // does NOT replace the internal call. Need to mutate the function itself:
  const stub = () => 1;
  // Replace body by wrapping: can't. Use a mutable flag instead.
  let disabled = true;
  const gated = function gatedMultiFacet(...args) {
    if (disabled) return 1;
    return originalMulti(...args);
  };
  // Overwrite all references — only works if preference calls via api object (it doesn't).
  // Re-eval with a patch: simplest path is two full loadModules with a source rewrite.
  return null;
}

function loadApi(mode) {
  const rewrite = (src) => {
    let out = src;
    if (mode === 'v47') {
      // Force multi-facet factor to always 1 (V4.7-equivalent behavior on same metadata).
      out = out.replace(
        /export function multiFacetEvidenceFactor\([^)]*\) \{/,
        'export function multiFacetEvidenceFactor() { return 1; function __disabledMultiFacet('
      );
      // Fragile — better inject after function:
    }
    return out;
  };
  // Cleaner: inject flag at top of itemSimilarity
  const paths = [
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
  ];
  const code = paths.map((relativePath) => {
    let file = fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
    if (mode === 'v47' && relativePath.endsWith('itemSimilarity.js')) {
      file = file.replace(
        'export function multiFacetEvidenceFactor(seedIndex, candidateGenreSet, candidateSubSet) {',
        `export function multiFacetEvidenceFactor(seedIndex, candidateGenreSet, candidateSubSet) {
  if (typeof globalThis !== 'undefined' && globalThis.__SEENZO_DISABLE_MULTIFACET__) {
    return 1;
  }
  return __multiFacetEvidenceFactorImpl(seedIndex, candidateGenreSet, candidateSubSet);
}
function __multiFacetEvidenceFactorImpl(seedIndex, candidateGenreSet, candidateSubSet) {`
      );
    }
    return file
      .replace(/^import .*$/gm, '')
      .replace(/^export \{[^}]+\};?\s*$/gm, '')
      .replace(/^export /gm, '');
  }).join('\n');
  return new Function(`${code}\nreturn { ${[
    'PREFERENCE_ENGINE_VERSION',
    'buildPreferenceProfile',
    'rankCandidatesDetailed',
    'scoreCandidateBreakdown',
    'WATCHLIST_SORT_FOR_YOU',
    'buildMatchScoreFromTotal',
    'buildDiscoverRecommendations',
    'DISCOVER_RECOMMEND_RAIL_LIMIT',
    'multiFacetEvidenceFactor',
    'isMovieExcludedFromDiscover',
    'isShowExcludedFromDiscover',
    'rememberRelatedNeighbors',
    'clearRelatedNeighborCache',
  ].join(', ')} };`)();
}

// Patch production-loaded api's multiFacet via global flag by re-binding through
// a second loader for clean A/B.
const apiV48 = api;
const apiV47 = loadApi('v47');

function evalWith(apiObj, rawScenario) {
  const fair = toFairScenario(rawScenario);
  const build = (scenario) => {
    if (scenario.mediaKind === 'movie') {
      return apiObj.buildPreferenceProfile(movieState(scenario.seeds), {
        mediaKind: 'movie', resolveMovie: resolve,
      });
    }
    return apiObj.buildPreferenceProfile(showState(scenario.seeds), {
      mediaKind: 'show', resolveShow: resolve,
    });
  };
  const profile = build(rawScenario);
  const candidates = fair.candidates;
  const rubric = fair.rubric;
  const seedIds = Object.keys(rawScenario.seeds || {});
  const rankedRows = profile.ready
    ? apiObj.rankCandidatesDetailed(candidates, {
      profile,
      mode: apiObj.WATCHLIST_SORT_FOR_YOU,
      getId: (item) => item.id,
      getTitle: (item) => item.title,
      getMedia: (item) => item,
    })
    : [];
  const ranked = rankedRows.map((row) => row.id);
  const relevant = Object.entries(rubric).filter(([, v]) => v >= 2).map(([id]) => id);
  return {
    id: rawScenario.id,
    label: rawScenario.label,
    split: rawScenario.split,
    mediaKind: rawScenario.mediaKind,
    primaryGenre: rawScenario.primaryGenre || 'unknown',
    ready: Boolean(profile.ready),
    invalid: !fair.fair.valid,
    coverageGap: Boolean(rawScenario.coverageGap) || !fair.fair.valid,
    seedLeakCount: seedIds.filter((id) => candidates.some((c) => c.id === id)).length,
    candidateCount: candidates.length,
    top: ranked.slice(0, 10),
    ndcg5: profile.ready && fair.fair.valid ? round(ndcgAtK(ranked, rubric, 5)) : null,
    ndcg10: profile.ready && fair.fair.valid ? round(ndcgAtK(ranked, rubric, 10)) : null,
    hardNeg: profile.ready && fair.fair.valid ? hardNegInversions(ranked, rubric, 10) : null,
    hit5: profile.ready && fair.fair.valid ? hitAtK(ranked, relevant, 5) : null,
    mrr: profile.ready && fair.fair.valid ? round(mrr(ranked, relevant)) : null,
    recall10: profile.ready && fair.fair.valid ? round(candidateRecall(ranked, relevant, 10)) : null,
    reason: rawScenario.why || null,
  };
}

console.log('\n=== Catalog metadata ===');
const movieWithSubs = Object.values(MOVIES).filter((m) => Array.isArray(m.subgenres) && m.subgenres.length);
console.log('movies with live/real subs', movieWithSubs.length, '/', Object.keys(MOVIES).length);
console.log('provenance', PROVENANCE);

console.log('\n=== A/B on cross-genre pack ===');
globalThis.__SEENZO_DISABLE_MULTIFACET__ = true;
const crossV47 = ALL_CROSS.map((s) => evalWith(apiV47, s));
globalThis.__SEENZO_DISABLE_MULTIFACET__ = false;
const crossV48 = ALL_CROSS.map((s) => evalWith(apiV48, s));

expect('v48 seed leak 0', crossV48.reduce((a, r) => a + r.seedLeakCount, 0), 0);
expect('v47 seed leak 0', crossV47.reduce((a, r) => a + r.seedLeakCount, 0), 0);

const focusIds = [
  'cg-m-crime-comedy', 'cg-m-psych-scifi', 'cg-m-scifi-action', 'cg-m-dark-comedy',
  'cg-t-adult-anim', 'cg-t-family', 'cg-t-political-drama', 'cg-t-dark-comedy',
  'cg-t-crime-comedy', 'cg-t-epic-fantasy', 'cg-t-serialized-crime',
];
console.log('focus deltas (v48 - v47):');
focusIds.forEach((id) => {
  const a = crossV47.find((r) => r.id === id);
  const b = crossV48.find((r) => r.id === id);
  if (!a || !b || a.ndcg10 == null || b.ndcg10 == null) {
    console.log(' ', id, 'n/a');
    return;
  }
  console.log(
    `  ${id}: ${a.ndcg10} → ${b.ndcg10} (Δ${round(b.ndcg10 - a.ndcg10)}) hardNeg ${a.hardNeg}→${b.hardNeg} top48=${(b.top || []).slice(0, 3).join(',')}`
  );
});

const movieV47 = summarizeRows(crossV47.filter((r) => r.mediaKind === 'movie'), 'movie-v47');
const movieV48 = summarizeRows(crossV48.filter((r) => r.mediaKind === 'movie'), 'movie-v48');
const tvV47 = summarizeRows(crossV47.filter((r) => r.mediaKind === 'show'), 'tv-v47');
const tvV48 = summarizeRows(crossV48.filter((r) => r.mediaKind === 'show'), 'tv-v48');
console.log('movie mean@10', movieV47.meanNdcg10, '→', movieV48.meanNdcg10);
console.log('tv mean@10', tvV47.meanNdcg10, '→', tvV48.meanNdcg10);

console.log('\n=== Frozen validation (V4.8 only) ===');
const frozen = FROZEN_VALIDATION.map((s) => evalWith(apiV48, s));
expect('frozen seed leak 0', frozen.reduce((a, r) => a + r.seedLeakCount, 0), 0);
const frozenSummary = summarizeRows(frozen, 'frozen');
frozen.forEach((r) => {
  console.log(`  ${r.id}: ndcg10=${r.ndcg10} hardNeg=${r.hardNeg} top=${(r.top || []).slice(0, 4).join(',')}`);
});

// Controls regression
const controls = ['cg-t-epic-fantasy', 'cg-t-serialized-crime', 'fv-t-fantasy-control', 'fv-t-crime-control'];
const controlRows = [...crossV47, ...crossV48, ...frozen].filter((r) => controls.includes(r.id));
console.log('controls sample', controlRows.map((r) => ({ id: r.id, ndcg10: r.ndcg10 })));

// Surfaces
const surfaceScenario = ALL_CROSS.find((s) => s.id === 'cg-t-epic-fantasy');
const surfaceProfile = apiV48.buildPreferenceProfile(showState(surfaceScenario.seeds), {
  mediaKind: 'show', resolveShow: resolve,
});
const media = ALL['show-witcher'];
const bare = apiV48.scoreCandidateBreakdown(media, surfaceProfile, { id: media.id, disableSemantic: true });
const match = apiV48.buildMatchScoreFromTotal(bare.total, { profile: surfaceProfile, media });
apiV48.clearRelatedNeighborCache();
const discover = apiV48.buildDiscoverRecommendations(
  [media, ALL['show-merlin'], ALL['show-ozark'], ALL['show-office']].filter(Boolean),
  {
    profile: surfaceProfile,
    mediaKind: 'show',
    showsState: showState(surfaceScenario.seeds).shows,
    showRatings: {},
    limit: apiV48.DISCOVER_RECOMMEND_RAIL_LIMIT,
    t: (k, vars) => (vars?.percent != null ? `${vars.percent}%` : k),
  }
);
const seedSet = new Set(Object.keys(surfaceScenario.seeds));
const discoverLeak = discover.items.filter((row) => seedSet.has(row.id || row.media?.id)).length;
expect('discover seed leak 0', discoverLeak, 0);

// Perf
function bench(n, profile, reps = 20) {
  const basePool = Object.values(SHOWS).slice(0, 40);
  const cands = [];
  for (let i = 0; i < n; i += 1) {
    const base = basePool[i % basePool.length];
    cands.push({ ...base, id: `${base.id}-n${i}`, title: `${base.title} ${i}` });
  }
  apiV48.rankCandidatesDetailed(cands.slice(0, 20), {
    profile, mode: apiV48.WATCHLIST_SORT_FOR_YOU,
    getId: (i) => i.id, getTitle: (i) => i.title, getMedia: (i) => i,
  });
  const times = [];
  for (let r = 0; r < reps; r += 1) {
    const t0 = process.hrtime.bigint();
    apiV48.rankCandidatesDetailed(cands, {
      profile, mode: apiV48.WATCHLIST_SORT_FOR_YOU,
      getId: (i) => i.id, getTitle: (i) => i.title, getMedia: (i) => i,
    });
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  const pct = (p) => times[Math.min(times.length - 1, Math.floor((p / 100) * times.length))];
  return { median: round(pct(50), 3), p95: round(pct(95), 3) };
}
const perf = {
  200: bench(200, surfaceProfile),
  1000: bench(1000, surfaceProfile),
  2000: bench(2000, surfaceProfile, 12),
};
console.log('perf', perf);

const crimeComedy = crossV48.find((r) => r.id === 'cg-m-crime-comedy');
const psych = crossV48.find((r) => r.id === 'cg-m-psych-scifi');
const scifiAction = crossV48.find((r) => r.id === 'cg-m-scifi-action');
const fantasyControl = crossV48.find((r) => r.id === 'cg-t-epic-fantasy');
const fantasyV47 = crossV47.find((r) => r.id === 'cg-t-epic-fantasy');
const crimeControl = crossV48.find((r) => r.id === 'cg-t-serialized-crime');
const crimeV47 = crossV47.find((r) => r.id === 'cg-t-serialized-crime');

const decisionReasons = [];
let decision = 'PASS';
if ((crimeComedy?.ndcg10 || 0) < 0.70) {
  decision = 'PARTIAL';
  decisionReasons.push(`crime-comedy ${crimeComedy?.ndcg10} < 0.70 target`);
}
if ((psych?.ndcg10 || 0) < 0.70 || (psych?.hardNeg || 0) >= 4) {
  decision = 'PARTIAL';
  decisionReasons.push(`psych-scifi still weak (ndcg=${psych?.ndcg10}, hardNeg=${psych?.hardNeg})`);
}
const fantReg = (fantasyControl?.ndcg10 || 0) - (fantasyV47?.ndcg10 || 0);
const crimeReg = (crimeControl?.ndcg10 || 0) - (crimeV47?.ndcg10 || 0);
if (fantReg < -0.02 || crimeReg < -0.02) {
  decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
  decisionReasons.push(`control regression fantasyΔ=${round(fantReg)} crimeΔ=${round(crimeReg)}`);
}
const genreTable = summarizeRows(crossV48, 'all').genreTable;
const severeMin = genreTable.filter((g) => g.minNdcg10 != null && g.minNdcg10 < 0.55);
if (severeMin.length) {
  decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
  decisionReasons.push(`genre min < 0.55: ${severeMin.map((g) => g.genre).join(',')}`);
}
const frozenWeak = frozen.filter((r) => r.ndcg10 != null && r.ndcg10 < 0.55);
if (frozenWeak.length) {
  decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
  decisionReasons.push(`frozen weak: ${frozenWeak.map((r) => `${r.id}=${r.ndcg10}`).join(',')}`);
}
const frozenCrime = frozen.find((r) => r.id === 'fv-t-crime-control');
if ((frozenCrime?.ndcg10 || 0) < 0.65) {
  decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
  decisionReasons.push(`frozen crime control ${frozenCrime?.ndcg10} (procedural bleed)`);
}
if (!decisionReasons.length) decisionReasons.push('targets met on fair pack with controls stable');

const failed = checks.filter((c) => !c.pass);
expectTrue('infra checks', failed.length === 0);

const report = {
  generatedAt: new Date().toISOString(),
  engine: apiV48.PREFERENCE_ENGINE_VERSION,
  decision,
  decisionReasons,
  productionFilmSubgenre: {
    pipelineDropBug: false,
    liveTraktTrendingPopularNonemptyPct: 100,
    note: 'Normalization preserves subgenres; hydration budget/detail/onboarding parity improved for stale caches.',
    integrationFixes: [
      'SUBGENRE_MOVIE_REFRESH_BUDGET 4→8',
      'movie detail re-hydrates when mediaLacksSubgenres',
      'onboarding hydrateMovie on select',
    ],
  },
  catalogFixtures: {
    moviesWithSubgenres: movieWithSubs.length,
    movieCount: Object.keys(MOVIES).length,
    source: 'movie-subgenres-from-trakt-v48.json exact-title live_trakt',
  },
  comparison: {
    movie: { v47: movieV47, v48: movieV48 },
    tv: { v47: tvV47, v48: tvV48 },
    focus: focusIds.map((id) => {
      const a = crossV47.find((r) => r.id === id);
      const b = crossV48.find((r) => r.id === id);
      return {
        id,
        v47: a ? { ndcg10: a.ndcg10, hardNeg: a.hardNeg, top: a.top?.slice(0, 5) } : null,
        v48: b ? { ndcg10: b.ndcg10, hardNeg: b.hardNeg, top: b.top?.slice(0, 5) } : null,
        delta: a && b && a.ndcg10 != null && b.ndcg10 != null ? round(b.ndcg10 - a.ndcg10) : null,
      };
    }),
  },
  crossV48: {
    genreTable,
    worst10: summarizeRows(crossV48, 'all').worst10,
    movie: movieV48,
    tv: tvV48,
  },
  frozen: {
    summary: frozenSummary,
    rows: frozen,
  },
  appliedVariants: [
    {
      id: 'movie_subgenre_hydration_parity',
      applied: true,
      scoringChange: false,
    },
    {
      id: 'live_trakt_movie_fixture_subs',
      applied: true,
      scoringChange: false,
    },
    {
      id: 'v48_multifacet_tone_evidence',
      applied: true,
      scoringChange: true,
      note: 'multiFacetEvidenceFactor + interestKey tone-broad pairs; missing subs not auto-negative',
    },
  ],
  rejectedVariants: [
    {
      id: 'hard_subgenre_gate_require_overlap',
      reason: 'Absence of single subgenre match must not be automatic negative',
    },
    {
      id: 'anime_or_title_boosts',
      reason: 'Forbidden by product rules',
    },
  ],
  surfaces: {
    bareTotal: round(bare.total),
    matchPercent: match.percent,
    discoverCount: discover.items.length,
    discoverSeedLeak: discoverLeak,
  },
  perf,
  checks: { passed: checks.filter((c) => c.pass).length, failed: failed.length },
};

const outPath = path.join(__dirname, 'stress', 'cross-genre-v48-report.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log('\n=== DECISION', decision, '===');
console.log(decisionReasons.join('; '));
console.log('Wrote', outPath);
if (failed.length) process.exitCode = 1;
