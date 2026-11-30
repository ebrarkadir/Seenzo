/**
 * Semantic relevance helpers for Recommendation Engine V4.2.
 * Pure math + optional precomputed content vectors. No model runtime in-app.
 * Missing vectors → callers fall back to V4.1 non-semantic similarity.
 */

export const SEMANTIC_MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
export const SEMANTIC_MODEL_VERSION = 'minilm-l6-v2-v1';
export const SEMANTIC_VECTOR_DIM = 384;

/**
 * Default runtime semantic weight is 0 (V4.1 behavior).
 * MiniLM eval shows strong mixed-TV gains but Sci-Fi/Comedy regressions at >0.
 * Enable only with precomputed vectors + calibrated weight (see check-semantic-v42).
 */
export const SEMANTIC_SCORE_WEIGHT = 0;
/** Eval/calibration weight that improved mixed TV NDCG in MiniLM fixtures. */
export const SEMANTIC_EVAL_WEIGHT = 0.35;
/** Cap on absolute semantic contribution. */
export const SEMANTIC_SCORE_CAP = 0.55;
/**
 * Runtime activation gate: false until catalog vector coverage exists and
 * movie-profile regressions are resolved.
 */
export const SEMANTIC_RUNTIME_ENABLED = false;
/** Soft credit for second distinct interest seed match. */
export const SEMANTIC_SECOND_INTEREST_FACTOR = 0.4;
/** Minimum cosine to count as positive semantic evidence. */
export const SEMANTIC_POSITIVE_FLOOR = 0.28;
/** Cosine above this vs disliked seeds applies a penalty. */
export const SEMANTIC_NEGATIVE_FLOOR = 0.32;

/**
 * L2-normalize a vector in place copy. Returns null if empty/invalid.
 */
export function normalizeVector(values) {
  if (!Array.isArray(values) || !values.length) {
    return null;
  }
  let sumSquares = 0;
  for (let i = 0; i < values.length; i += 1) {
    const value = Number(values[i]);
    if (!Number.isFinite(value)) {
      return null;
    }
    sumSquares += value * value;
  }
  if (sumSquares <= 0) {
    return null;
  }
  const norm = Math.sqrt(sumSquares);
  const out = new Array(values.length);
  for (let i = 0; i < values.length; i += 1) {
    out[i] = Number(values[i]) / norm;
  }
  return out;
}

/**
 * Cosine similarity for equal-length vectors. Prefer pre-normalized inputs.
 */
export function cosineSimilarity(left, right, { assumeNormalized = false } = {}) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length || !left.length) {
    return 0;
  }
  const a = assumeNormalized ? left : normalizeVector(left);
  const b = assumeNormalized ? right : normalizeVector(right);
  if (!a || !b) {
    return 0;
  }
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
  }
  if (!Number.isFinite(dot)) {
    return 0;
  }
  return Math.max(-1, Math.min(1, dot));
}

/**
 * In-memory catalog of precomputed content vectors keyed by media id.
 * Cleared/replaced when model version changes.
 */
const vectorStore = {
  modelVersion: null,
  byId: new Map(),
};

export function clearSemanticVectorStore() {
  vectorStore.modelVersion = null;
  vectorStore.byId.clear();
}

export function getSemanticStoreStats() {
  return {
    modelVersion: vectorStore.modelVersion,
    count: vectorStore.byId.size,
    dim: SEMANTIC_VECTOR_DIM,
  };
}

/**
 * Load precomputed vectors. Entries: { id, vector, mediaKind?, modelVersion? }.
 * Invalidates store when modelVersion differs.
 */
