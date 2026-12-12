import {
  dedupeMediaIds,
  isFresh,
  isUsable,
  shouldWriteCacheRecord,
  toCompatibilityMedia,
} from './normalize.ts';
import type {
  HydrateDeps,
  HydrateItemResult,
  HydrateResult,
  MediaFeatureRecord,
  MediaIdentity,
} from './types.ts';

const DEFAULT_FLIGHT = new Map<string, Promise<void>>();

function emptyItem(mediaId: string, error: string | null = null): HydrateItemResult {
  return {
    mediaId,
    status: 'miss',
    record: null,
    media: null,
    error,
  };
}

function fromRecord(record: MediaFeatureRecord, status: HydrateItemResult['status']): HydrateItemResult {
  return {
    mediaId: record.media_id,
    status,
    record,
    media: toCompatibilityMedia(record),
    error: null,
  };
}

async function mapPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  shouldStop: () => boolean,
): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (true) {
      if (shouldStop()) return;
      const current = index;
      index += 1;
      if (current >= items.length) return;
      await worker(items[current]);
    }
  });
  await Promise.all(runners);
}

function applyRecord(
  items: Record<string, HydrateItemResult>,
  byId: Map<string, MediaFeatureRecord>,
  record: MediaFeatureRecord,
  nowMs: number,
) {
  byId.set(record.media_id, record);
  if (record.completeness === 'unavailable') {
    items[record.media_id] = fromRecord(record, 'unavailable');
    return;
  }
  items[record.media_id] = fromRecord(record, isFresh(record, nowMs) ? 'fresh' : 'stale');
}

/**
 * Internal hydrate service for authorized media IDs.
 * Does not perform Compatibility scoring or peer authorization.
 */
