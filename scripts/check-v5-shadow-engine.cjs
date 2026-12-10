/**
 * V5.0.2 release validation.
 * Labels: synthetic | frozen-audit-replay | runtime-unavailable
 * Validates local association, qualified rail, full See All and V5 default.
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
  V5_QUALITY_GAP,
  V5_QUALITY_SLACK,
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
  priorOverlap,
  interestCompat,
  relevanceDomainBounds,
  buildMatchScoreV5,
  presentDiscoverRanking,
  presentPersonalRelevanceOrder,
  effectiveImportanceMap,
  boundedDeficit,
  qualifiedDiscoverRows,
  buildDiscoverRecommendations,
  buildDiscoverRecommendationsV5,
  buildDiscoverRecommendationsShadow,
  diffDiscoverResults,
  rankWatchlistForYouV5,
  buildFriendsForYouV5,
  scoreMediaV5,
  buildFriendsMostLikedRecommendations,
  rankFriendsMostLiked,
  aggregateFriendsLikedMedia,
  resolveContributingFriendCount,
  computeImportance,
  WATCHLIST_SORT_FOR_YOU,
  diversifyDiscoverRanking,
  buildMatchScoreFromTotal,
  discoverStrongTasteFamilies,
  distinctiveTasteFamily,
  getRecommendEngineMode,
  RECOMMEND_ENGINE_V4,
  RECOMMEND_ENGINE_V5,
  V5_PRESENTATION_MATCH_GAP,
  V5_PRESENTATION_DEEP_MATCH_GAP,
  V5_HISTORY_MAX_SEED_WEIGHT,
  presentationMatchGap,
  formatReasonV5,
  recommendationReasonV5,
  buildFriendsForYouRecommendations,
};`)();

// ---------------------------------------------------------------------------
// Assertion accounting — soft diagnostics never count as hard passes
// ---------------------------------------------------------------------------
const hardPasses = [];
const hardFailures = [];
const diagnostics = [];
const scenarioMatrix = [];

function hard(ok, label, detail) {
  const row = { label, detail, assertType: 'HARD' };
  if (ok) {
    hardPasses.push(row);
  } else {
    hardFailures.push(row);
    console.error(`FAIL ${label}:`, detail === undefined ? '' : detail);
  }
}

function diag(ok, label, detail) {
  const row = {
    label,
    detail,
    assertType: 'ASSERT_ABSOLUTE_DIAGNOSTIC',
    ok: Boolean(ok),
  };
  diagnostics.push(row);
  if (!ok) {
    console.warn(`DIAG ${label}:`, detail === undefined ? '' : detail);
  }
}

function approx(a, b, eps = 1e-4) {
  return Math.abs(Number(a) - Number(b)) <= eps;
}

function recordScenario(id, status, detail) {
  scenarioMatrix.push({ id, status, detail });
}

// ---------------------------------------------------------------------------
// Media / profile helpers
// ---------------------------------------------------------------------------
function seed(id, genres, subgenres = [], title = id, overview = '') {
  return {
    id,
    title,
    genres,
    subgenres,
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

function formatOf(media) {
  const features = api.buildMediaFeatures(media);
  return features.format || 'unknown';
}

function productionFamily(row) {
  if (row?.engineVersion === api.V5_ENGINE_VERSION || Object.prototype.hasOwnProperty.call(row || {}, 'primaryFamily')) {
    return row.primaryFamily || null;
  }
  const genres = row?.media?.genres || row?.genres || [];
  return api.distinctiveTasteFamily(genres) || null;
}

function sliceStats(items, n) {
  const slice = (items || []).slice(0, n);
  const family = {};
  const format = {};
  const matches = [];
  let streak = 1;
  let bestStreak = slice.length ? 1 : 0;
  slice.forEach((row, i) => {
    const fam = productionFamily(row) || 'unknown';
    const fmt = formatOf(row.media || row);
    family[fam] = (family[fam] || 0) + 1;
    format[fmt] = (format[fmt] || 0) + 1;
    if (Number.isFinite(row.matchPercent)) {
      matches.push(row.matchPercent);
    }
    if (i > 0) {
      const prev = productionFamily(slice[i - 1]) || 'unknown';
      if (fam === prev) {
        streak += 1;
        bestStreak = Math.max(bestStreak, streak);
      } else {
        streak = 1;
      }
    }
  });
  return {
    n: slice.length,
    family,
    format,
    match: matches.length
      ? { min: Math.min(...matches), max: Math.max(...matches), mean: matches.reduce((a, b) => a + b, 0) / matches.length }
      : null,
    streak: bestStreak,
    titles: slice.map((row, i) => ({
      rank: i + 1,
      id: row.id,
      title: (row.media || row).title || row.id,
      family: productionFamily(row),
      format: formatOf(row.media || row),
      score: row.score,
      match: row.matchPercent,
    })),
  };
}

function buildTrackingFromEntries(entries, mediaKind, { frozen = false } = {}) {
  const catalog = {};
  const shows = {};
  const movies = {};
  const showRatings = {};
  entries.forEach(({ media, rating, entry }) => {
    if (!media?.id) {
      return;
    }
    catalog[media.id] = media;
    if (mediaKind === 'movie') {
      movies[media.id] = {
        watched: Boolean(entry?.watched),
        saved: Boolean(entry?.saved),
        rating: rating == null ? entry?.rating : rating,
      };
    } else {
      shows[media.id] = {
        watched: Boolean(entry?.watched),
        saved: Boolean(entry?.saved),
        intent: entry?.intent || (rating != null ? 'watching' : null),
        rating: rating == null ? entry?.rating : rating,
        watchedEpisodeIds: Array.isArray(entry?.watchedEpisodeIds)
          ? entry.watchedEpisodeIds
          : (Number(entry?.watchedEpisodeCount) > 0
            ? Array.from({ length: Number(entry.watchedEpisodeCount) }, (_, i) => `count-only-${i + 1}`)
            : (!frozen && rating != null ? ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'] : [])),
      };
      if (rating != null) {
        showRatings[media.id] = rating;
      } else if (entry?.rating != null) {
        showRatings[media.id] = entry.rating;
      }
    }
  });
  return { catalog, shows, movies, showRatings };
}

function buildProfileBundle(entries, mediaKind = 'show', opts = {}) {
  const tracking = buildTrackingFromEntries(entries, mediaKind, opts);
  const state = mediaKind === 'movie'
    ? { movies: tracking.movies }
    : { shows: tracking.shows, showRatings: tracking.showRatings };
  const profile = api.buildPreferenceProfile(state, {
    mediaKind,
    resolveShow: (id) => tracking.catalog[id] || null,
    resolveMovie: (id) => tracking.catalog[id] || null,
  });
  const taste = api.buildTasteModelFromV4Profile(profile);
  return { profile, taste, tracking, mediaKind };
}

function candidateMediaFromAudit(row) {
  return {
    id: row.id,
    title: row.title,
    year: row.year,
    genres: row.genres || [],
    subgenres: row.subgenres || [],
    overview: row.overview || row.synopsis || '',
    discoverSources: row.discoverSources || null,
    relatedSeedIds: row.relatedSeedIds || [],
  };
}

function loadFrozenAudit(mediaKind) {
  const file = path.join(
    root,
    'audit-results',
    mediaKind === 'movie' ? 'recommendation-audit-movies.json' : 'recommendation-audit-shows.json'
  );
  if (!fs.existsSync(file)) {
    return {
      available: false,
      reason: 'audit_file_missing',
      path: file,
    };
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const ratings = Array.isArray(raw?.inputs?.ratings) ? raw.inputs.ratings : [];
  const candidates = Array.isArray(raw?.scoring?.candidates) ? raw.scoring.candidates : [];
  const byId = new Map();
  (raw?.retrieval?.pages || []).forEach((page) => {
    (page.items || []).forEach((row) => {
      if (!row?.id) return;
      const previous = byId.get(row.id);
      const media = previous || candidateMediaFromAudit(row);
      media.discoverSources = [...new Set([...(media.discoverSources || []), page.source].filter(Boolean))];
      media.relatedSeedIds = [...new Set([...(media.relatedSeedIds || []), page.seedId].filter(Boolean))];
      byId.set(row.id, media);
    });
  });
  candidates.filter((row) => row?.id && row.inPool !== false).forEach((row) => {
    const previous = byId.get(row.id);
    byId.set(row.id, { ...previous, ...candidateMediaFromAudit(row),
      discoverSources: row.discoverSources || previous?.discoverSources || [],
      relatedSeedIds: row.relatedSeedIds || previous?.relatedSeedIds || [],
    });
  });
  const ratedEntries = ratings.filter((row) => row && row.id).map((row) => ({
    media: candidateMediaFromAudit(row),
    rating: row.rating == null ? null : Number(row.rating),
    entry: row,
  }));
  const knownTracking = new Set(ratedEntries.map((r) => r.media.id));
  const unknownExcludedIds = new Set((raw?.retrieval?.excludedSample || [])
    .map((r) => r.id).filter((id) => id && !knownTracking.has(id)));
  const pool = [...byId.values()].filter((r) => !unknownExcludedIds.has(r.id));
  const unavailable = {
    episodeProgressFull: !ratings.some((r) => Array.isArray(r.watchedEpisodeIds)),
    runtimeDeviceState: true,
    overview: !pool.some((r) => Boolean(r.overview)),
    excludedWithoutTrackingDetails: unknownExcludedIds.size,
    note: 'Frozen retrieval pages + exported tracking; known excluded IDs without state omitted. Episode counts are count-only placeholders, no season metadata; no synthetic overviews. Not runtime parity.',
  };
  return {
    available: true,
    label: 'frozen-audit-replay',
    path: file,
    generatedAt: raw.generatedAt || null,
    mediaKind,
    ratings,
    ratedEntries,
    pool,
    unavailable,
    raw,
  };
}

function applyRatingOverrides(baseEntries, overridesById, catalogExtra = {}) {
  const byId = new Map();
  baseEntries.forEach((row) => {
    byId.set(String(row.media.id), {
      media: { ...row.media, ...(catalogExtra[row.media.id] || {}) },
      rating: row.rating,
      entry: row.entry || {},
    });
  });
  Object.entries(overridesById || {}).forEach(([id, rating]) => {
    const key = String(id);
    if (byId.has(key)) {
      byId.get(key).rating = rating;
      return;
    }
    const media = catalogExtra[key];
    if (media) {
      byId.set(key, {
        media,
        rating,
        entry: { intent: 'watching', watched: false },
      });
    }
  });
  return [...byId.values()];
}

function runV5Discover(taste, pool, {
  mediaKind = 'show',
  tracking = null,
  limit = 40,
  applyInterestDiversity = true,
  includeTail = false,
} = {}) {
  return api.buildDiscoverRecommendationsV5(pool, {
    taste,
    mediaKind,
    showsState: tracking?.shows || {},
    moviesState: tracking?.movies || {},
    showRatings: tracking?.showRatings || {},
    resolveShow: (id) => tracking?.catalog?.[id] || pool.find((p) => p.id === id) || null,
    limit,
    applyInterestDiversity,
    includeTail,
  });
}

function runV4Discover(profile, pool, {
  mediaKind = 'show',
  tracking = null,
  limit = 40,
  applyInterestDiversity = true,
} = {}) {
  return api.buildDiscoverRecommendations(pool, {
    profile,
    mediaKind,
    showsState: tracking?.shows || {},
    moviesState: tracking?.movies || {},
    showRatings: tracking?.showRatings || {},
    resolveShow: (id) => tracking?.catalog?.[id] || pool.find((p) => p.id === id) || null,
    relatedNeighborIds: pool.filter((p) => (p.relatedSeedIds || []).length).map((p) => p.id),
    limit,
    applyInterestDiversity,
  });
}

function scorePoolDetailed(pool, taste) {
  return (pool || []).map((media) => {
    const features = api.buildMediaFeatures(media, { id: media.id });
    const relevance = api.scoreRelevance(media, taste, { features });
    const match = api.buildMatchScoreV5(relevance.R, { taste, media, features });
    return {
      id: media.id,
      media,
      features,
      R: relevance.R,
      score: relevance.R,
      relevance,
      match,
      matchPercent: match.available ? match.percent : null,
      hasEvidence: (relevance.active || []).length > 0 || relevance.globalConflict > 0,
      unc: relevance.unc,
      primaryInterestId: relevance.primaryInterestId,
      primaryFamily: relevance.primaryFamily,
    };
  }).sort((a, b) => {
    if (b.R !== a.R) return b.R - a.R;
    return String(a.id).localeCompare(String(b.id));
  });
}

function qualifiedRows(scored) {
  return api.qualifiedDiscoverRows(scored);
}

function assertFullRanking(label, scored, result) {
  const expected = api.presentPersonalRelevanceOrder(scored).filter((r) => Number.isFinite(r.matchPercent));
  const expectedById = new Map(expected.map((r) => [r.id, r]));
  const remaining = new Set(expectedById.keys());
  const qualified = new Set(qualifiedRows(expected).map((r) => r.id));
  let validOrder = true;
  let immutable = true;
  let noWeakPromotion = true;
  for (const row of result.items || []) {
    const original = expectedById.get(row.id);
    const leader = expected.find((r) => remaining.has(r.id));
    if (!original || !remaining.has(row.id) || !leader) { validOrder = false; break; }
    if (row.matchPercent < leader.matchPercent - api.presentationMatchGap(expected.length - remaining.size)) validOrder = false;
    if (!qualified.has(row.id) && row.id !== leader.id) noWeakPromotion = false;
    if (row.matchPercent !== original.matchPercent || !approx(row.score, original.R, 1e-10)) immutable = false;
    remaining.delete(row.id);
  }
  hard(remaining.size === 0 && result.total === expected.length && result.items.length === expected.length, `${label}: full See All retains every matchable unique candidate`, { expected: expected.length, actual: result.items.length, remaining: remaining.size });
  hard(validOrder, `${label}: no promotion beyond position-dependent Match bound`);
  hard(noWeakPromotion, `${label}: non-qualified candidates appear only as raw leader`);
  hard(immutable, `${label}: presentation never alters Match or relevance`);
}

function importanceByFamily(taste) {
  const map = {};
  (taste?.interests || []).forEach((interest) => {
    map[interest.family] = interest.importance;
  });
  return map;
}

function familyShare(items, n, family) {
  const slice = (items || []).slice(0, n);
  if (!slice.length) return 0;
  let hits = 0;
  slice.forEach((row) => {
    if (productionFamily(row) === family) hits += 1;
  });
  return hits / slice.length;
}

function animatedCount(items, n) {
  return (items || []).slice(0, n).filter((row) => {
    const fmt = formatOf(row.media || row);
    return fmt === 'anime' || fmt === 'animation';
  }).length;
}

function liveCount(items, n) {
  return (items || []).slice(0, n).filter((row) => formatOf(row.media || row) === 'live').length;
}

/**
 * Supply-aware format regression + stage trace.
 * No hard anime quota — fails only when stronger qualified live-action exists
 * but Top8 is majority animated.
 */
