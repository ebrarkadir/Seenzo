/** Latest V5 production routing; V4 retained only for explicit offline comparisons. */
import { RECOMMEND_ENGINE_V5, V5_ENGINE_VERSION } from './v5/constants';

const engineInfo = Object.freeze({
  mode: RECOMMEND_ENGINE_V5,
  revision: V5_ENGINE_VERSION,
  label: `V${V5_ENGINE_VERSION}`,
  isV5: true,
});

// Existing Discover screens use this stable descriptor in their retrieval keys.
export function useRecommendEngine() {
  return engineInfo;
}

function tasteFor(profile, taste) {
  if (taste) return taste;
  const { buildTasteModelFromV4Profile } = require('./v5/tasteModel');
  return buildTasteModelFromV4Profile(profile);
}

export function buildDiscoverRecommendationsRuntime(candidates, options = {}) {
  const { engineKey: _engineKey, engineMode: _engineMode, profile, taste, ...rest } = options;
  const { buildDiscoverRecommendationsV5 } = require('./v5/surfaces');
  const result = buildDiscoverRecommendationsV5(candidates, { ...rest, taste: tasteFor(profile, taste) });
  return { ...result, engineMode: engineInfo.mode, engineLabel: `V${result.engineVersion}` };
}

export function rankWatchlistForYouRuntime(items, options = {}) {
  const { profile, taste, ...rest } = options;
  const { rankWatchlistForYouV5 } = require('./v5/surfaces');
  return rankWatchlistForYouV5(items, { ...rest, taste: tasteFor(profile, taste) });
}

export function buildFriendsForYouRecommendationsRuntime(candidates, options = {}) {
  // Preserve the existing social-pool normalization/proof and exclusion wrapper.
  const { buildFriendsForYouRecommendations } = require('./friendsRecommendations');
  return buildFriendsForYouRecommendations(candidates, {
    ...options,
    personalBuilder: (pool, opts) => buildDiscoverRecommendationsRuntime(pool, {
      ...opts, personalOrderOnly: true, applyInterestDiversity: false,
    }),
  });
}
