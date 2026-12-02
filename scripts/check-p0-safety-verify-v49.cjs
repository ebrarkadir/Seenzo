/**
 * P0-01/P0-02 safety verification (read-only vs production).
 * Compares current code to an in-harness V4.9 baseline (old specificity +
 * weight-only seed cap + order-dependent interestKey) WITHOUT modifying src/.
 */
const fs = require('fs');
const path = require('path');
const { ALL, MOVIES, SHOWS } = require('./stress/catalog');
const { ALL_CROSS } = require('./stress/crossGenreScenarios');
const {
  toFairScenario, ndcgAtK, hardNegInversions, round,
} = require('./stress/fairEval');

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

function stripExports(code) {
  return code
    .replace(/^import .*$/gm, '')
    .replace(/^export \{[^}]+\};?\s*$/gm, '')
    .replace(/^export /gm, '');
}

function loadApi(mode) {
  const files = [
    'src/tracking/status.js',
    'src/tracking/itemSimilarity.js',
    'src/tracking/semanticRelevance.js',
    'src/tracking/preferenceProfile.js',
    'src/tracking/seenzoMatchScore.js',
  ];
  let code = files.map((rel) => stripExports(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'))).join('\n');

  if (mode === 'baseline_v49') {
    // Restore absolute specificity (pre P0-02).
    code = code.replace(
      /function genreSpecificityWeight\(genre, profile\) \{[\s\S]*?\n\}/,
      `function genreSpecificityWeight(genre, profile) {
  const count = Number(profile?.genreCounts?.[genre]) || 0;
  if (count <= 1) { return 1; }
  return 1 / (1 + (count - 1) * PREFERENCE_SPECIFICITY_SLOPE);
}`
    );
    code = code.replace(
      /function subgenreSpecificityWeight\(subgenre, profile\) \{[\s\S]*?\n\}/,
      `function subgenreSpecificityWeight(subgenre, profile) {
  const count = Number(profile?.subgenreCounts?.[subgenre]) || 0;
  if (count <= 1) { return 1; }
  return 1 / (1 + (count - 1) * PREFERENCE_SUBGENRE_SPECIFICITY_SLOPE);
}`
    );
    // Restore order-dependent interestKey (pre P0-01).
    code = code.replace(
      /function interestKeyFromGenres\(genres, subgenres = \[\]\) \{[\s\S]*?\n\}/,
      `function interestKeyFromGenres(genres, subgenres = []) {
  const list = Array.isArray(genres) ? genres.map(normalizeGenre).filter(Boolean) : [];
  if (!list.length) { return null; }
  const distinct = distinctiveGenres(list);
  if (distinct.length >= 2) {
    const pair = genrePairKey(distinct[0], distinct[1]);
    if (pair) { return \`pair:\${pair}\`; }
  }
  if (distinct.length === 1) {
    const toneBroad = list.find((genre) => RELEVANCE_TONE_BROAD_GENRES.has(genre));
    if (toneBroad) {
      const pair = genrePairKey(distinct[0], toneBroad);
      if (pair) { return \`pair:\${pair}\`; }
    }
    return \`genre:\${distinct[0]}\`;
  }
  const thematicSubs = (Array.isArray(subgenres) ? subgenres : [])
    .map((value) => normalizeGenre(value))
    .filter((key) => key && !RELEVANCE_INCIDENTAL_SUBGENRES.has(key));
  if (thematicSubs.length) { return \`sub:\${thematicSubs[0]}\`; }
  return \`genre:\${list[0]}\`;
}`
    );
    // Restore weight-only positive seed cap (pre P0-01 diversification).
    code = code.replace(
      /function prepareSimilarityIndex\(similaritySeeds\) \{[\s\S]*?\n\}/,
      `function prepareSimilarityIndex(similaritySeeds) {
  const positiveRaw = Array.isArray(similaritySeeds?.positive) ? similaritySeeds.positive : [];
  const negativeRaw = Array.isArray(similaritySeeds?.negative) ? similaritySeeds.negative : [];
  const positive = positiveRaw
    .slice()
    .sort((left, right) => (Number(right.weight) || 0) - (Number(left.weight) || 0)
      || String(left.id).localeCompare(String(right.id)))
    .slice(0, RELEVANCE_MAX_POSITIVE_SEEDS)
    .map(prepareSeedIndex)
    .filter((seed) => seed.weight > 0 && seed.genres.length);
  const negative = negativeRaw
    .slice()
    .sort((left, right) => (Number(right.weight) || 0) - (Number(left.weight) || 0)
      || String(left.id).localeCompare(String(right.id)))
    .slice(0, RELEVANCE_MAX_NEGATIVE_SEEDS)
    .map(prepareSeedIndex)
    .filter((seed) => seed.weight > 0 && seed.genres.length);
  return { positive, negative };
}`
    );
  }

  // eslint-disable-next-line no-new-func
  return new Function(`${code}\nreturn {
    PREFERENCE_ENGINE_VERSION, PREFERENCE_SPECIFICITY_SLOPE, RELEVANCE_MAX_POSITIVE_SEEDS,
    buildPreferenceProfile, scoreCandidateBreakdown, scoreItemSimilarity,
    genreSpecificityWeight, interestKeyFromGenres, prepareSimilarityIndex,
    buildMatchScoreFromTotal, rankCandidatesDetailed, WATCHLIST_SORT_FOR_YOU,
  };`)();
}

const current = loadApi('current');
const baseline = loadApi('baseline_v49');

function makeFantasy(i, prefix = 'f') {
  return {
    id: `${prefix}-${String(i).padStart(3, '0')}`,
    genres: ['fantasy', 'adventure', 'drama'],
    subgenres: ['epic', 'sword-and-sorcery'],
    overview: `Fantasy ${i}`,
  };
}
function makeCrime(i, prefix = 'c') {
  return {
    id: `${prefix}-${String(i).padStart(3, '0')}`,
    genres: ['crime', 'drama', 'thriller'],
    subgenres: ['organized-crime'],
    overview: `Crime ${i}`,
  };
}

const holdoutFantasy = {
  id: 'hold-fantasy',
  genres: ['fantasy', 'adventure', 'drama'],
  subgenres: ['epic', 'mythology'],
  overview: 'Holdout fantasy',
};

function profileApi(api, rows, ratings = null) {
  const catalog = {};
  const movies = {};
  rows.forEach((row, index) => {
    catalog[row.id] = row;
    movies[row.id] = { watched: true, saved: true, rating: ratings ? ratings[index] : 10 };
  });
  return {
    profile: api.buildPreferenceProfile({ movies }, {
      mediaKind: 'movie',
      resolveMovie: (id) => catalog[id] || null,
    }),
    catalog,
  };
}

function scoreMatch(api, profile, media) {
  const bd = api.scoreCandidateBreakdown(media, profile, { id: media.id, disableSemantic: true });
  const match = api.buildMatchScoreFromTotal(bd.total, { profile, media });
  return {
    total: round(bd.total, 4),
    pref: round(bd.preference, 4),
    sim: round(bd.similarity, 4),
    percent: match.percent,
    fantSpec: round(api.genreSpecificityWeight('fantasy', profile), 4),
    dramaSpec: round(api.genreSpecificityWeight('drama', profile), 4),
  };
}

function histogram(percents) {
  const bins = { '1-49': 0, '50-79': 0, '80-89': 0, '90-96': 0, '97-99': 0, null: 0 };
  percents.forEach((p) => {
    if (p == null) bins.null += 1;
    else if (p < 50) bins['1-49'] += 1;
    else if (p < 80) bins['50-79'] += 1;
    else if (p < 90) bins['80-89'] += 1;
    else if (p < 97) bins['90-96'] += 1;
    else bins['97-99'] += 1;
  });
  return bins;
}

// --- 1–2: mono scale totals + match ---
const monoScale = { baseline: {}, current: {} };
[3, 5, 10, 30, 100].forEach((n) => {
  const rows = Array.from({ length: n }, (_, i) => makeFantasy(i));
  const b = profileApi(baseline, rows);
  const c = profileApi(current, rows);
  monoScale.baseline[n] = scoreMatch(baseline, b.profile, holdoutFantasy);
  monoScale.current[n] = scoreMatch(current, c.profile, holdoutFantasy);
});

// Pool distribution for mono N=30 vs mixed
function poolPercents(api, profile, pool) {
  return pool.map((media) => {
    const bd = api.scoreCandidateBreakdown(media, profile, { id: media.id, disableSemantic: true });
    return api.buildMatchScoreFromTotal(bd.total, { profile, media }).percent;
  });
}

const moviePool = Object.values(MOVIES).filter((m) => Array.isArray(m.genres) && m.genres.length);
const mono30 = profileApi(current, Array.from({ length: 30 }, (_, i) => makeFantasy(i)));
const mono30Base = profileApi(baseline, Array.from({ length: 30 }, (_, i) => makeFantasy(i)));
const mixedRows = [
  ...Array.from({ length: 15 }, (_, i) => makeFantasy(i, 'mf')),
  ...Array.from({ length: 15 }, (_, i) => makeCrime(i, 'mc')),
];
const mixedCur = profileApi(current, mixedRows);
const mixedBase = profileApi(baseline, mixedRows);

const monoPercCur = poolPercents(current, mono30.profile, moviePool);
const monoPercBase = poolPercents(baseline, mono30Base.profile, moviePool);
const mixedPercCur = poolPercents(current, mixedCur.profile, moviePool);
const mixedPercBase = poolPercents(baseline, mixedBase.profile, moviePool);

function stats(arr) {
  const vals = arr.filter((v) => v != null).slice().sort((a, b) => a - b);
  if (!vals.length) return null;
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  const pct = (p) => vals[Math.min(vals.length - 1, Math.floor((p / 100) * vals.length))];
  return {
    n: vals.length,
    mean: round(mean, 2),
    p50: pct(50),
    p90: pct(90),
    p95: pct(95),
    max: vals[vals.length - 1],
    share97: round(vals.filter((v) => v >= 97).length / vals.length, 3),
    hist: histogram(arr),
  };
}

// Top fantasy vs top crime share under mono vs mixed (systematic advantage?)
function topGenreShare(api, profile, pool, genre, k = 10) {
  const ranked = pool.map((media) => {
    const bd = api.scoreCandidateBreakdown(media, profile, { id: media.id, disableSemantic: true });
    return { id: media.id, total: bd.total, genres: media.genres || [] };
  }).sort((a, b) => b.total - a.total);
  const top = ranked.slice(0, k);
  const hit = top.filter((row) => row.genres.map((g) => String(g).toLowerCase().replace(/[^a-z0-9]/g, '')).includes(genre)).length;
  return { hit, k, share: round(hit / k, 3), topIds: top.map((r) => r.id) };
}

// --- 5: P0-01 seed balance 20 crime + 5 fantasy ---
function seedBalance(api, crimePrefix, fantasyPrefix) {
  const rows = [
    ...Array.from({ length: 20 }, (_, i) => makeCrime(i, crimePrefix)),
    ...Array.from({ length: 5 }, (_, i) => makeFantasy(i, fantasyPrefix)),
  ];
  const { profile } = profileApi(api, rows);
  const seeds = profile.similarityIndex?.positive || [];
  const counts = {};
  seeds.forEach((s) => {
    const key = s.interestKey || '?';
    counts[key] = (counts[key] || 0) + 1;
  });
  const fantSim = Number(api.scoreItemSimilarity(holdoutFantasy, profile, { id: holdoutFantasy.id })?.delta) || 0;
  return { counts, fantSim: round(fantSim, 4), n: seeds.length };
}

const seedCurA = seedBalance(current, 'aa', 'zz');
const seedCurB = seedBalance(current, 'zz', 'aa');
const seedBaseA = seedBalance(baseline, 'aa', 'zz');
const seedBaseB = seedBalance(baseline, 'zz', 'aa');

// Majority vs minority weight: are they equalized too hard?
const majorityShareCur = (seedCurA.counts['pair:crime|thriller'] || 0) / seedCurA.n;
const minorityShareCur = (seedCurA.counts['pair:adventure|fantasy'] || 0) / seedCurA.n;

// --- 6: negatives + low confidence ---
const signedRows = [
  ...Array.from({ length: 8 }, (_, i) => makeFantasy(i, 'pos')),
  ...Array.from({ length: 4 }, (_, i) => ({
    id: `neg-${i}`,
    genres: ['romance', 'comedy'],
    subgenres: ['romcom'],
    overview: 'Disliked romcom',
  })),
];
const signedRatings = [...Array(8).fill(10), ...Array(4).fill(2)];
const signedCur = profileApi(current, signedRows, signedRatings);
const signedBase = profileApi(baseline, signedRows, signedRatings);
const romCand = {
  id: 'cand-rom',
  genres: ['romance', 'comedy'],
  subgenres: ['romcom'],
  overview: 'Romcom candidate',
};
const negCur = scoreMatch(current, signedCur.profile, romCand);
const negBase = scoreMatch(baseline, signedBase.profile, romCand);
const fantSignedCur = scoreMatch(current, signedCur.profile, holdoutFantasy);
const fantSignedBase = scoreMatch(baseline, signedBase.profile, holdoutFantasy);

// Low-confidence: only 2 rated titles (below ready threshold often)
const lowRows = [makeFantasy(0, 'lo'), makeFantasy(1, 'lo')];
const lowCur = profileApi(current, lowRows);
const lowBase = profileApi(baseline, lowRows);

// --- 7–8: cross-genre fair pack top5 / hardNeg ---
function evalScenario(api, scenario) {
  const fair = toFairScenario(scenario);
  const resolve = (id) => ALL[id] || null;
  const state = scenario.mediaKind === 'movie'
    ? (() => {
      const movies = {};
      Object.entries(scenario.seeds || {}).forEach(([id, rating]) => {
        movies[id] = { watched: rating >= 7, saved: true, rating };
      });
      return { movies };
    })()
    : (() => {
      const shows = {};
      Object.entries(scenario.seeds || {}).forEach(([id, rating]) => {
        shows[id] = { intent: rating >= 7 ? 'watching' : 'dropped', watchedEpisodeIds: [], rating };
      });
      return { shows, showRatings: {} };
    })();
  const profile = scenario.mediaKind === 'movie'
    ? api.buildPreferenceProfile(state, { mediaKind: 'movie', resolveMovie: resolve })
    : api.buildPreferenceProfile(state, { mediaKind: 'show', resolveShow: resolve });
  if (!profile.ready || !fair.fair.valid) {
    return { id: scenario.id, ready: profile.ready, valid: fair.fair.valid };
  }
  const ranked = api.rankCandidatesDetailed(
    fair.candidates.map((c) => ({ id: c.id, ...c })),
    {
      profile,
      mode: api.WATCHLIST_SORT_FOR_YOU,
      getId: (item) => item.id,
      getTitle: (item) => item.title || item.id,
      getMedia: (item) => item,
      disableSemantic: true,
    }
  );
  const order = ranked.map((row) => row.id);
  const rubric = fair.rubric;
  return {
    id: scenario.id,
    ndcg10: round(ndcgAtK(order, rubric, 10), 4),
    hardNeg: hardNegInversions(order, rubric, 10),
    top5: order.slice(0, 5),
  };
}

const focusIds = [
  'cg-m-psych-scifi', 'cg-t-family', 'cg-t-serialized-crime', 'cg-m-crime-comedy',
  'cg-t-epic-fantasy', 'cg-t-romance', 'cg-m-scifi-action',
];
const focusCompare = focusIds.map((id) => {
  const scenario = ALL_CROSS.find((s) => s.id === id);
  if (!scenario) return { id, missing: true };
  return {
    id,
    baseline: evalScenario(baseline, scenario),
    current: evalScenario(current, scenario),
  };
});

const movieScenarios = ALL_CROSS.filter((s) => s.mediaKind === 'movie');
const tvScenarios = ALL_CROSS.filter((s) => s.mediaKind === 'show');
function meanNdcg(api, list) {
  const vals = list.map((s) => evalScenario(api, s)).filter((r) => r.ndcg10 != null).map((r) => r.ndcg10);
  return vals.length ? round(vals.reduce((a, b) => a + b, 0) / vals.length, 4) : null;
}

// --- Real Trakt sample (optional) ---
async function fetchTraktPool() {
  loadEnvLocal();
  const clientId = String(process.env.EXPO_PUBLIC_TRAKT_CLIENT_ID || '').trim();
  if (!clientId || clientId === 'PASTE_YOUR_CLIENT_ID_HERE') {
    return { ok: false, reason: 'missing_trakt_client_id' };
  }
  async function traktGet(apiPath, query = {}) {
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
        'User-Agent': 'Seenzo/1.0.0-p0-safety-verify',
      },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`trakt ${response.status}`);
    return text ? JSON.parse(text) : null;
  }
  const trending = await traktGet('/movies/trending', { extended: 'full', limit: 25, page: 1 });
  const popularFantasy = await traktGet('/movies/popular', {
    extended: 'full', genres: 'fantasy', limit: 15, page: 1,
  });
  const pool = [];
  const seen = new Set();
  const push = (row, source) => {
    const movie = row?.movie || row;
    if (!movie?.ids?.trakt) return;
    const id = `trakt-movie-${movie.ids.trakt}`;
    if (seen.has(id)) return;
    seen.add(id);
    const genres = Array.isArray(movie.genres) ? movie.genres.slice() : [];
    const subgenres = Array.isArray(movie.subgenres)
      ? movie.subgenres.map((s) => (typeof s === 'string' ? s : s?.slug || s?.name)).filter(Boolean)
      : [];
    pool.push({
      id,
      title: movie.title,
      genres,
      subgenres,
      overview: movie.overview || '',
      source,
      missingGenres: !genres.length,
      missingSubs: !subgenres.length,
    });
  };
  (Array.isArray(trending) ? trending : []).forEach((row) => push(row, 'trending'));
  (Array.isArray(popularFantasy) ? popularFantasy : []).forEach((row) => push(row, 'popular_fantasy'));

  // Fantasy mono profile against live pool
  const seeds = Array.from({ length: 10 }, (_, i) => makeFantasy(i, 'live'));
  const { profile } = profileApi(current, seeds);
  const { profile: baseProfile } = profileApi(baseline, seeds);
  const scored = pool.filter((m) => !m.missingGenres).map((media) => {
    const cur = scoreMatch(current, profile, media);
    const base = scoreMatch(baseline, baseProfile, media);
    return {
      id: media.id,
      title: media.title,
      genres: media.genres,
      source: media.source,
      missingSubs: media.missingSubs,
      current: cur,
      baseline: base,
      deltaTotal: round(cur.total - base.total, 4),
      deltaPercent: (cur.percent ?? 0) - (base.percent ?? 0),
    };
  }).sort((a, b) => b.current.total - a.current.total);

  const top5Cur = scored.slice(0, 5).map((r) => ({
    title: r.title, percent: r.current.percent, total: r.current.total, genres: r.genres, source: r.source,
  }));
  const top5Base = scored.slice().sort((a, b) => b.baseline.total - a.baseline.total).slice(0, 5).map((r) => ({
    title: r.title, percent: r.baseline.percent, total: r.baseline.total, genres: r.genres, source: r.source,
  }));

  // Hard negatives for fantasy mono: pure romance/comedy without fantasy
  const hardNeg = scored.filter((r) => {
    const g = (r.genres || []).map((x) => String(x).toLowerCase());
    return g.includes('romance') || (g.includes('comedy') && !g.includes('fantasy') && !g.includes('adventure'));
  });
  const hardNegInTop10 = scored.slice(0, 10).filter((r) => hardNeg.some((h) => h.id === r.id)).length;

  // Retrieval gap: popular fantasy titles missing genres
  const retrievalGaps = pool.filter((m) => m.missingGenres || (m.source === 'popular_fantasy' && m.missingSubs));

  return {
    ok: true,
    poolSize: pool.length,
    scored: scored.length,
    missingGenreCount: pool.filter((m) => m.missingGenres).length,
    missingSubCount: pool.filter((m) => m.missingSubs).length,
    top5Current: top5Cur,
    top5Baseline: top5Base,
    hardNegInTop10Current: hardNegInTop10,
    meanDeltaTotal: scored.length
      ? round(scored.reduce((s, r) => s + r.deltaTotal, 0) / scored.length, 4)
      : null,
    meanDeltaPercent: scored.length
      ? round(scored.reduce((s, r) => s + r.deltaPercent, 0) / scored.length, 2)
      : null,
    share97Current: stats(scored.map((r) => r.current.percent)),
    share97Baseline: stats(scored.map((r) => r.baseline.percent)),
    retrievalGaps: retrievalGaps.slice(0, 8).map((m) => ({
      title: m.title, source: m.source, missingGenres: m.missingGenres, missingSubs: m.missingSubs,
    })),
  };
}