function analyzeFormatRegression(label, taste, pool, v5Result, v4Result) {
  const scored = scorePoolDetailed(pool, taste);
  const qualified = qualifiedRows(scored);
  const qualifiedLiveFantasy = qualified.filter((row) => (
    formatOf(row.media) === 'live'
    && productionFamily(row) === 'fantasy'
  ));
  const qualifiedAnimatedFantasy = qualified.filter((row) => {
    const fmt = formatOf(row.media);
    return (fmt === 'anime' || fmt === 'animation') && productionFamily(row) === 'fantasy';
  });

  const v5Top8 = (v5Result.items || []).slice(0, 8);
  const v4Top8 = (v4Result?.items || []).slice(0, 8);
  const v5Animated = animatedCount(v5Top8, 8);
  const v4Animated = animatedCount(v4Top8, 8);
  const v5Live = liveCount(v5Top8, 8);

  const traces = v5Top8.filter((row) => {
    const fmt = formatOf(row.media || row);
    return fmt === 'anime' || fmt === 'animation';
  }).map((row) => {
    const media = row.media || row;
    const features = api.buildMediaFeatures(media, { id: media.id });
    const relevance = api.scoreRelevance(media, taste, { features });
    const interest = (taste.interests || []).find((i) => i.id === relevance.primaryInterestId)
      || (taste.interests || [])[0];
    const seed0 = interest?.positiveSeeds?.[0];
    const thematic = seed0 ? api.thematicSimilarity(features, seed0.features || seed0) : null;
    const compat = seed0 ? api.compatibility(features, seed0.features || seed0) : null;
    const formatC = seed0 ? api.formatCompat(features, seed0.features || seed0) : null;
    const prior = interest ? api.priorPos(features, interest) : null;
    const scoredRow = scored.find((s) => s.id === media.id);
    const quality = Boolean(scoredRow && qualified.some((r) => r.id === scoredRow.id));
    return {
      id: media.id,
      title: media.title,
      format: features.format,
      thematic,
      formatCompat: formatC,
      compat,
      prior,
      R: relevance.R,
      primaryFamily: relevance.primaryFamily,
      activeInterests: (relevance.active || []).map((a) => a.family),
      quality,
      parts: relevance.parts,
    };
  });

  // Stronger qualified live means max live fantasy R strictly above max animated fantasy R
  // and at least as many qualified live fantasy seats as animated in Top8 excess.
  const bestLiveR = qualifiedLiveFantasy.reduce((m, r) => Math.max(m, r.R), -Infinity);
  const bestAnimR = qualifiedAnimatedFantasy.reduce((m, r) => Math.max(m, r.R), -Infinity);
  const strongerLiveExists = Number.isFinite(bestLiveR)
    && (
      !Number.isFinite(bestAnimR)
      || bestLiveR > bestAnimR + 1e-6
    )
    && qualifiedLiveFantasy.length >= 2;

  // Detect excessive animated seats when stronger qualified live-action exists.
  // No hard anime quota: trip only with supply evidence (qualified live ≥2 and
  // best live R above best animated R) plus ≥4 animated titles in Top8.
  const animatedWeakerThanBestLive = traces.filter((t) => (
    Number.isFinite(t.R) && Number.isFinite(bestLiveR) && t.R < bestLiveR - 1e-6
  )).length;
  const excessive = strongerLiveExists
    && v5Animated >= 4
    && animatedWeakerThanBestLive >= 2;

  // Identify earliest failing stage (trace only — scoring unchanged).
  let stage = null;
  if (excessive) {
    const nonQualityAnimated = traces.filter((t) => t.quality === false);
    if (nonQualityAnimated.length >= 2) {
      stage = 'presentation_tail_appends_non_quality_animated';
    } else if (traces.some((t) => t.thematic > 0.55 && t.formatCompat < 0.8)) {
      stage = 'thematic_high_despite_format_mismatch';
    } else if (traces.some((t) => (t.prior || 0) >= 0.2 && t.formatCompat < 0.8)) {
      stage = 'prior_partial_after_format_compat';
    } else if (traces.some((t) => t.quality) && qualifiedLiveFantasy.some((r) => r.R > (traces[0]?.R || 0))) {
      stage = 'presentation_utility_preferring_animated_over_stronger_live';
    } else if (traces.every((t) => t.quality)) {
      stage = 'quality_predicate_admits_animated_with_competitive_R';
    } else {
      stage = 'interest_membership_or_scoring';
    }
  }

  const report = {
    label,
    v5AnimatedTop8: v5Animated,
    v4AnimatedTop8: v4Animated,
    v5LiveTop8: v5Live,
    qualifiedLiveFantasy: qualifiedLiveFantasy.length,
    qualifiedAnimatedFantasy: qualifiedAnimatedFantasy.length,
    bestLiveR: Number.isFinite(bestLiveR) ? bestLiveR : null,
    bestAnimR: Number.isFinite(bestAnimR) ? bestAnimR : null,
    strongerLiveExists,
    excessive,
    stage,
    traces,
  };

  hard(
    !excessive,
    `${label}: supply-aware animated regression`,
    report
  );
  return report;
}

