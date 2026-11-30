/**
 * Hard-case movie/TV synopsis fixtures for semantic relevance evaluation.
 *
 * Provenance: short English plot summaries written for evaluation from
 * publicly known plots (standard encyclopedia/IMDb-style descriptions).
 * Not scraped from Trakt live APIs. Titles are identified by stable local ids.
 *
 * Relevance rubrics below are human/external judgments for themes — they are
 * NOT derived from Seenzo recommendation scores.
 */

const SHOWS = {
  'show-bb': {
    id: 'show-bb',
    mediaKind: 'show',
    title: 'Breaking Bad',
    genres: ['crime', 'drama', 'thriller'],
    overview:
      'A high-school chemistry teacher diagnosed with cancer partners with a former student to manufacture and distribute methamphetamine, descending into the criminal underworld while trying to secure his family\'s future.',
  },
  'show-saul': {
    id: 'show-saul',
    mediaKind: 'show',
    title: 'Better Call Saul',
    genres: ['crime', 'drama'],
    overview:
      'A struggling lawyer becomes entangled with cartel criminals and moral compromise as he transforms into a criminal attorney navigating scams, gangsters, and personal ambition.',
  },
  'show-ozark': {
    id: 'show-ozark',
    mediaKind: 'show',
    title: 'Ozark',
    genres: ['crime', 'drama', 'thriller'],
    overview:
      'A financial planner moves his family to the Missouri Ozarks and is forced to launder millions for a Mexican drug cartel while local crime and family pressures close in.',
  },
  'show-narcos': {
    id: 'show-narcos',
    mediaKind: 'show',
    title: 'Narcos',
    genres: ['crime', 'drama'],
    overview:
      'The rise of Colombian drug cartels and the law-enforcement campaign against Pablo Escobar and cocaine trafficking networks across the Americas.',
  },
  'show-wire': {
    id: 'show-wire',
    mediaKind: 'show',
    title: 'The Wire',
    genres: ['crime', 'drama'],
    overview:
      'Baltimore detectives, drug organizations, politicians, and institutions collide in a layered portrait of urban crime, policing, and systemic failure.',
  },
  'show-svu': {
    id: 'show-svu',
    mediaKind: 'show',
    title: 'Law & Order: Special Victims Unit',
    genres: ['drama', 'crime'],
    overview:
      'Detectives in a specialized police unit investigate sexually based offenses each week, interviewing victims and pursuing suspects through procedural casework.',
  },
  'show-greys': {
    id: 'show-greys',
    mediaKind: 'show',
    title: 'Grey\'s Anatomy',
    genres: ['drama'],
    overview:
      'Surgeons at a Seattle hospital navigate life-or-death medical cases, workplace hierarchy, and complicated romantic relationships.',
  },
  'show-witcher': {
    id: 'show-witcher',
    mediaKind: 'show',
    title: 'The Witcher',
    genres: ['fantasy', 'action', 'adventure'],
    overview:
      'A mutated monster hunter travels a war-torn continent of kings, sorceresses, and beasts, bound by destiny to a young princess with immense power.',
  },
  'show-hotd': {
    id: 'show-hotd',
    mediaKind: 'show',
    title: 'House of the Dragon',
    genres: ['fantasy', 'drama', 'action'],
    overview:
      'Rival factions of a royal dynasty wage political intrigue and dragon warfare over succession to the Iron Throne in a medieval fantasy kingdom.',
  },
  'show-got': {
    id: 'show-got',
    mediaKind: 'show',
    title: 'Game of Thrones',
    genres: ['fantasy', 'drama', 'adventure'],
    overview:
      'Noble houses scheme, betray, and go to war for control of a throne while an ancient supernatural threat gathers beyond the northern wall.',
  },
  'show-wot': {
    id: 'show-wot',
    mediaKind: 'show',
    title: 'The Wheel of Time',
    genres: ['fantasy', 'adventure'],
    overview:
      'Villagers discover they are tied to an ancient prophecy and must flee dark forces while channelers and destiny reshape a sprawling fantasy world.',
  },
  'show-rings': {
    id: 'show-rings',
    mediaKind: 'show',
    title: 'The Lord of the Rings: The Rings of Power',
    genres: ['fantasy', 'action', 'adventure'],
    overview:
      'In the Second Age of Middle-earth, elves, dwarves, and men confront a rising darkness as powerful rings are forged and ancient evils return.',
  },
  'show-merlin': {
    id: 'show-merlin',
    mediaKind: 'show',
    title: 'Merlin',
    genres: ['fantasy', 'adventure', 'drama'],
    overview:
      'A young warlock hides his magic while serving Prince Arthur in Camelot, protecting the kingdom from sorcerers and court intrigue.',
  },
  'show-shadow': {
    id: 'show-shadow',
    mediaKind: 'show',
    title: 'Shadow and Bone',
    genres: ['fantasy', 'action', 'adventure'],
    overview:
      'In a war-torn fantasy nation split by a monster-filled darkness, an orphan discovers a rare power that could unite or destroy her world.',
  },
  'show-expanse': {
    id: 'show-expanse',
    mediaKind: 'show',
    title: 'The Expanse',
    genres: ['sciencefiction', 'drama', 'thriller'],
    overview:
      'In a colonized solar system, a detective, a ship\'s crew, and political powers uncover a conspiracy that could ignite war between Earth, Mars, and the Belt.',
  },
  'show-yellowstone': {
    id: 'show-yellowstone',
    mediaKind: 'show',
    title: 'Yellowstone',
    genres: ['western', 'drama'],
    overview:
      'A Montana ranching dynasty fights land developers, tribal interests, and family betrayal to keep control of America\'s largest contiguous ranch.',
  },
  'show-1883': {
    id: 'show-1883',
    mediaKind: 'show',
    title: '1883',
    genres: ['western', 'drama'],
    overview:
      'Pioneer settlers endure a brutal wagon journey across the American frontier toward Montana, facing disease, raids, and the wilderness.',
  },
  'show-landman': {
    id: 'show-landman',
    mediaKind: 'show',
    title: 'Landman',
    genres: ['drama'],
    overview:
      'Crisis managers in the West Texas oil industry navigate dangerous drilling sites, corporate pressure, and personal fallout.',
  },
  'show-gilded': {
    id: 'show-gilded',
    mediaKind: 'show',
    title: 'The Gilded Age',
    genres: ['drama'],
    overview:
      'Old-money aristocrats and new industrial wealth clash in late nineteenth-century New York high society.',
  },
  'show-rick': {
    id: 'show-rick',
    mediaKind: 'show',
    title: 'Rick and Morty',
    genres: ['animation', 'comedy', 'sciencefiction'],
    overview:
      'An alcoholic genius scientist drags his anxious grandson across dimensions on chaotic, darkly comic science-fiction adventures.',
  },
  'show-fg': {
    id: 'show-fg',
    mediaKind: 'show',
    title: 'Family Guy',
    genres: ['animation', 'comedy'],
    overview:
      'A dysfunctional suburban family deals with absurd everyday mishaps, cutaway gags, and irreverent adult comedy.',
  },
};

