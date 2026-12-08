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
    'src/data/labels.js',
    'src/tracking/watchlistOrder.js',
    'src/tracking/watchlistSort.js',
    'src/tracking/watchlist.js',
    'src/tracking/discoverRecommendations.js',
    'src/tracking/friendsRecommendations.js',
  ],
  [
    'aggregateFriendsLikedMedia',
    'rankFriendsMostLiked',
    'filterFriendsLikedCandidates',
    'buildFriendsMostLikedRecommendations',
    'buildFriendsForYouRecommendations',
    'formatFriendsLikedProof',
    'countHighRatedUniqueByKind',
    'friendsFeedTargetsMet',
    'normalizeFriendsLikedRows',
    'resolveFriendsContributingInitialLimit',
    'resolveFriendsSeeAllInitialLimit',
    'resolveFriendsSeeAllNextLimit',
    'resolveContributingFriendCount',
    'resolveContributingFriendCountSource',
    'countContributingFriendsFromCandidates',
    'planFriendsDisplayWindows',
    'computeFriendsSocialScore',
    'computeFriendsRatingScore',
    'computeFriendsSupportScore',
    'computeFriendsRecencyScore',
    'FRIENDS_LIKE_MIN_RATING',
    'FRIENDS_RECOMMEND_RAIL_LIMIT',
    'FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE',
    'FRIENDS_SOCIAL_RECENCY_AVAILABLE',
    'buildPreferenceProfile',
    'buildDiscoverRecommendations',
    'PREFERENCE_ENGINE_VERSION',
  ].join(', ')
);

const checks = [];
function expect(name, actual, expected = true) {
  checks.push({
    name,
    pass: JSON.stringify(actual) === JSON.stringify(expected),
    actual,
    expected,
  });
}

const t = (key, vars = {}) => {
  if (key === 'discover.friendsRec.likedByCount') {
    return `${vars.count} liked`;
  }
  if (key === 'discover.friendsRec.friendsAverage') {
    return `Friends avg. ${vars.average}/10`;
  }
  if (key === 'discover.becauseYouLike') {
    return `Because you like ${vars.genre}`;
  }
  if (key.startsWith('catalog.genres.')) {
    return key.split('.').pop();
  }
  return key;
};

const events = [
  {
    activityType: 'movie_rated',
    mediaId: 'trakt-movie-10',
    rating: 9,
    actor: { userId: 'friend-a' },
  },
  {
    activityType: 'movie_rated',
    mediaId: 'trakt-movie-10',
    rating: 8,
    actor: { userId: 'friend-b' },
  },
  {
    activityType: 'movie_rated',
    mediaId: 'trakt-movie-10',
    rating: 10,
    actor: { userId: 'friend-a' }, // newer/higher for same friend
  },
  {
    activityType: 'movie_rated',
    mediaId: 'trakt-movie-20',
    rating: 9,
    actor: { userId: 'friend-c' },
  },
  {
    activityType: 'movie_rated',
    mediaId: 'trakt-movie-30',
    rating: 6, // below V3 threshold (7+)
    actor: { userId: 'friend-a' },
  },
  {
    activityType: 'movie_rated',
    mediaId: 'trakt-movie-35',
    rating: 7, // V3 floor included
    actor: { userId: 'friend-a' },
  },
  {
    activityType: 'show_rated',
    mediaId: 'trakt-show-1',
    rating: 9,
    actor: { userId: 'friend-a' },
  },
  {
    activityType: 'movie_rated',
    mediaId: 'trakt-movie-40',
    rating: 8,
    actor: { userId: 'friend-a' },
  },
  {
    activityType: 'movie_rated',
    mediaId: 'trakt-movie-40',
    rating: 9,
    actor: { userId: 'friend-b' },
  },
  {
    activityType: 'movie_rated',
    mediaId: 'trakt-movie-40',
    rating: 10,
    actor: { userId: 'friend-c' },
  },
];

const aggregated = api.aggregateFriendsLikedMedia(events, { mediaKind: 'movie' });
expect('ignores show events for movie kind', aggregated.every((row) => row.mediaKind === 'movie'), true);
expect('drops ratings below 7', aggregated.some((row) => row.id === 'trakt-movie-30'), false);
expect('includes rating 7', aggregated.some((row) => row.id === 'trakt-movie-35'), true);
expect('dedupes friend ratings keeping highest', aggregated.find((row) => row.id === 'trakt-movie-10')?.friendCount, 2);
expect('movie-10 average uses max per friend', Number(aggregated.find((row) => row.id === 'trakt-movie-10')?.averageRating.toFixed(2)), 9);

