/**
 * Fair offline evaluation helpers.
 * Seed / rated / watched IDs must never appear in scored candidate pools.
 * Rubrics are editorial — never derived from model scores.
 */

function seedIdSet(seeds) {
  return new Set(Object.keys(seeds || {}));
}

function excludeSeeds(candidates, seeds) {
  const ids = seedIdSet(seeds);
  return (candidates || []).filter((item) => item && !ids.has(item.id));
}

function fairRubric(rubric, seeds) {
  const ids = seedIdSet(seeds);
  const out = {};
  Object.entries(rubric || {}).forEach(([id, rel]) => {
    if (!ids.has(id)) out[id] = rel;
  });
  return out;
}

/**
 * Convert a scenario into a fair evaluation unit.
 * - strips seeds from candidates + rubric
 * - marks invalid if no remaining positive (rel >= 2)
 * - reports metadata coverage + leak diagnostics
 */
function toFairScenario(scenario) {
  const seedIds = Object.keys(scenario.seeds || {});
  const rawCandidates = scenario.candidates || [];
  const leakedInRaw = seedIds.filter((id) => rawCandidates.some((c) => c && c.id === id));
  const candidates = excludeSeeds(rawCandidates, scenario.seeds);
  const rubric = fairRubric(scenario.rubric, scenario.seeds);
  const positives = Object.entries(rubric).filter(([, v]) => Number(v) >= 2).map(([id]) => id);
  const partials = Object.entries(rubric).filter(([, v]) => Number(v) === 1).map(([id]) => id);
  const hardNeg = Object.entries(rubric).filter(([, v]) => Number(v) <= 0).map(([id]) => id);
  const withSubs = candidates.filter((c) => Array.isArray(c.subgenres) && c.subgenres.length > 0).length;
  const withGenres = candidates.filter((c) => Array.isArray(c.genres) && c.genres.length > 0).length;
  const valid = positives.length > 0 && candidates.length >= 4;

  return {
    ...scenario,
    candidates,
    rubric,
    fair: {
      valid,
      seedLeakInRaw: leakedInRaw.length,
      leakedIds: leakedInRaw,
      seedCount: seedIds.length,
      candidateCount: candidates.length,
      positiveCount: positives.length,
      partialCount: partials.length,
      hardNegCount: hardNeg.length,
      metadata: {
        genreCoverage: candidates.length ? withGenres / candidates.length : 0,
        subgenreCoverage: candidates.length ? withSubs / candidates.length : 0,
      },
      idealWhy: scenario.why || null,
      positives,
      invalidReason: !positives.length
        ? 'no non-seed positives after fair strip'
        : (candidates.length < 4 ? 'candidate pool too small after fair strip' : null),
    },
  };
}

function ndcgAtK(ranked, rubric, k) {
  const gains = ranked.slice(0, k).map((id, i) => Math.max(0, Number(rubric[id]) || 0) / Math.log2(i + 2));
  const dcg = gains.reduce((a, b) => a + b, 0);
  const ideal = Object.values(rubric).map(Number).filter((v) => v > 0).sort((a, b) => b - a)
    .slice(0, k).map((rel, i) => rel / Math.log2(i + 2)).reduce((a, b) => a + b, 0);
  return ideal > 0 ? dcg / ideal : null;
}

function hitAtK(ranked, relevant, k) {
  if (!relevant.length) return null;
  const set = new Set(relevant);
  return ranked.slice(0, k).some((id) => set.has(id)) ? 1 : 0;
}

function hardNegInversions(ranked, rubric, k = 10) {
  const top = ranked.slice(0, k);
  let count = 0;
  const relevant = Object.entries(rubric).filter(([, v]) => v >= 2).map(([id]) => id);
  const hardNeg = Object.entries(rubric).filter(([, v]) => v <= 0).map(([id]) => id);
  hardNeg.forEach((neg) => {
    const ni = top.indexOf(neg);
    if (ni < 0) return;
    relevant.forEach((pos) => {
      const pi = top.indexOf(pos);
      if (pi < 0 || ni < pi) count += 1;
    });
  });
  return count;
}

function mrr(ranked, relevant) {
  if (!relevant.length) return null;
  const set = new Set(relevant);
  for (let i = 0; i < ranked.length; i += 1) {
    if (set.has(ranked[i])) return 1 / (i + 1);
  }
  return 0;
}

function candidateRecall(ranked, positives, k = 10) {
  if (!positives.length) return null;
  const set = new Set(ranked.slice(0, k));
  const hit = positives.filter((id) => set.has(id)).length;
  return hit / positives.length;
}

function mean(vals) {
  const v = vals.filter((x) => x != null && Number.isFinite(x));
  if (!v.length) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}

function round(n, d = 4) {
  const v = Number(n);
  return Number.isFinite(v) ? Number(v.toFixed(d)) : null;
}

function summarizeRows(rows, name) {
  const scored = rows.filter((r) => r.ndcg10 != null);
  const keyMean = (key) => round(mean(scored.map((r) => r[key])));
  const worst = scored.slice().sort((a, b) => (a.ndcg10 || 0) - (b.ndcg10 || 0)).slice(0, 10);
  const byGenre = {};
  scored.forEach((r) => {
    const g = r.primaryGenre || 'unknown';
    if (!byGenre[g]) byGenre[g] = [];
    byGenre[g].push(r);
  });
  const genreTable = Object.entries(byGenre).map(([genre, list]) => ({
    genre,
    n: list.length,
    ndcg5: round(mean(list.map((r) => r.ndcg5))),
    ndcg10: round(mean(list.map((r) => r.ndcg10))),
    hardNeg: list.reduce((a, r) => a + (r.hardNeg || 0), 0),
    minNdcg10: round(Math.min(...list.map((r) => r.ndcg10))),
  })).sort((a, b) => (a.ndcg10 || 0) - (b.ndcg10 || 0));

  return {
    name,
    count: rows.length,
    scored: scored.length,
    invalid: rows.filter((r) => r.invalid).length,
    coldStart: rows.filter((r) => r.coldStart).length,
    seedLeakTotal: rows.reduce((a, r) => a + (r.seedLeakCount || 0), 0),
    meanNdcg5: keyMean('ndcg5'),
    meanNdcg10: keyMean('ndcg10'),
    meanHit5: keyMean('hit5'),
    meanMrr: keyMean('mrr'),
    meanRecall10: keyMean('recall10'),
    totalHardNeg: scored.reduce((a, r) => a + (r.hardNeg || 0), 0),
    worst10: worst.map((r) => ({
      id: r.id,
      label: r.label,
      primaryGenre: r.primaryGenre,
      ndcg10: r.ndcg10,
      hardNeg: r.hardNeg,
      top: (r.top || []).slice(0, 5),
      failureClass: r.failureClass || null,
      why: r.reason || null,
    })),
    genreTable,
  };
}

module.exports = {
  seedIdSet,
  excludeSeeds,
  fairRubric,
  toFairScenario,
  ndcgAtK,
  hitAtK,
  hardNegInversions,
  mrr,
  candidateRecall,
  mean,
  round,
  summarizeRows,
};
