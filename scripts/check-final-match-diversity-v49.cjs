/** Final Seenzo release guard: Match honesty + Discover coverage diversity (V4.9.2).
 * Pure/offline: never modifies Supabase or project data.
 * Presentation order may diverge from pure Match order when multi-interest
 * coverage seats a quality secondary family — row Match values stay untouched.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const sources = [
  'src/tracking/status.js',
  'src/tracking/itemSimilarity.js',
  'src/tracking/semanticRelevance.js',
  'src/tracking/preferenceProfile.js',
  'src/tracking/seenzoMatchScore.js',
  'src/data/labels.js',
  'src/tracking/watchlist.js',
  'src/tracking/discoverRecommendations.js',
].map((name) => fs.readFileSync(path.join(root, name), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '')).join('\n');
const api = new Function(`${sources}\nreturn {
  diversifyDiscoverRanking, DISCOVER_DIVERSITY_PROTECTED_TOP,
  DISCOVER_DIVERSITY_MAX_SCORE_GAP, DISCOVER_DIVERSITY_MATCH_SLACK,
  buildMatchScoreFromTotal, buildDiscoverRecommendations, buildPreferenceProfile,
  rankCandidatesDetailed, WATCHLIST_SORT_FOR_YOU, distinctiveTasteFamily
};`)();
let count = 0;
function check(label, actual) { assert(actual, label); count += 1; }
const mk = (id, score, genres, subgenres = ['revenge']) => ({
  id, score, media: { id, title: id, genres, subgenres },
  breakdown: { preference: 0.4, similarity: 0.2 },
});
const fixture = [
  ...Array.from({ length: 12 }, (_, i) => mk(`crime-${i}`, 2 - i * 0.02, ['crime', 'thriller'])),
  mk('horror-near', 1.845, ['horror', 'thriller'], ['supernatural-horror']),
  mk('horror-far', 1.3, ['horror', 'thriller'], ['supernatural-horror']),
];
const multiProfile = {
  ready: true, confidence: 'ratings', interestClusters: [{}, {}],
  genreAffinity: { crime: 0.9, horror: 0.9, thriller: 0.25 },
  genreCounts: { crime: 3, horror: 3, thriller: 2 },
};
const diversified = api.diversifyDiscoverRanking(fixture, multiProfile);
check('absolute best remains first', diversified[0].id === fixture[0].id);
check('protected top is 1', api.DISCOVER_DIVERSITY_PROTECTED_TOP === 1);
check('secondary positive family seated in rail', diversified.slice(0, 8).some((row) => row.id === 'horror-near'));
check('score unchanged on promoted row', diversified.find((row) => row.id === 'horror-near').score === 1.845);
check('no lost/duplicated records', new Set(diversified.map((x) => x.id)).size === fixture.length);
check('source not mutated', fixture[5].id === 'crime-5');
check('no forced diversity without distinct evidence', api.diversifyDiscoverRanking(fixture,
  { ...multiProfile, interestClusters: [{}] }).every((row, i) => row === fixture[i]));
check('no unexplained history-only diversity', api.diversifyDiscoverRanking(fixture,
  { ...multiProfile, confidence: 'history' }).every((row, i) => row === fixture[i]));
const withAlien = [
  ...Array.from({ length: 12 }, (_, i) => mk(`c-${i}`, 2 - i * 0.02, ['crime', 'thriller'])),
  mk('alien', 1.78, ['documentary'], ['nature']),
  mk('horror-near', 1.845, ['horror', 'thriller'], ['supernatural-horror']),
];
const alienDiv = api.diversifyDiscoverRanking(withAlien, multiProfile);
check('no unrelated genre promoted into rail', !alienDiv.slice(0, 8).some((row) => row.id === 'alien'));
check('horror still seated when quality exists', alienDiv.slice(0, 8).some((row) => row.id === 'horror-near'));
const weakOnly = [
  ...Array.from({ length: 12 }, (_, i) => mk(`c-${i}`, 2 - i * 0.02, ['crime', 'thriller'])),
  mk('horror-far', 1.4, ['horror'], ['supernatural-horror']),
];
check('no high-score jump for weak secondary', !api.diversifyDiscoverRanking(weakOnly, multiProfile)
  .slice(0, 8).some((row) => row.id === 'horror-far'));
check('Match gap allowance is multi-point', api.DISCOVER_DIVERSITY_MATCH_SLACK >= 8);
check('raw gap allows ~5–10 Match points', api.DISCOVER_DIVERSITY_MAX_SCORE_GAP >= 0.45);
const coldMatch = api.buildMatchScoreFromTotal(2, { profile: { ready: false }, media: { genres: ['crime'] } });
check('cold start still hidden', !coldMatch.available);
const one = api.buildMatchScoreFromTotal(1.8, { profile: multiProfile, media: fixture[5].media });
check('index numeric untouched', one.available && one.percent >= 1 && one.percent <= 99);
const badgeSource = fs.readFileSync(path.join(root, 'src/components/media/MatchFitLabel.js'), 'utf8');
check('badge uses 0–100 index', badgeSource.includes('{{score}}/100 Fit'));
check('compact poster index fits the badge', badgeSource.includes("defaultValue: '{{score}}/100'"));
check('no percentage badge copy', !badgeSource.includes("t('match.badge',"));
check('badge a11y explains not probability', badgeSource.includes('Not a probability.'));
const pageSource = fs.readFileSync(path.join(root, 'src/app/discover/recommendations.js'), 'utf8');
check('explanation visible to user', pageSource.includes('not a chance you will like a title'));

const datasetPath = process.env.SEENZO_RECOMMENDATION_DATASET
  || path.resolve(root, '..', 'seenzo-recommendation-real-dataset.json');
let stats = {
  profiles: 0, movedProfiles: 0, changedPositions: 0, promotedTitles: 0, top1Changed: 0,
  matchOrderDiverged: 0,
};
if (fs.existsSync(datasetPath)) {
  for (const test of JSON.parse(fs.readFileSync(datasetPath, 'utf8')).profiles || []) {
    const lookup = {};
    const state = { movies: {}, shows: {} };
    for (const s of test.seeds || []) {
      if (!s.resolved) continue;
      lookup[s.id] = { ...s, genres: s.genres || [], subgenres: s.subgenres || [] };
      const rating = s.role === 'negative' ? 2 : s.rating;
      state.movies[s.id] = { watched: rating >= 7, saved: true, rating };
      state.shows[s.id] = { intent: rating >= 7 ? 'watching' : 'dropped', watchedEpisodeIds: [], rating };
    }
    const profile = api.buildPreferenceProfile(test.mediaKind === 'movie'
      ? { movies: state.movies } : { shows: state.shows }, {
      mediaKind: test.mediaKind, resolveMovie: (id) => lookup[id], resolveShow: (id) => lookup[id],
    });
    if (!profile.ready) continue;
    const candidates = (test.candidates || []).map((c) => ({
      ...c, genres: c.genres || [], subgenres: c.subgenres || [], overview: c.overview || '',
    }));
    const related = new Set(candidates.filter((c) => c.relatedNeighbor).map((c) => c.id));
    const baseline = api.rankCandidatesDetailed(candidates, {
      profile, mode: api.WATCHLIST_SORT_FOR_YOU,
      getId: (c) => c.id, getTitle: (c) => c.title, getMedia: (c) => c,
      relatedNeighborIds: related,
    });
    const variant = api.diversifyDiscoverRanking(baseline, profile);
    check(`top1 unchanged ${test.id}`, variant[0]?.id === baseline[0]?.id);
    check(`same ids ${test.id}`, variant.length === baseline.length
      && variant.every((row) => baseline.some((b) => b.id === row.id)));
    let moved = 0;
    let matchDiverged = false;
    const originalPosition = new Map(baseline.map((row, i) => [row.id, i]));
    variant.forEach((row, i) => {
      if (baseline[i]?.id !== row.id) moved += 1;
      if (i === 0 && baseline[i]?.id !== row.id) stats.top1Changed += 1;
      if (i > 0 && i < 8 && originalPosition.get(row.id) > i) stats.promotedTitles += 1;
      const original = baseline.find((x) => x.id === row.id);
      check(`score identity ${test.id} ${i}`, row.score === original.score);
      const match = api.buildMatchScoreFromTotal(row.score, { profile, media: row.media }).percent;
      const baselineMatch = api.buildMatchScoreFromTotal(original.score, {
        profile, media: original.media,
      }).percent;
      check(`match identity ${test.id} ${i}`, match === baselineMatch);
    });
    for (let i = 1; i < Math.min(variant.length, 20); i += 1) {
      const before = api.buildMatchScoreFromTotal(variant[i - 1].score,
        { profile, media: variant[i - 1].media }).percent;
      const after = api.buildMatchScoreFromTotal(variant[i].score,
        { profile, media: variant[i].media }).percent;
      if (before != null && after != null && before < after) {
        matchDiverged = true;
      }
    }
    stats.profiles += 1;
    if (moved) { stats.movedProfiles += 1; stats.changedPositions += moved; }
    if (matchDiverged) stats.matchOrderDiverged += 1;
  }
}
console.log(`Final match/diversity checks ${count}/${count} PASS`);
console.log('Optional Trakt dataset audit:', JSON.stringify(stats));
