import {
  buildRecordFromTraktPayload,
  buildUnavailableRecord,
  parseRetryAfterHeader,
} from './normalize.ts';
import type {
  MediaFeatureCacheConfig,
  MediaIdentity,
  TraktClientDeps,
  TraktFetchOptions,
  TraktFetchResult,
} from './types.ts';

export function createTraktFeatureFetcher(deps: TraktClientDeps) {
  return async function fetchTraktMediaFeatures(
    identity: MediaIdentity,
    config: MediaFeatureCacheConfig,
    options: TraktFetchOptions = {},
  ): Promise<TraktFetchResult> {
    const clientId = typeof deps.clientId === 'string' ? deps.clientId.trim() : '';
    if (!clientId) {
      return {
        ok: false,
        code: 'trakt_config',
        retryAfterSeconds: null,
        httpStatus: null,
        confirmedNotFound: false,
      };
    }

    const nowMs = deps.now();
    const deadlineAtMs = options.deadlineAtMs ?? (nowMs + config.fetchTimeoutMs);
    const remainingMs = deadlineAtMs - nowMs;
    if (remainingMs <= 0) {
      return {
        ok: false,
        code: 'deadline',
        retryAfterSeconds: null,
        httpStatus: null,
        confirmedNotFound: false,
      };
    }

    const timeoutMs = Math.max(1, Math.min(config.fetchTimeoutMs, remainingMs));
    const path = identity.mediaType === 'movie'
      ? `/movies/${encodeURIComponent(String(identity.traktId))}`
      : `/shows/${encodeURIComponent(String(identity.traktId))}`;
    const url = `${config.traktApiBase}${path}?extended=full`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await deps.fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': config.userAgent,
          'trakt-api-key': clientId,
          'trakt-api-version': config.traktApiVersion,
        },
        signal: controller.signal,
      });

      if (response.status === 404) {
        const record = buildUnavailableRecord(
          identity,
          config.metadataSchemaVersion,
          deps.now(),
          config.unavailableTtlSeconds,
          'trakt_404',
        );
        return { ok: true, record, confirmedNotFound: true };
      }

      if (response.status === 429) {
        return {
          ok: false,
          code: 'trakt_429',
          retryAfterSeconds: parseRetryAfterHeader(response.headers.get('Retry-After'), deps.now()),
          httpStatus: 429,
          confirmedNotFound: false,
        };
      }

      if (!response.ok) {
        return {
          ok: false,
          code: `trakt_${response.status}`,
          retryAfterSeconds: null,
          httpStatus: response.status,
          confirmedNotFound: false,
        };
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        return {
          ok: false,
          code: 'invalid_json',
          retryAfterSeconds: null,
          httpStatus: response.status,
          confirmedNotFound: false,
        };
      }

      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return {
          ok: false,
          code: 'invalid_shape',
          retryAfterSeconds: null,
          httpStatus: response.status,
          confirmedNotFound: false,
        };
      }

      const built = buildRecordFromTraktPayload(
        identity,
        payload as Record<string, unknown>,
        config.metadataSchemaVersion,
        deps.now(),
        config,
      );
      if ('error' in built) {
        return {
          ok: false,
          code: built.error,
          retryAfterSeconds: null,
          httpStatus: response.status,
          confirmedNotFound: false,
        };
      }
      return { ok: true, record: built, confirmedNotFound: false };
    } catch (error) {
      const name = error && typeof error === 'object' && 'name' in error
        ? String((error as { name?: unknown }).name)
        : '';
      if (name === 'AbortError') {
        return {
          ok: false,
          code: deps.now() >= deadlineAtMs ? 'deadline' : 'timeout',
          retryAfterSeconds: null,
          httpStatus: null,
          confirmedNotFound: false,
        };
      }
      return {
        ok: false,
        code: 'network',
        retryAfterSeconds: null,
        httpStatus: null,
        confirmedNotFound: false,
      };
    } finally {
      clearTimeout(timer);
    }
  };
}
