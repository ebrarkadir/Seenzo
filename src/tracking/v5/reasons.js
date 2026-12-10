/**
 * V5 recommendation reasons — derived from Active interest contributions.
 */

import { formatGenreLabel } from '../../data/labels';
import { V5_QUALITY_MIN_R } from './constants';

export function recommendationReasonV5(relevanceResult, taste) {
  if (!relevanceResult?.available) {
    return {
      type: 'none',
      key: null,
      family: null,
      label: null,
    };
  }
  const parts = Array.isArray(relevanceResult.parts) ? relevanceResult.parts : [];
  const best = parts
    .slice()
    .sort((a, b) => {
      const sa = (a.associationWeight || 0) * Math.max(0, a.core || 0);
      const sb = (b.associationWeight || 0) * Math.max(0, b.core || 0);
      if (sb !== sa) {
        return sb - sa;
      }
      return String(a.family).localeCompare(String(b.family));
    })[0];

  if (!best || !(best.core > 0) || !(relevanceResult.R > 0)) {
    if (relevanceResult.globalConflict > 0.2) {
      return {
        type: 'conflict',
        key: 'global',
        family: null,
        label: 'conflicts_with_dislikes',
      };
    }
    return {
      type: 'none',
      key: null,
      family: relevanceResult.primaryFamily || null,
      label: null,
    };
  }

  const interest = (taste?.interests || []).find((item) => item.id === best.interestId);
  const seeds = interest?.positiveSeeds || [];
  if (seeds.length > 0 && seeds.every((seed) => seed.evidenceType === 'history')) {
    return { type: 'history', key: null, family: best.family };
  }
  const genres = relevanceResult.features?.genres || [];
  const distinctive = relevanceResult.features?.distinctive || [];
  // Family membership is a ranking association, not a claim about a title's
  // metadata. Explain actual genre overlap; otherwise use neutral ratings copy.
  let genre = genres.includes(best.family) ? best.family : null;
  if (!genre && interest?.genreMass instanceof Map) {
    genre = distinctive.filter((key) => interest.genreMass.has(key))
      .sort((a, b) => interest.genreMass.get(b) - interest.genreMass.get(a) || a.localeCompare(b))[0] || null;
  }
  if (!genre || relevanceResult.R < V5_QUALITY_MIN_R) {
    return { type: 'ratings', key: null, family: best.family };
  }
  return {
    type: 'interest', key: genre, family: best.family, label: genre,
    support: best.support, prior: best.prior,
  };
}

function reasonText(t, key, fallback, values = {}) {
  if (typeof t === 'function') {
    const text = t(key, values);
    if (typeof text === 'string' && text.trim() && text !== key) return text;
  }
  return fallback;
}

export function formatReasonV5(reason, t = null) {
  if (!reason) return null;
  if (reason.type === 'history') return reasonText(t, 'discover.basedOnWatchingHistory', 'Based on your watching history');
  if (reason.type === 'ratings') return reasonText(t, 'discover.basedOnRatings', 'Based on your ratings');
  if (reason.type !== 'interest' || !reason.key) return null;
  const genre = formatGenreLabel(t, reason.key);
  if (!genre) return null;
  return reasonText(t, 'discover.becauseYouLike', `Because you like ${genre}`, { genre });
}
