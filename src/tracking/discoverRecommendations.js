import { formatGenreLabel, mediaGenreLine } from '../data/labels';
import { distinctiveGenres, mediaSubgenres } from './itemSimilarity';
import { PREFERENCE_CONFIDENCE_HISTORY, PREFERENCE_CONFIDENCE_RATINGS, WATCHLIST_SORT_FOR_YOU, effectiveGenreAffinity, genrePairKey, mediaGenres, parseGenrePairKey, rankCandidatesDetailed, scoreCandidate } from './preferenceProfile';
import { buildMatchScoreFromTotal } from './seenzoMatchScore';
import { deriveShowStatus } from './status';
import { isMovieWatchlisted, isShowWatchlisted } from './watchlist';

/** Compact Discover rail — short preview only. */
export const DISCOVER_RECOMMEND_RAIL_LIMIT = 8;
/** MMR lambda for Discover rail diversification (relevance vs interest novelty). */
export const DISCOVER_RAIL_DIVERSIFY_LAMBDA = 0.78;
/** Keep the proven top five untouched; introduce only confirmed secondary tastes. */
export const DISCOVER_DIVERSITY_PROTECTED_TOP = 5;
export const DISCOVER_DIVERSITY_INTERVAL = 5;
export const DISCOVER_DIVERSITY_MAX_SCORE_GAP = 0.12;
export const DISCOVER_DIVERSITY_LOOKAHEAD = 14;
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

  let bestPair = null;
  let bestPairScore = 0;
  for (let i = 0; i < genres.length; i += 1) {
    for (let j = i + 1; j < genres.length; j += 1) {
      const pair = genrePairKey(genres[i], genres[j]);
      if (!pair) {
        continue;
      }
      const pairScore = Number(profile.pairAffinity?.[pair]) || 0;
      if (pairScore > bestPairScore) {
        bestPairScore = pairScore;
        bestPair = pair;
      }
    }
  }
  if (bestPair && bestPairScore >= RECOMMEND_REASON_MIN_PAIR) {
    return { type: 'pair', key: bestPair };
  }

  let bestGenre = null;
  let bestAffinity = 0;
  genres.forEach((genre) => {
    const affinity = effectiveGenreAffinity(genre, profile);
    if (affinity > bestAffinity) {
      bestAffinity = affinity;
      bestGenre = genre;
    }
  });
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
 * Conservative Discover-only reordering. Never changes any item's score or
 * Watchlist For You order. The first five items are frozen. At most one item
 * from the next 14 can move into each later five-item window, and only if:
 * - the user has distinct positive interest clusters,
 * - its total is within 0.12 AND its displayed fit index is identical,
 * - it has real thematic metadata and a positively learned DISTINCTIVE genre,
 * - that genre has not appeared among the preceding five recommendations.
 * Missing/unclear evidence means no move; no random or genre-specific rules.
 * Apply before slicing so rail and See All have the same prefix.
 */
export function diversifyDiscoverRanking(rankedRows, profile) {
  const list = Array.isArray(rankedRows) ? rankedRows.slice() : [];
  if (!profile?.ready || profile.confidence !== PREFERENCE_CONFIDENCE_RATINGS
    || (profile.interestClusters || []).length < 2
    || list.length <= DISCOVER_DIVERSITY_PROTECTED_TOP + 1) return list;
  const positivelyLearned = new Set(Object.keys(profile.genreAffinity || {})
    .filter((genre) => effectiveGenreAffinity(genre, profile) >= 0.15));
  const tasteFamilies = new Set([...positivelyLearned]
    .filter((genre) => distinctiveGenres([genre]).length));
  if (tasteFamilies.size < 2) return list;

  const signature = (row) => distinctiveGenres(mediaGenres(row?.media || row?.item))
    .filter((genre) => tasteFamilies.has(genre));
  for (let slot = DISCOVER_DIVERSITY_PROTECTED_TOP;
    slot < list.length && slot < 25; slot += DISCOVER_DIVERSITY_INTERVAL) {
    const reference = list[slot];
    if (!Number.isFinite(reference?.score)) continue;
    const displayed = buildMatchScoreFromTotal(reference.score, {
      profile, media: reference.media || reference.item,
    }).percent;
    if (displayed == null) continue;
    const recent = new Set(list.slice(Math.max(0, slot - DISCOVER_DIVERSITY_INTERVAL), slot)
      .flatMap(signature));
    let selectedIndex = -1;
    let selectedNovelty = 0;
    const end = Math.min(list.length, slot + DISCOVER_DIVERSITY_LOOKAHEAD);
    for (let i = slot + 1; i < end; i += 1) {
      const candidate = list[i];
      if (!Number.isFinite(candidate?.score)
        || reference.score - candidate.score > DISCOVER_DIVERSITY_MAX_SCORE_GAP) break;
      const families = signature(candidate);
      const newFamilies = families.filter((genre) => !recent.has(genre));
      if (!newFamilies.length || !mediaSubgenres(candidate.media || candidate.item).length) continue;
      // Do not put a lower visible fit index above a higher one.
      const candidateDisplayed = buildMatchScoreFromTotal(candidate.score, {
        profile, media: candidate.media || candidate.item,
      }).percent;
      if (candidateDisplayed !== displayed) continue;
      // The item must also have positive ranking evidence, not just a coincidental tag.
      if (!(candidate.breakdown?.preference > 0) || !(candidate.breakdown?.similarity > 0)) continue;
      const novelty = newFamilies.length;
      if (novelty > selectedNovelty) {
        selectedIndex = i;
        selectedNovelty = novelty;
      }
    }
    if (selectedIndex >= 0) {
      list.splice(slot, 0, list.splice(selectedIndex, 1)[0]);
    }
  }
  return list;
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
  const orderedFull = [...diversifyDiscoverRanking(fresh, profile), ...watchlisted];
  const max = Number.isFinite(limit) ? Math.max(0, limit) : orderedFull.length;
  // Rail and See All use the same guarded diversified prefix. Watchlist is unchanged.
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
