/**
 * V5.0 preference / relevance constants.
 * Production default remains V4.9.8 — these apply only to the shadow engine.
 */

export const V5_ENGINE_VERSION = '5.0.0';

export const V5_R_MAX = 2.5;
export const V5_R_SCALE = 2.5;

export const V5_PRIOR_WEIGHT = 0.35;
export const V5_SUPPORT_WEIGHT = 0.65;
export const V5_CONFLICT_WEIGHT = 0.65;
export const V5_TENSION_WEIGHT = 0.50;
export const V5_GLOBAL_CONFLICT_WEIGHT = 0.65;

/** Weak genre overlap below this does not enter the Active set. */
export const V5_EPS_PRIOR_ACTIVE = 0.20;

/** Thematic threshold to assign a negative seed to an interest. */
export const V5_TAU_ASSIGN = 0.20;

export const V5_RATING_NEUTRAL = 5.5;
export const V5_UNC_FLOOR = 0.70;
export const V5_UNC_SUBGENRE_PENALTY = 0.15;
export const V5_UNC_OVERVIEW_PENALTY = 0.15;

export const V5_THEMATIC_WEIGHTS = Object.freeze({
  G: 0.40,
  P: 0.25,
  S: 0.25,
  T: 0.10,
});

export const V5_FORMAT_MISMATCH = 0.55;
export const V5_FORMAT_ANIME_ANIMATION_MISMATCH = 0.70;
export const V5_ERA_MISMATCH = 0.52;

export const V5_QUALITY_GAP = 1.0;
export const V5_QUALITY_SLACK = 20;

export const V5_LAMBDA_REL = 0.55;
export const V5_LAMBDA_DEFICIT = 0.35;
export const V5_LAMBDA_REDUNDANCY = 0.25;

export const V5_STREAK_SOFT_CAP = 2;
export const V5_MIN_ALTERNATIVES_FOR_STREAK = 2;

export const V5_MIN_RATED_WITH_GENRES = 3;
export const V5_POS_RATING_MIN = 7;
export const V5_NEG_RATING_MAX = 4;

export const V5_STRENGTH_SCALE = 4.0;
export const V5_MAX_INTERESTS = 4;

export const RECOMMEND_ENGINE_V4 = 'v4';
export const RECOMMEND_ENGINE_V5 = 'v5';
export const RECOMMEND_ENGINE_SHADOW = 'shadow';

/** Runtime flag — production default is always v4 unless explicitly set. */
export function getRecommendEngineMode() {
  if (typeof globalThis !== 'undefined' && globalThis.__SEENZO_RECOMMEND_ENGINE) {
    return String(globalThis.__SEENZO_RECOMMEND_ENGINE);
  }
  return RECOMMEND_ENGINE_V4;
}
