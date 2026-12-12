import type {
  BudgetReservation,
  MediaFeatureCacheConfig,
  MediaFeatureCacheRepository,
  MediaFeatureRecord,
} from './types.ts';

type RpcClient = {
  from: (table: string) => {
    select: (columns: string) => {
      in: (column: string, values: string[]) => Promise<{ data: MediaFeatureRecord[] | null; error: { message: string } | null }>;
    };
    upsert: (
      row: MediaFeatureRecord,
      options?: { onConflict?: string },
    ) => Promise<{ error: { message: string } | null }>;
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

function asRecord(row: MediaFeatureRecord): MediaFeatureRecord {
  return {
    media_id: row.media_id,
    media_type: row.media_type,
    trakt_id: row.trakt_id,
    genres: Array.isArray(row.genres) ? [...row.genres] : [],
    subgenres: Array.isArray(row.subgenres) ? [...row.subgenres] : [],
    overview: row.overview ?? null,
    completeness: row.completeness,
    metadata_schema_version: row.metadata_schema_version,
    fetched_at: row.fetched_at ?? null,
    expires_at: row.expires_at,
    last_error: row.last_error ?? null,
    updated_at: row.updated_at,
  };
}

/** In-memory repository for unit tests. */
export function createMemoryMediaFeatureCacheRepository(): MediaFeatureCacheRepository & {
  rows: Map<string, MediaFeatureRecord>;
  budget: {
    used: number;
    limit: number;
    windowSeconds: number;
    windowStartedAt: number;
    cooldownUntil: number | null;
  };
  leases: Map<string, { holder: string; until: number }>;
} {
  const rows = new Map<string, MediaFeatureRecord>();
  const budget = {
    used: 0,
    limit: 200,
    windowSeconds: 300,
    // Epoch 0 ⇒ first reserve always opens a fresh window under the caller clock.
    windowStartedAt: 0,
    cooldownUntil: null as number | null,
  };
  const leases = new Map<string, { holder: string; until: number }>();
  let budgetChain: Promise<unknown> = Promise.resolve();

  function withBudgetLock<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = budgetChain.then(fn, fn);
    budgetChain = run.then(() => undefined, () => undefined);
    return run;
  }

  return {
    rows,
    budget,
    leases,
    async selectByMediaIds(mediaIds: string[]) {
      return mediaIds.map((id) => rows.get(id)).filter(Boolean).map((row) => asRecord(row as MediaFeatureRecord));
    },
    async upsert(record: MediaFeatureRecord) {
      const existing = rows.get(record.media_id);
      // Mirror shouldWriteCacheRecord at repo edge for failed lease holders writing stale data:
      // callers still decide; memory repo stores what hydrate asks.
      rows.set(record.media_id, asRecord({
        ...record,
        updated_at: new Date().toISOString(),
      }));
      void existing;
    },
    async reserveBudget(want: number, config: MediaFeatureCacheConfig, nowIso: string) {
      return withBudgetLock(() => {
        const now = Date.parse(nowIso);
        if (budget.cooldownUntil != null && budget.cooldownUntil > now) {
          return {
            granted: 0,
            remaining: Math.max(budget.limit - budget.used, 0),
            cooldownUntil: new Date(budget.cooldownUntil).toISOString(),
            windowStartedAt: new Date(budget.windowStartedAt).toISOString(),
          };
        }
        // Roll window only when expired — config changes do not reset used quota.
        if (budget.windowStartedAt + budget.windowSeconds * 1000 <= now) {
          budget.windowStartedAt = now;
          budget.windowSeconds = config.budgetWindowSeconds;
          budget.limit = config.budgetLimitPerWindow;
          budget.used = 0;
          budget.cooldownUntil = null;
        }
        const granted = Math.min(Math.max(0, want), Math.max(budget.limit - budget.used, 0));
        budget.used += granted;
        return {
          granted,
          remaining: Math.max(budget.limit - budget.used, 0),
          cooldownUntil: budget.cooldownUntil != null ? new Date(budget.cooldownUntil).toISOString() : null,
          windowStartedAt: new Date(budget.windowStartedAt).toISOString(),
        };
      });
    },
    async setCooldown(retryAfterSeconds: number, _config: MediaFeatureCacheConfig, nowIso: string) {
      return withBudgetLock(() => {
        const now = Date.parse(nowIso);
        const seconds = Math.max(0, Math.min(86400, retryAfterSeconds));
        const until = now + seconds * 1000;
        budget.cooldownUntil = budget.cooldownUntil != null ? Math.max(budget.cooldownUntil, until) : until;
        return new Date(budget.cooldownUntil).toISOString();
      });
    },
    async tryLease(mediaId: string, holder: string, config: MediaFeatureCacheConfig, nowIso: string) {
      const now = Date.parse(nowIso);
      const current = leases.get(mediaId);
      if (current && current.until > now && current.holder !== holder) return false;
      leases.set(mediaId, { holder, until: now + config.leaseTtlSeconds * 1000 });
      return true;
    },
    async releaseLease(mediaId: string, holder: string) {
      const current = leases.get(mediaId);
      if (current && current.holder === holder) leases.delete(mediaId);
    },
  };
}

/** Supabase service-role repository for Edge Function callers. */
export function createSupabaseMediaFeatureCacheRepository(client: RpcClient): MediaFeatureCacheRepository {
  return {
    async selectByMediaIds(mediaIds: string[]) {
      if (!mediaIds.length) return [];
      // Chunk to keep PostgREST URLs bounded.
      const chunkSize = 100;
      const out: MediaFeatureRecord[] = [];
      for (let i = 0; i < mediaIds.length; i += chunkSize) {
        const chunk = mediaIds.slice(i, i + chunkSize);
        const { data, error } = await client
          .from('media_feature_cache')
          .select('media_id,media_type,trakt_id,genres,subgenres,overview,completeness,metadata_schema_version,fetched_at,expires_at,last_error,updated_at')
          .in('media_id', chunk);
        if (error) throw new Error(`cache_select_failed:${error.message}`);
        (data || []).forEach((row) => out.push(asRecord(row)));
      }
      return out;
    },

    async upsert(record: MediaFeatureRecord) {
      const { error } = await client
        .from('media_feature_cache')
        .upsert(asRecord(record), { onConflict: 'media_id' });
      if (error) throw new Error(`cache_upsert_failed:${error.message}`);
    },

    async reserveBudget(want: number, config: MediaFeatureCacheConfig, nowIso: string): Promise<BudgetReservation> {
      const { data, error } = await client.rpc('media_feature_reserve_trakt_budget', {
        p_bucket: config.budgetBucket,
        p_want: want,
        p_window_seconds: config.budgetWindowSeconds,
        p_limit_count: config.budgetLimitPerWindow,
        p_now: nowIso,
      });
      if (error) throw new Error(`budget_reserve_failed:${error.message}`);
      const row = Array.isArray(data) ? data[0] : data;
      const granted = Number((row as { granted?: unknown } | null)?.granted ?? 0);
      const remaining = Number((row as { remaining?: unknown } | null)?.remaining ?? 0);
      const cooldownUntil = (row as { cooldown_until?: string | null } | null)?.cooldown_until ?? null;
      const windowStartedAt = (row as { window_started_at?: string | null } | null)?.window_started_at ?? null;
      return {
        granted: Number.isFinite(granted) ? granted : 0,
        remaining: Number.isFinite(remaining) ? remaining : 0,
        cooldownUntil,
        windowStartedAt,
      };
    },

    async setCooldown(retryAfterSeconds: number, config: MediaFeatureCacheConfig, nowIso: string) {
      const { data, error } = await client.rpc('media_feature_set_trakt_cooldown', {
        p_bucket: config.budgetBucket,
        p_retry_after_seconds: retryAfterSeconds,
        p_now: nowIso,
      });
      if (error) throw new Error(`budget_cooldown_failed:${error.message}`);
      return typeof data === 'string' ? data : nowIso;
    },

    async tryLease(mediaId: string, holder: string, config: MediaFeatureCacheConfig, nowIso: string) {
      const { data, error } = await client.rpc('media_feature_try_fetch_lease', {
        p_media_id: mediaId,
        p_holder: holder,
        p_ttl_seconds: config.leaseTtlSeconds,
        p_now: nowIso,
      });
      if (error) throw new Error(`lease_failed:${error.message}`);
      return data === true;
    },

    async releaseLease(mediaId: string, holder: string) {
      const { error } = await client.rpc('media_feature_release_fetch_lease', {
        p_media_id: mediaId,
        p_holder: holder,
      });
      if (error) throw new Error(`lease_release_failed:${error.message}`);
    },
  };
}
