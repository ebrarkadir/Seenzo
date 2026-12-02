/**
 * Primary taste mass — incidental co-tags must not displace soft-broad primaries
 * in genre-pool selection or distinctive-coverage penalties.
 */
const fs = require('fs');
const path = require('path');

function loadModules(relativePaths, returned) {
  const code = relativePaths.map((relativePath) => {
    const file = path.join(__dirname, '..', relativePath);
    return fs.readFileSync(file, 'utf8')
      .replace(/^import .*$/gm, '')
      .replace(/^export \{[^}]+\};?\s*$/gm, '')
      .replace(/^export /gm, '');
  }).join('\n');
  return new Function(`${code}\nreturn { ${returned} };`)();
}

const api = loadModules(
  [
    'src/tracking/status.js',
    'src/tracking/itemSimilarity.js',
    'src/tracking/semanticRelevance.js',
    'src/tracking/preferenceProfile.js',
  ],
  [
    'PREFERENCE_ENGINE_VERSION',
    'PREFERENCE_PRIMARY_MASS_FLOOR',
    'buildPreferenceProfile',
    'preferenceGenrePoolSlugs',
    'meaningfulPositiveGenres',
    'meaningfulDistinctiveGenres',
    'softBroadTasteDominates',
    'scoreCandidateBreakdown',
  ].join(', ')
);

const checks = [];
function expect(name, actual, expected) {
  const pass = Object.is(actual, expected)
    || JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, pass, actual, expected });
  if (!pass) console.error(`FAIL ${name}: got ${JSON.stringify(actual)} expected ${JSON.stringify(expected)}`);
}
function expectTrue(name, actual) {
  expect(name, Boolean(actual), true);
}

expectTrue('engine 4.9', api.PREFERENCE_ENGINE_VERSION === 4.9);
expectTrue('mass floor in (0,1)', api.PREFERENCE_PRIMARY_MASS_FLOOR > 0 && api.PREFERENCE_PRIMARY_MASS_FLOOR < 1);

function buildShowProfile(entries) {
  const catalog = {};
  const shows = {};
  const showRatings = {};
  entries.forEach(({ media, rating }) => {
    catalog[media.id] = media;
    shows[media.id] = { watched: true, rating, watchedEpisodeIds: [] };
    showRatings[media.id] = rating;
  });
  return api.buildPreferenceProfile(
    { shows, showRatings },
    { mediaKind: 'show', resolveShow: (id) => catalog[id] || null }
  );
}

function buildMovieProfile(entries) {
  const catalog = {};
  const movies = {};
  entries.forEach(({ media, rating }) => {
    catalog[media.id] = media;
    movies[media.id] = { watched: true, rating };
  });
  return api.buildPreferenceProfile(
    { movies },
    { mediaKind: 'movie', resolveMovie: (id) => catalog[id] || null }
  );
}

// --- Comedy-primary with one incidental crime co-tag (B99-shaped) ---
const comedyEntries = [
  { media: { id: 'c1', genres: ['comedy'], subgenres: ['sitcom', 'mockumentary'], overview: 'a' }, rating: 10 },
  { media: { id: 'c2', genres: ['comedy'], subgenres: ['sitcom', 'mockumentary'], overview: 'b' }, rating: 10 },
  { media: { id: 'c3', genres: ['comedy'], subgenres: ['sitcom', 'workplace-comedy'], overview: 'c' }, rating: 9 },
  { media: { id: 'c4', genres: ['comedy'], subgenres: ['sitcom', 'satire'], overview: 'd' }, rating: 9 },
  { media: { id: 'c5', genres: ['comedy'], subgenres: ['sitcom'], overview: 'e' }, rating: 10 },
  { media: { id: 'c6', genres: ['comedy', 'crime'], subgenres: ['sitcom', 'police-procedural'], overview: 'f' }, rating: 10 },
];
const comedyProfile = buildShowProfile(comedyEntries);
expect('comedy meaningful includes comedy', api.meaningfulPositiveGenres(comedyProfile).includes('comedy'), true);
expect('comedy meaningful excludes incidental crime', api.meaningfulPositiveGenres(comedyProfile).includes('crime'), false);
expect('comedy distinctive empty', api.meaningfulDistinctiveGenres(comedyProfile), []);
expect('comedy genre slug', api.preferenceGenrePoolSlugs(comedyProfile), ['comedy']);

