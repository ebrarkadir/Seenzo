export function dateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function listEpisodes(show) {
  const episodes = (show?.seasons || []).flatMap((season) =>
    (season?.episodes || []).map((episode) => {
      if (!episode?.id) {
        return null;
      }
      const seasonNumber = Number(episode.season ?? season?.season);
      const number = Number(episode.number);
      if (!Number.isFinite(seasonNumber) || !Number.isFinite(number)) {
        return null;
      }
      return { ...episode, season: seasonNumber, number };
    })
  ).filter(Boolean);
  episodes.sort((a, b) => a.season - b.season || a.number - b.number || String(a.id).localeCompare(String(b.id)));
  const seen = new Set();
  return episodes.filter((episode) => {
    if (seen.has(episode.id)) {
      return false;
    }
    seen.add(episode.id);
    return true;
  });
}

export function isReleased(episode, today = dateKey()) {
  return Boolean(episode?.airDate) && episode.airDate <= today;
}

export function releasedEpisodes(show, today = dateKey()) {
  return listEpisodes(show).filter((episode) => episode.season !== 0 && isReleased(episode, today));
}

export function deriveShowStatus(show, entry, today = dateKey()) {
  if (!entry) {
    return null;
  }
  if (entry.intent === 'plan') {
    return 'plan';
  }
  if (entry.intent === 'dropped') {
    return 'dropped';
  }

  const released = releasedEpisodes(show, today);
  const watched = new Set(entry.watchedEpisodeIds || []);
  const watchedReleased = released.filter((episode) => watched.has(episode.id)).length;
  if (released.length === 0 || watchedReleased < released.length) {
    return 'watching';
  }
  if (show?.releaseStatus === 'ended') {
    return 'completed';
  }
  return 'caughtUp';
}

/**
 * Canonical "started watching" signal: at least one watched episode id.
 * A tracking row, plan/watchlist intent, or title rating alone is not enough.
 */
export function hasStartedWatchingShow(entry) {
  return (entry?.watchedEpisodeIds || []).some((id) => typeof id === 'string' && id.length > 0);
}

/**
 * Drop is only for shows with real watching progress that are not already dropped.
 * Completed / caught-up shows remain eligible (they have watched episodes).
 */
export function canDropShow(entry) {
  if (!entry || entry.intent === 'dropped') {
    return false;
  }
  return hasStartedWatchingShow(entry);
}

export function canResumeDroppedShow(entry) {
  return entry?.intent === 'dropped';
}

/** Profile → My TV Shows: active/past tracking only — never Plan to Watch. */
export const MY_TV_ARCHIVE_STATUSES = ['watching', 'caughtUp', 'completed', 'dropped'];

export function isMyTvArchiveStatus(status) {
  return MY_TV_ARCHIVE_STATUSES.includes(status);
}

/**
 * Whether a tracked show belongs on Profile → My TV Shows.
 * Uses deriveShowStatus (intent + released progress), not raw saved/intent alone.
 */
export function belongsInMyTvArchive(show, entry, today = dateKey()) {
  return isMyTvArchiveStatus(deriveShowStatus(show, entry, today));
}

/**
 * Unique show IDs eligible for Profile → My TV Shows (same rules as the archive list).
 * Skips Plan to Watch, unresolved media, and duplicate keys.
 */
export function countMyTvArchiveShows(showsState, resolveShow, today = dateKey()) {
  const seen = new Set();
  let count = 0;
  Object.entries(showsState || {}).forEach(([id, entry]) => {
    const showId = String(id || '').trim();
    if (!showId || seen.has(showId)) {
      return;
    }
    seen.add(showId);
    const show = typeof resolveShow === 'function' ? resolveShow(showId) : null;
    if (!show) {
      return;
    }
    if (belongsInMyTvArchive(show, entry, today)) {
      count += 1;
    }
  });
  return count;
}

export function getNextEpisode(show, entry, today = dateKey()) {
  const watched = new Set(entry?.watchedEpisodeIds || []);
  return releasedEpisodes(show, today).find((episode) => !watched.has(episode.id)) || null;
}

/** Next released regular episode after `episodeId` (skips season 0). Null if unknown or last. */
export function getReleasedSuccessor(show, episodeId, today = dateKey()) {
  if (!episodeId) {
    return null;
  }
  const released = releasedEpisodes(show, today);
  const index = released.findIndex((episode) => episode.id === episodeId);
  if (index < 0 || index >= released.length - 1) {
    return null;
  }
  return released[index + 1];
}

export function getProgress(show, entry, today = dateKey()) {
  const released = releasedEpisodes(show, today);
  const watched = new Set(entry?.watchedEpisodeIds || []);
  const watchedCount = released.filter((episode) => watched.has(episode.id)).length;
  return { watched: watchedCount, total: released.length };
}

export function seasonReleasedEpisodes(show, seasonNumber, today = dateKey()) {
  return listEpisodes(show).filter(
    (episode) => episode.season === seasonNumber && isReleased(episode, today)
  );
}

export function getSeasonProgress(show, entry, seasonNumber, today = dateKey()) {
  const released = seasonReleasedEpisodes(show, seasonNumber, today);
  const watched = new Set(entry?.watchedEpisodeIds || []);
  return {
    watched: released.filter((episode) => watched.has(episode.id)).length,
    total: released.length,
  };
}

export function listShowSeasons(show) {
  const numbers = new Set();
  (show?.seasons || []).forEach((season) => {
    if (typeof season?.season === 'number') {
      numbers.add(season.season);
    }
  });
  listEpisodes(show).forEach((episode) => numbers.add(episode.season));
  return [...numbers].sort((a, b) => a - b);
}

export function watchedThroughIds(show, episodeId, today = dateKey()) {
  const released = releasedEpisodes(show, today);
  const index = released.findIndex((episode) => episode.id === episodeId);
  if (index < 0) {
    return [];
  }
  return released.slice(0, index + 1).map((episode) => episode.id);
}

export function lastWatchedEpisode(show, entry, today = dateKey()) {
  const watched = new Set(entry?.watchedEpisodeIds || []);
  const episodes = listEpisodes(show).filter((episode) => watched.has(episode.id) && isReleased(episode, today));
  const main = episodes.filter((episode) => episode.season !== 0);
  const pool = main.length ? main : episodes;
  return pool.length ? pool[pool.length - 1] : null;
}

export function upcomingForShows(pairs, today = dateKey()) {
  const items = [];
  pairs.forEach(({ show }) => {
    listEpisodes(show).forEach((episode) => {
      if (episode.airDate && episode.airDate <= today) {
        return;
      }
      const seasonBlock = show.seasons.find((season) => season.season === episode.season);
      const seasonStarted = (seasonBlock?.episodes || []).some((item) => item.airDate && item.airDate <= today);
      items.push({
        id: episode.id,
        show,
        episode,
        kind: episode.season !== 0 && !seasonStarted && episode.number === 1 ? 'season' : 'episode',
        airDate: episode.airDate || null,
      });
    });
  });
  items.sort((a, b) => {
    if (!a.airDate && !b.airDate) {
      return a.id.localeCompare(b.id);
    }
    if (!a.airDate) {
      return 1;
    }
    if (!b.airDate) {
      return -1;
    }
    return a.airDate.localeCompare(b.airDate) || a.episode.number - b.episode.number;
  });
  return items;
}

export function episodeCode(episode) {
  const season = String(episode.season).padStart(2, '0');
  const number = String(episode.number).padStart(2, '0');
  return { season, episode: number };
}
