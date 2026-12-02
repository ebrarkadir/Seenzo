/**
 * Genre-neutral primary-taste retrieval invariants.
 * Retrieval inclusion != ranking dominance. No Trakt or user data required.
 */
const fs = require('fs');
const path = require('path');
const sources = [
  'src/tracking/status.js',
  'src/tracking/itemSimilarity.js',
  'src/tracking/semanticRelevance.js',
  'src/tracking/preferenceProfile.js',
];
const combined = sources.map((name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '')).join('\n');
const api = new Function(`${combined}\nreturn {
  buildPreferenceProfile, softBroadTasteDominates,
  preferenceGenrePoolSlugs, PREFERENCE_SOFT_BROAD_GENRES,
};`)();
const genres = [
  'action', 'comedy', 'crime', 'sciencefiction', 'fantasy', 'horror',
  'thriller', 'romance', 'drama', 'family', 'animation', 'anime',
  'war', 'history', 'mystery', 'western', 'documentary', 'reality',
  'adventure',
];
let checks = 0;
function verify(ok, label, detail) {
  if (!ok) throw new Error(`${label}: ${JSON.stringify(detail)}`);
  checks += 1;
}
function profile(seeds) {
  const movies = {};
  const media = {};
  seeds.forEach(([id, tags, rating = 10]) => {
    movies[id] = { watched: true, saved: true, rating };
    media[id] = { id, title: id, genres: tags, subgenres: [] };
  });
  return api.buildPreferenceProfile({ movies }, {
    mediaKind: 'movie', resolveMovie: (id) => media[id],
  });
}
// The six positive titles share a primary genre, but none is tagged only with
// that genre. Companion tastes have 4/1/1 support; try both ID orders.
for (const primary of genres) {
  const companions = ['thriller', 'mystery', 'war', 'western', 'fantasy', 'crime']
    .filter((genre) => genre !== primary).slice(0, 3);
  const seeds = Array.from({ length: 6 }, (_, i) => [
    `seed-${i}`, [primary, companions[i < 4 ? 0 : i - 3]],
  ]);
  for (const [i, permutation] of [seeds, [...seeds].reverse()].entries()) {
    const p = profile(permutation);
    const pages = api.preferenceGenrePoolSlugs(p);
    const slug = primary === 'sciencefiction' ? 'science-fiction' : primary;
    verify(pages.includes(slug), `${primary} / order ${i} retrieval`, pages);
    verify(pages.length <= 3, `${primary} / order ${i} budget`, pages);
  }
}
// Two independently supported specialty families must NOT be displaced by a
// ubiquitous co-tag: never turn retrieval coverage into exclusive preference.
for (const broad of api.PREFERENCE_SOFT_BROAD_GENRES) {
  const [first, second] = ['fantasy', 'war', 'crime'].filter((g) => g !== broad);
  const seeds = Array.from({ length: 5 }, (_, i) => [
    `mixed-${i}`, [broad, i < 3 ? first : second],
  ]);
  const p = profile(seeds);
  const pages = api.preferenceGenrePoolSlugs(p);
  verify(!api.softBroadTasteDominates(p), `${broad} mixed not exclusive`, pages);
  verify(pages.includes(first) && pages.includes(second), `${broad} specialties retained`, pages);
  verify(!pages.includes(broad), `${broad} co-label not retrieved`, pages);
}
// A broad co-label must not steal the page when nearly all liked titles
// also share a stronger, more specific interest (e.g. epic fantasy).
for (const broad of api.PREFERENCE_SOFT_BROAD_GENRES) {
  const specific = ['fantasy', 'war', 'crime'].find((g) => g !== broad);
  const others = ['thriller', 'mystery', 'western'].find((g) => g !== broad && g !== specific);
  const seeds = Array.from({ length: 6 }, (_, i) => [
    `concentrated-${i}`, [broad, i < 5 ? specific : others],
  ]);
  const pages = api.preferenceGenrePoolSlugs(profile(seeds));
  verify(pages.includes(specific) && !pages.includes(broad), `${broad} distinctive concentration`, pages);
}
// Negative-only evidence must not create or justify a retrieval page.
for (const broad of api.PREFERENCE_SOFT_BROAD_GENRES) {
  const seeds = Array.from({ length: 6 }, (_, i) => [
    `good-${i}`, [broad, 'thriller'], 10,
  ]);
  seeds.push(['bad', ['crime', 'horror'], 2]);
  const p = profile(seeds);
  const pages = api.preferenceGenrePoolSlugs(p);
  verify(!pages.includes('crime') && !pages.includes('horror'), `${broad} negative evidence`, pages);
}
console.log(`Primary retrieval separation ${checks}/${checks} PASS`);
