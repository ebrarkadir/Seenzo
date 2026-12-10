/**
 * V5 recommendation engine public surface.
 * V5 is the default; V4 comparison adapters remain explicitly available.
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
