/**
 * Cross-genre fair scenarios (V4.7 validation).
 * Contract:
 * - Seeds NEVER appear in candidates
 * - Rubrics are editorial / content-first (not model scores)
 * - Each scenario tags primaryGenre for balanced reporting
 * - Holdouts are distinct IDs from seeds
 * - Provenance: editorial catalog (synthetic) unless noted
 */

const { MOVIES, SHOWS } = require('./catalog');

function pool(ids, catalog) {
  return ids.map((id) => catalog[id]).filter(Boolean);
}

function assertNoSeedLeak(scenario) {
  const seeds = new Set(Object.keys(scenario.seeds || {}));
  const leak = (scenario.candidates || []).filter((c) => seeds.has(c.id)).map((c) => c.id);
  if (leak.length) {
    throw new Error(`seed leak in ${scenario.id}: ${leak.join(',')}`);
  }
  return scenario;
}

const MOVIE_CROSS = [
  {
    id: 'cg-m-scifi-contemplative',
    primaryGenre: 'sciencefiction',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'movie',
    label: 'Contemplative Sci-Fi',
    seeds: { 'movie-arrival': 10, 'movie-ex': 9, 'movie-her': 9 },
    candidates: pool([
      'movie-interstellar', 'movie-br', 'movie-gravity', 'movie-contact', 'movie-moon',
      'movie-madmax', 'movie-matrix', 'movie-johnwick', 'movie-hang', 'movie-nb',
      'movie-dune', 'movie-alien', 'movie-gg', 'movie-raiders', 'movie-social', 'movie-edge',
    ], MOVIES),
    rubric: {
      'movie-interstellar': 2, 'movie-br': 2, 'movie-gravity': 2, 'movie-contact': 2, 'movie-moon': 2,
      'movie-dune': 1, 'movie-alien': 1, 'movie-matrix': 1,
      'movie-madmax': 0, 'movie-johnwick': 0, 'movie-hang': 0, 'movie-nb': 0, 'movie-raiders': 0, 'movie-edge': 0,
    },
    why: 'Idea/dialogue sci-fi holdouts; spectacle action-scifi is weak.',
  },
  {
    id: 'cg-m-scifi-action',
    primaryGenre: 'sciencefiction',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'movie',
    label: 'Sci-Fi Action',
    seeds: { 'movie-madmax': 10, 'movie-matrix': 9, 'movie-edge': 9 },
    candidates: pool([
      'movie-district9', 'movie-alien', 'movie-dune', 'movie-johnwick', 'movie-arrival',
      'movie-her', 'movie-ex', 'movie-hang', 'movie-nb', 'movie-br', 'movie-interstellar',
      'movie-howto', 'movie-lotr', 'movie-gg', 'movie-raiders',
    ], MOVIES),
    rubric: {
      'movie-district9': 2, 'movie-alien': 2, 'movie-dune': 1, 'movie-johnwick': 1, 'movie-raiders': 1,
      'movie-arrival': 0, 'movie-her': 0, 'movie-ex': 0, 'movie-hang': 0, 'movie-nb': 0, 'movie-howto': 0,
    },
    why: 'Action/spectacle sci-fi; contemplative sci-fi is hard negative.',
  },
  {
    id: 'cg-m-psych-scifi',
    primaryGenre: 'sciencefiction',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'movie',
    label: 'Psychological Sci-Fi',
    seeds: { 'movie-ex': 10, 'movie-br': 9, 'movie-gg': 8 },
    candidates: pool([
      'movie-moon', 'movie-contact', 'movie-arrival', 'movie-her', 'movie-madmax',
      'movie-matrix', 'movie-johnwick', 'movie-hang', 'movie-silence', 'movie-pr',
      'movie-social', 'movie-edge', 'movie-district9',
    ], MOVIES),
    rubric: {
      'movie-moon': 2, 'movie-contact': 2, 'movie-arrival': 2, 'movie-her': 1, 'movie-silence': 1, 'movie-pr': 1,
      'movie-madmax': 0, 'movie-johnwick': 0, 'movie-hang': 0, 'movie-edge': 0, 'movie-district9': 0,
    },
    why: 'Psychological / cerebral sci-fi+thriller; spectacle action is weak.',
  },
  {
    id: 'cg-m-crime-thriller',
    primaryGenre: 'crime',
    difficulty: 'easy',
    split: 'calib',
    mediaKind: 'movie',
    label: 'Crime Thriller',
    seeds: { 'movie-pr': 10, 'movie-zodiac': 9, 'movie-silence': 9 },
    candidates: pool([
      'movie-gg', 'movie-nc', 'movie-ko', 'movie-inbru', 'movie-hang', 'movie-nb',
      'movie-hereditary', 'movie-arrival', 'movie-madmax', 'movie-social', 'movie-fargo',
    ], MOVIES),
    rubric: {
      'movie-gg': 2, 'movie-nc': 2, 'movie-ko': 1, 'movie-fargo': 1, 'movie-inbru': 1,
      'movie-hang': 0, 'movie-nb': 0, 'movie-arrival': 0, 'movie-madmax': 0,
    },
    why: 'Prestige crime/thriller holdouts vs romcom/spectacle.',
  },
  {
    id: 'cg-m-crime-comedy',
    primaryGenre: 'comedy',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'movie',
    label: 'Crime Comedy',
    seeds: { 'movie-inbru': 10, 'movie-ko': 9, 'movie-fargo': 9 },
    candidates: pool([
      'movie-grandbudapest', 'movie-parasite', 'movie-hang', 'movie-superbad', 'movie-pr',
      'movie-zodiac', 'movie-silence', 'movie-nb', 'movie-arrival', 'movie-johnwick', 'movie-social',
    ], MOVIES),
    rubric: {
      'movie-grandbudapest': 2, 'movie-parasite': 2, 'movie-hang': 1,
      'movie-pr': 0, 'movie-zodiac': 0, 'movie-silence': 0, 'movie-nb': 0, 'movie-arrival': 0, 'movie-johnwick': 0,
    },
    why: 'Dark/quirky crime-comedy; serious crime procedurals are weak.',
  },
  {
    id: 'cg-m-dark-comedy',
    primaryGenre: 'comedy',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'movie',
    label: 'Dark Comedy',
    seeds: { 'movie-parasite': 10, 'movie-inbru': 9, 'movie-grandbudapest': 8 },
    candidates: pool([
      'movie-fargo', 'movie-ko', 'movie-hang', 'movie-superbad', 'movie-rc', 'movie-nb',
      'movie-pr', 'movie-zodiac', 'movie-arrival', 'movie-hereditary', 'movie-social',
    ], MOVIES),
    rubric: {
      'movie-fargo': 2, 'movie-ko': 1,
      'movie-hang': 0, 'movie-superbad': 0, 'movie-rc': 0, 'movie-nb': 0,
      'movie-pr': 0, 'movie-zodiac': 0, 'movie-arrival': 0, 'movie-hereditary': 0,
    },
    why: 'Dark comedy tone; broad slapstick and pure horror/crime are weak.',
  },
  {
    id: 'cg-m-romcom',
    primaryGenre: 'romance',
    difficulty: 'easy',
    split: 'calib',
    mediaKind: 'movie',
    label: 'Romantic Comedy',
    seeds: { 'movie-rc': 10, 'movie-nb': 9, 'movie-her': 7 },
    candidates: pool([
      'movie-rom-hold', 'movie-hang', 'movie-superbad', 'movie-parasite', 'movie-pr', 'movie-arrival',
      'movie-social', 'movie-gg', 'movie-johnwick', 'movie-howto', 'movie-grandbudapest',
    ], MOVIES),
    rubric: {
      'movie-rom-hold': 2, 'movie-hang': 1, 'movie-grandbudapest': 1,
      'movie-pr': 0, 'movie-arrival': 0, 'movie-johnwick': 0, 'movie-gg': 0, 'movie-parasite': 0,
    },
    why: 'Romance holdout should beat crime/spectacle; catalog romance depth still limited.',
  },
  {
    id: 'cg-m-horror',
    primaryGenre: 'horror',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'movie',
    label: 'Horror',
    seeds: { 'movie-hereditary': 10, 'movie-getout': 9, 'movie-alien': 8 },
    candidates: pool([
      'movie-horror-hold', 'movie-silence', 'movie-gg', 'movie-pr', 'movie-hang', 'movie-nb',
      'movie-arrival', 'movie-madmax', 'movie-social', 'movie-br', 'movie-ex',
    ], MOVIES),
    rubric: {
      'movie-horror-hold': 2, 'movie-silence': 1, 'movie-gg': 1, 'movie-br': 1, 'movie-ex': 1,
      'movie-hang': 0, 'movie-nb': 0, 'movie-arrival': 0, 'movie-madmax': 0, 'movie-social': 0,
    },
    why: 'Horror holdout; thriller-adjacent only partial.',
  },
  {
    id: 'cg-m-action-adv',
    primaryGenre: 'action',
    difficulty: 'easy',
    split: 'calib',
    mediaKind: 'movie',
    label: 'Action Adventure',
    seeds: { 'movie-johnwick': 10, 'movie-raiders': 9, 'movie-madmax': 8 },
    candidates: pool([
      'movie-matrix', 'movie-edge', 'movie-district9', 'movie-lotr', 'movie-dune',
      'movie-arrival', 'movie-her', 'movie-nb', 'movie-hang', 'movie-social', 'movie-gg',
    ], MOVIES),
    rubric: {
      'movie-matrix': 2, 'movie-edge': 2, 'movie-district9': 2, 'movie-lotr': 1, 'movie-dune': 1,
      'movie-arrival': 0, 'movie-her': 0, 'movie-nb': 0, 'movie-hang': 0, 'movie-social': 0,
    },
    why: 'Action/adventure spectacle holdouts.',
  },
  {
    id: 'cg-m-fantasy',
    primaryGenre: 'fantasy',
    difficulty: 'easy',
    split: 'calib',
    mediaKind: 'movie',
    label: 'Fantasy Adventure',
    seeds: { 'movie-lotr': 10, 'movie-howto': 8, 'movie-dune': 7 },
    candidates: pool([
      'movie-anime-hold', 'movie-coco', 'movie-encanto', 'movie-raiders', 'movie-arrival',
      'movie-hang', 'movie-nb', 'movie-pr', 'movie-johnwick', 'movie-social', 'movie-madmax',
    ], MOVIES),
    rubric: {
      'movie-anime-hold': 2, 'movie-coco': 2, 'movie-encanto': 1, 'movie-raiders': 1,
      'movie-arrival': 0, 'movie-hang': 0, 'movie-nb': 0, 'movie-pr': 0, 'movie-social': 0,
    },
    why: 'Fantasy/adventure family-adjacent holdouts.',
  },
  {
    id: 'cg-m-animation-family',
    primaryGenre: 'animation',
    difficulty: 'medium',
    split: 'holdout',
    mediaKind: 'movie',
    label: 'Animation Family',
    seeds: { 'movie-howto': 10, 'movie-up': 9, 'movie-coco': 9 },
    candidates: pool([
      'movie-encanto', 'movie-anime-hold', 'movie-lotr', 'movie-raiders', 'movie-dune',
      'movie-hang', 'movie-nb', 'movie-pr', 'movie-arrival', 'movie-johnwick', 'movie-social', 'movie-madmax',
    ], MOVIES),
    rubric: {
      'movie-encanto': 2, 'movie-anime-hold': 2, 'movie-lotr': 1, 'movie-raiders': 1,
      'movie-hang': 0, 'movie-nb': 0, 'movie-pr': 0, 'movie-arrival': 0, 'movie-johnwick': 0, 'movie-social': 0,
    },
    why: 'Family animation holdouts; adult drama/action irrelevant.',
  },
  {
    id: 'cg-m-western',
    primaryGenre: 'western',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'movie',
    label: 'Western',
    seeds: { 'movie-tombstone': 10, 'movie-unforgiven': 9, 'movie-hr': 8 },
    candidates: pool([
      'movie-nc', 'movie-pr', 'movie-hang', 'movie-nb', 'movie-arrival', 'movie-lotr',
      'movie-johnwick', 'movie-social', 'movie-madmax', 'movie-gg',
    ], MOVIES),
    rubric: {
      'movie-nc': 2, 'movie-hr': 0,
      'movie-pr': 0, 'movie-hang': 0, 'movie-nb': 0, 'movie-arrival': 0, 'movie-lotr': 0, 'movie-social': 0,
    },
    why: 'Western/crime-western; note seed hr excluded — thin western holdout catalog.',
  },
  {
    id: 'cg-m-war-history',
    primaryGenre: 'war',
    difficulty: 'medium',
    split: 'holdout',
    mediaKind: 'movie',
    label: 'War / History',
    seeds: { 'movie-dunkirk': 10, 'movie-1917': 9, 'movie-apollo': 7 },
    candidates: pool([
      'movie-saving', 'movie-social', 'movie-pr', 'movie-hang', 'movie-nb', 'movie-arrival',
      'movie-madmax', 'movie-lotr', 'movie-johnwick', 'movie-gg', 'movie-raiders', 'movie-doc',
    ], MOVIES),
    rubric: {
      'movie-saving': 2, 'movie-raiders': 1, 'movie-doc': 1,
      'movie-social': 0, 'movie-pr': 0, 'movie-hang': 0, 'movie-nb': 0, 'movie-arrival': 0,
      'movie-madmax': 0, 'movie-lotr': 0, 'movie-johnwick': 0,
    },
    why: 'War/history holdout should beat fiction spectacle and romance.',
  },
  {
    id: 'cg-m-documentary',
    primaryGenre: 'documentary',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'movie',
    label: 'Documentary',
    seeds: { 'movie-doc': 10, 'movie-social': 6, 'movie-apollo': 6 },
    candidates: pool([
      'movie-doc2', 'movie-hang', 'movie-nb', 'movie-pr', 'movie-arrival', 'movie-madmax',
      'movie-lotr', 'movie-johnwick', 'movie-gg', 'movie-parasite', 'movie-hereditary',
    ], MOVIES),
    rubric: {
      'movie-doc2': 2,
      'movie-parasite': 0, 'movie-hang': 0, 'movie-nb': 0, 'movie-pr': 0, 'movie-arrival': 0,
      'movie-madmax': 0, 'movie-lotr': 0, 'movie-johnwick': 0, 'movie-gg': 0, 'movie-hereditary': 0,
    },
    why: 'Single documentary holdout vs fiction-heavy pool — tests genre isolation.',
  },
  {
    id: 'cg-m-mixed-scifi-romance',
    primaryGenre: 'mixed',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'movie',
    label: 'Mixed Sci-Fi + Romance',
    seeds: { 'movie-her': 10, 'movie-arrival': 9, 'movie-rc': 8, 'movie-nb': 8, 'movie-madmax': 2 },
    candidates: pool([
      'movie-contact', 'movie-moon', 'movie-ex', 'movie-br', 'movie-hang', 'movie-superbad',
      'movie-pr', 'movie-johnwick', 'movie-edge', 'movie-district9', 'movie-social',
    ], MOVIES),
    rubric: {
      'movie-contact': 2, 'movie-moon': 2, 'movie-ex': 2, 'movie-br': 1,
      'movie-hang': 1, 'movie-edge': 0, 'movie-district9': 0, 'movie-pr': 0, 'movie-johnwick': 0,
    },
    why: 'Two clusters: contemplative sci-fi + light romance/comedy; spectacle disliked.',
  },
  {
    id: 'cg-m-neg-heavy',
    primaryGenre: 'thriller',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'movie',
    label: 'Strong negatives + sparse likes',
    seeds: {
      'movie-pr': 10, 'movie-gg': 9, 'movie-zodiac': 8,
      'movie-hang': 2, 'movie-superbad': 2, 'movie-howto': 2, 'movie-rc': 2,
    },
    candidates: pool([
      'movie-silence', 'movie-nc', 'movie-ko', 'movie-fargo', 'movie-nb', 'movie-arrival',
      'movie-madmax', 'movie-lotr', 'movie-johnwick', 'movie-social', 'movie-hereditary',
    ], MOVIES),
    rubric: {
      'movie-silence': 2, 'movie-nc': 2, 'movie-ko': 1, 'movie-hereditary': 1,
      'movie-nb': 0, 'movie-arrival': 0, 'movie-madmax': 0, 'movie-lotr': 0, 'movie-fargo': 1,
    },
    why: 'Crime/thriller likes with comedy/family dislikes.',
  },
].map(assertNoSeedLeak);

