import { traktGet } from './client';
import { rememberCachedEpisodeOverview } from './episodes';
import { movieFromSearch, normalizeEpisodeOverview, seasonNeedsEpisodeFetch, showFromSearch, toAppMovie, toAppShow } from './normalize';
import { logDiscoverPoolBuild } from '../../tracking/discoverDiagnostics';
import { rememberRelatedNeighbors } from '../../tracking/itemSimilarity';
import {
  genreApiSlug,
  preferenceGenrePoolSlugs,
  relatedSeedLimitForProfile,
  RELEVANCE_RELATED_SEED_LIMIT,
} from '../../tracking/preferenceProfile';

const PAGE_SIZE = 20;
const RELATED_PAGE_SIZE = 10;
/** Discover rail default pages (documented request budget). */
export const DISCOVER_POOL_TRENDING_PAGES_RAIL = 2;
export const DISCOVER_POOL_POPULAR_PAGES_RAIL = 2;
const memory = new Map();
const hydratingShows = new Map();
const hydratingMovies = new Map();
const TRENDING_TTL_MS = 10 * 60 * 1000;

function rememberList(key, value) {
  memory.set(key, { at: Date.now(), value });
  return value;
}

function readList(key) {
  const hit = memory.get(key);
  if (!hit || Date.now() - hit.at > TRENDING_TTL_MS) {
    return null;
  }
  return hit.value;
}

function cachePeek(key) {
  const hit = memory.get(key);
  if (!hit || Date.now() - hit.at > TRENDING_TTL_MS) {
    return { cacheHit: false, cacheKey: key };
  }
  return { cacheHit: true, cacheKey: key };
}

/** DEV/audit: drop in-memory Trakt list cache so the next pool build refetches. */
export function clearTraktListCache() {
  memory.clear();
}

export function peekTraktListCacheSize() {
  return memory.size;
}

function summarizePoolPages(pages) {
  return (pages || []).map((page) => ({
    source: page?.source || 'unknown',
    seedId: page?.seedId || null,
    genreSlug: page?.genreSlug || null,
    cacheHit: Boolean(page?.cacheHit),
    cacheKey: page?.cacheKey || null,
    count: Array.isArray(page?.items) ? page.items.length : 0,
  }));
}

async function pageOf(path, query, mapItem) {
  const result = await traktGet(path, { ...query, extended: 'full', limit: PAGE_SIZE });
  const items = Array.isArray(result.data) ? result.data.map(mapItem).filter(Boolean) : [];
  return {
    items,
    page: result.page || Number(query.page) || 1,
    pageCount: result.pageCount || 1,
  };
}

export function searchShowsPage(query, page = 1) {
  return pageOf('/search/show', { query, page }, showFromSearch);
}

export function searchMoviesPage(query, page = 1) {
  return pageOf('/search/movie', { query, page }, movieFromSearch);
}

export async function trendingShowsPage(page = 1) {
  const key = `shows-trending:${page}`;
  const cached = readList(key);
  if (cached) {
    return cached;
  }
  const result = await pageOf('/shows/trending', { page }, showFromSearch);
  return rememberList(key, result);
}

export async function trendingMoviesPage(page = 1) {
  const key = `movies-trending:${page}`;
  const cached = readList(key);
  if (cached) {
    return cached;
  }
  const result = await pageOf('/movies/trending', { page }, movieFromSearch);
  return rememberList(key, result);
}

function popularShowItem(entry) {
  if (entry?.show) {
    return showFromSearch(entry);
  }
  return toAppShow(entry, [], false);
}

function popularMovieItem(entry) {
  if (entry?.movie) {
    return movieFromSearch(entry);
  }
  return toAppMovie(entry);
}

export async function popularShowsPage(page = 1) {
  const key = `shows-popular:${page}`;
  const cached = readList(key);
  if (cached) {
    return cached;
  }
  const result = await pageOf('/shows/popular', { page }, popularShowItem);
  return rememberList(key, result);
}

export async function popularMoviesPage(page = 1) {
  const key = `movies-popular:${page}`;
  const cached = readList(key);
  if (cached) {
    return cached;
  }
  const result = await pageOf('/movies/popular', { page }, popularMovieItem);
  return rememberList(key, result);
}

/**
 * Deduplicate catalog pages and merge Discover provenance.
 * Sources: trending | popular | related | genre. Multiple sources are listed, not summed as score evidence.
 */
function mergeStringLists(...lists) {
  const seen = new Set();
  const out = [];
  lists.forEach((list) => {
    (Array.isArray(list) ? list : []).forEach((value) => {
      const key = String(value || '').trim().toLowerCase();
      if (!key || seen.has(key)) {
        return;
      }
      seen.add(key);
      out.push(typeof value === 'string' ? value : key);
    });
  });
  return out;
}

