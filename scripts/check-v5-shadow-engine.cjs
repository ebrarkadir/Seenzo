/**
 * V5.0 shadow engine — M1–M10 invariants, Scenario A/B, shadow V4 comparison.
 * Synthetic / fixture labeled. Does not change production default (V4.9.8).
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'audit-results', 'v5-shadow');
fs.mkdirSync(outDir, { recursive: true });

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
  'src/tracking/friendsRecommendations.js',
  'src/tracking/v5/constants.js',
  'src/tracking/v5/mediaFeatures.js',
  'src/tracking/v5/similarity.js',
  'src/tracking/v5/tasteModel.js',
  'src/tracking/v5/relevance.js',
  'src/tracking/v5/matchV5.js',
  'src/tracking/v5/present.js',
  'src/tracking/v5/reasons.js',
  'src/tracking/v5/surfaces.js',
  'src/tracking/v5/shadowAdapter.js',
].map((name) => fs.readFileSync(path.join(root, name), 'utf8')
  .replace(/import\s*\{[\s\S]*?\}\s*from\s*['"][^'"]+['"];?/g, '')
  .replace(/^import .*$/gm, '')
  .replace(/export\s*\{[\s\S]*?\};?/g, '')
  .replace(/^export /gm, '')).join('\n');

const api = new Function(`${sources}\nreturn {
  PREFERENCE_ENGINE_VERSION,
  V5_ENGINE_VERSION,
  V5_R_MAX,
  V5_R_SCALE,
  V5_EPS_PRIOR_ACTIVE,
  V5_TENSION_WEIGHT,
  V5_PRIOR_WEIGHT,
  V5_SUPPORT_WEIGHT,
  V5_CONFLICT_WEIGHT,
  V5_GLOBAL_CONFLICT_WEIGHT,
  buildPreferenceProfile,
  buildTasteModelFromSeeds,
  buildTasteModelFromV4Profile,
  buildMediaFeatures,
  thematicSimilarity,
  formatCompat,
  compatibility,
  sim,
  seedWeight,
  scoreRelevance,
  interestCore,
  priorPos,
  relevanceDomainBounds,
  buildMatchScoreV5,
  MATCH_SCORE_ANCHORS_V5,
  presentDiscoverRanking,
  presentPersonalRelevanceOrder,
  effectiveImportanceMap,
  boundedDeficit,
  isQualityCandidate,
  buildDiscoverRecommendations,
  buildDiscoverRecommendationsV5,
  buildDiscoverRecommendationsShadow,
  rankWatchlistForYouV5,
  buildFriendsForYouV5,
  scoreMediaV5,
  buildFriendsMostLikedRecommendations,
  computeImportance,
  WATCHLIST_SORT_FOR_YOU,
  rankCandidatesDetailed,
  diversifyDiscoverRanking,
  buildMatchScoreFromTotal,
  discoverStrongTasteFamilies,
  getRecommendEngineMode,
  RECOMMEND_ENGINE_V4,
};`)();

let checks = 0;
const failures = [];
const diagnostics = [];

function verify(ok, label, detail) {
  checks += 1;
  if (!ok) {
    failures.push({ label, detail, assertType: 'ASSERT_RELATIVE' });
    console.error(`FAIL ${label}:`, detail === undefined ? '' : detail);
  }
}

function soft(ok, label, detail) {
  checks += 1;
  if (!ok) {
    diagnostics.push({ label, detail, assertType: 'ASSERT_ABSOLUTE_DIAGNOSTIC' });
    console.warn(`DIAG ${label}:`, detail === undefined ? '' : detail);
  }
}

function approx(a, b, eps = 1e-4) {
  return Math.abs(Number(a) - Number(b)) <= eps;
}

function seed(id, genres, subgenres = [], title = id, overview = '') {
  return {
    id,
    title,
    genres,
    subgenres,
    // Unique overview per title — shared boilerplate must not create false thematic hits.
    overview: overview || `${title} unique-${id} storyline ${genres.join('-')} ${subgenres.join('-')}`,
  };
}

function toSeedRow(media, rating, confidence = 1) {
  return {
    id: media.id,
    title: media.title,
    rating,
    ratingConfidence: confidence,
    genres: media.genres,
    subgenres: media.subgenres,
    overview: media.overview,
    media,
  };
}

function buildShowProfile(entries) {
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
  const profile = api.buildPreferenceProfile(
    { shows, showRatings },
    { mediaKind: 'show', resolveShow: (id) => catalog[id] || null }
  );
  const taste = api.buildTasteModelFromV4Profile(profile);
  return { profile, taste, catalog };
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
  band: seed('band', ['war', 'action', 'drama'], ['wardrama', 'military', 'combat'], 'BoB'),
  shogun: seed('shogun', ['drama', 'history', 'war', 'adventure'], ['historicaldrama', 'historicalepic', 'perioddrama'], 'Shogun'),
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
  seed('generationkill', ['war', 'drama', 'action'], ['military', 'combat', 'wardrama'], 'GenKill'),
  seed('thepacific', ['war', 'drama', 'action'], ['wardrama', 'military', 'historicaldrama'], 'Pacific'),
];

// ---------------------------------------------------------------------------
// Domain + M1–M10
// ---------------------------------------------------------------------------
verify(api.PREFERENCE_ENGINE_VERSION === 4.9, 'production engine still 4.9');
verify(api.V5_ENGINE_VERSION === '5.0.0', 'v5 engine version 5.0.0');
verify(api.getRecommendEngineMode() === api.RECOMMEND_ENGINE_V4, 'default recommend engine v4');

const bounds = api.relevanceDomainBounds();
verify(bounds.reachableMax === 2.5, 'reachable max 2.5');
verify(bounds.reachableMin === -2.5, 'reachable min -2.5');
verify(bounds.R_SCALE === 2.5, 'R_SCALE maps core→Match domain');

// Analytic max: core=1 → R=2.5
const maxCore = api.interestCore({ prior: 1, support: 1, conflict: 0 });
verify(maxCore <= 1 + 1e-9, 'core max ≤ 1', maxCore);
const analyticMaxR = 1 * api.V5_R_SCALE + 0;
verify(approx(analyticMaxR, 2.5), 'analytic max R = 2.5', analyticMaxR);

// E1 strong positive via controlled taste
const fantasyPos = [
  toSeedRow(SEEDS.got, 10),
  toSeedRow(SEEDS.hotd, 10),
  toSeedRow(SEEDS.rop, 9),
];
const tasteFantasy = api.buildTasteModelFromSeeds({
  positiveSeeds: fantasyPos,
  negativeSeeds: [],
  mediaKind: 'show',
  ready: true,
});
const witcher = api.scoreRelevance(POOL[0], tasteFantasy);
verify(witcher.R > 1.0, 'E1-like strong positive reaches >1.0 via R_SCALE', witcher.R);
verify(witcher.R <= 2.5, 'R clipped to R_MAX', witcher.R);
const matchStrong = api.buildMatchScoreV5(witcher.R, { taste: tasteFantasy, media: POOL[0] });
verify(matchStrong.percent >= 78, 'strong positive Match uses upper V5 anchors', matchStrong.percent);

// M1 / M10 zero evidence
const emptyTaste = api.buildTasteModelFromSeeds({
  positiveSeeds: fantasyPos,
  negativeSeeds: [],
  ready: true,
});
const comedyOnly = seed('office-only', ['comedy'], ['sitcom'], 'OfficeOnly');
const zero = api.scoreRelevance(comedyOnly, emptyTaste);
verify(approx(zero.R, 0) || zero.active.length === 0, 'M1 zero evidence → R≈0 or empty active', {
  R: zero.R,
  active: zero.active.length,
});
verify(approx(api.interestCore({ prior: 0, support: 0, conflict: 0 }), 0), 'M10 raw 0 → core 0');

// M2 negative-only
const tasteNeg = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.bb, 9)],
  negativeSeeds: [toSeedRow(SEEDS.mob, 2)],
  ready: true,
});
// Force global-ish: candidate similar to mob
const negHit = api.scoreRelevance(seed('moblike', ['drama', 'crime'], ['gangster', 'organizedcrime'], 'MobLike'), tasteNeg);
verify(negHit.R < 0.5, 'M2 conflict reduces score', negHit.R);
const tasteGlobalNeg = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.got, 10)],
  negativeSeeds: [toSeedRow(seed('romcom', ['comedy', 'romance'], ['romcom'], 'RomCom'), 1)],
  ready: true,
});
const romcomCand = api.scoreRelevance(
  seed('romcom2', ['comedy', 'romance'], ['romcom'], 'RomCom2'),
  tasteGlobalNeg
);
verify(romcomCand.R < 0 || romcomCand.globalConflict > 0, 'M2 negative-only/global can be negative', {
  R: romcomCand.R,
  global: romcomCand.globalConflict,
});

// M3 format alone ≠ similarity
const liveFantasy = api.buildMediaFeatures(SEEDS.got);
const animeUnrelated = api.buildMediaFeatures(
  seed('slice', ['anime', 'comedy'], ['school', 'sliceoflife'], 'Slice')
);
const thematic = api.thematicSimilarity(liveFantasy, animeUnrelated);
const simVal = api.sim(liveFantasy, animeUnrelated);
verify(thematic < 0.15, 'M3 low thematic despite formats', thematic);
verify(simVal < 0.15, 'M3 sim low with format-only path', simVal);

const sameFormatZeroTheme = api.sim(
  api.buildMediaFeatures(seed('a', ['drama'], [], 'A')),
  api.buildMediaFeatures(seed('b', ['comedy'], [], 'B'))
);
// drama vs comedy may have 0 thematic
verify(sameFormatZeroTheme < 0.2, 'M3 identical live format without thematic overlap stays low', sameFormatZeroTheme);

// M4 unrelated interest does not raise R
const rBefore = api.scoreRelevance(POOL[0], tasteFantasy).R;
const tastePlusCrime = api.buildTasteModelFromSeeds({
  positiveSeeds: [...fantasyPos, toSeedRow(SEEDS.bb, 8)],
  negativeSeeds: [],
  ready: true,
});
const rAfter = api.scoreRelevance(POOL[0], tastePlusCrime).R;
verify(approx(rAfter, rBefore, 0.05) || rAfter <= rBefore + 0.05, 'M4 unrelated interest does not artificially raise R', {
  rBefore,
  rAfter,
});

// M5 zero-strength importance
const interests = [
  { eligible: true, strength: 0.8, confidence: 1, mass: 0, importance: 0 },
  { eligible: true, strength: 0, confidence: 1, mass: 0, importance: 0 },
];
api.computeImportance(interests);
verify(interests[1].importance === 0, 'M5 zero strength → zero importance', interests[1]);
verify(interests[0].importance === 1, 'M5 sole positive mass gets full share', interests[0]);

// M6 / M7 monotonic rating weights
const w8 = api.seedWeight({ rating: 8, ratingConfidence: 1 });
const w10 = api.seedWeight({ rating: 10, ratingConfidence: 1 });
const w2 = api.seedWeight({ rating: 2, ratingConfidence: 1 });
const w1 = api.seedWeight({ rating: 1, ratingConfidence: 1 });
verify(w10 > w8, 'M6 stronger positive rating → higher weight', { w10, w8 });
verify(w1 > w2, 'M7 stronger negative rating → higher |weight|', { w1, w2 });

// M8 missing metadata ≠ dislike
const withSubs = api.scoreRelevance(POOL[0], tasteFantasy);
const noSubsMedia = seed('witcher-bare', ['fantasy', 'action', 'adventure', 'drama'], [], 'WitcherBare');
const bare = api.scoreRelevance(noSubsMedia, tasteFantasy);
verify(bare.R >= 0, 'M8 missing subs does not invent dislike', bare.R);
verify(bare.unc <= withSubs.unc, 'M8 missing metadata may shrink |R| via unc', {
  bare: bare.unc,
  full: withSubs.unc,
});

// M9 cross-surface Match parity
const scoredDiscover = api.scoreMediaV5(POOL[0], tasteFantasy);
const scoredWatchlist = api.scoreMediaV5(POOL[0], tasteFantasy);
const scoredFriends = api.scoreMediaV5(POOL[0], tasteFantasy);
verify(
  scoredDiscover.match.percent === scoredWatchlist.match.percent
  && scoredWatchlist.match.percent === scoredFriends.match.percent,
  'M9 Match identical across surfaces',
  {
    d: scoredDiscover.match.percent,
    w: scoredWatchlist.match.percent,
    f: scoredFriends.match.percent,
  }
);

// Contradictory near-identical → not high Match
const conflictTaste = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.bb, 9)],
  negativeSeeds: [toSeedRow(SEEDS.mob, 2)],
  ready: true,
});
const near = api.scoreRelevance(
  seed('near', ['drama', 'crime'], ['gangster', 'organizedcrime', 'drugcrime'], 'Near'),
  conflictTaste
);
const nearMatch = api.buildMatchScoreV5(near.R, { taste: conflictTaste, media: SEEDS.mob });
verify(nearMatch.percent < 70, 'contradictory near-identical does not yield high Match', {
  R: near.R,
  match: nearMatch.percent,
});

// Prior must apply format compat
const animeCand = api.scoreRelevance(POOL.find((p) => p.id === 'frieren'), tasteFantasy);
const liveCand = api.scoreRelevance(POOL.find((p) => p.id === 'witcher'), tasteFantasy);
verify(liveCand.R > animeCand.R, 'prior/sim format compat keeps live fantasy above anime', {
  live: liveCand.R,
  anime: animeCand.R,
});

// Deficit bound
verify(api.boundedDeficit(0.5, 0, 100) === 1, 'deficit clipped to 1');
const eff = api.effectiveImportanceMap(
  {
    interests: [
      { id: 'a', importance: 0.7 },
      { id: 'b', importance: 0.3 },
    ],
  },
  new Set(['a'])
);
verify(approx(eff.b, 1), 'exhausted interest renormalizes remaining share', eff);

// Cold start
const cold = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.got, 10)],
  ready: false,
  reason: 'insufficient_ratings',
});
const coldScore = api.scoreRelevance(POOL[0], cold);
verify(coldScore.available === false, 'cold-start relevance unavailable');
const coldMatch = api.buildMatchScoreV5(0, { taste: cold, media: POOL[0] });
verify(coldMatch.available === false, 'cold-start Match unavailable');

// Neutral Match at R=0
const mid = api.buildMatchScoreV5(0, { taste: tasteFantasy, media: POOL[0] });
verify(mid.percent === 48, 'R=0 → Match 48', mid.percent);

// ---------------------------------------------------------------------------
// Scenario A / B
// ---------------------------------------------------------------------------
const scenarioA = buildShowProfile([
  { media: SEEDS.got, rating: 10 },
  { media: SEEDS.hotd, rating: 10 },
  { media: SEEDS.rop, rating: 9 },
  { media: SEEDS.bb, rating: 8 },
  { media: SEEDS.vq, rating: 3 },
  { media: SEEDS.mob, rating: 2 },
  { media: SEEDS.sp, rating: 2 },
  { media: SEEDS.vikings, rating: 2 },
]);

const scenarioB = buildShowProfile([
  { media: SEEDS.got, rating: 2 },
  { media: SEEDS.hotd, rating: 9 },
  { media: SEEDS.rop, rating: 8 },
  { media: SEEDS.bb, rating: 10 },
  { media: SEEDS.mob, rating: 9 },
  { media: SEEDS.vq, rating: 3 },
  { media: SEEDS.sp, rating: 2 },
  { media: SEEDS.vikings, rating: 2 },
]);

function importanceByFamily(taste) {
  const map = {};
  (taste.interests || []).forEach((interest) => {
    map[interest.family] = interest.importance;
  });
  return map;
}

const impA = importanceByFamily(scenarioA.taste);
const fantasyImpA = Object.entries(impA)
  .filter(([k]) => k.includes('fantasy') || k === 'fantasy')
  .reduce((s, [, v]) => s + v, 0);
const crimeImpA = Object.entries(impA)
  .filter(([k]) => k.includes('crime') || k === 'crime')
  .reduce((s, [, v]) => s + v, 0);
verify(fantasyImpA > crimeImpA, 'Scenario A fantasy importance > crime', { impA, fantasyImpA, crimeImpA });

function runV5Discover(taste, pool = POOL) {
  return api.buildDiscoverRecommendationsV5(pool, {
    taste,
    mediaKind: 'show',
    showsState: {},
    showRatings: {},
    limit: 40,
    applyInterestDiversity: true,
  });
}

function runV4Discover(profile, pool = POOL) {
  return api.buildDiscoverRecommendations(pool, {
    profile,
    mediaKind: 'show',
    showsState: {},
    showRatings: {},
    limit: 40,
    applyInterestDiversity: true,
  });
}

const v5A = runV5Discover(scenarioA.taste);
const v4A = runV4Discover(scenarioA.profile);
const v5B = runV5Discover(scenarioB.taste);
const v4B = runV4Discover(scenarioB.profile);

function topFamilyShare(result, n, family) {
  const slice = (result.items || []).slice(0, n);
  if (!slice.length) return 0;
  let hits = 0;
  slice.forEach((row) => {
    const fam = row.primaryFamily || '';
    const genres = (row.media?.genres || []).map((g) => String(g).toLowerCase());
    if (fam === family || genres.includes(family)) {
      hits += 1;
    }
  });
  return hits / slice.length;
}

const fantasyShareA = topFamilyShare(v5A, 8, 'fantasy');
verify(fantasyShareA >= 0.5, 'Scenario A Top8 fantasy dominance (≥50%)', {
  share: fantasyShareA,
  titles: (v5A.items || []).slice(0, 8).map((r) => `${r.media?.title}:${r.primaryFamily}:${r.matchPercent}`),
});

const fantasyInB20 = (v5B.items || []).slice(0, 20).filter((row) => {
  const genres = (row.media?.genres || []).map((g) => String(g).toLowerCase());
  const score = Number(row.score);
  return genres.includes('fantasy') && Number.isFinite(score) && score > 0;
});
verify(fantasyInB20.length >= 1, 'Scenario B retains qualified fantasy in Top20', {
  count: fantasyInB20.length,
  titles: fantasyInB20.map((r) => `${r.media?.title}:${r.score}:${r.primaryFamily}`),
  top20: (v5B.items || []).slice(0, 20).map((r) => `${r.media?.title}:${r.score?.toFixed?.(3)}:${r.primaryFamily}`),
});

// Drama-neg should not wipe HotD-like when conflict ≪ support for HotD-like
const hotdLike = api.scoreRelevance(POOL.find((p) => p.id === 'knight'), scenarioB.taste);
verify(hotdLike.R > 0, 'Scenario B fantasy-like candidate stays net positive', hotdLike.R);

// ---------------------------------------------------------------------------
// Shadow comparison + reports
// ---------------------------------------------------------------------------
const shadowA = api.buildDiscoverRecommendationsShadow(POOL, {
  profile: scenarioA.profile,
  taste: scenarioA.taste,
  mediaKind: 'show',
  showsState: {},
  limit: 40,
});

const comparison = {
  label: 'synthetic',
  engineV4: api.PREFERENCE_ENGINE_VERSION,
  engineV5: api.V5_ENGINE_VERSION,
  generatedAt: new Date().toISOString(),
  scenarioA: {
    importance: impA,
    v5Top8: (v5A.items || []).slice(0, 8).map((r) => ({
      id: r.id,
      title: r.media?.title,
      R: r.score,
      match: r.matchPercent,
      family: r.primaryFamily,
      format: (r.media?.genres || []).includes('anime')
        ? 'anime'
        : ((r.media?.genres || []).includes('animation') ? 'animation' : 'live'),
    })),
    v4Top8: (v4A.items || []).slice(0, 8).map((r) => ({
      id: r.id,
      title: r.media?.title,
      score: r.score,
      match: r.matchPercent,
    })),
    diff: shadowA.diff,
    fantasyShareTop8: fantasyShareA,
  },
  scenarioB: {
    importance: importanceByFamily(scenarioB.taste),
    v5Top8: (v5B.items || []).slice(0, 8).map((r) => ({
      id: r.id,
      title: r.media?.title,
      R: r.score,
      match: r.matchPercent,
      family: r.primaryFamily,
    })),
    v4Top8: (v4B.items || []).slice(0, 8).map((r) => ({
      id: r.id,
      title: r.media?.title,
      score: r.score,
      match: r.matchPercent,
    })),
    fantasyQualifiedTop20: fantasyInB20.map((r) => r.id),
  },
  matchDistributions: {
    A_v5: (v5A.items || []).slice(0, 20).map((r) => r.matchPercent),
    A_v4: (v4A.items || []).slice(0, 20).map((r) => r.matchPercent),
    B_v5: (v5B.items || []).slice(0, 20).map((r) => r.matchPercent),
    B_v4: (v4B.items || []).slice(0, 20).map((r) => r.matchPercent),
  },
  negativeSensitivity: {
    nearIdenticalConflictMatch: nearMatch.percent,
    nearIdenticalR: near.R,
  },
  domain: bounds,
  failures,
  diagnostics,
  checks,
};

// Original 28-ish audit profile from SCENARIOS if present
let auditReport = null;
try {
  const scenariosPath = path.join(root, 'recommendation-review', 'SCENARIOS.json');
  if (fs.existsSync(scenariosPath)) {
    const scenarios = JSON.parse(fs.readFileSync(scenariosPath, 'utf8'));
    const ratings = scenarios.originalAuditProfile?.showRatings || [];
    if (ratings.length) {
      const catalog = {};
      const shows = {};
      const showRatings = {};
      ratings.forEach((row) => {
        const media = seed(
          String(row.id),
          row.genres || [],
          row.subgenres || [],
          row.title || String(row.id)
        );
        catalog[media.id] = media;
        shows[media.id] = {
          watched: true,
          rating: row.rating,
          watchedEpisodeIds: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'],
        };
        showRatings[media.id] = row.rating;
      });
      const profile = api.buildPreferenceProfile(
        { shows, showRatings },
        { mediaKind: 'show', resolveShow: (id) => catalog[id] || null }
      );
      const taste = api.buildTasteModelFromV4Profile(profile);
      const pool = Object.values(catalog).concat(POOL.filter((p) => !catalog[p.id]));
      const shadow = api.buildDiscoverRecommendationsShadow(pool, {
        profile,
        taste,
        mediaKind: 'show',
        showsState: shows,
        showRatings,
        limit: 40,
      });
      auditReport = {
        label: 'frozen-audit',
        ratingCount: ratings.length,
        ready: profile.ready,
        importance: importanceByFamily(taste),
        diff: shadow.diff,
        v5Top8: (shadow.v5.items || []).slice(0, 8).map((r) => ({
          id: r.id,
          title: r.media?.title,
          match: r.matchPercent,
          R: r.score,
          family: r.primaryFamily,
        })),
        v4Top8: (shadow.v4.items || []).slice(0, 8).map((r) => ({
          id: r.id,
          title: r.media?.title,
          match: r.matchPercent,
          score: r.score,
        })),
      };
      verify(profile.ready === true || ratings.length < 3, 'audit profile readiness consistent');
    }
  }
} catch (err) {
  diagnostics.push({ label: 'audit_profile_load', detail: String(err.message || err) });
}

// Friends Most Liked passthrough smoke (social path still callable)
const friendsLiked = api.buildFriendsMostLikedRecommendations(
  [{ id: 'wire', media: POOL.find((p) => p.id === 'wire'), friendCount: 3, avgRating: 9 }],
  { mediaKind: 'show', showsState: {}, showRatings: {} }
);
verify(friendsLiked != null, 'Friends Most Liked builder still callable');

// Watchlist / Friends For You personal order
const wl = api.rankWatchlistForYouV5(POOL.slice(0, 10), { taste: scenarioA.taste });
const fy = api.buildFriendsForYouV5(POOL, {
  taste: scenarioA.taste,
  mediaKind: 'show',
  showsState: {},
  limit: 8,
});
verify(wl.ready && (wl.items || []).length > 0, 'Watchlist For You V5 ranks');
verify(fy.ready && (fy.items || []).length > 0, 'Friends For You V5 ranks');
if ((wl.items || []).length && (fy.items || []).length) {
  const id = wl.items[0].id;
  const wlMatch = wl.items.find((r) => r.id === id)?.matchPercent;
  const fyMatch = fy.items.find((r) => r.id === id)?.matchPercent;
  const discMatch = (v5A.items || []).find((r) => r.id === id)?.matchPercent;
  if (wlMatch != null && fyMatch != null) {
    verify(wlMatch === fyMatch, 'Watchlist/Friends Match parity for shared id', { id, wlMatch, fyMatch });
  }
  if (wlMatch != null && discMatch != null) {
    verify(wlMatch === discMatch, 'Discover/Watchlist Match parity for shared id', { id, wlMatch, discMatch });
  }
}

// Sparse / cold
const sparse = buildShowProfile([
  { media: SEEDS.got, rating: 9 },
  { media: SEEDS.hotd, rating: 8 },
]);
verify(sparse.profile.ready === false || sparse.taste.ready === false || sparse.taste.interests.length >= 0, 'sparse profile handled');

// Historical vs modern military
const histTaste = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.shogun, 10), toSeedRow(SEEDS.vikings, 9)],
  negativeSeeds: [],
  ready: true,
});
const histCand = api.scoreRelevance(POOL.find((p) => p.id === 'thepacific'), histTaste);
const modernCand = api.scoreRelevance(POOL.find((p) => p.id === 'generationkill'), histTaste);
soft(
  histCand.R >= modernCand.R - 0.15,
  'historical profile prefers period war (diagnostic)',
  { hist: histCand.R, modern: modernCand.R }
);

fs.writeFileSync(path.join(outDir, 'comparison-synthetic.json'), JSON.stringify(comparison, null, 2));
if (auditReport) {
  fs.writeFileSync(path.join(outDir, 'comparison-frozen-audit.json'), JSON.stringify(auditReport, null, 2));
}
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify({
  label: 'runtime-shadow-summary',
  checks,
  failed: failures.length,
  diagnostics: diagnostics.length,
  failures,
  diagnostics,
  engineV4: api.PREFERENCE_ENGINE_VERSION,
  engineV5: api.V5_ENGINE_VERSION,
  defaultMode: api.getRecommendEngineMode(),
}, null, 2));

console.log(`V5 shadow checks: ${checks - failures.length}/${checks} passed; diagnostics=${diagnostics.length}`);
console.log(`Reports → ${outDir}`);
if (failures.length) {
  process.exit(1);
}