// ---------------------------------------------------------------------------
// Synthetic seeds / pool
// ---------------------------------------------------------------------------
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
  aot: seed('aot', ['anime', 'action', 'drama', 'fantasy'], ['darkfantasy', 'military'], 'AoT'),
  frieren: seed('frieren', ['anime', 'adventure', 'drama', 'fantasy'], ['magic', 'swordandsorcery', 'epic'], 'Frieren'),
  dune: seed('dune', ['sciencefiction', 'adventure', 'drama'], ['epic', 'space'], 'Dune'),
  inception: seed('inception', ['sciencefiction', 'action', 'thriller'], ['mindbender', 'heist'], 'Inception'),
  godfather: seed('godfather', ['crime', 'drama'], ['gangster', 'organizedcrime'], 'Godfather'),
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
  seed('shogun-cand', ['drama', 'history', 'war', 'adventure'], ['historicaldrama', 'perioddrama'], 'ShogunCand'),
];

const SCENARIO_A_ENTRIES = [
  { media: SEEDS.got, rating: 10 },
  { media: SEEDS.hotd, rating: 10 },
  { media: SEEDS.rop, rating: 9 },
  { media: SEEDS.bb, rating: 8 },
  { media: SEEDS.vq, rating: 3 },
  { media: SEEDS.mob, rating: 2 },
  { media: SEEDS.sp, rating: 2 },
  { media: SEEDS.vikings, rating: 2 },
];

// Correct Scenario B: HotD=10, RoP=9, MobLand=10 (SCENARIOS.json)
const SCENARIO_B_ENTRIES = [
  { media: SEEDS.got, rating: 2 },
  { media: SEEDS.hotd, rating: 10 },
  { media: SEEDS.rop, rating: 9 },
  { media: SEEDS.bb, rating: 10 },
  { media: SEEDS.mob, rating: 10 },
  { media: SEEDS.vq, rating: 3 },
  { media: SEEDS.sp, rating: 2 },
  { media: SEEDS.vikings, rating: 2 },
];

// ===========================================================================
// HARD: engine defaults + domain
// ===========================================================================
hard(api.PREFERENCE_ENGINE_VERSION === 4.9, 'legacy comparator engine still 4.9');
hard(api.V5_ENGINE_VERSION === '5.0.2', 'v5 engine version 5.0.2');
hard(api.getRecommendEngineMode() === api.RECOMMEND_ENGINE_V5, 'default recommend engine v5');

const bounds = api.relevanceDomainBounds();
hard(bounds.reachableMax === 2.5, 'reachable max 2.5');
hard(bounds.lowerBound === -2.5, 'clipped lower bound -2.5');
hard(approx(api.interestCore({ prior: 0, support: 0, conflict: 1 }), bounds.coreMin), 'analytic negative core minimum');
hard(bounds.R_SCALE === 2.5, 'R_SCALE maps core→Match domain');
hard(api.interestCore({ prior: 1, support: 1, conflict: 0 }) <= 1 + 1e-9, 'core max ≤ 1');
hard(approx(1 * api.V5_R_SCALE, 2.5), 'analytic max R = 2.5');

const fantasyPos = [toSeedRow(SEEDS.got, 10), toSeedRow(SEEDS.hotd, 10), toSeedRow(SEEDS.rop, 9)];
const tasteFantasy = api.buildTasteModelFromSeeds({
  positiveSeeds: fantasyPos,
  negativeSeeds: [],
  mediaKind: 'show',
  ready: true,
});
const witcher = api.scoreRelevance(POOL[0], tasteFantasy);
hard(witcher.R > 1.0, 'E1-like strong positive reaches >1.0 via R_SCALE', witcher.R);
hard(witcher.R <= 2.5, 'R clipped to R_MAX', witcher.R);

// M1 — must be exactly ~0
const comedyOnly = seed('office-only', ['comedy'], ['sitcom'], 'OfficeOnly');
const zero = api.scoreRelevance(comedyOnly, tasteFantasy);
hard(approx(zero.R, 0), 'M1 zero evidence → R=0', { R: zero.R, active: zero.active.length });
hard(approx(api.interestCore({ prior: 0, support: 0, conflict: 0 }), 0), 'M10 raw 0 → core 0');
hard(api.interestCore({ prior: 0, support: 0, conflict: 0.5 }) < 0, 'M10 negative core allowed');

// M2 — negative-only must produce R < 0
const tasteGlobalNegOnly = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.got, 10)],
  negativeSeeds: [toSeedRow(seed('romcom', ['comedy', 'romance'], ['romcom'], 'RomCom'), 1)],
  ready: true,
});
const romcomCand = api.scoreRelevance(
  seed('romcom2', ['comedy', 'romance'], ['romcom'], 'RomCom2'),
  tasteGlobalNegOnly
);
hard(romcomCand.R < 0, 'M2 negative-only/global evidence → R<0', {
  R: romcomCand.R,
  globalConflict: romcomCand.globalConflict,
});

// M3
const liveFantasy = api.buildMediaFeatures(SEEDS.got);
const animeUnrelated = api.buildMediaFeatures(seed('slice', ['anime', 'comedy'], ['school', 'sliceoflife'], 'Slice'));
hard(api.thematicSimilarity(liveFantasy, animeUnrelated) < 0.15, 'M3 low thematic', api.thematicSimilarity(liveFantasy, animeUnrelated));
hard(api.sim(liveFantasy, animeUnrelated) < 0.15, 'M3 sim low', api.sim(liveFantasy, animeUnrelated));
hard(
  api.sim(api.buildMediaFeatures(seed('a', ['drama'], [], 'A')), api.buildMediaFeatures(seed('b', ['comedy'], [], 'B'))) < 0.2,
  'M3 same live format without thematic overlap stays low'
);

// M4 — equality within numerical tolerance when added interest has zero evidence
// on the candidate (comedy seeds vs fantasy live candidate → not Active).
const rBefore = api.scoreRelevance(POOL[0], tasteFantasy).R;
const tastePlusUnrelated = api.buildTasteModelFromSeeds({
  positiveSeeds: [
    ...fantasyPos,
    toSeedRow(seed('office-seed', ['comedy'], ['sitcom', 'mockumentary'], 'OfficeSeed'), 9),
  ],
  negativeSeeds: [],
  ready: true,
});
const scoredUnrelated = api.scoreRelevance(POOL[0], tastePlusUnrelated);
const rAfter = scoredUnrelated.R;
const comedyActive = (scoredUnrelated.active || []).some((row) => row.family === 'comedy');
hard(!comedyActive, 'M4 unrelated comedy interest not in Active for fantasy candidate', {
  active: (scoredUnrelated.active || []).map((a) => a.family),
});
hard(approx(rAfter, rBefore, 1e-6), 'M4 unrelated interest leaves R unchanged', { rBefore, rAfter });

// M5
const interests = [
  { eligible: true, strength: 0.8, confidence: 1, mass: 0, importance: 0 },
  { eligible: true, strength: 0, confidence: 1, mass: 0, importance: 0 },
];
api.computeImportance(interests);
hard(interests[1].importance === 0, 'M5 zero strength → zero importance');
hard(interests[0].importance === 1, 'M5 sole positive mass gets full share');

// M6 — stronger positive rating → higher support AND R
const tastePos8 = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.got, 8)],
  negativeSeeds: [],
  ready: true,
});
const tastePos10 = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.got, 10)],
  negativeSeeds: [],
  ready: true,
});
const s8 = api.scoreRelevance(POOL[0], tastePos8);
const s10 = api.scoreRelevance(POOL[0], tastePos10);
const support8 = Math.max(0, ...(s8.parts || []).map((p) => p.support));
const support10 = Math.max(0, ...(s10.parts || []).map((p) => p.support));
hard(support10 > support8, 'M6 stronger positive → higher support', { support8, support10 });
hard(s10.R > s8.R, 'M6 stronger positive → higher R', { R8: s8.R, R10: s10.R });
const exactPositive = api.scoreRelevance({ ...SEEDS.got, id: 'exact-positive' }, tastePos10);
hard(approx(exactPositive.R, 2.5), 'actual exact positive can reach R=2.5', exactPositive.R);
const exactGlobalNegative = api.scoreRelevance({ ...seed('romcom', ['comedy', 'romance'], ['romcom'], 'RomCom'), id: 'exact-negative' }, tasteGlobalNegOnly);
hard(approx(exactGlobalNegative.R, bounds.negativeOnlyGlobalMin), 'actual exact global negative reaches its analytic bound', exactGlobalNegative.R);