const TV_CROSS = [
  {
    id: 'cg-t-epic-fantasy',
    primaryGenre: 'fantasy',
    difficulty: 'easy',
    split: 'calib',
    mediaKind: 'show',
    label: 'Epic Fantasy',
    seeds: { 'show-got': 10, 'show-hotd': 9, 'show-rings': 8 },
    candidates: pool([
      'show-witcher', 'show-wot', 'show-merlin', 'show-svu', 'show-greys', 'show-bb',
      'show-office', 'show-expanse', 'show-stranger', 'show-crown', 'show-bridgerton', 'show-rick',
    ], SHOWS),
    rubric: {
      'show-witcher': 2, 'show-wot': 2, 'show-merlin': 2,
      'show-svu': 0, 'show-greys': 0, 'show-bb': 0, 'show-office': 0, 'show-rick': 0,
    },
    why: 'Epic fantasy holdouts; procedural/sitcom hard negatives.',
  },
  {
    id: 'cg-t-fantasy-adv',
    primaryGenre: 'fantasy',
    difficulty: 'medium',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Fantasy Adventure',
    seeds: { 'show-witcher': 10, 'show-wot': 9, 'show-merlin': 8 },
    candidates: pool([
      'show-got', 'show-hotd', 'show-rings', 'show-svu', 'show-greys', 'show-bb',
      'show-office', 'show-expanse', 'show-stranger', 'show-rick', 'show-walking',
    ], SHOWS),
    rubric: {
      'show-got': 1, 'show-hotd': 1, 'show-rings': 2, 'show-stranger': 1,
      'show-svu': 0, 'show-greys': 0, 'show-office': 0, 'show-bb': 0,
    },
    why: 'Quest fantasy lean; political epic only partial.',
  },
  {
    id: 'cg-t-serialized-crime',
    primaryGenre: 'crime',
    difficulty: 'easy',
    split: 'calib',
    mediaKind: 'show',
    label: 'Serialized Crime',
    seeds: { 'show-bb': 10, 'show-saul': 9, 'show-ozark': 9 },
    candidates: pool([
      'show-wire', 'show-sopranos', 'show-narcos', 'show-svu', 'show-ncis', 'show-got',
      'show-office', 'show-greys', 'show-expanse', 'show-true', 'show-mindhunter',
    ], SHOWS),
    rubric: {
      'show-wire': 2, 'show-sopranos': 2, 'show-narcos': 2, 'show-true': 1, 'show-mindhunter': 1,
      'show-svu': 0, 'show-ncis': 0, 'show-got': 0, 'show-office': 0, 'show-greys': 0,
    },
    why: 'Serialized crime drama vs episodic procedural.',
  },
  {
    id: 'cg-t-crime-comedy',
    primaryGenre: 'comedy',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Crime Comedy',
    seeds: { 'ev-crimecomedy': 10, 'show-succession': 8, 'show-bear': 7 },
    candidates: pool([
      'ev-crime-com-hold', 'ev-dark-com-hold', 'show-office', 'show-bb', 'show-wire',
      'show-got', 'show-greys', 'show-svu', 'show-expanse', 'show-rick', 'ev-paris',
    ], SHOWS),
    rubric: {
      'ev-crime-com-hold': 2, 'ev-dark-com-hold': 2, 'show-office': 1, 'show-rick': 1,
      'show-bb': 0, 'show-wire': 0, 'show-got': 0, 'show-greys': 0, 'show-svu': 0, 'ev-paris': 0,
    },
    why: 'Crime-comedy tone; serious crime prestige is weak.',
  },
  {
    id: 'cg-t-dark-comedy',
    primaryGenre: 'comedy',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Dark Comedy',
    seeds: { 'show-succession': 10, 'show-bear': 9, 'show-bojack': 8 },
    candidates: pool([
      'ev-dark-com-hold', 'show-office', 'show-fg', 'show-rick', 'show-bb', 'show-ozark',
      'show-got', 'show-greys', 'show-svu', 'show-crown', 'show-bridgerton', 'show-expanse',
    ], SHOWS),
    rubric: {
      'ev-dark-com-hold': 2, 'show-office': 1, 'show-rick': 1,
      'show-fg': 0, 'show-bb': 0, 'show-got': 0, 'show-svu': 0, 'show-greys': 0,
    },
    why: 'Dark character comedy; broad sitcom / crime prestige weak.',
  },
  {
    id: 'cg-t-adult-anim',
    primaryGenre: 'animation',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Adult Animation',
    seeds: { 'show-bojack': 10, 'show-rick': 8, 'show-fg': 6 },
    candidates: pool([
      'ev-adult-anim-hold', 'ev-adult-anim-hold2', 'show-office', 'show-succession', 'show-bear',
      'show-bb', 'show-got', 'show-greys', 'show-svu', 'show-expanse', 'show-stranger', 'show-crown',
    ], SHOWS),
    rubric: {
      'ev-adult-anim-hold': 2, 'ev-adult-anim-hold2': 2, 'show-office': 1, 'show-bear': 1, 'show-succession': 1,
      'show-bb': 0, 'show-got': 0, 'show-greys': 0, 'show-svu': 0,
    },
    why: 'Adult animation holdouts; live-action prestige crime/fantasy irrelevant.',
  },
  {
    id: 'cg-t-anime',
    primaryGenre: 'anime',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'show',
    label: 'Anime Fantasy',
    seeds: { 'ev-anime-hold': 10, 'ev-anime-hold2': 9, 'show-merlin': 7 },
    candidates: pool([
      'show-witcher', 'show-wot', 'show-got', 'show-rings', 'show-rick', 'show-bojack',
      'show-bb', 'show-office', 'show-greys', 'show-svu', 'show-expanse', 'ev-camelot',
    ], SHOWS),
    rubric: {
      'show-witcher': 1, 'show-wot': 1, 'show-rings': 1, 'ev-camelot': 2, 'show-got': 1,
      'show-rick': 0, 'show-bojack': 0, 'show-bb': 0, 'show-office': 0, 'show-greys': 0,
    },
    why: 'Anime/fantasy adventure; adult Western animation is not automatic match.',
  },
  {
    id: 'cg-t-scifi-mystery',
    primaryGenre: 'sciencefiction',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'show',
    label: 'Sci-Fi Mystery',
    seeds: { 'show-dark': 10, 'show-westworld': 9, 'show-expanse': 8 },
    candidates: pool([
      'ev-psych-scifi-hold', 'show-bsg', 'show-stranger', 'show-true', 'show-office',
      'show-greys', 'show-svu', 'show-bb', 'show-got', 'show-rick', 'show-mindhunter', 'show-bridgerton',
    ], SHOWS),
    rubric: {
      'ev-psych-scifi-hold': 2, 'show-bsg': 1, 'show-stranger': 1, 'show-true': 1, 'show-mindhunter': 1,
      'show-office': 0, 'show-greys': 0, 'show-svu': 0, 'show-bridgerton': 0,
    },
    why: 'Mind-bending sci-fi mystery holdout.',
  },
  {
    id: 'cg-t-scifi-action',
    primaryGenre: 'sciencefiction',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Sci-Fi Action',
    seeds: { 'show-bsg': 10, 'show-expanse': 9, 'show-stranger': 7 },
    candidates: pool([
      'ev-scifi-action-hold', 'ev-wasteland', 'show-westworld', 'show-dark', 'show-walking',
      'show-office', 'show-greys', 'show-svu', 'show-bb', 'show-got', 'show-rick', 'show-bridgerton',
    ], SHOWS),
    rubric: {
      'ev-scifi-action-hold': 2, 'ev-wasteland': 2, 'show-walking': 1, 'show-westworld': 1,
      'show-office': 0, 'show-greys': 0, 'show-svu': 0, 'show-bridgerton': 0, 'show-dark': 1,
    },
    why: 'Action-leaning sci-fi survival holdouts.',
  },
  {
    id: 'cg-t-psych-scifi',
    primaryGenre: 'sciencefiction',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Psychological Sci-Fi',
    seeds: { 'show-dark': 10, 'show-westworld': 9, 'show-mindhunter': 7 },
    candidates: pool([
      'ev-psych-scifi-hold', 'show-true', 'show-expanse', 'show-bsg', 'ev-wasteland',
      'show-office', 'show-greys', 'show-svu', 'show-bb', 'show-got', 'show-rick', 'show-walking',
    ], SHOWS),
    rubric: {
      'ev-psych-scifi-hold': 2, 'show-true': 1, 'show-expanse': 1,
      'ev-wasteland': 0, 'show-bsg': 0, 'show-office': 0, 'show-greys': 0, 'show-walking': 0,
    },
    why: 'Psychological sci-fi; military/action sci-fi spectacle is weak.',
  },
  {
    id: 'cg-t-political-drama',
    primaryGenre: 'drama',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Political Drama',
    seeds: { 'ev-political': 10, 'ev-andor': 9, 'ev-hotd': 8 },
    candidates: pool([
      'ev-legis', 'ev-rebel', 'ev-unrelated-drama', 'show-office', 'ev-paris', 'show-wire',
      'show-merlin', 'show-greys', 'show-svu', 'show-bridgerton', 'show-crown',
    ], SHOWS),
    rubric: {
      'ev-legis': 2, 'ev-rebel': 2, 'show-crown': 1,
      'ev-unrelated-drama': 0, 'show-office': 0, 'ev-paris': 0, 'show-wire': 0, 'show-greys': 0,
    },
    why: 'Political intrigue; medical/generic drama unrelated.',
  },
  {
    id: 'cg-t-period',
    primaryGenre: 'history',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'show',
    label: 'Period / History',
    seeds: { 'show-crown': 10, 'show-bridgerton': 8, 'show-gilded': 8 },
    candidates: pool([
      'ev-regency', 'show-got', 'show-hotd', 'show-greys', 'show-bb', 'show-office',
      'show-svu', 'show-expanse', 'show-rick', 'show-yellowstone', 'show-1883', 'show-succession',
    ], SHOWS),
    rubric: {
      'ev-regency': 2, 'show-1883': 1, 'show-succession': 1,
      'show-bb': 0, 'show-office': 0, 'show-svu': 0, 'show-expanse': 0, 'show-rick': 0,
    },
    why: 'Period/society drama holdout.',
  },
  {
    id: 'cg-t-war-history',
    primaryGenre: 'war',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Historical War',
    seeds: { 'ev-vikings': 10, 'ev-lastkingdom': 9, 'ev-valhalla': 8 },
    candidates: pool([
      'ev-saxon', 'ev-norse', 'ev-war-hold', 'ev-paris', 'ev-fauda', 'ev-wasteland',
      'show-office', 'show-wire', 'show-got', 'show-merlin', 'ev-camelot',
    ], SHOWS),
    rubric: {
      'ev-saxon': 2, 'ev-norse': 2, 'ev-war-hold': 1, 'ev-camelot': 1,
      'ev-paris': 0, 'ev-fauda': 0, 'ev-wasteland': 0, 'show-office': 0, 'show-wire': 0,
    },
    why: 'Historical war epic; modern war-action without historical evidence is weak.',
  },
  {
    id: 'cg-t-horror',
    primaryGenre: 'horror',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'show',
    label: 'Horror',
    seeds: { 'show-stranger': 10, 'show-walking': 9, 'show-dark': 7 },
    candidates: pool([
      'ev-horror-hold', 'show-westworld', 'show-got', 'show-witcher', 'show-office',
      'show-greys', 'show-svu', 'show-bb', 'show-crown', 'show-bridgerton', 'show-rick', 'show-expanse',
    ], SHOWS),
    rubric: {
      'ev-horror-hold': 2, 'show-westworld': 1, 'show-witcher': 1,
      'show-office': 0, 'show-greys': 0, 'show-bridgerton': 0, 'show-crown': 0, 'show-svu': 0,
    },
    why: 'Horror/supernatural holdout.',
  },
  {
    id: 'cg-t-mystery',
    primaryGenre: 'mystery',
    difficulty: 'medium',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Mystery Detective',
    seeds: { 'show-true': 10, 'show-mindhunter': 9, 'show-dark': 8 },
    candidates: pool([
      'ev-mystery-hold', 'ev-thriller-hold', 'show-wire', 'show-svu', 'show-ncis',
      'show-office', 'show-greys', 'show-got', 'show-bb', 'show-ozark', 'show-rick', 'show-bridgerton',
    ], SHOWS),
    rubric: {
      'ev-mystery-hold': 2, 'ev-thriller-hold': 2, 'show-wire': 1, 'show-bb': 1,
      'show-svu': 1, 'show-ncis': 1,
      'show-office': 0, 'show-greys': 0, 'show-got': 0, 'show-rick': 0, 'show-bridgerton': 0,
    },
    why: 'Prestige mystery holdouts.',
  },
  {
    id: 'cg-t-western',
    primaryGenre: 'western',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'show',
    label: 'Western',
    seeds: { 'show-yellowstone': 10, 'show-1883': 9, 'show-landman': 7 },
    candidates: pool([
      'ev-western-hold', 'show-got', 'show-bb', 'show-office', 'show-greys', 'show-svu',
      'show-crown', 'show-bridgerton', 'show-expanse', 'show-rick', 'show-walking',
    ], SHOWS),
    rubric: {
      'ev-western-hold': 2, 'show-walking': 1,
      'show-got': 0, 'show-bb': 0, 'show-office': 0, 'show-greys': 0, 'show-svu': 0, 'show-rick': 0,
    },
    why: 'Western/frontier holdout.',
  },
  {
    id: 'cg-t-romance',
    primaryGenre: 'romance',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'show',
    label: 'Romance',
    seeds: { 'show-bridgerton': 10, 'ev-romcom': 8, 'show-crown': 7 },
    candidates: pool([
      'ev-romance-hold', 'ev-regency', 'show-succession', 'show-office', 'show-wire',
      'show-merlin', 'ev-paris', 'show-greys', 'show-bb', 'show-got', 'show-rick',
    ], SHOWS),
    rubric: {
      'ev-romance-hold': 2, 'ev-regency': 2,
      'show-succession': 0, 'show-wire': -1, 'show-merlin': 0, 'ev-paris': 0, 'show-bb': 0, 'show-got': 0,
    },
    why: 'Romance holdouts beat crime/fantasy.',
  },
  {
    id: 'cg-t-sitcom',
    primaryGenre: 'comedy',
    difficulty: 'easy',
    split: 'calib',
    mediaKind: 'show',
    label: 'Sitcom',
    seeds: { 'show-office': 10, 'show-fg': 7, 'show-bear': 7 },
    candidates: pool([
      'show-succession', 'show-bojack', 'show-rick', 'show-bb', 'show-ozark', 'show-got',
      'show-greys', 'show-svu', 'show-crown', 'show-bridgerton', 'show-expanse', 'show-walking',
    ], SHOWS),
    rubric: {
      'show-bojack': 2, 'show-succession': 1, 'show-rick': 1,
      'show-bb': 0, 'show-got': 0, 'show-greys': 0, 'show-svu': 0, 'show-expanse': 0,
    },
    why: 'Sitcom lean; character comedy partial-to-strong; crime/fantasy irrelevant.',
  },
  {
    id: 'cg-t-documentary',
    primaryGenre: 'documentary',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Documentary',
    seeds: { 'ev-doc-hold': 10, 'show-crown': 6, 'show-true': 6 },
    candidates: pool([
      'show-office', 'show-bb', 'show-got', 'show-greys', 'show-svu', 'show-expanse',
      'show-rick', 'show-bridgerton', 'show-walking', 'show-succession', 'show-mindhunter',
    ], SHOWS),
    rubric: {
      'show-mindhunter': 1,
      'show-office': 0, 'show-bb': 0, 'show-got': 0, 'show-greys': 0, 'show-svu': 0, 'show-rick': 0,
    },
    why: 'Documentary seed; almost no documentary holdouts — coverage failure mode.',
    coverageGap: true,
  },
  {
    id: 'cg-t-reality',
    primaryGenre: 'reality',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Reality',
    seeds: { 'ev-reality-hold': 10, 'show-office': 5, 'show-crown': 4 },
    candidates: pool([
      'show-bb', 'show-got', 'show-greys', 'show-svu', 'show-expanse', 'show-rick',
      'show-bridgerton', 'show-walking', 'show-succession', 'show-bear', 'show-fg',
    ], SHOWS),
    rubric: {
      'show-fg': 0, 'show-bear': 0,
      'show-bb': 0, 'show-got': 0, 'show-greys': 0, 'show-svu': 0, 'show-rick': 0,
    },
    why: 'Reality genre has near-zero catalog depth — expected weak personalization.',
    coverageGap: true,
  },
  {
    id: 'cg-t-family',
    primaryGenre: 'family',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'show',
    label: 'Family',
    seeds: { 'ev-family-hold': 10, 'show-bridgerton': 7, 'show-office': 6 },
    candidates: pool([
      'show-bluey', 'show-avatar', 'show-merlin', 'show-got', 'show-bb', 'show-greys',
      'show-svu', 'show-rick', 'show-bojack', 'show-walking', 'show-witcher', 'show-fg',
    ], SHOWS),
    rubric: {
      'show-bluey': 2, 'show-avatar': 2, 'show-merlin': 1, 'show-fg': 1,
      'show-bb': 0, 'show-got': 0, 'show-rick': 0, 'show-bojack': 0, 'show-walking': 0, 'show-witcher': 0,
    },
    why: 'Family-genre holdouts should beat adult fantasy/crime; adventure-only fantasy is weak.',
  },
  {
    id: 'cg-t-thriller',
    primaryGenre: 'thriller',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'show',
    label: 'Thriller',
    seeds: { 'show-mindhunter': 10, 'show-true': 9, 'show-ozark': 8 },
    candidates: pool([
      'ev-thriller-hold', 'show-dark', 'show-westworld', 'show-bb', 'show-svu', 'show-ncis',
      'show-office', 'show-greys', 'show-got', 'show-rick', 'show-walking', 'show-crown',
    ], SHOWS),
    rubric: {
      'ev-thriller-hold': 2, 'show-dark': 2, 'show-westworld': 1, 'show-bb': 1,
      'show-svu': 0, 'show-ncis': 0, 'show-office': 0, 'show-greys': 0, 'show-rick': 0,
    },
    why: 'Psychological thriller holdouts vs network procedural.',
  },
  {
    id: 'cg-t-mixed-crime-fantasy',
    primaryGenre: 'mixed',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Mixed Crime + Fantasy',
    seeds: { 'show-bb': 10, 'show-saul': 9, 'show-witcher': 10, 'show-hotd': 8, 'show-fg': 2 },
    candidates: pool([
      'show-ozark', 'show-narcos', 'show-wire', 'show-sopranos', 'show-rings', 'show-wot',
      'show-merlin', 'show-got', 'show-svu', 'show-greys', 'show-office', 'show-rick',
      'show-expanse', 'show-true', 'show-crown',
    ], SHOWS),
    rubric: {
      'show-ozark': 2, 'show-narcos': 2, 'show-wire': 2, 'show-sopranos': 2,
      'show-rings': 2, 'show-wot': 2, 'show-merlin': 2, 'show-got': 2,
      'show-svu': 0, 'show-greys': 0, 'show-office': 0, 'show-rick': -1,
    },
    why: 'Both interest clusters must surface.',
  },
  {
    id: 'cg-t-mixed-three',
    primaryGenre: 'mixed',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Three Interests',
    seeds: { 'show-got': 10, 'show-office': 9, 'show-expanse': 9, 'show-bb': 2 },
    candidates: pool([
      'show-merlin', 'show-witcher', 'show-bear', 'show-bsg', 'show-ozark', 'ev-paris',
      'show-bridgerton', 'show-rings', 'show-wot', 'ev-foundation', 'ev-rebel', 'show-svu',
    ], SHOWS),
    rubric: {
      'show-merlin': 2, 'show-witcher': 2, 'show-rings': 2, 'show-wot': 2,
      'show-bear': 1, 'show-bsg': 2, 'ev-foundation': 2, 'ev-rebel': 2,
      'show-ozark': 0, 'ev-paris': 0, 'show-svu': 0,
    },
    why: 'Fantasy + sitcom + space-opera; crime dislike.',
  },
  {
    id: 'cg-t-cold-thin',
    primaryGenre: 'drama',
    difficulty: 'hard',
    split: 'holdout',
    mediaKind: 'show',
    label: 'Thin history (3 ratings)',
    seeds: { 'show-greys': 10, 'show-er': 9, 'show-crown': 7 },
    candidates: pool([
      'show-bridgerton', 'show-bb', 'show-ozark', 'show-svu', 'show-ncis', 'show-office',
      'show-got', 'show-rick', 'show-expanse', 'show-succession', 'show-bear', 'show-landman',
    ], SHOWS),
    rubric: {
      'show-bridgerton': 1, 'show-svu': 1, 'show-succession': 1,
      'show-bb': 0, 'show-got': 0, 'show-rick': 0, 'show-expanse': 0, 'show-office': 0,
    },
    why: 'Medical/period thin profile; few strong medical holdouts.',
  },
  {
    id: 'cg-t-fat-history',
    primaryGenre: 'fantasy',
    difficulty: 'medium',
    split: 'calib',
    mediaKind: 'show',
    label: 'Rich fantasy history',
    seeds: {
      'show-got': 10, 'show-hotd': 10, 'show-rings': 9, 'show-witcher': 9, 'show-wot': 8,
      'show-merlin': 8, 'show-bb': 3, 'show-office': 2, 'show-svu': 2,
    },
    candidates: pool([
      'ev-knight', 'ev-camelot', 'ev-witcher-hold', 'ev-paris', 'ev-fauda', 'show-ozark',
      'show-greys', 'show-rick', 'show-expanse', 'show-bridgerton', 'show-walking', 'ev-wire',
    ], SHOWS),
    rubric: {
      'ev-knight': 2, 'ev-camelot': 2, 'ev-witcher-hold': 2,
      'ev-paris': 0, 'ev-fauda': 0, 'show-ozark': 0, 'show-greys': 0, 'show-rick': 0, 'ev-wire': 0,
    },
    why: 'Deep fantasy likes + crime/sitcom dislikes; modern war-action weak.',
  },
].map(assertNoSeedLeak);

// Validate all at load time
[...MOVIE_CROSS, ...TV_CROSS].forEach(assertNoSeedLeak);

module.exports = {
  MOVIE_CROSS,
  TV_CROSS,
  ALL_CROSS: [...MOVIE_CROSS, ...TV_CROSS],
  PROVENANCE: 'Editorial fair scenarios; seeds excluded by construction; not live Trakt.',
};