function preferRicherCatalogItem(existing, incoming) {
  if (!existing) {
    return incoming;
  }
  if (!incoming) {
    return existing;
  }
  const next = { ...existing };
  // Keep the richest metadata snapshot when the same id appears from multiple sources.
  next.genres = mergeStringLists(existing.genres, incoming.genres);
  next.subgenres = mergeStringLists(existing.subgenres, incoming.subgenres);
  if ((!existing.overview || !String(existing.overview).trim()) && incoming.overview) {
    next.overview = incoming.overview;
  }
  if ((!existing.tagline || !String(existing.tagline).trim()) && incoming.tagline) {
    next.tagline = incoming.tagline;
  }
  if (existing.communityRating == null && incoming.communityRating != null) {
    next.communityRating = incoming.communityRating;
  }
  if (existing.communityVotes == null && incoming.communityVotes != null) {
    next.communityVotes = incoming.communityVotes;
  }
  if (!existing.posterPath && incoming.posterPath) {
    next.posterPath = incoming.posterPath;
  }
  return next;
}

function mergeUniqueCatalogItems(pages, { relatedNeighborIds = null } = {}) {
  const byId = new Map();
  (pages || []).forEach((page) => {
    const source = page?.source || 'unknown';
    const seedId = page?.seedId ? String(page.seedId) : null;
    (page?.items || []).forEach((item) => {
      const id = String(item?.id || '').trim();
      if (!id) {
        return;
      }
      const existing = byId.get(id);
      if (!existing) {
        byId.set(id, {
          ...item,
          discoverSources: [source],
          relatedSeedIds: seedId ? [seedId] : [],
        });
        return;
      }
      const merged = preferRicherCatalogItem(existing, item);
      merged.discoverSources = existing.discoverSources.includes(source)
        ? existing.discoverSources
        : [...existing.discoverSources, source];
      merged.relatedSeedIds = existing.relatedSeedIds.slice();
      if (seedId && !merged.relatedSeedIds.includes(seedId)) {
        merged.relatedSeedIds.push(seedId);
      }
      byId.set(id, merged);
    });
  });
  const items = [...byId.values()];
  if (relatedNeighborIds instanceof Set) {
    items.relatedNeighborIds = [...relatedNeighborIds];
  } else if (Array.isArray(relatedNeighborIds)) {
    items.relatedNeighborIds = relatedNeighborIds.slice();
  } else {
    items.relatedNeighborIds = [];
  }
  return items;
}

/**
 * Expected Discover pool HTTP request budget (before cache hits).
 * Rail: trendingPages + popularPages + ≤RELEVANCE_RELATED_SEED_LIMIT related
 *       + ≤3 distinctive genre-popular pages.
 */
export function discoverPoolRequestBudget({
  trendingPages = DISCOVER_POOL_TRENDING_PAGES_RAIL,
  popularPages = DISCOVER_POOL_POPULAR_PAGES_RAIL,
  relatedSeeds = RELEVANCE_RELATED_SEED_LIMIT,
  genrePages = 3,
} = {}) {
  return {
    trending: trendingPages,
    popular: popularPages,
    related: Math.max(0, relatedSeeds),
    genrePopular: Math.max(0, genrePages),
    total: trendingPages + popularPages + Math.max(0, relatedSeeds) + Math.max(0, genrePages),
  };
}

async function pageOfRelated(path, query, mapItem) {
  const result = await traktGet(path, {
    ...query,
    extended: 'full',
    limit: RELATED_PAGE_SIZE,
  });
  const items = Array.isArray(result.data) ? result.data.map(mapItem).filter(Boolean) : [];
  return {
    items,
    page: result.page || Number(query.page) || 1,
    pageCount: result.pageCount || 1,
  };
}

/** Public Trakt related endpoint — similar titles for a known id (cached). */
export async function relatedShowsPage(traktId, page = 1) {
  const id = String(traktId || '').trim();
  if (!id) {
    return { items: [], page: 1, pageCount: 1 };
  }
  const key = `shows-related:${id}:${page}`;
  const cached = readList(key);
  if (cached) {
    return cached;
  }
  const result = await pageOfRelated(
    `/shows/${encodeURIComponent(id)}/related`,
    { page },
    (entry) => toAppShow(entry, [], false)
  );
  return rememberList(key, result);
}

