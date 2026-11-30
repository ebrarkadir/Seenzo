/**
 * Frozen independent validation set for V4.8.
 * Fixed before tuning review — do not edit rubrics to chase scores.
 * Seeds never appear in candidates. Labels are editorial.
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

/** Held-out validation — not used while selecting V4.8 coefficients. */
const FROZEN_VALIDATION = [
  {
    id: 'fv-m-crime-comedy',
    primaryGenre: 'comedy',
    split: 'frozen',
    mediaKind: 'movie',
    label: 'Frozen Crime Comedy',
    seeds: { 'movie-inbru': 10, 'movie-fargo': 9, 'movie-ko': 8 },
    candidates: pool([
      'movie-grandbudapest', 'movie-parasite', 'movie-hang', 'movie-pr', 'movie-zodiac',
      'movie-silence', 'movie-nb', 'movie-arrival', 'movie-johnwick', 'movie-social', 'movie-superbad',
    ], MOVIES),
    rubric: {
      'movie-grandbudapest': 2, 'movie-parasite': 2, 'movie-hang': 1,
      'movie-pr': 0, 'movie-zodiac': 0, 'movie-silence': 0, 'movie-nb': 0, 'movie-arrival': 0, 'movie-johnwick': 0,
    },
    why: 'Crime-comedy tone; serious crime thrillers are weak.',
  },
  {
    id: 'fv-m-psych-scifi',
    primaryGenre: 'sciencefiction',
    split: 'frozen',
    mediaKind: 'movie',
    label: 'Frozen Psychological Sci-Fi',
    seeds: { 'movie-ex': 10, 'movie-br': 9, 'movie-gg': 8 },
    candidates: pool([
      'movie-moon', 'movie-contact', 'movie-arrival', 'movie-her', 'movie-madmax',
      'movie-edge', 'movie-district9', 'movie-johnwick', 'movie-hang', 'movie-silence', 'movie-pr',
    ], MOVIES),
    rubric: {
      'movie-moon': 2, 'movie-contact': 2, 'movie-arrival': 2, 'movie-her': 1, 'movie-silence': 1,
      'movie-madmax': 0, 'movie-edge': 0, 'movie-district9': 0, 'movie-johnwick': 0, 'movie-hang': 0,
    },
    why: 'Cerebral sci-fi; spectacle action is weak.',
  },
  {
    id: 'fv-m-scifi-action',
    primaryGenre: 'sciencefiction',
    split: 'frozen',
    mediaKind: 'movie',
    label: 'Frozen Sci-Fi Action',
    seeds: { 'movie-madmax': 10, 'movie-matrix': 9, 'movie-edge': 9 },
    candidates: pool([
      'movie-district9', 'movie-alien', 'movie-dune', 'movie-arrival', 'movie-her',
      'movie-ex', 'movie-hang', 'movie-nb', 'movie-johnwick', 'movie-raiders', 'movie-interstellar',
    ], MOVIES),
    rubric: {
      'movie-district9': 2, 'movie-alien': 2, 'movie-dune': 1, 'movie-johnwick': 1, 'movie-raiders': 1,
      'movie-arrival': 0, 'movie-her': 0, 'movie-ex': 0, 'movie-hang': 0, 'movie-nb': 0,
    },
    why: 'Action spectacle sci-fi; contemplative is weak.',
  },
  {
    id: 'fv-t-dark-comedy',
    primaryGenre: 'comedy',
    split: 'frozen',
    mediaKind: 'show',
    label: 'Frozen Dark Comedy',
    seeds: { 'show-succession': 10, 'show-bear': 9, 'show-bojack': 8 },
    candidates: pool([
      'ev-dark-com-hold', 'show-office', 'show-fg', 'show-bb', 'show-got',
      'show-svu', 'show-greys', 'show-rick', 'show-crown', 'show-expanse',
    ], SHOWS),
    rubric: {
      'ev-dark-com-hold': 2, 'show-office': 1, 'show-rick': 1,
      'show-fg': 0, 'show-bb': 0, 'show-got': 0, 'show-svu': 0, 'show-greys': 0,
    },
    why: 'Dark comedy-drama; broad sitcom / crime prestige weak.',
  },
  {
    id: 'fv-t-adult-anim',
    primaryGenre: 'animation',
    split: 'frozen',
    mediaKind: 'show',
    label: 'Frozen Adult Animation',
    seeds: { 'show-bojack': 10, 'show-rick': 8, 'show-fg': 6 },
    candidates: pool([
      'ev-adult-anim-hold', 'ev-adult-anim-hold2', 'show-office', 'show-succession',
      'show-bb', 'show-got', 'show-greys', 'show-svu', 'show-expanse', 'show-bear',
    ], SHOWS),
    rubric: {
      'ev-adult-anim-hold': 2, 'ev-adult-anim-hold2': 2, 'show-office': 1, 'show-bear': 1,
      'show-bb': 0, 'show-got': 0, 'show-greys': 0, 'show-svu': 0,
    },
    why: 'Adult animation holdouts vs live-action prestige.',
  },
  {
    id: 'fv-t-political',
    primaryGenre: 'drama',
    split: 'frozen',
    mediaKind: 'show',
    label: 'Frozen Political Drama',
    seeds: { 'ev-political': 10, 'ev-andor': 9, 'ev-hotd': 8 },
    candidates: pool([
      'ev-legis', 'ev-rebel', 'ev-unrelated-drama', 'show-office', 'ev-paris',
      'show-wire', 'show-merlin', 'show-greys', 'show-crown', 'show-bridgerton',
    ], SHOWS),
    rubric: {
      'ev-legis': 2, 'ev-rebel': 2, 'show-crown': 1,
      'ev-unrelated-drama': 0, 'show-office': 0, 'ev-paris': 0, 'show-wire': 0, 'show-greys': 0,
    },
    why: 'Political intrigue; medical/generic drama unrelated.',
  },
  {
    id: 'fv-t-family',
    primaryGenre: 'family',
    split: 'frozen',
    mediaKind: 'show',
    label: 'Frozen Family',
    seeds: { 'ev-family-hold': 10, 'show-bridgerton': 7, 'show-office': 6 },
    candidates: pool([
      'show-bluey', 'show-avatar', 'show-merlin', 'show-got', 'show-bb', 'show-witcher',
      'show-rick', 'show-bojack', 'show-walking', 'show-fg', 'show-greys',
    ], SHOWS),
    rubric: {
      'show-bluey': 2, 'show-avatar': 2, 'show-merlin': 1, 'show-fg': 1,
      'show-bb': 0, 'show-got': 0, 'show-rick': 0, 'show-bojack': 0, 'show-walking': 0, 'show-witcher': 0,
    },
    why: 'Family-genre holdouts vs adult crime/fantasy adventure.',
  },
  {
    id: 'fv-t-fantasy-control',
    primaryGenre: 'fantasy',
    split: 'frozen',
    mediaKind: 'show',
    label: 'Frozen Epic Fantasy Control',
    seeds: { 'show-got': 10, 'show-hotd': 9, 'show-rings': 8 },
    candidates: pool([
      'show-witcher', 'show-wot', 'show-merlin', 'show-svu', 'show-greys',
      'show-bb', 'show-office', 'show-expanse', 'show-rick', 'show-bridgerton',
    ], SHOWS),
    rubric: {
      'show-witcher': 2, 'show-wot': 2, 'show-merlin': 2,
      'show-svu': 0, 'show-greys': 0, 'show-bb': 0, 'show-office': 0, 'show-rick': 0,
    },
    why: 'Strong fantasy control — must not regress.',
  },
  {
    id: 'fv-t-crime-control',
    primaryGenre: 'crime',
    split: 'frozen',
    mediaKind: 'show',
    label: 'Frozen Serialized Crime Control',
    seeds: { 'show-bb': 10, 'show-saul': 9, 'show-ozark': 9 },
    candidates: pool([
      'show-wire', 'show-sopranos', 'show-narcos', 'show-svu', 'show-ncis',
      'show-got', 'show-office', 'show-greys', 'show-true', 'show-mindhunter',
    ], SHOWS),
    rubric: {
      'show-wire': 2, 'show-sopranos': 2, 'show-narcos': 2, 'show-true': 1,
      'show-svu': 0, 'show-ncis': 0, 'show-got': 0, 'show-office': 0, 'show-greys': 0,
    },
    why: 'Strong crime control — must not regress.',
  },
  {
    id: 'fv-t-mixed',
    primaryGenre: 'mixed',
    split: 'frozen',
    mediaKind: 'show',
    label: 'Frozen Mixed Crime + Fantasy',
    seeds: { 'show-bb': 10, 'show-saul': 9, 'show-witcher': 10, 'show-hotd': 8, 'show-fg': 2 },
    candidates: pool([
      'show-ozark', 'show-narcos', 'show-wire', 'show-rings', 'show-wot', 'show-merlin',
      'show-got', 'show-svu', 'show-greys', 'show-office', 'show-rick', 'show-expanse',
    ], SHOWS),
    rubric: {
      'show-ozark': 2, 'show-narcos': 2, 'show-wire': 2,
      'show-rings': 2, 'show-wot': 2, 'show-merlin': 2, 'show-got': 2,
      'show-svu': 0, 'show-greys': 0, 'show-office': 0, 'show-rick': -1,
    },
    why: 'Both clusters must surface.',
  },
].map(assertNoSeedLeak);

module.exports = {
  FROZEN_VALIDATION,
  PROVENANCE: 'Frozen V4.8 validation; editorial rubrics; seeds excluded by construction.',
};
