/**
 * Testable TC-009 analysis pipeline (auth already resolved).
 * Final authorize always runs after hydrate + score before returning scores.
 */
import type { HydrateResult } from '../media-feature-cache/types.ts';
import { buildEngineRows } from './engineInput.ts';
import { hydrationMediaIds, planHydrationOrder } from './hydratePlan.ts';
import {
  mapEngineToPublicResponse,
  mapUnavailableResponse,
} from './responseMapper.ts';
import type {
  EngineResult,
  RatedMediaEntry,
  TasteCompatibilityResponseDto,
} from './types.ts';

export type PipelineDeps = {
  authorize: (actorId: string, peerId: string) => Promise<{ allowed: boolean } | { error: string }>;
  fetchRatedMedia: (actorId: string, peerId: string) => Promise<
    | { ok: true; actorEntries: RatedMediaEntry[]; peerEntries: RatedMediaEntry[] }
    | { ok: false; status: 'unavailable' | 'error' }
  >;
  hydrate: (mediaIds: string[]) => Promise<HydrateResult>;
  calculate: (left: unknown[], right: unknown[]) => EngineResult;
  engineVersion: string;
  now?: () => number;
  deadlineAtMs?: number;
};

export type PipelineResult =
  | { kind: 'business'; status: number; body: TasteCompatibilityResponseDto }
  | { kind: 'error'; status: number; error: string };

function pastDeadline(deps: PipelineDeps): boolean {
  if (deps.deadlineAtMs == null) return false;
  const now = deps.now ? deps.now() : Date.now();
  return now >= deps.deadlineAtMs;
}

export async function runTasteCompatibilityPipeline(
  actorId: string,
  peerId: string,
  deps: PipelineDeps,
): Promise<PipelineResult> {
  if (pastDeadline(deps)) {
    return { kind: 'error', status: 503, error: 'deadline_exceeded' };
  }

  const early = await deps.authorize(actorId, peerId);
  if ('error' in early) {
    return { kind: 'error', status: 500, error: 'authorize_failed' };
  }
  if (!early.allowed) {
    return {
      kind: 'business',
      status: 200,
      body: mapUnavailableResponse(deps.engineVersion),
    };
  }

  const ratings = await deps.fetchRatedMedia(actorId, peerId);
  if (!ratings.ok) {
    if (ratings.status === 'unavailable') {
      return {
        kind: 'business',
        status: 200,
        body: mapUnavailableResponse(deps.engineVersion),
      };
    }
    return { kind: 'error', status: 500, error: 'ratings_failed' };
  }

  if (pastDeadline(deps)) {
    return { kind: 'error', status: 503, error: 'deadline_exceeded' };
  }

  const plan = planHydrationOrder(ratings.actorEntries, ratings.peerEntries);
  const mediaIds = hydrationMediaIds(plan);

  let hydrateResult: HydrateResult;
  try {
    hydrateResult = await deps.hydrate(mediaIds);
  } catch {
    return { kind: 'error', status: 502, error: 'hydrate_failed' };
  }

  const mediaById: Record<string, { id: string; genres: string[]; subgenres: string[]; overview: string } | null> = {};
  for (const mediaId of mediaIds) {
    mediaById[mediaId] = hydrateResult.items[mediaId]?.media ?? null;
  }

  let engineResult: EngineResult;
  try {
    engineResult = deps.calculate(
      buildEngineRows(ratings.actorEntries, mediaById),
      buildEngineRows(ratings.peerEntries, mediaById),
    );
  } catch {
    return { kind: 'error', status: 500, error: 'engine_failed' };
  }

  const metadataIncomplete = Boolean(
    hydrateResult.budgetExhausted
    || hydrateResult.rateLimited
    || hydrateResult.deadlineExceeded
    || hydrateResult.missing > 0,
  );

  if (pastDeadline(deps)) {
    return { kind: 'error', status: 503, error: 'deadline_exceeded' };
  }

  const finalAuth = await deps.authorize(actorId, peerId);
  if ('error' in finalAuth) {
    return { kind: 'error', status: 500, error: 'authorize_failed' };
  }
  if (!finalAuth.allowed) {
    return {
      kind: 'business',
      status: 200,
      body: mapUnavailableResponse(deps.engineVersion),
    };
  }

  return {
    kind: 'business',
    status: 200,
    body: mapEngineToPublicResponse(engineResult, { metadataIncomplete }),
  };
}
