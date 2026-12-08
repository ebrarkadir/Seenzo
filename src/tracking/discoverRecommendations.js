import { formatGenreLabel, mediaGenreLine } from '../data/labels';
import { distinctiveGenres, distinctiveTasteFamily, mediaSubgenres, RELEVANCE_BROAD_GENRES, RELEVANCE_HISTORICAL_SUBGENRE_MARKERS } from './itemSimilarity';
import { PREFERENCE_CONFIDENCE_HISTORY, PREFERENCE_CONFIDENCE_RATINGS, PREFERENCE_SOFT_BROAD_GENRES, WATCHLIST_SORT_FOR_YOU, candidateMatchesDistinctiveSpecialty, effectiveGenreAffinity, genrePairKey, meaningfulDistinctiveGenres, mediaGenres, parseGenrePairKey, rankCandidatesDetailed, scoreCandidate } from './preferenceProfile';
import { buildMatchScoreFromTotal } from './seenzoMatchScore';
import { deriveShowStatus } from './status';
import { isMovieWatchlisted, isShowWatchlisted } from './watchlist';

/** Compact Discover rail — short preview only. */
export const DISCOVER_RECOMMEND_RAIL_LIMIT = 8;
/** MMR lambda for Discover rail diversification (relevance vs interest novelty). */
export const DISCOVER_RAIL_DIVERSIFY_LAMBDA = 0.78;
/**
 * V4.9.2: only the absolute best row is frozen. Multi-interest coverage may
 * reorder later seats so a strong second family is visible in top 8 / top 20.
 * Match percent on each row is unchanged — presentation order can diverge.
 */
export const DISCOVER_DIVERSITY_PROTECTED_TOP = 1;
/** @deprecated Interval swaps replaced by coverage-aware MMR; kept for tests. */
export const DISCOVER_DIVERSITY_INTERVAL = 5;
/**
 * Max raw-total gap from the #1 row for a secondary-family title to be
 * presentation-eligible (~5–10 Match points on current anchors).
 */
export const DISCOVER_DIVERSITY_MAX_SCORE_GAP = 0.55;
/** @deprecated Lookahead window; coverage uses DISCOVER_DIVERSITY_VISIBLE_WINDOW. */
export const DISCOVER_DIVERSITY_LOOKAHEAD = 14;
/** Max Match-point gap from the #1 Fit for presentation eligibility. */
export const DISCOVER_DIVERSITY_MATCH_SLACK = 10;
/**
 * V4.9.5: proportional ranking runs across the full ranked list (See All depth).
 * Kept as a named constant for tests/telemetry; Infinity = no artificial cut.
 */
export const DISCOVER_DIVERSITY_VISIBLE_WINDOW = Number.POSITIVE_INFINITY;
/** Top-8 seats that should cover every strong family with a quality candidate. */
export const DISCOVER_DIVERSITY_RAIL_COVERAGE = 8;
/** Relevance vs uncovered-family novelty inside the visible window. */
export const DISCOVER_DIVERSITY_COVERAGE_LAMBDA = 0.62;
/**
 * V4.9.4+: relevance vs proportional interest-deficit blend while filling seats
 * after the absolute best seat is protected.
 */
export const DISCOVER_DIVERSITY_PROPORTIONAL_LAMBDA = 0.40;
/**
 * Soft absolute ceilings for additional seats of a family that already cleared
 * the hard quality gate. Wider than the introduction gate so strong secondaries
 * are not permanently blocked by the global #1 crime/horror leader — still far
 * tighter than promoting weak/negative rows.
 */
export const DISCOVER_DIVERSITY_PROPORTIONAL_SCORE_GAP = 1.0;
export const DISCOVER_DIVERSITY_PROPORTIONAL_MATCH_SLACK = 23;
/**
 * Additional seats must stay near that family's own best quality candidate —
 * blocks a weak far secondary once a near peer already unlocked the family.
 * V4.9.5: slightly wider so mid-tier fantasy holdouts (Daemons) remain usable
 * for continuous balance without admitting Match~81 far fillers (gap 0.64).
 */
export const DISCOVER_DIVERSITY_FAMILY_SCORE_GAP = 0.58;
export const DISCOVER_DIVERSITY_FAMILY_MATCH_SLACK = 12;
/**
 * When ok-quality seats of underfilled families are exhausted but the list is
 * still dominated by an overfilled family, allow slightly wider gaps so
 * period-historical holdouts can break mono tails — family continuity gap stays
 * tighter than the weak-far synthetic (gap 0.64) used in balance regressions.
 */
export const DISCOVER_DIVERSITY_CONTINUITY_SCORE_GAP = 1.15;
export const DISCOVER_DIVERSITY_CONTINUITY_MATCH_SLACK = 22;
export const DISCOVER_DIVERSITY_CONTINUITY_FAMILY_SCORE_GAP = 0.63;
export const DISCOVER_DIVERSITY_CONTINUITY_FAMILY_MATCH_SLACK = 14;
/**
 * V4.9.5: over-represented families pay a penalty (not a residual boost) so
 * high-relNorm crime cannot keep winning after its interest share is filled.
 */
export const DISCOVER_DIVERSITY_OVERFILL_PENALTY = 0.28;
/** @deprecated V4.9.4 residual; overfill is now a penalty. */
export const DISCOVER_DIVERSITY_OVERFILL_RESIDUAL = 0.08;
/**
 * Allow this many consecutive same-family seats; further repeats are penalized
 * when another quality-selectable family still has candidates.
 */
export const DISCOVER_DIVERSITY_STREAK_SOFT_CAP = 2;
/** Extra value penalty per seat beyond STREAK_SOFT_CAP when alternatives exist. */
export const DISCOVER_DIVERSITY_STREAK_PENALTY = 0.32;
/** Minimum effective affinity for a genre to count as a strong taste family. */
export const DISCOVER_DIVERSITY_MIN_FAMILY_AFFINITY = 0.28;
/**
 * V4.9.8: interest-cluster families with clear positive affinity still count as
 * strong secondaries even when slightly below the global bar — prevents one
 * conflicting low rating from dropping an independent ≥7 cluster.
 */
export const DISCOVER_DIVERSITY_CLUSTER_FAMILY_MIN_AFFINITY = 0.08;
/**
 * Period / historical-epic markers only. Modern military / war-thriller tags
 * are intentionally excluded so Vietnam/Iraq procedurals stay off Vikings taste.
 * Canonical set lives in itemSimilarity (shared with era alignment).
 */
