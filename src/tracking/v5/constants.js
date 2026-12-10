/**
 * V5.0 preference / relevance constants.
 * Production V5; V4 remains available to explicit offline comparisons.
 */

export const V5_ENGINE_VERSION = '5.0.2';

export const V5_R_MAX = 2.5;
export const V5_R_SCALE = 2.5;

export const V5_PRIOR_WEIGHT = 0.35;
export const V5_SUPPORT_WEIGHT = 0.65;
export const V5_CONFLICT_WEIGHT = 0.65;
export const V5_TENSION_WEIGHT = 0.50;
// Squared local similarity gives specific evidence more weight than broad co-tags.
export const V5_ASSOCIATION_POWER = 2;
export const V5_GLOBAL_CONFLICT_WEIGHT = 0.65;

/** Weak genre overlap below this does not enter the Active set. */
export const V5_EPS_PRIOR_ACTIVE = 0.20;

/** Thematic threshold to assign a negative seed to an interest. */
export const V5_TAU_ASSIGN = 0.20;

export const V5_RATING_NEUTRAL = 5.5;
// V4 history signals are capped at 0.9 in rating-distance units (0.9/4.5).
export const V5_HISTORY_MAX_SEED_WEIGHT = 0.20;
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

// Minimum net relevance for a Discover recommendation (first positive Match anchor).
export const V5_QUALITY_MIN_R = 0.40;
export const V5_QUALITY_GAP = 1.0;
export const V5_QUALITY_SLACK = 20;
// Protect the visible rail; deeper discovery can broaden gradually without
// permitting arbitrary promotions. All bounds affect order, never Match.
export const V5_PRESENTATION_MATCH_GAP = 12;
export const V5_PRESENTATION_DEEP_MATCH_GAP = 20;

export const V5_LAMBDA_REL = 0.55;
export const V5_LAMBDA_DEFICIT = 0.18;
export const V5_LAMBDA_REDUNDANCY = 0.12;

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

/** Latest engine, independent of old persisted DEV selections. */
export function getRecommendEngineMode() {
  return RECOMMEND_ENGINE_V5;
}
