/**
 * V4.5 scoring discrimination benchmark — offline, no production mutation.
 * Variants:
 *   A baseline hard-cap (current)
 *   B hard-cap primary + uncapped sim.raw secondary on exact score ties
 *   C soft-cap similarity (tanh) replaces hard clamp in total
 *   D hard-cap + distinctive Jaccard secondary on exact ties (no raw)
 */
const fs = require('fs');
const path = require('path');
const { ALL, movieList, showList } = require('./stress/catalog');
const { MOVIE_SCENARIOS, TV_SCENARIOS, ALL_SCENARIOS } = require('./stress/scenarios');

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
    'buildPreferenceProfile',
    'scoreCandidateBreakdown',
    'prepareCandidateIndex',
    'WATCHLIST_SORT_FOR_YOU',
    'RELEVANCE_V4_WEIGHTS',
  ].join(', ')
);

function round(n, d = 4) {
  return Number(Number(n).toFixed(d));
}

function resolve(id) {
  return ALL[id] || null;
}
function showState(ratings) {
  const shows = {};
  Object.entries(ratings || {}).forEach(([id, rating]) => {
    shows[id] = { intent: 'watching', watchedEpisodeIds: [], rating };
  });
  return { shows, showRatings: {} };
}
function movieState(ratings) {
  const movies = {};
  Object.entries(ratings || {}).forEach(([id, rating]) => {
    movies[id] = { saved: true, watched: true, rating };
  });
  return { movies };
}
function buildProfile(scenario) {
  if (scenario.mediaKind === 'show') {
    return api.buildPreferenceProfile(showState(scenario.seeds), {
      mediaKind: 'show',
      resolveShow: resolve,
    });
  }
  return api.buildPreferenceProfile(movieState(scenario.seeds), {
    mediaKind: 'movie',
    resolveMovie: resolve,
  });
}

function softCapTanh(raw, cap) {
  if (!Number.isFinite(raw) || !cap) {
    return 0;
  }
  return cap * Math.tanh(raw / cap);
}

function scoreRow(item, profile, mode) {
  const candidateIndex = api.prepareCandidateIndex(item);
  const breakdown = api.scoreCandidateBreakdown(item, profile, {
    id: item.id,
    candidateIndex,
  });
  const sim = breakdown.similarityParts || {};
  const raw = Number(sim.raw) || 0;
  const capped = Number(breakdown.similarity) || 0;
  const genreJ = Number(sim.parts?.genre) || 0;
  let total = Number(breakdown.total) || 0;
  if (mode === 'C') {
    const soft = softCapTanh(raw, api.RELEVANCE_V4_WEIGHTS.cap);
    total = Number(breakdown.preference) + soft + Number(breakdown.semantic || 0);
  }
  return {
    item,
    id: item.id,
    title: item.title || '',
    total,
    pref: Number(breakdown.preference) || 0,
    simCapped: capped,
    simRaw: raw,
    genreJ,
  };
}

function rankVariant(candidates, profile, mode) {
  const scored = (candidates || []).map((item) => scoreRow(item, profile, mode));
  scored.sort((left, right) => {
    if (left.total !== right.total) {
      return right.total > left.total ? 1 : -1;
    }
    if (mode === 'B') {
      if (left.simRaw !== right.simRaw) {
        return right.simRaw > left.simRaw ? 1 : -1;
      }
    }
    if (mode === 'D') {
      if (left.genreJ !== right.genreJ) {
        return right.genreJ > left.genreJ ? 1 : -1;
      }
    }
    const byTitle = String(left.title || '').localeCompare(String(right.title || ''));
    if (byTitle) {
      return byTitle;
    }
    return String(left.id || '').localeCompare(String(right.id || ''));
  });
  return scored;
}