export async function relatedMoviesPage(traktId, page = 1) {
  const id = String(traktId || '').trim();
  if (!id) {
    return { items: [], page: 1, pageCount: 1 };
  }
  const key = `movies-related:${id}:${page}`;
  const cached = readList(key);
  if (cached) {
    return cached;
  }
  const result = await pageOfRelated(
    `/movies/${encodeURIComponent(id)}/related`,
    { page },
    (entry) => toAppMovie(entry)
  );
  return rememberList(key, result);
}

export async function popularShowsByGenrePage(genreSlug, page = 1) {
  const slug = genreApiSlug(genreSlug) || String(genreSlug || '').trim();
  if (!slug) {
    return { items: [], page: 1, pageCount: 1, genreSlug: '', cacheHit: false, cacheKey: null };
  }
  const key = `shows-popular-genre:${slug}:${page}`;
  const cached = readList(key);
  if (cached) {
    return { ...cached, genreSlug: slug, cacheHit: true, cacheKey: key };
  }
  const result = await pageOf('/shows/popular', { page, genres: slug }, popularShowItem);
  rememberList(key, result);
  return { ...result, genreSlug: slug, cacheHit: false, cacheKey: key };
}

export async function popularMoviesByGenrePage(genreSlug, page = 1) {
  const slug = genreApiSlug(genreSlug) || String(genreSlug || '').trim();
  if (!slug) {
    return { items: [], page: 1, pageCount: 1, genreSlug: '', cacheHit: false, cacheKey: null };
  }
  const key = `movies-popular-genre:${slug}:${page}`;
  const cached = readList(key);
  if (cached) {
    return { ...cached, genreSlug: slug, cacheHit: true, cacheKey: key };
  }
  const result = await pageOf('/movies/popular', { page, genres: slug }, popularMovieItem);
  rememberList(key, result);
  return { ...result, genreSlug: slug, cacheHit: false, cacheKey: key };
}

/**
 * Discover candidate pool: trending + popular, plus controlled related/genre expansion
 * from diversified multi-interest seeds (when provided). All list fetches are cached.
 * Related neighbors are tagged on the returned array for V4 similarity scoring.
 *
 * Request budget (uncached): trendingPages + popularPages
 *   + ≤RELEVANCE_RELATED_SEED_LIMIT related + ≤3 genre-popular.
 * V3.1 used the same counts; V4 only diversifies which seeds are chosen.
 */
function summarizePoolPagesDetailed(pages) {
  return (pages || []).map((page) => {
    const items = Array.isArray(page?.items) ? page.items : [];
    return {
      source: page?.source || 'unknown',
      seedId: page?.seedId || null,
      genreSlug: page?.genreSlug || null,
      cacheHit: Boolean(page?.cacheHit),
      cacheKey: page?.cacheKey || null,
      count: items.length,
      items: items.slice(0, 40).map((item) => ({
        id: item?.id || null,
        title: item?.title || null,
        year: item?.year ?? null,
        genres: Array.isArray(item?.genres) ? item.genres.slice(0, 8) : [],
        subgenres: Array.isArray(item?.subgenres) ? item.subgenres.slice(0, 8) : [],
      })),
    };
  });
}

