/**
 * V5 Match calibration — absolute anchors on signed R ∈ [-2.5, 2.5].
 */

import { quantizeMatchTotal, interpolateMatchPercent, MATCH_SCORE_TOTAL_QUANTUM, MATCH_UNAVAILABLE_COLD_START, MATCH_UNAVAILABLE_MISSING_GENRES, MATCH_UNAVAILABLE_NO_SCORE, } from '../seenzoMatchScore';
import { V5_ENGINE_VERSION } from './constants';
import { buildMediaFeatures } from './mediaFeatures';

export const MATCH_SCORE_VERSION_V5 = 5;

export const MATCH_SCORE_ANCHORS_V5 = Object.freeze([
  { total: -2.50, percent: 8 },
  { total: -1.50, percent: 18 },
  { total: -0.80, percent: 28 },
  { total: -0.30, percent: 38 },
  { total: 0.00, percent: 48 },
  { total: 0.40, percent: 58 },
  { total: 0.80, percent: 68 },
  { total: 1.20, percent: 78 },
  { total: 1.60, percent: 86 },
  { total: 1.90, percent: 90 },
  { total: 2.15, percent: 94 },
  { total: 2.50, percent: 98 },
]);

/**
 * Deterministic Match from V5 relevance total R.
 * Same (taste, media features) ⇒ same Match regardless of retrieval surface.
 */
export function buildMatchScoreV5(R, {
  taste = null,
  media = null,
  features = null,
} = {}) {
  if (!taste?.ready) {
    return {
      percent: null,
      available: false,
      reason: MATCH_UNAVAILABLE_COLD_START,
      total: null,
      quantizedTotal: null,
      version: MATCH_SCORE_VERSION_V5,
      engineVersion: V5_ENGINE_VERSION,
    };
  }
  const feat = features || (media ? buildMediaFeatures(media) : null);
  if (!feat?.avail?.G && !(Array.isArray(media?.genres) && media.genres.length)) {
    return {
      percent: null,
      available: false,
      reason: MATCH_UNAVAILABLE_MISSING_GENRES,
      total: Number.isFinite(Number(R)) ? Number(R) : null,
      quantizedTotal: null,
      version: MATCH_SCORE_VERSION_V5,
      engineVersion: V5_ENGINE_VERSION,
    };
  }
  if (!Number.isFinite(Number(R))) {
    return {
      percent: null,
      available: false,
      reason: MATCH_UNAVAILABLE_NO_SCORE,
      total: null,
      quantizedTotal: null,
      version: MATCH_SCORE_VERSION_V5,
      engineVersion: V5_ENGINE_VERSION,
    };
  }
  const quantizedTotal = quantizeMatchTotal(R, MATCH_SCORE_TOTAL_QUANTUM);
  const raw = interpolateMatchPercent(quantizedTotal, MATCH_SCORE_ANCHORS_V5);
  const percent = Math.max(1, Math.min(99, Math.round(raw)));
  return {
    percent,
    available: true,
    reason: null,
    total: Number(R),
    quantizedTotal,
    version: MATCH_SCORE_VERSION_V5,
    engineVersion: V5_ENGINE_VERSION,
  };
}