function decide(report) {
  const reasons = [];
  let decision = 'PASS';
  const cur100 = report.monoScale.current[100];
  const base100 = report.monoScale.baseline[100];
  // Inflation: match stuck in 97-99 for mono holdout OR pool share97 jumps a lot
  if (cur100.percent >= 97 && cur100.total >= 2.3) {
    reasons.push(`mono N=100 match ${cur100.percent}% total ${cur100.total} saturates top anchor`);
    decision = 'PARTIAL';
  }
  const pool97 = report.distributions.mono30Current.share97;
  const pool97Base = report.distributions.mono30Baseline.share97;
  if (pool97 >= 0.35 && pool97 - pool97Base >= 0.15) {
    reasons.push(`mono pool 97–99 share ${pool97} vs baseline ${pool97Base}`);
    decision = 'PARTIAL';
  }
  // Round-robin over-equalization: minority == majority exactly and majority was huge
  if (report.seedBalance.currentMajorityShare === report.seedBalance.currentMinorityShare
    && report.seedBalance.currentMinorityShare >= 0.5) {
    reasons.push('seed round-robin forced 50/50 on 20:5 taste imbalance');
    decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
  }
  // Negatives broken if disliked romcom outranks liked fantasy
  if (report.negatives.currentRom.total >= report.negatives.currentFantasy.total) {
    reasons.push('negative romcom scores >= liked fantasy');
    decision = 'FAIL';
  }
  // Cross-genre hard regression
  const regress = report.focusCompare.filter((row) => {
    if (!row.baseline?.ndcg10 || !row.current?.ndcg10) return false;
    return row.current.ndcg10 - row.baseline.ndcg10 < -0.03;
  });
  if (regress.length) {
    reasons.push(`focus NDCG regressions: ${regress.map((r) => r.id).join(',')}`);
    decision = decision === 'FAIL' ? 'FAIL' : 'PARTIAL';
  }
  if (!reasons.length) {
    reasons.push('P0-02 fixes absolute specificity collapse; Match stays below ceiling for typical pools; negatives hold; focus pack not regressed');
  }
  return { decision, reasons };
}

