/**
 * Deterministic, actor/peer-symmetric hydration priority for TC-009.
 * Does not invent metadata. Orders IDs for TC-007 hydrateMediaFeatures.
 */
import type { HydrationPriorityItem, RatedMediaEntry } from './types.ts';

function isInformativeRating(rating: number): boolean {
  return Number.isInteger(rating) && (rating >= 7 || rating <= 4);
}

function mediaTypeOf(entry: RatedMediaEntry): 'movie' | 'show' | null {
  if (entry.media_type === 'movie' || entry.media_type === 'show') {
    return entry.media_type;
  }
  return null;
}

type Acc = {
  mediaId: string;
  mediaType: 'movie' | 'show';
  informative: boolean;
  onActor: boolean;
  onPeer: boolean;
};

/**
 * Build a stable media_id order for hydration.
 * Priority: informative → shared → movie before show → media_id ASC.
 * Actor/peer labels never break symmetry: swapping sides yields the same order
 * for the same multiset of entries.
 */
export function planHydrationOrder(
  actorEntries: RatedMediaEntry[],
  peerEntries: RatedMediaEntry[],
): HydrationPriorityItem[] {
  const byId = new Map<string, Acc>();

  const ingest = (entries: RatedMediaEntry[], side: 'actor' | 'peer') => {
    for (const entry of entries || []) {
      if (!entry || typeof entry.media_id !== 'string') continue;
      const mediaType = mediaTypeOf(entry);
      if (!mediaType) continue;
      const mediaId = entry.media_id.trim();
      if (!mediaId) continue;
      const informative = isInformativeRating(Number(entry.rating));
      const existing = byId.get(mediaId);
      if (!existing) {
        byId.set(mediaId, {
          mediaId,
          mediaType,
          informative,
          onActor: side === 'actor',
          onPeer: side === 'peer',
        });
        continue;
      }
      existing.informative = existing.informative || informative;
      if (side === 'actor') existing.onActor = true;
      if (side === 'peer') existing.onPeer = true;
      // Preserve first-seen mediaType; identity must not flip.
    }
  };

  ingest(actorEntries, 'actor');
  ingest(peerEntries, 'peer');

  const items = [...byId.values()].map((row) => ({
    mediaId: row.mediaId,
    mediaType: row.mediaType,
    informative: row.informative,
    shared: row.onActor && row.onPeer,
  }));

  items.sort((a, b) => {
    if (a.informative !== b.informative) return a.informative ? -1 : 1;
    if (a.shared !== b.shared) return a.shared ? -1 : 1;
    if (a.mediaType !== b.mediaType) return a.mediaType === 'movie' ? -1 : 1;
    return a.mediaId < b.mediaId ? -1 : a.mediaId > b.mediaId ? 1 : 0;
  });

  return items;
}

export function hydrationMediaIds(plan: HydrationPriorityItem[]): string[] {
  return plan.map((item) => item.mediaId);
}
