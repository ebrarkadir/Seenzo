/**
 * Fetch real Trakt subgenres for stress catalog shows (exact title match).
 * Never invents subgenres. Provenance: live_trakt_exact_title.
 */
const fs = require('fs');
const path = require('path');
const { SHOWS } = require('./stress/catalog');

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
      'User-Agent': 'Seenzo/1.0.0-v49-fixture-show-subs',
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
  // Only base SHOWS keys that look like real titles (skip ev-* evidence fixtures)
  const targets = Object.values(SHOWS).filter((s) => s && !String(s.id).startsWith('ev-'));
  for (const show of targets) {
    if (Array.isArray(show.subgenres) && show.subgenres.length) {
      out[show.id] = {
        fixtureTitle: show.title,
        title: show.title,
        subgenres: show.subgenres,
        provenance: 'already_present',
      };
      continue;
    }
    const res = await traktGet('/search/show', { query: show.title, extended: 'full', limit: 10 });
    const hit = (Array.isArray(res) ? res : [])
      .map((row) => row.show)
      .filter(Boolean)
      .find((m) => titlesEqual(m.title, show.title));
    if (!hit) {
      misses.push({ id: show.id, title: show.title, reason: 'no_exact_title_match' });
      continue;
    }
    if (!Array.isArray(hit.subgenres) || !hit.subgenres.length) {
      misses.push({ id: show.id, title: show.title, traktId: hit.ids?.trakt, reason: 'empty_subs' });
      continue;
    }
    out[show.id] = {
      fixtureTitle: show.title,
      title: hit.title,
      year: hit.year ?? null,
      traktId: hit.ids?.trakt ?? null,
      genres: hit.genres || [],
      subgenres: hit.subgenres,
      provenance: 'live_trakt_exact_title',
    };
  }
  const file = path.join(__dirname, 'stress', 'show-subgenres-from-trakt-v49.json');
  fs.writeFileSync(file, JSON.stringify({
    generatedAt: new Date().toISOString(),
    matched: Object.keys(out).length,
    catalogTargets: targets.length,
    misses,
    byId: out,
  }, null, 2));
  console.log(JSON.stringify({
    matched: Object.keys(out).length,
    targets: targets.length,
    misses: misses.length,
    missIds: misses.map((m) => m.id),
    sampleCrime: ['show-bb', 'show-svu', 'show-ncis', 'show-wire', 'show-sopranos', 'show-narcos']
      .map((id) => ({ id, subs: (out[id]?.subgenres || []).slice(0, 6) })),
    file,
  }, null, 2));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
