/**
 * V5 signed relevance — Active-set aggregation, R_SCALE domain, tension.
 */

import { V5_R_MAX, V5_R_SCALE, V5_PRIOR_WEIGHT, V5_SUPPORT_WEIGHT, V5_CONFLICT_WEIGHT, V5_TENSION_WEIGHT, V5_ASSOCIATION_POWER, V5_GLOBAL_CONFLICT_WEIGHT, V5_EPS_PRIOR_ACTIVE, } from './constants';
import { buildMediaFeatures, metadataConfidence } from './mediaFeatures';
import { sim, compatibility, seedWeight } from './similarity';

function clip(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

function asCandidateFeatures(candidate) {
  if (candidate?.avail && Array.isArray(candidate.genres)) {
    return candidate;
  }
  return buildMediaFeatures(candidate?.raw || candidate?.media || candidate, {
    id: candidate?.id,
    mediaKind: candidate?.mediaKind,
  });
}

function seedEvidence(candidateFeatures, seeds) {
  let best = 0;
  let affinity = 0;
  (seeds || []).forEach((seed) => {
    const seedFeatures = seed.features || seed;
    const weight = Number.isFinite(Number(seed.weight))
      ? Number(seed.weight)
      : seedWeight(seed);
    const similarity = sim(candidateFeatures, seedFeatures);
    affinity = Math.max(affinity, similarity);
    const value = similarity * weight;
    if (value > best) {
      best = value;
    }
  });
  return { weighted: best, affinity };
}

/**
 * Positive prior overlap × interest format/era compatibility.
 */
export function priorOverlap(candidateFeatures, interest) {
  if (!candidateFeatures?.avail?.G || !interest) {
    return 0;
  }
  const genreMass = interest.genreMass instanceof Map
    ? interest.genreMass
    : new Map(Object.entries(interest.genreMass || {}));
  const pairMass = interest.pairMass instanceof Map
    ? interest.pairMass
    : new Map(Object.entries(interest.pairMass || {}));
  const subMass = interest.subMass instanceof Map
    ? interest.subMass
    : new Map(Object.entries(interest.subMass || {}));

  const groups = [];
  if (candidateFeatures.avail.G && genreMass.size) {
    const cand = new Set(candidateFeatures.genres);
    let hit = 0;
    let total = 0;
    genreMass.forEach((mass, genre) => {
      total += mass;
      if (cand.has(genre)) {
        hit += mass;
      }
    });
    groups.push({ w: 0.45, j: total > 0 ? hit / total : 0 });
  }
  if (candidateFeatures.avail.P && pairMass.size) {
    const cand = new Set(candidateFeatures.pairs);
    let hit = 0;
    let total = 0;
    pairMass.forEach((mass, pair) => {
      total += mass;
      if (cand.has(pair)) {
        hit += mass;
      }
    });
    groups.push({ w: 0.30, j: total > 0 ? hit / total : 0 });
  }
  if (candidateFeatures.avail.S && subMass.size) {
    const cand = new Set(candidateFeatures.subgenres);
    let hit = 0;
    let total = 0;
    subMass.forEach((mass, sub) => {
      total += mass;
      if (cand.has(sub)) {
        hit += mass;
      }
    });
    groups.push({ w: 0.25, j: total > 0 ? hit / total : 0 });
  }
  if (!groups.length) {
    return 0;
  }
  let num = 0;
  let den = 0;
  groups.forEach((g) => {
    num += g.w * g.j;
    den += g.w;
  });
  return den > 0 ? num / den : 0;
}

export function interestCompat(candidateFeatures, interest) {
  const seeds = interest?.positiveSeeds || [];
  if (!seeds.length) {
    return 1;
  }
  let best = 0;
  seeds.forEach((seed) => {
    const value = compatibility(candidateFeatures, seed.features || seed);
    if (value > best) {
      best = value;
    }
  });
  return best > 0 ? best : 1;
}

export function priorPos(candidateFeatures, interest) {
  const seeds = interest?.positiveSeeds || [];
  const historyOnly = seeds.length > 0 && seeds.every((seed) => seed.evidenceType === 'history');
  // Normalizing a weak-only genre distribution must not convert it into
  // a confident explicit like. Rated-profile relevance is unchanged.
  const confidence = historyOnly ? Math.max(0, Math.min(1, Number(interest.confidence) || 0)) : 1;
  return priorOverlap(candidateFeatures, interest) * interestCompat(candidateFeatures, interest) * confidence;
}

export function hasEvidence(support, conflict, prior) {
  // Seed evidence always counts. Prior-only requires a strong overlap so
  // generic drama/action tags cannot dilute a specialty Active set.
  return support > 0.02 || conflict > 0.02 || prior >= V5_EPS_PRIOR_ACTIVE;
}

export function interestCore({ prior, support, conflict }) {
  // Tension prevents unjustified highs when both sides fire. When positives at
  // least match negatives (corroborated likes vs one near-duplicate dislike),
  // soften tension so Scenario-B-style HotD/RoP retention is possible without
  // special-casing titles.
  let tension = Math.min(support, conflict);
  if (support >= conflict) {
    tension *= 0.35;
  }
  return clip(
    V5_PRIOR_WEIGHT * prior
    + V5_SUPPORT_WEIGHT * support
    - V5_CONFLICT_WEIGHT * conflict
    - V5_TENSION_WEIGHT * tension,
    -1,
    1
  );
}

/**
 * Signed relevance R(c) ∈ [-R_MAX, R_MAX].
 * Zero evidence ⇒ R = 0. Related neighbors never enter.
 */
export function scoreRelevance(candidate, taste, { features = null } = {}) {
  if (!taste?.ready) {
    return {
      R: 0,
      available: false,
      reason: taste?.reason || 'cold_start',
      interestPart: 0,
      globalPart: 0,
      unc: 1,
      active: [],
      primaryInterestId: null,
      primaryFamily: null,
      parts: [],
    };
  }

  const candidateFeatures = features || asCandidateFeatures(candidate);
  const unc = candidateFeatures?.avail?.G
    ? metadataConfidence(candidateFeatures)
    : 0.70;
  const globalConflict = seedEvidence(candidateFeatures, taste.globalNegatives || []).weighted;
  const globalPart = -V5_GLOBAL_CONFLICT_WEIGHT * globalConflict;

  const active = [];
  (taste.interests || []).forEach((interest) => {
    if (!interest.eligible) {
      return;
    }
    const positive = seedEvidence(candidateFeatures, interest.positiveSeeds);
    const negative = seedEvidence(candidateFeatures, interest.negativeSeeds);
    const support = positive.weighted;
    const conflict = negative.weighted;
    const prior = priorPos(candidateFeatures, interest);
    if (!hasEvidence(support, conflict, prior)) {
      return;
    }
    const core = interestCore({ prior, support, conflict });
    active.push({
      interest,
      id: interest.id,
      family: interest.family,
      importance: interest.importance,
      affinity: Math.max(positive.affinity, negative.affinity),
      support,
      conflict,
      prior,
      core,
      contrib: core,
    });
  });

  // Profile importance is a presentation share, not a candidate-fit multiplier.
  // Normalize candidate-local association across active interests.
  let interestPart = 0;
  if (active.length) {
    const Z = active.reduce((sum, row) => sum + row.affinity ** V5_ASSOCIATION_POWER, 0);
    if (Z > 0) {
      interestPart = active.reduce((sum, row) => sum + (row.affinity ** V5_ASSOCIATION_POWER / Z) * row.core, 0);
    }
  }

  // Both assigned and unassigned negative evidence use the same core units.
  const R_raw = (interestPart + globalPart) * V5_R_SCALE;
  const R = clip(R_raw * unc, -V5_R_MAX, V5_R_MAX);

  // Attribute recommendations to the interest that contributes the most
  // positive candidate-local evidence, not the most popular profile family.
  // For conflict-only rows keep a diagnostic association, never a positive reason.
  const anyPositive = active.some((row) => row.core > 0);
  let primary = null;
  active.forEach((row) => {
    const score = anyPositive
      ? row.affinity ** V5_ASSOCIATION_POWER * Math.max(0, row.core)
      : row.affinity;
    if (!primary || score > primary.score || (score === primary.score && row.family < primary.family)) {
      primary = { score, family: row.family, id: row.id };
    }
  });

  return {
    R,
    available: true,
    reason: null,
    interestPart,
    globalPart,
    globalConflict,
    unc,
    active,
    primaryInterestId: primary?.id || null,
    primaryFamily: primary?.family || null,
    features: candidateFeatures,
    parts: active.map((row) => ({
      interestId: row.id,
      family: row.family,
      support: row.support,
      conflict: row.conflict,
      prior: row.prior,
      core: row.core,
      importance: row.importance,
      affinity: row.affinity,
      associationWeight: row.affinity ** V5_ASSOCIATION_POWER,
    })),
  };
}

/** Analytic reachable bounds helper for tests. */
export function relevanceDomainBounds() {
  return {
    coreMin: -V5_CONFLICT_WEIGHT,
    coreMax: 1,
    interestPartMin: -V5_CONFLICT_WEIGHT,
    interestPartMax: 1,
    globalPartMin: -V5_GLOBAL_CONFLICT_WEIGHT,
    globalPartMax: 0,
    R_SCALE: V5_R_SCALE,
    R_MAX: V5_R_MAX,
    reachableMax: V5_R_MAX,
    // The combined assigned + global terms are clipped at this bound.
    lowerBound: -V5_R_MAX,
    negativeOnlyGlobalMin: -V5_GLOBAL_CONFLICT_WEIGHT * V5_R_SCALE,
    zeroEvidence: 0,
  };
}
