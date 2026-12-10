/**
 * V5 TasteModel — interests, zero-preserving importance, negative routing.
 */

import { V5_ENGINE_VERSION, V5_RATING_NEUTRAL, V5_MIN_RATED_WITH_GENRES, V5_POS_RATING_MIN, V5_STRENGTH_SCALE, V5_MAX_INTERESTS, V5_TAU_ASSIGN, V5_HISTORY_MAX_SEED_WEIGHT, } from './constants';
import { buildMediaFeatures } from './mediaFeatures';
import { thematicSimilarity, seedWeight } from './similarity';
import { buildPreferenceProfile, mediaGenres, genrePairKey, PREFERENCE_CONFIDENCE_HISTORY, } from '../preferenceProfile';
import { mediaSubgenres, distinctiveTasteFamily, buildInterestClusters, } from '../itemSimilarity';

function clip01(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function saturate(value) {
  return clip01(value);
}

function featuresFromSeed(seed) {
  if (seed?.features) {
    return seed.features;
  }
  if (seed?.media) {
    return buildMediaFeatures(seed.media, { id: seed.id });
  }
  return buildMediaFeatures({
    id: seed?.id,
    title: seed?.title,
    genres: seed?.genres || [],
    subgenres: seed?.subgenres || [],
    overview: seed?.overview || '',
  }, { id: seed?.id });
}

function massFromPositiveSeeds(seeds) {
  let mass = 0;
  (seeds || []).forEach((seed) => {
    mass += seedWeight(seed);
  });
  return mass;
}

function interestConfidence(seeds) {
  const list = Array.isArray(seeds) ? seeds : [];
  if (!list.length) {
    return 0;
  }
  const meanConf = list.reduce((sum, seed) => {
    const c = Number.isFinite(Number(seed.ratingConfidence))
      ? Number(seed.ratingConfidence)
      : 1;
    return sum + c;
  }, 0) / list.length;
  const nFactor = Math.min(1, list.length / 3);
  return clip01(0.55 * meanConf + 0.45 * nFactor);
}

function buildPositiveMassMaps(positiveSeeds) {
  const genreMass = new Map();
  const pairMass = new Map();
  const subMass = new Map();
  (positiveSeeds || []).forEach((seed) => {
    const features = featuresFromSeed(seed);
    const w = seedWeight(seed);
    if (!(w > 0)) {
      return;
    }
    const genres = features.genres || [];
    if (genres.length) {
      const share = w / genres.length;
      genres.forEach((genre) => {
        genreMass.set(genre, (genreMass.get(genre) || 0) + share);
      });
      for (let i = 0; i < genres.length; i += 1) {
        for (let j = i + 1; j < genres.length; j += 1) {
          const pair = genrePairKey(genres[i], genres[j]);
          if (pair) {
            pairMass.set(pair, (pairMass.get(pair) || 0) + w);
          }
        }
      }
    }
    const subs = features.subgenres || [];
    if (subs.length) {
      const share = w / subs.length;
      subs.forEach((sub) => {
        subMass.set(sub, (subMass.get(sub) || 0) + share);
      });
    }
  });
  return { genreMass, pairMass, subMass };
}

function buildRetrievalKeys(genreMass, limit = 3) {
  return [...genreMass.entries()]
    .filter(([, mass]) => mass > 0)
    .sort((a, b) => {
      if (b[1] !== a[1]) {
        return b[1] - a[1];
      }
      return a[0].localeCompare(b[0]);
    })
    .slice(0, limit)
    .map(([genre]) => genre);
}

/**
 * Zero-preserving importance: mass = strength * confidence; share over positive masses.
 */
export function computeImportance(interests) {
  const list = Array.isArray(interests) ? interests : [];
  let total = 0;
  list.forEach((interest) => {
    const mass = interest.eligible ? interest.strength * interest.confidence : 0;
    interest.mass = mass;
    total += mass;
  });
  list.forEach((interest) => {
    interest.importance = total > 0 && interest.mass > 0
      ? interest.mass / total
      : 0;
  });
  return list;
}

function assignNegatives(negativeSeeds, interests) {
  const globalNegatives = [];
  (negativeSeeds || []).forEach((seed) => {
    const seedFeatures = featuresFromSeed(seed);
    let best = null;
    let bestScore = 0;
    interests.forEach((interest) => {
      if (!interest.eligible || !interest.exemplar) {
        return;
      }
      const score = thematicSimilarity(seedFeatures, interest.exemplar);
      if (score > bestScore) {
        bestScore = score;
        best = interest;
      }
    });
    const packed = {
      ...seed,
      features: seedFeatures,
      weight: seedWeight(seed),
    };
    if (best && bestScore >= V5_TAU_ASSIGN) {
      best.negativeSeeds.push(packed);
    } else {
      globalNegatives.push(packed);
    }
  });
  return globalNegatives;
}

/**
 * Build TasteModel from explicit rated seed rows (tests + shadow).
 */
export function buildTasteModelFromSeeds({
  positiveSeeds = [],
  negativeSeeds = [],
  mediaKind = 'show',
  ready = null,
  reason = null,
} = {}) {
  const positives = (Array.isArray(positiveSeeds) ? positiveSeeds : []).map((seed) => ({
    ...seed,
    features: featuresFromSeed(seed),
    weight: seedWeight(seed),
  }));
  const negatives = (Array.isArray(negativeSeeds) ? negativeSeeds : []).map((seed) => ({
    ...seed,
    features: featuresFromSeed(seed),
    weight: seedWeight(seed),
  }));

  const clusterInput = positives.filter((seed) => seed.evidenceType !== 'history').map((seed) => ({
    id: seed.id,
    rating: seed.rating,
    ratingConfidence: seed.ratingConfidence ?? 1,
    genres: seed.features.genres,
    subgenres: seed.features.subgenres,
  }));
  const clusters = buildInterestClusters(clusterInput, {
    minRating: V5_POS_RATING_MIN,
    limit: V5_MAX_INTERESTS,
  });

  const assignedPos = new Set();
  const interests = clusters.map((cluster, index) => {
    const seeds = positives.filter((seed) => cluster.seedIds.includes(seed.id));
    seeds.forEach((seed) => assignedPos.add(seed.id));
    const posMass = massFromPositiveSeeds(seeds);
    const strength = saturate(posMass / V5_STRENGTH_SCALE);
    const confidence = interestConfidence(seeds);
    const eligible = seeds.length >= 1 && posMass > 0;
    const family = distinctiveTasteFamily(cluster.genres || [])
      || cluster.distinctive?.[0]
      || cluster.key
      || `interest_${index}`;
    const masses = buildPositiveMassMaps(seeds);
    const exemplar = seeds.slice().sort((a, b) => (b.weight || 0) - (a.weight || 0))[0]?.features
      || buildMediaFeatures({ genres: cluster.genres || [], subgenres: [] });
    return {
      id: `interest:${family}:${index}`,
      family,
      key: cluster.key,
      eligible,
      strength,
      confidence,
      conflictRate: 0,
      mass: 0,
      importance: 0,
      retrievalKeys: buildRetrievalKeys(masses.genreMass),
      positiveSeeds: seeds,
      negativeSeeds: [],
      genreMass: masses.genreMass,
      pairMass: masses.pairMass,
      subMass: masses.subMass,
      exemplar,
    };
  });

  // Orphan positives (rare) — attach to closest interest or create singleton.
  positives.forEach((seed) => {
    if (assignedPos.has(seed.id)) {
      return;
    }
    const family = distinctiveTasteFamily(seed.features.genres) || seed.features.genres?.[0] || 'other';
    let target = interests.find((interest) => interest.family === family);
    if (!target) {
      const masses = buildPositiveMassMaps([seed]);
      const posMass = massFromPositiveSeeds([seed]);
      target = {
        id: `interest:${family}:orphan`,
        family,
        key: family,
        eligible: posMass > 0,
        strength: saturate(posMass / V5_STRENGTH_SCALE),
        confidence: interestConfidence([seed]),
        conflictRate: 0,
        mass: 0,
        importance: 0,
        retrievalKeys: buildRetrievalKeys(masses.genreMass),
        positiveSeeds: [],
        negativeSeeds: [],
        genreMass: masses.genreMass,
        pairMass: masses.pairMass,
        subMass: masses.subMass,
        exemplar: seed.features,
      };
      interests.push(target);
    }
    target.positiveSeeds.push(seed);
    assignedPos.add(seed.id);
  });

  // Merge clusters that share the same distinctive taste family so BB+MobLand
  // do not split crime importance into near-duplicate interests.
  const mergedByFamily = new Map();
  interests.forEach((interest) => {
    const key = interest.family || interest.key || interest.id;
    if (!mergedByFamily.has(key)) {
      mergedByFamily.set(key, interest);
      return;
    }
    const target = mergedByFamily.get(key);
    target.positiveSeeds.push(...interest.positiveSeeds);
  });
  const mergedInterests = [...mergedByFamily.values()];

  const globalNegatives = assignNegatives(negatives, mergedInterests);
  mergedInterests.forEach((interest, index) => {
    const posMass = massFromPositiveSeeds(interest.positiveSeeds);
    const negMass = massFromPositiveSeeds(interest.negativeSeeds);
    interest.id = `interest:${interest.family}:${index}`;
    interest.conflictRate = negMass / (posMass + negMass + 1e-6);
    interest.strength = saturate(posMass / V5_STRENGTH_SCALE);
    interest.confidence = interestConfidence(interest.positiveSeeds);
    interest.eligible = interest.positiveSeeds.length >= 1 && posMass > 0;
    const masses = buildPositiveMassMaps(interest.positiveSeeds);
    interest.genreMass = masses.genreMass;
    interest.pairMass = masses.pairMass;
    interest.subMass = masses.subMass;
    interest.retrievalKeys = buildRetrievalKeys(masses.genreMass);
    interest.exemplar = interest.positiveSeeds
      .slice()
      .sort((a, b) => (b.weight || 0) - (a.weight || 0))[0]?.features
      || interest.exemplar;
  });
  computeImportance(mergedInterests);
  // Replace interests array in place for callers holding the return object later.
  interests.length = 0;
  mergedInterests.forEach((interest) => interests.push(interest));

  const ratedWithGenres = positives.filter((s) => s.features?.avail?.G).length
    + negatives.filter((s) => s.features?.avail?.G).length;
  const autoReady = ratedWithGenres >= V5_MIN_RATED_WITH_GENRES
    && interests.some((interest) => interest.eligible);
  const isReady = ready == null ? autoReady : Boolean(ready);

  return {
    version: V5_ENGINE_VERSION,
    ready: isReady,
    reason: isReady ? null : (reason || 'insufficient_ratings'),
    mediaKind: mediaKind === 'movie' ? 'movie' : 'show',
    interests,
    globalNegatives,
    importance: Object.fromEntries(interests.map((i) => [i.id, i.importance])),
    positiveSeedCount: positives.length,
    negativeSeedCount: negatives.length,
  };
}

function rowsFromV4Profile(profile) {
  const positives = (profile?.similaritySeeds?.positive || []).map((seed) => ({
    id: seed.id,
    rating: seed.rating,
    ratingConfidence: seed.weight
      ? Math.min(1, seed.weight / Math.max(1e-6, Math.abs(seed.rating - V5_RATING_NEUTRAL) / 4.5))
      : 1,
    genres: seed.genres,
    subgenres: seed.subgenres,
    overview: '',
    media: {
      id: seed.id,
      genres: seed.genres,
      subgenres: (seed.subgenres || []).map((s) => (typeof s === 'string' ? { slug: s } : s)),
      overview: (seed.overviewTokens || []).join(' '),
    },
  }));
  const negatives = (profile?.similaritySeeds?.negative || []).map((seed) => ({
    id: seed.id,
    rating: seed.rating,
    ratingConfidence: profile?.ratingConfidenceById?.[seed.id]?.confidence
      ?? (Number.isFinite(seed.weight)
        ? Math.min(1, seed.weight / Math.max(1e-6, Math.abs(seed.rating - V5_RATING_NEUTRAL) / 4.5))
        : 1),
    genres: seed.genres,
    subgenres: seed.subgenres,
    media: {
      id: seed.id,
      genres: seed.genres,
      subgenres: (seed.subgenres || []).map((s) => (typeof s === 'string' ? { slug: s } : s)),
      overview: (seed.overviewTokens || []).join(' '),
    },
  }));
  // History-ready profiles may have few or no explicit likes. Preserve the
  // existing low-confidence unlock without inventing ratings or treating a
  // saved-but-unwatched title as a like. Allocate only capped observed mass.
  if (profile?.ready && profile.confidence === PREFERENCE_CONFIDENCE_HISTORY) {
    const weakRows = Object.values(profile.weakById || {});
    const totals = new Map();
    weakRows.forEach((row) => {
      const genres = row.genres || [];
      const share = Math.max(0, Number(row.perGenre) || 0);
      genres.forEach((genre) => totals.set(genre, (totals.get(genre) || 0) + share));
    });
    weakRows.filter((row) => ['unrated_watched', 'unrated_watching', 'unrated_progress'].includes(row.source))
      .forEach((row) => {
        if (!row.id || positives.some((seed) => seed.id === row.id)) return;
        const genres = row.genres || [];
        const share = Math.max(0, Number(row.perGenre) || 0);
        const signal = genres.reduce((sum, genre) => {
          const raw = totals.get(genre) || 0;
          const cap = Math.max(0, Number(profile.weakGenreAffinity?.[genre]) || 0);
          return sum + (raw > 0 ? share * Math.min(1, cap / raw) : 0);
        }, 0);
        const historyWeight = Math.min(V5_HISTORY_MAX_SEED_WEIGHT, signal / 4.5);
        if (!(historyWeight > 0)) return;
        positives.push({
          id: row.id, evidenceType: 'history', historyWeight,
          ratingConfidence: historyWeight / V5_HISTORY_MAX_SEED_WEIGHT,
          media: { id: row.id, genres },
        });
      });
  }
  return { positives, negatives };
}

/**
 * Canonical TasteModel from tracking state — same readiness gate as V4.
 */
export function buildTasteModel(state, options = {}) {
  const v4 = buildPreferenceProfile(state, options);
  const { positives, negatives } = rowsFromV4Profile(v4);
  const taste = buildTasteModelFromSeeds({
    positiveSeeds: positives,
    negativeSeeds: negatives,
    mediaKind: v4.mediaKind || options.mediaKind || 'show',
    ready: v4.ready,
    reason: v4.reason,
  });
  taste.v4Profile = v4;
  taste.engineVersion = V5_ENGINE_VERSION;
  return taste;
}

/**
 * Build from an existing V4 preference profile (shadow reuse).
 */
export function buildTasteModelFromV4Profile(profile) {
  const { positives, negatives } = rowsFromV4Profile(profile);
  const taste = buildTasteModelFromSeeds({
    positiveSeeds: positives,
    negativeSeeds: negatives,
    mediaKind: profile?.mediaKind || 'show',
    ready: profile?.ready,
    reason: profile?.reason,
  });
  taste.v4Profile = profile;
  return taste;
}

export function eligibleInterests(taste) {
  return (taste?.interests || []).filter((interest) => interest.eligible && interest.importance > 0);
}

export function interestByFamily(taste, family) {
  return (taste?.interests || []).find((interest) => interest.family === family) || null;
}

/** Diagnostic helper for tests — genre presence on a seed row. */
export function seedHasGenres(seed) {
  return mediaGenres(seed?.media || seed).length > 0 || mediaSubgenres(seed?.media || seed).length > 0;
}
