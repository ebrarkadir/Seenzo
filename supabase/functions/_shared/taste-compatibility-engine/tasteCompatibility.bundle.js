// src/tracking/itemSimilarity.js
var RELEVANCE_BROAD_GENRES = /* @__PURE__ */ new Set(["drama", "action", "comedy"]);
var RELEVANCE_INCIDENTAL_SUBGENRES = /* @__PURE__ */ new Set([
  "adultanimation",
  "adultumor",
  "cartoon",
  "christmas",
  "handdrawnanimation",
  "stopmotion",
  "cgi",
  "liveaction"
]);
var RELEVANCE_HISTORICAL_SUBGENRE_MARKERS = /* @__PURE__ */ new Set([
  "historicaldrama",
  "historicalepic",
  "peplum",
  "perioddrama"
]);
var RELEVANCE_HISTORICAL_WARFARE_SUBGENRE_MARKERS = /* @__PURE__ */ new Set([
  "swashbuckler",
  "peplum",
  "survival",
  "historicalepic"
]);
var RELEVANCE_MODERN_MILITARY_SUBGENRE_MARKERS = /* @__PURE__ */ new Set([
  "military",
  "espionage",
  "terror",
  "warthriller"
]);
var RELEVANCE_SUBGENRE_BLEND = Object.freeze({
  genre: 0.38,
  subgenre: 0.42,
  pair: 0.2
});
var RELEVANCE_MULTIFACET_WEAK_SPECIALTY = /* @__PURE__ */ new Set([
  "adventure",
  "thriller",
  "mystery",
  "family",
  "animation"
]);
function hasHistoricalPeriodSignal(subgenres) {
  if (!subgenres) {
    return false;
  }
  if (subgenres instanceof Set) {
    if (!subgenres.size) {
      return false;
    }
    let hit = false;
    subgenres.forEach((sub) => {
      const key = normalizeGenre(sub);
      if (key && (RELEVANCE_HISTORICAL_SUBGENRE_MARKERS.has(key) || key.includes("historical"))) {
        hit = true;
      }
    });
    return hit;
  }
  if (!Array.isArray(subgenres) || !subgenres.length) {
    return false;
  }
  return subgenres.some((sub) => {
    const key = normalizeGenre(sub);
    return key && (RELEVANCE_HISTORICAL_SUBGENRE_MARKERS.has(key) || key.includes("historical"));
  });
}
function hasHistoricalWarfareFraming(genreSet, subgenreSet) {
  if (!genreSet?.size) {
    return false;
  }
  if (genreSet.has("family")) {
    return false;
  }
  if (genreSet.has("war") || genreSet.has("history")) {
    return true;
  }
  let warfareSub = false;
  if (subgenreSet?.size) {
    subgenreSet.forEach((sub) => {
      const key = normalizeGenre(sub);
      if (key && RELEVANCE_HISTORICAL_WARFARE_SUBGENRE_MARKERS.has(key)) {
        warfareSub = true;
      }
    });
  }
  if (warfareSub) {
    return true;
  }
  return (genreSet.has("action") || genreSet.has("adventure")) && hasHistoricalPeriodSignal(subgenreSet);
}
function hasModernMilitarySignal(subgenreSet) {
  if (!subgenreSet?.size) {
    return false;
  }
  let hit = false;
  subgenreSet.forEach((sub) => {
    const key = normalizeGenre(sub);
    if (key && (RELEVANCE_MODERN_MILITARY_SUBGENRE_MARKERS.has(key) || key.includes("military"))) {
      hit = true;
    }
  });
  return hit;
}
var OVERVIEW_STOPWORDS = /* @__PURE__ */ new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "in",
  "on",
  "at",
  "to",
  "for",
  "of",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "with",
  "by",
  "from",
  "that",
  "this",
  "these",
  "those",
  "it",
  "its",
  "his",
  "her",
  "their",
  "they",
  "them",
  "he",
  "she",
  "who",
  "whom",
  "which",
  "when",
  "where",
  "what",
  "how",
  "why",
  "into",
  "over",
  "after",
  "before",
  "about",
  "between",
  "through",
  "during",
  "will",
  "would",
  "can",
  "could",
  "may",
  "might",
  "must",
  "shall",
  "should",
  "has",
  "have",
  "had",
  "do",
  "does",
  "did",
  "not",
  "no",
  "nor",
  "so",
  "than",
  "too",
  "very",
  "just",
  "also",
  "only",
  "own",
  "same",
  "other",
  "such",
  "up",
  "out",
  "off",
  "then",
  "once",
  "here",
  "there",
  "all",
  "any",
  "both",
  "each",
  "few",
  "more",
  "most",
  "some",
  "one",
  "two",
  "new",
  "old",
  "year",
  "years",
  "life",
  "world",
  "story",
  "series",
  "show",
  "movie",
  "film",
  "season"
]);
var RELATED_NEIGHBOR_TTL_MS = 10 * 60 * 1e3;
function normalizeGenre(value) {
  if (value == null) {
    return null;
  }
  let raw = String(value).trim().toLowerCase();
  if (!raw) {
    return null;
  }
  if (raw.startsWith("catalog.genres.")) {
    raw = raw.slice("catalog.genres.".length);
  }
  const compact = raw.replace(/[^a-z0-9]+/g, "");
  return compact || null;
}
function mediaSubgenres(media) {
  if (!media || typeof media !== "object") {
    return [];
  }
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  const push = (value) => {
    let raw = value;
    if (value && typeof value === "object") {
      raw = value.slug || value.name || null;
    }
    const key = normalizeGenre(raw);
    if (!key || seen.has(key) || RELEVANCE_INCIDENTAL_SUBGENRES.has(key)) {
      return;
    }
    seen.add(key);
    out.push(key);
  };
  if (Array.isArray(media.subgenres)) {
    media.subgenres.forEach(push);
  }
  return out;
}
function distinctiveGenres(genres) {
  const list = Array.isArray(genres) ? genres : [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  list.forEach((genre) => {
    const key = normalizeGenre(genre);
    if (!key || RELEVANCE_BROAD_GENRES.has(key) || seen.has(key)) {
      return;
    }
    seen.add(key);
    out.push(key);
  });
  return out;
}
function distinctiveTasteFamily(genres) {
  const distinct = distinctiveGenres(genres);
  if (!distinct.length) {
    return null;
  }
  const strong = distinct.filter((genre) => !RELEVANCE_MULTIFACET_WEAK_SPECIALTY.has(genre)).slice().sort((left, right) => left.localeCompare(right));
  if (strong.length) {
    return strong[0];
  }
  return distinct.slice().sort((left, right) => left.localeCompare(right))[0];
}
function overviewTokens(text) {
  if (text == null) {
    return [];
  }
  const raw = String(text).toLowerCase();
  if (raw.length < 24) {
    return [];
  }
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  raw.split(/[^a-z0-9]+/g).forEach((token) => {
    if (!token || token.length < 3 || OVERVIEW_STOPWORDS.has(token) || seen.has(token)) {
      return;
    }
    seen.add(token);
    out.push(token);
  });
  return out.length >= 4 ? out : [];
}
function mediaOverviewTokens(media) {
  if (!media || typeof media !== "object") {
    return [];
  }
  return overviewTokens(media.overview || media.synopsis || "");
}

// src/tracking/preferenceProfile.js
var PREFERENCE_SOFT_BROAD_GENRES = /* @__PURE__ */ new Set([
  ...RELEVANCE_BROAD_GENRES,
  "adventure",
  "animation"
]);
function normalizeGenre2(value) {
  if (value == null) {
    return null;
  }
  let raw = String(value).trim().toLowerCase();
  if (!raw) {
    return null;
  }
  if (raw.startsWith("catalog.genres.")) {
    raw = raw.slice("catalog.genres.".length);
  }
  const compact = raw.replace(/[^a-z0-9]+/g, "");
  return compact || null;
}
function mediaGenres(media) {
  if (!media || typeof media !== "object") {
    return [];
  }
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  const push = (value) => {
    const key = normalizeGenre2(value);
    if (!key || seen.has(key)) {
      return;
    }
    seen.add(key);
    out.push(key);
  };
  if (Array.isArray(media.genres)) {
    media.genres.forEach(push);
  }
  if (media.genreKey) {
    push(media.genreKey);
  }
  return out;
}
function genrePairKey(left, right) {
  const a = normalizeGenre2(left);
  const b = normalizeGenre2(right);
  if (!a || !b || a === b) {
    return null;
  }
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// src/tracking/v5/mediaFeatures.js
function buildPairList(genres) {
  const pairs = [];
  const list = Array.isArray(genres) ? genres : [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const key = genrePairKey(list[i], list[j]);
      if (key) {
        pairs.push(key);
      }
    }
  }
  return pairs;
}
function detectFormat(genres) {
  const set = new Set(Array.isArray(genres) ? genres : []);
  if (set.has("anime")) {
    return "anime";
  }
  if (set.has("animation")) {
    return "animation";
  }
  if (!set.size) {
    return "unknown";
  }
  return "live";
}
function detectEraFlags(genres, subgenres) {
  const genreSet = new Set(Array.isArray(genres) ? genres : []);
  const subSet = new Set(Array.isArray(subgenres) ? subgenres : []);
  return {
    historicalPeriod: hasHistoricalPeriodSignal(subSet),
    historicalWarfare: hasHistoricalWarfareFraming(genreSet, subSet),
    modernMilitary: hasModernMilitarySignal(subSet)
  };
}
function buildMediaFeatures(media, { id = null, mediaKind = null } = {}) {
  const genres = mediaGenres(media);
  const subgenres = mediaSubgenres(media);
  const pairs = buildPairList(genres);
  const themeTokens = mediaOverviewTokens(media);
  const format = detectFormat(genres);
  const eraFlags = detectEraFlags(genres, subgenres);
  const distinctive = distinctiveGenres(genres);
  const family = distinctiveTasteFamily(genres) || null;
  return {
    id: id != null ? String(id) : media?.id != null ? String(media.id) : null,
    mediaKind: mediaKind || null,
    title: media?.title || media?.name || null,
    genres,
    subgenres,
    pairs,
    themeTokens,
    format,
    eraFlags,
    distinctive,
    family,
    avail: {
      G: genres.length > 0,
      P: pairs.length > 0,
      S: subgenres.length > 0,
      T: themeTokens.length > 0
    },
    hasOverview: Boolean(
      typeof media?.overview === "string" && media.overview.trim() || typeof media?.synopsis === "string" && media.synopsis.trim()
    ),
    raw: media || null
  };
}

// src/tracking/compatibility/tasteCompatibility.js
var TASTE_COMPATIBILITY_VERSION = "1.0.1-offline";
var GROUPS = [["genres", 0.45], ["pairs", 0.2], ["subgenres", 0.25], ["themeTokens", 0.1]];
var BROAD = /* @__PURE__ */ new Set(["drama", "action", "comedy"]);
var clamp = (x) => Math.max(0, Math.min(100, x));
var round = (x) => Math.round(clamp(x));
var cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
var signal = (r) => r >= 7 || r <= 4 ? (r - 5.5) / 4.5 : 0;
function normalize(rows, kind) {
  const byId = /* @__PURE__ */ new Map();
  for (const row of rows) {
    if (row?.mediaKind !== kind || row.rating == null) continue;
    if (!Number.isInteger(row.rating) || row.rating < 1 || row.rating > 10) throw new Error("invalid_rating");
    if (typeof row.id !== "string" || !row.id.trim()) throw new Error("invalid_id");
    const features = buildMediaFeatures(row.media || {}, { id: row.id, mediaKind: kind });
    const groups = Object.fromEntries(GROUPS.map(([key]) => [key, [...new Set(features[key] || [])].sort(cmp)]));
    const next = { id: row.id, rating: row.rating, groups };
    const old = byId.get(row.id);
    if (old && JSON.stringify(old) !== JSON.stringify(next)) throw new Error("conflicting_duplicate");
    byId.set(row.id, next);
  }
  return [...byId.values()].sort((a, b) => cmp(a.id, b.id));
}
function vector(rows, group) {
  const values = /* @__PURE__ */ new Map();
  let total = 0, covered = 0, ratedSignal = 0;
  for (const row of rows) {
    const s = signal(row.rating);
    if (!s) continue;
    ratedSignal++;
    const tokens = row.groups[group];
    if (!tokens.length) continue;
    covered++;
    total += Math.abs(s);
    for (const token of tokens) {
      const broad = group === "genres" ? BROAD.has(token) : group === "pairs" ? token.split("|").every((x) => BROAD.has(x)) : false;
      const weight = broad ? 0.3 : 1;
      values.set(token, (values.get(token) || 0) + s * weight / tokens.length);
    }
  }
  if (total) for (const [k, v] of values) values.set(k, v / total);
  return { values, covered, coverage: ratedSignal ? covered / ratedSignal : 0 };
}
function alignment(a, b) {
  let weight = 0, total = 0, agreement = 0, conflict = 0;
  const groups = {};
  for (const [group, w] of GROUPS) {
    const x = vector(a, group), y = vector(b, group);
    if (x.covered < 3 || y.covered < 3 || Math.min(x.coverage, y.coverage) < 0.3) continue;
    let positive = 0, negative = 0, opposite = 0;
    const keys = [.../* @__PURE__ */ new Set([...x.values.keys(), ...y.values.keys()])].sort(cmp);
    for (const k of keys) {
      const l = x.values.get(k) || 0, r = y.values.get(k) || 0;
      const mass = Math.min(Math.abs(l), Math.abs(r));
      if (l * r < 0) opposite += mass;
      else if (l > 0 && r > 0) positive += mass;
      else if (l < 0 && r < 0) negative += mass;
    }
    const same = positive + negative;
    const score = 50 + 50 * (same - opposite);
    const effective = w * Math.min(x.coverage, y.coverage);
    weight += effective;
    total += effective * score;
    agreement += effective * same;
    conflict += effective * opposite;
    groups[group] = { score: round(score), coverage: Math.round(100 * Math.min(x.coverage, y.coverage)) };
  }
  if (!weight) return null;
  const ceiling = groups.subgenres || groups.themeTokens ? 100 : groups.pairs ? 90 : 82;
  return { score: Math.min(ceiling, clamp(total / weight)), agreement: agreement / weight, conflict: conflict / weight, groups };
}
function commonEvidence(a, b) {
  const map = new Map(b.map((x) => [x.id, x]));
  let count = 0, evidenceCount = 0, liked = 0, disliked = 0, disagreed = 0, sum = 0;
  for (const x of a) {
    const y = map.get(x.id);
    if (!y) continue;
    count++;
    if (!signal(x.rating) && !signal(y.rating)) continue;
    evidenceCount++;
    const d = Math.abs(x.rating - y.rating);
    const opposite = signal(x.rating) * signal(y.rating) < 0;
    if (x.rating >= 7 && y.rating >= 7) liked++;
    if (x.rating <= 4 && y.rating <= 4) disliked++;
    if (opposite) disagreed++;
    let s = 100 * (1 - Math.max(0, d - 1) / 8);
    if (d === 1) s = 97;
    if (Boolean(signal(x.rating)) !== Boolean(signal(y.rating))) s = Math.min(s, 85);
    if (opposite) s = Math.min(s, 35 * (9 - d) / 6);
    sum += s;
  }
  return { count, evidenceCount, liked, disliked, disagreed, score: evidenceCount ? clamp(sum / evidenceCount) : null };
}
function category(a, b) {
  const n = Math.min(a.length, b.length);
  const metadata = (rows) => {
    const meaningful2 = rows.filter((r) => signal(r.rating));
    return meaningful2.length ? meaningful2.filter((r) => r.groups.genres.length).length / meaningful2.length : 0;
  };
  const coverage = Math.min(metadata(a), metadata(b));
  const meaningful = (rows) => rows.filter((r) => signal(r.rating) !== 0).length;
  const informative = Math.min(meaningful(a), meaningful(b));
  const common = commonEvidence(a, b);
  const counts = { ratings: [Math.min(a.length, b.length), Math.max(a.length, b.length)], common: common.count, informativeCommon: common.evidenceCount, bothLiked: common.liked, bothDisliked: common.disliked, disagreements: common.disagreed };
  const insufficient = (reason) => ({ status: "insufficient_data", score: null, confidence: null, reason, counts });
  if (n < 5 || informative < 3) return insufficient("insufficient_rating_signal");
  const profile = coverage >= 0.6 ? alignment(a, b) : null;
  const direct = common.evidenceCount >= 3 ? common.score : null;
  if (!profile && (direct === null || common.evidenceCount < 5)) return insufficient("insufficient_metadata_or_overlap");
  const sharedCoverage = Math.min(1, common.evidenceCount / Math.max(1, meaningful(a), meaningful(b)));
  const directWeight = profile && direct !== null ? Math.min(1, (direct < profile.score ? 0.3 + 0.7 * sharedCoverage : sharedCoverage) * Math.min(1, common.evidenceCount / 5)) : profile ? 0 : 1;
  let score = profile ? profile.score * (1 - directWeight) + (direct ?? 0) * directWeight : direct;
  if (a.filter((x) => x.rating >= 7).length < 2 || b.filter((x) => x.rating >= 7).length < 2) score = Math.min(score, 65);
  const exactFull = common.evidenceCount === meaningful(a) && common.evidenceCount === meaningful(b) && common.score === 100;
  if (!common.evidenceCount) score = Math.min(score, 92);
  else if (informative < 15) score = Math.min(score, 95);
  else if (!exactFull) score = Math.min(score, 98);
  let confidence = "low";
  if (n >= 15 && informative >= 10 && (profile && coverage >= 0.75 || common.evidenceCount >= 10)) confidence = "medium";
  if (n >= 30 && informative >= 20 && profile && coverage >= 0.85 && (common.evidenceCount >= 10 || Object.keys(profile.groups).length >= 3)) confidence = "high";
  if (!profile && confidence === "high") confidence = "medium";
  return { status: "available", score: round(score), confidence, counts, coverage: Math.round(coverage * 100), components: { profile: profile ? round(profile.score) : null, sharedRatings: direct === null ? null : round(direct), conflict: profile ? Math.round(profile.conflict * 100) : null, agreement: profile ? Math.round(profile.agreement * 100) : null, sharedWeight: Math.round(directWeight * 100), groups: profile?.groups || {} } };
}
function calculateTasteCompatibility(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) throw new Error("invalid_input");
  const movies = category(normalize(left, "movie"), normalize(right, "movie"));
  const shows = category(normalize(left, "show"), normalize(right, "show"));
  const available = [movies, shows].filter((x) => x.status === "available");
  const rank = { low: 0, medium: 1, high: 2 };
  const overall = available.length ? { status: "available", score: round(available.reduce((s, x) => s + x.score, 0) / available.length), confidence: available.reduce((c, x) => rank[x.confidence] < rank[c] ? x.confidence : c, available[0].confidence), partial: available.length !== 2 } : { status: "insufficient_data", score: null, confidence: null, partial: false };
  return { version: TASTE_COMPATIBILITY_VERSION, overall, movies, shows };
}
export {
  TASTE_COMPATIBILITY_VERSION,
  calculateTasteCompatibility
};