export const DISCOVER_HISTORICAL_SUBGENRE_MARKERS = RELEVANCE_HISTORICAL_SUBGENRE_MARKERS;
/** Full See All list — all ranked candidates from the loaded pool. */
export const DISCOVER_RECOMMEND_SEE_ALL_LIMIT = Number.POSITIVE_INFINITY;
/** @deprecated Use DISCOVER_RECOMMEND_RAIL_LIMIT */
export const DISCOVER_RECOMMEND_LIMIT = DISCOVER_RECOMMEND_RAIL_LIMIT;
/** Affinity must be clearly positive before we claim a “because you like” reason. */
export const RECOMMEND_REASON_MIN_AFFINITY = 0.12;
/** Pair affinity threshold for combo copy (Crime Dramas). */
export const RECOMMEND_REASON_MIN_PAIR = 0.35;

function hasNumericRating(value) {
  if (value == null || value === '') {
    return false;
  }
  const rating = Number(value);
  return Number.isInteger(rating) && rating >= 1 && rating <= 10;
}

/**
 * Local id aliases for Discover exclusion (`trakt-show-123` ↔ `123`).
 * Does not invent cross-provider matches — only safe Trakt local forms.
 */
export function discoverMediaIdAliases(mediaId, mediaKind = 'movie', media = null) {
  const kind = mediaKind === 'show' ? 'show' : 'movie';
  const prefix = kind === 'show' ? 'trakt-show-' : 'trakt-movie-';
  const aliases = new Set();
  const push = (value) => {
    const id = String(value || '').trim();
    if (!id) {
      return;
    }
    aliases.add(id);
    if (/^\d+$/.test(id)) {
      aliases.add(`${prefix}${id}`);
      return;
    }
    const match = new RegExp(`^${prefix}(\\d+)$`).exec(id);
    if (match) {
      aliases.add(match[1]);
      aliases.add(`${prefix}${match[1]}`);
    }
  };
  push(mediaId);
  if (media && typeof media === 'object') {
    push(media.id);
    if (media.traktId != null) {
      push(media.traktId);
      push(`${prefix}${media.traktId}`);
    }
  }
  return [...aliases];
}

function lookupStateEntry(stateMap, aliases) {
  if (!stateMap || typeof stateMap !== 'object') {
    return null;
  }
  for (let i = 0; i < aliases.length; i += 1) {
    const entry = stateMap[aliases[i]];
    if (entry) {
      return entry;
    }
  }
  return null;
}

function lookupStateRating(ratingMap, aliases) {
  if (!ratingMap || typeof ratingMap !== 'object') {
    return null;
  }
  for (let i = 0; i < aliases.length; i += 1) {
    if (hasNumericRating(ratingMap[aliases[i]])) {
      return ratingMap[aliases[i]];
    }
  }
  return null;
}

/**
 * Discover NEW-title exclusion for movies.
 * Excludes watched, to-watch (saved), and rated/consumed tracking rows.
 * Missing resolveMovie is irrelevant — tracking map is enough.
 */
export function isMovieExcludedFromDiscover(movieId, moviesState, media = null) {
  const aliases = discoverMediaIdAliases(movieId, 'movie', media);
  const entry = lookupStateEntry(moviesState, aliases);
  if (!entry) {
    return false;
  }
  if (entry.watched) {
    return true;
  }
  if (entry.saved) {
    return true;
  }
  if (hasNumericRating(entry.rating)) {
    return true;
  }
  return false;
}

/**
 * Discover NEW-title exclusion for shows.
 * Excludes watching / caughtUp / completed / dropped / plan-only / rated tracking.
 * Does not require resolveShow hydration — a tracking or showRatings row is enough.
 * resolveShow is only used to classify caughtUp/completed when episode metadata exists.
 */
export function isShowExcludedFromDiscover(
  showId,
  showsState,
  resolveShow,
  showRatings = {},
  media = null
) {
  const aliases = discoverMediaIdAliases(showId, 'show', media);
  const entry = lookupStateEntry(showsState, aliases);
  const ratingAlone = lookupStateRating(showRatings, aliases);

  if (!entry && ratingAlone == null) {
    return false;
  }

  // Any explicit show rating means the title is already known/consumed for discovery.
  if (hasNumericRating(entry?.rating) || ratingAlone != null) {
    return true;
  }

  if (!entry) {
    return false;
  }

  const intent = entry.intent || 'plan';
  if (intent === 'plan' || intent === 'watching' || intent === 'dropped') {
    return true;
  }

  if (Array.isArray(entry.watchedEpisodeIds) && entry.watchedEpisodeIds.length > 0) {
    return true;
  }

  const show = typeof resolveShow === 'function'
    ? (resolveShow(showId) || (media?.id ? resolveShow(media.id) : null) || media)
    : media;
  if (show) {
    const status = deriveShowStatus(show, entry);
    if (status === 'completed' || status === 'caughtUp' || status === 'watching' || status === 'dropped' || status === 'plan') {
      return true;
    }
  }

  // Legacy/partial tracking row: still not a "new" discovery title.
  return true;
}

/**
 * Prefer a positively learned genre pair on the candidate; else best specificity-weighted genre.
 * History-only profiles stay honest: no strong “because you like” genre claims.
 * Returns { type: 'pair'|'genre'|'history', key } or null — never invents thematic similarity.
 */
