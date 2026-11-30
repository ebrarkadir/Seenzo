/**
 * Bounded Trakt metadata inspection for V4.6.
 * Uses EXPO_PUBLIC_TRAKT_CLIENT_ID from .env.local. No secrets logged.
 * Samples only a few public endpoints already used by Discover.
 */
const fs = require('fs');
const path = require('path');

function loadEnvLocal() {
  const file = path.join(__dirname, '..', '.env.local');
  if (!fs.existsSync(file)) {
    throw new Error('missing .env.local');
  }
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line) => {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) return;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[match[1]]) {
      process.env[match[1]] = value;
    }
  });
}

loadEnvLocal();

const clientId = String(process.env.EXPO_PUBLIC_TRAKT_CLIENT_ID || '').trim();
if (!clientId || clientId === 'PASTE_YOUR_CLIENT_ID_HERE') {
  console.error('Trakt client id not configured');
  process.exit(1);
}

async function traktGet(apiPath, query = {}) {
  const params = Object.entries(query)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const url = `https://api.trakt.tv${apiPath}${params ? `?${params}` : ''}`;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'trakt-api-version': '2',
      'trakt-api-key': clientId,
      'User-Agent': 'Seenzo/1.0.0-metadata-inspect',
    },
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`non-json ${response.status}`);
  }
  if (!response.ok) {
    throw new Error(`http ${response.status}`);
  }
  return data;
}

function mediaKeys(obj) {
  if (!obj || typeof obj !== 'object') return [];
  return Object.keys(obj).sort();
}

function summarizeMedia(label, media) {
  if (!media) {
    return { label, missing: true };
  }
  return {
    label,
    title: media.title || null,
    year: media.year ?? null,
    keys: mediaKeys(media),
    hasGenres: Array.isArray(media.genres),
    genreCount: Array.isArray(media.genres) ? media.genres.length : 0,
    genres: Array.isArray(media.genres) ? media.genres.slice(0, 8) : null,
    hasSubgenres: Object.prototype.hasOwnProperty.call(media, 'subgenres'),
    subgenres: Array.isArray(media.subgenres) ? media.subgenres.slice(0, 12) : media.subgenres ?? null,
    hasOverview: Boolean(media.overview && String(media.overview).trim()),
    overviewLen: media.overview ? String(media.overview).length : 0,
    hasTagline: Boolean(media.tagline && String(media.tagline).trim()),
    tagline: media.tagline || null,
    hasRating: typeof media.rating === 'number',
    hasVotes: typeof media.votes === 'number',
    rating: typeof media.rating === 'number' ? media.rating : null,
    votes: typeof media.votes === 'number' ? media.votes : null,
    ids: media.ids ? Object.keys(media.ids) : null,
  };
}

function coverage(rows, pred) {
  const usable = rows.filter((r) => !r.missing);
  if (!usable.length) return 0;
  return Number(((usable.filter(pred).length / usable.length) * 100).toFixed(1));
}

