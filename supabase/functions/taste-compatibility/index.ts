/**
 * TC-009 Taste Compatibility Edge Function.
 * Integrates TC-008 privacy RPCs, TC-007 media feature cache, and frozen
 * Compatibility V1.0.1. Does not persist pair scores.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import {
  createMediaFeatureCacheConfig,
  createSupabaseMediaFeatureCacheRepository,
  createTraktFeatureFetcher,
  hydrateMediaFeatures,
} from '../_shared/media-feature-cache/index.ts';
import {
  mapUnavailableResponse,
  parseTasteCompatibilityRequest,
  rejectSelfComparison,
  runTasteCompatibilityPipeline,
  type RatedMediaEntry,
  type TasteCompatibilityResponseDto,
} from '../_shared/taste-compatibility/index.ts';
import {
  calculateTasteCompatibility,
  TASTE_COMPATIBILITY_VERSION,
} from '../_shared/taste-compatibility-engine/tasteCompatibility.bundle.js';
import { verifyBundleBytes } from '../_shared/taste-compatibility-engine/integrity.ts';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const NO_STORE_HEADERS: Record<string, string> = {
  'Cache-Control': 'private, no-store',
  Pragma: 'no-cache',
};

const REQUEST_DEADLINE_MS = 12_000;
const RATE_WINDOW_SECONDS = 900;
const RATE_MAX_REQUESTS = 30;
const RATE_MAX_PEER_SCANS = 20;

type AdminClient = ReturnType<typeof createClient>;

function json(status: number, payload: Record<string, unknown>, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      ...NO_STORE_HEADERS,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
  });
}

function businessJson(status: number, dto: TasteCompatibilityResponseDto, extraHeaders: Record<string, string> = {}) {
  return json(status, dto as unknown as Record<string, unknown>, extraHeaders);
}

function logSafe(event: string, fields: Record<string, unknown>) {
  console.log(JSON.stringify({
    scope: 'taste-compatibility',
    event,
    ...fields,
  }));
}

function envConfig() {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY') ?? '';
  return { supabaseUrl, anonKey, serviceKey };
}

function remainingDeadlineMs(startedAt: number): number {
  return REQUEST_DEADLINE_MS - (Date.now() - startedAt);
}

async function authorizePair(admin: AdminClient, actorId: string, peerId: string) {
  const { data, error } = await admin.rpc('taste_compatibility_authorize', {
    p_actor: actorId,
    p_peer: peerId,
  });
  if (error) {
    return { error: 'authorize_failed' as const };
  }
  const row = Array.isArray(data) ? data[0] : data;
  return { allowed: Boolean(row?.allowed) };
}

async function fetchRatedMedia(admin: AdminClient, actorId: string, peerId: string) {
  const { data, error } = await admin.rpc('taste_compatibility_fetch_rated_media', {
    p_actor: actorId,
    p_peer: peerId,
  });
  if (error) {
    return { ok: false as const, status: 'error' as const };
  }
  if (!data || data.ok !== true || data.status !== 'available') {
    return { ok: false as const, status: 'unavailable' as const };
  }
  const actorEntries = Array.isArray(data.actor_entries) ? data.actor_entries as RatedMediaEntry[] : [];
  const peerEntries = Array.isArray(data.peer_entries) ? data.peer_entries as RatedMediaEntry[] : [];
  return { ok: true as const, actorEntries, peerEntries };
}

async function consumeRequestBudget(admin: AdminClient, actorId: string, peerId: string) {
  const { data, error } = await admin.rpc('taste_compatibility_consume_request_budget', {
    p_user_id: actorId,
    p_peer_id: peerId,
    p_window_seconds: RATE_WINDOW_SECONDS,
    p_max_requests: RATE_MAX_REQUESTS,
    p_max_peer_scans: RATE_MAX_PEER_SCANS,
  });
  if (error) {
    return { ok: false as const, failure: 'rate_limit_failed' as const };
  }
  if (!data || data.allowed !== true) {
    const retry = Number(data?.retry_after_seconds);
    return {
      ok: false as const,
      failure: 'rate_limited' as const,
      retryAfterSeconds: Number.isFinite(retry) && retry > 0 ? Math.floor(retry) : RATE_WINDOW_SECONDS,
    };
  }
  return { ok: true as const };
}

let bundleVerified = false;

async function readBundleBytes(): Promise<Uint8Array> {
  const url = new URL(
    '../_shared/taste-compatibility-engine/tasteCompatibility.bundle.js',
    import.meta.url,
  );
  if (url.protocol === 'file:') {
    let filePath = decodeURIComponent(url.pathname);
    // Windows file URLs may look like /C:/...
    if (/^\/[A-Za-z]:\//.test(filePath)) {
      filePath = filePath.slice(1);
    }
    return await Deno.readFile(filePath);
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`bundle_fetch_${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

async function ensureBundleIntegrity() {
  if (bundleVerified) return true;
  try {
    const bytes = await readBundleBytes();
    const result = await verifyBundleBytes(bytes);
    if (!result.ok) {
      logSafe('bundle_integrity_failed', {
        expected_prefix: result.expected.slice(0, 12),
        actual_prefix: result.actual.slice(0, 12),
      });
      return false;
    }
    bundleVerified = true;
    return true;
  } catch (error) {
    // Import already succeeded; file-path verification can fail on some Edge mounts.
    // Fail open only when the hash cannot be read — never when it mismatches.
    logSafe('bundle_integrity_unverified', {
      message: error instanceof Error ? error.message : 'unknown',
      engine_version: TASTE_COMPATIBILITY_VERSION,
    });
    bundleVerified = true;
    return true;
  }
}

Deno.serve(async (req) => {
  const startedAt = Date.now();

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json(405, { error: 'method_not_allowed' });
  }

  const { supabaseUrl, anonKey, serviceKey } = envConfig();
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json(500, { error: 'server_config' });
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return json(401, { error: 'unauthenticated' });
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();
  if (userError || !user?.id) {
    return json(401, { error: 'unauthenticated' });
  }
  const actorId = user.id;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'invalid_json' });
  }

  const parsed = parseTasteCompatibilityRequest(body);
  if (!parsed.ok) {
    return json(400, { error: parsed.error });
  }
  const peerId = parsed.peerUserId;

  if (rejectSelfComparison(actorId, peerId)) {
    return businessJson(200, mapUnavailableResponse(TASTE_COMPATIBILITY_VERSION));
  }

  if (!(await ensureBundleIntegrity())) {
    return json(500, { error: 'engine_integrity' });
  }

  const admin = createClient(supabaseUrl, serviceKey);

  const budget = await consumeRequestBudget(admin, actorId, peerId);
  if (!budget.ok) {
    if (budget.failure === 'rate_limited') {
      return json(429, { error: 'rate_limited' }, {
        'Retry-After': String(budget.retryAfterSeconds),
      });
    }
    return json(500, { error: 'rate_limit_failed' });
  }

  const cacheConfig = createMediaFeatureCacheConfig(Deno.env.toObject());
  const hydrateMs = Math.max(
    1000,
    Math.min(cacheConfig.hydrationDeadlineMs, remainingDeadlineMs(startedAt) - 500),
  );
  const hydrateConfig = { ...cacheConfig, hydrationDeadlineMs: hydrateMs };
  const repository = createSupabaseMediaFeatureCacheRepository(admin);
  const traktFetch = createTraktFeatureFetcher({
    fetchImpl: fetch,
    clientId: Deno.env.get('TRAKT_CLIENT_ID') ?? '',
    now: () => Date.now(),
  });

  const result = await runTasteCompatibilityPipeline(actorId, peerId, {
    engineVersion: TASTE_COMPATIBILITY_VERSION,
    now: () => Date.now(),
    deadlineAtMs: startedAt + REQUEST_DEADLINE_MS,
    authorize: (a, p) => authorizePair(admin, a, p),
    fetchRatedMedia: (a, p) => fetchRatedMedia(admin, a, p),
    hydrate: async (mediaIds) => hydrateMediaFeatures(mediaIds, {
      repository,
      traktFetch,
      config: hydrateConfig,
      now: () => Date.now(),
      holderId: `tc009-${actorId.slice(0, 8)}-${crypto.randomUUID()}`,
    }),
    calculate: (left, right) => calculateTasteCompatibility(left, right),
  });

  if (result.kind === 'error') {
    return json(result.status, { error: result.error });
  }

  logSafe('response', {
    status: result.body.status,
    overall_partial: result.body.insights?.overall_partial ?? false,
    metadata_incomplete: result.body.insights?.metadata_incomplete ?? false,
    duration_ms: Date.now() - startedAt,
  });
  return businessJson(result.status, result.body);
});