const contributing = api.resolveContributingFriendCount(aggregated);
expect('contributing friends from actor ids', contributing, 3);
const ranked = api.rankFriendsMostLiked(aggregated, { contributingFriendCount: contributing });
expect('most liked ranks by social score (friend support heavy)', ranked[0].id, 'trakt-movie-40');
expect('social score attached', Number.isFinite(ranked[0].socialScore), true);

const moviesState = {
  'trakt-movie-20': { saved: true, watched: true, rating: 8 },
};
const filtered = api.filterFriendsLikedCandidates(ranked, {
  mediaKind: 'movie',
  moviesState,
});
expect('excludes viewer watched/rated titles', filtered.some((row) => row.id === 'trakt-movie-20'), false);
expect('keeps unwatched friend likes', filtered.some((row) => row.id === 'trakt-movie-40'), true);

const catalog = {
  'trakt-movie-10': { id: 'trakt-movie-10', title: 'Ten', genres: ['drama'] },
  'trakt-movie-40': { id: 'trakt-movie-40', title: 'Forty', genres: ['science-fiction', 'thriller'] },
  'trakt-movie-50': { id: 'trakt-movie-50', title: 'Fifty', genres: ['comedy'] },
  'trakt-movie-1': { id: 'trakt-movie-1', title: 'Seed Sci', genres: ['science-fiction', 'thriller'] },
  'trakt-movie-2': { id: 'trakt-movie-2', title: 'Seed Drama', genres: ['drama'] },
  'trakt-movie-3': { id: 'trakt-movie-3', title: 'Seed Comedy', genres: ['comedy'] },
};

const mostLiked = api.buildFriendsMostLikedRecommendations(filtered, {
  resolveMedia: (id) => catalog[id] || null,
  limit: api.FRIENDS_RECOMMEND_RAIL_LIMIT,
  t,
});
expect('most liked rail ready', mostLiked.ready, true);
expect('most liked first is strongest social proof', mostLiked.items[0]?.id, 'trakt-movie-40');
expect('most liked has social proof text', Boolean(mostLiked.items[0]?.socialProof), true);
expect('most liked does not invent match percent', mostLiked.items[0]?.matchPercent == null, true);

const profile = api.buildPreferenceProfile(
  {
    movies: {
      'trakt-movie-1': { saved: true, watched: true, rating: 9 },
      'trakt-movie-2': { saved: true, watched: true, rating: 8 },
      'trakt-movie-3': { saved: true, watched: true, rating: 3 },
    },
  },
  {
    mediaKind: 'movie',
    resolveMovie: (id) => catalog[id] || null,
  }
);
expect('for-you profile ready', profile.ready, true);

const forYouPool = [
  {
    id: 'trakt-movie-40',
    mediaKind: 'movie',
    friendCount: 3,
    averageRating: 9,
    media: catalog['trakt-movie-40'],
  },
  {
    id: 'trakt-movie-10',
    mediaKind: 'movie',
    friendCount: 2,
    averageRating: 9,
    media: catalog['trakt-movie-10'],
  },
  {
    id: 'trakt-movie-50',
    mediaKind: 'movie',
    friendCount: 5,
    averageRating: 9.5,
    media: catalog['trakt-movie-50'],
  },
];

const forYou = api.buildFriendsForYouRecommendations(forYouPool, {
  profile,
  mediaKind: 'movie',
  moviesState: {
    'trakt-movie-1': { saved: true, watched: true, rating: 9 },
    'trakt-movie-2': { saved: true, watched: true, rating: 8 },
    'trakt-movie-3': { saved: true, watched: true, rating: 3 },
  },
  resolveMedia: (id) => catalog[id] || null,
  limit: 8,
  t,
});

expect('for you ready', forYou.ready, true);
expect('for you keeps social proof separate', Boolean(forYou.items[0]?.socialProof || forYou.items[0]?.friendsReason), true);
expect('for you exposes personal match when available', forYou.items.some((row) => row.matchPercent != null), true);

// Strong social comedy should not automatically beat sci-fi when profile likes sci-fi.
const topForYou = forYou.items[0]?.id;
expect('for you prefers taste over friend count', topForYou === 'trakt-movie-40' || topForYou === 'trakt-movie-10', true);

const baseline = api.buildDiscoverRecommendations(
  forYouPool.map((row) => row.media),
  {
    profile,
    mediaKind: 'movie',
    moviesState: {
      'trakt-movie-1': { saved: true, watched: true, rating: 9 },
      'trakt-movie-2': { saved: true, watched: true, rating: 8 },
      'trakt-movie-3': { saved: true, watched: true, rating: 3 },
    },
    limit: 8,
    t,
  }
);
const forYouIds = forYou.items.map((row) => row.id);
const baselineIds = baseline.items.map((row) => row.id);
expect('for you order matches V4.9 on same pool', forYouIds, baselineIds);
expect('engine version unchanged for friends feature', Number(api.PREFERENCE_ENGINE_VERSION) >= 4.9, true);
expect('like floor is 7', api.FRIENDS_LIKE_MIN_RATING, 7);
expect('rail limit is 8', api.FRIENDS_RECOMMEND_RAIL_LIMIT, 8);
expect('see-all page size is 10', api.FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE, 10);
expect('recency disabled without reliable watch dates', api.FRIENDS_SOCIAL_RECENCY_AVAILABLE, false);

