/**
 * V5.0 shadow engine public surface.
 * Production default remains V4.9.8 — import shadow adapters explicitly.
 */

export * from './constants';
export * from './mediaFeatures';
export * from './similarity';
export * from './tasteModel';
export * from './relevance';
export * from './matchV5';
export * from './present';
export * from './reasons';
export * from './surfaces';
export {
  buildDiscoverRecommendationsShadow,
  rankWatchlistForYouShadow,
  buildFriendsForYouShadow,
  resolveDiscoverBuilder,
  buildFriendsMostLikedPassthrough,
  diffDiscoverResults,
} from './shadowAdapter';
