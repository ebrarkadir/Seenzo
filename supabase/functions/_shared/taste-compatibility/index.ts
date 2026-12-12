/** TC-009 shared helpers for the taste-compatibility Edge Function. */

export {
  isUuid,
  parseTasteCompatibilityRequest,
  rejectSelfComparison,
} from './request.ts';
export {
  hydrationMediaIds,
  planHydrationOrder,
} from './hydratePlan.ts';
export {
  buildEngineRows,
  countUsableMetadata,
} from './engineInput.ts';
export {
  TC009_CONTRACT_VERSION,
  assertSafePublicPayload,
  isBusinessStatus,
  mapEngineToPublicResponse,
  mapUnavailableResponse,
} from './responseMapper.ts';
export {
  runTasteCompatibilityPipeline,
} from './pipeline.ts';
export type {
  PipelineDeps,
  PipelineResult,
} from './pipeline.ts';
export type {
  CompatibilityBusinessStatus,
  EngineResult,
  HydrationPriorityItem,
  PublicCategoryDto,
  PublicInsightsDto,
  RatedMediaEntry,
  TasteCompatibilityResponseDto,
} from './types.ts';