function ndcgAtK(rankedIds, rubric, k) {
  const gains = rankedIds.slice(0, k).map((id, i) => Math.max(0, Number(rubric[id]) || 0) / Math.log2(i + 2));
  const dcg = gains.reduce((a, b) => a + b, 0);
  const ideal = Object.values(rubric).map(Number).filter((v) => v > 0).sort((a, b) => b - a)
    .slice(0, k).map((rel, i) => rel / Math.log2(i + 2)).reduce((a, b) => a + b, 0);
  return ideal > 0 ? dcg / ideal : null;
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

function evalAll(mode) {
  return ALL_SCENARIOS.map((scenario) => {
    const profile = buildProfile(scenario);
    if (!profile.ready) {
      return { id: scenario.id, split: scenario.split, ndcg10: null, hardNeg: null };
    }
    const ranked = rankVariant(scenario.candidates, profile, mode).slice(0, 10).map((r) => r.id);
    return {
      id: scenario.id,
      split: scenario.split,
      mediaKind: scenario.mediaKind,
      ndcg5: round(ndcgAtK(ranked, scenario.rubric, 5)),
      ndcg10: round(ndcgAtK(ranked, scenario.rubric, 10)),
      hardNeg: hardNegInversions(ranked, scenario.rubric, 10),
      top5: ranked.slice(0, 5),
    };
  });
}

function summarize(rows) {
  const scored = rows.filter((r) => r.ndcg10 != null);
  const mean = (key) => {
    const vals = scored.map((r) => r[key]).filter((v) => v != null);
    return vals.length ? round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  };
  return {
    n: scored.length,
    meanNdcg5: mean('ndcg5'),
    meanNdcg10: mean('ndcg10'),
    hardNeg: scored.reduce((a, r) => a + (r.hardNeg || 0), 0),
    calibNdcg10: mean.call(null) || (() => {
      const c = scored.filter((r) => r.split === 'calib');
      const vals = c.map((r) => r.ndcg10);
      return vals.length ? round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
    })(),
    holdoutNdcg10: (() => {
      const c = scored.filter((r) => r.split === 'holdout');
      const vals = c.map((r) => r.ndcg10);
      return vals.length ? round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
    })(),
  };
}

// Fix summarize calib - rewrite cleanly
function summarizeClean(rows) {
  const scored = rows.filter((r) => r.ndcg10 != null);
  const avg = (list, key) => {
    const vals = list.map((r) => r[key]).filter((v) => v != null);
    return vals.length ? round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  };
  const calib = scored.filter((r) => r.split === 'calib');
  const holdout = scored.filter((r) => r.split === 'holdout');
  const focus = scored.filter((r) => /fantasy|scifi|crime|thriller|comedy/i.test(r.id));
  return {
    n: scored.length,
    meanNdcg5: avg(scored, 'ndcg5'),
    meanNdcg10: avg(scored, 'ndcg10'),
    hardNeg: scored.reduce((a, r) => a + (r.hardNeg || 0), 0),
    calibNdcg10: avg(calib, 'ndcg10'),
    holdoutNdcg10: avg(holdout, 'ndcg10'),
    focusNdcg10: avg(focus, 'ndcg10'),
    focusHardNeg: focus.reduce((a, r) => a + (r.hardNeg || 0), 0),
  };
}

const modes = ['A', 'B', 'C', 'D'];
const results = {};
modes.forEach((mode) => {
  const rows = evalAll(mode);
  results[mode] = { summary: summarizeClean(rows), rows };
});

console.log('\n=== V4.5 Scoring Variant Benchmark ===');
modes.forEach((mode) => {
  console.log(mode, results[mode].summary);
});

const base = results.A.summary;
function delta(mode) {
  const s = results[mode].summary;
  return {
    mode,
    dNdcg10: round(s.meanNdcg10 - base.meanNdcg10),
    dHoldout: round(s.holdoutNdcg10 - base.holdoutNdcg10),
    dHardNeg: s.hardNeg - base.hardNeg,
    dFocus: round(s.focusNdcg10 - base.focusNdcg10),
    dFocusHN: s.focusHardNeg - base.focusHardNeg,
  };
}

console.log('\n=== Deltas vs A ===');
['B', 'C', 'D'].forEach((mode) => console.log(delta(mode)));

// Per-scenario regressions vs A (holdout focus)
console.log('\n=== Holdout regressions (NDCG10 drop > 0.02) ===');
['B', 'C', 'D'].forEach((mode) => {
  const drops = [];
  results.A.rows.forEach((aRow, i) => {
    const bRow = results[mode].rows[i];
    if (aRow.ndcg10 == null || bRow.ndcg10 == null) return;
    if (aRow.split !== 'holdout') return;
    if (bRow.ndcg10 + 0.02 < aRow.ndcg10) {
      drops.push({
        id: aRow.id,
        a: aRow.ndcg10,
        [mode]: bRow.ndcg10,
        d: round(bRow.ndcg10 - aRow.ndcg10),
      });
    }
  });
  console.log(mode, 'drops', drops.length, drops.slice(0, 8));
});

// Tie-break utility: how often B/D change top10 order vs A
function orderChanged(mode) {
  let changed = 0;
  let tieBreakOnly = 0;
  results.A.rows.forEach((aRow, i) => {
    const bRow = results[mode].rows[i];
    if (!aRow.top5 || !bRow.top5) return;
    if (aRow.top5.join() !== bRow.top5.join()) {
      changed += 1;
      // approximate: same NDCG → likely reorder among equals
      if (aRow.ndcg10 === bRow.ndcg10) tieBreakOnly += 1;
    }
  });
  return { changed, sameNdcgChanges: tieBreakOnly };
}
console.log('\n=== Order changes vs A ===');
['B', 'C', 'D'].forEach((mode) => console.log(mode, orderChanged(mode)));

const out = {
  summary: Object.fromEntries(modes.map((m) => [m, results[m].summary])),
  deltas: Object.fromEntries(['B', 'C', 'D'].map((m) => [m, delta(m)])),
};
fs.writeFileSync(path.join(__dirname, 'stress', 'v45-variant-benchmark.json'), JSON.stringify(out, null, 2));
console.log('\nWrote scripts/stress/v45-variant-benchmark.json');
