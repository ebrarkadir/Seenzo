/**
 * Dev-only Discover recommendation load telemetry.
 * One short line per load attempt — no secrets, no PII.
 */

const ENABLED = typeof __DEV__ !== 'undefined' && __DEV__;
let seq = 0;

export function beginDiscoverLoad(details = {}) {
  if (!ENABLED) {
    return { id: 0, end() {} };
  }
  seq += 1;
  const id = seq;
  const startedAt = Date.now();
  console.log('[seenzo:discover-load] start', {
    id,
    surface: details.surface || 'rail',
    mediaKind: details.mediaKind || null,
    poolKey: details.poolKey ? String(details.poolKey).slice(0, 96) : null,
    mediaRevision: details.mediaRevision ?? null,
    profileReady: Boolean(details.profileReady),
  });
  return {
    id,
    end(outcome = {}) {
      console.log('[seenzo:discover-load] end', {
        id,
        ok: outcome.ok !== false,
        ms: Date.now() - startedAt,
        poolSize: outcome.poolSize ?? null,
        cancelled: Boolean(outcome.cancelled),
        errorCode: outcome.errorCode || null,
      });
    },
  };
}
