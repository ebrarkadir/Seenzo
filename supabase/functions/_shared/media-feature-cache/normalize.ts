import type {
  Completeness,
  CompatibilityMediaPayload,
  MediaFeatureRecord,
  MediaIdentity,
  MediaType,
} from './types.ts';

const MEDIA_ID_RE = /^trakt-(movie|show)-([1-9][0-9]*)$/;

export function parseMediaId(raw: unknown): MediaIdentity | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  const match = MEDIA_ID_RE.exec(value);
  if (!match) return null;
  const mediaType = match[1] as MediaType;
  const traktId = Number(match[2]);
  if (!Number.isSafeInteger(traktId) || traktId <= 0) return null;
  return {
    mediaId: `trakt-${mediaType}-${traktId}`,
    mediaType,
    traktId,
  };
}

export function dedupeMediaIds(mediaIds: unknown): MediaIdentity[] {
  const list = Array.isArray(mediaIds) ? mediaIds : [];
  const seen = new Set<string>();
  const out: MediaIdentity[] = [];
  for (const raw of list) {
    const identity = parseMediaId(raw);
    if (!identity || seen.has(identity.mediaId)) continue;
    seen.add(identity.mediaId);
    out.push(identity);
  }
  return out;
}

function normalizeToken(value: unknown): string | null {
  let raw: unknown = value;
  if (value && typeof value === 'object') {
    const obj = value as { slug?: unknown; name?: unknown };
    raw = obj.slug ?? obj.name ?? null;
  }
  if (raw == null) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const key = String(raw).trim().toLowerCase();
  if (!key || key.length > 64) return null;
  return key;
}

function isValidListEntry(entry: unknown): boolean {
  if (entry == null) return true;
  if (typeof entry === 'string') return true;
  if (typeof entry === 'number' && Number.isFinite(entry)) return true;
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    const obj = entry as { slug?: unknown; name?: unknown };
    return obj.slug != null || obj.name != null;
  }
  return false;
}

/**
 * Parse genre/subgenre arrays. Distinguishes missing vs malformed.
 * - null/undefined → missing (empty list, ok)
 * - non-array → invalid
 * - array with illegal entry shapes → invalid
 */
export function parseProviderStringList(
  value: unknown,
  maxItems: number,
  invalidCode: string,
): { ok: true; value: string[]; missing: boolean } | { ok: false; error: string } {
  if (value == null) {
    return { ok: true, value: [], missing: true };
  }
  if (!Array.isArray(value)) {
    return { ok: false, error: invalidCode };
  }
  for (const entry of value) {
    if (!isValidListEntry(entry)) {
      return { ok: false, error: invalidCode };
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (out.length >= maxItems) break;
    const key = normalizeToken(entry);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return { ok: true, value: out, missing: false };
}

export function normalizeStringList(value: unknown, maxItems: number): string[] {
  const parsed = parseProviderStringList(value, maxItems, 'invalid_list');
  return parsed.ok ? parsed.value : [];
}

export function normalizeOverview(value: unknown, maxLen = 4000): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function deriveCompleteness(
  genres: string[],
  subgenres: string[],
  overview: string | null,
): Completeness {
  if (!genres.length) return 'unavailable';
  const hasOverview = Boolean(overview && overview.trim());
  if (hasOverview || subgenres.length > 0) return 'complete';
  return 'partial';
}

export function toCompatibilityMedia(record: MediaFeatureRecord): CompatibilityMediaPayload | null {
  if (record.completeness === 'unavailable') return null;
  return {
    id: record.media_id,
    genres: [...record.genres],
    subgenres: [...record.subgenres],
    overview: record.overview || '',
  };
}

export function isFresh(record: MediaFeatureRecord, nowMs: number): boolean {
  const expires = Date.parse(record.expires_at);
  return Number.isFinite(expires) && expires > nowMs;
}

export function isUsable(record: MediaFeatureRecord): boolean {
  return record.completeness === 'complete' || record.completeness === 'partial';
}

export function completenessRank(completeness: Completeness): number {
  if (completeness === 'complete') return 2;
  if (completeness === 'partial') return 1;
  return 0;
}

/** Prefer richer usable metadata; never replace usable rows with weaker incomplete ones. */
export function shouldWriteCacheRecord(
  existing: MediaFeatureRecord | null | undefined,
  incoming: MediaFeatureRecord,
  options: { confirmedNotFound?: boolean } = {},
): boolean {
  if (!existing) {
    if (incoming.completeness === 'unavailable') {
      return Boolean(options.confirmedNotFound);
    }
    return isUsable(incoming);
  }
  if (incoming.completeness === 'unavailable') {
    // Confirmed 404 may replace even usable rows (title gone).
    return Boolean(options.confirmedNotFound);
  }
  if (!isUsable(incoming)) return false;
  if (!isUsable(existing)) return true;
  return completenessRank(incoming.completeness) >= completenessRank(existing.completeness);
}

export function ttlForCompleteness(
  completeness: Completeness,
  config: { completeTtlSeconds: number; partialTtlSeconds: number; unavailableTtlSeconds: number },
): number {
  if (completeness === 'complete') return config.completeTtlSeconds;
  if (completeness === 'partial') return config.partialTtlSeconds;
  return config.unavailableTtlSeconds;
}

/**
 * Parse Retry-After as delta-seconds or HTTP-date.
 * Never shortens a valid delta; returns whole seconds to wait from nowMs.
 */
export function parseRetryAfterHeader(header: string | null | undefined, nowMs: number): number | null {
  if (header == null) return null;
  const trimmed = String(header).trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.trunc(seconds);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs)) return null;
  return Math.max(0, Math.ceil((dateMs - nowMs) / 1000));
}