export function recommendationReasonDescriptor(media, profile) {
  if (!profile?.ready) {
    return null;
  }
  if (profile.confidence === PREFERENCE_CONFIDENCE_HISTORY) {
    return { type: 'history', key: 'watching_history' };
  }
  if (profile.confidence && profile.confidence !== PREFERENCE_CONFIDENCE_RATINGS) {
    return null;
  }
  const genres = mediaGenres(media);
  if (!genres.length) {
    return null;
  }

  // V4.9.6/7: prefer specialty evidence over ultra-broad co-tags (action|drama)
  // so Merlin cites Fantasy and period warfare cites War rather than generic
  // Adventure Drama when specialty coverage is the strong match.
  const distinctiveList = meaningfulDistinctiveGenres(profile);
  const distinctive = new Set(distinctiveList);
  const subgenres = mediaSubgenres(media);
  const genreSet = new Set(genres);
  const subgenreSet = new Set(subgenres);
  let bestPair = null;
  let bestPairScore = 0;
  let bestPairRaw = 0;
  let bestPairGeneric = false;
  for (let i = 0; i < genres.length; i += 1) {
    for (let j = i + 1; j < genres.length; j += 1) {
      const pair = genrePairKey(genres[i], genres[j]);
      if (!pair) {
        continue;
      }
      const pairScore = Number(profile.pairAffinity?.[pair]) || 0;
      if (!(pairScore > 0)) {
        continue;
      }
      const parts = parseGenrePairKey(pair) || [];
      let weight = pairScore;
      const bothUltraBroad = parts.length === 2
        && parts.every((genre) => RELEVANCE_BROAD_GENRES.has(genre));
      const hitDistinctive = parts.some((genre) => distinctive.has(genre));
      const bothSoftOrBroad = parts.length === 2
        && parts.every((genre) => PREFERENCE_SOFT_BROAD_GENRES.has(genre));
      if (bothUltraBroad) {
        weight *= 0.2;
      } else if (hitDistinctive) {
        weight *= 1.45;
      } else if (bothSoftOrBroad) {
        weight *= 0.55;
      }
      if (weight > bestPairScore) {
        bestPairScore = weight;
        bestPairRaw = pairScore;
        bestPair = pair;
        bestPairGeneric = bothUltraBroad || (bothSoftOrBroad && !hitDistinctive);
      }
    }
  }

  // Specialty matched via scoring evidence (e.g. period→war) even when the
  // candidate catalog omits the war/history genre tag.
  let bestSpecialty = null;
  let bestSpecialtyScore = 0;
  distinctiveList.forEach((genre) => {
    if (!candidateMatchesDistinctiveSpecialty(genre, genreSet, subgenreSet, profile)) {
      return;
    }
    let affinity = effectiveGenreAffinity(genre, profile);
    if (!(affinity > 0)) {
      affinity = Number(profile?.genreAffinity?.[genre]) || 0;
    }
    if (!(affinity > 0)) {
      return;
    }
    const weight = affinity * 1.6;
    if (weight > bestSpecialtyScore) {
      bestSpecialtyScore = weight;
      bestSpecialty = genre;
    }
  });

  if (
    bestSpecialty
    && bestSpecialtyScore >= RECOMMEND_REASON_MIN_AFFINITY
    && (bestPairGeneric || !bestPair || bestSpecialtyScore >= bestPairScore)
  ) {
    return { type: 'genre', key: bestSpecialty };
  }

  if (bestPair && (
    bestPairRaw >= RECOMMEND_REASON_MIN_PAIR
    || (distinctive.size > 0 && bestPairScore >= RECOMMEND_REASON_MIN_PAIR)
  )) {
    return { type: 'pair', key: bestPair };
  }

  let bestGenre = null;
  let bestAffinity = 0;
  genres.forEach((genre) => {
    let affinity = effectiveGenreAffinity(genre, profile);
    if (!(affinity > 0)) {
      return;
    }
    if (distinctive.has(genre)) {
      affinity *= 1.35;
    } else if (PREFERENCE_SOFT_BROAD_GENRES.has(genre) || RELEVANCE_BROAD_GENRES.has(genre)) {
      affinity *= 0.45;
    }
    if (affinity > bestAffinity) {
      bestAffinity = affinity;
      bestGenre = genre;
    }
  });
  if (bestSpecialty && bestSpecialtyScore >= bestAffinity && bestSpecialtyScore >= RECOMMEND_REASON_MIN_AFFINITY) {
    return { type: 'genre', key: bestSpecialty };
  }
  if (!bestGenre || bestAffinity < RECOMMEND_REASON_MIN_AFFINITY) {
    return null;
  }
  return { type: 'genre', key: bestGenre };
}

/** @deprecated prefer recommendationReasonDescriptor */
export function recommendationReasonKey(media, profile) {
  const descriptor = recommendationReasonDescriptor(media, profile);
  if (!descriptor) {
    return null;
  }
  return descriptor.type === 'genre' ? descriptor.key : descriptor.key;
}

export function formatRecommendationReason(t, media, profile) {
  const descriptor = recommendationReasonDescriptor(media, profile);
  if (!descriptor || typeof t !== 'function') {
    return null;
  }
  if (descriptor.type === 'history') {
    return t('discover.basedOnWatchingHistory');
  }
  if (descriptor.type === 'pair') {
    const parts = parseGenrePairKey(descriptor.key);
    if (!parts) {
      return null;
    }
    const left = formatGenreLabel(t, parts[0]);
    const right = formatGenreLabel(t, parts[1]);
    if (!left || !right) {
      return null;
    }
    // Prefer readable "Crime Dramas" when drama is one side.
    const dramaSide = parts[0] === 'drama' ? right : parts[1] === 'drama' ? left : null;
    if (dramaSide && (parts[0] === 'drama' || parts[1] === 'drama')) {
      const other = parts[0] === 'drama' ? right : left;
      return t('discover.becauseYouEnjoyCombo', { combo: `${other} ${t('catalog.genres.drama')}s` });
    }
    return t('discover.becauseYouEnjoyCombo', { combo: `${left} & ${right}` });
  }
  const label = formatGenreLabel(t, descriptor.key);
  if (!label) {
    return null;
  }
  return t('discover.becauseYouLike', { genre: label });
}

/** Cold-start / confidence copy for Discover rails and See All. */
export function discoverPreferenceMessage(t, profile) {
  if (!profile || typeof t !== 'function') {
    return null;
  }
  if (profile.ready && profile.confidence === PREFERENCE_CONFIDENCE_HISTORY) {
    return t('discover.basedOnWatchingHistory');
  }
  if (profile.ready) {
    return null;
  }
  if (profile.reason === 'insufficient_history') {
    return t('discover.rateOrWatchMoreToUnlock');
  }
  return profile.mediaKind === 'show'
    ? t('discover.rateShowsToUnlock')
    : t('discover.rateMoviesToUnlock');
}

function distinctiveOverlap(leftGenres, rightGenres) {
  const a = new Set(distinctiveGenres(leftGenres || []));
  const b = new Set(distinctiveGenres(rightGenres || []));
  if (!a.size || !b.size) {
    return 0;
  }
  let hit = 0;
  a.forEach((genre) => {
    if (b.has(genre)) {
      hit += 1;
    }
  });
  return hit / Math.max(a.size, b.size);
}

/**
 * Light relevance-preserving diversification for the Discover rail (≤8).
 * Only runs when the profile has 2+ interest clusters. Never used for Watchlist.
 * Does not promote low-score irrelevance above strong matches (high lambda).
 */
