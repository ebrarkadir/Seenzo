/**
 * Shared display helpers for recommendation poster cards (rails + See All).
 * Presentation only — does not change ranking or scoring.
 */

export function formatCommunityRating(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Number(value.toFixed(1));
}

/** Year · genres for the compact meta line (rating is rendered separately). */
export function buildRecommendationMetaLine(media, genreLine) {
  const parts = [media?.year ?? null, genreLine || null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** Structured card meta for recommendation PosterTile variant. */
export function buildRecommendationCardMeta(t, media, genreLine) {
  return {
    metaLine: buildRecommendationMetaLine(media, genreLine),
    rating: formatCommunityRating(media?.communityRating),
  };
}

/** @deprecated Prefer buildRecommendationCardMeta for recommendation cards. */
export function buildRecommendationMeta(t, media, genreLine) {
  const { metaLine, rating } = buildRecommendationCardMeta(t, media, genreLine);
  const parts = [
    metaLine,
    rating != null && typeof t === 'function'
      ? t('trakt.communityRatingShort', {
        rating,
        defaultValue: String(rating),
      })
      : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
