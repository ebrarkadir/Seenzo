import { getSupabase } from './client';

/**
 * Minimal mobile adapter for TC-009 Taste Compatibility Edge Function.
 * Accepts peer user ID only. Does not create UI.
 */

export function emptyTasteCompatibilityResult() {
  return {
    status: 'unavailable',
    contractVersion: 'tc009-1',
    engineVersion: null,
    overall: null,
    movies: null,
    shows: null,
    insights: null,
  };
}

function markCoded(code, cause) {
  const failure = new Error(code);
  failure.code = code;
  failure.cause = cause;
  return failure;
}

function isSetupUnavailable(error) {
  if (!error) return false;
  if (error.code === 'compatibility_unavailable' || error.code === 'config') return true;
  const code = String(error.code || '');
  const message = `${error.message || ''} ${error.details || ''} ${error.hint || ''} ${error.context || ''}`;
  return code === 'PGRST202'
    || code === 'PGRST205'
    || /Function not found/i.test(message)
    || /Failed to send a request to the Edge Function/i.test(message)
    || (/taste-compatibility/i.test(message) && /not found|404/i.test(message));
}

async function readInvokeError(data, error) {
  if (data?.error) {
    return {
      code: String(data.error),
      retryAfter: data.retry_after_seconds ?? null,
      body: data,
    };
  }
  const context = error?.context;
  if (context && typeof context.json === 'function') {
    try {
      const body = await context.json();
      if (body?.error) {
        return {
          code: String(body.error),
          retryAfter: body.retry_after_seconds ?? null,
          body,
        };
      }
    } catch {
      return null;
    }
  }
  const status = Number(context?.status || error?.status || 0);
  if (status === 429) {
    return { code: 'rate_limited', retryAfter: null, body: null };
  }
  return null;
}

function normalizeCategory(category) {
  if (!category || typeof category !== 'object') return null;
  const status = category.status;
  if (status !== 'available' && status !== 'insufficient_data' && status !== 'unavailable') {
    return null;
  }
  return {
    status,
    score: status === 'available' && Number.isInteger(category.score) ? category.score : null,
    confidence: category.confidence === 'low'
      || category.confidence === 'medium'
      || category.confidence === 'high'
      ? category.confidence
      : null,
  };
}

/**
 * Normalize Edge DTO. Drops unknown fields. Never exposes raw ratings/media IDs.
 */
export function normalizeTasteCompatibilityResponse(payload) {
  if (!payload || typeof payload !== 'object') {
    return emptyTasteCompatibilityResult();
  }
  const status = payload.status;
  if (status !== 'available' && status !== 'unavailable' && status !== 'insufficient_data') {
    return emptyTasteCompatibilityResult();
  }
  const insights = payload.insights && typeof payload.insights === 'object'
    ? {
      overallPartial: Boolean(payload.insights.overall_partial),
      metadataIncomplete: Boolean(payload.insights.metadata_incomplete),
      ratingSignalInsufficient: Boolean(payload.insights.rating_signal_insufficient),
      agreementTone: ['aligned', 'mixed', 'divergent', 'unknown'].includes(payload.insights.agreement_tone)
        ? payload.insights.agreement_tone
        : 'unknown',
    }
    : null;

  return {
    status,
    contractVersion: payload.contract_version === 'tc009-1' ? 'tc009-1' : 'tc009-1',
    engineVersion: typeof payload.engine_version === 'string' ? payload.engine_version : null,
    overall: status === 'unavailable' ? null : normalizeCategory(payload.overall),
    movies: status === 'unavailable' ? null : normalizeCategory(payload.movies),
    shows: status === 'unavailable' ? null : normalizeCategory(payload.shows),
    insights: status === 'unavailable' ? null : insights,
  };
}

/**
 * Fetch Compatibility for one peer. Callers should ignore prior results when
 * switching peer profiles (compare requestId / peerUserId).
 */
export async function fetchTasteCompatibility(peerUserId, options = {}) {
  const requestId = options.requestId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const supabase = getSupabase();
  if (!supabase) {
    throw markCoded('compatibility_unavailable', new Error('config'));
  }
  if (typeof peerUserId !== 'string' || !peerUserId.trim()) {
    throw markCoded('invalid_peer', new Error('invalid_peer'));
  }

  const { data, error } = await supabase.functions.invoke('taste-compatibility', {
    body: { peer_user_id: peerUserId.trim() },
  });

  const coded = await readInvokeError(data, error);
  if (coded) {
    if (coded.code === 'unauthenticated') {
      throw markCoded('auth', data || error);
    }
    if (coded.code === 'rate_limited') {
      const failure = markCoded('rate_limited', data || error);
      failure.retryAfterSeconds = coded.retryAfter;
      throw failure;
    }
    if (
      coded.code === 'deadline_exceeded'
      || coded.code === 'hydrate_failed'
      || coded.code === 'trakt_unavailable'
      || coded.code === 'server_config'
      || coded.code === 'engine_failed'
      || coded.code === 'engine_integrity'
      || coded.code === 'ratings_failed'
      || coded.code === 'authorize_failed'
      || coded.code === 'rate_limit_failed'
    ) {
      throw markCoded('temporary_failure', data || error);
    }
    if (
      coded.code === 'invalid_request'
      || coded.code === 'invalid_json'
      || coded.code === 'invalid_peer'
      || coded.code === 'unexpected_field'
    ) {
      throw markCoded(coded.code, data || error);
    }
    throw markCoded(coded.code, data || error);
  }

  if (error) {
    throw isSetupUnavailable(error)
      ? markCoded('compatibility_unavailable', error)
      : markCoded('temporary_failure', error);
  }

  // Business payload (available / unavailable / insufficient_data)
  if (data?.error) {
    throw markCoded(String(data.error), data);
  }

  const normalized = normalizeTasteCompatibilityResponse(data);
  return {
    ...normalized,
    peerUserId: peerUserId.trim(),
    requestId,
  };
}