const proof = api.formatFriendsLikedProof(t, { friendCount: 3, averageRating: 9.2 });
expect('proof combines count and average', proof, '3 liked · Friends avg. 9.2/10');
expect('compact proof stays short', String(proof).length <= 48, true);

// Dynamic See All window (V3: contributing friends → 10..30, then +10)
expect('0 friends → initial 0', api.resolveFriendsContributingInitialLimit(0), 0);
expect('1 friend → initial 10', api.resolveFriendsContributingInitialLimit(1), 10);
expect('2 friends → initial 15', api.resolveFriendsContributingInitialLimit(2), 15);
expect('3 friends → initial 20', api.resolveFriendsContributingInitialLimit(3), 20);
expect('4 friends → initial 25', api.resolveFriendsContributingInitialLimit(4), 25);
expect('5 friends → initial 30', api.resolveFriendsContributingInitialLimit(5), 30);
expect('100 friends → capped 30', api.resolveFriendsContributingInitialLimit(100), 30);
expect('see-all 6 with 1 friend → 6', api.resolveFriendsSeeAllInitialLimit(6, 1), 6);
expect('see-all 25 with 1 friend → 10', api.resolveFriendsSeeAllInitialLimit(25, 1), 10);
expect('see-all 50 with 3 friends → 20', api.resolveFriendsSeeAllInitialLimit(50, 3), 20);
expect('see-all 100 with 5 friends → 30', api.resolveFriendsSeeAllInitialLimit(100, 5), 30);
expect(
  'see-all load more from 10 of 50 → 20',
  api.resolveFriendsSeeAllNextLimit(10, 50, api.FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE),
  20
);
expect(
  'see-all load more from 40 of 50 → 50',
  api.resolveFriendsSeeAllNextLimit(40, 50, api.FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE),
  50
);

// Social score unit checks
expect('rating score 9 → 90', api.computeFriendsRatingScore(9), 90);
expect('support equal friend/universe → 100', api.computeFriendsSupportScore(3, 3), 100);
expect('support zero universe → 0', api.computeFriendsSupportScore(2, 0), 0);
expect('invalid recency → null', api.computeFriendsRecencyScore(-1), null);
expect('missing recency → null', api.computeFriendsRecencyScore(null), null);
const scoredEqualSupport = api.computeFriendsSocialScore({
  averageRating: 10,
  friendCount: 1,
  contributingFriendCount: 1,
  recencyAvailable: false,
});
const scoredLowerRating = api.computeFriendsSocialScore({
  averageRating: 7,
  friendCount: 1,
  contributingFriendCount: 1,
  recencyAvailable: false,
});
expect('higher avg beats when support equal', scoredEqualSupport.socialScore > scoredLowerRating.socialScore, true);
expect('social score in 0..100', scoredEqualSupport.socialScore >= 0 && scoredEqualSupport.socialScore <= 100, true);

const equalRatingRank = api.rankFriendsMostLiked([
  { id: 'trakt-movie-a', friendCount: 1, averageRating: 8 },
  { id: 'trakt-movie-b', friendCount: 3, averageRating: 8 },
], { contributingFriendCount: 3, recencyAvailable: false });
expect('more friends ranks higher when avg equal', equalRatingRank[0].id, 'trakt-movie-b');

const withRecency = api.rankFriendsMostLiked([
  { id: 'trakt-movie-old', friendCount: 1, averageRating: 9, daysSinceWatched: 400 },
  { id: 'trakt-movie-new', friendCount: 1, averageRating: 9, daysSinceWatched: 1 },
], { contributingFriendCount: 1, recencyAvailable: true });
expect('newer ranks higher when recency enabled', withRecency[0].id, 'trakt-movie-new');

const oneFriendMany = [
  { id: 'trakt-movie-x1', friendCount: 1, averageRating: 9, friendUserIds: ['f1'] },
  { id: 'trakt-movie-x2', friendCount: 1, averageRating: 8, friendUserIds: ['f1'] },
  { id: 'trakt-movie-x3', friendCount: 1, averageRating: 7, friendUserIds: ['f1'] },
];
expect('one friend many titles still counts once', api.countContributingFriendsFromCandidates(oneFriendMany), 1);
expect('initial limit for one friend', api.resolveFriendsContributingInitialLimit(1), 10);
expect(
  'does not pad when fewer eligible than limit',
  api.resolveFriendsSeeAllInitialLimit(3, 1),
  3
);

