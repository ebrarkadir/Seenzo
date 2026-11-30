/**
 * Bounded live Trakt movie subgenre coverage audit (V4.8).
 * Uses EXPO_PUBLIC_TRAKT_CLIENT_ID. Writes sample JSON for fixture provenance.
 */
const fs = require('fs');
const path = require('path');

function loadEnvLocal() {
  const file = path.join(__dirname, '..', '.env.local');
  if (!fs.existsSync(file)) throw new Error('missing .env.local');
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line) => {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) return;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[match[1]]) process.env[match[1]] = value;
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
      'User-Agent': 'Seenzo/1.0.0-v48-movie-subgenre-audit',
    },
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`non-json ${response.status}`);
  }
  if (!response.ok) throw new Error(`http ${response.status} ${apiPath}`);
  return data;
}

function summarize(list) {
  const withField = list.filter((m) => Object.prototype.hasOwnProperty.call(m, 'subgenres'));
  const nonempty = list.filter((m) => Array.isArray(m.subgenres) && m.subgenres.length > 0);
  const lens = nonempty.map((m) => m.subgenres.length);
  return {
    sample: list.length,
    fieldPresent: withField.length,
    nonempty: nonempty.length,
    nonemptyPct: list.length ? Number(((nonempty.length / list.length) * 100).toFixed(1)) : 0,
    avgSubCount: lens.length
      ? Number((lens.reduce((a, b) => a + b, 0) / lens.length).toFixed(2))
      : 0,
  };
}

(async () => {
  const trending = await traktGet('/movies/trending', { extended: 'full', limit: 20, page: 1 });
  const popular = await traktGet('/movies/popular', { extended: 'full', limit: 20, page: 1 });
  const rows = [
    ...(Array.isArray(trending) ? trending.map((e) => e.movie || e) : []),
    ...(Array.isArray(popular) ? popular : []),
  ];
  const uniq = new Map();
  rows.forEach((m) => {
    if (m?.ids?.trakt) uniq.set(m.ids.trakt, m);
  });
  const list = [...uniq.values()];
  const coverage = summarize(list);

  const queries = [
    'In Bruges', 'Fargo', 'Knives Out', 'Parasite', 'Ex Machina', 'Blade Runner 2049',
    'Mad Max Fury Road', 'The Matrix', 'Arrival', 'Her', 'District 9', 'Edge of Tomorrow',
    'Prisoners', 'Zodiac', 'The Silence of the Lambs', 'Gone Girl', 'The Grand Budapest Hotel',
    'Interstellar', 'Dune', 'Alien', 'John Wick', 'How to Train Your Dragon', 'Coco',
    'The Notebook', 'Crazy Rich Asians', 'Get Out', 'Hereditary', 'No Country for Old Men',
  ];
  const fixtureLookup = [];
  for (const query of queries) {
    const res = await traktGet('/search/movie', { query, extended: 'full', limit: 1 });
    const movie = Array.isArray(res) ? res[0]?.movie : null;
    if (!movie) {
      fixtureLookup.push({ query, missing: true });
      continue;
    }
    fixtureLookup.push({
      query,
      title: movie.title,
      year: movie.year ?? null,
      traktId: movie.ids?.trakt ?? null,
      genres: Array.isArray(movie.genres) ? movie.genres : [],
      subgenres: Array.isArray(movie.subgenres) ? movie.subgenres : [],
      hasSubs: Array.isArray(movie.subgenres) && movie.subgenres.length > 0,
      rating: typeof movie.rating === 'number' ? movie.rating : null,
      votes: typeof movie.votes === 'number' ? movie.votes : null,
    });
  }

  const fixtureCoverage = summarize(
    fixtureLookup.filter((r) => !r.missing).map((r) => ({ subgenres: r.subgenres }))
  );

  const report = {
    generatedAt: new Date().toISOString(),
    provenance: 'live_trakt_extended_full',
    trendingPopularCoverage: coverage,
    fixtureLookupCoverage: fixtureCoverage,
    samples: list.slice(0, 10).map((m) => ({
      title: m.title,
      genres: (m.genres || []).slice(0, 6),
      subgenres: Array.isArray(m.subgenres) ? m.subgenres.slice(0, 10) : m.subgenres,
    })),
    fixtureLookup,
  };

  const out = path.join(__dirname, 'stress', 'trakt-movie-subgenres-v48-sample.json');
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    trendingPopularCoverage: coverage,
    fixtureLookupCoverage: fixtureCoverage,
    wrote: out,
  }, null, 2));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
