import { matchBadgeTone } from '../media/matchBadgeTone';

export function compatibilityScoreTone(score) {
  if (score == null || !Number.isFinite(Number(score))) {
    return matchBadgeTone(null);
  }
  return matchBadgeTone(Number(score));
}

export function descriptorKeyForScore(score) {
  if (score == null || !Number.isInteger(score)) {
    return 'compatibility.descriptor.unavailable';
  }
  const value = Number(score);
  if (value >= 80) return 'compatibility.descriptor.high';
  if (value >= 60) return 'compatibility.descriptor.good';
  if (value >= 40) return 'compatibility.descriptor.mid';
  return 'compatibility.descriptor.low';
}

export function confidenceKey(confidence) {
  if (confidence === 'high') return 'compatibility.confidence.high';
  if (confidence === 'medium') return 'compatibility.confidence.medium';
  if (confidence === 'low') return 'compatibility.confidence.low';
  return null;
}

export function agreementToneKey(tone) {
  if (tone === 'aligned') return 'compatibility.insights.aligned';
  if (tone === 'mixed') return 'compatibility.insights.mixed';
  if (tone === 'divergent') return 'compatibility.insights.divergent';
  return null;
}

export function mapErrorToUiKey(code) {
  if (code === 'auth') return 'compatibility.errors.auth';
  if (code === 'rate_limited') return 'compatibility.errors.rateLimited';
  if (code === 'compatibility_unavailable') return 'compatibility.errors.unavailableService';
  if (code === 'invalid_peer') return 'compatibility.errors.invalidPeer';
  return 'compatibility.errors.temporary';
}

/**
 * Resolve which category object to show for a segment.
 */
export function categoryForSegment(result, segment) {
  if (!result || result.status === 'unavailable') return null;
  if (segment === 'movies') return result.movies;
  if (segment === 'shows') return result.shows;
  return result.overall;
}

/**
 * Geometry for proportional circular progress.
 * Missing scores → progress 0 with hasScore false (neutral ring + dash UI).
 * Never coerce missing → score 0.
 */
export function ringProgressMetrics(score, size = 100, stroke = 8) {
  const safeSize = Math.max(24, Number(size) || 100);
  const safeStroke = Math.max(2, Math.min(safeSize / 4, Number(stroke) || 8));
  const hasScore = Number.isInteger(score);
  const clamped = hasScore ? Math.max(0, Math.min(100, score)) : null;
  const radius = (safeSize - safeStroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = clamped == null ? 0 : clamped / 100;
  const filledLength = circumference * progress;
  const strokeDashoffset = circumference - filledLength;
  return {
    hasScore,
    score: clamped,
    size: safeSize,
    stroke: safeStroke,
    radius,
    circumference,
    progress,
    filledLength,
    strokeDashoffset,
    center: safeSize / 2,
  };
}

export function categoryScoreOrNull(category) {
  if (category?.status === 'available' && Number.isInteger(category.score)) {
    return category.score;
  }
  return null;
}

export function isCategoryAvailable(category) {
  return category?.status === 'available' && Number.isInteger(category.score);
}