const tracker = {
  id: 'cand-tracker',
  genres: ['drama', 'crime'],
  subgenres: [],
  overview: 'procedural',
};
const scrubs = {
  id: 'cand-scrubs',
  genres: ['comedy'],
  subgenres: ['sitcom', 'workplace-comedy'],
  overview: 'medical sitcom',
};
const trackerTotal = api.scoreCandidateBreakdown(tracker, comedyProfile, { id: tracker.id }).total;
const scrubsTotal = api.scoreCandidateBreakdown(scrubs, comedyProfile, { id: scrubs.id }).total;
expectTrue('sitcom outranks crime procedural', scrubsTotal > trackerTotal);
const scrubsParts = api.scoreCandidateBreakdown(scrubs, comedyProfile, { id: scrubs.id });
expect(
  'no broad-only penalty on primary comedy',
  scrubsParts.preferenceParts?.broadOnlyPenalty ?? 0,
  0
);

// --- Action-primary mono (soft-broad) must retrieve action page ---
const actionEntries = Array.from({ length: 6 }, (_, i) => ({
  media: {
    id: `a${i}`,
    genres: i === 0 ? ['action', 'thriller'] : ['action'],
    subgenres: ['martial-arts'],
    overview: `action ${i}`,
  },
  rating: 10,
}));
const actionProfile = buildMovieProfile(actionEntries);
expectTrue('action meaningful', api.meaningfulPositiveGenres(actionProfile).includes('action'));
expectTrue('action slug present', api.preferenceGenrePoolSlugs(actionProfile).includes('action'));

// --- Action-primary with frequent thriller co-tags (4/6) must still own action page ---
const actionThrillerEntries = [
  { media: { id: 'at0', genres: ['action', 'thriller', 'crime'], subgenres: ['martial-arts'], overview: 'a' }, rating: 10 },
  { media: { id: 'at1', genres: ['action', 'adventure', 'sciencefiction'], subgenres: ['car-chase'], overview: 'b' }, rating: 10 },
  { media: { id: 'at2', genres: ['action', 'thriller', 'crime'], subgenres: ['martial-arts'], overview: 'c' }, rating: 9 },
  { media: { id: 'at3', genres: ['action', 'thriller'], subgenres: ['mercenary'], overview: 'd' }, rating: 9 },
  { media: { id: 'at4', genres: ['action', 'adventure', 'thriller'], subgenres: ['spy'], overview: 'e' }, rating: 10 },
  { media: { id: 'at5', genres: ['action', 'thriller', 'crime'], subgenres: ['vigilante'], overview: 'f' }, rating: 9 },
];
const actionThrillerProfile = buildMovieProfile(actionThrillerEntries);
expectTrue('action+thriller soft-dominates', api.softBroadTasteDominates(actionThrillerProfile));
expect('action+thriller meaningful is action', api.meaningfulPositiveGenres(actionThrillerProfile), ['action']);
expect('action+thriller slug is action', api.preferenceGenrePoolSlugs(actionThrillerProfile), ['action']);
expect('action+thriller distinctive empty', api.meaningfulDistinctiveGenres(actionThrillerProfile), []);
const pureActionCand = {
  id: 'pure-action-cand',
  genres: ['action'],
  subgenres: ['martial-arts'],
  overview: 'pure action',
};
const pureThrillerCand = {
  id: 'pure-thriller-cand',
  genres: ['thriller'],
  subgenres: ['psychological-thriller'],
  overview: 'pure thriller',
};
const pureActionTotal = api.scoreCandidateBreakdown(
  pureActionCand,
  actionThrillerProfile,
  { id: pureActionCand.id }
).total;
const pureThrillerTotal = api.scoreCandidateBreakdown(
  pureThrillerCand,
  actionThrillerProfile,
  { id: pureThrillerCand.id }
).total;
expectTrue('pure action outranks pure thriller', pureActionTotal > pureThrillerTotal);
const jw2Cand = {
  id: 'jw2-cand',
  genres: ['action', 'thriller', 'crime'],
  subgenres: ['martial-arts', 'gun-fu'],
  overview: 'sequel',
};
const hgCand = {
  id: 'hg-cand',
  genres: ['action', 'adventure', 'sciencefiction', 'thriller'],
  subgenres: ['dystopian'],
  overview: 'games',
};
const jw2Total = api.scoreCandidateBreakdown(jw2Cand, actionThrillerProfile, { id: jw2Cand.id }).total;
const hgTotal = api.scoreCandidateBreakdown(hgCand, actionThrillerProfile, { id: hgCand.id }).total;
expectTrue('set-piece action outranks YA thriller-adventure', jw2Total > hgTotal);

