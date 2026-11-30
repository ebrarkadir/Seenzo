import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { getMovie as demoMovie, getShow as demoShow } from './catalog';

const STORAGE_KEY = 'seenzo.catalog.v1';
const shows = {};
const movies = {};
let revision = 0;
let persistTimer = null;
const listeners = new Set();

function emit() {
  revision += 1;
  listeners.forEach((listener) => listener());
}

function mergeStringLists(...lists) {
  const seen = new Set();
  const out = [];
  lists.forEach((list) => {
    (Array.isArray(list) ? list : []).forEach((value) => {
      let raw = value;
      if (value && typeof value === 'object') {
        raw = value.slug || value.name || null;
      }
      const key = String(raw || '').trim().toLowerCase();
      if (!key || seen.has(key)) {
        return;
      }
      seen.add(key);
      out.push(key);
    });
  });
  return out;
}

/** True when local catalog metadata cannot feed V4.6 subgenre scoring. */
export function mediaLacksSubgenres(media) {
  return !media || !Array.isArray(media.subgenres) || media.subgenres.length === 0;
}

function schedulePersist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ shows, movies })).catch(() => {});
  }, 200);
}

export function subscribeMedia(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getMediaRevision() {
  return revision;
}

export function useMediaRevision() {
  return useSyncExternalStore(subscribeMedia, getMediaRevision, getMediaRevision);
}

export function resolveShow(id) {
  return demoShow(id) || shows[id] || null;
}

export function resolveMovie(id) {
  return demoMovie(id) || movies[id] || null;
}

function mergePreservedEpisodeOverviews(current, incoming) {
  if (!current?.seasons?.length || !incoming?.seasons?.length) {
    return incoming;
  }
  const overviewByKey = new Map();
  current.seasons.forEach((season) => {
    (season?.episodes || []).forEach((episode) => {
      const text = typeof episode?.overview === 'string' ? episode.overview.trim() : '';
      if (!text || typeof episode?.number !== 'number' || typeof season?.season !== 'number') {
        return;
      }
      overviewByKey.set(`${season.season}:${episode.number}`, text);
    });
  });
  if (!overviewByKey.size) {
    return incoming;
  }
  return {
    ...incoming,
    seasons: incoming.seasons.map((season) => ({
      ...season,
      episodes: (season?.episodes || []).map((episode) => {
        const key = `${season.season}:${episode.number}`;
        const preserved = overviewByKey.get(key);
        const incomingOverview = typeof episode?.overview === 'string' ? episode.overview.trim() : '';
        if (!preserved || incomingOverview) {
          return episode;
        }
        return { ...episode, overview: preserved };
      }),
    })),
  };
}

/**
 * @param {object} show
 * @param {{ silent?: boolean }} [options] silent skips revision emit (batch callers emit once).
 */
export function rememberShow(show, options = {}) {
  if (!show?.id || demoShow(show.id)) {
    return show || null;
  }
  const silent = Boolean(options.silent);
  const current = shows[show.id];
  if (current?.hydrated && !show.hydrated) {
    // Keep hydrated seasons/episodes, but absorb richer list metadata (subgenres).
    const subgenres = mergeStringLists(current.subgenres, show.subgenres);
    const genres = mergeStringLists(current.genres, show.genres);
    const tagline = (!current.tagline && show.tagline) ? show.tagline : current.tagline;
    const overview = (!current.overview && show.overview) ? show.overview : current.overview;
    if (
      subgenres.length === (Array.isArray(current.subgenres) ? current.subgenres.length : 0)
      && genres.length === (Array.isArray(current.genres) ? current.genres.length : 0)
      && tagline === current.tagline
      && overview === current.overview
    ) {
      return current;
    }
    const next = {
      ...current,
      subgenres,
      genres,
      tagline: tagline || '',
      overview: overview || current.overview || '',
    };
    shows[show.id] = next;
    schedulePersist();
    if (!silent) {
      emit();
    }
    return next;
  }
  let next = mergePreservedEpisodeOverviews(current, show);
  if (current) {
    next = {
      ...next,
      subgenres: mergeStringLists(current.subgenres, next.subgenres),
      genres: mergeStringLists(current.genres, next.genres),
    };
  }
  shows[show.id] = next;
  schedulePersist();
  if (!silent) {
    emit();
  }
  return next;
}

/** Merge many catalog shows and emit a single mediaRevision. */
export function rememberShowBatch(list) {
  let changed = 0;
  (Array.isArray(list) ? list : []).forEach((show) => {
    const before = show?.id ? shows[show.id] : null;
    const next = rememberShow(show, { silent: true });
    if (next && next !== before) {
      changed += 1;
    }
  });
  if (changed > 0) {
    emit();
  }
  return changed;
}

/** Patch a single episode overview without wiping the rest of the cached show. */
export function patchEpisodeOverview(showId, seasonNumber, episodeNumber, overview) {
  const id = String(showId || '');
  const season = Number(seasonNumber);
  const number = Number(episodeNumber);
  const text = typeof overview === 'string' ? overview.trim() : '';
  if (!id || demoShow(id) || !text || !Number.isInteger(season) || season < 0 || !Number.isInteger(number) || number <= 0) {
    return null;
  }
  const current = shows[id];
  if (!current?.seasons?.length) {
    return current || null;
  }
  let changed = false;
  const seasons = current.seasons.map((block) => {
    if (block.season !== season) {
      return block;
    }
    return {
      ...block,
      episodes: (block.episodes || []).map((episode) => {
        if (episode.number !== number) {
          return episode;
        }
        const existing = typeof episode.overview === 'string' ? episode.overview.trim() : '';
        if (existing) {
          return episode;
        }
        changed = true;
        return { ...episode, overview: text };
      }),
    };
  });
  if (!changed) {
    return current;
  }
  const next = { ...current, seasons };
  shows[id] = next;
  schedulePersist();
  emit();
  return next;
}

/**
 * @param {object} movie
 * @param {{ silent?: boolean }} [options]
 */
export function rememberMovie(movie, options = {}) {
  if (!movie?.id || demoMovie(movie.id)) {
    return movie || null;
  }
  const silent = Boolean(options.silent);
  const current = movies[movie.id];
  if (current) {
    const subgenres = mergeStringLists(current.subgenres, movie.subgenres);
    const genres = mergeStringLists(current.genres, movie.genres);
    const tagline = movie.tagline || current.tagline || '';
    const overview = movie.overview || current.overview || '';
    const next = {
      ...current,
      ...movie,
      subgenres,
      genres,
      tagline,
      overview,
    };
    const sameMeta = subgenres.length === (Array.isArray(current.subgenres) ? current.subgenres.length : 0)
      && genres.length === (Array.isArray(current.genres) ? current.genres.length : 0)
      && tagline === (current.tagline || '')
      && overview === (current.overview || '')
      && next.title === current.title
      && next.posterPath === current.posterPath
      && next.year === current.year;
    if (sameMeta) {
      return current;
    }
    movies[movie.id] = next;
    schedulePersist();
    if (!silent) {
      emit();
    }
    return next;
  }
  movies[movie.id] = movie;
  schedulePersist();
  if (!silent) {
    emit();
  }
  return movie;
}

/** Merge many catalog movies and emit a single mediaRevision. */
export function rememberMovieBatch(list) {
  let changed = 0;
  (Array.isArray(list) ? list : []).forEach((movie) => {
    const before = movie?.id ? movies[movie.id] : null;
    const next = rememberMovie(movie, { silent: true });
    if (next && next !== before) {
      changed += 1;
    }
  });
  if (changed > 0) {
    emit();
  }
  return changed;
}

function mergeDiskRecord(current, incoming) {
  if (!incoming) {
    return current || null;
  }
  if (!current) {
    return incoming;
  }
  // Disk can load after a concurrent Trakt hydrate. Never drop richer in-memory
  // subgenres/genres onto a pre-V4.6 AsyncStorage snapshot.
  return {
    ...incoming,
    ...current,
    genres: mergeStringLists(incoming.genres, current.genres),
    subgenres: mergeStringLists(incoming.subgenres, current.subgenres),
    tagline: current.tagline || incoming.tagline || '',
    overview: current.overview || incoming.overview || '',
    seasons: (current.hydrated && Array.isArray(current.seasons) && current.seasons.length)
      ? current.seasons
      : (incoming.seasons || current.seasons || []),
    hydrated: Boolean(current.hydrated || incoming.hydrated),
  };
}

export async function loadMediaLibrary() {
  try {
    const stored = await AsyncStorage.getItem(STORAGE_KEY);
    if (!stored) {
      return;
    }
    const parsed = JSON.parse(stored);
    const diskShows = parsed?.shows && typeof parsed.shows === 'object' ? parsed.shows : {};
    const diskMovies = parsed?.movies && typeof parsed.movies === 'object' ? parsed.movies : {};
    Object.keys(diskShows).forEach((id) => {
      shows[id] = mergeDiskRecord(shows[id], diskShows[id]);
    });
    Object.keys(diskMovies).forEach((id) => {
      movies[id] = mergeDiskRecord(movies[id], diskMovies[id]);
    });
    emit();
  } catch {
    // Keep the in-memory library empty if the cache cannot be read.
  }
}