export async function hydrateMediaFeatures(
  mediaIds: unknown,
  deps: HydrateDeps,
): Promise<HydrateResult> {
  const started = deps.now();
  const deadlineAtMs = started + deps.config.hydrationDeadlineMs;
  const identities = dedupeMediaIds(mediaIds);
  const holder = deps.holderId || `mfc-${started}`;
  const items: Record<string, HydrateItemResult> = {};
  const flight = deps.flightRegistry || DEFAULT_FLIGHT;
  const sleep = deps.sleep || ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  let fetched = 0;
  let failed = 0;
  let budgetExhausted = false;
  let rateLimited = false;
  let deadlineExceeded = false;
  let stopExternal = false;

  const remainingMs = () => deadlineAtMs - deps.now();
  const markDeadline = () => {
    if (deps.now() >= deadlineAtMs) deadlineExceeded = true;
    return deadlineExceeded;
  };
  const stopNewHttp = () => stopExternal || markDeadline() || remainingMs() <= 0;

  for (const identity of identities) {
    items[identity.mediaId] = emptyItem(identity.mediaId);
  }

  if (!identities.length) {
    return {
      items,
      requested: 0,
      usable: 0,
      freshHits: 0,
      staleHits: 0,
      fetched: 0,
      missing: 0,
      failed: 0,
      budgetExhausted: false,
      rateLimited: false,
      deadlineExceeded: false,
    };
  }

  if (markDeadline()) {
    return {
      items,
      requested: identities.length,
      usable: 0,
      freshHits: 0,
      staleHits: 0,
      fetched: 0,
      missing: identities.length,
      failed: 0,
      budgetExhausted: false,
      rateLimited: false,
      deadlineExceeded: true,
    };
  }

  const cachedRows = await deps.repository.selectByMediaIds(identities.map((row) => row.mediaId));
  if (markDeadline()) {
    // Still classify cache hits even if deadline hit during select.
  }
  const byId = new Map(cachedRows.map((row) => [row.media_id, row]));
  const refreshCandidates: MediaIdentity[] = [];

  for (const identity of identities) {
    const row = byId.get(identity.mediaId);
    if (!row) {
      refreshCandidates.push(identity);
      continue;
    }
    if (row.completeness === 'unavailable' && isFresh(row, deps.now())) {
      items[identity.mediaId] = fromRecord(row, 'unavailable');
      continue;
    }
    if (isUsable(row) && isFresh(row, deps.now())) {
      items[identity.mediaId] = fromRecord(row, 'fresh');
      continue;
    }
    if (isUsable(row)) {
      items[identity.mediaId] = fromRecord(row, 'stale');
      refreshCandidates.push(identity);
      continue;
    }
    refreshCandidates.push(identity);
  }

  if (refreshCandidates.length > deps.config.maxTraktFetchesPerAnalysis) {
    budgetExhausted = true;
  }

  const wantFetches = Math.min(refreshCandidates.length, deps.config.maxTraktFetchesPerAnalysis);
  let granted = 0;
  if (wantFetches > 0 && !stopNewHttp()) {
    const reservation = await deps.repository.reserveBudget(
      wantFetches,
      deps.config,
      new Date(deps.now()).toISOString(),
    );
    if (markDeadline()) {
      // Coordination delay consumed deadline — do not start HTTP.
      stopExternal = true;
      granted = 0;
    } else if (reservation.cooldownUntil && Date.parse(reservation.cooldownUntil) > deps.now()) {
      rateLimited = true;
      stopExternal = true;
      granted = 0;
    } else {
      granted = reservation.granted;
      if (granted < wantFetches) budgetExhausted = true;
    }
  } else if (wantFetches > 0) {
    budgetExhausted = true;
  }

  const toFetch = stopExternal || markDeadline() ? [] : refreshCandidates.slice(0, granted);

  await mapPool(
    toFetch,
    deps.config.maxConcurrency,
    async (identity) => {
      if (stopNewHttp()) return;

      const existingFlight = flight.get(identity.mediaId);
      if (existingFlight) {
        await existingFlight;
        const refreshed = await deps.repository.selectByMediaIds([identity.mediaId]);
        const row = refreshed[0];
        if (row) applyRecord(items, byId, row, deps.now());
        return;
      }

      let resolveFlight: () => void = () => {};
      const flightPromise = new Promise<void>((resolve) => {
        resolveFlight = resolve;
      });
      flight.set(identity.mediaId, flightPromise);

      try {
        if (stopNewHttp()) return;

        const leased = await deps.repository.tryLease(
          identity.mediaId,
          holder,
          deps.config,
          new Date(deps.now()).toISOString(),
        );

        if (!leased) {
          // Another worker holds the lease — wait briefly then re-read cache.
          const waitMs = Math.min(50, Math.max(0, remainingMs()));
          if (waitMs > 0) await sleep(waitMs);
          const refreshed = await deps.repository.selectByMediaIds([identity.mediaId]);
          const row = refreshed[0];
          if (row) applyRecord(items, byId, row, deps.now());
          return;
        }

        try {
          if (stopNewHttp()) return;

          const result = await deps.traktFetch(identity, deps.config, { deadlineAtMs });

          if (!result.ok) {
            if (result.code === 'trakt_429') {
              rateLimited = true;
              stopExternal = true;
              const retryAfter = result.retryAfterSeconds == null ? 10 : result.retryAfterSeconds;
              await deps.repository.setCooldown(
                retryAfter,
                deps.config,
                new Date(deps.now()).toISOString(),
              );
            }
            failed += 1;
            const previous = byId.get(identity.mediaId);
            if (previous && isUsable(previous)) {
              items[identity.mediaId] = fromRecord(
                previous,
                isFresh(previous, deps.now()) ? 'fresh' : 'stale',
              );
            } else {
              items[identity.mediaId] = emptyItem(identity.mediaId, result.code);
            }
            return;
          }

          const previous = byId.get(identity.mediaId);
          const confirmedNotFound = Boolean(result.confirmedNotFound);
          if (!shouldWriteCacheRecord(previous, result.record, { confirmedNotFound })) {
            // Preserve richer/valid stale metadata; do not write incomplete/malformed outcomes.
            if (previous && isUsable(previous)) {
              items[identity.mediaId] = fromRecord(
                previous,
                isFresh(previous, deps.now()) ? 'fresh' : 'stale',
              );
            } else if (result.record.completeness !== 'unavailable') {
              // No previous row and incomplete write rejected — treat as failed coverage.
              failed += 1;
              items[identity.mediaId] = emptyItem(identity.mediaId, 'rejected_incomplete');
            } else {
              failed += 1;
              items[identity.mediaId] = emptyItem(identity.mediaId, 'rejected_unavailable');
            }
            return;
          }

          await deps.repository.upsert(result.record);
          applyRecord(items, byId, result.record, deps.now());
          fetched += 1;
        } finally {
          await deps.repository.releaseLease(identity.mediaId, holder);
        }
      } finally {
        resolveFlight();
        if (flight.get(identity.mediaId) === flightPromise) {
          flight.delete(identity.mediaId);
        }
      }
    },
    () => stopNewHttp(),
  );

  let usable = 0;
  let freshHits = 0;
  let staleHits = 0;
  let missing = 0;
  for (const identity of identities) {
    const item = items[identity.mediaId];
    if (!item) {
      missing += 1;
      continue;
    }
    if (item.status === 'fresh' && item.media) {
      freshHits += 1;
      usable += 1;
      continue;
    }
    if (item.status === 'stale' && item.media) {
      staleHits += 1;
      usable += 1;
      continue;
    }
    if (item.status === 'unavailable') continue;
    if (!item.media) missing += 1;
  }

  return {
    items,
    requested: identities.length,
    usable,
    freshHits,
    staleHits,
    fetched,
    missing,
    failed,
    budgetExhausted,
    rateLimited,
    deadlineExceeded,
  };
}