export function diversifyDiscoverRail(rankedItems, {
  limit = DISCOVER_RECOMMEND_RAIL_LIMIT,
  profile = null,
  getMedia = (item) => item,
  getId = (item) => item?.id,
  scoresById = null,
  lambda = DISCOVER_RAIL_DIVERSIFY_LAMBDA,
} = {}) {
  const max = Math.max(0, Number.isFinite(limit) ? limit : DISCOVER_RECOMMEND_RAIL_LIMIT);
  const list = Array.isArray(rankedItems) ? rankedItems : [];
  if (max <= 0 || list.length <= 1) {
    return list.slice(0, max);
  }
  const clusters = Array.isArray(profile?.interestClusters) ? profile.interestClusters.length : 0;
  if (clusters < 2 || max > DISCOVER_RECOMMEND_RAIL_LIMIT) {
    return list.slice(0, max);
  }

  const selected = [];
  const remaining = list.slice();
  while (selected.length < max && remaining.length) {
    let bestIndex = 0;
    let bestValue = -Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const item = remaining[i];
      const id = String(getId(item) || '');
      const media = getMedia(item);
      const relevance = scoresById && id && Number.isFinite(scoresById[id])
        ? scoresById[id]
        : scoreCandidate(media, profile, { id });
      let noveltyPenalty = 0;
      selected.forEach((picked) => {
        const overlap = distinctiveOverlap(mediaGenres(media), mediaGenres(getMedia(picked)));
        if (overlap > noveltyPenalty) {
          noveltyPenalty = overlap;
        }
      });
      const value = lambda * relevance - (1 - lambda) * noveltyPenalty;
      if (value > bestValue) {
        bestValue = value;
        bestIndex = i;
      }
    }
    selected.push(remaining.splice(bestIndex, 1)[0]);
  }
  return selected;
}

/**
 * Strong taste families for Discover coverage (affinity-gated specialties).
 * Co-labels collapse via distinctiveTasteFamily so crime|thriller ≠ two families.
 */
/**
 * V4.9.8: soft (proportional) introduction is for clearly liked secondaries —
 * a lone rating-7 co-interest with weak candidates must not unlock Top8 seats.
 */
export function discoverFamilyAllowsSoftIntro(family, profile) {
  if (!family || !profile) {
    return false;
  }
  if (effectiveGenreAffinity(family, profile) >= DISCOVER_DIVERSITY_MIN_FAMILY_AFFINITY) {
    return true;
  }
  const clusters = Array.isArray(profile.interestClusters) ? profile.interestClusters : [];
  return clusters.some((cluster) => {
    const clusterFamily = distinctiveTasteFamily(cluster?.genres || cluster?.distinctive || []);
    if (clusterFamily !== family) {
      return false;
    }
    const focus = (Array.isArray(cluster.distinctive) && cluster.distinctive[0]) || family;
    const aff = Math.max(
      effectiveGenreAffinity(focus, profile),
      effectiveGenreAffinity(family, profile)
    );
    return Number(cluster?.bestRating) >= 8
      && Number(cluster?.strength) >= 2
      && aff >= DISCOVER_DIVERSITY_CLUSTER_FAMILY_MIN_AFFINITY;
  });
}

export function discoverStrongTasteFamilies(profile) {
  const families = new Set();
  const affinity = profile?.genreAffinity || {};
  Object.keys(affinity).forEach((genre) => {
    if (effectiveGenreAffinity(genre, profile) < DISCOVER_DIVERSITY_MIN_FAMILY_AFFINITY) {
      return;
    }
    if (!distinctiveGenres([genre]).length) {
      return;
    }
    const family = distinctiveTasteFamily([genre]) || genre;
    if (family) {
      families.add(family);
    }
  });
  (Array.isArray(profile?.interestClusters) ? profile.interestClusters : []).forEach((cluster) => {
    const family = distinctiveTasteFamily(cluster?.genres || cluster?.distinctive || []);
    if (!family) {
      return;
    }
    const focus = (Array.isArray(cluster.distinctive) && cluster.distinctive[0])
      || family;
    const focusAff = effectiveGenreAffinity(focus, profile);
    const familyAff = effectiveGenreAffinity(family, profile);
    if (focusAff >= DISCOVER_DIVERSITY_MIN_FAMILY_AFFINITY
      || familyAff >= DISCOVER_DIVERSITY_MIN_FAMILY_AFFINITY) {
      families.add(family);
      return;
    }
    // Cluster-backed secondary: rated ≥8 seeds with real strength.
    if (
      Number(cluster?.bestRating) >= 8
      && Number(cluster?.strength) >= 2
      && Math.max(focusAff, familyAff) >= DISCOVER_DIVERSITY_CLUSTER_FAMILY_MIN_AFFINITY
    ) {
      families.add(family);
    }
  });
  return families;
}

/**
 * Map history↔war into the profile's historical interest key so Vikings-shaped
 * clusters and historical-drama candidates share one proportional bucket.
 */
function discoverCanonicalHistoricalFamily(strongFamilies) {
  if (strongFamilies.has('war')) {
    return 'war';
  }
  if (strongFamilies.has('history')) {
    return 'history';
  }
  return null;
}

function discoverHasHistoricalSignal(media) {
  const genres = mediaGenres(media);
  const subs = mediaSubgenres(media);
  const hasHistSub = subs.some((sub) => (
    DISCOVER_HISTORICAL_SUBGENRE_MARKERS.has(sub)
    || sub.includes('historical')
  ));
  if (hasHistSub || genres.includes('history')) {
    return true;
  }
  // Bare `war` without history/period evidence is often a modern military
  // thriller — leave distinctiveTasteFamily (crime/thriller) intact.
  return genres.includes('war') && (
    genres.includes('history') || hasHistSub
  );
}

function discoverProfileHasAnimatedPositive(profile) {
  if ((Number(profile?.genreAffinity?.anime) || 0) > 0.12) {
    return true;
  }
  if ((Number(profile?.genreAffinity?.animation) || 0) > 0.12) {
    return true;
  }
  const seeds = Array.isArray(profile?.similaritySeeds?.positive)
    ? profile.similaritySeeds.positive
    : [];
  return seeds.some((seed) => {
    const genres = seed?.genres || [];
    return genres.some((genre) => {
      const key = String(genre || '').toLowerCase();
      return key === 'anime' || key === 'animation';
    });
  });
}

/**
 * Discover presentation family. Collapses historical adventure/drama metadata
 * onto the profile's war/history interest when those families are strong —
 * without changing Match / scoring genre affinity. Does not steal crime|war
 * thrillers away from crime.
 */
