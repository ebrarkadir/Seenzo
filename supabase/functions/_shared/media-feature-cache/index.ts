/**
 * TC-007 internal media feature cache service.
 * Not a public Edge Function endpoint — import from authorized Edge Functions only.
 */

export { createMediaFeatureCacheConfig, MEDIA_FEATURE_CACHE_HARD_LIMITS } from './config.ts';
export {
  buildRecordFromTraktPayload,
  buildUnavailableRecord,
  completenessRank,
  dedupeMediaIds,
  deriveCompleteness,
  isFresh,
  isUsable,
  normalizeOverview,
  normalizeStringList,
  parseMediaId,
  parseProviderStringList,
  parseRetryAfterHeader,
  shouldWriteCacheRecord,
  toCompatibilityMedia,
  ttlForCompleteness,
} from './normalize.ts';
export { createTraktFeatureFetcher } from './trakt.ts';
export {
  createMemoryMediaFeatureCacheRepository,
  createSupabaseMediaFeatureCacheRepository,
} from './repository.ts';
export { hydrateMediaFeatures } from './hydrate.ts';
export type {
  BudgetReservation,
  CacheStatus,
  CompatibilityMediaPayload,
  Completeness,
  HydrateDeps,
  HydrateItemResult,
  HydrateResult,
  MediaFeatureCacheConfig,
  MediaFeatureCacheRepository,
  MediaFeatureRecord,
  MediaIdentity,
  MediaType,
  TraktClientDeps,
  TraktFetchOptions,
  TraktFetchResult,
} from './types.ts';
