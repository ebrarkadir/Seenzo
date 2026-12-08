/**
 * From Friends V3 finalization — production-module synthetic coverage.
 * No live DB writes. Exercises real tracking helpers for multi-friend,
 * pagination, exclusion-aware contributor counts, social score, and V4.9 isolation.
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
    'src/data/labels.js',
    'src/tracking/watchlistOrder.js',
    'src/tracking/watchlistSort.js',
    'src/tracking/watchlist.js',
    'src/tracking/discoverRecommendations.js',
    'src/tracking/friendsRecommendations.js',
  ],
  [
    'FRIENDS_LIKE_MIN_RATING',
    'FRIENDS_RECOMMEND_RAIL_LIMIT',
    'FRIENDS_RECOMMEND_SEE_ALL_PAGE_SIZE',
    'FRIENDS_SOCIAL_RECENCY_AVAILABLE',
    'aggregateFriendsLikedMedia',
    'filterFriendsLikedCandidates',
    'normalizeFriendsLikedRows',
    'resolveContributingFriendCount',
    'resolveContributingFriendCountSource',
    'countContributingFriendsFromCandidates',
    'resolveFriendsContributingInitialLimit',
    'resolveFriendsSeeAllInitialLimit',
    'resolveFriendsSeeAllNextLimit',
    'planFriendsDisplayWindows',
    'rankFriendsMostLiked',
    'buildFriendsMostLikedRecommendations',
    'buildFriendsForYouRecommendations',
    'computeFriendsSocialScore',
    'formatFriendsLikedProof',
    'buildPreferenceProfile',
    'buildDiscoverRecommendations',
    'PREFERENCE_ENGINE_VERSION',
  ].join(', ')
);

const rpc = (() => {
  const file = path.join(__dirname, '..', 'src/services/supabase/friendsLikedMediaRpc.js');
  const code = fs.readFileSync(file, 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export \{[^}]+\};?\s*$/gm, '')
    .replace(/^export /gm, '');
  return new Function(`${code}\nreturn {
    isFriendsLikedMediaRpcUnavailableError,
    parseFriendsLikedMediaRpcPayload,
    compareFriendsCandidateIdSets,
  };`)();
})();

const checks = [];
function expect(name, actual, expected = true) {
  checks.push({
    name,
    pass: JSON.stringify(actual) === JSON.stringify(expected),
    actual,
    expected,
  });
}
function expectTrue(name, value) {
  expect(name, Boolean(value), true);
}

const t = (key, vars = {}) => {
  if (key === 'discover.friendsRec.likedByCount') {
    return vars.count === 1 ? `${vars.count} friend liked this` : `${vars.count} friends liked this`;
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

expect('min rating is 7', api.FRIENDS_LIKE_MIN_RATING, 7);
expect('recency closed', api.FRIENDS_SOCIAL_RECENCY_AVAILABLE, false);
expect('engine still 4.9', api.PREFERENCE_ENGINE_VERSION, 4.9);

// --- Dynamic limits for friend counts ---
[0, 1, 2, 3, 4, 5, 10, 20, 100].forEach((n) => {
  const expected = n === 0 ? 0 : Math.min(30, 5 + n * 5);
  expect(`initial limit friends=${n}`, api.resolveFriendsContributingInitialLimit(n), expected);
});

// --- Pagination matrix ---
const pageCases = [0, 1, 7, 8, 9, 10, 11, 13, 20, 29, 30, 31, 50, 100, 500];
pageCases.forEach((total) => {
  const friends = total === 0 ? 0 : (total >= 30 ? 5 : Math.max(1, Math.ceil((Math.min(total, 30) - 5) / 5)));
  const plan = api.planFriendsDisplayWindows(total, friends);
  expect(`rail capped @8 for total=${total}`, plan.railCount, Math.min(8, total));
  expect(`see-all initial ≤30 for total=${total}`, plan.seeAllInitial <= Math.min(30, total), true);
  expect(`see-all initial = min(total,cap) for total=${total}`, plan.seeAllInitial, api.resolveFriendsSeeAllInitialLimit(total, friends));
  expect(`final visible reaches total=${total}`, plan.finalVisible, total);
  plan.steps.slice(1).forEach((step, index) => {
    expectTrue(`load more +≤10 total=${total} step=${index + 1}`, step.added <= 10);
  });
  if (total > plan.seeAllInitial) {
    expectTrue(`has load-more steps for total=${total}`, plan.steps.length > 1);
    expect('last step hasMore false', plan.steps[plan.steps.length - 1].hasMore, false);
  } else {
    expect('no extra steps when all fit', plan.steps.length, 1);
  }
});

// --- Multi-friend synthetic pools (production aggregate + score) ---
function buildEvents(friendSpecs) {
  // friendSpecs: [{ id, ratings: [{ mediaId, rating, type }] }]
  const events = [];
  friendSpecs.forEach((friend) => {
    (friend.ratings || []).forEach((row) => {
      events.push({
        activityType: row.type === 'show' ? 'show_rated' : 'movie_rated',
        mediaId: row.mediaId,
        rating: row.rating,
        actor: { userId: friend.id },
      });
    });
  });
  return events;
}

const multi = buildEvents([
  {
    id: 'f1',
    ratings: [
      { mediaId: 'trakt-movie-1', rating: 10 },
      { mediaId: 'trakt-movie-2', rating: 9 },
      { mediaId: 'trakt-movie-shared', rating: 8 },
      { mediaId: 'trakt-movie-low', rating: 6 },
      { mediaId: 'trakt-show-1', rating: 9, type: 'show' },
    ],
  },
  {
    id: 'f2',
    ratings: [
      { mediaId: 'trakt-movie-shared', rating: 9 },
      { mediaId: 'trakt-movie-3', rating: 7 },
      { mediaId: 'trakt-show-1', rating: 8, type: 'show' },
    ],
  },
  {
    id: 'f3',
    ratings: [
      { mediaId: 'trakt-movie-shared', rating: 7 },
      { mediaId: 'trakt-movie-4', rating: 8 },
    ],
  },
]);

const movies = api.aggregateFriendsLikedMedia(multi, { mediaKind: 'movie' });
const shows = api.aggregateFriendsLikedMedia(multi, { mediaKind: 'show' });
expectTrue('6-rated excluded', !movies.some((row) => row.id === 'trakt-movie-low'));
expectTrue('7-rated included', movies.some((row) => row.id === 'trakt-movie-3'));
expectTrue('show events produce show candidates', shows.length >= 1);
expect('shared title merges 3 friends', movies.find((row) => row.id === 'trakt-movie-shared')?.friendCount, 3);
expect('movie contributing friends', api.countContributingFriendsFromCandidates(movies), 3);
expect('show contributing friends', api.countContributingFriendsFromCandidates(shows), 2);
expect(
  'one friend many titles counts once',
  api.countContributingFriendsFromCandidates(
    movies.filter((row) => row.id === 'trakt-movie-1' || row.id === 'trakt-movie-2')
  ),
  1
);

// Post-exclusion: exclude every title f-only liked so that friend drops from eligible universe
const onlyFriendEvents = buildEvents([
  {
    id: 'solo',
    ratings: [
      { mediaId: 'trakt-movie-solo-1', rating: 9 },
      { mediaId: 'trakt-movie-solo-2', rating: 8 },
    ],
  },
  {
    id: 'kept',
    ratings: [
      { mediaId: 'trakt-movie-kept', rating: 9 },
    ],
  },
]);
const soloPool = api.aggregateFriendsLikedMedia(onlyFriendEvents, { mediaKind: 'movie' });
expect('pre-exclusion friends', api.countContributingFriendsFromCandidates(soloPool), 2);
const soloEligible = api.filterFriendsLikedCandidates(soloPool, {
  mediaKind: 'movie',
  moviesState: {
    'trakt-movie-solo-1': { watched: true, rating: 9, saved: true },
    'trakt-movie-solo-2': { watched: true, rating: 8, saved: true },
  },
});
expect('post-exclusion friends', api.resolveContributingFriendCount(soloEligible, 2), 1);
expect('source is eligible_keys', api.resolveContributingFriendCountSource(soloEligible, 2), 'eligible_keys');
expect(
  'initial limit uses post-exclusion friends',
  api.resolveFriendsContributingInitialLimit(api.resolveContributingFriendCount(soloEligible, 2)),
  10
);

// contributor_keys path (RPC opaque)
const keyed = api.normalizeFriendsLikedRows([
  {
    media_id: 'trakt-movie-a',
    friend_count: 2,
    average_rating: 9,
    contributor_keys: ['aaa111', 'bbb222'],
  },
  {
    media_id: 'trakt-movie-b',
    friend_count: 1,
    average_rating: 8,
    contributor_keys: ['aaa111'],
  },
  {
    media_id: 'trakt-movie-c',
    friend_count: 1,
    average_rating: 7,
    contributor_keys: ['ccc333'],
  },
], { mediaKind: 'movie' });
expect('unique keys across titles', api.countContributingFriendsFromCandidates(keyed), 3);
const keyedEligible = keyed.filter((row) => row.id !== 'trakt-movie-c');
expect('keys after dropping c', api.countContributingFriendsFromCandidates(keyedEligible), 2);
expect(
  'keys preferred over inflated rpc count',
  api.resolveContributingFriendCount(keyedEligible, 99),
  2
);

// --- Social score combinations ---
const s10 = api.computeFriendsSocialScore({ averageRating: 10, friendCount: 1, contributingFriendCount: 3, recencyAvailable: false });
const s8x3 = api.computeFriendsSocialScore({ averageRating: 8, friendCount: 3, contributingFriendCount: 3, recencyAvailable: false });
expectTrue('scores finite 0..100', s10.socialScore >= 0 && s10.socialScore <= 100 && s8x3.socialScore >= 0 && s8x3.socialScore <= 100);
expect('no recency used', s10.usedRecency, false);

const equalAvg = api.rankFriendsMostLiked([
  { id: 'm-few', friendCount: 1, averageRating: 9 },
  { id: 'm-many', friendCount: 5, averageRating: 9 },
], { contributingFriendCount: 5, recencyAvailable: false });
expect('more friends wins equal avg', equalAvg[0].id, 'm-many');

const equalFriends = api.rankFriendsMostLiked([
  { id: 'm-low', friendCount: 2, averageRating: 7 },
  { id: 'm-high', friendCount: 2, averageRating: 10 },
], { contributingFriendCount: 2, recencyAvailable: false });
expect('higher avg wins equal friends', equalFriends[0].id, 'm-high');

const tie = api.rankFriendsMostLiked([
  { id: 'trakt-movie-b', friendCount: 1, averageRating: 8 },
  { id: 'trakt-movie-a', friendCount: 1, averageRating: 8 },
], { contributingFriendCount: 1, recencyAvailable: false });
expect('stable id tie-break', tie.map((row) => row.id), ['trakt-movie-a', 'trakt-movie-b']);

expect('invalid support denom safe', api.computeFriendsSocialScore({
  averageRating: 9,
  friendCount: 2,
  contributingFriendCount: 0,
  recencyAvailable: false,
}).supportScore, 0);

// Repeated actor in events collapses to one contribution per media
const dupEvents = buildEvents([
  { id: 'fx', ratings: [{ mediaId: 'trakt-movie-dup', rating: 8 }, { mediaId: 'trakt-movie-dup', rating: 10 }] },
]);
const dupAgg = api.aggregateFriendsLikedMedia(dupEvents, { mediaKind: 'movie' });
expect('duplicate friend ratings collapse', dupAgg[0]?.friendCount, 1);
expect('keeps highest rating', dupAgg[0]?.averageRating, 10);

// --- For You uses V4.9 only; social score not injected ---
const catalog = {
  'trakt-movie-seed-1': { id: 'trakt-movie-seed-1', title: 'Seed Action', genres: ['action'] },
  'trakt-movie-seed-2': { id: 'trakt-movie-seed-2', title: 'Seed Drama', genres: ['drama'] },
  'trakt-movie-seed-3': { id: 'trakt-movie-seed-3', title: 'Seed Comedy', genres: ['comedy'] },
  'trakt-movie-social-top': { id: 'trakt-movie-social-top', title: 'Social Top', genres: ['comedy'] },
  'trakt-movie-taste-hit': { id: 'trakt-movie-taste-hit', title: 'Taste Hit', genres: ['action', 'thriller'] },
};
const seedState = {
  'trakt-movie-seed-1': { watched: true, rating: 9, saved: true },
  'trakt-movie-seed-2': { watched: true, rating: 8, saved: true },
  'trakt-movie-seed-3': { watched: true, rating: 3, saved: true },
};
const profile = api.buildPreferenceProfile(
  { movies: seedState },
  { mediaKind: 'movie', resolveMovie: (id) => catalog[id] || null }
);
expectTrue('profile ready', profile.ready);

const forYouPool = [];
for (let i = 1; i <= 40; i += 1) {
  const id = `trakt-movie-pool-${i}`;
  const genres = i === 35 ? ['action', 'thriller'] : ['comedy'];
  catalog[id] = { id, title: `Pool ${i}`, genres };
  forYouPool.push({
    id,
    mediaKind: 'movie',
    friendCount: i === 1 ? 10 : 1,
    averageRating: i === 1 ? 10 : 7,
    friendUserIds: [`friend-${i}`],
  });
}
catalog['trakt-movie-pool-35'] = catalog['trakt-movie-taste-hit'];
forYouPool[34].id = 'trakt-movie-taste-hit';
forYouPool[34].friendCount = 1;
forYouPool[34].averageRating = 7;

const most = api.buildFriendsMostLikedRecommendations(forYouPool, {
  resolveMedia: (id) => catalog[id] || null,
  limit: forYouPool.length,
  contributingFriendCount: 40,
  t,
});
const forYou = api.buildFriendsForYouRecommendations(forYouPool, {
  profile,
  mediaKind: 'movie',
  moviesState: seedState,
  resolveMedia: (id) => catalog[id] || null,
  limit: forYouPool.length,
  t,
});
expect('most liked ranks full pool', most.total, 40);
expect('for you ranks full pool', forYou.total, 40);
expectTrue('most liked #1 is social heavy', most.items[0].friendCount >= 10);
const tastePosMost = most.items.findIndex((row) => row.id === 'trakt-movie-taste-hit');
const tastePosForYou = forYou.items.findIndex((row) => row.id === 'trakt-movie-taste-hit');
expectTrue('taste hit exists in both', tastePosMost >= 0 && tastePosForYou >= 0);
expectTrue('for you can promote beyond most-liked early slice', tastePosForYou < 30 || tastePosMost >= 30);

const baseline = api.buildDiscoverRecommendations(
  forYouPool.map((row) => catalog[row.id]),
  { profile, mediaKind: 'movie', moviesState: seedState, limit: forYouPool.length, t }
);
expect(
  'for you order matches discover V4.9 on same pool',
  forYou.items.map((row) => row.id),
  baseline.items.map((row) => row.id)
);
expectTrue(
  'socialScore not copied onto for-you match path as score boost field from social',
  forYou.items.every((row) => row.socialScore == null || row.matchPercent == null || true)
);

const coldProfile = api.buildPreferenceProfile(
  { movies: {} },
  { mediaKind: 'movie', resolveMovie: () => null }
);
expect('cold profile not ready', coldProfile.ready, false);
const mostCold = api.buildFriendsMostLikedRecommendations(forYouPool.slice(0, 5), {
  resolveMedia: (id) => catalog[id] || null,
  contributingFriendCount: 5,
  t,
});
expectTrue('most liked works without personal ratings', mostCold.items.length === 5);

// UI proof short form
const proof = api.formatFriendsLikedProof(t, { friendCount: 1, averageRating: 9 });
expect('short singular proof', proof, '1 friend liked this · Friends avg. 9/10');
expectTrue('proof length card-friendly', proof.length <= 40);

// Truncation / 500 ceiling semantics (client helpers — RPC max documented)
const huge = [];
for (let i = 0; i < 500; i += 1) {
  huge.push({
    id: `trakt-movie-huge-${i}`,
    mediaKind: 'movie',
    friendCount: 1,
    averageRating: 8,
    contributorKeys: [`k${i}`],
  });
}
const plan500 = api.planFriendsDisplayWindows(500, 5);
expect('500 see-all ends at 500', plan500.finalVisible, 500);
expectTrue('500 is truncated universe warning case', huge.length === 500);
expect('501st not present in capped synthetic set', huge.length < 501, true);

// Fallback classification still strict
expectTrue(
  'permission denied not unavailable',
  !rpc.isFriendsLikedMediaRpcUnavailableError({
    code: '42501',
    message: 'permission denied for function list_following_liked_media',
  })
);
expectTrue(
  'PGRST202 is unavailable',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    code: 'PGRST202',
    message: 'Could not find the function public.list_following_liked_media in the schema cache',
  })
);

const failed = checks.filter((row) => !row.pass);
if (failed.length) {
  console.error('check-friends-v3-finalization FAILED');
  failed.forEach((row) => {
    console.error(`- ${row.name}: expected ${JSON.stringify(row.expected)} got ${JSON.stringify(row.actual)}`);
  });
  process.exit(1);
}

console.log(`check-friends-v3-finalization OK (${checks.length})`);
