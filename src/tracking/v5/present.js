/**
 * V5 Discover presentation — single quality predicate + bounded utility.
 * Watchlist / Friends For You must NOT call this (personal R order only).
 */

import { V5_R_MAX, V5_QUALITY_GAP, V5_QUALITY_SLACK, V5_LAMBDA_REL, V5_LAMBDA_DEFICIT, V5_LAMBDA_REDUNDANCY, V5_STREAK_SOFT_CAP, V5_MIN_ALTERNATIVES_FOR_STREAK, } from './constants';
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
  if (!(row.R > 0)) {
    return false;
  }
  if (!row.hasEvidence) {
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

function redundancyScore(candidateFeatures, selectedFeatures) {
  let best = 0;
  (selectedFeatures || []).forEach((features) => {
    const value = thematicSimilarity(candidateFeatures, features);
    if (value > best) {
      best = value;
    }
  });
  return best;
}

function familyOf(row) {
  return row.primaryFamily || row.primaryInterestId || 'unknown';
}

/**
 * Present Discover ranking from already-scored rows.
 * Protects top-1 by R; fills remaining seats by utility among quality.
 * Non-quality appended by R desc after quality pool is used.
 * Streak soft-cap only when ≥2 qualified alternatives remain.
 */
export function presentDiscoverRanking(scoredRows, taste, {
  limit = 40,
  applyDiversity = true,
} = {}) {
  const rows = (Array.isArray(scoredRows) ? scoredRows : [])
    .slice()
    .sort((a, b) => {
      if (b.R !== a.R) {
        return b.R - a.R;
      }
      return String(a.id).localeCompare(String(b.id));
    });

  if (!rows.length) {
    return [];
  }

  if (!taste?.ready) {
    return rows.slice(0, limit);
  }

  const eligibleCount = (taste.interests || []).filter((i) => i.importance > 0).length;
  if (!applyDiversity || eligibleCount <= 1) {
    return rows.slice(0, limit);
  }

  const top1 = rows[0];
  const quality = [];
  const nonQuality = [];
  rows.forEach((row) => {
    if (isQualityCandidate(row, top1)) {
      quality.push(row);
    } else {
      nonQuality.push(row);
    }
  });

  const selected = [];
  const selectedFeatures = [];
  const counts = new Map();
  const exhausted = new Set();
  let streakFamily = null;
  let streakLen = 0;

  const maxSeats = Math.max(0, Number(limit) || 0);
  if (maxSeats <= 0) {
    return [];
  }

  // Protect top-1
  selected.push(top1);
  selectedFeatures.push(top1.features);
  counts.set(familyOf(top1), 1);
  streakFamily = familyOf(top1);
  streakLen = 1;
  const remainingQuality = quality.filter((row) => row.id !== top1.id);

  while (selected.length < maxSeats && remainingQuality.length) {
    const nSelected = selected.length;
    const eff = effectiveImportanceMap(taste, exhausted);

    // Mark exhausted interests with no remaining quality supply.
    (taste.interests || []).forEach((interest) => {
      if (exhausted.has(interest.id) || !(interest.importance > 0)) {
        return;
      }
      const hasSupply = remainingQuality.some(
        (row) => (row.primaryInterestId === interest.id || row.primaryFamily === interest.family)
          && isQualityCandidate(row, top1)
      );
      if (!hasSupply) {
        exhausted.add(interest.id);
      }
    });
    const effLive = effectiveImportanceMap(taste, exhausted);

    let best = null;
    let bestU = -Infinity;
    remainingQuality.forEach((row) => {
      const family = familyOf(row);
      const interest = (taste.interests || []).find(
        (item) => item.id === row.primaryInterestId || item.family === family
      );
      const interestId = interest?.id;
      const effImp = interestId ? (effLive[interestId] || 0) : 0;
      const deficit = boundedDeficit(effImp, counts.get(family) || 0, nSelected);
      const relNorm = clip01(row.R / V5_R_MAX);
      const red = redundancyScore(row.features, selectedFeatures);
      let U = V5_LAMBDA_REL * relNorm
        + V5_LAMBDA_DEFICIT * deficit
        - V5_LAMBDA_REDUNDANCY * red;

      // Conditional streak soft-cap
      if (
        streakFamily
        && family === streakFamily
        && streakLen >= V5_STREAK_SOFT_CAP
      ) {
        const alternatives = remainingQuality.filter((other) => (
          other.id !== row.id
          && familyOf(other) !== streakFamily
          && isQualityCandidate(other, top1)
        )).length;
        if (alternatives >= V5_MIN_ALTERNATIVES_FOR_STREAK) {
          U -= 0.20;
        }
      }

      if (U > bestU || (U === bestU && row.R > (best?.R || -Infinity))) {
        bestU = U;
        best = row;
      }
    });

    if (!best) {
      break;
    }
    selected.push(best);
    selectedFeatures.push(best.features);
    const fam = familyOf(best);
    counts.set(fam, (counts.get(fam) || 0) + 1);
    if (fam === streakFamily) {
      streakLen += 1;
    } else {
      streakFamily = fam;
      streakLen = 1;
    }
    const idx = remainingQuality.findIndex((row) => row.id === best.id);
    if (idx >= 0) {
      remainingQuality.splice(idx, 1);
    }
    void eff;
  }

  if (selected.length < maxSeats) {
    const selectedIds = new Set(selected.map((row) => row.id));
    const tail = [...remainingQuality, ...nonQuality]
      .filter((row) => !selectedIds.has(row.id))
      .sort((a, b) => {
        if (b.R !== a.R) {
          return b.R - a.R;
        }
        return String(a.id).localeCompare(String(b.id));
      });
    for (let i = 0; i < tail.length && selected.length < maxSeats; i += 1) {
      selected.push(tail[i]);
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
