/**
 * Export real Trakt recommendation snapshots for offline algorithm research.
 * Does NOT modify production ranking. No user account data. No invented labels.
 *
 * Usage: node scripts/export-real-recommendation-dataset.cjs
 * Output: C:\dev\seenzo-recommendation-real-dataset.json
 */
const fs = require('fs');
const path = require('path');

const OUT_PATH = 'C:\\dev\\seenzo-recommendation-real-dataset.json';
const CACHE_DIR = path.join(__dirname, 'stress', '.trakt-export-cache');
const CANDIDATE_LIMIT = 100;
const TRENDING_PAGES = 2;
const POPULAR_PAGES = 2;
const PAGE_LIMIT = 20;
const RELATED_PAGE_LIMIT = 10;
const REQUEST_GAP_MS = 120;

const TARGET_GENRES = [
  'action', 'comedy', 'crime', 'sciencefiction', 'fantasy', 'horror', 'thriller',
  'romance', 'drama', 'family', 'animation', 'anime', 'war', 'history', 'mystery',
  'western', 'documentary', 'reality', 'adventure',
];

function loadEnvLocal() {
  const envPath = path.join(__dirname, '..', '.env.local');
  if (!fs.existsSync(envPath)) {
    return;
  }
  fs.readFileSync(envPath, 'utf8').split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      return;
    }
    const eq = trimmed.indexOf('=');
    if (eq <= 0) {
      return;
    }
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  });
}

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
    'src/data/labels.js',
    'src/tracking/watchlistOrder.js',
    'src/tracking/watchlistSort.js',
    'src/tracking/watchlist.js',
    'src/tracking/discoverRecommendations.js',
  ],
  [
    'PREFERENCE_ENGINE_VERSION',
    'buildPreferenceProfile',
    'buildDiscoverRecommendations',
    'preferenceGenrePoolSlugs',
    'relatedSeedLimitForProfile',
    'genreApiSlug',
    'rememberRelatedNeighbors',
    'DISCOVER_RECOMMEND_SEE_ALL_LIMIT',
  ].join(', ')
);

/** DEV Recommendation Test profiles (verbatim titles). */
const DEV_PROFILES = [
  {
    id: 'tv-comedy',
    label: 'TV Comedy',
    mediaKind: 'show',
    primaryGenre: 'comedy',
    source: 'dev-recommendation-test',
    blurb: 'Sitcom / character comedy',
    seeds: [
      { title: 'Brooklyn Nine-Nine', rating: 10 },
      { title: 'The Office', rating: 10 },
      { title: 'Parks and Recreation', rating: 9 },
      { title: "It's Always Sunny in Philadelphia", rating: 9 },
      { title: 'Abbott Elementary', rating: 10 },
      { title: 'Community', rating: 9 },
    ],
    negatives: [{ title: 'The Walking Dead', rating: 2 }],
  },
  {
    id: 'movie-action',
    label: 'Movie Action',
    mediaKind: 'movie',
    primaryGenre: 'action',
    source: 'dev-recommendation-test',
    blurb: 'Dense action / set-piece spectacle',
    seeds: [
      { title: 'John Wick', rating: 10 },
      { title: 'Mad Max: Fury Road', rating: 10 },
      { title: 'The Raid: Redemption', rating: 9 },
      { title: 'Extraction', rating: 9 },
      { title: 'Mission: Impossible - Fallout', rating: 10 },
      { title: 'Nobody', rating: 9 },
    ],
    negatives: [{ title: 'The Notebook', rating: 2 }],
  },
  {
    id: 'tv-crime',
    label: 'TV Crime',
    mediaKind: 'show',
    primaryGenre: 'crime',
    source: 'dev-recommendation-test',
    blurb: 'Long-form crime drama',
    seeds: [
      { title: 'The Wire', rating: 10 },
      { title: 'Breaking Bad', rating: 10 },
      { title: 'True Detective', rating: 9 },
      { title: 'Mindhunter', rating: 10 },
      { title: 'Narcos', rating: 9 },
      { title: 'Ozark', rating: 9 },
    ],
    negatives: [{ title: 'Emily in Paris', rating: 2 }],
  },
  {
    id: 'movie-scifi',
    label: 'Movie Sci-Fi',
    mediaKind: 'movie',
    primaryGenre: 'sciencefiction',
    source: 'dev-recommendation-test',
    blurb: 'Psychological / cerebral science fiction',
    seeds: [
      { title: 'Arrival', rating: 10 },
      { title: 'Ex Machina', rating: 10 },
      { title: 'Moon', rating: 9 },
      { title: 'Primer', rating: 9 },
      { title: 'Annihilation', rating: 9 },
      { title: 'Under the Skin', rating: 8 },
    ],
    negatives: [{ title: 'Transformers', rating: 2 }],
  },
  {
    id: 'family-animation',
    label: 'Family / Animation',
    mediaKind: 'movie',
    primaryGenre: 'family',
    source: 'dev-recommendation-test',
    blurb: 'Family adventure & animation',
    seeds: [
      { title: 'Finding Nemo', rating: 10 },
      { title: 'Coco', rating: 10 },
      { title: 'Spirited Away', rating: 10 },
      { title: 'Paddington 2', rating: 9 },
      { title: 'How to Train Your Dragon', rating: 9 },
      { title: 'Encanto', rating: 9 },
    ],
    negatives: [{ title: 'Saw', rating: 1 }],
  },
  {
    id: 'mixed',
    label: 'Mixed',
    mediaKind: 'movie',
    primaryGenre: 'mixed',
    source: 'dev-recommendation-test',
    blurb: 'Crime + fantasy + cerebral sci-fi',
    seeds: [
      { title: 'The Dark Knight', rating: 10 },
      { title: 'Zodiac', rating: 9 },
      { title: 'The Lord of the Rings: The Fellowship of the Ring', rating: 10 },
      { title: "Pan's Labyrinth", rating: 9 },
      { title: 'Arrival', rating: 10 },
      { title: 'Ex Machina', rating: 9 },
    ],
    negatives: [{ title: 'The Hangover', rating: 2 }],
  },
];