export function buildRecordFromTraktPayload(
  identity: MediaIdentity,
  payload: Record<string, unknown>,
  schemaVersion: string,
  nowMs: number,
  ttlConfig: { completeTtlSeconds: number; partialTtlSeconds: number; unavailableTtlSeconds: number },
): MediaFeatureRecord | { error: string } {
  const ids = payload.ids && typeof payload.ids === 'object' && !Array.isArray(payload.ids)
    ? payload.ids as Record<string, unknown>
    : null;
  const returnedId = Number(ids?.trakt);
  if (!Number.isSafeInteger(returnedId) || returnedId <= 0) {
    return { error: 'invalid_trakt_id' };
  }
  if (returnedId !== identity.traktId) {
    return { error: 'mismatched_trakt_id' };
  }

  if (payload.overview != null && typeof payload.overview !== 'string') {
    return { error: 'invalid_overview' };
  }

  const genresParsed = parseProviderStringList(payload.genres, 32, 'invalid_genres');
  if (!genresParsed.ok) return { error: genresParsed.error };
  const subgenresParsed = parseProviderStringList(payload.subgenres, 64, 'invalid_subgenres');
  if (!subgenresParsed.ok) return { error: subgenresParsed.error };

  const genres = genresParsed.value;
  const subgenres = subgenresParsed.value;
  const overview = normalizeOverview(payload.overview, 4000);

  // Valid response with no genres is missing metadata — not a confirmed 404 / negative cache.
  if (!genres.length) {
    return { error: 'missing_genres' };
  }

  const completeness = deriveCompleteness(genres, subgenres, overview);
  const ttl = ttlForCompleteness(completeness, ttlConfig);
  const fetchedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + ttl * 1000).toISOString();

  return {
    media_id: identity.mediaId,
    media_type: identity.mediaType,
    trakt_id: identity.traktId,
    genres,
    subgenres,
    overview,
    completeness,
    metadata_schema_version: schemaVersion,
    fetched_at: fetchedAt,
    expires_at: expiresAt,
    last_error: null,
  };
}

export function buildUnavailableRecord(
  identity: MediaIdentity,
  schemaVersion: string,
  nowMs: number,
  ttlSeconds: number,
  lastError: string,
): MediaFeatureRecord {
  return {
    media_id: identity.mediaId,
    media_type: identity.mediaType,
    trakt_id: identity.traktId,
    genres: [],
    subgenres: [],
    overview: null,
    completeness: 'unavailable',
    metadata_schema_version: schemaVersion,
    fetched_at: new Date(nowMs).toISOString(),
    expires_at: new Date(nowMs + ttlSeconds * 1000).toISOString(),
    last_error: lastError.slice(0, 64),
  };
}
