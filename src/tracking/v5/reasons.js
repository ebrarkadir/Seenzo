/**
 * V5 recommendation reasons — derived from Active interest contributions.
 */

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
      const sa = (a.importance || 0) * Math.max(0, a.core || 0);
      const sb = (b.importance || 0) * Math.max(0, b.core || 0);
      if (sb !== sa) {
        return sb - sa;
      }
      return String(a.family).localeCompare(String(b.family));
    })[0];

  if (!best || !(best.core > 0)) {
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
  const genre = interest?.retrievalKeys?.[0] || best.family;
  return {
    type: 'interest',
    key: genre,
    family: best.family,
    label: best.family,
    support: best.support,
    prior: best.prior,
  };
}

export function formatReasonV5(reason, t = null) {
  if (!reason || reason.type === 'none') {
    return null;
  }
  if (typeof t === 'function') {
    if (reason.type === 'interest' && reason.key) {
      return t('discover.reasonBecauseYouLike', { genre: reason.key });
    }
    if (reason.type === 'conflict') {
      return t('discover.reasonMixedSignals') || null;
    }
  }
  if (reason.type === 'interest' && reason.family) {
    return `Because you like ${reason.family}`;
  }
  return null;
}