(async () => {
  const samples = [];

  // 1) Trending shows page (same path Discover uses)
  const trendingShows = await traktGet('/shows/trending', { extended: 'full', limit: 10, page: 1 });
  (Array.isArray(trendingShows) ? trendingShows : []).slice(0, 10).forEach((entry, i) => {
    samples.push(summarizeMedia(`trending-show-${i}`, entry?.show || entry));
  });

  // 2) Popular fantasy shows (genre pool)
  const fantasyShows = await traktGet('/shows/popular', {
    extended: 'full',
    limit: 10,
    page: 1,
    genres: 'fantasy',
  });
  (Array.isArray(fantasyShows) ? fantasyShows : []).slice(0, 10).forEach((entry, i) => {
    const media = entry?.show || entry;
    samples.push(summarizeMedia(`fantasy-popular-show-${i}`, media));
  });

  // 3) Trending movies
  const trendingMovies = await traktGet('/movies/trending', { extended: 'full', limit: 10, page: 1 });
  (Array.isArray(trendingMovies) ? trendingMovies : []).slice(0, 10).forEach((entry, i) => {
    samples.push(summarizeMedia(`trending-movie-${i}`, entry?.movie || entry));
  });

  // 4) Summary endpoints for known Android diagnostic ids (no bulk)
  const summaryIds = [
    ['show', 7184, 'Merlin'],
    ['show', 198225, 'Frieren'],
    ['show', 184618, 'ONE PIECE'],
    ['show', 203632, 'Starfleet'],
    ['show', 204141, 'Knight'],
    ['show', 163965, 'Fallout'],
    ['show', 194518, 'Percy'],
    ['show', 138163, 'Witcher'],
  ];
  for (const [type, id, name] of summaryIds) {
    const media = await traktGet(`/${type}s/${id}`, { extended: 'full' });
    samples.push(summarizeMedia(`summary-${name}`, media));
  }

  // 5) Genre taxonomy with extended=subgenres (reference list, not per-item)
  let genreTaxonomy = null;
  try {
    const genres = await traktGet('/genres/shows', { extended: 'subgenres' });
    genreTaxonomy = {
      count: Array.isArray(genres) ? genres.length : 0,
      withSubgenres: Array.isArray(genres)
        ? genres.filter((g) => Array.isArray(g.subgenres) && g.subgenres.length).length
        : 0,
      sample: Array.isArray(genres)
        ? genres.slice(0, 5).map((g) => ({
          name: g.name || g.slug,
          slug: g.slug,
          subgenreCount: Array.isArray(g.subgenres) ? g.subgenres.length : 0,
          subgenres: Array.isArray(g.subgenres) ? g.subgenres.slice(0, 6) : [],
        }))
        : [],
    };
  } catch (err) {
    genreTaxonomy = { error: String(err.message || err) };
  }

  const report = {
    sampleCount: samples.length,
    coveragePct: {
      genres: coverage(samples, (r) => r.genreCount > 0),
      subgenresFieldPresent: coverage(samples, (r) => r.hasSubgenres),
      subgenresNonEmpty: coverage(samples, (r) => Array.isArray(r.subgenres) && r.subgenres.length > 0),
      overview: coverage(samples, (r) => r.hasOverview),
      tagline: coverage(samples, (r) => r.hasTagline),
      rating: coverage(samples, (r) => r.hasRating),
      votes: coverage(samples, (r) => r.hasVotes),
    },
    keyFrequency: {},
    genreTaxonomy,
    samples: samples.map((s) => ({
      label: s.label,
      title: s.title,
      year: s.year,
      genres: s.genres,
      hasSubgenres: s.hasSubgenres,
      subgenres: s.subgenres,
      hasOverview: s.hasOverview,
      overviewLen: s.overviewLen,
      hasTagline: s.hasTagline,
      tagline: s.tagline,
      rating: s.rating,
      votes: s.votes,
      keys: s.keys,
    })),
  };

  samples.forEach((s) => {
    (s.keys || []).forEach((key) => {
      report.keyFrequency[key] = (report.keyFrequency[key] || 0) + 1;
    });
  });

  const outPath = path.join(__dirname, 'stress', 'trakt-metadata-v46-sample.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    sampleCount: report.sampleCount,
    coveragePct: report.coveragePct,
    genreTaxonomy: report.genreTaxonomy,
    keyFrequencyTop: Object.entries(report.keyFrequency)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 40),
    summaryExamples: report.samples.filter((s) => s.label.startsWith('summary-')).map((s) => ({
      label: s.label,
      title: s.title,
      genres: s.genres,
      hasSubgenres: s.hasSubgenres,
      subgenres: s.subgenres,
      hasTagline: s.hasTagline,
      votes: s.votes,
      overviewLen: s.overviewLen,
    })),
  }, null, 2));
  console.log('Wrote', outPath);
})().catch((err) => {
  console.error('inspect failed', err.message || err);
  process.exit(1);
});
