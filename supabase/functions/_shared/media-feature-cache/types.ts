/** TC-007 media feature cache — shared types (server-only). */

export type MediaType = 'movie' | 'show';

export type Completeness = 'complete' | 'partial' | 'unavailable';

export type CacheStatus = 'fresh' | 'stale' | 'miss' | 'unavailable';

export type MediaIdentity = {
  mediaId: string;
  mediaType: MediaType;
  traktId: number;
};

export type MediaFeatureRecord = {
  media_id: string;
  media_type: MediaType;
  trakt_id: number;
  genres: string[];
  subgenres: string[];
  overview: string | null;
  completeness: Completeness;
  metadata_schema_version: string;
  fetched_at: string | null;
  expires_at: string;
  last_error: string | null;
  updated_at?: string;
};

/** Shape compatible with frozen buildMediaFeatures / Compatibility media input. */
export type CompatibilityMediaPayload = {
  id: string;
  genres: string[];
  subgenres: string[];
  overview: string;
};

export type HydrateItemResult = {
  mediaId: string;
  status: CacheStatus;
  record: MediaFeatureRecord | null;
  media: CompatibilityMediaPayload | null;
  error: string | null;
};

export type HydrateResult = {
  items: Record<string, HydrateItemResult>;
  requested: number;
  usable: number;
  freshHits: number;
  staleHits: number;
  fetched: number;
  missing: number;
  failed: number;
  budgetExhausted: boolean;
  rateLimited: boolean;
  deadlineExceeded: boolean;
};

export type MediaFeatureCacheConfig = {
  maxTraktFetchesPerAnalysis: number;
  maxConcurrency: number;
  hydrationDeadlineMs: number;
  fetchTimeoutMs: number;
  completeTtlSeconds: number;
  partialTtlSeconds: number;
  unavailableTtlSeconds: number;
  budgetBucket: string;
  budgetWindowSeconds: number;
  budgetLimitPerWindow: number;
  leaseTtlSeconds: number;
  metadataSchemaVersion: string;
  traktApiBase: string;
  traktApiVersion: string;
  userAgent: string;
};

export type BudgetReservation = {
  granted: number;
  remaining: number;
  cooldownUntil: string | null;
  windowStartedAt: string | null;
};

export type TraktFetchOptions = {
  /** Absolute epoch ms when hydration must stop. */
  deadlineAtMs?: number;
};

export type TraktFetchSuccess = {
  ok: true;
  record: MediaFeatureRecord;
  /** Only true for confirmed HTTP 404 negative-cache writes. */
  confirmedNotFound: boolean;
};

export type TraktFetchFailure = {
  ok: false;
  code: string;
  retryAfterSeconds: number | null;
  httpStatus: number | null;
  confirmedNotFound: boolean;
};

export type TraktFetchResult = TraktFetchSuccess | TraktFetchFailure;

export type MediaFeatureCacheRepository = {
  selectByMediaIds(mediaIds: string[]): Promise<MediaFeatureRecord[]>;
  upsert(record: MediaFeatureRecord): Promise<void>;
  reserveBudget(want: number, config: MediaFeatureCacheConfig, nowIso: string): Promise<BudgetReservation>;
  setCooldown(retryAfterSeconds: number, config: MediaFeatureCacheConfig, nowIso: string): Promise<string>;
  tryLease(mediaId: string, holder: string, config: MediaFeatureCacheConfig, nowIso: string): Promise<boolean>;
  releaseLease(mediaId: string, holder: string): Promise<void>;
};

export type TraktClientDeps = {
  fetchImpl: typeof fetch;
  clientId: string;
  now: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type HydrateDeps = {
  repository: MediaFeatureCacheRepository;
  traktFetch: (
    identity: MediaIdentity,
    config: MediaFeatureCacheConfig,
    options?: TraktFetchOptions,
  ) => Promise<TraktFetchResult>;
  config: MediaFeatureCacheConfig;
  now: () => number;
  holderId?: string;
  sleep?: (ms: number) => Promise<void>;
  /** Optional shared in-process flight map for concurrent hydrate callers. */
  flightRegistry?: Map<string, Promise<void>>;
};