// M7 — stronger negative → higher conflict AND lower R
const tasteNeg2 = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.bb, 9)],
  negativeSeeds: [toSeedRow(SEEDS.mob, 3)],
  ready: true,
});
const tasteNeg1 = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.bb, 9)],
  negativeSeeds: [toSeedRow(SEEDS.mob, 1)],
  ready: true,
});
const mobLike = seed('moblike', ['drama', 'crime'], ['gangster', 'organizedcrime'], 'MobLike');
const n2 = api.scoreRelevance(mobLike, tasteNeg2);
const n1 = api.scoreRelevance(mobLike, tasteNeg1);
const conflict2 = Math.max(0, ...(n2.parts || []).map((p) => p.conflict), n2.globalConflict || 0);
const conflict1 = Math.max(0, ...(n1.parts || []).map((p) => p.conflict), n1.globalConflict || 0);
hard(conflict1 >= conflict2, 'M7 stronger negative → higher conflict', { conflict1, conflict2 });
hard(n1.R <= n2.R, 'M7 stronger negative → lower or equal R', { R1: n1.R, R2: n2.R });

// M8
const withSubs = api.scoreRelevance(POOL[0], tasteFantasy);
const bare = api.scoreRelevance(
  seed('witcher-bare', ['fantasy', 'action', 'adventure', 'drama'], [], 'WitcherBare'),
  tasteFantasy
);
hard(bare.R >= 0, 'M8 missing subs does not invent dislike', bare.R);
hard(bare.unc <= withSubs.unc, 'M8 missing metadata may shrink |R| via unc', { bare: bare.unc, full: withSubs.unc });

// M9 — actual surface adapters
const scenarioASynthetic = buildProfileBundle(SCENARIO_A_ENTRIES, 'show');
const mediaForParity = POOL[0];
const discoverSurface = runV5Discover(scenarioASynthetic.taste, [mediaForParity], {
  tracking: scenarioASynthetic.tracking,
  limit: 1,
  applyInterestDiversity: true,
});
const watchlistSurface = api.rankWatchlistForYouV5([mediaForParity], {
  taste: scenarioASynthetic.taste,
  limit: 1,
});
const friendsSurface = api.buildFriendsForYouV5([mediaForParity], {
  taste: scenarioASynthetic.taste,
  mediaKind: 'show',
  showsState: scenarioASynthetic.tracking.shows,
  showRatings: scenarioASynthetic.tracking.showRatings,
  limit: 1,
  applyInterestDiversity: false,
});
const dMatch = discoverSurface.items?.[0]?.matchPercent;
const wMatch = watchlistSurface.items?.[0]?.matchPercent;
const fMatch = friendsSurface.items?.[0]?.matchPercent;
hard(
  dMatch != null && dMatch === wMatch && wMatch === fMatch,
  'M9 Match identical across Discover/Watchlist/Friends For You adapters',
  { dMatch, wMatch, fMatch }
);

hard(api.boundedDeficit(0.5, 0, 100) === 1, 'deficit clipped to 1');
hard(
  approx(api.effectiveImportanceMap({
    interests: [{ id: 'a', importance: 0.7 }, { id: 'b', importance: 0.3 }],
  }, new Set(['a'])).b, 1),
  'exhausted interest renormalizes remaining share'
);

const cold = api.buildTasteModelFromSeeds({
  positiveSeeds: [toSeedRow(SEEDS.got, 10)],
  ready: false,
  reason: 'insufficient_ratings',
});
hard(api.scoreRelevance(POOL[0], cold).available === false, 'cold-start relevance unavailable');
hard(api.buildMatchScoreV5(0, { taste: cold, media: POOL[0] }).available === false, 'cold-start Match unavailable');
hard(api.buildMatchScoreV5(0, { taste: tasteFantasy, media: POOL[0] }).percent === 48, 'R=0 → Match 48');

// ===========================================================================
// Synthetic Scenario A / B (with real tracking state for rated titles)
// ===========================================================================
const scenarioA = buildProfileBundle(SCENARIO_A_ENTRIES, 'show');
const scenarioB = buildProfileBundle(SCENARIO_B_ENTRIES, 'show');

const impA = importanceByFamily(scenarioA.taste);
const fantasyImpA = Object.entries(impA).filter(([k]) => k === 'fantasy').reduce((s, [, v]) => s + v, 0);
const crimeImpA = Object.entries(impA).filter(([k]) => k === 'crime').reduce((s, [, v]) => s + v, 0);
hard(fantasyImpA > crimeImpA, 'Scenario A fantasy importance > crime', { impA });

const v5A = runV5Discover(scenarioA.taste, POOL, { tracking: scenarioA.tracking });
const v4A = runV4Discover(scenarioA.profile, POOL, { tracking: scenarioA.tracking });
const v5B = runV5Discover(scenarioB.taste, POOL, { tracking: scenarioB.tracking });
const v4B = runV4Discover(scenarioB.profile, POOL, { tracking: scenarioB.tracking });

const statsA8 = sliceStats(v5A.items, 8);
const statsA20 = sliceStats(v5A.items, 20);
const statsA40 = sliceStats(v5A.items, 40);
const statsB8 = sliceStats(v5B.items, 8);
const statsB20 = sliceStats(v5B.items, 20);
const statsB40 = sliceStats(v5B.items, 40);

const fantasyShareA = familyShare(v5A.items, 8, 'fantasy');
hard(fantasyShareA >= 0.5, 'Scenario A Top8 fantasy dominance (≥50%) via primaryFamily', {
  share: fantasyShareA,
  family: statsA8.family,
  titles: statsA8.titles,
});
{
  const counts = Object.values(statsA8.family);
  const maxCount = counts.length ? Math.max(...counts) : 0;
  hard(
    (statsA8.family.fantasy || 0) === maxCount && maxCount > 0,
    'Scenario A fantasy has highest Top8 primaryFamily count',
    statsA8.family
  );
}

const scoredB = scorePoolDetailed(POOL, scenarioB.taste);
const qualifiedFantasyB = qualifiedRows(scoredB).filter((row) => productionFamily(row) === 'fantasy');
const fantasyInB20Qualified = (v5B.items || []).slice(0, 20).filter((row) => {
  const scored = scoredB.find((s) => s.id === row.id);
  if (!scored) return false;
  return productionFamily(scored) === 'fantasy' && qualifiedFantasyB.some((r) => r.id === scored.id);
});
hard(
  qualifiedFantasyB.length === 0 || fantasyInB20Qualified.length >= 1,
  'Scenario B retains qualified fantasy in Top20 when supply exists',
  {
    qualifiedSupply: qualifiedFantasyB.length,
    inTop20: fantasyInB20Qualified.map((r) => r.id),
    top20: statsB20.titles,
  }
);

const hotdLike = api.scoreRelevance(POOL.find((p) => p.id === 'knight'), scenarioB.taste);
hard(hotdLike.R > 0, 'Scenario B fantasy-like candidate stays net positive', hotdLike.R);

const formatRegressionA = analyzeFormatRegression('synthetic-A', scenarioA.taste, POOL, v5A, v4A);
recordScenario(
  'synthetic-A',
  hardFailures.some((f) => /Scenario A|synthetic-A/i.test(f.label)) ? 'failed' : 'implemented',
  { top8: statsA8, formatRegressionStage: formatRegressionA.stage }
);
recordScenario(
  'synthetic-B',
  hardFailures.some((f) => /Scenario B|synthetic-B/i.test(f.label)) ? 'failed' : 'implemented',
  statsB8
);

// ===========================================================================
// Friends Most Liked golden ranking parity (social path unchanged)
// ===========================================================================
const friendEvents = [
  { activityType: 'movie_rated', mediaId: 'trakt-movie-10', rating: 9, actor: { userId: 'friend-a' } },
  { activityType: 'movie_rated', mediaId: 'trakt-movie-10', rating: 8, actor: { userId: 'friend-b' } },
  { activityType: 'movie_rated', mediaId: 'trakt-movie-20', rating: 9, actor: { userId: 'friend-c' } },
  { activityType: 'movie_rated', mediaId: 'trakt-movie-40', rating: 8, actor: { userId: 'friend-a' } },
  { activityType: 'movie_rated', mediaId: 'trakt-movie-40', rating: 9, actor: { userId: 'friend-b' } },
  { activityType: 'movie_rated', mediaId: 'trakt-movie-40', rating: 10, actor: { userId: 'friend-c' } },
];
const aggregated = api.aggregateFriendsLikedMedia(friendEvents, { mediaKind: 'movie' });
const contributing = api.resolveContributingFriendCount(aggregated);
const rankedMostLiked = api.rankFriendsMostLiked(aggregated, { contributingFriendCount: contributing });
hard(rankedMostLiked[0]?.id === 'trakt-movie-40', 'Friends Most Liked golden: top id trakt-movie-40', {
  top: rankedMostLiked.map((r) => r.id).slice(0, 3),
});
const mostLikedBuild = api.buildFriendsMostLikedRecommendations(
  rankedMostLiked.map((row) => ({
    ...row,
    media: { id: row.id, title: row.id, genres: ['drama'] },
  })),
  {
    mediaKind: 'movie',
    moviesState: {},
    limit: 8,
  }
);
hard(mostLikedBuild.ready === true, 'Friends Most Liked ready');
hard(mostLikedBuild.items?.[0]?.id === 'trakt-movie-40', 'Friends Most Liked build golden top');
hard(mostLikedBuild.items?.[0]?.matchPercent == null, 'Friends Most Liked does not invent Match');
recordScenario('friends-most-liked-golden', hardFailures.some((f) => f.label.includes('Friends Most Liked')) ? 'failed' : 'implemented', {
  top: mostLikedBuild.items?.[0]?.id,
});

