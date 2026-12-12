/**
 * In-memory session cache for Taste Compatibility results.
 * Never writes to AsyncStorage. Cleared on account switch / logout / privacy change /
 * successful title-level rating mutations.
 */

/** Short TTL so peer rating changes cannot linger indefinitely. */
export const TASTE_COMPATIBILITY_CACHE_TTL_MS = 60 * 1000;

/** @type {Map<string, { actorId: string, peerUserId: string, result: object, fetchedAt: number, revision: number }>} */
const byPeer = new Map();

/** @type {Set<(revision: number, reason: string) => void>} */
const listeners = new Set();

let activeActorId = null;
let revision = 0;

function cacheKey(actorId, peerUserId) {
  return `${actorId}:${peerUserId}`;
}

function bumpRevision(reason) {
  revision += 1;
  const next = revision;
  listeners.forEach((listener) => {
    try {
      listener(next, reason || 'bump');
    } catch {
      // Ignore subscriber errors — cache must remain consistent.
    }
  });
  return next;
}

export function getTasteCompatibilityRevision() {
  return revision;
}

export function getTasteCompatibilityCacheTtlMs() {
  return TASTE_COMPATIBILITY_CACHE_TTL_MS;
}

/**
 * Subscribe to cache invalidation / clear events that must sync mounted UI.
 * @returns {() => void} unsubscribe
 */
export function subscribeTasteCompatibilityCache(listener) {
  if (typeof listener !== 'function') {
    return () => {};
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setTasteCompatibilityActor(actorId) {
  const next = actorId || null;
  if (activeActorId && next !== activeActorId) {
    clearTasteCompatibilitySession();
  }
  activeActorId = next;
}

export function getTasteCompatibilityCached(actorId, peerUserId, nowMs = Date.now()) {
  if (!actorId || !peerUserId) return null;
  const entry = byPeer.get(cacheKey(actorId, peerUserId));
  if (!entry) return null;
  if (entry.actorId !== actorId) return null;
  if (nowMs - entry.fetchedAt > TASTE_COMPATIBILITY_CACHE_TTL_MS) {
    byPeer.delete(cacheKey(actorId, peerUserId));
    return null;
  }
  return entry.result;
}

/**
 * Store a result. Rejects writes started before an invalidation when
 * `expectedRevision` is provided and no longer matches.
 * @returns {boolean} whether the write was accepted
 */
export function setTasteCompatibilityCached(actorId, peerUserId, result, options = {}) {
  if (!actorId || !peerUserId || !result) return false;
  const expectedRevision = options.expectedRevision;
  if (expectedRevision != null && expectedRevision !== revision) {
    return false;
  }
  byPeer.set(cacheKey(actorId, peerUserId), {
    actorId,
    peerUserId,
    result,
    fetchedAt: options.fetchedAt != null ? options.fetchedAt : Date.now(),
    revision,
  });
  return true;
}

/**
 * Drop one peer entry. Silent by default so manual refresh can bypass cache
 * without clearing mounted UI mid-request. Pass `{ notify: true }` to sync UI.
 */
export function invalidateTasteCompatibilityPeer(actorId, peerUserId, options = {}) {
  if (!actorId || !peerUserId) return;
  byPeer.delete(cacheKey(actorId, peerUserId));
  if (options.notify) {
    bumpRevision('invalidate_peer');
  }
}

/** Invalidate all cached comparisons for the current actor and notify subscribers. */
export function invalidateTasteCompatibilityForActor(actorId) {
  if (!actorId) {
    clearTasteCompatibilitySession();
    return;
  }
  for (const key of [...byPeer.keys()]) {
    if (key.startsWith(`${actorId}:`)) {
      byPeer.delete(key);
    }
  }
  bumpRevision('invalidate_actor');
}

/**
 * Invalidate after a successful movie/show title-level rating mutation.
 * No-op when previous and next ratings are equal (including both null).
 * @returns {boolean} whether invalidation occurred
 */
export function invalidateTasteCompatibilityAfterTitleRatingChange(
  actorId,
  previousRating,
  nextRating,
) {
  const prev = previousRating == null ? null : previousRating;
  const next = nextRating == null ? null : nextRating;
  if (prev === next) {
    return false;
  }
  if (!actorId) {
    clearTasteCompatibilitySession();
    return true;
  }
  invalidateTasteCompatibilityForActor(actorId);
  return true;
}

export function clearTasteCompatibilitySession() {
  const hadEntries = byPeer.size > 0;
  byPeer.clear();
  // Always bump so in-flight compare writes are rejected and mounted UI drops.
  // Skip only when already empty and nobody is listening (boot / duplicate clears).
  if (hadEntries || listeners.size > 0) {
    bumpRevision('clear');
  }
}

/** Test helper — do not use from product UI. */
export function __resetTasteCompatibilitySessionForTests() {
  byPeer.clear();
  listeners.clear();
  activeActorId = null;
  revision = 0;
}