function discoverRowTasteFamily(row, strongFamilies, profile = null) {
  const media = row?.media || row?.item;
  const genres = mediaGenres(media);
  let family = distinctiveTasteFamily(genres);
  const historicalFamily = discoverCanonicalHistoricalFamily(strongFamilies);
  if (historicalFamily && discoverHasHistoricalSignal(media)) {
    // Remap only when Trakt left the title as adventure/history/war (or
    // unspecific). Crime+war procedurals keep the crime family.
    if (!family
      || family === 'adventure'
      || family === 'history'
      || family === 'war'
      || family === historicalFamily) {
      family = historicalFamily;
    }
  } else if (family === 'history' && strongFamilies.has('war')) {
    family = 'war';
  }
  const animated = genres.includes('anime') || genres.includes('animation');
  const animatedPositive = discoverProfileHasAnimatedPositive(profile);
  // V4.9.8: live-action specialty seats are not filled by anime/animation just
  // because they share fantasy tags. Anime fans (positive animated evidence)
  // still map anime|fantasy onto fantasy when that specialty is strong.
  if (animated && !animatedPositive) {
    if (family === 'anime' || family === 'animation') {
      // keep format family only if the profile actually likes it
    } else if (family && family !== 'anime' && family !== 'animation') {
      family = null;
    }
  } else if (family === 'anime' && strongFamilies.has('fantasy')) {
    // Anime format tag wins alphabetically over fantasy; when the profile's
    // strong interest is fantasy *and* animated taste exists, count with fantasy.
    if (genres.includes('fantasy')) {
      family = 'fantasy';
    }
  }
  if (!family || !strongFamilies.has(family)) {
    return null;
  }
  return family;
}

function discoverRowMatchPercent(row, profile) {
  return buildMatchScoreFromTotal(row?.score, {
    profile,
    media: row?.media || row?.item,
  }).percent;
}

/**
 * Quality gate for presentation promotion — never lifts weak / negative /
 * metadata-thin rows just to fill a family seat.
 */
function isDiscoverCoverageEligible(row, profile, topScore, topMatch) {
  return explainDiscoverCoverageEligibility(row, profile, topScore, topMatch).eligible;
}

function discoverBaseQualityReasons(row, profile, topScore, topMatch) {
  const reasons = [];
  const match = discoverRowMatchPercent(row, profile);
  const scoreGap = Number.isFinite(topScore) && Number.isFinite(row?.score)
    ? topScore - row.score
    : null;
  const matchGap = topMatch != null && match != null ? topMatch - match : null;
  if (!Number.isFinite(row?.score)) {
    reasons.push('non_finite_score');
  }
  if (!(row?.breakdown?.preference > 0)) {
    reasons.push('preference_not_positive');
  }
  if (!(row?.breakdown?.similarity > 0)) {
    reasons.push('similarity_not_positive');
  }
  if (!mediaSubgenres(row?.media || row?.item).length) {
    reasons.push('missing_subgenres');
  }
  if (match == null) {
    reasons.push('match_unavailable');
  }
  return { reasons, match, scoreGap, matchGap };
}

/**
 * Audit helper: hard introduction gate vs global #1.
 * Does not change ranking.
 */
export function explainDiscoverCoverageEligibility(row, profile, topScore, topMatch) {
  const base = discoverBaseQualityReasons(row, profile, topScore, topMatch);
  const reasons = base.reasons.slice();
  if (base.scoreGap != null && base.scoreGap > DISCOVER_DIVERSITY_MAX_SCORE_GAP) {
    reasons.push('raw_score_gap_exceeded');
  }
  if (base.match != null && base.matchGap != null
    && base.matchGap > DISCOVER_DIVERSITY_MATCH_SLACK) {
    reasons.push('match_gap_exceeded');
  }
  return {
    eligible: reasons.length === 0,
    reasons,
    score: Number.isFinite(row?.score) ? row.score : null,
    match: base.match,
    scoreGap: base.scoreGap,
    matchGap: base.matchGap,
    maxScoreGap: DISCOVER_DIVERSITY_MAX_SCORE_GAP,
    maxMatchGap: DISCOVER_DIVERSITY_MATCH_SLACK,
    preference: row?.breakdown?.preference ?? null,
    similarity: row?.breakdown?.similarity ?? null,
    subgenreCount: mediaSubgenres(row?.media || row?.item).length,
  };
}

/**
 * Softer gate for additional seats of a family that already passed the hard
 * introduction check. Still rejects thin/negative rows. Optional familyBest
 * keeps later seats near that family's own quality ceiling.
 */
export function explainDiscoverProportionalEligibility(
  row,
  profile,
  topScore,
  topMatch,
  {
    familyBestScore = null,
    familyBestMatch = null,
    continuity = false,
  } = {}
) {
  const base = discoverBaseQualityReasons(row, profile, topScore, topMatch);
  const reasons = base.reasons.slice();
  const scoreLimit = continuity
    ? DISCOVER_DIVERSITY_CONTINUITY_SCORE_GAP
    : DISCOVER_DIVERSITY_PROPORTIONAL_SCORE_GAP;
  const matchLimit = continuity
    ? DISCOVER_DIVERSITY_CONTINUITY_MATCH_SLACK
    : DISCOVER_DIVERSITY_PROPORTIONAL_MATCH_SLACK;
  if (base.scoreGap != null && base.scoreGap > scoreLimit) {
    reasons.push(continuity ? 'continuity_score_gap_exceeded' : 'proportional_score_gap_exceeded');
  }
  if (base.match != null && base.matchGap != null
    && base.matchGap > matchLimit) {
    reasons.push(continuity ? 'continuity_match_gap_exceeded' : 'proportional_match_gap_exceeded');
  }
  const familyScoreLimit = continuity
    ? DISCOVER_DIVERSITY_CONTINUITY_FAMILY_SCORE_GAP
    : DISCOVER_DIVERSITY_FAMILY_SCORE_GAP;
  const familyMatchLimit = continuity
    ? DISCOVER_DIVERSITY_CONTINUITY_FAMILY_MATCH_SLACK
    : DISCOVER_DIVERSITY_FAMILY_MATCH_SLACK;
  if (Number.isFinite(familyBestScore) && Number.isFinite(row?.score)) {
    const familyScoreGap = familyBestScore - row.score;
    if (familyScoreGap > familyScoreLimit) {
      reasons.push('family_score_gap_exceeded');
    }
  }
  if (familyBestMatch != null && base.match != null) {
    const familyMatchGap = familyBestMatch - base.match;
    if (familyMatchGap > familyMatchLimit) {
      reasons.push('family_match_gap_exceeded');
    }
  }
  return {
    eligible: reasons.length === 0,
    reasons,
    score: Number.isFinite(row?.score) ? row.score : null,
    match: base.match,
    scoreGap: base.scoreGap,
    matchGap: base.matchGap,
    maxScoreGap: scoreLimit,
    maxMatchGap: matchLimit,
    familyMaxScoreGap: familyScoreLimit,
    familyMaxMatchGap: familyMatchLimit,
    continuity: Boolean(continuity),
    preference: row?.breakdown?.preference ?? null,
    similarity: row?.breakdown?.similarity ?? null,
    subgenreCount: mediaSubgenres(row?.media || row?.item).length,
  };
}

