/**
 * Post-P0 primary-taste regression checks. Production functions, deterministic
 * in-memory profiles; no Trakt network, user data or global storage.
 * Run: node scripts/check-general-primary-evidence-v49.cjs
 */
const fs = require('fs');
const path = require('path');
const source = [
  'src/tracking/status.js',
  'src/tracking/itemSimilarity.js',
  'src/tracking/semanticRelevance.js',
  'src/tracking/preferenceProfile.js',
].map((relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export /gm, '')).join('\n');
const api = new Function(`${source}\nreturn {
  buildPreferenceProfile, softBroadTasteDominates,
  preferenceGenrePoolSlugs, scoreCandidateBreakdown,
};`)();

let passed = 0;
function check(label, truthy, detail = '') {
  if (!truthy) throw new Error(`FAIL ${label}${detail ? `: ${detail}` : ''}`);
  passed += 1;
}
function profileFrom(rows, kind = 'movie') {
  const media = {};
  const movies = {};
  const shows = {};
  rows.forEach(([id, genres, rating = 10, subgenres = []]) => {
    media[id] = { id, title: id, genres, subgenres };
    movies[id] = { watched: true, saved: true, rating };
    shows[id] = { intent: rating <= 4 ? 'dropped' : 'watching', watchedEpisodeIds: [], rating };
  });
  const opts = kind === 'show'
    ? { mediaKind: 'show', resolveShow: (id) => media[id] }
    : { mediaKind: 'movie', resolveMovie: (id) => media[id] };
  const p = api.buildPreferenceProfile(kind === 'show' ? { shows } : { movies }, opts);
  check(`${kind} profile ready`, p.ready);
  return p;
}
function numbered(prefix, genreRows, rating = 10) {
  return genreRows.map((genres, i) => [`${prefix}-${i}`, genres, rating]);
}
function checkPrimary(name, rows, expectedSlug, kind = 'movie') {
  const profile = profileFrom(rows, kind);
  const slugs = api.preferenceGenrePoolSlugs(profile);
  check(`${name} retrieves ${expectedSlug}`, slugs[0] === expectedSlug, `got ${slugs}`);
  return profile;
}

const actionGenres = [
  ['action', 'thriller'], ['action', 'adventure', 'sciencefiction'],
  ['action', 'crime', 'thriller'], ['action', 'thriller'],
  ['action', 'adventure'], ['action', 'thriller'],
];
const actionProfile = checkPrimary('action incidental companions', numbered('a', actionGenres), 'action');
check('action soft-primary identified', api.softBroadTasteDominates(actionProfile));
checkPrimary('action ID permutation', numbered('z', actionGenres.slice().reverse()), 'action');
const comedyGenres = [
  ['comedy', 'crime'], ['comedy'], ['comedy'],
  ['comedy'], ['comedy'], ['comedy'],
];
checkPrimary('sitcom incidental crime', numbered('c', comedyGenres), 'comedy', 'show');
checkPrimary('sitcom ID permutation', numbered('z', comedyGenres.slice().reverse()), 'comedy', 'show');

const mixedFantasyWar = [
  ['fantasy', 'action', 'adventure', 'drama'],
  ['fantasy', 'action', 'adventure', 'drama'],
  ['fantasy', 'action', 'adventure', 'drama'],
  ['war', 'action', 'adventure', 'drama'],
];
const warProfile = checkPrimary('fantasy+war not collapsed to action', numbered('w', mixedFantasyWar), 'fantasy', 'show');
check('multi-interest broad label not dominant', !api.softBroadTasteDominates(warProfile));
checkPrimary('fantasy+war ID permutation', numbered('w2', mixedFantasyWar.slice().reverse()), 'fantasy', 'show');

const fantasyFamily = [
  ['fantasy', 'adventure', 'action'],
  ['animation', 'adventure', 'fantasy', 'family'],
  ['sciencefiction', 'adventure'],
];
const familyProfile = profileFrom(numbered('f', fantasyFamily));
check('adventure does not erase fantasy/family/scifi evidence',
  !api.softBroadTasteDominates(familyProfile));
check('fantasy retrieval retained', api.preferenceGenrePoolSlugs(familyProfile)[0] === 'fantasy');

const crimeComedyMixed = [
  ['comedy', 'crime'], ['comedy'], ['comedy'],
  ['crime'], ['crime'], ['comedy', 'crime'],
];
const dualProfile = profileFrom(numbered('m', crimeComedyMixed));
check('independent comedy+crime not collapsed to comedy', !api.softBroadTasteDominates(dualProfile));
check('mixed profile retrieves crime specialty', api.preferenceGenrePoolSlugs(dualProfile).includes('crime'));

checkPrimary('romance primary', numbered('r', [
  ['romance', 'comedy'], ['romance', 'drama'], ['romance', 'comedy'],
]), 'romance');
checkPrimary('horror primary', numbered('h', [
  ['horror', 'thriller'], ['horror', 'mystery'], ['horror', 'drama'],
]), 'horror');
checkPrimary('scifi primary', numbered('s', [
  ['sciencefiction', 'action'], ['sciencefiction', 'adventure'], ['sciencefiction', 'drama'],
]), 'science-fiction');
checkPrimary('family primary', numbered('k', [
  ['family', 'animation'], ['family', 'comedy'], ['family', 'adventure'],
]), 'family', 'show');
checkPrimary('anime primary', numbered('an', [
  ['anime', 'animation', 'action'], ['anime', 'drama'], ['anime', 'fantasy'],
]), 'anime', 'show');

// Negative ratings must not masquerade as positive support for a co-tag.
const withNegative = profileFrom([
  ...numbered('pos', comedyGenres),
  ['negative', ['crime', 'horror', 'thriller'], 2],
], 'show');
check('negative-only specialty does not override comedy', api.preferenceGenrePoolSlugs(withNegative)[0] === 'comedy');

// The candidate score is still calculated by production ranking and must be
// finite for all broad and distinctive genres; no genre-specific score patch.
const genresToCheck = [
  'action', 'adventure', 'animation', 'anime', 'comedy', 'crime',
  'documentary', 'drama', 'family', 'fantasy', 'history', 'horror',
  'mystery', 'reality', 'romance', 'sciencefiction', 'thriller', 'war', 'western',
];
for (const genre of genresToCheck) {
  const result = api.scoreCandidateBreakdown({ id: `candidate-${genre}`, genres: [genre] }, actionProfile);
  check(`${genre} finite`, Number.isFinite(result.total));
}
console.log(`P0 general primary evidence checks ${passed}/${passed} passed`);
