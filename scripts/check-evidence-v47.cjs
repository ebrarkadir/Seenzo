/**
 * V4.7 evidence-aware scoring gates + Vikings over-generalization A/B.
 * Fixtures use real Trakt-shaped metadata captured earlier (not live user data).
 * Rubrics are content-based, not reverse-engineered from scores.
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
    'src/tracking/seenzoMatchScore.js',
  ],
  [
    'PREFERENCE_ENGINE_VERSION',
    'buildPreferenceProfile',
    'scoreCandidateBreakdown',
    'buildMatchScoreFromTotal',
    'rankCandidatesDetailed',
    'WATCHLIST_SORT_FOR_YOU',
    'subgenreEvidenceFactor',
    'thematicSimilarityScore',
    'preferenceSubgenreEvidenceFactor',
    'RELEVANCE_EVIDENCE_GENRE_PAIR_FLOOR',
    'mediaSubgenres',
    'collectCachedRelatedNeighbors',
    'rememberRelatedNeighbors',
    'clearRelatedNeighborCache',
  ].join(', ')
);

const checks = [];
function expect(name, actual, expected = true) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, pass, actual, expected });
  if (!pass) console.error(`FAIL ${name}: expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
}
function expectTrue(name, actual) {
  expect(name, Boolean(actual), true);
}
function expectLess(name, actual, bound) {
  const pass = Number(actual) < Number(bound);
  checks.push({ name, pass, actual, expected: `<${bound}` });
  if (!pass) console.error(`FAIL ${name}: ${actual} not < ${bound}`);
}
function expectGreater(name, actual, bound) {
  const pass = Number(actual) > Number(bound);
  checks.push({ name, pass, actual, expected: `>${bound}` });
  if (!pass) console.error(`FAIL ${name}: ${actual} not > ${bound}`);
}
function round(n, d = 4) {
  return Number(Number(n).toFixed(d));
}

expectTrue('engine >= 4.8', Number(api.PREFERENCE_ENGINE_VERSION) >= 4.8);

// --- Unit: evidence factor ---
expect('evidence s=0 floor', api.subgenreEvidenceFactor(0), api.RELEVANCE_EVIDENCE_GENRE_PAIR_FLOOR);
expectTrue('evidence s=full is 1', api.subgenreEvidenceFactor(0.5) === 1);
expectTrue('evidence mid between floor and 1', (() => {
  const mid = api.subgenreEvidenceFactor(0.11);
  return mid > api.RELEVANCE_EVIDENCE_GENRE_PAIR_FLOOR && mid < 1;
})());

const weakThematic = api.thematicSimilarityScore(1, 1, 0, { bothHaveSub: true });
const strongThematic = api.thematicSimilarityScore(1, 1, 0.75, { bothHaveSub: true });
const missingThematic = api.thematicSimilarityScore(1, 1, 0, { bothHaveSub: false });
expectLess('weak sub overlap cannot near-max thematic', weakThematic, 0.28);
expectGreater('strong sub overlap keeps high thematic', strongThematic, 0.65);
expectGreater('missing-sub path keeps genre/pair strength', missingThematic, 0.85);

// --- Fixtures (Trakt-shaped; labels from public catalog evidence) ---
const SEEDS = {
  got: {
    id: 'trakt-show-1390', title: 'Game of Thrones',
    genres: ['fantasy', 'drama', 'action', 'adventure'],
    subgenres: ['sword-and-sorcery', 'epic', 'dark-fantasy'],
  },
  hotd: {
    id: 'trakt-show-154574', title: 'House of the Dragon',
    genres: ['drama', 'action', 'adventure', 'fantasy'],
    subgenres: ['sword-and-sorcery', 'epic', 'dark-fantasy', 'political-drama'],
  },
  rop: {
    id: 'trakt-show-150900', title: 'The Rings of Power',
    genres: ['fantasy', 'action', 'adventure', 'drama'],
    subgenres: ['magic', 'sword-and-sorcery', 'epic', 'high-fantasy', 'political-thriller'],
  },
  vikings: {
    id: 'trakt-show-43973', title: 'Vikings',
    genres: ['drama', 'action', 'adventure', 'war'],
    subgenres: ['historical-drama', 'mythology', 'historical-epic', 'epic'],
  },
  vq: {
    id: 'trakt-show-vq', title: 'VisionQuest',
    genres: ['fantasy', 'science-fiction', 'drama'],
    subgenres: ['artificial-intelligence-a-i'],
  },
  bb: {
    id: 'trakt-show-1388', title: 'Breaking Bad',
    genres: ['drama', 'crime', 'thriller'],
    subgenres: ['dark-comedy', 'psychological-thriller', 'drug-crime'],
  },
  mob: {
    id: 'trakt-show-mob', title: 'MobLand',
    genres: ['drama', 'crime'],
    subgenres: ['gangster', 'organized-crime'],
  },
  sp: {
    id: 'trakt-show-sp', title: 'South Park',
    genres: ['animation', 'comedy'],
    subgenres: ['satire', 'sitcom'],
  },
};

const CAND = {
  lastkingdom: {
    id: 'trakt-show-lk', title: 'The Last Kingdom',
    genres: ['action', 'adventure', 'drama', 'history', 'war'],
    subgenres: ['historical-drama', 'epic', 'historical-epic'],
  },
  valhalla: {
    id: 'trakt-show-val', title: 'Vikings: Valhalla',
    genres: ['action', 'drama', 'adventure', 'war', 'history'],
    subgenres: ['historical-drama', 'survival', 'epic', 'historical-epic'],
  },
  paris: {
    id: 'trakt-show-paris', title: 'Paris Has Fallen',
    genres: ['action', 'adventure', 'war'],
    subgenres: ['political-drama'],
  },
  fauda: {
    id: 'trakt-show-fauda', title: 'Fauda',
    genres: ['drama', 'war', 'action', 'adventure'],
    subgenres: ['spy', 'undercover', 'docudrama', 'psychological-drama', 'tragedy', 'epic', 'political-thriller'],
  },
  jade: {
    id: 'trakt-show-jade', title: 'Pursuit of Jade',
    genres: ['drama', 'romance', 'action', 'adventure', 'war'],
    subgenres: [],
  },
  merlin: {
    id: 'trakt-show-7184', title: 'Merlin',
    genres: ['drama', 'action', 'adventure', 'fantasy'],
    subgenres: ['magic', 'supernatural', 'sword-and-sorcery', 'mythology', 'epic'],
  },
  frieren: {
    id: 'trakt-show-198225', title: 'Frieren',
    genres: ['anime', 'adventure', 'drama', 'fantasy'],
    subgenres: ['magic', 'sword-and-sorcery', 'epic', 'high-fantasy'],
  },
  knight: {
    id: 'trakt-show-204141', title: 'A Knight of the Seven Kingdoms',
    genres: ['drama', 'fantasy', 'science-fiction', 'action', 'adventure'],
    subgenres: ['sword-and-sorcery', 'romcom', 'epic', 'dark-fantasy'],
  },
  winterking: {
    id: 'trakt-show-wk', title: 'The Winter King',
    genres: ['drama', 'action', 'adventure', 'fantasy'],
    subgenres: ['sword-and-sorcery'],
  },
  fallout: {
    id: 'trakt-show-fallout', title: 'Fallout',
    genres: ['action', 'adventure', 'fantasy', 'science-fiction', 'drama'],
    subgenres: ['dystopia', 'survival', 'post-apocalyptic-future'],
  },
  starfleet: {
    id: 'trakt-show-sf', title: 'Starfleet Academy',
    genres: ['fantasy', 'science-fiction', 'action', 'adventure'],
    subgenres: ['coming-of-age', 'space-opera', 'space-travel'],
  },
  // Cross-domain generalization fixtures
  expanse: {
    id: 'show-expanse', title: 'The Expanse',
    genres: ['sciencefiction', 'drama', 'adventure'],
    subgenres: ['space-opera', 'space-travel', 'political-thriller'],
  },
  andor: {
    id: 'show-andor', title: 'Andor',
    genres: ['sciencefiction', 'action', 'adventure', 'drama'],
    subgenres: ['political-thriller', 'spy', 'space-opera'],
  },
  madmaxish: {
    id: 'show-madmaxish', title: 'Spectacle Wasteland',
    genres: ['sciencefiction', 'action', 'adventure'],
    subgenres: ['post-apocalyptic-future', 'survival', 'dystopia'],
  },
  office: {
    id: 'show-office', title: 'The Office',
    genres: ['comedy'],
    subgenres: ['sitcom', 'mockumentary'],
  },
  succession: {
    id: 'show-succession', title: 'Succession',
    genres: ['drama', 'comedy'],
    subgenres: ['dark-comedy', 'political-drama', 'satire'],
  },
  knives: {
    id: 'show-knives', title: 'Crime Comedy Capers',
    genres: ['comedy', 'crime'],
    subgenres: ['dark-comedy', 'heist'],
  },
  wire: {
    id: 'show-wire', title: 'The Wire',
    genres: ['drama', 'crime'],
    subgenres: ['police-procedural', 'organized-crime', 'tragedy'],
  },
};

const catalog = {};
Object.values(SEEDS).forEach((media) => { catalog[media.id] = media; });
Object.values(CAND).forEach((media) => { catalog[media.id] = media; });
function resolve(id) {
  return catalog[id] || null;
}
function stateFromRatings(ratings) {
  const shows = {};
  const showRatings = {};
  Object.entries(ratings).forEach(([key, rating]) => {
    const media = SEEDS[key];
    if (!media) return;
    shows[media.id] = { intent: 'watching', watchedEpisodeIds: [], rating };
    showRatings[media.id] = rating;
  });
  return { shows, showRatings };
}
function scoreAll(profile, ids, related = null) {
  return ids.map((key) => {
    const media = CAND[key];
    const bd = api.scoreCandidateBreakdown(media, profile, {
      id: media.id,
      relatedNeighborIds: related,
      disableSemantic: true,
    });
    const match = api.buildMatchScoreFromTotal(bd.total, { profile, media });
    return {
      key,
      title: media.title,
      total: round(bd.total),
      pref: round(bd.preference),
      sim: round(bd.similarity),
      match: match.percent,
      evidenceSim: bd.similarityParts?.parts?.evidenceFactor,
      evidencePref: bd.preferenceParts?.evidenceFactor,
      subSim: round(bd.similarityParts?.parts?.subgenre),
      capped: Boolean(bd.similarityParts?.capped),
    };
  }).sort((a, b) => b.total - a.total);
}

const ratingsA = { got: 10, hotd: 9, rop: 7, vq: 3, bb: 2, mob: 2, sp: 2 };
const ratingsB = { ...ratingsA, vikings: 10 };
const profileA = api.buildPreferenceProfile(stateFromRatings(ratingsA), {
  mediaKind: 'show', resolveShow: resolve,
});
const profileB = api.buildPreferenceProfile(stateFromRatings(ratingsB), {
  mediaKind: 'show', resolveShow: resolve,
});
expectTrue('profile A ready', profileA.ready);
expectTrue('profile B ready', profileB.ready);
expectTrue('B has war cluster', (profileB.interestClusters || []).some((c) => String(c.key).includes('war')));

const focus = ['lastkingdom', 'valhalla', 'paris', 'fauda', 'jade', 'merlin', 'frieren', 'knight', 'winterking', 'fallout', 'starfleet'];
const rankA = scoreAll(profileA, focus);
const rankB = scoreAll(profileB, focus);
const byA = Object.fromEntries(rankA.map((r) => [r.key, r]));
const byB = Object.fromEntries(rankB.map((r) => [r.key, r]));

console.log('V4.7 Vikings A/B', {
  A: rankA.map((r) => ({ t: r.title, m: r.match, tot: r.total })),
  B: rankB.map((r) => ({ t: r.title, m: r.match, tot: r.total, eSim: r.evidenceSim, ePref: r.evidencePref })),
});

// Historical matches should remain strong after Vikings.
expectGreater('Last Kingdom stays strong with Vikings', byB.lastkingdom.total, 1.2);
expectGreater('Valhalla stays strong with Vikings', byB.valhalla.total, 1.2);
expectGreater('Last Kingdom match high', byB.lastkingdom.match, 79);
expectGreater('Valhalla match high', byB.valhalla.match, 79);

// Broad war/action without historical sub support should not hit ~90 like historical peers.
expectLess('Paris below historical peers', byB.paris.total, byB.lastkingdom.total);
expectLess('Fauda below historical peers', byB.fauda.total, byB.lastkingdom.total);
expectLess('Paris not near Match 90', byB.paris.match, 86);
expectLess('Fauda not near Match 90', byB.fauda.match, 86);
// Gap: historical should outrank modern war-action by a meaningful margin
expectGreater('LK - Paris gap', byB.lastkingdom.total - byB.paris.total, 0.15);

// Fantasy titles should remain competitive (not crushed).
expectGreater('Merlin still strong', byB.merlin.total, 1.2);
expectGreater('Knight still strong', byB.knight.total, 1.15);
// V4.9 multi-interest focus softens fantasy peers slightly when war is co-seeded.
expectGreater('Frieren still strong', byB.frieren.total, 1.14);

// Jade has empty subgenres → missing metadata must not be auto-penalized via evidence floor
expect('jade missing-sub pref evidence 1', byB.jade.evidencePref, 1);

// --- Discover / Watchlist score consistency (same related set) ---
api.clearRelatedNeighborCache();
api.rememberRelatedNeighbors('show', SEEDS.vikings.id.replace('trakt-show-', '') || '43973', [CAND.valhalla.id, CAND.lastkingdom.id]);
// traktId field: seeds use id trakt-show-43973 — rememberRelatedNeighbors expects numeric trakt id
api.clearRelatedNeighborCache();
api.rememberRelatedNeighbors('show', '43973', [CAND.valhalla.id, CAND.lastkingdom.id]);
const cached = api.collectCachedRelatedNeighbors({
  mediaKind: 'show',
  topRatedSeeds: [{ traktId: '43973' }],
});
const relatedSet = new Set([CAND.valhalla.id, CAND.lastkingdom.id]);
expectTrue('cache collected valhalla', cached.has(CAND.valhalla.id));

const discoverLk = api.scoreCandidateBreakdown(CAND.lastkingdom, profileB, {
  id: CAND.lastkingdom.id,
  relatedNeighborIds: relatedSet,
  disableSemantic: true,
});
const watchlistLk = api.scoreCandidateBreakdown(CAND.lastkingdom, profileB, {
  id: CAND.lastkingdom.id,
  relatedNeighborIds: cached,
  disableSemantic: true,
});
expect('Discover/Watchlist LK total parity', round(discoverLk.total), round(watchlistLk.total));
const dm = api.buildMatchScoreFromTotal(discoverLk.total, { profile: profileB, media: CAND.lastkingdom });
const wm = api.buildMatchScoreFromTotal(watchlistLk.total, { profile: profileB, media: CAND.lastkingdom });
expect('Discover/Watchlist LK match parity', dm.percent, wm.percent);

// Without related ids both surfaces also match
const bareD = api.scoreCandidateBreakdown(CAND.paris, profileB, { id: CAND.paris.id, disableSemantic: true });
const bareW = api.scoreCandidateBreakdown(CAND.paris, profileB, { id: CAND.paris.id, disableSemantic: true });
expect('Paris score stable without related', round(bareD.total), round(bareW.total));

// --- Cross-domain: space opera vs dystopian (independent rubric) ---
const spaceSeeds = {
  expanse_seed: {
    id: 'seed-expanse', title: 'Expanse Seed',
    genres: ['sciencefiction', 'drama', 'adventure'],
    subgenres: ['space-opera', 'space-travel', 'political-thriller'],
  },
  andor_seed: {
    id: 'seed-andor', title: 'Andor Seed',
    genres: ['sciencefiction', 'drama', 'action'],
    subgenres: ['political-thriller', 'spy', 'space-opera'],
  },
  foundation_seed: {
    id: 'seed-foundation', title: 'Foundation Seed',
    genres: ['sciencefiction', 'drama', 'adventure'],
    subgenres: ['space-opera', 'epic', 'political-thriller'],
  },
};
Object.values(spaceSeeds).forEach((media) => { catalog[media.id] = media; });
const spaceProfile = api.buildPreferenceProfile({
  shows: {
    [spaceSeeds.expanse_seed.id]: { intent: 'watching', watchedEpisodeIds: [], rating: 10 },
    [spaceSeeds.andor_seed.id]: { intent: 'watching', watchedEpisodeIds: [], rating: 9 },
    [spaceSeeds.foundation_seed.id]: { intent: 'watching', watchedEpisodeIds: [], rating: 8 },
  },
  showRatings: {},
}, { mediaKind: 'show', resolveShow: resolve });
expectTrue('space profile ready', spaceProfile.ready);
const spaceRank = scoreAll(spaceProfile, ['expanse', 'andor', 'madmaxish', 'fallout', 'starfleet']);
const spaceBy = Object.fromEntries(spaceRank.map((r) => [r.key, r]));
expectGreater('space-opera beats dystopian spectacle', spaceBy.expanse.total, spaceBy.madmaxish.total);
expectGreater('andor beats madmaxish', spaceBy.andor.total, spaceBy.madmaxish.total);

// --- Crime serious vs crime comedy ---
const crimeSeeds = {
  wire_seed: {
    id: 'seed-wire', title: 'Wire Seed',
    genres: ['drama', 'crime'],
    subgenres: ['police-procedural', 'organized-crime', 'tragedy'],
  },
  soprano_seed: {
    id: 'seed-soprano', title: 'Soprano Seed',
    genres: ['drama', 'crime'],
    subgenres: ['organized-crime', 'psychological-drama', 'tragedy'],
  },
  true_seed: {
    id: 'seed-true', title: 'True Detective Seed',
    genres: ['drama', 'crime', 'mystery'],
    subgenres: ['police-procedural', 'psychological-thriller'],
  },
};
Object.values(crimeSeeds).forEach((media) => { catalog[media.id] = media; });
const crimeProfile = api.buildPreferenceProfile({
  shows: {
    [crimeSeeds.wire_seed.id]: { intent: 'watching', watchedEpisodeIds: [], rating: 10 },
    [crimeSeeds.soprano_seed.id]: { intent: 'watching', watchedEpisodeIds: [], rating: 9 },
    [crimeSeeds.true_seed.id]: { intent: 'watching', watchedEpisodeIds: [], rating: 8 },
  },
  showRatings: {},
}, { mediaKind: 'show', resolveShow: resolve });
const crimeRank = scoreAll(crimeProfile, ['wire', 'knives', 'office', 'succession']);
const crimeBy = Object.fromEntries(crimeRank.map((r) => [r.key, r]));
expectGreater('serious crime beats crime comedy', crimeBy.wire.total, crimeBy.knives.total);

// --- Sitcom vs dark comedy ---
const comedySeeds = {
  office_seed: {
    id: 'seed-office', title: 'Office Seed',
    genres: ['comedy'],
    subgenres: ['sitcom', 'mockumentary'],
  },
  parks_seed: {
    id: 'seed-parks', title: 'Parks Seed',
    genres: ['comedy'],
    subgenres: ['sitcom', 'mockumentary'],
  },
  brooklyn_seed: {
    id: 'seed-bk', title: 'Brooklyn Seed',
    genres: ['comedy'],
    subgenres: ['sitcom'],
  },
};
Object.values(comedySeeds).forEach((media) => { catalog[media.id] = media; });
const sitcomProfile = api.buildPreferenceProfile({
  shows: {
    [comedySeeds.office_seed.id]: { intent: 'watching', watchedEpisodeIds: [], rating: 10 },
    [comedySeeds.parks_seed.id]: { intent: 'watching', watchedEpisodeIds: [], rating: 9 },
    [comedySeeds.brooklyn_seed.id]: { intent: 'watching', watchedEpisodeIds: [], rating: 8 },
  },
  showRatings: {},
}, { mediaKind: 'show', resolveShow: resolve });
const sitcomRank = scoreAll(sitcomProfile, ['office', 'succession', 'knives']);
const sitcomBy = Object.fromEntries(sitcomRank.map((r) => [r.key, r]));
expectGreater('sitcom beats dark comedy for sitcom profile', sitcomBy.office.total, sitcomBy.succession.total);

// --- Genre-only cold path: no subgenres on seeds/candidates must still rank ---
const genreOnlySeeds = {
  a: { id: 'go-a', title: 'A', genres: ['fantasy', 'adventure'], subgenres: [] },
  b: { id: 'go-b', title: 'B', genres: ['fantasy', 'drama'], subgenres: [] },
  c: { id: 'go-c', title: 'C', genres: ['fantasy', 'action'], subgenres: [] },
};
const genreOnlyCand = {
  d: { id: 'go-d', title: 'D', genres: ['fantasy', 'adventure'], subgenres: [] },
  e: { id: 'go-e', title: 'E', genres: ['crime', 'drama'], subgenres: [] },
};
Object.values(genreOnlySeeds).forEach((media) => { catalog[media.id] = media; });
Object.values(genreOnlyCand).forEach((media) => { catalog[media.id] = media; });
const genreOnlyProfile = api.buildPreferenceProfile({
  shows: {
    'go-a': { intent: 'watching', watchedEpisodeIds: [], rating: 10 },
    'go-b': { intent: 'watching', watchedEpisodeIds: [], rating: 9 },
    'go-c': { intent: 'watching', watchedEpisodeIds: [], rating: 8 },
  },
  showRatings: {},
}, { mediaKind: 'show', resolveShow: resolve });
expectTrue('genre-only profile ready', genreOnlyProfile.ready);
const goD = api.scoreCandidateBreakdown(genreOnlyCand.d, genreOnlyProfile, { id: 'go-d', disableSemantic: true });
const goE = api.scoreCandidateBreakdown(genreOnlyCand.e, genreOnlyProfile, { id: 'go-e', disableSemantic: true });
expectGreater('genre-only fantasy beats crime', goD.total, goE.total);
expect('genre-only evidence factor 1', goD.preferenceParts.evidenceFactor, 1);

const failed = checks.filter((c) => !c.pass);
console.log(`Evidence V4.7 checks ${checks.length - failed.length}/${checks.length} passed`);
if (failed.length) {
  process.exit(1);
}
console.log('Evidence V4.7 checks passed');