/**
 * Interest weight for proportional seat allocation — cluster strength first,
 * affinity fallback. Canonical historical family merges history into war when
 * both are present so Vikings-shaped taste is not split.
 */
function discoverFamilyInterestWeights(profile, qualityFamilies, strongFamilies) {
  const weights = new Map();
  qualityFamilies.forEach((family) => weights.set(family, 0));
  const canonicalHistorical = discoverCanonicalHistoricalFamily(strongFamilies);
  (Array.isArray(profile?.interestClusters) ? profile.interestClusters : []).forEach((cluster) => {
    let family = distinctiveTasteFamily(cluster?.genres || cluster?.distinctive || []);
    if (family === 'history' && canonicalHistorical) {
      family = canonicalHistorical;
    }
    if (!family || !qualityFamilies.has(family)) {
      return;
    }
    const strength = Math.max(0, Number(cluster.strength) || 0);
    weights.set(family, (weights.get(family) || 0) + strength);
  });
  qualityFamilies.forEach((family) => {
    if ((weights.get(family) || 0) > 0) {
      return;
    }
    const affinity = Math.max(0, effectiveGenreAffinity(family, profile));
    weights.set(family, affinity);
  });
  let total = 0;
  weights.forEach((value) => { total += value; });
  const shares = new Map();
  if (!(total > 0)) {
    const equal = 1 / Math.max(1, qualityFamilies.size);
    qualityFamilies.forEach((family) => shares.set(family, equal));
    return { weights, shares, total: qualityFamilies.size };
  }
  qualityFamilies.forEach((family) => {
    shares.set(family, (weights.get(family) || 0) / total);
  });
  return { weights, shares, total };
}

/**
 * Discover-only proportional interest ranking (V4.9.4).
 * Never mutates Match / score on a row. Never used for Watchlist For You /
 * Friends. Mono-interest profiles and pools without a second hard-quality
 * family stay score-sorted. Multi-interest profiles allocate visible seats by
 * relevance × interest-weight × diminishing same-family satiety.
 */