const MOVIES = {
  'movie-dune': {
    id: 'movie-dune',
    mediaKind: 'movie',
    title: 'Dune',
    genres: ['sciencefiction', 'adventure'],
    overview:
      'The heir of a noble house becomes embroiled in a war for the desert planet Arrakis and its invaluable spice, amid prophecy, betrayal, and imperial politics.',
  },
  'movie-arrival': {
    id: 'movie-arrival',
    mediaKind: 'movie',
    title: 'Arrival',
    genres: ['sciencefiction', 'drama'],
    overview:
      'A linguist works with the military to communicate with alien visitors, racing to prevent global conflict while confronting personal grief and nonlinear time.',
  },
  'movie-interstellar': {
    id: 'movie-interstellar',
    mediaKind: 'movie',
    title: 'Interstellar',
    genres: ['sciencefiction', 'drama', 'adventure'],
    overview:
      'Explorers travel through a wormhole to find a new home for humanity as Earth dies, wrestling with relativity, sacrifice, and family bonds.',
  },
  'movie-ex': {
    id: 'movie-ex',
    mediaKind: 'movie',
    title: 'Ex Machina',
    genres: ['sciencefiction', 'thriller'],
    overview:
      'A young programmer is invited to administer a Turing test to an advanced humanoid AI, uncovering manipulation and questions about consciousness.',
  },
  'movie-br': {
    id: 'movie-br',
    mediaKind: 'movie',
    title: 'Blade Runner 2049',
    genres: ['sciencefiction', 'thriller'],
    overview:
      'A replicant blade runner discovers a buried secret that could destabilize society while hunting for answers about humanity and identity.',
  },
  'movie-gg': {
    id: 'movie-gg',
    mediaKind: 'movie',
    title: 'Gone Girl',
    genres: ['thriller', 'mystery', 'drama'],
    overview:
      'When a woman disappears, her husband becomes the center of a media storm and a psychological battle of deception, marriage, and public image.',
  },
  'movie-pr': {
    id: 'movie-pr',
    mediaKind: 'movie',
    title: 'Prisoners',
    genres: ['thriller', 'mystery', 'crime'],
    overview:
      'After two girls vanish, a desperate father and a detective pursue suspects through a grim investigation that tests morality and obsession.',
  },
  'movie-ko': {
    id: 'movie-ko',
    mediaKind: 'movie',
    title: 'Knives Out',
    genres: ['mystery', 'comedy', 'crime'],
    overview:
      'A detective investigates the death of a wealthy patriarch amid a dysfunctional family\'s secrets, lies, and comic whodunit twists.',
  },
  'movie-hang': {
    id: 'movie-hang',
    mediaKind: 'movie',
    title: 'The Hangover',
    genres: ['comedy'],
    overview:
      'Friends wake up after a Las Vegas bachelor party with no memory of the night and must reconstruct events to find their missing groom.',
  },
  'movie-rc': {
    id: 'movie-rc',
    mediaKind: 'movie',
    title: 'Crazy Rich Asians',
    genres: ['comedy', 'romance'],
    overview:
      'An economics professor travels to Singapore for a wedding and discovers her boyfriend belongs to an ultra-wealthy family, navigating romance and class clash.',
  },
  'movie-nb': {
    id: 'movie-nb',
    mediaKind: 'movie',
    title: 'The Notebook',
    genres: ['drama', 'romance'],
    overview:
      'A poor young man and a rich young woman fall in love in the 1940s American South, facing family opposition and the passage of time.',
  },
  'movie-nc': {
    id: 'movie-nc',
    mediaKind: 'movie',
    title: 'No Country for Old Men',
    genres: ['crime', 'thriller', 'western'],
    overview:
      'A hunter takes drug money from a desert shootout and is pursued by a remorseless killer while an aging sheriff contemplates a changing West.',
  },
  'movie-hr': {
    id: 'movie-hr',
    mediaKind: 'movie',
    title: 'Hell or High Water',
    genres: ['crime', 'western', 'drama'],
    overview:
      'Brothers rob banks across West Texas to save their family ranch from foreclosure, hunted by Texas Rangers across a modern Western landscape.',
  },
  'movie-johnwick': {
    id: 'movie-johnwick',
    mediaKind: 'movie',
    title: 'John Wick',
    genres: ['action', 'thriller'],
    overview:
      'A retired hitman returns to violence after criminals kill his dog and steal his car, cutting through an underworld of assassins in stylized action.',
  },
  'movie-madmax': {
    id: 'movie-madmax',
    mediaKind: 'movie',
    title: 'Mad Max: Fury Road',
    genres: ['action', 'adventure', 'sciencefiction'],
    overview:
      'In a post-apocalyptic wasteland, a rebel warrior and a drifter flee a tyrant in a high-octane chase across desert war parties.',
  },
  'movie-tombstone': {
    id: 'movie-tombstone',
    mediaKind: 'movie',
    title: 'Tombstone',
    genres: ['western', 'action'],
    overview:
      'Wyatt Earp and allies confront the outlaw Cowboy gang in a classic Western showdown around the O.K. Corral.',
  },
};

