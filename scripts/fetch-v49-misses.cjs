const fs = require('fs');
const path = require('path');

function loadEnvLocal() {
  const file = path.join(__dirname, '..', '.env.local');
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
const clientId = process.env.EXPO_PUBLIC_TRAKT_CLIENT_ID;

async function traktGet(apiPath, query = {}) {
  const params = Object.entries(query)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const response = await fetch(`https://api.trakt.tv${apiPath}?${params}`, {
    headers: {
      Accept: 'application/json',
      'trakt-api-version': '2',
      'trakt-api-key': clientId,
      'User-Agent': 'Seenzo/1.0.0-v49-misses',
    },
  });
  return response.json();
}

const queries = [
  { id: 'show-svu', query: 'Law & Order: Special Victims Unit' },
  { id: 'show-rings', query: 'The Lord of the Rings: The Rings of Power' },
  { id: 'show-greys', query: "Grey's Anatomy" },
  { id: 'show-bluey', query: 'Bluey' },
  { id: 'show-avatar', query: 'Avatar: The Last Airbender' },
];

(async () => {
  const existing = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'stress', 'show-subgenres-from-trakt-v49.json'), 'utf8')
  );
  for (const row of queries) {
    const res = await traktGet('/search/show', { query: row.query, extended: 'full', limit: 5 });
    const hit = (Array.isArray(res) ? res : []).map((x) => x.show).find((s) => s && Array.isArray(s.subgenres) && s.subgenres.length);
    console.log(row.id, hit ? hit.title : null, hit ? hit.genres : null, hit ? hit.subgenres.slice(0, 8) : null);
    if (hit) {
      existing.byId[row.id] = {
        fixtureTitle: row.query,
        title: hit.title,
        year: hit.year ?? null,
        traktId: hit.ids?.trakt ?? null,
        genres: hit.genres || [],
        subgenres: hit.subgenres,
        provenance: 'live_trakt_alias_query',
      };
      existing.misses = (existing.misses || []).filter((m) => m.id !== row.id);
    }
  }
  existing.matched = Object.keys(existing.byId).length;
  existing.generatedAt = new Date().toISOString();
  fs.writeFileSync(
    path.join(__dirname, 'stress', 'show-subgenres-from-trakt-v49.json'),
    JSON.stringify(existing, null, 2)
  );
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
