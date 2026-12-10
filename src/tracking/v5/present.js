/**
 * V5 Discover presentation — single quality predicate + bounded utility.
 * Watchlist / Friends For You must NOT call this (personal R order only).
 */

import { V5_R_MAX, V5_QUALITY_MIN_R, V5_QUALITY_GAP, V5_QUALITY_SLACK, V5_LAMBDA_REL, V5_LAMBDA_DEFICIT, V5_LAMBDA_REDUNDANCY, V5_STREAK_SOFT_CAP, V5_MIN_ALTERNATIVES_FOR_STREAK, V5_PRESENTATION_MATCH_GAP, V5_PRESENTATION_DEEP_MATCH_GAP, } from './constants';
import { thematicSimilarity } from './similarity';

function clip01(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

export function isQualityCandidate(row, topRow, { gap = V5_QUALITY_GAP, slack = V5_QUALITY_SLACK } = {}) {
  if (!row || !topRow) {
    return false;
  }
  if (!Number.isFinite(row.R) || row.R < V5_QUALITY_MIN_R) {
    return false;
  }
  if (!row.hasEvidence || !Number.isFinite(row.matchPercent) || !row.primaryInterestId) {
    return false;
  }
  const topR = Number(topRow.R) || 0;
  const topMatch = Number(topRow.matchPercent);
  const match = Number(row.matchPercent);
  if (Number.isFinite(topMatch) && Number.isFinite(match) && match < topMatch - slack) {
    return false;
  }
  if (row.R < topR - gap) {
    return false;
  }
  const unc = Number(row.unc);
  const hasSubs = Boolean(row.features?.avail?.S);
  if (!hasSubs && !(unc >= 0.85)) {
    return false;
  }
  return true;
}

/**
 * Effective importance after exhausting interests — renormalizes remaining shares.
 */
export function effectiveImportanceMap(taste, exhaustedIds) {
  const exhausted = exhaustedIds instanceof Set ? exhaustedIds : new Set(exhaustedIds || []);
  const live = (taste?.interests || []).filter(
    (interest) => interest.importance > 0 && !exhausted.has(interest.id)
  );
  const Z = live.reduce((sum, interest) => sum + interest.importance, 0);
  const map = {};
  live.forEach((interest) => {
    map[interest.id] = Z > 0 ? interest.importance / Z : 0;
  });
  return map;
}

export function boundedDeficit(effImportance, count, nSelected) {
  const target = (Number(effImportance) || 0) * (nSelected + 1);
  const rawGap = Math.max(0, target - (Number(count) || 0));
  return Math.min(1, rawGap);
}

export function presentationMatchGap(nSelected) {
  // First eight positions keep the same tight bound; a linear increase
  // thereafter makes room for secondary interests deeper in See All.
  return Math.min(V5_PRESENTATION_DEEP_MATCH_GAP,
    V5_PRESENTATION_MATCH_GAP + Math.max(0, nSelected - 7));
}

function familyOf(row) {
  return row.primaryFamily || row.primaryInterestId || 'unknown';
}

/**
 * One quality policy, relative to the candidate's own interest leader.
 * A global leader may be from a different interest with less conflict evidence.
 */
export function qualifiedDiscoverRows(scoredRows) {
  const leaders = new Map();
  (scoredRows || []).forEach((row) => {
    const id = row.primaryInterestId;
    if (!id || !isQualityCandidate(row, row)) return;
    if (!leaders.has(id) || row.R > leaders.get(id).R) leaders.set(id, row);
  });
  return (scoredRows || []).filter((row) => isQualityCandidate(row, leaders.get(row.primaryInterestId)));
}

/**
 * Quality controls eligibility for diversity, not See All membership.
 * Rail is the qualified-only view; See All keeps every matchable candidate.
 * A non-qualified title can appear only when it is the raw-score leader,
 * never because of novelty or an interest deficit.
 */
export function presentDiscoverRanking(scoredRows, taste, {
  limit = 40,
  applyDiversity = true,
  includeTail = false,
} = {}) {
  const rows = presentPersonalRelevanceOrder(scoredRows);
  const maxSeats = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : rows.length;
  if (!rows.length || maxSeats <= 0) return [];
  if (!taste?.ready) return [];
  const matchable = rows.filter((row) => Number.isFinite(row.R) && Number.isFinite(row.matchPercent));
  const quality = qualifiedDiscoverRows(matchable);
  const qualifiedIds = new Set(quality.map((row) => row.id));
  const remaining = (includeTail ? matchable : quality).slice();
  const eligibleCount = (taste.interests || []).filter((i) => i.importance > 0).length;
  if (!applyDiversity || eligibleCount <= 1 || qualifiedIds.size <= 1 || remaining.length <= 1) {
    return remaining.slice(0, maxSeats);
  }

  const selected = [];
  const counts = new Map();
  let streakFamily = null;
  let streakLen = 0;
  let qualityLeft = qualifiedIds.size;
  // Cache max similarity to selected rows; compute only for promotable items.
  const redundancy = new Map();

  while (selected.length < maxSeats && remaining.length) {
    if (!qualityLeft) {
      selected.push(...remaining.slice(0, maxSeats - selected.length));
      break;
    }
    const leader = remaining[0];
    let bestIndex = 0;
    // Protect global raw leader at the first seat. Later promotions compete
    // only against remaining items within the fixed Match gap.
    if (selected.length && qualifiedIds.has(leader.id)) {
      const competitive = remaining.filter((row) => qualifiedIds.has(row.id)
        && row.matchPercent >= leader.matchPercent - presentationMatchGap(selected.length));
      const supply = new Set(competitive.map((row) => row.primaryInterestId));
      const exhausted = new Set((taste.interests || []).filter((i) => !supply.has(i.id)).map((i) => i.id));
      const effective = effectiveImportanceMap(taste, exhausted);
      const activeSeats = [...counts].reduce((sum, [id, count]) => sum + (supply.has(id) ? count : 0), 0);
      const alternatives = competitive.filter((row) => familyOf(row) !== streakFamily).length;
      const competitiveIds = new Set(competitive.map((row) => row.id));
      let bestUtility = -Infinity;
      remaining.forEach((row, index) => {
        const eligible = competitiveIds.has(row.id);
        if (!eligible) return;
        const relNorm = clip01(row.R / V5_R_MAX);
        let utility = V5_LAMBDA_REL * relNorm;
        if (eligible) {
          const id = row.primaryInterestId;
          const deficit = boundedDeficit(effective[id] || 0, counts.get(id) || 0, activeSeats);
          utility += V5_LAMBDA_DEFICIT * deficit - V5_LAMBDA_REDUNDANCY * (redundancy.get(row.id) || 0);
          if (familyOf(row) === streakFamily && streakLen >= V5_STREAK_SOFT_CAP && alternatives >= V5_MIN_ALTERNATIVES_FOR_STREAK) {
            utility -= 0.10;
          }
        }
        // Iterating raw-score order keeps deterministic relevance/id ties.
        if (utility > bestUtility) {
          bestUtility = utility;
          bestIndex = index;
        }
      });
    }
    const [best] = remaining.splice(bestIndex, 1);
    selected.push(best);
    if (qualifiedIds.has(best.id)) qualityLeft -= 1;
    redundancy.delete(best.id);
    remaining.forEach((row) => {
      if (!qualifiedIds.has(row.id)) return;
      redundancy.set(row.id, Math.max(redundancy.get(row.id) || 0, thematicSimilarity(row.features, best.features)));
    });
    const id = best.primaryInterestId;
    if (id && best.R > 0) counts.set(id, (counts.get(id) || 0) + 1);
    const family = familyOf(best);
    if (family === streakFamily) streakLen += 1;
    else {
      streakFamily = family;
      streakLen = 1;
    }
  }
  return selected;
}

/**
 * Personal relevance order — Watchlist For You / Friends For You.
 * No diversity / utility pass.
 */
export function presentPersonalRelevanceOrder(scoredRows, { limit = Infinity } = {}) {
  const rows = (Array.isArray(scoredRows) ? scoredRows : [])
    .slice()
    .sort((a, b) => {
      if (b.R !== a.R) {
        return b.R - a.R;
      }
      return String(a.id).localeCompare(String(b.id));
    });
  if (!Number.isFinite(limit)) {
    return rows;
  }
  return rows.slice(0, Math.max(0, limit));
}
