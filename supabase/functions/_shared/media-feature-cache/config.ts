import type { MediaFeatureCacheConfig } from './types.ts';

const HARD = {
  maxTraktFetchesPerAnalysis: { min: 1, max: 20, def: 12 },
  maxConcurrency: { min: 1, max: 5, def: 3 },
  hydrationDeadlineMs: { min: 1000, max: 15000, def: 8000 },
  fetchTimeoutMs: { min: 500, max: 8000, def: 3000 },
  completeTtlSeconds: { min: 3600, max: 90 * 86400, def: 60 * 86400 },
  partialTtlSeconds: { min: 600, max: 30 * 86400, def: 7 * 86400 },
  unavailableTtlSeconds: { min: 300, max: 7 * 86400, def: 24 * 3600 },
  budgetWindowSeconds: { min: 60, max: 3600, def: 300 },
  // Conservative share of Standard unauth 500/5m — Seenzo Edge IP is shared with other Trakt GETs.
  budgetLimitPerWindow: { min: 10, max: 250, def: 200 },
  leaseTtlSeconds: { min: 1, max: 60, def: 8 },
} as const;

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function readEnv(env: Record<string, string | undefined>, key: string): string | undefined {
  const raw = env[key];
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

/**
 * Validated server-side configuration with safe defaults and hard upper bounds.
 * Only this Compatibility-metadata budget is governed here — not other Trakt clients.
 */
export function createMediaFeatureCacheConfig(
  env: Record<string, string | undefined> = {},
  overrides: Partial<MediaFeatureCacheConfig> = {},
): MediaFeatureCacheConfig {
  const base: MediaFeatureCacheConfig = {
    maxTraktFetchesPerAnalysis: clampInt(
      overrides.maxTraktFetchesPerAnalysis ?? readEnv(env, 'MFC_MAX_TRAKT_FETCHES'),
      HARD.maxTraktFetchesPerAnalysis.min,
      HARD.maxTraktFetchesPerAnalysis.max,
      HARD.maxTraktFetchesPerAnalysis.def,
    ),
    maxConcurrency: clampInt(
      overrides.maxConcurrency ?? readEnv(env, 'MFC_MAX_CONCURRENCY'),
      HARD.maxConcurrency.min,
      HARD.maxConcurrency.max,
      HARD.maxConcurrency.def,
    ),
    hydrationDeadlineMs: clampInt(
      overrides.hydrationDeadlineMs ?? readEnv(env, 'MFC_HYDRATION_DEADLINE_MS'),
      HARD.hydrationDeadlineMs.min,
      HARD.hydrationDeadlineMs.max,
      HARD.hydrationDeadlineMs.def,
    ),
    fetchTimeoutMs: clampInt(
      overrides.fetchTimeoutMs ?? readEnv(env, 'MFC_FETCH_TIMEOUT_MS'),
      HARD.fetchTimeoutMs.min,
      HARD.fetchTimeoutMs.max,
      HARD.fetchTimeoutMs.def,
    ),
    completeTtlSeconds: clampInt(
      overrides.completeTtlSeconds ?? readEnv(env, 'MFC_COMPLETE_TTL_SECONDS'),
      HARD.completeTtlSeconds.min,
      HARD.completeTtlSeconds.max,
      HARD.completeTtlSeconds.def,
    ),
    partialTtlSeconds: clampInt(
      overrides.partialTtlSeconds ?? readEnv(env, 'MFC_PARTIAL_TTL_SECONDS'),
      HARD.partialTtlSeconds.min,
      HARD.partialTtlSeconds.max,
      HARD.partialTtlSeconds.def,
    ),
    unavailableTtlSeconds: clampInt(
      overrides.unavailableTtlSeconds ?? readEnv(env, 'MFC_UNAVAILABLE_TTL_SECONDS'),
      HARD.unavailableTtlSeconds.min,
      HARD.unavailableTtlSeconds.max,
      HARD.unavailableTtlSeconds.def,
    ),
    budgetBucket: overrides.budgetBucket
      || readEnv(env, 'MFC_BUDGET_BUCKET')
      || 'compatibility_metadata',
    budgetWindowSeconds: clampInt(
      overrides.budgetWindowSeconds ?? readEnv(env, 'MFC_BUDGET_WINDOW_SECONDS'),
      HARD.budgetWindowSeconds.min,
      HARD.budgetWindowSeconds.max,
      HARD.budgetWindowSeconds.def,
    ),
    budgetLimitPerWindow: clampInt(
      overrides.budgetLimitPerWindow ?? readEnv(env, 'MFC_BUDGET_LIMIT'),
      HARD.budgetLimitPerWindow.min,
      HARD.budgetLimitPerWindow.max,
      HARD.budgetLimitPerWindow.def,
    ),
    leaseTtlSeconds: clampInt(
      overrides.leaseTtlSeconds ?? readEnv(env, 'MFC_LEASE_TTL_SECONDS'),
      HARD.leaseTtlSeconds.min,
      HARD.leaseTtlSeconds.max,
      HARD.leaseTtlSeconds.def,
    ),
    metadataSchemaVersion: overrides.metadataSchemaVersion || 'mfc-1',
    traktApiBase: overrides.traktApiBase || 'https://api.trakt.tv',
    traktApiVersion: overrides.traktApiVersion || '2',
    userAgent: overrides.userAgent || 'Seenzo/1.0.0',
  };

  if (base.budgetBucket.length < 1 || base.budgetBucket.length > 64) {
    base.budgetBucket = 'compatibility_metadata';
  }
  return Object.freeze(base);
}

export const MEDIA_FEATURE_CACHE_HARD_LIMITS = HARD;
