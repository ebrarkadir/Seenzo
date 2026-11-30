/**
 * V4.9 genre-parity quality gate.
 * A/B: V4.8 baseline (focus + soft-broad-positive off) vs V4.9 full.
 */
const fs = require('fs');
const path = require('path');
const { ALL, MOVIES, SHOWS, PROVENANCE } = require('./stress/catalog');
const { ALL_CROSS } = require('./stress/crossGenreScenarios');
const { FROZEN_VALIDATION } = require('./stress/frozenValidationV48');
const { FINAL_VALIDATION } = require('./stress/finalValidationV49');
const {
  toFairScenario, ndcgAtK, hardNegInversions, hitAtK, mrr, candidateRecall,
  mean, round, summarizeRows,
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
    'PREFERENCE_ENGINE_VERSION', 'buildPreferenceProfile', 'rankCandidatesDetailed',
    'scoreCandidateBreakdown', 'WATCHLIST_SORT_FOR_YOU', 'buildMatchScoreFromTotal',
    'buildDiscoverRecommendations', 'DISCOVER_RECOMMEND_RAIL_LIMIT',
    'clearRelatedNeighborCache', 'subgenreFocusFactor',
  ].join(', ')
);

const checks = [];
function expect(name, actual, expected = true) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, pass, actual, expected });
  if (!pass) console.error(`FAIL ${name}`);
}
function expectTrue(name, actual) { expect(name, Boolean(actual), true); }

expectTrue('engine 4.9', api.PREFERENCE_ENGINE_VERSION === 4.9);

function resolve(id) { return ALL[id] || null; }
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

