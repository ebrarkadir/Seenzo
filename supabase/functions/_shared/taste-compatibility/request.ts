/** TC-009 request validation — never trust client actor/ratings/scores. */

// Accept canonical UUID hex form (Postgres uuid). Do not require RFC version nibble.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_KEYS = new Set(['peer_user_id']);

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export type ParseRequestResult =
  | { ok: true; peerUserId: string }
  | { ok: false; error: string };

/**
 * Accepts only `{ peer_user_id }`. Rejects actor injection, ratings, media IDs,
 * metadata, scores, and any unexpected fields.
 */
export function parseTasteCompatibilityRequest(body: unknown): ParseRequestResult {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'invalid_request' };
  }
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) {
    return { ok: false, error: 'invalid_request' };
  }
  for (const key of keys) {
    if (!ALLOWED_KEYS.has(key)) {
      return { ok: false, error: 'unexpected_field' };
    }
  }
  if (!isUuid(record.peer_user_id)) {
    return { ok: false, error: 'invalid_peer' };
  }
  return { ok: true, peerUserId: record.peer_user_id.toLowerCase() };
}

export function rejectSelfComparison(actorId: string, peerId: string): boolean {
  return actorId.toLowerCase() === peerId.toLowerCase();
}
