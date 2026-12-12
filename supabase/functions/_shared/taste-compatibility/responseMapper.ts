/**
 * Explicit allowlisted public DTO mapper.
 * Never serialize raw engine result, ratings, media IDs, or private settings.
 */
import type {
  CompatibilityBusinessStatus,
  EngineCategoryResult,
  EngineResult,
  PublicCategoryDto,
  PublicInsightsDto,
  TasteCompatibilityResponseDto,
} from './types.ts';

export const TC009_CONTRACT_VERSION = 'tc009-1' as const;

function mapConfidence(value: unknown): 'low' | 'medium' | 'high' | null {
  if (value === 'low' || value === 'medium' || value === 'high') return value;
  return null;
}

function mapCategory(category: EngineCategoryResult | null | undefined): PublicCategoryDto {
  if (!category || category.status !== 'available' || category.score == null) {
    return {
      status: 'insufficient_data',
      score: null,
      confidence: null,
    };
  }
  return {
    status: 'available',
    score: Number.isInteger(category.score) ? category.score : null,
    confidence: mapConfidence(category.confidence),
  };
}

function agreementTone(engine: EngineResult): PublicInsightsDto['agreement_tone'] {
  const score = engine.overall?.status === 'available' ? engine.overall.score : null;
  if (score == null || !Number.isFinite(score)) return 'unknown';
  if (score >= 70) return 'aligned';
  if (score >= 40) return 'mixed';
  return 'divergent';
}

function ratingSignalInsufficient(engine: EngineResult): boolean {
  const reasons = [engine.movies?.reason, engine.shows?.reason, engine.overall?.status];
  return reasons.includes('insufficient_rating_signal')
    || (
      engine.overall?.status === 'insufficient_data'
      && engine.movies?.reason === 'insufficient_rating_signal'
      && engine.shows?.reason === 'insufficient_rating_signal'
    );
}

export type MapAvailableOptions = {
  metadataIncomplete: boolean;
};

export function mapUnavailableResponse(engineVersion = '1.0.1-offline'): TasteCompatibilityResponseDto {
  return {
    contract_version: TC009_CONTRACT_VERSION,
    engine_version: engineVersion,
    status: 'unavailable',
    overall: null,
    movies: null,
    shows: null,
    insights: null,
  };
}

export function mapEngineToPublicResponse(
  engine: EngineResult,
  options: MapAvailableOptions,
): TasteCompatibilityResponseDto {
  const movies = mapCategory(engine.movies);
  const shows = mapCategory(engine.shows);
  const overallAvailable = engine.overall?.status === 'available' && engine.overall.score != null;

  if (!overallAvailable) {
    const insights: PublicInsightsDto = {
      overall_partial: false,
      metadata_incomplete: Boolean(options.metadataIncomplete),
      rating_signal_insufficient: ratingSignalInsufficient(engine),
      agreement_tone: 'unknown',
    };
    return {
      contract_version: TC009_CONTRACT_VERSION,
      engine_version: typeof engine.version === 'string' ? engine.version : '1.0.1-offline',
      status: 'insufficient_data',
      overall: {
        status: 'insufficient_data',
        score: null,
        confidence: null,
      },
      movies,
      shows,
      insights,
    };
  }

  const overall: PublicCategoryDto = {
    status: 'available',
    score: Number.isInteger(engine.overall.score) ? engine.overall.score : null,
    confidence: mapConfidence(engine.overall.confidence),
  };

  const insights: PublicInsightsDto = {
    overall_partial: Boolean(engine.overall.partial),
    metadata_incomplete: Boolean(options.metadataIncomplete),
    rating_signal_insufficient: false,
    agreement_tone: agreementTone(engine),
  };

  return {
    contract_version: TC009_CONTRACT_VERSION,
    engine_version: typeof engine.version === 'string' ? engine.version : '1.0.1-offline',
    status: 'available',
    overall,
    movies,
    shows,
    insights,
  };
}

/** Deep-scan helper for contract tests — no media IDs / ratings leak. */
export function assertSafePublicPayload(payload: TasteCompatibilityResponseDto): string[] {
  const leaks: string[] = [];
  const json = JSON.stringify(payload);
  if (/trakt-(movie|show)-\d+/i.test(json)) leaks.push('media_id');
  if (/"rating"\s*:/.test(json)) leaks.push('rating_field');
  if (/"actor_entries"|"peer_entries"|"components"|"counts"/.test(json)) {
    leaks.push('engine_diagnostics');
  }
  if (/"visibility"|"share_activity"|"blocked"|"follow"/.test(json)) {
    leaks.push('private_social');
  }
  const allowedTop = new Set([
    'contract_version',
    'engine_version',
    'status',
    'overall',
    'movies',
    'shows',
    'insights',
  ]);
  for (const key of Object.keys(payload || {})) {
    if (!allowedTop.has(key)) leaks.push(`unexpected_top:${key}`);
  }
  return leaks;
}

export function isBusinessStatus(value: unknown): value is CompatibilityBusinessStatus {
  return value === 'available' || value === 'unavailable' || value === 'insufficient_data';
}