function evalWith(rawScenario) {
  const fair = toFairScenario(rawScenario);
  const profile = rawScenario.mediaKind === 'movie'
    ? api.buildPreferenceProfile(movieState(rawScenario.seeds), { mediaKind: 'movie', resolveMovie: resolve })
    : api.buildPreferenceProfile(showState(rawScenario.seeds), { mediaKind: 'show', resolveShow: resolve });
  const seedIds = Object.keys(rawScenario.seeds || {});
  const candidates = fair.candidates;
  const rubric = fair.rubric;
  const rankedRows = profile.ready
    ? api.rankCandidatesDetailed(candidates, {
      profile, mode: api.WATCHLIST_SORT_FOR_YOU,
      getId: (i) => i.id, getTitle: (i) => i.title, getMedia: (i) => i,
    })
    : [];
  const ranked = rankedRows.map((r) => r.id);
  const relevant = Object.entries(rubric).filter(([, v]) => v >= 2).map(([id]) => id);
  return {
    id: rawScenario.id,
    label: rawScenario.label,
    mediaKind: rawScenario.mediaKind,
    primaryGenre: rawScenario.primaryGenre || 'unknown',
    split: rawScenario.split || 'calib',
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

function runPack(name) {
  return ALL_CROSS.map(evalWith);
}

console.log('\n=== Metadata coverage ===');
const movieSubs = Object.values(MOVIES).filter((m) => m.subgenres?.length).length;
const showSubs = Object.values(SHOWS).filter((m) => m.subgenres?.length && !String(m.id).startsWith('ev-')).length;
const showBase = Object.values(SHOWS).filter((m) => !String(m.id).startsWith('ev-')).length;
console.log('movies with live/real subs', movieSubs, '/', Object.keys(MOVIES).length);
console.log('base shows with live/real subs', showSubs, '/', showBase);
console.log(PROVENANCE);

console.log('\n=== A/B V4.8-baseline vs V4.9 ===');
globalThis.__SEENZO_DISABLE_SUBGENRE_FOCUS__ = true;
globalThis.__SEENZO_DISABLE_SOFT_BROAD_POSITIVE__ = true;
const crossV48 = runPack('v48');
globalThis.__SEENZO_DISABLE_SUBGENRE_FOCUS__ = false;
globalThis.__SEENZO_DISABLE_SOFT_BROAD_POSITIVE__ = false;
const crossV49 = runPack('v49');

expect('seed leak v49', crossV49.reduce((a, r) => a + r.seedLeakCount, 0), 0);

const focusIds = [
  'cg-m-psych-scifi', 'cg-t-family', 'cg-t-serialized-crime', 'cg-m-crime-comedy',
  'cg-m-scifi-action', 'cg-t-political-drama', 'cg-t-epic-fantasy', 'cg-t-romance',
  'cg-t-dark-comedy', 'cg-t-adult-anim',
];
console.log('focus deltas:');
focusIds.forEach((id) => {
  const a = crossV48.find((r) => r.id === id);
  const b = crossV49.find((r) => r.id === id);
  if (!a || !b || a.ndcg10 == null) return;
  console.log(`  ${id}: ${a.ndcg10} → ${b.ndcg10} (Δ${round((b.ndcg10 || 0) - (a.ndcg10 || 0))}) hardNeg ${a.hardNeg}→${b.hardNeg} top=${(b.top || []).slice(0, 3).join(',')}`);
});

const movie48 = summarizeRows(crossV48.filter((r) => r.mediaKind === 'movie'), 'm48');
const movie49 = summarizeRows(crossV49.filter((r) => r.mediaKind === 'movie'), 'm49');
const tv48 = summarizeRows(crossV48.filter((r) => r.mediaKind === 'show'), 't48');
const tv49 = summarizeRows(crossV49.filter((r) => r.mediaKind === 'show'), 't49');
console.log('movie@10', movie48.meanNdcg10, '→', movie49.meanNdcg10);
console.log('tv@10', tv48.meanNdcg10, '→', tv49.meanNdcg10);

console.log('\n=== Frozen (prior) + Final untouched ===');
const frozen = FROZEN_VALIDATION.map(evalWith);
const finalSet = FINAL_VALIDATION.map(evalWith);
expect('final seed leak 0', finalSet.reduce((a, r) => a + r.seedLeakCount, 0), 0);
frozen.forEach((r) => console.log(`  frozen ${r.id}: ${r.ndcg10} hardNeg=${r.hardNeg}`));
finalSet.forEach((r) => console.log(`  final  ${r.id}: ${r.ndcg10} hardNeg=${r.hardNeg} top=${(r.top || []).slice(0, 4).join(',')}`));

const genreTable = summarizeRows(crossV49, 'all').genreTable;
console.log('\n=== Genre table ===');
genreTable.forEach((g) => console.log(`  ${g.genre.padEnd(16)} n=${g.n} @5=${g.ndcg5} @10=${g.ndcg10} min=${g.minNdcg10}`));

const rootCauses = {
  'cg-m-psych-scifi': 'SCORING_FAILURE→improved via subgenreFocusFactor; District9 still borderline if psych-thriller overlaps',
  'cg-t-family': 'MIXED EVALUATION+SCORING: adventure soft-broad + missing family candidates; fixed with soft-broad positive discount + family-genre holdouts',
  'cg-t-serialized-crime': 'DATA_LIMITATION (no TV subs) + SCORING; live Trakt show subs + focus separate procedural vs prestige',
  'documentary/reality': 'DATA_LIMITATION / COVERAGE_GAP',
};

// Surfaces + perf
const surface = ALL_CROSS.find((s) => s.id === 'cg-t-epic-fantasy');
const profile = api.buildPreferenceProfile(showState(surface.seeds), { mediaKind: 'show', resolveShow: resolve });
const media = ALL['show-witcher'];
const bare = api.scoreCandidateBreakdown(media, profile, { id: media.id, disableSemantic: true });
const match = api.buildMatchScoreFromTotal(bare.total, { profile, media });
api.clearRelatedNeighborCache();
const discover = api.buildDiscoverRecommendations(
  [media, ALL['show-merlin'], ALL['show-ozark'], ALL['show-bluey']].filter(Boolean),
  {
    profile, mediaKind: 'show', showsState: showState(surface.seeds).shows, showRatings: {},
    limit: api.DISCOVER_RECOMMEND_RAIL_LIMIT,
    t: (k, vars) => (vars?.percent != null ? `${vars.percent}%` : k),
  }
);
expect('discover seed leak', discover.items.filter((row) => Object.keys(surface.seeds).includes(row.id || row.media?.id)).length, 0);

function bench(n, reps = 18) {
  const base = Object.values(SHOWS).slice(0, 40);
  const cands = [];
  for (let i = 0; i < n; i += 1) cands.push({ ...base[i % base.length], id: `${base[i % base.length].id}-n${i}` });
  api.rankCandidatesDetailed(cands.slice(0, 15), { profile, mode: api.WATCHLIST_SORT_FOR_YOU, getId: (i) => i.id, getTitle: (i) => i.title, getMedia: (i) => i });
  const times = [];
  for (let r = 0; r < reps; r += 1) {
    const t0 = process.hrtime.bigint();
    api.rankCandidatesDetailed(cands, { profile, mode: api.WATCHLIST_SORT_FOR_YOU, getId: (i) => i.id, getTitle: (i) => i.title, getMedia: (i) => i });
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  const pct = (p) => times[Math.min(times.length - 1, Math.floor((p / 100) * times.length))];
  return { median: round(pct(50), 3), p95: round(pct(95), 3) };
}
const perf = { 200: bench(200), 1000: bench(1000), 2000: bench(2000, 12) };
console.log('perf', perf);

const psych = crossV49.find((r) => r.id === 'cg-m-psych-scifi');
const family = crossV49.find((r) => r.id === 'cg-t-family');
const crime = crossV49.find((r) => r.id === 'cg-t-serialized-crime');
const fantasy = crossV49.find((r) => r.id === 'cg-t-epic-fantasy');
const fantasy48 = crossV48.find((r) => r.id === 'cg-t-epic-fantasy');
const romance = crossV49.find((r) => r.id === 'cg-t-romance');
const romance48 = crossV48.find((r) => r.id === 'cg-t-romance');

const decisionReasons = [];
let decision = 'PASS';
const severe = genreTable.filter((g) => g.minNdcg10 != null && g.minNdcg10 < 0.55);
if (severe.length) {
  decision = 'PARTIAL';
  decisionReasons.push(`genre min<0.55: ${severe.map((g) => g.genre).join(',')}`);
}
if ((psych?.ndcg10 || 0) < 0.75 || (psych?.hardNeg || 0) >= 4) {
  decision = 'PARTIAL';
  decisionReasons.push(`psych-scifi ndcg=${psych?.ndcg10} hardNeg=${psych?.hardNeg}`);
}
if ((family?.ndcg10 || 0) < 0.70) {
  decision = 'PARTIAL';
  decisionReasons.push(`family ${family?.ndcg10}`);
}
if ((crime?.ndcg10 || 0) < 0.70) {
  decision = 'PARTIAL';
  decisionReasons.push(`serialized-crime ${crime?.ndcg10}`);
}
const fantReg = (fantasy?.ndcg10 || 0) - (fantasy48?.ndcg10 || 0);
const romReg = (romance?.ndcg10 || 0) - (romance48?.ndcg10 || 0);
if (fantReg < -0.02 || romReg < -0.02) {
  decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
  decisionReasons.push(`control regression fantasyΔ=${round(fantReg)} romanceΔ=${round(romReg)}`);
}
const finalWeak = finalSet.filter((r) => r.ndcg10 != null && r.ndcg10 < 0.55);
if (finalWeak.length) {
  decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
  decisionReasons.push(`final weak ${finalWeak.map((r) => r.id).join(',')}`);
}
const finalFamily = finalSet.find((r) => r.id === 'fv49-t-family');
if (finalFamily && (finalFamily.top?.[0] !== 'show-avatar' || (finalFamily.hardNeg || 0) >= 2)) {
  decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
  decisionReasons.push(
    `final-family top=${(finalFamily.top || []).slice(0, 3).join(',')} hardNeg=${finalFamily.hardNeg}`
  );
}
if (!decisionReasons.length) decisionReasons.push('weak genres improved; controls stable; final set OK');

expectTrue('checks', checks.every((c) => c.pass));

const report = {
  generatedAt: new Date().toISOString(),
  engine: api.PREFERENCE_ENGINE_VERSION,
  decision,
  decisionReasons,
  rootCauses,
  metadata: {
    movieSubgenreCoverage: `${movieSubs}/${Object.keys(MOVIES).length}`,
    showSubgenreCoverage: `${showSubs}/${showBase}`,
    provenance: PROVENANCE,
    productionFilmDropBug: false,
  },
  comparison: {
    movie: { v48: movie48, v49: movie49 },
    tv: { v48: tv48, v49: tv49 },
    focus: focusIds.map((id) => {
      const a = crossV48.find((r) => r.id === id);
      const b = crossV49.find((r) => r.id === id);
      return {
        id,
        v48: a && { ndcg10: a.ndcg10, hardNeg: a.hardNeg, top: a.top?.slice(0, 5) },
        v49: b && { ndcg10: b.ndcg10, hardNeg: b.hardNeg, top: b.top?.slice(0, 5) },
        delta: a && b && a.ndcg10 != null ? round(b.ndcg10 - a.ndcg10) : null,
      };
    }),
  },
  crossV49: {
    genreTable,
    worst10: summarizeRows(crossV49, 'all').worst10,
    movie: movie49,
    tv: tv49,
  },
  frozen,
  finalValidation: finalSet,
  applied: [
    'soft-broad positive discount in preference blend (only when candidate positives are exclusively soft-broad)',
    'subgenreFocusFactor on preference + similarity (sparse meaningful-focus soft floor)',
    'multi-interest secondary-cluster focus rescue (mass-overlap gated)',
    'multiFacet weak specialty includes family+animation (tone comedy must not crush family titles)',
    'distinctive-miss: dampen subgenre credit + similarity when broad-only penalty applies',
    'live Trakt show subgenre fixtures',
    'family-genre holdouts (Bluey/Avatar) for fair family eval',
  ],
  rejected: [
    'per-genre score formulas',
    'title/id hardcodes',
    'anime penalties',
    'treating missing subgenres as negatives',
  ],
  surfaces: { bareTotal: round(bare.total), matchPercent: match.percent, discoverCount: discover.items.length },
  perf,
  checks: { passed: checks.filter((c) => c.pass).length, failed: checks.filter((c) => !c.pass).length },
};

const outPath = path.join(__dirname, 'stress', 'cross-genre-v49-report.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log('\n=== DECISION', decision, '===');
console.log(decisionReasons.join('; '));
console.log('Wrote', outPath);
if (checks.some((c) => !c.pass)) process.exitCode = 1;
