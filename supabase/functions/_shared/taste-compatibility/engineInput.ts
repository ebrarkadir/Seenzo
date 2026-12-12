/**
 * Map authorized ratings + hydrated metadata into frozen engine rows.
 * Preserve every valid rated row even when metadata is missing.
 * Never invent genres/themes.
 */
import type { CompatibilityMediaPayload } from '../media-feature-cache/types.ts';
import type { RatedMediaEntry } from './types.ts';

export type EngineRatingRow = {
  id: string;
  mediaKind: 'movie' | 'show';
  rating: number;
  media: {
    id: string;
    genres: string[];
    subgenres: string[];
    overview: string;
  };
};

export function buildEngineRows(
  entries: RatedMediaEntry[],
  mediaById: Record<string, CompatibilityMediaPayload | null | undefined>,
): EngineRatingRow[] {
  const rows: EngineRatingRow[] = [];
  for (const entry of entries || []) {
    if (!entry || typeof entry.media_id !== 'string') continue;
    if (entry.media_type !== 'movie' && entry.media_type !== 'show') continue;
    const rating = Number(entry.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 10) continue;
    const mediaId = entry.media_id.trim();
    if (!mediaId) continue;
    const hydrated = mediaById[mediaId];
    const media = hydrated
      ? {
        id: mediaId,
        genres: Array.isArray(hydrated.genres) ? [...hydrated.genres] : [],
        subgenres: Array.isArray(hydrated.subgenres) ? [...hydrated.subgenres] : [],
        overview: typeof hydrated.overview === 'string' ? hydrated.overview : '',
      }
      : {
        id: mediaId,
        genres: [],
        subgenres: [],
        overview: '',
      };
    rows.push({
      id: mediaId,
      mediaKind: entry.media_type,
      rating,
      media,
    });
  }
  return rows;
}

export function countUsableMetadata(
  entries: RatedMediaEntry[],
  mediaById: Record<string, CompatibilityMediaPayload | null | undefined>,
): { total: number; withGenres: number } {
  let total = 0;
  let withGenres = 0;
  for (const entry of entries || []) {
    if (!entry?.media_id) continue;
    if (entry.media_type !== 'movie' && entry.media_type !== 'show') continue;
    total += 1;
    const media = mediaById[entry.media_id];
    if (media && Array.isArray(media.genres) && media.genres.length > 0) {
      withGenres += 1;
    }
  }
  return { total, withGenres };
}
