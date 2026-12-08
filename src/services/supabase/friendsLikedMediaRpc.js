/**
 * Pure helpers for list_following_liked_media RPC contract.
 * No Supabase client / React Native imports — safe for Node regression tests.
 */

export const FRIENDS_LIKED_MEDIA_SOURCE = 'media_entries';

/**
 * Fallback only when PostgREST truly cannot resolve the RPC in schema cache.
 * Function name appearing in permission/SQL/auth errors must NOT trigger fallback.
 */
export function isFriendsLikedMediaRpcUnavailableError(error) {
  if (!error) {
    return false;
  }
  if (error.code === 'friends_liked_media_unavailable') {
    return true;
  }

  const code = String(error.code || '');
  const message = String(error.message || '');
  const details = String(error.details || '');
  const hint = String(error.hint || '');
  const blob = `${code} ${message} ${details} ${hint}`;

  // Hard exclusions — never treat as "RPC missing".
  if (
    code === 'friends_rec_fetch_failed'
    || code === 'friends_liked_media_invalid_payload'
    || code === 'unauthenticated'
    || code === 'config'
    || /^42501$/i.test(code)
    || /^PGRST301$/i.test(code)
    || /permission denied/i.test(blob)
    || /unauthenticated|invalid.?jwt|jwt expired|not authenticated/i.test(blob)
    || /failed to fetch|networkrequestfailed|network error|timeout|ECONN|ENOTFOUND|TypeError/i.test(blob)
    || /invalid_media_type|invalid_cursor|22P02|XX000|P0001/i.test(blob)
  ) {
    return false;
  }

  // Canonical PostgREST "function not found in schema cache".
  if (/^PGRST202$/i.test(code)) {
    return /list_following_liked_media/i.test(blob)
      || /schema cache/i.test(blob)
      || /could not find the function/i.test(blob);
  }

  // Postgres undefined_function for this RPC only.
  if (/^42883$/i.test(code)) {
    return /list_following_liked_media/i.test(blob);
  }

  // Do not treat bare 404 / function-name-in-message as unavailable.
  return false;
}

function markInvalidPayload(reason, cause) {
  const error = new Error('friends_liked_media_invalid_payload');
  error.code = 'friends_liked_media_invalid_payload';
  error.reason = reason;
  error.cause = cause || null;
  return error;
}

/**
 * Normalize jsonb RPC body (object or JSON string) to a strict payload.
 * Successful empty pools remain valid ({ items: [] }).
 */
export function parseFriendsLikedMediaRpcPayload(data) {
  let payload = data;

  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) {
      throw markInvalidPayload('empty_string');
    }
    try {
      payload = JSON.parse(trimmed);
    } catch (cause) {
      throw markInvalidPayload('invalid_json_string', cause);
    }
  }

  if (payload == null) {
    throw markInvalidPayload('null_payload');
  }
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw markInvalidPayload('expected_object');
  }

  if (!Object.prototype.hasOwnProperty.call(payload, 'items')) {
    throw markInvalidPayload('missing_items');
  }
  if (!Array.isArray(payload.items)) {
    throw markInvalidPayload('items_not_array');
  }

  const totalRaw = payload.total_count ?? payload.totalCount;
  if (totalRaw != null && totalRaw !== '' && !Number.isFinite(Number(totalRaw))) {
    throw markInvalidPayload('invalid_total_count');
  }

  const hasMoreRaw = payload.has_more ?? payload.hasMore;
  if (hasMoreRaw != null && typeof hasMoreRaw !== 'boolean') {
    throw markInvalidPayload('invalid_has_more');
  }

  const nextCursor = payload.next_cursor_media_id ?? payload.nextCursorMediaId ?? null;
  if (nextCursor != null && typeof nextCursor !== 'string') {
    throw markInvalidPayload('invalid_next_cursor');
  }

  const contributingRaw = payload.contributing_friend_count ?? payload.contributingFriendCount;
  if (
    contributingRaw != null
    && contributingRaw !== ''
    && !Number.isFinite(Number(contributingRaw))
  ) {
    throw markInvalidPayload('invalid_contributing_friend_count');
  }

  return {
    items: payload.items,
    totalCount: Math.max(0, Number(totalRaw) || 0),
    contributingFriendCount: contributingRaw == null || contributingRaw === ''
      ? null
      : Math.max(0, Number(contributingRaw) || 0),
    hasMore: Boolean(hasMoreRaw),
    nextCursor: nextCursor ? String(nextCursor) : null,
    source: payload.source || FRIENDS_LIKED_MEDIA_SOURCE,
    mediaType: payload.media_type || payload.mediaType || null,
    minRating: payload.min_rating ?? payload.minRating ?? null,
  };
}

/**
 * Media-id set comparison for activity vs media_entries pools.
 */
export function compareFriendsCandidateIdSets(activityCandidates, rpcCandidates) {
  const activityIds = new Set(
    (Array.isArray(activityCandidates) ? activityCandidates : [])
      .map((row) => String(row?.id || '').trim())
      .filter(Boolean)
  );
  const rpcIds = new Set(
    (Array.isArray(rpcCandidates) ? rpcCandidates : [])
      .map((row) => String(row?.id || '').trim())
      .filter(Boolean)
  );

  let shared = 0;
  let onlyActivity = 0;
  let onlyRpc = 0;

  activityIds.forEach((id) => {
    if (rpcIds.has(id)) {
      shared += 1;
    } else {
      onlyActivity += 1;
    }
  });
  rpcIds.forEach((id) => {
    if (!activityIds.has(id)) {
      onlyRpc += 1;
    }
  });

  return {
    activityCount: activityIds.size,
    rpcCount: rpcIds.size,
    sharedCount: shared,
    onlyActivityCount: onlyActivity,
    onlyRpcCount: onlyRpc,
  };
}

export function resolveSupabaseProjectRef(url) {
  const match = String(url || '').trim().match(/^https:\/\/([a-z0-9-]+)\.supabase\.co(?:\/|$)/i);
  return match ? match[1] : null;
}

export function safeFriendsRpcErrorCode(error) {
  if (!error) {
    return null;
  }
  const code = error.code || error.cause?.code || null;
  if (code) {
    return String(code);
  }
  const message = String(error.message || '');
  if (/PGRST202/i.test(message)) {
    return 'PGRST202';
  }
  if (/42501|permission denied/i.test(message)) {
    return '42501';
  }
  return 'unknown';
}