export async function recommendationMoviePool({
  trendingPages = 2,
  popularPages = 2,
  profile = null,
  includeRelated = true,
  includeGenrePopular = true,
  /** Optional audit sink — never changes merge/ranking. */
  auditCollector = null,
} = {}) {
  const tasks = [];
  const relatedTasks = [];
  for (let page = 1; page <= trendingPages; page += 1) {
    tasks.push(
      trendingMoviesPage(page)
        .then((result) => ({ ...result, source: 'trending' }))
        .catch(() => ({ items: [], source: 'trending' }))
    );
  }
  for (let page = 1; page <= popularPages; page += 1) {
    tasks.push(
      popularMoviesPage(page)
        .then((result) => ({ ...result, source: 'popular' }))
        .catch(() => ({ items: [], source: 'popular' }))
    );
  }
  const relatedSeeds = [];
  const relatedLimit = relatedSeedLimitForProfile(profile);
  if (includeRelated && profile?.ready) {
    (profile.topRatedSeeds || []).slice(0, relatedLimit).forEach((seed) => {
      if (seed?.traktId) {
        relatedSeeds.push(seed);
        relatedTasks.push(
          relatedMoviesPage(seed.traktId, 1)
            .then((result) => ({ ...result, source: 'related', seedId: seed.id }))
            .catch(() => ({ items: [], source: 'related', seedId: seed.id }))
        );
      }
    });
  }
  const genreSlugs = includeGenrePopular && profile?.ready
    ? preferenceGenrePoolSlugs(profile)
    : [];
  genreSlugs.forEach((genre) => {
    const slug = genreApiSlug(genre) || genre;
    tasks.push(
      popularMoviesByGenrePage(genre, 1)
        .then((result) => ({
          ...result,
          source: slug ? `genre:${slug}` : 'genre',
          genreSlug: slug,
        }))
        .catch(() => ({ items: [], source: slug ? `genre:${slug}` : 'genre', genreSlug: slug }))
    );
  });
  const [basePages, relatedPages] = await Promise.all([
    Promise.all(tasks),
    Promise.all(relatedTasks),
  ]);
  const relatedNeighborIds = new Set();
  relatedPages.forEach((page, index) => {
    const ids = [];
    (page?.items || []).forEach((item) => {
      const id = String(item?.id || '').trim();
      if (id) {
        relatedNeighborIds.add(id);
        ids.push(id);
      }
    });
    const seed = relatedSeeds[index];
    if (seed?.traktId) {
      rememberRelatedNeighbors('movie', seed.traktId, ids);
    }
  });
  const allPages = [...basePages, ...relatedPages];
  const merged = mergeUniqueCatalogItems(allPages, { relatedNeighborIds });
  if (auditCollector && typeof auditCollector === 'object') {
    const rawCount = allPages.reduce((sum, page) => sum + (page?.items?.length || 0), 0);
    auditCollector.mediaKind = 'movie';
    auditCollector.genreSlugs = genreSlugs.slice();
    auditCollector.relatedSeedIds = relatedSeeds.map((seed) => seed.id);
    auditCollector.relatedLimit = relatedLimit;
    auditCollector.requestBudget = {
      trendingPages,
      popularPages,
      relatedRequests: relatedTasks.length,
      genrePopularRequests: genreSlugs.length,
      totalRequests: tasks.length + relatedTasks.length,
    };
    auditCollector.pages = summarizePoolPagesDetailed(allPages);
    auditCollector.rawItemCount = rawCount;
    auditCollector.uniqueAfterDedupe = merged.length;
    auditCollector.relatedNeighborCount = relatedNeighborIds.size;
    auditCollector.cacheHits = allPages.filter((page) => page?.cacheHit).length;
  }
  logDiscoverPoolBuild({
    mediaKind: 'movie',
    surface: 'pool',
    genreSlugs,
    relatedSeedIds: relatedSeeds.map((seed) => seed.id),
    relatedLimit,
    pageSummaries: summarizePoolPages(allPages),
    poolSize: merged.length,
    relatedNeighborCount: relatedNeighborIds.size,
  });
  return merged;
}