export function diversifyDiscoverRanking(rankedRows, profile, { auditTrace = null } = {}) {
  const list = Array.isArray(rankedRows) ? rankedRows.slice() : [];
  const trace = Array.isArray(auditTrace) ? auditTrace : null;
  const pushTrace = (event) => {
    if (trace) {
      trace.push(event);
    }
  };
  if (!profile?.ready || profile.confidence !== PREFERENCE_CONFIDENCE_RATINGS
    || (profile.interestClusters || []).length < 2
    || list.length <= DISCOVER_DIVERSITY_PROTECTED_TOP + 1) {
    pushTrace({
      type: 'skip',
      reason: !profile?.ready
        ? 'profile_not_ready'
        : profile.confidence !== PREFERENCE_CONFIDENCE_RATINGS
          ? 'confidence_not_ratings'
          : (profile.interestClusters || []).length < 2
            ? 'fewer_than_two_clusters'
            : 'list_too_short',
      clusterCount: (profile?.interestClusters || []).length,
      listLength: list.length,
    });
    return list;
  }

  const strongFamilies = discoverStrongTasteFamilies(profile);
  if (strongFamilies.size < 2) {
    pushTrace({
      type: 'skip',
      reason: 'fewer_than_two_strong_families',
      strongFamilies: [...strongFamilies],
    });
    return list;
  }

  const topScore = list[0]?.score;
  if (!Number.isFinite(topScore)) {
    pushTrace({ type: 'skip', reason: 'top_score_non_finite' });
    return list;
  }
  const topMatch = discoverRowMatchPercent(list[0], profile);
  if (topMatch == null) {
    pushTrace({ type: 'skip', reason: 'top_match_unavailable' });
    return list;
  }

  const familyOf = (row) => discoverRowTasteFamily(row, strongFamilies, profile);

  const familiesWithQuality = new Set();
  const bestByFamily = {};
  list.forEach((row) => {
    const family = familyOf(row);
    const gate = explainDiscoverCoverageEligibility(row, profile, topScore, topMatch);
    // V4.9.8: count proportional-eligible secondaries (not the wider continuity
    // gate) so independent strong interests survive global #1 gaps without
    // promoting weak far fillers into Top8.
    const softIntro = (!gate.eligible && family && discoverFamilyAllowsSoftIntro(family, profile))
      ? explainDiscoverProportionalEligibility(row, profile, topScore, topMatch)
      : null;
    const familyEligible = gate.eligible || Boolean(softIntro?.eligible);
    if (family && (!bestByFamily[family] || row.score > bestByFamily[family].score)) {
      bestByFamily[family] = {
        id: row.id,
        title: row.media?.title || row.item?.title || row.id,
        score: row.score,
        match: gate.match,
        eligible: familyEligible,
        reasons: familyEligible && !gate.eligible
          ? (softIntro?.reasons || gate.reasons)
          : gate.reasons,
        scoreGap: gate.scoreGap,
        matchGap: gate.matchGap,
      };
    }
    if (!familyEligible) {
      return;
    }
    if (family) {
      familiesWithQuality.add(family);
    }
  });
  const interest = discoverFamilyInterestWeights(profile, familiesWithQuality, strongFamilies);
  pushTrace({
    type: 'gate_summary',
    strongFamilies: [...strongFamilies],
    familiesWithQuality: [...familiesWithQuality],
    topScore,
    topMatch,
    maxScoreGap: DISCOVER_DIVERSITY_MAX_SCORE_GAP,
    maxMatchGap: DISCOVER_DIVERSITY_MATCH_SLACK,
    proportionalScoreGap: DISCOVER_DIVERSITY_PROPORTIONAL_SCORE_GAP,
    proportionalMatchSlack: DISCOVER_DIVERSITY_PROPORTIONAL_MATCH_SLACK,
    familyWeights: Object.fromEntries(interest.weights),
    familyShares: Object.fromEntries(
      [...interest.shares].map(([key, value]) => [key, Number(value.toFixed(4))])
    ),
    bestByFamily,
  });
  if (familiesWithQuality.size < 2) {
    pushTrace({
      type: 'skip',
      reason: 'fewer_than_two_quality_families',
      familiesWithQuality: [...familiesWithQuality],
      bestByFamily,
    });
    return list;
  }

  const windowCap = Number.isFinite(DISCOVER_DIVERSITY_VISIBLE_WINDOW)
    ? DISCOVER_DIVERSITY_VISIBLE_WINDOW
    : list.length;
  const windowSize = Math.min(list.length, windowCap);
  const selected = [];
  const remaining = list.slice();
  const familyCounts = new Map();

  const noteFamily = (row) => {
    const family = familyOf(row);
    if (family) {
      familyCounts.set(family, (familyCounts.get(family) || 0) + 1);
    }
  };

  const recentFamilyStreak = (family) => {
    if (!family || !selected.length) {
      return 0;
    }
    let streak = 0;
    for (let i = selected.length - 1; i >= 0; i -= 1) {
      if (familyOf(selected[i]) !== family) {
        break;
      }
      streak += 1;
    }
    return streak;
  };

  // Protect absolute best relevance seat.
  selected.push(remaining.shift());
  noteFamily(selected[0]);
  pushTrace({
    type: 'protect_top',
    id: selected[0]?.id || null,
    family: familyOf(selected[0]),
    score: selected[0]?.score ?? null,
  });

  const uncoveredFamilies = () => [...familiesWithQuality]
    .filter((family) => !(familyCounts.get(family) > 0));

  const candidateSelectable = (candidate, family) => {
    // Only profile quality families may claim interest seats — a high-scoring
    // unrelated documentary must not enter via the hard gap alone.
    if (!(family && familiesWithQuality.has(family))) {
      return { ok: false, mode: null };
    }
    if (isDiscoverCoverageEligible(candidate, profile, topScore, topMatch)) {
      return { ok: true, mode: 'hard' };
    }
    const familyBest = bestByFamily[family] || null;
    const soft = explainDiscoverProportionalEligibility(
      candidate,
      profile,
      topScore,
      topMatch,
      {
        familyBestScore: familyBest?.score ?? null,
        familyBestMatch: familyBest?.match ?? null,
      }
    );
    if (soft.eligible) {
      return { ok: true, mode: 'proportional' };
    }
    return { ok: false, mode: null };
  };

  while (selected.length < windowSize && remaining.length) {
    const uncovered = uncoveredFamilies();
    // First pass: ensure each quality family appears once in the rail.
    // V4.9.8: proportional (not continuity) may introduce a secondary family.
    if (selected.length < DISCOVER_DIVERSITY_RAIL_COVERAGE && uncovered.length) {
      let bestCoverageIndex = -1;
      let bestCoverageScore = -Infinity;
      for (let i = 0; i < remaining.length; i += 1) {
        const candidate = remaining[i];
        const family = familyOf(candidate);
        if (!family || !uncovered.includes(family)) {
          continue;
        }
        const hardOk = isDiscoverCoverageEligible(candidate, profile, topScore, topMatch);
        const softOk = !hardOk
          && discoverFamilyAllowsSoftIntro(family, profile)
          && explainDiscoverProportionalEligibility(
            candidate,
            profile,
            topScore,
            topMatch
          ).eligible;
        if (!hardOk && !softOk) {
          continue;
        }
        if (candidate.score > bestCoverageScore) {
          bestCoverageScore = candidate.score;
          bestCoverageIndex = i;
        }
      }
      if (bestCoverageIndex >= 0) {
        const picked = remaining.splice(bestCoverageIndex, 1)[0];
        selected.push(picked);
        noteFamily(picked);
        pushTrace({
          type: 'coverage_promote',
          slot: selected.length - 1,
          id: picked.id,
          family: familyOf(picked),
          score: picked.score,
          uncoveredBefore: uncovered,
        });
        continue;
      }
      pushTrace({
        type: 'coverage_miss',
        slot: selected.length,
        uncovered,
        note: 'uncovered families remain but no hard-eligible remaining candidate',
      });
    }

    const familyLoad = (family) => {
      const count = familyCounts.get(family) || 0;
      const share = interest.shares.get(family) || 0;
      const expected = Math.max(0.35, (selected.length + 1) * Math.max(share, 0.05));
      return {
        count,
        share,
        expected,
        load: expected > 0 ? count / expected : 0,
      };
    };

    const continuityEligible = (candidate, family) => {
      if (!family || !familiesWithQuality.has(family)) {
        return false;
      }
      if (familyLoad(family).load >= 1) {
        return false;
      }
      const familyBest = bestByFamily[family] || null;
      return explainDiscoverProportionalEligibility(
        candidate,
        profile,
        topScore,
        topMatch,
        {
          familyBestScore: familyBest?.score ?? null,
          familyBestMatch: familyBest?.match ?? null,
          continuity: true,
        }
      ).eligible;
    };

    // Precompute selectable (hard/soft ok) counts per family.
    const selectableByFamily = new Map();
    const okIndices = [];
    const continuityIndices = [];
    remaining.forEach((candidate, index) => {
      const family = familyOf(candidate);
      const gate = candidateSelectable(candidate, family);
      if (gate.ok) {
        okIndices.push(index);
        if (family && familiesWithQuality.has(family)) {
          selectableByFamily.set(family, (selectableByFamily.get(family) || 0) + 1);
        }
        return;
      }
      if (continuityEligible(candidate, family)) {
        continuityIndices.push(index);
      }
    });

    const okHasUnderfilled = okIndices.some((index) => {
      const family = familyOf(remaining[index]);
      return family && familyLoad(family).load < 1;
    });

    let activeIndices;
    if (okIndices.length && okHasUnderfilled) {
      activeIndices = okIndices;
    } else if (okIndices.length && continuityIndices.length) {
      // Quality ok pool is only overfilled families — let continuity holdouts
      // of underfilled interests compete so mono tails can break.
      activeIndices = okIndices.concat(continuityIndices);
    } else if (okIndices.length) {
      activeIndices = okIndices;
    } else if (continuityIndices.length) {
      activeIndices = continuityIndices;
    } else {
      // Score-order fallback, but never promote titles outside the profile's
      // quality families while those families still have remaining rows.
      const qualityRemaining = remaining
        .map((candidate, index) => ({ candidate, index, family: familyOf(candidate) }))
        .filter((row) => row.family && familiesWithQuality.has(row.family));
      activeIndices = qualityRemaining.length
        ? qualityRemaining.map((row) => row.index)
        : remaining.map((_, index) => index);
    }

    // Continuous proportional fill: relevance × underfill − overfill − streak.
    let bestIndex = activeIndices[0] ?? 0;
    let bestValue = -Infinity;
    let bestMeta = null;
    activeIndices.forEach((i) => {
      const candidate = remaining[i];
      const family = familyOf(candidate);
      const gate = candidateSelectable(candidate, family);
      const isContinuity = !gate.ok && continuityIndices.includes(i);
      const relNorm = topScore > 0
        ? Math.max(0, Math.min(1, candidate.score / topScore))
        : 0;
      let interestBoost = 0;
      let streakPenalty = 0;
      let load = 0;
      let share = 0;
      let expected = 0;
      let streak = 0;
      if (family && familiesWithQuality.has(family)) {
        const stats = familyLoad(family);
        load = stats.load;
        share = stats.share;
        expected = stats.expected;
        if ((gate.ok || isContinuity) && load < 1) {
          const uncoverBump = stats.count === 0 ? 1.2 : 1;
          interestBoost = Math.min(1.35, 1.55 * share * (1 - load) * uncoverBump);
        } else if (load >= 1) {
          interestBoost = -DISCOVER_DIVERSITY_OVERFILL_PENALTY
            * Math.min(2.2, (load - 1) + 0.65);
        }
        streak = recentFamilyStreak(family);
        if (streak >= DISCOVER_DIVERSITY_STREAK_SOFT_CAP) {
          let altAvailable = load >= 1 || continuityIndices.length > 0;
          selectableByFamily.forEach((countAlt, otherFamily) => {
            if (otherFamily !== family && countAlt > 0) {
              altAvailable = true;
            }
          });
          if (altAvailable) {
            streakPenalty = DISCOVER_DIVERSITY_STREAK_PENALTY
              * (streak - DISCOVER_DIVERSITY_STREAK_SOFT_CAP + 1);
          }
        }
      }
      const value = DISCOVER_DIVERSITY_PROPORTIONAL_LAMBDA * relNorm
        + (1 - DISCOVER_DIVERSITY_PROPORTIONAL_LAMBDA) * interestBoost
        - streakPenalty;
      if (value > bestValue + 1e-9
        || (Math.abs(value - bestValue) <= 1e-9
          && candidate.score > (remaining[bestIndex]?.score ?? -Infinity))) {
        bestValue = value;
        bestIndex = i;
        bestMeta = {
          family,
          mode: gate.ok ? gate.mode : (isContinuity ? 'continuity' : null),
          relNorm: Number(relNorm.toFixed(4)),
          interestBoost: Number(interestBoost.toFixed(4)),
          streakPenalty: Number(streakPenalty.toFixed(4)),
          streak,
          share: Number(share.toFixed(4)),
          load: Number(load.toFixed(4)),
          expected: Number(expected.toFixed(4)),
        };
      }
    });
    const picked = remaining.splice(bestIndex, 1)[0];
    selected.push(picked);
    noteFamily(picked);
    if (trace && bestMeta) {
      pushTrace({
        type: 'proportional_pick',
        slot: selected.length - 1,
        id: picked.id,
        score: picked.score,
        value: Number(bestValue.toFixed(4)),
        ...bestMeta,
        familyCounts: Object.fromEntries(familyCounts),
      });
    }
  }

  return selected.concat(remaining);
}