const rpcRows = [
  { media_id: 'trakt-movie-40', media_type: 'movie', friend_count: 3, average_rating: 9.0 },
  { media_id: 'trakt-movie-10', media_type: 'movie', friend_count: 2, average_rating: 9.0 },
  { media_id: 'trakt-movie-10', media_type: 'movie', friend_count: 2, average_rating: 9.0 },
];
const fromRpc = api.normalizeFriendsLikedRows(rpcRows, { mediaKind: 'movie' });
expect('rpc rows normalize + dedupe by media id', fromRpc.length, 2);
expect('rpc row keeps friend count', fromRpc.find((row) => row.id === 'trakt-movie-40')?.friendCount, 3);

const manyCandidates = [];
for (let i = 1; i <= 25; i += 1) {
  manyCandidates.push({
    id: `trakt-movie-${100 + i}`,
    mediaKind: 'movie',
    friendCount: (i % 5) + 1,
    averageRating: 8 + (i % 3) * 0.5,
  });
}
const six = api.buildFriendsMostLikedRecommendations(manyCandidates.slice(0, 6), {
  resolveMedia: () => null,
  limit: 8,
  contributingFriendCount: 3,
  t,
});
expect('6 eligible → 6 shown on rail/most-liked', six.items.length, 6);
const twentyFiveRanked = api.buildFriendsMostLikedRecommendations(manyCandidates, {
  resolveMedia: () => null,
  limit: manyCandidates.length,
  contributingFriendCount: 3,
  t,
});
expect('25 eligible ranked fully', twentyFiveRanked.items.length, 25);
expect(
  '25 eligible → see-all initial 20 with 3 friends',
  twentyFiveRanked.items.slice(0, api.resolveFriendsSeeAllInitialLimit(twentyFiveRanked.items.length, 3)).length,
  20
);

const fiftyPool = [];
for (let i = 1; i <= 50; i += 1) {
  fiftyPool.push({
    id: `trakt-movie-${200 + i}`,
    mediaKind: 'movie',
    friendCount: (i % 7) + 1,
    averageRating: 8.5,
  });
}
const fiftyRanked = api.buildFriendsMostLikedRecommendations(fiftyPool, {
  resolveMedia: () => null,
  limit: fiftyPool.length,
  contributingFriendCount: 5,
  t,
});
const fiftyInitial = fiftyRanked.items.slice(
  0,
  api.resolveFriendsSeeAllInitialLimit(fiftyRanked.items.length, 5)
);
expect('50 eligible → initial 30 with 5 friends', fiftyInitial.length, 30);
const fiftyNext = fiftyRanked.items.slice(
  0,
  api.resolveFriendsSeeAllNextLimit(fiftyInitial.length, fiftyRanked.items.length)
);
expect('50 eligible → load more to 40', fiftyNext.length, 40);
const fiftyAll = fiftyRanked.items.slice(
  0,
  api.resolveFriendsSeeAllNextLimit(fiftyNext.length, fiftyRanked.items.length)
);
expect('50 eligible → second load more reaches all', fiftyAll.length, 50);
expect('no duplicates in fifty ranked', new Set(fiftyRanked.items.map((row) => row.id)).size, 50);

// For You can surface a strong personal match that is not Most Liked #1–30-only constrained:
// full pool is ranked by V4.9; rail/See All only slice after ranking.
expect('for you total equals input pool size', forYou.total, forYouPool.length);

const uniqueCounts = api.countHighRatedUniqueByKind(events);
expect('unique movie count ignores shows and <7', uniqueCounts.movie >= 3, true);
expect('unique show count separate', uniqueCounts.show, 1);
expect('targets unmet when one kind low', api.friendsFeedTargetsMet({ movie: 25, show: 5 }, 20), false);
expect('targets met only when both kinds ready', api.friendsFeedTargetsMet({ movie: 25, show: 20 }, 20), true);

const showOnly = api.aggregateFriendsLikedMedia(events, { mediaKind: 'show' });
const movieOnly = api.aggregateFriendsLikedMedia(events, { mediaKind: 'movie' });
expect('movie/show pools do not mix', showOnly.every((row) => row.mediaKind === 'show'), true);
expect('movie pool has no shows', movieOnly.every((row) => row.mediaKind === 'movie'), true);

const failed = checks.filter((row) => !row.pass);
if (failed.length) {
  console.error('check-friends-recommendations FAILED');
  failed.forEach((row) => {
    console.error(`- ${row.name}: expected ${JSON.stringify(row.expected)} got ${JSON.stringify(row.actual)}`);
  });
  process.exit(1);
}

console.log(`check-friends-recommendations OK (${checks.length})`);