/** Cross-genre inspired profiles with real searchable titles (not synthetic catalog IDs). */
const CROSS_PROFILES = [
  {
    id: 'movie-horror',
    label: 'Movie Horror',
    mediaKind: 'movie',
    primaryGenre: 'horror',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Hereditary', rating: 10 },
      { title: 'Get Out', rating: 10 },
      { title: 'The Witch', rating: 9 },
      { title: 'Midsommar', rating: 9 },
      { title: 'The Conjuring', rating: 8 },
    ],
    negatives: [{ title: 'The Notebook', rating: 2 }],
  },
  {
    id: 'movie-thriller',
    label: 'Movie Thriller',
    mediaKind: 'movie',
    primaryGenre: 'thriller',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Gone Girl', rating: 10 },
      { title: 'Prisoners', rating: 10 },
      { title: 'Zodiac', rating: 9 },
      { title: 'No Country for Old Men', rating: 9 },
      { title: 'The Silence of the Lambs', rating: 9 },
    ],
    negatives: [{ title: 'The Hangover', rating: 2 }],
  },
  {
    id: 'movie-romance',
    label: 'Movie Romance',
    mediaKind: 'movie',
    primaryGenre: 'romance',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'The Notebook', rating: 10 },
      { title: 'Pride & Prejudice', rating: 10 },
      { title: 'La La Land', rating: 9 },
      { title: 'Crazy Rich Asians', rating: 9 },
      { title: 'Before Sunrise', rating: 9 },
    ],
    negatives: [{ title: 'John Wick', rating: 2 }],
  },
  {
    id: 'movie-drama',
    label: 'Movie Drama',
    mediaKind: 'movie',
    primaryGenre: 'drama',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'The Social Network', rating: 10 },
      { title: 'Manchester by the Sea', rating: 10 },
      { title: 'Moonlight', rating: 9 },
      { title: 'There Will Be Blood', rating: 9 },
      { title: 'Whiplash', rating: 9 },
    ],
    negatives: [{ title: 'The Hangover', rating: 2 }],
  },
  {
    id: 'movie-fantasy',
    label: 'Movie Fantasy',
    mediaKind: 'movie',
    primaryGenre: 'fantasy',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'The Lord of the Rings: The Fellowship of the Ring', rating: 10 },
      { title: "Pan's Labyrinth", rating: 10 },
      { title: 'The Hobbit: An Unexpected Journey', rating: 8 },
      { title: 'Stardust', rating: 8 },
      { title: 'The Shape of Water', rating: 8 },
    ],
    negatives: [{ title: 'The Hangover', rating: 2 }],
  },
  {
    id: 'movie-comedy',
    label: 'Movie Comedy',
    mediaKind: 'movie',
    primaryGenre: 'comedy',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Superbad', rating: 10 },
      { title: 'The Hangover', rating: 9 },
      { title: 'Bridesmaids', rating: 9 },
      { title: 'Step Brothers', rating: 8 },
      { title: 'Knocked Up', rating: 8 },
    ],
    negatives: [{ title: 'Saw', rating: 1 }],
  },
  {
    id: 'movie-crime',
    label: 'Movie Crime',
    mediaKind: 'movie',
    primaryGenre: 'crime',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Zodiac', rating: 10 },
      { title: 'The Departed', rating: 10 },
      { title: 'No Country for Old Men', rating: 9 },
      { title: 'Heat', rating: 9 },
      { title: 'Prisoners', rating: 9 },
    ],
    negatives: [{ title: 'The Hangover', rating: 2 }],
  },
  {
    id: 'movie-war',
    label: 'Movie War',
    mediaKind: 'movie',
    primaryGenre: 'war',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Dunkirk', rating: 10 },
      { title: '1917', rating: 10 },
      { title: 'Saving Private Ryan', rating: 9 },
      { title: 'Full Metal Jacket', rating: 9 },
      { title: 'Platoon', rating: 8 },
    ],
    negatives: [{ title: 'The Hangover', rating: 2 }],
  },
  {
    id: 'movie-western',
    label: 'Movie Western',
    mediaKind: 'movie',
    primaryGenre: 'western',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Unforgiven', rating: 10 },
      { title: 'Tombstone', rating: 9 },
      { title: 'Hell or High Water', rating: 9 },
      { title: 'The Assassination of Jesse James by the Coward Robert Ford', rating: 8 },
      { title: 'True Grit', rating: 8 },
    ],
    negatives: [{ title: 'The Notebook', rating: 2 }],
  },
  {
    id: 'movie-documentary',
    label: 'Movie Documentary',
    mediaKind: 'movie',
    primaryGenre: 'documentary',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Free Solo', rating: 10 },
      { title: "Won't You Be My Neighbor?", rating: 9 },
      { title: '13th', rating: 9 },
      { title: 'Man on Wire', rating: 8 },
      { title: 'The Act of Killing', rating: 8 },
    ],
    negatives: [{ title: 'The Hangover', rating: 2 }],
  },
  {
    id: 'movie-adventure',
    label: 'Movie Adventure',
    mediaKind: 'movie',
    primaryGenre: 'adventure',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Raiders of the Lost Ark', rating: 10 },
      { title: 'Indiana Jones and the Last Crusade', rating: 9 },
      { title: 'The Revenant', rating: 9 },
      { title: 'Jurassic Park', rating: 9 },
      { title: 'The Goonies', rating: 8 },
    ],
    negatives: [{ title: 'The Notebook', rating: 2 }],
  },
  {
    id: 'movie-mystery',
    label: 'Movie Mystery',
    mediaKind: 'movie',
    primaryGenre: 'mystery',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Knives Out', rating: 10 },
      { title: 'Gone Girl', rating: 9 },
      { title: 'Prisoners', rating: 9 },
      { title: 'Shutter Island', rating: 8 },
      { title: 'The Girl with the Dragon Tattoo', rating: 8 },
    ],
    negatives: [{ title: 'The Hangover', rating: 2 }],
  },
  {
    id: 'movie-history',
    label: 'Movie History',
    mediaKind: 'movie',
    primaryGenre: 'history',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Schindler\'s List', rating: 10 },
      { title: 'The King\'s Speech', rating: 9 },
      { title: 'Apollo 13', rating: 9 },
      { title: 'Lincoln', rating: 8 },
      { title: '12 Years a Slave', rating: 9 },
    ],
    negatives: [{ title: 'The Hangover', rating: 2 }],
  },
  {
    id: 'movie-anime',
    label: 'Movie Anime',
    mediaKind: 'movie',
    primaryGenre: 'anime',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Spirited Away', rating: 10 },
      { title: 'Your Name', rating: 10 },
      { title: 'Princess Mononoke', rating: 9 },
      { title: 'Akira', rating: 9 },
      { title: 'Grave of the Fireflies', rating: 9 },
    ],
    negatives: [{ title: 'Saw', rating: 1 }],
  },
  {
    id: 'movie-animation',
    label: 'Movie Animation',
    mediaKind: 'movie',
    primaryGenre: 'animation',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Toy Story', rating: 10 },
      { title: 'Inside Out', rating: 10 },
      { title: 'Spider-Man: Into the Spider-Verse', rating: 10 },
      { title: 'Up', rating: 9 },
      { title: 'The Incredibles', rating: 9 },
    ],
    negatives: [{ title: 'Saw', rating: 1 }],
  },
  {
    id: 'tv-fantasy',
    label: 'TV Fantasy',
    mediaKind: 'show',
    primaryGenre: 'fantasy',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Game of Thrones', rating: 10 },
      { title: 'House of the Dragon', rating: 9 },
      { title: 'The Witcher', rating: 9 },
      { title: 'The Lord of the Rings: The Rings of Power', rating: 8 },
      { title: 'Shadow and Bone', rating: 8 },
    ],
    negatives: [{ title: 'The Office', rating: 2 }],
  },
  {
    id: 'tv-scifi',
    label: 'TV Sci-Fi',
    mediaKind: 'show',
    primaryGenre: 'sciencefiction',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'The Expanse', rating: 10 },
      { title: 'Dark', rating: 10 },
      { title: 'Westworld', rating: 9 },
      { title: 'Battlestar Galactica', rating: 9 },
      { title: 'Stranger Things', rating: 8 },
    ],
    negatives: [{ title: 'The Office', rating: 2 }],
  },
  {
    id: 'tv-horror',
    label: 'TV Horror',
    mediaKind: 'show',
    primaryGenre: 'horror',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Stranger Things', rating: 10 },
      { title: 'The Walking Dead', rating: 9 },
      { title: 'Midnight Mass', rating: 9 },
      { title: 'The Haunting of Hill House', rating: 9 },
      { title: 'American Horror Story', rating: 7 },
    ],
    negatives: [{ title: 'The Office', rating: 2 }],
  },
  {
    id: 'tv-romance',
    label: 'TV Romance',
    mediaKind: 'show',
    primaryGenre: 'romance',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Bridgerton', rating: 10 },
      { title: 'Outlander', rating: 9 },
      { title: 'Normal People', rating: 9 },
      { title: 'Emily in Paris', rating: 7 },
      { title: 'Jane the Virgin', rating: 8 },
    ],
    negatives: [{ title: 'The Wire', rating: 2 }],
  },
  {
    id: 'tv-drama',
    label: 'TV Drama',
    mediaKind: 'show',
    primaryGenre: 'drama',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Succession', rating: 10 },
      { title: 'The Crown', rating: 9 },
      { title: 'The Bear', rating: 9 },
      { title: 'Mad Men', rating: 9 },
      { title: 'This Is Us', rating: 8 },
    ],
    negatives: [{ title: 'The Walking Dead', rating: 2 }],
  },
  {
    id: 'tv-family',
    label: 'TV Family',
    mediaKind: 'show',
    primaryGenre: 'family',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Bluey', rating: 10 },
      { title: 'Avatar: The Last Airbender', rating: 10 },
      { title: 'Gravity Falls', rating: 9 },
      { title: 'The Mandalorian', rating: 8 },
      { title: 'Phineas and Ferb', rating: 8 },
    ],
    negatives: [{ title: 'The Walking Dead', rating: 2 }],
  },
  {
    id: 'tv-anime',
    label: 'TV Anime',
    mediaKind: 'show',
    primaryGenre: 'anime',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Attack on Titan', rating: 10 },
      { title: 'Fullmetal Alchemist: Brotherhood', rating: 10 },
      { title: 'Demon Slayer: Kimetsu no Yaiba', rating: 9 },
      { title: 'Death Note', rating: 9 },
      { title: 'Cowboy Bebop', rating: 9 },
    ],
    negatives: [{ title: 'The Office', rating: 2 }],
  },
  {
    id: 'tv-animation',
    label: 'TV Adult Animation',
    mediaKind: 'show',
    primaryGenre: 'animation',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'BoJack Horseman', rating: 10 },
      { title: 'Rick and Morty', rating: 9 },
      { title: 'Arcane', rating: 9 },
      { title: 'Archer', rating: 8 },
      { title: 'Avatar: The Last Airbender', rating: 8 },
    ],
    negatives: [{ title: 'The Wire', rating: 2 }],
  },
  {
    id: 'tv-western',
    label: 'TV Western',
    mediaKind: 'show',
    primaryGenre: 'western',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Yellowstone', rating: 10 },
      { title: '1883', rating: 9 },
      { title: 'Justified', rating: 9 },
      { title: 'Deadwood', rating: 9 },
      { title: 'Longmire', rating: 8 },
    ],
    negatives: [{ title: 'The Office', rating: 2 }],
  },
  {
    id: 'tv-war',
    label: 'TV War / History',
    mediaKind: 'show',
    primaryGenre: 'war',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Band of Brothers', rating: 10 },
      { title: 'The Pacific', rating: 9 },
      { title: 'Vikings', rating: 9 },
      { title: 'The Last Kingdom', rating: 9 },
      { title: 'Generation Kill', rating: 8 },
    ],
    negatives: [{ title: 'The Office', rating: 2 }],
  },
  {
    id: 'tv-history',
    label: 'TV History / Period',
    mediaKind: 'show',
    primaryGenre: 'history',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'The Crown', rating: 10 },
      { title: 'Chernobyl', rating: 10 },
      { title: 'John Adams', rating: 8 },
      { title: 'The Tudors', rating: 8 },
      { title: 'Rome', rating: 8 },
    ],
    negatives: [{ title: 'The Office', rating: 2 }],
  },
  {
    id: 'tv-mystery',
    label: 'TV Mystery',
    mediaKind: 'show',
    primaryGenre: 'mystery',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'True Detective', rating: 10 },
      { title: 'Mindhunter', rating: 10 },
      { title: 'Sherlock', rating: 9 },
      { title: 'Only Murders in the Building', rating: 8 },
      { title: 'Broadchurch', rating: 8 },
    ],
    negatives: [{ title: 'Emily in Paris', rating: 2 }],
  },
  {
    id: 'tv-thriller',
    label: 'TV Thriller',
    mediaKind: 'show',
    primaryGenre: 'thriller',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Mindhunter', rating: 10 },
      { title: 'Ozark', rating: 9 },
      { title: 'The Night Of', rating: 9 },
      { title: 'Bodyguard', rating: 8 },
      { title: 'The Night Manager', rating: 8 },
    ],
    negatives: [{ title: 'The Office', rating: 2 }],
  },
  {
    id: 'tv-action',
    label: 'TV Action',
    mediaKind: 'show',
    primaryGenre: 'action',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Reacher', rating: 10 },
      { title: 'Jack Ryan', rating: 9 },
      { title: '24', rating: 9 },
      { title: 'The Mandalorian', rating: 8 },
      { title: 'The Boys', rating: 8 },
    ],
    negatives: [{ title: 'Emily in Paris', rating: 2 }],
  },
  {
    id: 'tv-adventure',
    label: 'TV Adventure',
    mediaKind: 'show',
    primaryGenre: 'adventure',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'The Mandalorian', rating: 10 },
      { title: 'Lost', rating: 9 },
      { title: 'One Piece', rating: 9 },
      { title: 'His Dark Materials', rating: 8 },
      { title: 'The Witcher', rating: 8 },
    ],
    negatives: [{ title: 'The Office', rating: 2 }],
  },
  {
    id: 'tv-documentary',
    label: 'TV Documentary',
    mediaKind: 'show',
    primaryGenre: 'documentary',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Making a Murderer', rating: 10 },
      { title: 'The Last Dance', rating: 10 },
      { title: 'Tiger King', rating: 8 },
      { title: 'Our Planet', rating: 9 },
      { title: 'The Vow', rating: 8 },
    ],
    negatives: [{ title: 'The Office', rating: 2 }],
  },
  {
    id: 'tv-reality',
    label: 'TV Reality',
    mediaKind: 'show',
    primaryGenre: 'reality',
    source: 'cross-genre-inspired',
    seeds: [
      { title: 'Survivor', rating: 10 },
      { title: 'The Great British Bake Off', rating: 9 },
      { title: "RuPaul's Drag Race", rating: 9 },
      { title: 'The Bachelor', rating: 7 },
      { title: 'Top Chef', rating: 8 },
    ],
    negatives: [{ title: 'The Wire', rating: 2 }],
  },
];

