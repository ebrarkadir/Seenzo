/**
 * V5 similarity — thematic (content) × compat (format/era). Same for pos and neg.
 */

import { V5_THEMATIC_WEIGHTS, V5_FORMAT_MISMATCH, V5_FORMAT_ANIME_ANIMATION_MISMATCH, V5_ERA_MISMATCH, V5_HISTORY_MAX_SEED_WEIGHT, } from './constants';
import { buildMediaFeatures } from './mediaFeatures';

function asFeatures(input) {
  if (!input) {
    return null;
  }
  if (input.avail && Array.isArray(input.genres)) {
    return input;
  }
  return buildMediaFeatures(input.raw || input, {
    id: input.id,
    mediaKind: input.mediaKind,
  });
}

export function jaccardSets(left, right) {
  const a = left instanceof Set ? left : new Set(left || []);
  const b = right instanceof Set ? right : new Set(right || []);
  if (!a.size && !b.size) {
    return 0;
  }
  let inter = 0;
  a.forEach((value) => {
    if (b.has(value)) {
      inter += 1;
    }
  });
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Thematic overlap renormalized over mutually available feature groups.
 * Missing groups are dropped — never zero-penalized twice.
 */
export function thematicSimilarity(leftInput, rightInput, weights = V5_THEMATIC_WEIGHTS) {
  const left = asFeatures(leftInput);
  const right = asFeatures(rightInput);
  if (!left || !right) {
    return 0;
  }
  const groups = [
    { key: 'G', w: weights.G, left: left.genres, right: right.genres, availL: left.avail.G, availR: right.avail.G },
    { key: 'P', w: weights.P, left: left.pairs, right: right.pairs, availL: left.avail.P, availR: right.avail.P },
    { key: 'S', w: weights.S, left: left.subgenres, right: right.subgenres, availL: left.avail.S, availR: right.avail.S },
    { key: 'T', w: weights.T, left: left.themeTokens, right: right.themeTokens, availL: left.avail.T, availR: right.avail.T },
  ];
  let num = 0;
  let den = 0;
  groups.forEach((group) => {
    if (!group.availL || !group.availR) {
      return;
    }
    const j = jaccardSets(group.left, group.right);
    num += group.w * j;
    den += group.w;
  });
  if (den <= 0) {
    return 0;
  }
  return num / den;
}

export function formatCompat(leftInput, rightInput) {
  const left = asFeatures(leftInput);
  const right = asFeatures(rightInput);
  if (!left || !right) {
    return 1;
  }
  const a = left.format || 'unknown';
  const b = right.format || 'unknown';
  if (a === 'unknown' || b === 'unknown' || a === b) {
    return 1;
  }
  const animated = (f) => f === 'anime' || f === 'animation';
  if (animated(a) !== animated(b)) {
    return V5_FORMAT_MISMATCH;
  }
  if ((a === 'anime' && b === 'animation') || (a === 'animation' && b === 'anime')) {
    return V5_FORMAT_ANIME_ANIMATION_MISMATCH;
  }
  return 1;
}

export function eraCompat(leftInput, rightInput) {
  const left = asFeatures(leftInput);
  const right = asFeatures(rightInput);
  if (!left?.eraFlags || !right?.eraFlags) {
    return 1;
  }
  const l = left.eraFlags;
  const r = right.eraFlags;
  if (l.historicalWarfare && r.modernMilitary) {
    return V5_ERA_MISMATCH;
  }
  if (r.historicalWarfare && l.modernMilitary) {
    return V5_ERA_MISMATCH;
  }
  if (l.historicalPeriod && r.modernMilitary && (l.historicalWarfare || left.genres?.includes('war'))) {
    return V5_ERA_MISMATCH;
  }
  if (r.historicalPeriod && l.modernMilitary && (r.historicalWarfare || right.genres?.includes('war'))) {
    return V5_ERA_MISMATCH;
  }
  return 1;
}

export function compatibility(leftInput, rightInput) {
  return formatCompat(leftInput, rightInput) * eraCompat(leftInput, rightInput);
}

/**
 * Final seed similarity — identical for positive and negative seeds.
 * Format alone never creates thematic similarity.
 */
export function sim(leftInput, rightInput) {
  return thematicSimilarity(leftInput, rightInput) * compatibility(leftInput, rightInput);
}

export function seedWeight(seed) {
  if (seed?.evidenceType === 'history') {
    const weight = Number(seed.historyWeight);
    return Number.isFinite(weight) ? Math.max(0, Math.min(V5_HISTORY_MAX_SEED_WEIGHT, weight)) : 0;
  }
  const rating = Number(seed?.rating);
  if (!Number.isFinite(rating)) {
    return 0;
  }
  const mag = Math.min(1, Math.abs(rating - 5.5) / 4.5);
  const confidence = Number.isFinite(Number(seed?.ratingConfidence))
    ? Number(seed.ratingConfidence)
    : (Number.isFinite(Number(seed?.confidence)) ? Number(seed.confidence) : 1);
  return mag * Math.max(0, Math.min(1, confidence));
}