// ===========================================================================
// Full scenario matrix (synthetic)
// ===========================================================================
function runNamedScenario(id, entries, pool, {
  mediaKind = 'show',
  asserts = null,
} = {}) {
  try {
    const bundle = buildProfileBundle(entries, mediaKind);
    const v5 = runV5Discover(bundle.taste, pool, { mediaKind, tracking: bundle.tracking });
    const detail = {
      ready: bundle.taste.ready,
      importance: importanceByFamily(bundle.taste),
      top8: sliceStats(v5.items, 8),
      top20: sliceStats(v5.items, 20),
    };
    if (typeof asserts === 'function') {
      asserts(bundle, v5, detail);
    }
    const failed = hardFailures.some((f) => String(f.label).includes(id));
    recordScenario(id, failed ? 'failed' : 'implemented', detail);
    return { bundle, v5, detail };
  } catch (err) {
    recordScenario(id, 'failed', String(err.message || err));
    hard(false, `${id}: scenario threw`, String(err.message || err));
    return null;
  }
}

runNamedScenario('mono-fantasy', [
  { media: SEEDS.got, rating: 10 },
  { media: SEEDS.hotd, rating: 10 },
  { media: SEEDS.rop, rating: 9 },
], POOL, {
  asserts: (bundle, v5) => {
    hard(bundle.taste.ready === true, 'mono-fantasy ready');
    hard(familyShare(v5.items, 8, 'fantasy') >= 0.5, 'mono-fantasy Top8 fantasy share', familyShare(v5.items, 8, 'fantasy'));
  },
});

runNamedScenario('anime-positive', [
  { media: SEEDS.aot, rating: 10 },
  { media: SEEDS.frieren, rating: 9 },
  { media: SEEDS.got, rating: 3 },
], POOL, {
  asserts: (bundle) => {
    hard(bundle.taste.ready === true, 'anime-positive ready');
    const frierenR = api.scoreRelevance(POOL.find((p) => p.id === 'frieren'), bundle.taste).R;
    const witcherR = api.scoreRelevance(POOL.find((p) => p.id === 'witcher'), bundle.taste).R;
    hard(frierenR > witcherR, 'anime-positive prefers anime fantasy over live', { frierenR, witcherR });
  },
});

runNamedScenario('live-action-fantasy', SCENARIO_A_ENTRIES, POOL, {
  asserts: (bundle, v5) => {
    const liveR = api.scoreRelevance(POOL.find((p) => p.id === 'witcher'), bundle.taste).R;
    const animeR = api.scoreRelevance(POOL.find((p) => p.id === 'frieren'), bundle.taste).R;
    hard(liveR > animeR, 'live-action-fantasy live R > anime R', { liveR, animeR });
    diag(animatedCount(v5.items, 8) <= 3, 'live-action-fantasy Top8 animated count diagnostic', animatedCount(v5.items, 8));
  },
});

runNamedScenario('historical-war', [
  { media: SEEDS.shogun, rating: 10 },
  { media: SEEDS.vikings, rating: 9 },
  { media: SEEDS.band, rating: 8 },
], POOL, {
  asserts: (bundle) => {
    const hist = api.scoreRelevance(POOL.find((p) => p.id === 'shogun-cand'), bundle.taste).R;
    const modern = api.scoreRelevance(POOL.find((p) => p.id === 'generationkill'), bundle.taste).R;
    hard(hist >= modern, 'historical-war prefers period over modern military', { hist, modern });
  },
});

runNamedScenario('modern-military', [
  { media: SEEDS.band, rating: 10 },
  { media: seed('gk', ['war', 'drama', 'action'], ['military', 'combat', 'wardrama'], 'GK'), rating: 9 },
  { media: SEEDS.shogun, rating: 3 },
], POOL, {
  asserts: (bundle) => {
    const modern = api.scoreRelevance(POOL.find((p) => p.id === 'generationkill'), bundle.taste).R;
    const hist = api.scoreRelevance(POOL.find((p) => p.id === 'shogun-cand'), bundle.taste).R;
    hard(modern >= hist, 'modern-military prefers modern over period', { modern, hist });
  },
});

const moviePool = [
  SEEDS.dune, SEEDS.inception, SEEDS.godfather,
  seed('matrix', ['sciencefiction', 'action'], ['cyberpunk'], 'Matrix'),
  seed('darkknight', ['action', 'crime', 'drama'], ['superhero'], 'DarkKnight'),
  seed('arrival', ['sciencefiction', 'drama'], ['firstcontact'], 'Arrival'),
  seed('goodfellas', ['crime', 'drama'], ['gangster', 'organizedcrime'], 'Goodfellas'),
  seed('interstellar', ['sciencefiction', 'drama', 'adventure'], ['space', 'epic'], 'Interstellar'),
];
runNamedScenario('movie-multi-interest', [
  { media: SEEDS.dune, rating: 10 },
  { media: SEEDS.inception, rating: 9 },
  { media: SEEDS.godfather, rating: 9 },
  { media: seed('romeo', ['romance', 'drama'], ['periodromance'], 'Romeo'), rating: 2 },
], moviePool, {
  mediaKind: 'movie',
  asserts: (bundle, v5) => {
    hard(bundle.taste.ready === true, 'movie-multi-interest ready');
    hard((v5.items || []).length > 0, 'movie-multi-interest returns items');
    const families = new Set((v5.items || []).slice(0, 8).map((r) => productionFamily(r)).filter(Boolean));
    diag(families.size >= 2, 'movie-multi-interest Top8 multi-family diagnostic', [...families]);
  },
});

runNamedScenario('dense-mixed', [
  { media: SEEDS.got, rating: 10 },
  { media: SEEDS.hotd, rating: 9 },
  { media: SEEDS.rop, rating: 9 },
  { media: SEEDS.bb, rating: 9 },
  { media: SEEDS.mob, rating: 8 },
  { media: SEEDS.shogun, rating: 8 },
  { media: SEEDS.vikings, rating: 3 },
  { media: SEEDS.sp, rating: 2 },
], POOL, {
  asserts: (bundle) => hard(bundle.taste.ready === true && (bundle.taste.interests || []).length >= 2, 'dense-mixed multi-interest'),
});

const sparseBundle = buildProfileBundle([
  { media: SEEDS.got, rating: 9 },
  { media: SEEDS.hotd, rating: 8 },
], 'show');
hard(sparseBundle.profile.ready === false, 'sparse (<3 rated w/ genres) not ready', {
  ready: sparseBundle.profile.ready,
  reason: sparseBundle.profile.reason,
});
recordScenario('sparse', sparseBundle.profile.ready === false ? 'implemented' : 'failed', {
  ready: sparseBundle.profile.ready,
  reason: sparseBundle.profile.reason,
});

const coldBundle = buildProfileBundle([], 'show');
hard(coldBundle.profile.ready === false, 'cold-start not ready', coldBundle.profile.reason);
recordScenario('cold-start', coldBundle.profile.ready === false ? 'implemented' : 'failed', coldBundle.profile.reason);

// Rating change / deletion
const beforeChange = buildProfileBundle(SCENARIO_A_ENTRIES, 'show');
const afterChangeEntries = SCENARIO_A_ENTRIES.map((row) => (
  row.media.id === 'bb' ? { ...row, rating: 2 } : row
));
const afterChange = buildProfileBundle(afterChangeEntries, 'show');
const wireBefore = api.scoreRelevance(POOL.find((p) => p.id === 'wire'), beforeChange.taste).R;
const wireAfter = api.scoreRelevance(POOL.find((p) => p.id === 'wire'), afterChange.taste).R;
hard(wireAfter < wireBefore, 'rating-change BB 8→2 lowers crime candidate R', { wireBefore, wireAfter });
recordScenario('rating-change', wireAfter < wireBefore ? 'implemented' : 'failed', { wireBefore, wireAfter });

const afterDelete = buildProfileBundle(
  SCENARIO_A_ENTRIES.filter((row) => row.media.id !== 'bb'),
  'show'
);
hard(
  (importanceByFamily(afterDelete.taste).crime || 0) < (importanceByFamily(beforeChange.taste).crime || 0)
  || !importanceByFamily(afterDelete.taste).crime,
  'rating-deletion removes/reduces crime importance',
  {
    before: importanceByFamily(beforeChange.taste),
    after: importanceByFamily(afterDelete.taste),
  }
);
recordScenario('rating-deletion', 'implemented', importanceByFamily(afterDelete.taste));

// Negative conflict near-identical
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
hard(nearMatch.percent < 70, 'negative-conflict near-identical Match not high', {
  R: near.R,
  match: nearMatch.percent,
});
recordScenario('negative-conflict', nearMatch.percent < 70 ? 'implemented' : 'failed', nearMatch.percent);

