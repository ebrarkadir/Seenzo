/**
 * Final untouched validation set for V4.9.
 * Created after V4.9 design lock — do not edit rubrics to chase scores.
 * Seeds never appear in candidates. Labels editorial / content-first.
 */
const { MOVIES, SHOWS } = require('./catalog');

function pool(ids, catalog) {
  return ids.map((id) => catalog[id]).filter(Boolean);
}

function assertNoSeedLeak(scenario) {
  const seeds = new Set(Object.keys(scenario.seeds || {}));
  const leak = (scenario.candidates || []).filter((c) => seeds.has(c.id)).map((c) => c.id);
  if (leak.length) throw new Error(`seed leak in ${scenario.id}: ${leak.join(',')}`);
  return scenario;
}

const FINAL_VALIDATION = [
  {
    id: 'fv49-m-psych-scifi',
    primaryGenre: 'sciencefiction',
    mediaKind: 'movie',
    label: 'Final Psych Sci-Fi',
    seeds: { 'movie-ex': 10, 'movie-arrival': 9, 'movie-her': 8 },
    candidates: pool([
      'movie-moon', 'movie-contact', 'movie-br', 'movie-district9', 'movie-madmax',
      'movie-edge', 'movie-matrix', 'movie-pr', 'movie-hang', 'movie-johnwick',
    ], MOVIES),
    rubric: {
      'movie-moon': 2, 'movie-contact': 2, 'movie-br': 2,
      'movie-district9': 0, 'movie-madmax': 0, 'movie-edge': 0, 'movie-johnwick': 0, 'movie-hang': 0,
    },
    why: 'Cerebral sci-fi seeds; spectacle action is weak.',
  },
  {
    id: 'fv49-m-crime-comedy',
    primaryGenre: 'comedy',
    mediaKind: 'movie',
    label: 'Final Crime Comedy',
    seeds: { 'movie-inbru': 10, 'movie-parasite': 9, 'movie-grandbudapest': 8 },
    candidates: pool([
      'movie-fargo', 'movie-ko', 'movie-pr', 'movie-zodiac', 'movie-silence',
      'movie-hang', 'movie-nb', 'movie-arrival', 'movie-johnwick', 'movie-social',
    ], MOVIES),
    rubric: {
      'movie-fargo': 2, 'movie-ko': 1, 'movie-hang': 1,
      'movie-pr': 0, 'movie-zodiac': 0, 'movie-silence': 0, 'movie-nb': 0, 'movie-johnwick': 0,
    },
    why: 'Dark/quirky crime-comedy vs serious crime.',
  },
  {
    id: 'fv49-t-family',
    primaryGenre: 'family',
    mediaKind: 'show',
    label: 'Final Family',
    seeds: { 'show-bluey': 10, 'ev-family-hold': 9, 'show-office': 6 },
    candidates: pool([
      'show-avatar', 'show-merlin', 'show-got', 'show-witcher', 'show-bb',
      'show-rick', 'show-bojack', 'show-fg', 'show-walking', 'show-bridgerton',
    ], SHOWS),
    rubric: {
      'show-avatar': 2, 'show-merlin': 1, 'show-fg': 1, 'show-bridgerton': 1,
      'show-got': 0, 'show-witcher': 0, 'show-bb': 0, 'show-rick': 0, 'show-bojack': 0, 'show-walking': 0,
    },
    why: 'Family seeds; adult fantasy/crime are hard negatives.',
  },
  {
    id: 'fv49-t-serialized-crime',
    primaryGenre: 'crime',
    mediaKind: 'show',
    label: 'Final Serialized Crime',
    seeds: { 'show-bb': 10, 'show-saul': 9, 'show-sopranos': 8 },
    candidates: pool([
      'show-wire', 'show-ozark', 'show-narcos', 'show-svu', 'show-ncis',
      'show-got', 'show-office', 'show-greys', 'show-true', 'show-mindhunter',
    ], SHOWS),
    rubric: {
      'show-wire': 2, 'show-ozark': 2, 'show-narcos': 2, 'show-true': 1, 'show-mindhunter': 1,
      'show-svu': 0, 'show-ncis': 0, 'show-got': 0, 'show-office': 0, 'show-greys': 0,
    },
    why: 'Prestige serialized crime vs episodic procedural.',
  },
  {
    id: 'fv49-t-fantasy-control',
    primaryGenre: 'fantasy',
    mediaKind: 'show',
    label: 'Final Fantasy Control',
    seeds: { 'show-got': 10, 'show-hotd': 9, 'show-witcher': 8 },
    candidates: pool([
      'show-rings', 'show-wot', 'show-merlin', 'show-svu', 'show-greys',
      'show-bb', 'show-office', 'show-expanse', 'show-rick', 'show-bridgerton',
    ], SHOWS),
    rubric: {
      'show-rings': 2, 'show-wot': 2, 'show-merlin': 2,
      'show-svu': 0, 'show-greys': 0, 'show-bb': 0, 'show-office': 0, 'show-rick': 0,
    },
    why: 'Fantasy control must stay strong.',
  },
  {
    id: 'fv49-t-romance-control',
    primaryGenre: 'romance',
    mediaKind: 'show',
    label: 'Final Romance Control',
    seeds: { 'show-bridgerton': 10, 'ev-romcom': 8, 'show-crown': 7 },
    candidates: pool([
      'ev-romance-hold', 'ev-regency', 'show-succession', 'show-office', 'show-wire',
      'show-merlin', 'show-bb', 'show-got', 'show-rick', 'ev-paris',
    ], SHOWS),
    rubric: {
      'ev-romance-hold': 2, 'ev-regency': 2,
      'show-wire': -1, 'show-bb': 0, 'show-got': 0, 'show-merlin': 0, 'ev-paris': 0,
    },
    why: 'Romance control must stay strong.',
  },
  {
    id: 'fv49-t-mixed',
    primaryGenre: 'mixed',
    mediaKind: 'show',
    label: 'Final Mixed Fantasy + Sitcom',
    seeds: { 'show-got': 10, 'show-office': 9, 'show-expanse': 8, 'show-bb': 2 },
    candidates: pool([
      'show-merlin', 'show-witcher', 'show-rings', 'show-bear', 'show-bsg',
      'show-ozark', 'ev-paris', 'show-svu', 'ev-foundation', 'show-bridgerton',
    ], SHOWS),
    rubric: {
      'show-merlin': 2, 'show-witcher': 2, 'show-rings': 2, 'show-bsg': 2, 'ev-foundation': 2, 'show-bear': 1,
      'show-ozark': 0, 'ev-paris': 0, 'show-svu': 0,
    },
    why: 'Multi-interest clusters must coexist.',
  },
  {
    id: 'fv49-m-scifi-action',
    primaryGenre: 'sciencefiction',
    mediaKind: 'movie',
    label: 'Final Sci-Fi Action',
    seeds: { 'movie-madmax': 10, 'movie-matrix': 9, 'movie-edge': 8 },
    candidates: pool([
      'movie-district9', 'movie-alien', 'movie-dune', 'movie-arrival', 'movie-her',
      'movie-ex', 'movie-hang', 'movie-nb', 'movie-johnwick', 'movie-raiders',
    ], MOVIES),
    rubric: {
      'movie-district9': 2, 'movie-alien': 2, 'movie-dune': 1, 'movie-johnwick': 1, 'movie-raiders': 1,
      'movie-arrival': 0, 'movie-her': 0, 'movie-ex': 0, 'movie-hang': 0, 'movie-nb': 0,
    },
    why: 'Action spectacle sci-fi control.',
  },
].map(assertNoSeedLeak);

module.exports = {
  FINAL_VALIDATION,
  PROVENANCE: 'Final V4.9 untouched validation; editorial rubrics; seed-excluded.',
};