/**
 * Rank Discover candidates with preference profile.
 * Excludes already tracked/consumed titles from NEW discovery (rail + See All).
 * Deprioritizes any residual watchlisted items without removing scoring self-guards.
 */
export function buildDiscoverRecommendations(candidates, {
  profile,
  mediaKind = 'movie',
  moviesState = {},
  showsState = {},
  showRatings = {},
  resolveShow,
  limit = DISCOVER_RECOMMEND_RAIL_LIMIT,
  t = null,
  getId = (item) => item?.id,
  getTitle = (item) => item?.title || '',
  getMedia = (item) => item,
  relatedNeighborIds = null,
  /** Discover Recommended only — never enable for Friends/Watchlist For You. */
  applyInterestDiversity = true,
  /** Optional diversity audit event sink (does not change order). */
  diversityAuditTrace = null,
} = {}) {
  const kind = mediaKind === 'show' ? 'show' : 'movie';
  const neighborIds = relatedNeighborIds
    || (Array.isArray(candidates) ? candidates.relatedNeighborIds : null)
    || null;
  const filtered = [];
  const seen = new Set();
  (Array.isArray(candidates) ? candidates : []).forEach((item) => {
    const id = String(getId(item) || '').trim();
    if (!id || seen.has(id)) {
      return;
    }
    const media = getMedia(item);
    if (kind === 'movie' && isMovieExcludedFromDiscover(id, moviesState, media)) {
      return;
    }
    if (kind === 'show' && isShowExcludedFromDiscover(id, showsState, resolveShow, showRatings, media)) {
      return;
    }
    seen.add(id);
    filtered.push(item);
  });

  if (!profile?.ready) {
    return {
      ready: false,
      reason: profile?.reason || 'insufficient_ratings',
      items: [],
      total: 0,
    };
  }

  const rankedDetailed = rankCandidatesDetailed(filtered, {
    profile,
    mode: WATCHLIST_SORT_FOR_YOU,
    getId,
    getTitle,
    getMedia,
    relatedNeighborIds: neighborIds,
  });

  const watchlisted = [];
  const fresh = [];
  rankedDetailed.forEach((row) => {
    const id = row.id;
    const entry = kind === 'movie' ? moviesState?.[id] : showsState?.[id];
    const onList = kind === 'movie' ? isMovieWatchlisted(entry) : isShowWatchlisted(entry);
    if (onList) {
      watchlisted.push(row);
    } else {
      fresh.push(row);
    }
  });
  const diversifiedFresh = applyInterestDiversity
    ? diversifyDiscoverRanking(fresh, profile, { auditTrace: diversityAuditTrace })
    : fresh;
  const orderedFull = [...diversifiedFresh, ...watchlisted];
  const max = Number.isFinite(limit) ? Math.max(0, limit) : orderedFull.length;
  // Rail and See All share the same prefix. Watchlist / Friends skip diversity.
  const ordered = orderedFull.slice(0, max);

  return {
    ready: true,
    reason: null,
    total: orderedFull.length,
    // Same neighbor set used in ranking — diagnostics must rescore with this
    // or reuse row.breakdown; bare rescores omit related boost and look "out of order".
    relatedNeighborIds: Array.isArray(neighborIds)
      ? neighborIds.slice()
      : (neighborIds instanceof Set ? [...neighborIds] : null),
    items: ordered.map((row) => {
      const item = row.item;
      const media = row.media || getMedia(item);
      const id = row.id;
      const descriptor = recommendationReasonDescriptor(media, profile);
      const score = row.score;
      const match = buildMatchScoreFromTotal(score, { profile, media });
      return {
        item,
        id,
        media,
        score,
        breakdown: row.breakdown || null,
        match,
        matchPercent: match.available ? match.percent : null,
        reasonGenre: descriptor?.type === 'genre' ? descriptor.key : descriptor?.key || null,
        reasonDescriptor: descriptor,
        genreLine: typeof t === 'function' ? mediaGenreLine(t, media, { limit: 2 }) : null,
        reason: typeof t === 'function' ? formatRecommendationReason(t, media, profile) : null,
        discoverSources: Array.isArray(item?.discoverSources) ? item.discoverSources : null,
      };
    }),
  };
}