// Streak conditional — only when alternatives exist
{
  const scored = scorePoolDetailed(POOL, scenarioA.taste);
  const presented = api.presentDiscoverRanking(scored, scenarioA.taste, { limit: 12, applyDiversity: true });
  const stats = sliceStats(presented, 12);
  const qualified = qualifiedRows(scored);
  const families = new Set(qualified.map((r) => productionFamily(r)).filter(Boolean));
  if (families.size >= 2 && qualified.length >= 4) {
    hard(stats.streak <= 8, 'streak soft behavior with multi-family qualified supply', stats);
    recordScenario('streak-conditional', 'implemented', stats.streak);
  } else {
    recordScenario('streak-conditional', 'skipped', {
      reason: 'insufficient_qualified_multi_family_supply',
      qualified: qualified.length,
      families: [...families],
    });
  }
}

// ===========================================================================
// Genuine frozen-audit replay (shows + movies)
// ===========================================================================
const frozenShows = loadFrozenAudit('show');
const frozenMovies = loadFrozenAudit('movie');
let frozenShowReport = null;
let frozenMovieReport = null;
let frozenAB = null;

if (!frozenShows.available) {
  recordScenario('frozen-audit-shows', 'skipped', frozenShows.reason);
  diag(false, 'frozen-audit-shows unavailable', frozenShows);
} else {
  const original = buildProfileBundle(frozenShows.ratedEntries, 'show', { frozen: true });
  // Exclude rated/tracked titles from candidate pool via tracking state
  const pool = frozenShows.pool;
  const v5 = runV5Discover(original.taste, pool, {
    tracking: original.tracking,
    limit: 40,
  });
  const v4 = runV4Discover(original.profile, pool, {
    tracking: original.tracking,
    limit: 40,
  });
  const full = runV5Discover(original.taste, pool, { tracking: original.tracking, limit: Infinity, includeTail: true });
  assertFullRanking('frozen-shows-original', scorePoolDetailed(pool.filter((row) => !original.tracking.shows[row.id]), original.taste), full);
  frozenShowReport = {
    label: 'frozen-audit-replay',
    mediaKind: 'show',
    source: frozenShows.path,
    generatedAt: frozenShows.generatedAt,
    ratingCount: frozenShows.ratedEntries.filter((r) => r.rating != null).length,
    poolSize: pool.length,
    unavailable: frozenShows.unavailable,
    importance: importanceByFamily(original.taste),
    fullCount: full.total,
    fullTop20: sliceStats(full.items, 20),
    fullTop40: sliceStats(full.items, 40),
    top8: sliceStats(v5.items, 8),
    top20: sliceStats(v5.items, 20),
    top40: sliceStats(v5.items, Math.min(40, (v5.items || []).length)),
    v4Top8: sliceStats(v4.items, 8),
    shadow: api.diffDiscoverResults(v4, v5),
  };
  hard(original.taste.ready === true, 'frozen-audit-shows profile ready', {
    ready: original.taste.ready,
    ratings: frozenShows.ratedEntries.filter((r) => r.rating != null).length,
  });
  hard((v5.items || []).length > 0, 'frozen-audit-shows V5 returns items', (v5.items || []).length);
  hard(v5.items.every((row) => !original.tracking.shows[row.id]), 'frozen shows known tracking excluded by builder');
  recordScenario('frozen-audit-shows-original', 'implemented', {
    ratings: frozenShows.ratedEntries.filter((r) => r.rating != null).length,
    pool: pool.length,
  });

  // Scenario A/B overlays on real audit media ids from SCENARIOS.json
  const scenariosPath = path.join(root, 'recommendation-review', 'SCENARIOS.json');
  if (fs.existsSync(scenariosPath)) {
    const scenarios = JSON.parse(fs.readFileSync(scenariosPath, 'utf8'));
    const catalogExtra = {};
    frozenShows.pool.forEach((m) => { catalogExtra[m.id] = m; });
    frozenShows.ratedEntries.forEach((r) => { catalogExtra[r.media.id] = r.media; });
    // Also pull titles from originalAuditProfile if present
    (scenarios.originalAuditProfile?.showRatings || []).forEach((row) => {
      if (!catalogExtra[row.id]) {
        catalogExtra[row.id] = candidateMediaFromAudit(row);
      }
    });

    function overlayScenario(tag, ratingRows) {
      const overrides = {};
      (ratingRows || []).forEach((row) => { overrides[row.id] = row.rating; });
      const entries = applyRatingOverrides(frozenShows.ratedEntries, overrides, catalogExtra);
      // Ensure all scenario ids present
      (ratingRows || []).forEach((row) => {
        if (!entries.some((e) => e.media.id === row.id) && catalogExtra[row.id]) {
          entries.push({
            media: catalogExtra[row.id],
            rating: row.rating,
            entry: { intent: 'watching' },
          });
        }
      });
      const bundle = buildProfileBundle(entries, 'show', { frozen: true });
      const replayPool = frozenShows.pool;
      const eligibleReplayPool = replayPool.filter((c) => !bundle.tracking.shows[c.id]);
      const v5s = runV5Discover(bundle.taste, replayPool, { tracking: bundle.tracking, limit: 40 });
      const v4s = runV4Discover(bundle.profile, replayPool, { tracking: bundle.tracking, limit: 40 });
      const scored = scorePoolDetailed(eligibleReplayPool, bundle.taste);
      const full = runV5Discover(bundle.taste, replayPool, { tracking: bundle.tracking, limit: Infinity, includeTail: true });
      assertFullRanking(`frozen-${tag}`, scored, full);
      const qualifiedFantasy = qualifiedRows(scored).filter((r) => productionFamily(r) === 'fantasy');
      const inTop20 = (v5s.items || []).slice(0, 20).filter((row) => {
        const s = scored.find((x) => x.id === row.id);
        return s && productionFamily(s) === 'fantasy' && qualifiedFantasy.some((r) => r.id === s.id);
      });
      return {
        tag,
        fullCount: full.total,
        fullTop8: sliceStats(full.items, 8),
        fullTop20: sliceStats(full.items, 20),
        fullTop40: sliceStats(full.items, 40),
        importance: importanceByFamily(bundle.taste),
        top8: sliceStats(v5s.items, 8),
        top20: sliceStats(v5s.items, 20),
        top40: sliceStats(v5s.items, Math.min(40, (v5s.items || []).length)),
        v4Top8: sliceStats(v4s.items, 8),
        formatRegression: analyzeFormatRegression(`frozen-${tag}`, bundle.taste, eligibleReplayPool, v5s, v4s),
        qualifiedFantasySupply: qualifiedFantasy.length,
        qualifiedFantasyTop20: inTop20.map((r) => r.id),
        qualifiedFantasyFullTop20: full.items.slice(0,20).filter((r) => qualifiedFantasy.some((q) => q.id === r.id)).map((r) => r.id),
        ratingsUsed: (ratingRows || []).map((r) => ({ id: r.id, title: r.title, rating: r.rating })),
      };
    }

    frozenAB = {
      label: 'frozen-audit-replay',
      A: overlayScenario('A', scenarios.scenarioA?.ratings),
      B: overlayScenario('B', scenarios.scenarioB?.ratings),
    };
    hard((frozenAB.A.top8.n || 0) > 0, 'frozen-A produced ranking', frozenAB.A.top8);
    // Hard relative: A fantasy dominance when supply supports
    const frozenFantasyShare = (frozenAB.A.top8.family.fantasy || 0) / Math.max(1, frozenAB.A.top8.n);
    hard(
      frozenFantasyShare >= 0.5 || frozenAB.A.qualifiedFantasySupply < 4,
      'frozen-A Top8 fantasy dominance when supply adequate',
      {
        share: frozenFantasyShare,
        family: frozenAB.A.top8.family,
        qualifiedFantasySupply: frozenAB.A.qualifiedFantasySupply,
      }
    );
    hard(
      frozenAB.B.qualifiedFantasySupply === 0 || frozenAB.B.qualifiedFantasyTop20.length >= 1,
      'frozen-B retains qualified fantasy in Top20 when supply exists',
      {
        supply: frozenAB.B.qualifiedFantasySupply,
        top20: frozenAB.B.qualifiedFantasyTop20,
        ratings: frozenAB.B.ratingsUsed,
      }
    );
    hard(frozenAB.B.qualifiedFantasySupply === 0 || frozenAB.B.qualifiedFantasyFullTop20.length >= 1, 'frozen-B full See All retains qualified fantasy in first 20', frozenAB.B.qualifiedFantasyFullTop20);
    // Verify correct B ratings used
    const bHotd = frozenAB.B.ratingsUsed.find((r) => /154574|Dragon/i.test(r.id + r.title));
    const bRop = frozenAB.B.ratingsUsed.find((r) => /150900|Rings of Power/i.test(r.id + r.title));
    const bMob = frozenAB.B.ratingsUsed.find((r) => /228595|MobLand/i.test(r.id + r.title));
    hard(bHotd?.rating === 10, 'frozen-B uses HotD=10', bHotd);
    hard(bRop?.rating === 9, 'frozen-B uses RoP=9', bRop);
    hard(bMob?.rating === 10, 'frozen-B uses MobLand=10', bMob);
    recordScenario('frozen-audit-shows-A', 'implemented', frozenAB.A.top8.family);
    recordScenario('frozen-audit-shows-B', 'implemented', frozenAB.B.top8.family);
  } else {
    recordScenario('frozen-audit-shows-A/B', 'skipped', 'SCENARIOS.json missing');
  }
}