/** Independent relevance labels: 2 highly relevant, 1 relevant, 0 irrelevant, -1 anti. */
const RUBRICS = {
  fantasy: {
    'show-rings': 2,
    'show-got': 2,
    'show-wot': 2,
    'show-merlin': 2,
    'show-shadow': 2,
    'show-witcher': 2,
    'show-hotd': 2,
    'show-svu': 0,
    'show-greys': 0,
    'show-bb': 0,
    'show-expanse': 0,
  },
  crime: {
    'show-ozark': 2,
    'show-narcos': 2,
    'show-wire': 2,
    'show-saul': 2,
    'show-bb': 2,
    'show-svu': 1,
    'show-greys': 0,
    'show-merlin': 0,
    'show-rings': 0,
    'show-got': 0,
  },
  mixed: {
    'show-ozark': 2,
    'show-narcos': 2,
    'show-wire': 2,
    'show-rings': 2,
    'show-got': 2,
    'show-wot': 2,
    'show-merlin': 2,
    'show-shadow': 2,
    'show-svu': 0,
    'show-greys': 0,
    'show-rick': -1,
  },
  scifi: {
    'movie-br': 2,
    'movie-ex': 2,
    'movie-interstellar': 2,
    'movie-arrival': 2,
    'movie-dune': 2,
    'movie-madmax': 1,
    'movie-johnwick': 0,
    'movie-nb': 0,
    'movie-rc': 0,
    'movie-hang': 0,
  },
  psycho: {
    'movie-gg': 2,
    'movie-pr': 2,
    'movie-ko': 1,
    'movie-ex': 1,
    'movie-johnwick': 0,
    'movie-hang': 0,
    'movie-rc': 0,
    'movie-nb': 0,
  },
  westernCrime: {
    'movie-nc': 2,
    'movie-hr': 2,
    'movie-pr': 1,
    'movie-tombstone': 1,
    'movie-gg': 1,
    'movie-rc': 0,
    'movie-hang': 0,
    'movie-nb': 0,
    'movie-johnwick': 0,
  },
  comedyVsCrime: {
    'movie-hang': 2,
    'movie-rc': 2,
    'movie-ko': 1,
    'movie-nb': 1,
    'movie-nc': 0,
    'movie-hr': 0,
    'movie-pr': 0,
  },
};

module.exports = {
  SHOWS,
  MOVIES,
  ALL: { ...SHOWS, ...MOVIES },
  RUBRICS,
  PROVENANCE:
    'Editorial English plot summaries for evaluation, based on publicly known plots; not live Trakt payloads.',
};
