/**
 * Ranking-only, offline leave-one-positive-out audit over the user-exported
 * Trakt candidate data. No invented relevance labels and no API/network calls.
 * The held-out positive is deliberately injected into its fixed candidate pool:
 * this measures ranking discrimination, NOT catalog retrieval/Recall@K.
 *
 * Dataset: C:\dev\seenzo-recommendation-real-dataset.json
 * Run: node scripts/check-hidden-positive-real-v49.cjs
 */
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const datasetPath = process.env.SEENZO_RECOMMENDATION_DATASET
  || path.join(root, '..', 'seenzo-recommendation-real-dataset.json');
if (!fs.existsSync(datasetPath)) {
  console.error(`Dataset not found: ${datasetPath}`);
  process.exitCode = 1;
} else {
  const sources = [
    'src/tracking/status.js',
    'src/tracking/itemSimilarity.js',
    'src/tracking/semanticRelevance.js',
    'src/tracking/preferenceProfile.js',
  ].map(relative => fs.readFileSync(path.join(root, relative), 'utf8')
    .replace(/^import .*$/gm, '').replace(/^export /gm, '')).join('\n');
  const { buildPreferenceProfile, rankCandidatesDetailed, WATCHLIST_SORT_FOR_YOU } =
    new Function(`${sources}\nreturn {buildPreferenceProfile,rankCandidatesDetailed,WATCHLIST_SORT_FOR_YOU}`)();
  const { profiles } = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
  let n = 0, hit5 = 0, hit10 = 0, reciprocal = 0;
  const mediaKinds = {};
  for (const test of profiles) {
    const candidates = (test.candidates || []).map(c => ({
      id: c.id, title: c.title, genres: c.genres || [],
      subgenres: c.subgenres || [], overview: c.overview || '',
      relatedNeighbor: Boolean(c.relatedNeighbor),
    }));
    const related = new Set(candidates.filter(c => c.relatedNeighbor).map(c => c.id));
    for (const hidden of (test.seeds || []).filter(s => s.resolved && s.role === 'positive')) {
      const lookup = {}, state = { movies: {}, shows: {} };
      for (const s of test.seeds) {
        if (!s.resolved || s.id === hidden.id) continue;
        lookup[s.id] = { id: s.id, title: s.title, genres: s.genres || [],
          subgenres: s.subgenres || [], overview: s.overview || '' };
        const rating = s.role === 'negative' ? 2 : s.rating;
        state.movies[s.id] = { watched: rating >= 7, saved: true, rating };
        state.shows[s.id] = { intent: rating >= 7 ? 'watching' : 'dropped',
          watchedEpisodeIds: [], rating };
      }
      const profile = buildPreferenceProfile(test.mediaKind === 'movie'
        ? { movies: state.movies } : { shows: state.shows }, {
        mediaKind: test.mediaKind, resolveMovie: id => lookup[id],
        resolveShow: id => lookup[id],
      });
      if (!profile.ready) continue;
      const hiddenCandidate = { id: hidden.id, title: hidden.title,
        genres: hidden.genres || [], subgenres: hidden.subgenres || [],
        overview: hidden.overview || '' };
      const ranked = rankCandidatesDetailed([...candidates, hiddenCandidate], {
        profile, mode: WATCHLIST_SORT_FOR_YOU,
        getId: c => c.id, getTitle: c => c.title, getMedia: c => c,
        relatedNeighborIds: related,
      });
      const index = ranked.findIndex(row => row.id === hidden.id);
      if (index < 0) throw new Error(`Missing injected positive: ${hidden.id}`);
      n += 1;
      hit5 += index < 5 ? 1 : 0;
      hit10 += index < 10 ? 1 : 0;
      reciprocal += 1 / (index + 1);
      const bucket = mediaKinds[test.mediaKind] ||= { count: 0, hit10: 0 };
      bucket.count += 1;
      bucket.hit10 += index < 10 ? 1 : 0;
    }
  }
  console.log(JSON.stringify({ profiles: profiles.length, injectedPositives: n,
    hit5, hit10, mrr: Number((reciprocal / (n || 1)).toFixed(5)), mediaKinds }, null, 2));
}