if (!frozenMovies.available) {
  recordScenario('frozen-audit-movies', 'skipped', frozenMovies.reason);
  diag(false, 'frozen-audit-movies unavailable', frozenMovies);
} else {
  const original = buildProfileBundle(frozenMovies.ratedEntries, 'movie', { frozen: true });
  const pool = frozenMovies.pool;
  const v5 = runV5Discover(original.taste, pool, {
    mediaKind: 'movie',
    tracking: original.tracking,
    limit: 40,
  });
  const v4 = runV4Discover(original.profile, pool, {
    mediaKind: 'movie',
    tracking: original.tracking,
    limit: 40,
  });
  const full = runV5Discover(original.taste, pool, { mediaKind: 'movie', tracking: original.tracking, limit: Infinity, includeTail: true });
  assertFullRanking('frozen-movies-original', scorePoolDetailed(pool.filter((row) => !original.tracking.movies[row.id]), original.taste), full);
  frozenMovieReport = {
    label: 'frozen-audit-replay',
    mediaKind: 'movie',
    source: frozenMovies.path,
    generatedAt: frozenMovies.generatedAt,
    ratingCount: frozenMovies.ratedEntries.filter((r) => r.rating != null).length,
    poolSize: pool.length,
    unavailable: frozenMovies.unavailable,
    importance: importanceByFamily(original.taste),
    fullCount: full.total,
    fullTop20: sliceStats(full.items, 20),
    fullTop40: sliceStats(full.items, 40),
    top8: sliceStats(v5.items, 8),
    top20: sliceStats(v5.items, 20),
    top40: sliceStats(v5.items, Math.min(40, (v5.items || []).length)),
    v4Top8: sliceStats(v4.items, 8),
    shadow: api.diffDiscoverResults(v4, v5),
  };
  hard(original.taste.ready === true, 'frozen-audit-movies profile ready', {
    ready: original.taste.ready,
    ratings: frozenMovies.ratedEntries.filter((r) => r.rating != null).length,
  });
  hard((v5.items || []).length > 0, 'frozen-audit-movies V5 returns items');
  hard(v5.items.every((row) => !original.tracking.movies[row.id]), 'frozen movies known tracking excluded by builder');
  recordScenario('frozen-audit-movies-original', 'implemented', {
    ratings: frozenMovies.ratedEntries.filter((r) => r.rating != null).length,
    pool: pool.length,
  });
}

// Current manual film ratings differ from the frozen original profile.
// Use the known changed ratings only; retain the exported metadata and exclusions.
let frozenMovieCurrent = null;
if (frozenMovies.available) {
  const overrides = {
    'trakt-movie-127828': 6, // Imitation Game
    'trakt-movie-1227428': 6, // Breeder
    'trakt-movie-1245706': 6, // Allen
    'trakt-movie-191798': 3, // Avengers Endgame
    'trakt-movie-89543': 5, // Mockingjay Part 2
    'trakt-movie-905132': 5, // Spider-Man
  };
  const entries = applyRatingOverrides(frozenMovies.ratedEntries, overrides);
  const bundle = buildProfileBundle(entries, 'movie', { frozen: true });
  const full = runV5Discover(bundle.taste, frozenMovies.pool, { mediaKind: 'movie', tracking: bundle.tracking, limit: Infinity, includeTail: true });
  const eligible = frozenMovies.pool.filter((row) => !bundle.tracking.movies[row.id]);
  const scored = scorePoolDetailed(eligible, bundle.taste);
  assertFullRanking('frozen-movies-current-ratings', scored, full);
  const negativeIds = new Set(['trakt-movie-191798', 'trakt-movie-929414', 'trakt-movie-1131132']);
  const withoutDislikes = buildProfileBundle(entries.filter((row) => !negativeIds.has(row.media.id)), 'movie', { frozen: true });
  const conflictChecks = ['Mortal Kombat II', 'Greenland 2: Migration'].map((title) => {
    const media = eligible.find((m) => m.title === title);
    if (!media) return { title, available: false };
    const actual = api.scoreRelevance(media, bundle.taste);
    const without = api.scoreRelevance(media, withoutDislikes.taste);
    return { title, available: true, R: actual.R, withoutDislikesR: without.R, rank: full.items.findIndex((r) => r.id === media.id) + 1, match: full.items.find((r) => r.id === media.id)?.matchPercent, parts: actual.parts };
  });
  for (const row of conflictChecks) {
    if (row.available) hard(row.R < row.withoutDislikesR, `frozen current movies negative evidence lowers ${row.title}`, row);
  }
  frozenMovieCurrent = { label: 'frozen-audit-replay-rating-overlay', fullCount: full.total, top8: sliceStats(full.items, 8), top20: sliceStats(full.items, 20), top40: sliceStats(full.items, 40), conflictChecks };
  recordScenario('frozen-audit-movies-current-ratings', 'implemented', { count: full.total });
}

// Additional independent regressions: local membership, no quality bypass,
// rail/See All prefix and personal surfaces retaining low-scoring list rows.
{
  const scored = scorePoolDetailed(POOL, scenarioA.taste);
  const crimePeer = scored.find((r) => r.id === 'ozark');
  hard(crimePeer?.primaryFamily === 'crime', 'local evidence assigns crime peer to crime, not dominant fantasy');
  const qualified = new Set(qualifiedRows(scored).map((r) => r.id));
  const shown = api.presentDiscoverRanking(scored, scenarioA.taste, { limit: 40 });
  hard(shown.every((r) => qualified.has(r.id)) && shown.length === qualified.size, 'Discover returns all and only qualified rows when limit permits');
  hard(shown.length < scored.length, 'thin quality supply is not padded with non-quality rows');
  const rail = api.presentDiscoverRanking(scored, scenarioA.taste, { limit: 8 });
  hard(JSON.stringify(rail.map((r) => r.id)) === JSON.stringify(shown.slice(0, 8).map((r) => r.id)), 'rail prefix equals See All');
  const noDiv = api.presentDiscoverRanking(scored, scenarioA.taste, { limit: 40, applyDiversity: false });
  hard(noDiv.length === qualified.size && noDiv.every((r) => qualified.has(r.id)), 'no-diversity Discover still enforces quality');
  const personal = api.rankWatchlistForYouV5(POOL, { taste: scenarioA.taste });
  const friends = api.buildFriendsForYouV5(POOL, { taste: scenarioA.taste, limit: Infinity });
  hard(personal.items.length === POOL.length && friends.items.length === POOL.length, 'personal surfaces do not drop low relevance items');
  hard(personal.items.every((r, i) => r.id === friends.items[i]?.id && r.matchPercent === friends.items[i]?.matchPercent), 'personal surface order and Match parity on all shared candidates');
  const seen = new Set(Object.keys(scenarioA.tracking.shows));
  const withKnown = runV5Discover(scenarioA.taste, [...POOL, ...SCENARIO_A_ENTRIES.map((e) => e.media)], { tracking: scenarioA.tracking });
  hard(withKnown.items.every((r) => !seen.has(r.id)), 'production Discover excludes all rated synthetic titles');
  // The prior unconditional rail-coverage assertion is deliberately superseded:
  // if no fantasy is within the permitted Match gap, it must not be forced.
  const bQuality = qualifiedRows(scorePoolDetailed(POOL, scenarioB.taste));
  const bFantasy = bQuality.filter((r) => r.primaryFamily === 'fantasy');
  const bCrime = bQuality.filter((r) => r.primaryFamily === 'crime');
  const crimeAt8 = bCrime[7];
  const bestFantasy = bFantasy[0];
  const competitiveFantasy = bestFantasy && (!crimeAt8 || bestFantasy.matchPercent >= crimeAt8.matchPercent - api.V5_PRESENTATION_MATCH_GAP);
  if (competitiveFantasy) {
    hard((statsB8.family.fantasy || 0) >= 1, 'synthetic B retains competitive secondary in rail', { bestFantasy: bestFantasy.matchPercent, crimeAt8: crimeAt8?.matchPercent });
  } else {
    hard(bFantasy.length > 0 && (v5B.items || []).some((r) => r.primaryFamily === 'fantasy') && (statsB8.family.fantasy || 0) === 0, 'synthetic B defers noncompetitive secondary without dropping it', { bestFantasy: bestFantasy?.matchPercent, crimeAt8: crimeAt8?.matchPercent });
  }
  for (const [tag, scenario] of [['A', scenarioA], ['B', scenarioB]]) {
    const result = runV5Discover(scenario.taste, [...POOL, ...POOL.slice(0, 2)], { tracking: scenario.tracking, limit: Infinity, includeTail: true });
    assertFullRanking(`synthetic-${tag}`, scorePoolDetailed(POOL.filter((row) => !scenario.tracking.shows[row.id]), scenario.taste), result);
    const short = runV5Discover(scenario.taste, POOL, { tracking: scenario.tracking, limit: 8 });
    hard(short.items.length <= 8 && short.total === result.total, `synthetic-${tag}: rail cap separate from full total`);
  }
  // Deliberately construct a comparable secondary and a weak secondary. This
  // verifies presentation itself, independently of the scorer or sample taste.
  const baseFeatures = api.buildMediaFeatures(POOL[0]);
  const mk = (id, R, matchPercent, family) => ({ id, R, matchPercent, primaryInterestId: family, primaryFamily: family, unc: 1, hasEvidence: true, features: baseFeatures });
  const comparable = [mk('c1', 1.9, 90, 'crime'), mk('c2', 1.86, 89, 'crime'), mk('c3', 1.84, 89, 'crime'), mk('c4', 1.80, 88, 'crime'), mk('f1', 1.55, 85, 'fantasy'), mk('f2', 1.50, 84, 'fantasy'), mk('f3', .44, 59, 'fantasy')];
  const two = { ready: true, interests: [{ id: 'crime', importance: .55 }, { id: 'fantasy', importance: .45 }] };
  const mixed = api.presentDiscoverRanking(comparable, two, { limit: Infinity, includeTail: true });
  hard(mixed[0].id === 'c1' && mixed.slice(0, 4).some((r) => r.id === 'f1' || r.id === 'f2'), 'competitive secondary can appear early; strongest first');
  hard(mixed.at(-1).id === 'f3' && mixed.length === comparable.length, 'weak secondary retained but never promoted ahead of substantially stronger peers');
  // In full mode, a high raw-score row with incomplete evidence must not be
  // buried below a much weaker qualified candidate.
  const highUnqualified = { ...mk('metadata-thin', 2.05, 92, 'crime'), hasEvidence: false };
  hard(api.presentDiscoverRanking([highUnqualified, ...comparable], two, { limit: Infinity, includeTail: true })[0].id === 'metadata-thin', 'See All protects raw leader even when not qualified for promotion');
  const noQuality = [mk('low1', .1, 51, 'crime'), mk('low2', -.1, 45, 'fantasy')];
  hard(api.presentDiscoverRanking(noQuality, two, { includeTail: true }).map((r) => r.id).join(',') === 'low1,low2', 'See All retains matchable candidates even if no qualified seats');
  hard(api.presentDiscoverRanking(noQuality, two).length === 0, 'rail does not fill with non-qualified candidates');
  const unknown = { ...mk('unknown', 1.9, null, 'crime') };
  hard(!api.presentDiscoverRanking([unknown, ...comparable], two, { includeTail: true }).some((r) => r.id === 'unknown'), 'See All does not misrepresent unavailable Match as a recommendation');
  const reason = { type: 'interest', key: 'fantasy', family: 'fantasy' };
  const en = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/en.json'), 'utf8'));
  const translate = (key, values = {}) => {
    const raw = key.split('.').reduce((v, part) => v?.[part], en);
    return typeof raw === 'string' ? raw.replace(/\{\{(\w+)\}\}/g, (_, k) => values[k] ?? '') : key;
  };
  hard(api.formatReasonV5(reason, translate) === `Because you like ${translate('catalog.genres.fantasy')}`, 'V5 reason uses existing i18n translation and genre label');
  hard(!api.formatReasonV5(reason, (key) => key).startsWith('discover.'), 'missing reason translation never leaks raw i18n key');
  hard(api.formatReasonV5({ type: 'conflict' }, translate) === null, 'no misleading positive reason for conflict-only row');

}

