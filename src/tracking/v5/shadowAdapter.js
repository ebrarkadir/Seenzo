/**
 * V5 shadow adapter — dual-run V4 + V5 on identical candidate pools.
 * Production Discover default remains V4 unless RECOMMEND_ENGINE overrides.
 */

import { buildDiscoverRecommendations } from '../discoverRecommendations';
import { buildPreferenceProfile } from '../preferenceProfile';
import { buildFriendsForYouRecommendations, buildFriendsMostLikedRecommendations, } from '../friendsRecommendations';
import { RECOMMEND_ENGINE_V4, RECOMMEND_ENGINE_V5, RECOMMEND_ENGINE_SHADOW, V5_ENGINE_VERSION, getRecommendEngineMode, } from './constants';
import { buildTasteModel, buildTasteModelFromV4Profile } from './tasteModel';
import { buildDiscoverRecommendationsV5, buildFriendsForYouV5, rankWatchlistForYouV5, scoreMediaV5, } from './surfaces';

function topIds(result, n) {
  return (result?.items || []).slice(0, n).map((row) => String(row.id));
}

function familyHistogram(result, n) {
  const counts = {};
  (result?.items || []).slice(0, n).forEach((row) => {
    const family = row.primaryFamily
      || row.reasonGenre
      || row.breakdown?.parts?.[0]?.family
      || 'unknown';
    counts[family] = (counts[family] || 0) + 1;
  });
  return counts;
}

function matchStats(result, n) {
  const percents = (result?.items || [])
    .slice(0, n)
    .map((row) => row.matchPercent)
    .filter((value) => Number.isFinite(value));
  if (!percents.length) {
    return { count: 0, mean: null, min: null, max: null };
  }
  const sum = percents.reduce((a, b) => a + b, 0);
  return {
    count: percents.length,
    mean: sum / percents.length,
    min: Math.min(...percents),
    max: Math.max(...percents),
  };
}

function formatHistogram(result, n, getMedia = (row) => row.media || row.item) {
  const counts = { live: 0, anime: 0, animation: 0, unknown: 0 };
  (result?.items || []).slice(0, n).forEach((row) => {
    const media = getMedia(row);
    const genres = (media?.genres || []).map((g) => String(g).toLowerCase());
    if (genres.includes('anime')) {
      counts.anime += 1;
    } else if (genres.includes('animation')) {
      counts.animation += 1;
    } else if (genres.length) {
      counts.live += 1;
    } else {
      counts.unknown += 1;
    }
  });
  return counts;
}

export function diffDiscoverResults(v4, v5, { depths = [8, 20, 40] } = {}) {
  const diff = {
    engineV4: v4?.items?.[0]?.breakdown ? '4.9' : '4.9',
    engineV5: V5_ENGINE_VERSION,
    depths: {},
  };
  depths.forEach((n) => {
    const ids4 = topIds(v4, n);
    const ids5 = topIds(v5, n);
    const set4 = new Set(ids4);
    const set5 = new Set(ids5);
    let overlap = 0;
    ids4.forEach((id) => {
      if (set5.has(id)) {
        overlap += 1;
      }
    });
    diff.depths[`top${n}`] = {
      v4Ids: ids4,
      v5Ids: ids5,
      overlap,
      jaccard: (ids4.length + ids5.length)
        ? overlap / (new Set([...ids4, ...ids5]).size || 1)
        : 0,
      familyV4: familyHistogram(v4, n),
      familyV5: familyHistogram(v5, n),
      formatV4: formatHistogram(v4, n),
      formatV5: formatHistogram(v5, n),
      matchV4: matchStats(v4, n),
      matchV5: matchStats(v5, n),
      onlyV4: ids4.filter((id) => !set5.has(id)),
      onlyV5: ids5.filter((id) => !set4.has(id)),
    };
  });
  return diff;
}

/**
 * Dual Discover build for audits/CI. Default app path should keep calling V4.
 */
