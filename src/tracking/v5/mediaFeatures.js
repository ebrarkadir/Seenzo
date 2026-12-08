/**
 * V5 MediaFeatures — genres / pairs / subs / themes / format / era + availability.
 */

import { mediaGenres, genrePairKey, } from '../preferenceProfile';
import { mediaSubgenres, mediaOverviewTokens, distinctiveGenres, distinctiveTasteFamily, hasHistoricalPeriodSignal, hasHistoricalWarfareFraming, hasModernMilitarySignal, } from '../itemSimilarity';

function buildPairList(genres) {
  const pairs = [];
  const list = Array.isArray(genres) ? genres : [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const key = genrePairKey(list[i], list[j]);
      if (key) {
        pairs.push(key);
      }
    }
  }
  return pairs;
}

export function detectFormat(genres) {
  const set = new Set(Array.isArray(genres) ? genres : []);
  if (set.has('anime')) {
    return 'anime';
  }
  if (set.has('animation')) {
    return 'animation';
  }
  if (!set.size) {
    return 'unknown';
  }
  return 'live';
}

export function detectEraFlags(genres, subgenres) {
  const genreSet = new Set(Array.isArray(genres) ? genres : []);
  const subSet = new Set(Array.isArray(subgenres) ? subgenres : []);
  return {
    historicalPeriod: hasHistoricalPeriodSignal(subSet),
    historicalWarfare: hasHistoricalWarfareFraming(genreSet, subSet),
    modernMilitary: hasModernMilitarySignal(subSet),
  };
}

/**
 * Build canonical MediaFeatures for a media object.
 */
export function buildMediaFeatures(media, { id = null, mediaKind = null } = {}) {
  const genres = mediaGenres(media);
  const subgenres = mediaSubgenres(media);
  const pairs = buildPairList(genres);
  const themeTokens = mediaOverviewTokens(media);
  const format = detectFormat(genres);
  const eraFlags = detectEraFlags(genres, subgenres);
  const distinctive = distinctiveGenres(genres);
  const family = distinctiveTasteFamily(genres) || null;

  return {
    id: id != null ? String(id) : (media?.id != null ? String(media.id) : null),
    mediaKind: mediaKind || null,
    title: media?.title || media?.name || null,
    genres,
    subgenres,
    pairs,
    themeTokens,
    format,
    eraFlags,
    distinctive,
    family,
    avail: {
      G: genres.length > 0,
      P: pairs.length > 0,
      S: subgenres.length > 0,
      T: themeTokens.length > 0,
    },
    hasOverview: Boolean(
      (typeof media?.overview === 'string' && media.overview.trim())
      || (typeof media?.synopsis === 'string' && media.synopsis.trim())
    ),
    raw: media || null,
  };
}

export function metadataConfidence(features) {
  if (!features?.avail?.G) {
    return 0;
  }
  let unc = 1;
  if (!features.avail.S) {
    unc -= 0.15;
  }
  if (!features.hasOverview && !features.avail.T) {
    unc -= 0.15;
  }
  return Math.max(0.70, unc);
}
