/**
 * In-memory Recommendation Test profiles (DEV only).
 * Seeds resolve via live Trakt search — not persisted, not written to Supabase/tracking.
 */

export const RECOMMENDATION_TEST_PROFILES = [
  {
    id: 'tv-comedy',
    label: 'TV Comedy',
    mediaKind: 'show',
    blurb: 'Sitcom / character comedy',
    seeds: [
      { title: 'Brooklyn Nine-Nine', rating: 10 },
      { title: 'The Office', rating: 10 },
      { title: 'Parks and Recreation', rating: 9 },
      { title: "It's Always Sunny in Philadelphia", rating: 9 },
      { title: 'Abbott Elementary', rating: 10 },
      { title: 'Community', rating: 9 },
    ],
    negatives: [
      { title: 'The Walking Dead', rating: 2 },
    ],
  },
  {
    id: 'movie-action',
    label: 'Movie Action',
    mediaKind: 'movie',
    blurb: 'Dense action / set-piece spectacle',
    seeds: [
      { title: 'John Wick', rating: 10 },
      { title: 'Mad Max: Fury Road', rating: 10 },
      { title: 'The Raid: Redemption', rating: 9 },
      { title: 'Extraction', rating: 9 },
      { title: 'Mission: Impossible - Fallout', rating: 10 },
      { title: 'Nobody', rating: 9 },
    ],
    negatives: [
      { title: 'The Notebook', rating: 2 },
    ],
  },
  {
    id: 'tv-crime',
    label: 'TV Crime',
    mediaKind: 'show',
    blurb: 'Long-form crime drama',
    seeds: [
      { title: 'The Wire', rating: 10 },
      { title: 'Breaking Bad', rating: 10 },
      { title: 'True Detective', rating: 9 },
      { title: 'Mindhunter', rating: 10 },
      { title: 'Narcos', rating: 9 },
      { title: 'Ozark', rating: 9 },
    ],
    negatives: [
      { title: 'Emily in Paris', rating: 2 },
    ],
  },
  {
    id: 'movie-scifi',
    label: 'Movie Sci-Fi',
    mediaKind: 'movie',
    blurb: 'Psychological / cerebral science fiction',
    seeds: [
      { title: 'Arrival', rating: 10 },
      { title: 'Ex Machina', rating: 10 },
      { title: 'Moon', rating: 9 },
      { title: 'Primer', rating: 9 },
      { title: 'Annihilation', rating: 9 },
      { title: 'Under the Skin', rating: 8 },
    ],
    negatives: [
      { title: 'Transformers', rating: 2 },
    ],
  },
  {
    id: 'family-animation',
    label: 'Family / Animation',
    mediaKind: 'movie',
    blurb: 'Family adventure & animation',
    seeds: [
      { title: 'Finding Nemo', rating: 10 },
      { title: 'Coco', rating: 10 },
      { title: 'Spirited Away', rating: 10 },
      { title: 'Paddington 2', rating: 9 },
      { title: 'How to Train Your Dragon', rating: 9 },
      { title: 'Encanto', rating: 9 },
    ],
    negatives: [
      { title: 'Saw', rating: 1 },
    ],
  },
  {
    id: 'mixed',
    label: 'Mixed',
    mediaKind: 'movie',
    blurb: 'Crime + fantasy + cerebral sci-fi',
    seeds: [
      { title: 'The Dark Knight', rating: 10 },
      { title: 'Zodiac', rating: 9 },
      { title: 'The Lord of the Rings: The Fellowship of the Ring', rating: 10 },
      { title: 'Pan\'s Labyrinth', rating: 9 },
      { title: 'Arrival', rating: 10 },
      { title: 'Ex Machina', rating: 9 },
    ],
    negatives: [
      { title: 'The Hangover', rating: 2 },
    ],
  },
];

export function getRecommendationTestProfile(id) {
  return RECOMMENDATION_TEST_PROFILES.find((row) => row.id === id) || null;
}