export function loadSemanticVectors(entries, {
  modelVersion = SEMANTIC_MODEL_VERSION,
  replace = true,
} = {}) {
  if (replace || vectorStore.modelVersion !== modelVersion) {
    clearSemanticVectorStore();
    vectorStore.modelVersion = modelVersion;
  }
  let loaded = 0;
  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    const id = String(entry?.id || '').trim();
    const normalized = normalizeVector(entry?.vector);
    if (!id || !normalized) {
      return;
    }
    const dimOk = normalized.length === SEMANTIC_VECTOR_DIM || entry?.allowAnyDim === true;
    if (!dimOk) {
      return;
    }
    vectorStore.byId.set(id, {
      id,
      vector: normalized,
      mediaKind: entry.mediaKind === 'show' ? 'show' : entry.mediaKind === 'movie' ? 'movie' : null,
      modelVersion: entry.modelVersion || modelVersion,
    });
    loaded += 1;
  });
  return loaded;
}

export function getSemanticVector(mediaId) {
  const id = String(mediaId || '').trim();
  if (!id) {
    return null;
  }
  return vectorStore.byId.get(id) || null;
}

/**
 * Multi-interest semantic match: max over positive seeds, soft second interest,
 * minus negative seed similarity. Never averages Crime+Fantasy into one centroid.
 */
export function scoreSemanticAgainstSeeds(candidateId, {
  positiveSeeds = [],
  negativeSeeds = [],
  mediaKind = null,
  weight = SEMANTIC_SCORE_WEIGHT,
  cap = SEMANTIC_SCORE_CAP,
} = {}) {
  const candidate = getSemanticVector(candidateId);
  if (!candidate?.vector) {
    return {
      delta: 0,
      available: false,
      bestPositive: 0,
      bestNegative: 0,
      bestSeedId: null,
      parts: { semantic: 0 },
    };
  }

  const byInterest = new Map();
  let bestPositive = 0;
  let bestSeedId = null;

  (Array.isArray(positiveSeeds) ? positiveSeeds : []).forEach((seed) => {
    const seedId = String(seed?.id || '').trim();
    if (!seedId || seedId === candidateId) {
      return;
    }
    const seedVec = getSemanticVector(seedId);
    if (!seedVec?.vector) {
      return;
    }
    if (mediaKind && seedVec.mediaKind && candidate.mediaKind
      && (seedVec.mediaKind !== mediaKind || candidate.mediaKind !== mediaKind)) {
      return;
    }
    const cosine = cosineSimilarity(candidate.vector, seedVec.vector, { assumeNormalized: true });
    if (cosine < SEMANTIC_POSITIVE_FLOOR) {
      return;
    }
    const seedWeight = Math.max(0, Number(seed?.weight) || 0);
    if (seedWeight <= 0) {
      return;
    }
    const combined = cosine * seedWeight;
    const interest = seed?.interestKey || seedId;
    const prev = byInterest.get(interest) || 0;
    if (combined > prev) {
      byInterest.set(interest, combined);
    }
    if (combined > bestPositive) {
      bestPositive = combined;
      bestSeedId = seedId;
    }
  });

  const interestScores = [...byInterest.values()].sort((a, b) => b - a);
  if (interestScores.length > 1) {
    bestPositive = interestScores[0] + interestScores[1] * SEMANTIC_SECOND_INTEREST_FACTOR;
  }

  let bestNegative = 0;
  (Array.isArray(negativeSeeds) ? negativeSeeds : []).forEach((seed) => {
    const seedId = String(seed?.id || '').trim();
    if (!seedId || seedId === candidateId) {
      return;
    }
    const seedVec = getSemanticVector(seedId);
    if (!seedVec?.vector) {
      return;
    }
    const cosine = cosineSimilarity(candidate.vector, seedVec.vector, { assumeNormalized: true });
    if (cosine < SEMANTIC_NEGATIVE_FLOOR) {
      return;
    }
    const seedWeight = Math.max(0, Number(seed?.weight) || 0);
    const combined = cosine * seedWeight;
    if (combined > bestNegative) {
      bestNegative = combined;
    }
  });

  const raw = (bestPositive - bestNegative) * weight;
  const delta = Math.max(-cap, Math.min(cap, raw));
  return {
    delta,
    available: true,
    bestPositive,
    bestNegative,
    bestSeedId,
    parts: { semantic: delta },
  };
}