const ALL_PROFILES = [...DEV_PROFILES, ...CROSS_PROFILES];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureCacheDir() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function cacheKey(method, apiPath, query) {
  const q = Object.keys(query || {}).sort()
    .map((k) => `${k}=${query[k]}`)
    .join('&');
  return `${method}:${apiPath}?${q}`.replace(/[^\w\-.=?:/]+/g, '_');
}

function readDiskCache(key) {
  const file = path.join(CACHE_DIR, `${Buffer.from(key).toString('base64url')}.json`);
  if (!fs.existsSync(file)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeDiskCache(key, value) {
  const file = path.join(CACHE_DIR, `${Buffer.from(key).toString('base64url')}.json`);
  fs.writeFileSync(file, JSON.stringify(value));
}

function createTraktClient(clientId) {
  const memory = new Map();
  let lastRequestAt = 0;
  let networkCalls = 0;
  let cacheHits = 0;

  async function traktGet(apiPath, query = {}) {
    const key = cacheKey('GET', apiPath, query);
    if (memory.has(key)) {
      cacheHits += 1;
      return memory.get(key);
    }
    const disk = readDiskCache(key);
    if (disk) {
      cacheHits += 1;
      memory.set(key, disk);
      return disk;
    }
    const params = Object.entries(query)
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&');
    const url = `https://api.trakt.tv${apiPath}${params ? `?${params}` : ''}`;
    const wait = REQUEST_GAP_MS - (Date.now() - lastRequestAt);
    if (wait > 0) {
      await sleep(wait);
    }
    lastRequestAt = Date.now();
    networkCalls += 1;
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'trakt-api-version': '2',
        'trakt-api-key': clientId,
        'User-Agent': 'Seenzo/1.0.0-real-dataset-export',
      },
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Trakt ${response.status} ${apiPath}: ${text.slice(0, 180)}`);
    }
    const data = text ? JSON.parse(text) : null;
    memory.set(key, data);
    writeDiskCache(key, data);
    return data;
  }

  return {
    traktGet,
    stats: () => ({ networkCalls, cacheHits }),
  };
}

function normalizeSubgenres(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set();
  const out = [];
  value.forEach((entry) => {
    let raw = entry;
    if (entry && typeof entry === 'object') {
      raw = entry.slug || entry.name || null;
    }
    const key = String(raw || '').trim().toLowerCase();
    if (!key || seen.has(key)) {
      return;
    }
    seen.add(key);
    out.push(key);
  });
  return out;
}

function toAppMovie(payload) {
  const traktId = payload?.ids?.trakt;
  if (!traktId || !payload?.title) {
    return null;
  }
  return {
    id: `trakt-movie-${traktId}`,
    traktId: String(traktId),
    title: payload.title,
    year: payload.year ?? null,
    overview: payload.overview || '',
    genres: Array.isArray(payload.genres) ? payload.genres.slice() : [],
    subgenres: normalizeSubgenres(payload.subgenres),
    communityRating: typeof payload.rating === 'number' ? payload.rating : null,
    communityVotes: typeof payload.votes === 'number' ? payload.votes : null,
  };
}

function toAppShow(payload) {
  const traktId = payload?.ids?.trakt;
  if (!traktId || !payload?.title) {
    return null;
  }
  return {
    id: `trakt-show-${traktId}`,
    traktId: String(traktId),
    title: payload.title,
    year: payload.year ?? null,
    overview: payload.overview || '',
    genres: Array.isArray(payload.genres) ? payload.genres.slice() : [],
    subgenres: normalizeSubgenres(payload.subgenres),
    communityRating: typeof payload.rating === 'number' ? payload.rating : null,
    communityVotes: typeof payload.votes === 'number' ? payload.votes : null,
  };
}

function movieFromEntry(entry) {
  if (entry?.movie) {
    return toAppMovie(entry.movie);
  }
  return toAppMovie(entry);
}

function showFromEntry(entry) {
  if (entry?.show) {
    return toAppShow(entry.show);
  }
  return toAppShow(entry);
}

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function resolveSeed(client, mediaKind, title) {
  const type = mediaKind === 'show' ? 'show' : 'movie';
  const data = await client.traktGet(`/search/${type}`, {
    query: title,
    page: 1,
    limit: PAGE_LIMIT,
    extended: 'full',
  });
  const items = (Array.isArray(data) ? data : [])
    .map((entry) => (type === 'show' ? showFromEntry(entry) : movieFromEntry(entry)))
    .filter(Boolean);
  if (!items.length) {
    return null;
  }
  const want = normalizeTitle(title);
  const exact = items.find((item) => normalizeTitle(item.title) === want);
  if (exact) {
    return exact;
  }
  const starts = items.find((item) => normalizeTitle(item.title).startsWith(want));
  return starts || items[0];
}

function mergeUnique(pages) {
  const byId = new Map();
  const relatedNeighborIds = new Set();
  pages.forEach((page) => {
    const source = page.source || 'unknown';
    (page.items || []).forEach((item) => {
      if (!item?.id) {
        return;
      }
      if (source === 'related') {
        relatedNeighborIds.add(item.id);
      }
      const existing = byId.get(item.id);
      if (!existing) {
        byId.set(item.id, {
          ...item,
          discoverSources: [source],
        });
        return;
      }
      const sources = new Set(existing.discoverSources || []);
      sources.add(source);
      const genres = [...new Set([...(existing.genres || []), ...(item.genres || [])])];
      const subgenres = [...new Set([...(existing.subgenres || []), ...(item.subgenres || [])])];
      byId.set(item.id, {
        ...existing,
        ...item,
        genres,
        subgenres,
        overview: existing.overview || item.overview || '',
        discoverSources: [...sources],
      });
    });
  });
  const items = [...byId.values()];
  items.relatedNeighborIds = [...relatedNeighborIds];
  return items;
}

async function fetchListPage(client, mediaKind, kind, page, extraQuery = {}) {
  const isShow = mediaKind === 'show';
  let apiPath;
  if (kind === 'trending') {
    apiPath = isShow ? '/shows/trending' : '/movies/trending';
  } else if (kind === 'related') {
    apiPath = isShow
      ? `/shows/${encodeURIComponent(extraQuery.traktId)}/related`
      : `/movies/${encodeURIComponent(extraQuery.traktId)}/related`;
  } else if (kind === 'popular' || kind === 'genre') {
    apiPath = isShow ? '/shows/popular' : '/movies/popular';
  } else {
    throw new Error(`unknown list kind ${kind}`);
  }
  const query = {
    page,
    limit: kind === 'related' ? RELATED_PAGE_LIMIT : PAGE_LIMIT,
    extended: 'full',
  };
  if (kind === 'genre' && extraQuery.genre) {
    query.genres = extraQuery.genre;
  }
  const data = await client.traktGet(apiPath, query);
  const map = isShow ? showFromEntry : movieFromEntry;
  const items = (Array.isArray(data) ? data : []).map(map).filter(Boolean);
  return {
    items,
    source: kind === 'genre'
      ? `genre:${extraQuery.genre}`
      : (kind === 'related' ? 'related' : kind),
    seedId: extraQuery.seedId || null,
    genreSlug: extraQuery.genre || null,
  };
}

async function fetchPool(client, mediaKind, profile) {
  const pages = [];
  for (let page = 1; page <= TRENDING_PAGES; page += 1) {
    pages.push(await fetchListPage(client, mediaKind, 'trending', page));
  }
  for (let page = 1; page <= POPULAR_PAGES; page += 1) {
    pages.push(await fetchListPage(client, mediaKind, 'popular', page));
  }
  const genreSlugs = api.preferenceGenrePoolSlugs(profile);
  for (const slug of genreSlugs) {
    const genre = api.genreApiSlug(slug) || slug;
    pages.push(await fetchListPage(client, mediaKind, 'genre', 1, { genre }));
  }
  const relatedLimit = api.relatedSeedLimitForProfile(profile);
  const relatedSeeds = (profile.topRatedSeeds || []).slice(0, relatedLimit);
  for (const seed of relatedSeeds) {
    if (!seed?.traktId) {
      continue;
    }
    const page = await fetchListPage(client, mediaKind, 'related', 1, {
      traktId: seed.traktId,
      seedId: seed.id,
    });
    pages.push(page);
    api.rememberRelatedNeighbors(
      mediaKind,
      seed.traktId,
      (page.items || []).map((item) => item.id)
    );
  }
  return {
    pool: mergeUnique(pages),
    genreSlugs,
    relatedSeedIds: relatedSeeds.map((seed) => seed.id),
    pageSummaries: pages.map((page) => ({
      source: page.source,
      seedId: page.seedId,
      genreSlug: page.genreSlug,
      count: (page.items || []).length,
    })),
  };
}

function buildSimulatedState(mediaKind, ratedMedia) {
  if (mediaKind === 'show') {
    const shows = {};
    const showRatings = {};
    ratedMedia.forEach(({ media, rating }) => {
      shows[media.id] = {
        watched: true,
        saved: false,
        rating,
        watchedEpisodeIds: [],
      };
      showRatings[media.id] = rating;
    });
    return { shows, showRatings, movies: {} };
  }
  const movies = {};
  ratedMedia.forEach(({ media, rating }) => {
    movies[media.id] = { watched: true, saved: false, rating };
  });
  return { movies, shows: {}, showRatings: {} };
}

function finiteOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function serializeBreakdown(breakdown) {
  if (!breakdown) {
    return null;
  }
  const pref = breakdown.preferenceParts || {};
  const sim = breakdown.similarityParts || {};
  const sem = breakdown.semanticParts || {};
  return {
    total: finiteOrNull(breakdown.total),
    preference: finiteOrNull(breakdown.preference),
    similarity: finiteOrNull(breakdown.similarity),
    semantic: finiteOrNull(breakdown.semantic),
    preferenceParts: {
      positiveBlend: finiteOrNull(pref.positiveBlend),
      pairContribution: finiteOrNull(pref.pairContribution),
      bestPairKey: pref.bestPairKey || null,
      subgenreContribution: finiteOrNull(pref.subgenreContribution),
      bestSubgenre: pref.bestSubgenre || null,
      clusterContribution: finiteOrNull(pref.clusterContribution),
      coverageContribution: finiteOrNull(pref.coverageContribution),
      broadOnlyPenalty: finiteOrNull(pref.broadOnlyPenalty),
      focusFactor: finiteOrNull(pref.focusFactor),
      evidenceFactor: finiteOrNull(pref.evidenceFactor),
      multiFacetFactor: finiteOrNull(pref.multiFacetFactor),
    },
    similarityParts: {
      delta: finiteOrNull(sim.delta),
      raw: finiteOrNull(sim.raw),
      capped: Boolean(sim.capped),
      cap: finiteOrNull(sim.cap),
      bestPositive: finiteOrNull(sim.bestPositive),
      bestNegative: finiteOrNull(sim.bestNegative),
      related: finiteOrNull(sim.related),
      relatedContribution: finiteOrNull(sim.relatedContribution),
      negativeContribution: finiteOrNull(sim.negativeContribution),
      bestSeedId: sim.bestSeedId || null,
      parts: sim.parts
        ? {
          genre: finiteOrNull(sim.parts.genre),
          pair: finiteOrNull(sim.parts.pair),
          subgenre: finiteOrNull(sim.parts.subgenre),
          overview: finiteOrNull(sim.parts.overview),
          related: finiteOrNull(sim.parts.related),
          evidenceFactor: finiteOrNull(sim.parts.evidenceFactor),
          usedSubgenreBlend: Boolean(sim.parts.usedSubgenreBlend),
        }
        : null,
    },
    semanticParts: {
      delta: finiteOrNull(sem.delta),
      raw: finiteOrNull(sem.raw),
    },
  };
}

function genreNorm(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

async function runProfile(client, profileDef) {
  const mediaKind = profileDef.mediaKind === 'show' ? 'show' : 'movie';
  const catalog = {};
  const ratedMedia = [];
  const unresolved = [];
  const seedRecords = [];
  const allSeeds = [
    ...(profileDef.seeds || []).map((seed) => ({ ...seed, role: 'positive' })),
    ...(profileDef.negatives || []).map((seed) => ({ ...seed, role: 'negative' })),
  ];
  for (const seed of allSeeds) {
    const media = await resolveSeed(client, mediaKind, seed.title);
    if (!media?.id || !(media.genres || []).length) {
      unresolved.push({ title: seed.title, role: seed.role, reason: media ? 'missing_genres' : 'unresolved' });
      seedRecords.push({
        role: seed.role,
        requestedTitle: seed.title,
        rating: seed.rating,
        resolved: false,
      });
      continue;
    }
    catalog[media.id] = media;
    ratedMedia.push({
      media,
      rating: seed.rating,
      role: seed.role,
      title: media.title,
    });
    seedRecords.push({
      role: seed.role,
      requestedTitle: seed.title,
      rating: seed.rating,
      resolved: true,
      id: media.id,
      title: media.title,
      year: media.year,
      genres: media.genres || [],
      subgenres: media.subgenres || [],
      overview: media.overview || '',
    });
  }

  const positives = ratedMedia.filter((row) => row.rating >= 7);
  if (positives.length < 3) {
    return {
      id: profileDef.id,
      label: profileDef.label,
      mediaKind,
      primaryGenre: profileDef.primaryGenre,
      source: profileDef.source,
      ready: false,
      error: `insufficient_resolved_seeds (${positives.length}/3)`,
      unresolved,
      seeds: seedRecords,
      candidates: [],
      poolSize: 0,
      rankedTotal: 0,
    };
  }

  const state = buildSimulatedState(mediaKind, ratedMedia);
  const preferenceProfile = api.buildPreferenceProfile(state, {
    mediaKind,
    resolveMovie: mediaKind === 'movie' ? (id) => catalog[id] || null : undefined,
    resolveShow: mediaKind === 'show' ? (id) => catalog[id] || null : undefined,
  });
  if (!preferenceProfile.ready) {
    return {
      id: profileDef.id,
      label: profileDef.label,
      mediaKind,
      primaryGenre: profileDef.primaryGenre,
      source: profileDef.source,
      ready: false,
      error: preferenceProfile.reason || 'profile_not_ready',
      unresolved,
      seeds: seedRecords,
      candidates: [],
      poolSize: 0,
      rankedTotal: 0,
    };
  }

  const { pool, genreSlugs, relatedSeedIds, pageSummaries } = await fetchPool(
    client,
    mediaKind,
    preferenceProfile
  );
  const recommendations = api.buildDiscoverRecommendations(pool, {
    profile: preferenceProfile,
    mediaKind,
    moviesState: state.movies,
    showsState: state.shows,
    showRatings: state.showRatings,
    resolveShow: mediaKind === 'show' ? (id) => catalog[id] || null : undefined,
    limit: Math.min(CANDIDATE_LIMIT, api.DISCOVER_RECOMMEND_SEE_ALL_LIMIT),
  });

  const relatedSet = new Set(
    recommendations.relatedNeighborIds
      || pool.relatedNeighborIds
      || []
  );

  const candidates = (recommendations.items || []).slice(0, CANDIDATE_LIMIT).map((row, index) => {
    const breakdown = row.breakdown || null;
    return {
      rank: index + 1,
      id: row.id,
      title: row.media?.title || null,
      year: row.media?.year ?? null,
      overview: row.media?.overview || '',
      genres: Array.isArray(row.media?.genres) ? row.media.genres : [],
      subgenres: Array.isArray(row.media?.subgenres) ? row.media.subgenres : [],
      discoverSources: Array.isArray(row.discoverSources) ? row.discoverSources : [],
      relatedNeighbor: relatedSet.has(row.id),
      score: finiteOrNull(row.score),
      matchPercent: row.matchPercent ?? null,
      matchAvailable: Boolean(row.match?.available),
      breakdown: serializeBreakdown(breakdown),
    };
  });

  const primary = genreNorm(profileDef.primaryGenre);
  const candidatesWithPrimary = candidates.filter((c) => (
    (c.genres || []).some((g) => genreNorm(g) === primary)
  )).length;

  return {
    id: profileDef.id,
    label: profileDef.label,
    mediaKind,
    primaryGenre: profileDef.primaryGenre,
    source: profileDef.source,
    blurb: profileDef.blurb || null,
    ready: true,
    engineVersion: preferenceProfile.engineVersion,
    softBroadDominates: Boolean(preferenceProfile.softBroadDominates),
    genrePoolSlugs: genreSlugs,
    relatedSeedIds,
    pageSummaries,
    unresolved,
    seeds: seedRecords,
    poolSize: Array.isArray(pool) ? pool.length : 0,
    rankedTotal: recommendations.total || 0,
    exportedCandidateCount: candidates.length,
    candidatesWithPrimaryGenre: candidatesWithPrimary,
    candidates,
  };
}

function buildCoverage(profiles) {
  const coverage = { movie: {}, show: {} };
  TARGET_GENRES.forEach((genre) => {
    coverage.movie[genre] = 'COVERAGE_GAP';
    coverage.show[genre] = 'COVERAGE_GAP';
  });
  profiles.forEach((profile) => {
    if (!profile.ready) {
      return;
    }
    const kind = profile.mediaKind === 'show' ? 'show' : 'movie';
    const primary = genreNorm(profile.primaryGenre);
    if (!primary || primary === 'mixed') {
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(coverage[kind], primary)) {
      coverage[kind][primary] = 'COVERAGE_GAP';
    }
    if (profile.exportedCandidateCount > 0 && profile.candidatesWithPrimaryGenre > 0) {
      coverage[kind][primary] = 'ok';
    } else if (profile.exportedCandidateCount > 0) {
      coverage[kind][primary] = 'COVERAGE_GAP';
    }
  });
  return coverage;
}

async function main() {
  loadEnvLocal();
  ensureCacheDir();
  const clientId = String(process.env.EXPO_PUBLIC_TRAKT_CLIENT_ID || '').trim();
  if (!clientId || clientId === 'PASTE_YOUR_CLIENT_ID_HERE') {
    throw new Error('Missing EXPO_PUBLIC_TRAKT_CLIENT_ID in .env.local');
  }
  const client = createTraktClient(clientId);
  const started = Date.now();
  const profiles = [];
  for (let i = 0; i < ALL_PROFILES.length; i += 1) {
    const def = ALL_PROFILES[i];
    process.stdout.write(`[${i + 1}/${ALL_PROFILES.length}] ${def.id}...\n`);
    try {
      const result = await runProfile(client, def);
      profiles.push(result);
      process.stdout.write(
        `  -> ready=${result.ready} pool=${result.poolSize} candidates=${result.exportedCandidateCount || 0}\n`
      );
    } catch (err) {
      profiles.push({
        id: def.id,
        label: def.label,
        mediaKind: def.mediaKind,
        primaryGenre: def.primaryGenre,
        source: def.source,
        ready: false,
        error: String(err.message || err),
        seeds: [],
        candidates: [],
        poolSize: 0,
        rankedTotal: 0,
        exportedCandidateCount: 0,
      });
      process.stdout.write(`  -> ERROR ${err.message || err}\n`);
    }
  }

  const coverage = buildCoverage(profiles);
  const coverageGaps = [];
  Object.keys(coverage).forEach((kind) => {
    Object.keys(coverage[kind]).forEach((genre) => {
      if (coverage[kind][genre] === 'COVERAGE_GAP') {
        coverageGaps.push(`${kind}:${genre}`);
      }
    });
  });

  const totalCandidates = profiles.reduce(
    (sum, profile) => sum + (profile.exportedCandidateCount || 0),
    0
  );

  const payload = {
    meta: {
      exportedAt: new Date().toISOString(),
      engineVersion: api.PREFERENCE_ENGINE_VERSION,
      outputPath: OUT_PATH,
      profileCount: profiles.length,
      readyProfileCount: profiles.filter((p) => p.ready).length,
      totalExportedCandidates: totalCandidates,
      candidateLimitPerProfile: CANDIDATE_LIMIT,
      poolConfig: {
        trendingPages: TRENDING_PAGES,
        popularPages: POPULAR_PAGES,
        pageLimit: PAGE_LIMIT,
        relatedPageLimit: RELATED_PAGE_LIMIT,
      },
      notes: [
        'Synthetic simulated ratings from named test seeds only — no real user account, watchlist, tokens, or identity.',
        'Candidates come from production-equivalent Trakt retrieval + buildDiscoverRecommendations ranking.',
        'No relevance labels invented. Missing fields left null/empty. Score breakdown is raw engine output.',
      ],
      traktStats: client.stats(),
      elapsedMs: Date.now() - started,
    },
    targetGenres: TARGET_GENRES,
    coverage,
    coverageGaps,
    profiles,
  };

  fs.writeFileSync(OUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  process.stdout.write(`\nWrote ${OUT_PATH}\n`);
  process.stdout.write(`Profiles: ${payload.meta.profileCount} (ready ${payload.meta.readyProfileCount})\n`);
  process.stdout.write(`Candidates: ${totalCandidates}\n`);
  process.stdout.write(`Coverage gaps: ${coverageGaps.join(', ') || 'none'}\n`);
  process.stdout.write(`Trakt network/cache: ${JSON.stringify(client.stats())}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
