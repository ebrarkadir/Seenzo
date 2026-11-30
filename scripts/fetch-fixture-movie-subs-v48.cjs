/**
 * Fetch real Trakt subgenres for stress catalog movie titles.
 * Exact title match only (optional leading "the "). Never invents subgenres.
 */
const fs = require('fs');
const path = require('path');
const { MOVIES } = require('./stress/catalog');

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
      'User-Agent': 'Seenzo/1.0.0-v48-fixture-subs',
    },
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`http ${response.status}`);
  return data;
}

function normTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/^the\s+/, '');
}

function titlesEqual(a, b) {
  return normTitle(a) === normTitle(b);
}

(async () => {
  const out = {};
  const misses = [];
  for (const movie of Object.values(MOVIES)) {
    const res = await traktGet('/search/movie', { query: movie.title, extended: 'full', limit: 10 });
    const hit = (Array.isArray(res) ? res : [])
      .map((row) => row.movie)
      .filter(Boolean)
      .find((m) => titlesEqual(m.title, movie.title));
    if (!hit) {
      misses.push({ id: movie.id, title: movie.title, reason: 'no_exact_title_match' });
      continue;
    }
    if (!Array.isArray(hit.subgenres) || !hit.subgenres.length) {
      misses.push({
        id: movie.id,
        title: movie.title,
        traktId: hit.ids?.trakt ?? null,
        reason: 'empty_subs',
      });
      continue;
    }
    out[movie.id] = {
      fixtureTitle: movie.title,
      title: hit.title,
      year: hit.year ?? null,
      traktId: hit.ids?.trakt ?? null,
      genres: hit.genres || [],
      subgenres: hit.subgenres,
      provenance: 'live_trakt_exact_title',
    };
  }
  const file = path.join(__dirname, 'stress', 'movie-subgenres-from-trakt-v48.json');
  fs.writeFileSync(file, JSON.stringify({
    generatedAt: new Date().toISOString(),
    matched: Object.keys(out).length,
    catalogSize: Object.keys(MOVIES).length,
    misses,
    byId: out,
  }, null, 2));
  console.log(JSON.stringify({
    matched: Object.keys(out).length,
    catalogSize: Object.keys(MOVIES).length,
    misses: misses.length,
    missIds: misses.map((m) => m.id),
    file,
  }, null, 2));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
