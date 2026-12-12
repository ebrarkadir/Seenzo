/** TC-009 public and internal types (server-only). */

export type CompatibilityBusinessStatus =
  | 'available'
  | 'unavailable'
  | 'insufficient_data';

export type RatedMediaEntry = {
  media_id: string;
  media_type: 'movie' | 'show';
  rating: number;
};

export type EngineCategoryResult = {
  status: string;
  score: number | null;
  confidence: string | null;
  partial?: boolean;
  reason?: string;
  counts?: Record<string, unknown>;
  coverage?: number;
  components?: Record<string, unknown>;
};

export type EngineResult = {
  version: string;
  overall: EngineCategoryResult;
  movies: EngineCategoryResult;
  shows: EngineCategoryResult;
};

export type PublicCategoryDto = {
  status: CompatibilityBusinessStatus;
  score: number | null;
  confidence: 'low' | 'medium' | 'high' | null;
};

export type PublicInsightsDto = {
  /** True when only one of movies/shows produced an available score. */
  overall_partial: boolean;
  /** True when hydration was budget/rate/deadline constrained. */
  metadata_incomplete: boolean;
  /** True when engine lacked rating signal (not merely missing genres). */
  rating_signal_insufficient: boolean;
  /** High-level aggregate tone only — never title lists. */
  agreement_tone: 'aligned' | 'mixed' | 'divergent' | 'unknown';
};

export type TasteCompatibilityResponseDto = {
  contract_version: 'tc009-1';
  engine_version: string;
  status: CompatibilityBusinessStatus;
  overall: PublicCategoryDto | null;
  movies: PublicCategoryDto | null;
  shows: PublicCategoryDto | null;
  insights: PublicInsightsDto | null;
};

export type HydrationPriorityItem = {
  mediaId: string;
  mediaType: 'movie' | 'show';
  informative: boolean;
  shared: boolean;
};