// History-only readiness was previously lost on V5 cutover: V4 profile was
// ready, but V5 contained no interests. Test the real tracking-state builder.
{
  const watched = Array.from({ length: 5 }, (_, i) => ({
    media: seed(`history-${i}`, ['crime', 'thriller'], [], `History ${i}`),
    rating: null,
    entry: { watched: true },
  }));
  const bundle = buildProfileBundle(watched, 'movie');
  const liked = seed('history-peer', ['crime', 'thriller'], ['drugcrime'], 'History peer');
  const unrelated = seed('history-unrelated', ['animation', 'family'], ['cartoon'], 'Unrelated');
  const rLiked = api.scoreRelevance(liked, bundle.taste);
  const rOther = api.scoreRelevance(unrelated, bundle.taste);
  const historySeeds = bundle.taste.interests.flatMap((i) => i.positiveSeeds);
  hard(bundle.profile.ready && bundle.profile.confidence === 'history' && bundle.taste.ready, 'history-only tracking preserves readiness');
  hard(historySeeds.length === watched.length && historySeeds.every((r) => r.evidenceType === 'history' && r.rating == null && r.weight <= api.V5_HISTORY_MAX_SEED_WEIGHT), 'history uses capped observed signals, not fabricated ratings');
  hard(rLiked.R > rOther.R && rLiked.R > 0, 'history-only relevance is personalized, not all neutral', { matching: rLiked.R, unrelated: rOther.R });
  hard(api.recommendationReasonV5(rLiked, bundle.taste).type === 'history', 'history explanation does not claim an explicit like');
  const histResult = runV5Discover(bundle.taste, [liked, unrelated], { mediaKind: 'movie', tracking: bundle.tracking, includeTail: true, limit: Infinity });
  hard(histResult.items[0]?.id === liked.id && histResult.total === 2, 'history Discover sorts observed taste and keeps complete pool');
  const planned = buildProfileBundle(watched.map((r) => ({ ...r, entry: { saved: true } })), 'movie');
  hard(!planned.taste.ready, 'planned-only history does not unlock recommendations');
  recordScenario('history-only', 'implemented', { R: rLiked.R, unrelated: rOther.R, seedCount: historySeeds.length });
  hard(api.presentationMatchGap(0) === 12 && api.presentationMatchGap(7) === 12 && api.presentationMatchGap(15) === 20 && api.presentationMatchGap(1000) === 20, 'presentation bound is tight in rail and capped in deep results');
}

// Runtime: explicitly unavailable from this offline script
const runtimeReport = {
  label: 'runtime-unavailable',
  note: 'This offline script does not perform runtime/device validation. Do not treat frozen-audit-replay as runtime.',
  available: false,
};
recordScenario('runtime-live', 'skipped', 'offline_script_no_runtime');

// ===========================================================================
// Reports
// ===========================================================================
const syntheticReport = {
  label: 'synthetic',
  engineV4: api.PREFERENCE_ENGINE_VERSION,
  engineV5: api.V5_ENGINE_VERSION,
  generatedAt: new Date().toISOString(),
  scenarioA: {
    importance: impA,
    top8: statsA8,
    top20: statsA20,
    top40: statsA40,
    v4Top8: sliceStats(v4A.items, 8),
    formatRegression: formatRegressionA,
  },
  scenarioB: {
    importance: importanceByFamily(scenarioB.taste),
    top8: statsB8,
    top20: statsB20,
    top40: statsB40,
    v4Top8: sliceStats(v4B.items, 8),
    ratings: SCENARIO_B_ENTRIES.map((e) => ({ id: e.media.id, title: e.media.title, rating: e.rating })),
  },
};

const summary = {
  label: 'v5-shadow-validation-summary',
  note: 'Hard assertions are separate from diagnostics. Runtime validation is not claimed.',
  engineV4: api.PREFERENCE_ENGINE_VERSION,
  engineV5: api.V5_ENGINE_VERSION,
  defaultMode: api.getRecommendEngineMode(),
  hard: {
    passed: hardPasses.length,
    failed: hardFailures.length,
    total: hardPasses.length + hardFailures.length,
    failures: hardFailures,
  },
  diagnostics: {
    count: diagnostics.length,
    failed: diagnostics.filter((d) => !d.ok).length,
    items: diagnostics,
  },
  scenarioMatrix,
  formatRegressionStage: formatRegressionA.stage,
  reports: {
    synthetic: 'comparison-synthetic.json',
    frozenShows: frozenShowReport ? 'comparison-frozen-audit-shows.json' : null,
    frozenMovies: frozenMovieReport ? 'comparison-frozen-audit-movies.json' : null,
    frozenAB: frozenAB ? 'comparison-frozen-audit-AB.json' : null,
    runtime: 'runtime-unavailable.json',
    frozenMovieCurrent: frozenMovieCurrent ? 'comparison-frozen-audit-movies-current.json' : null,
  },
};

fs.writeFileSync(path.join(outDir, 'comparison-synthetic.json'), JSON.stringify(syntheticReport, null, 2));
if (frozenShowReport) {
  fs.writeFileSync(path.join(outDir, 'comparison-frozen-audit-shows.json'), JSON.stringify(frozenShowReport, null, 2));
}
if (frozenMovieReport) {
  fs.writeFileSync(path.join(outDir, 'comparison-frozen-audit-movies.json'), JSON.stringify(frozenMovieReport, null, 2));
}
if (frozenAB) {
  fs.writeFileSync(path.join(outDir, 'comparison-frozen-audit-AB.json'), JSON.stringify(frozenAB, null, 2));
}
if (frozenMovieCurrent) fs.writeFileSync(path.join(outDir, 'comparison-frozen-audit-movies-current.json'), JSON.stringify(frozenMovieCurrent, null, 2));
fs.writeFileSync(path.join(outDir, 'runtime-unavailable.json'), JSON.stringify(runtimeReport, null, 2));
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(outDir, 'format-regression-trace.json'), JSON.stringify(formatRegressionA, null, 2));

console.log(`V5 hard: ${hardPasses.length}/${hardPasses.length + hardFailures.length} passed; failed=${hardFailures.length}`);
console.log(`Diagnostics: ${diagnostics.length} (failed=${diagnostics.filter((d) => !d.ok).length}) — not counted as hard passes`);
console.log('Scenario matrix:', scenarioMatrix.map((s) => `${s.id}:${s.status}`).join(', '));
console.log(`Reports → ${outDir}`);
if (hardFailures.length) {
  process.exit(1);
}