export async function recommendationShowPool({
  trendingPages = 2,
  popularPages = 2,
  profile = null,
  includeRelated = true,
  includeGenrePopular = true,
  /** Optional audit sink — never changes merge/ranking. */
  auditCollector = null,
} = {}) {
  const tasks = [];
  const relatedTasks = [];
  for (let page = 1; page <= trendingPages; page += 1) {
    tasks.push(
      trendingShowsPage(page)
        .then((result) => ({ ...result, source: 'trending' }))
        .catch(() => ({ items: [], source: 'trending' }))
    );
  }
  for (let page = 1; page <= popularPages; page += 1) {
    tasks.push(
      popularShowsPage(page)
        .then((result) => ({ ...result, source: 'popular' }))
        .catch(() => ({ items: [], source: 'popular' }))
    );
  }
  const relatedSeeds = [];
  const relatedLimit = relatedSeedLimitForProfile(profile);
  if (includeRelated && profile?.ready) {
    (profile.topRatedSeeds || []).slice(0, relatedLimit).forEach((seed) => {
      if (seed?.traktId) {
        relatedSeeds.push(seed);
        const cacheKey = `shows-related:${seed.traktId}:1`;
        const peek = cachePeek(cacheKey);
        relatedTasks.push(
          relatedShowsPage(seed.traktId, 1)
            .then((result) => ({
              ...result,
              source: 'related',
              seedId: seed.id,
              cacheHit: peek.cacheHit,
              cacheKey,
            }))
            .catch(() => ({
              items: [],
              source: 'related',
              seedId: seed.id,
              cacheHit: peek.cacheHit,
              cacheKey,
            }))
        );
      }
    });
  }
  const genreSlugs = includeGenrePopular && profile?.ready
    ? preferenceGenrePoolSlugs(profile)
    : [];
  genreSlugs.forEach((genre) => {
    const slug = genreApiSlug(genre) || genre;
    tasks.push(
      popularShowsByGenrePage(genre, 1)
        .then((result) => ({
          ...result,
          source: slug ? `genre:${slug}` : 'genre',
          genreSlug: slug,
        }))
        .catch(() => ({ items: [], source: slug ? `genre:${slug}` : 'genre', genreSlug: slug }))
    );
  });
  // Attach cache peek for trending/popular pages (read before await resolves uses post-fetch state;
  // peek inside then after call reflects hit for subsequent pool builds).
  const [basePages, relatedPages] = await Promise.all([
    Promise.all(tasks),
    Promise.all(relatedTasks),
  ]);
  const relatedNeighborIds = new Set();
  relatedPages.forEach((page, index) => {
    const ids = [];
    (page?.items || []).forEach((item) => {
      const id = String(item?.id || '').trim();
      if (id) {
        relatedNeighborIds.add(id);
        ids.push(id);
      }
    });
    const seed = relatedSeeds[index];
    if (seed?.traktId) {
      rememberRelatedNeighbors('show', seed.traktId, ids);
    }
  });
  const allPages = [...basePages, ...relatedPages];
  const merged = mergeUniqueCatalogItems(allPages, { relatedNeighborIds });
  if (auditCollector && typeof auditCollector === 'object') {
    const rawCount = allPages.reduce((sum, page) => sum + (page?.items?.length || 0), 0);
    auditCollector.mediaKind = 'show';
    auditCollector.genreSlugs = genreSlugs.slice();
    auditCollector.relatedSeedIds = relatedSeeds.map((seed) => seed.id);
    auditCollector.relatedLimit = relatedLimit;
    auditCollector.requestBudget = {
      trendingPages,
      popularPages,
      relatedRequests: relatedTasks.length,
      genrePopularRequests: genreSlugs.length,
      totalRequests: tasks.length + relatedTasks.length,
    };
    auditCollector.pages = summarizePoolPagesDetailed(allPages);
    auditCollector.rawItemCount = rawCount;
    auditCollector.uniqueAfterDedupe = merged.length;
    auditCollector.relatedNeighborCount = relatedNeighborIds.size;
    auditCollector.cacheHits = allPages.filter((page) => page?.cacheHit).length;
  }
  logDiscoverPoolBuild({
    mediaKind: 'show',
    surface: 'pool',
    genreSlugs,
    relatedSeedIds: relatedSeeds.map((seed) => seed.id),
    relatedLimit,
    pageSummaries: summarizePoolPages(allPages),
    poolSize: merged.length,
    relatedNeighborCount: relatedNeighborIds.size,
  });
  return merged;
}

async function hydrateShowNow(traktId) {
  const summary = await traktGet(`/shows/${encodeURIComponent(traktId)}`, { extended: 'full' });
  const seasonResult = await traktGet(`/shows/${encodeURIComponent(traktId)}/seasons`, { extended: 'full' });
  const seasons = Array.isArray(seasonResult.data) ? seasonResult.data : [];
  const filled = [];
  for (const season of seasons) {
    if (!seasonNeedsEpisodeFetch(season)) {
      if (typeof season?.number === 'number') {
        filled.push(season);
      }
      continue;
    }
    try {
      const episodeResult = await traktGet(
        `/shows/${encodeURIComponent(traktId)}/seasons/${season.number}`,
        { extended: 'full' }
      );
      filled.push({
        ...season,
        episodes: Array.isArray(episodeResult.data) ? episodeResult.data : [],
      });
    } catch (error) {
      if (error?.code === 'forbidden' || error?.code === 'unauthorized') {
        throw error;
      }
      filled.push({ ...season, episodes: [] });
    }
  }
  const show = toAppShow(summary.data, filled, true);
  if (show?.traktId && Array.isArray(show.seasons)) {
    show.seasons.forEach((season) => {
      (season?.episodes || []).forEach((episode) => {
        const overview = normalizeEpisodeOverview(episode?.overview);
        if (!overview || typeof episode?.number !== 'number') {
          return;
        }
        rememberCachedEpisodeOverview(show.traktId, season.season, episode.number, overview);
      });
    });
  }
  return show;
}

export function hydrateShow(traktId) {
  const key = String(traktId);
  const pending = hydratingShows.get(key);
  if (pending) {
    return pending;
  }
  const task = hydrateShowNow(key).finally(() => hydratingShows.delete(key));
  hydratingShows.set(key, task);
  return task;
}

export function hydrateMovie(traktId) {
  const key = String(traktId);
  const pending = hydratingMovies.get(key);
  if (pending) {
    return pending;
  }
  const task = traktGet(`/movies/${encodeURIComponent(key)}`, { extended: 'full' })
    .then((summary) => toAppMovie(summary.data))
    .finally(() => hydratingMovies.delete(key));
  hydratingMovies.set(key, task);
  return task;
}