async function main() {
  const live = await fetchTraktPool().catch((err) => ({ ok: false, reason: String(err.message || err) }));

  const report = {
    generatedAt: new Date().toISOString(),
    engine: current.PREFERENCE_ENGINE_VERSION,
    monoScale,
    distributions: {
      mono30Current: stats(monoPercCur),
      mono30Baseline: stats(monoPercBase),
      mixedCurrent: stats(mixedPercCur),
      mixedBaseline: stats(mixedPercBase),
    },
    monoVsMixedTop10: {
      monoFantasyShare: topGenreShare(current, mono30.profile, moviePool, 'fantasy', 10),
      mixedFantasyShare: topGenreShare(current, mixedCur.profile, moviePool, 'fantasy', 10),
      mixedCrimeShare: topGenreShare(current, mixedCur.profile, moviePool, 'crime', 10),
    },
    seedBalance: {
      baselineCrimeFirst: seedBaseA,
      baselineFantasyFirst: seedBaseB,
      currentCrimeFirst: seedCurA,
      currentFantasyFirst: seedCurB,
      currentMajorityShare: round(majorityShareCur, 3),
      currentMinorityShare: round(minorityShareCur, 3),
      baselineFantSimDelta: round(Math.abs(seedBaseA.fantSim - seedBaseB.fantSim), 4),
      currentFantSimDelta: round(Math.abs(seedCurA.fantSim - seedCurB.fantSim), 4),
    },
    negatives: {
      currentRom: negCur,
      baselineRom: negBase,
      currentFantasy: fantSignedCur,
      baselineFantasy: fantSignedBase,
      lowReadyCurrent: lowCur.profile.ready,
      lowReadyBaseline: lowBase.profile.ready,
    },
    packMeans: {
      movieBaseline: meanNdcg(baseline, movieScenarios),
      movieCurrent: meanNdcg(current, movieScenarios),
      tvBaseline: meanNdcg(baseline, tvScenarios),
      tvCurrent: meanNdcg(current, tvScenarios),
    },
    focusCompare,
    liveTrakt: live,
  };

  report.verdict = decide(report);

  const outPath = path.join(__dirname, 'stress', 'p0-safety-verify-v49-report.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

  console.log('\n=== P0 SAFETY VERIFY ===');
  console.log('DECISION', report.verdict.decision);
  console.log(report.verdict.reasons.join('; '));
  console.log('\nMono holdout total/match baseline → current:');
  [3, 5, 10, 30, 100].forEach((n) => {
    const b = monoScale.baseline[n];
    const c = monoScale.current[n];
    console.log(`  N=${n}: ${b.total}/${b.percent}% → ${c.total}/${c.percent}%`);
  });
  console.log('\nPool Match share97 mono30:', report.distributions.mono30Baseline.share97, '→', report.distributions.mono30Current.share97);
  console.log('Pool Match share97 mixed :', report.distributions.mixedBaseline.share97, '→', report.distributions.mixedCurrent.share97);
  console.log('Seed fantSim |Δ| baseline', report.seedBalance.baselineFantSimDelta, 'current', report.seedBalance.currentFantSimDelta);
  console.log('Seed shares majority/minority', report.seedBalance.currentMajorityShare, report.seedBalance.currentMinorityShare);
  console.log('Neg romcom cur', negCur.total, negCur.percent, 'fantasy', fantSignedCur.total, fantSignedCur.percent);
  console.log('Pack movie', report.packMeans.movieBaseline, '→', report.packMeans.movieCurrent);
  console.log('Pack tv', report.packMeans.tvBaseline, '→', report.packMeans.tvCurrent);
  focusCompare.forEach((row) => {
    if (row.missing) return;
    console.log(`  ${row.id}: ndcg ${row.baseline.ndcg10}→${row.current.ndcg10} hn ${row.baseline.hardNeg}→${row.current.hardNeg} top ${row.current.top5?.slice(0, 3).join(',')}`);
  });
  if (live.ok) {
    console.log('\nLive Trakt pool', live.poolSize, 'scored', live.scored, 'meanΔtotal', live.meanDeltaTotal, 'meanΔ%', live.meanDeltaPercent);
    console.log('Live top5 cur', live.top5Current.map((t) => `${t.title}:${t.percent}`).join(' | '));
    console.log('Live hardNeg in top10', live.hardNegInTop10Current);
  } else {
    console.log('\nLive Trakt skipped:', live.reason);
  }
  console.log('\nWrote', outPath);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