// --- Fantasy-primary with adventure soft-broad: fantasy still drives pool ---
const fantasyEntries = [
  ...Array.from({ length: 5 }, (_, i) => ({
    media: {
      id: `f${i}`,
      genres: ['fantasy', 'adventure'],
      subgenres: ['epic'],
      overview: `fantasy ${i}`,
    },
    rating: 10,
  })),
];
const fantasyProfile = buildMovieProfile(fantasyEntries);
expectTrue('fantasy meaningful', api.meaningfulPositiveGenres(fantasyProfile).includes('fantasy'));
expectTrue('fantasy slug first or present', api.preferenceGenrePoolSlugs(fantasyProfile).includes('fantasy'));
const adventureOnly = {
  id: 'adv-only',
  genres: ['adventure'],
  subgenres: [],
  overview: 'pure adventure',
};
const epicFantasy = {
  id: 'epic-f',
  genres: ['fantasy', 'adventure'],
  subgenres: ['epic'],
  overview: 'epic fantasy',
};
const advTotal = api.scoreCandidateBreakdown(adventureOnly, fantasyProfile, { id: adventureOnly.id }).total;
const epicTotal = api.scoreCandidateBreakdown(epicFantasy, fantasyProfile, { id: epicFantasy.id }).total;
expectTrue('fantasy holdout beats adventure-only', epicTotal > advTotal);

// --- Dual: enough crime mass that soft-broad comedy does not dominate ---
const dualEntries = [
  ...Array.from({ length: 4 }, (_, i) => ({
    media: {
      id: `dc${i}`,
      genres: ['comedy', 'crime'],
      subgenres: ['sitcom'],
      overview: `crime comedy ${i}`,
    },
    rating: 10,
  })),
  ...Array.from({ length: 2 }, (_, i) => ({
    media: {
      id: `dco${i}`,
      genres: ['comedy'],
      subgenres: ['sitcom'],
      overview: `comedy ${i}`,
    },
    rating: 8,
  })),
];
const dualProfile = buildShowProfile(dualEntries);
expectTrue('dual does not soft-dominate', api.softBroadTasteDominates(dualProfile) === false);
expectTrue(
  'dual crime remains distinctive for coverage',
  api.meaningfulDistinctiveGenres(dualProfile).includes('crime')
);

const failed = checks.filter((row) => !row.pass);
console.log({
  comedySlugs: api.preferenceGenrePoolSlugs(comedyProfile),
  scrubsTotal,
  trackerTotal,
  actionSlugs: api.preferenceGenrePoolSlugs(actionProfile),
  actionThrillerSlugs: api.preferenceGenrePoolSlugs(actionThrillerProfile),
  pureActionTotal,
  pureThrillerTotal,
  jw2Total,
  hgTotal,
  fantasySlugs: api.preferenceGenrePoolSlugs(fantasyProfile),
  dualDistinctive: api.meaningfulDistinctiveGenres(dualProfile),
});
console.log(`\nPrimary-taste-mass checks ${checks.length - failed.length}/${checks.length} passed`);
if (failed.length) {
  process.exitCode = 1;
} else {
  console.log('Primary-taste-mass checks passed');
}