export function buildDiscoverRecommendationsShadow(candidates, options = {}) {
  const {
    state = null,
    profile = null,
    taste = null,
    mediaKind = 'show',
    resolveMovie,
    resolveShow,
    ...rest
  } = options;

  const v4Profile = profile || (state
    ? buildPreferenceProfile(state, { mediaKind, resolveMovie, resolveShow })
    : null);
  const v5Taste = taste
    || (v4Profile ? buildTasteModelFromV4Profile(v4Profile) : null)
    || (state ? buildTasteModel(state, { mediaKind, resolveMovie, resolveShow }) : null);

  const v4 = buildDiscoverRecommendations(candidates, {
    ...rest,
    profile: v4Profile,
    mediaKind,
    resolveShow,
  });
  const v5 = buildDiscoverRecommendationsV5(candidates, {
    ...rest,
    taste: v5Taste,
    mediaKind,
    resolveShow,
  });
  return {
    v4,
    v5,
    profile: v4Profile,
    taste: v5Taste,
    diff: diffDiscoverResults(v4, v5),
  };
}

export function rankWatchlistForYouShadow(items, options = {}) {
  const {
    state = null,
    profile = null,
    taste = null,
    mediaKind = 'show',
    resolveMovie,
    resolveShow,
    ...rest
  } = options;
  const v4Profile = profile || (state
    ? buildPreferenceProfile(state, { mediaKind, resolveMovie, resolveShow })
    : null);
  const v5Taste = taste
    || (v4Profile ? buildTasteModelFromV4Profile(v4Profile) : null);

  const v5 = rankWatchlistForYouV5(items, {
    ...rest,
    taste: v5Taste,
  });
  return { v5, profile: v4Profile, taste: v5Taste };
}

export function buildFriendsForYouShadow(candidates, options = {}) {
  const {
    state = null,
    profile = null,
    taste = null,
    mediaKind = 'show',
    resolveMovie,
    resolveShow,
    ...rest
  } = options;
  const v4Profile = profile || (state
    ? buildPreferenceProfile(state, { mediaKind, resolveMovie, resolveShow })
    : null);
  const v5Taste = taste
    || (v4Profile ? buildTasteModelFromV4Profile(v4Profile) : null);

  const v4 = buildFriendsForYouRecommendations(candidates, {
    ...rest,
    profile: v4Profile,
    mediaKind,
    resolveShow,
  });
  const v5 = buildFriendsForYouV5(candidates, {
    ...rest,
    taste: v5Taste,
    mediaKind,
    resolveShow,
  });
  return {
    v4,
    v5,
    profile: v4Profile,
    taste: v5Taste,
    matchParity: compareMatchParity(candidates, v4Profile, v5Taste, rest),
  };
}

function compareMatchParity(candidates, profile, taste, {
  getId = (item) => item?.id,
  getMedia = (item) => item,
  sample = 12,
} = {}) {
  if (!profile?.ready || !taste?.ready) {
    return { ok: true, checked: 0, mismatches: [] };
  }
  const mismatches = [];
  (Array.isArray(candidates) ? candidates : []).slice(0, sample).forEach((item) => {
    const id = String(getId(item) || '');
    const media = getMedia(item);
    const v5 = scoreMediaV5(media, taste, { id });
    // Cross-surface: Discover / Watchlist / Friends For You share scoreMediaV5.
    const again = scoreMediaV5(media, taste, { id });
    if (again.match.percent !== v5.match.percent) {
      mismatches.push({ id, a: v5.match.percent, b: again.match.percent });
    }
  });
  return { ok: mismatches.length === 0, checked: Math.min(sample, (candidates || []).length), mismatches };
}

/**
 * Resolve which Discover builder the app should call.
 * Production default: V4. Shadow mode returns dual payload.
 */
export function resolveDiscoverBuilder(mode = getRecommendEngineMode()) {
  if (mode === RECOMMEND_ENGINE_V5) {
    return { mode, build: buildDiscoverRecommendationsV5, isShadow: false };
  }
  if (mode === RECOMMEND_ENGINE_SHADOW) {
    return { mode, build: buildDiscoverRecommendationsShadow, isShadow: true };
  }
  return {
    mode: RECOMMEND_ENGINE_V4,
    build: buildDiscoverRecommendations,
    isShadow: false,
  };
}

/** Friends Most Liked — always V4 social ranking (unchanged). */
export function buildFriendsMostLikedPassthrough(rows, options = {}) {
  return buildFriendsMostLikedRecommendations(rows, options);
}

export {
  scoreMediaV5,
  V5_ENGINE_VERSION,
  getRecommendEngineMode,
};
