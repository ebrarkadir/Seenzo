/**
 * Regression: From Friends V2 RPC unavailable classification + jsonb parse + pool compare.
 */
const fs = require('fs');
const path = require('path');

function loadModule(relativePath, returned) {
  const file = path.join(__dirname, '..', relativePath);
  const code = fs.readFileSync(file, 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export \{[^}]+\};?\s*$/gm, '')
    .replace(/^export /gm, '');
  return new Function(`${code}\nreturn { ${returned} };`)();
}

const rpc = loadModule(
  'src/services/supabase/friendsLikedMediaRpc.js',
  [
    'isFriendsLikedMediaRpcUnavailableError',
    'parseFriendsLikedMediaRpcPayload',
    'compareFriendsCandidateIdSets',
    'resolveSupabaseProjectRef',
    'safeFriendsRpcErrorCode',
  ].join(', ')
);

const tracking = (() => {
  const files = [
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
  ];
  const code = files.map((relativePath) => {
    const file = path.join(__dirname, '..', relativePath);
    return fs.readFileSync(file, 'utf8')
      .replace(/^import .*$/gm, '')
      .replace(/^export \{[^}]+\};?\s*$/gm, '')
      .replace(/^export /gm, '');
  }).join('\n');
  return new Function(`${code}\nreturn {
    buildFriendsMostLikedRecommendations,
    buildFriendsForYouRecommendations,
    rankFriendsMostLiked,
    normalizeFriendsLikedRows,
    comparePlaceholder: null,
    buildPreferenceProfile,
    PREFERENCE_ENGINE_VERSION,
    classifyFriendsExclusionReason,
    summarizeFriendsExclusionCounts,
    filterFriendsLikedCandidates,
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

function expectTrue(name, actual) {
  expect(name, Boolean(actual), true);
}

function expectFalse(name, actual) {
  expect(name, Boolean(actual), false);
}

// --- Unavailable classification ---
expectTrue(
  'marked unavailable code triggers fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({ code: 'friends_liked_media_unavailable' })
);

expectTrue(
  'PGRST202 schema cache for this RPC triggers fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    code: 'PGRST202',
    message: 'Could not find the function public.list_following_liked_media(p_media_type, p_min_rating, p_limit, p_cursor_media_id) in the schema cache',
    details: 'Searched for the function public.list_following_liked_media without parameters',
  })
);

expectTrue(
  '42883 undefined_function for this RPC triggers fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    code: '42883',
    message: 'function list_following_liked_media(text, integer, integer, text) does not exist',
  })
);

expectFalse(
  'permission denied 42501 does not fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    code: '42501',
    message: 'permission denied for function list_following_liked_media',
  })
);

expectFalse(
  'permission denied text without code does not fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    message: 'permission denied for function list_following_liked_media',
  })
);

expectFalse(
  'auth / unauthenticated does not fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    code: 'unauthenticated',
    message: 'unauthenticated',
  })
);

expectFalse(
  'JWT error does not fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    code: 'PGRST301',
    message: 'JWT expired',
  })
);

expectFalse(
  'SQL execution style error does not fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    code: 'P0001',
    message: 'invalid_media_type',
  })
);

expectFalse(
  'network failure does not fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    message: 'Failed to fetch',
    code: 'TypeError',
  })
);

expectFalse(
  'function name alone in message does not fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    message: 'something went wrong with list_following_liked_media while writing',
    code: 'XX000',
  })
);

expectFalse(
  'generic 404 does not fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    code: '404',
    message: 'Not Found',
  })
);

expectFalse(
  'friends_rec_fetch_failed does not re-fallback',
  rpc.isFriendsLikedMediaRpcUnavailableError({
    code: 'friends_rec_fetch_failed',
    message: 'friends_rec_fetch_failed',
  })
);

// --- JSONB parse ---
const emptyObject = rpc.parseFriendsLikedMediaRpcPayload({
  media_type: 'movie',
  min_rating: 7,
  items: [],
  total_count: 0,
  contributing_friend_count: 0,
  has_more: false,
  next_cursor_media_id: null,
  source: 'media_entries',
});
expect('empty object payload ok', emptyObject.items.length, 0);
expect('empty object total 0', emptyObject.totalCount, 0);
expect('empty object contributing 0', emptyObject.contributingFriendCount, 0);
expect('empty object hasMore false', emptyObject.hasMore, false);

const objectPayload = rpc.parseFriendsLikedMediaRpcPayload({
  items: [
    { media_id: 'trakt-movie-1', friend_count: 2, average_rating: 9 },
  ],
  total_count: 1,
  contributing_friend_count: 2,
  has_more: false,
  next_cursor_media_id: 'trakt-movie-1',
  source: 'media_entries',
});
expect('object items length', objectPayload.items.length, 1);
expect('object total', objectPayload.totalCount, 1);
expect('object contributing', objectPayload.contributingFriendCount, 2);

const legacyWithoutContributing = rpc.parseFriendsLikedMediaRpcPayload({
  items: [],
  total_count: 0,
  has_more: false,
  next_cursor_media_id: null,
  source: 'media_entries',
});
expect('legacy payload allows missing contributing count', legacyWithoutContributing.contributingFriendCount, null);

const stringPayload = rpc.parseFriendsLikedMediaRpcPayload(JSON.stringify({
  items: [
    { media_id: 'trakt-movie-2', friend_count: 1, average_rating: 8 },
  ],
  total_count: 1,
  has_more: true,
  next_cursor_media_id: 'trakt-movie-2',
  source: 'media_entries',
}));
expect('string json items length', stringPayload.items.length, 1);
expect('string json hasMore', stringPayload.hasMore, true);

let invalidThrown = false;
try {
  rpc.parseFriendsLikedMediaRpcPayload('not-json');
} catch (error) {
  invalidThrown = error.code === 'friends_liked_media_invalid_payload';
}
expectTrue('broken string throws invalid payload', invalidThrown);

invalidThrown = false;
try {
  rpc.parseFriendsLikedMediaRpcPayload({ total_count: 1 });
} catch (error) {
  invalidThrown = error.code === 'friends_liked_media_invalid_payload'
    && error.reason === 'missing_items';
}
expectTrue('missing items throws', invalidThrown);

invalidThrown = false;
try {
  rpc.parseFriendsLikedMediaRpcPayload(null);
} catch (error) {
  invalidThrown = error.code === 'friends_liked_media_invalid_payload';
}
expectTrue('null payload throws', invalidThrown);

invalidThrown = false;
try {
  rpc.parseFriendsLikedMediaRpcPayload([{ media_id: 'x' }]);
} catch (error) {
  invalidThrown = error.code === 'friends_liked_media_invalid_payload';
}
expectTrue('array payload throws', invalidThrown);

// --- Pool compare + movie/show separation ---
const activity = [
  { id: 'trakt-movie-1', mediaKind: 'movie', friendCount: 1, averageRating: 9 },
  { id: 'trakt-movie-2', mediaKind: 'movie', friendCount: 2, averageRating: 8 },
];
const mediaEntries = [
  { id: 'trakt-movie-2', mediaKind: 'movie', friendCount: 2, averageRating: 8.5 },
  { id: 'trakt-movie-3', mediaKind: 'movie', friendCount: 1, averageRating: 10 },
];
const diff = rpc.compareFriendsCandidateIdSets(activity, mediaEntries);
expect('shared count', diff.sharedCount, 1);
expect('only activity', diff.onlyActivityCount, 1);
expect('only rpc', diff.onlyRpcCount, 1);
expect('activity count', diff.activityCount, 2);
expect('rpc count', diff.rpcCount, 2);

const mixedRows = tracking.normalizeFriendsLikedRows([
  { media_id: 'trakt-movie-9', media_type: 'movie', friend_count: 1, average_rating: 9 },
  { media_id: 'trakt-show-9', media_type: 'show', friend_count: 1, average_rating: 9 },
], { mediaKind: 'movie' });
expectTrue('normalize keeps requested kind ids only by caller filter', mixedRows.every((row) => row.mediaKind === 'movie'));
expect('movie normalize length', mixedRows.length, 2);

const showOnly = tracking.normalizeFriendsLikedRows([
  { media_id: 'trakt-show-9', media_type: 'show', friend_count: 1, average_rating: 9 },
], { mediaKind: 'show' });
expect('show normalize', showOnly[0]?.mediaKind, 'show');

// --- Most Liked order ---
const ranked = tracking.rankFriendsMostLiked([
  { id: 'b', friendCount: 1, averageRating: 10 },
  { id: 'a', friendCount: 2, averageRating: 8 },
  { id: 'c', friendCount: 2, averageRating: 9 },
]);
expect('most liked order by count then avg then id', ranked.map((row) => row.id), ['c', 'a', 'b']);

// --- For You uses V4.9 engine on full eligible pool (not top-8 only) ---
expect('engine still 4.9', tracking.PREFERENCE_ENGINE_VERSION, 4.9);

const catalog = {
  'trakt-movie-seed-1': { id: 'trakt-movie-seed-1', title: 'Seed Action', genres: ['action'] },
  'trakt-movie-seed-2': { id: 'trakt-movie-seed-2', title: 'Seed Drama', genres: ['drama'] },
  'trakt-movie-seed-3': { id: 'trakt-movie-seed-3', title: 'Seed Comedy', genres: ['comedy'] },
};
const pool = [];
for (let i = 1; i <= 12; i += 1) {
  const id = `trakt-movie-${i}`;
  pool.push({
    id,
    mediaKind: 'movie',
    friendCount: 1,
    averageRating: 8,
    title: `Title ${i}`,
    genres: i <= 6 ? ['action'] : ['drama'],
  });
  catalog[id] = {
    id,
    title: `Title ${i}`,
    genres: i <= 6 ? ['action'] : ['drama'],
  };
}
const seedState = {
  'trakt-movie-seed-1': { watched: true, rating: 9, saved: true },
  'trakt-movie-seed-2': { watched: true, rating: 8, saved: true },
  'trakt-movie-seed-3': { watched: true, rating: 3, saved: true },
};
const profile = tracking.buildPreferenceProfile(
  { movies: seedState },
  {
    mediaKind: 'movie',
    resolveMovie: (id) => catalog[id] || null,
    favoriteMovieIds: [],
  }
);
expectTrue('for-you fixture profile ready', profile.ready);

const forYou = tracking.buildFriendsForYouRecommendations(pool, {
  profile,
  mediaKind: 'movie',
  moviesState: seedState,
  resolveMedia: (id) => catalog[id] || null,
  limit: 8,
  t: (key) => key,
});
expectTrue('for you ready with profile', forYou.ready !== false);
expectTrue('for you total ranks full pool before rail slice', forYou.total >= 8);
expect('for you rail slice length', forYou.items.length, 8);
expectTrue(
  'for you does not invent non-pool ids',
  forYou.items.every((row) => pool.some((candidate) => candidate.id === row.id))
);

const most = tracking.buildFriendsMostLikedRecommendations(pool, {
  resolveMedia: (id) => pool.find((row) => row.id === id) || null,
  limit: 8,
  t: (key, vars) => `${key}:${vars?.count || ''}`,
});
expect('most liked rail 8', most.items.length, 8);
expect('most liked total full', most.total, 12);

const exclusion = tracking.summarizeFriendsExclusionCounts(
  [
    { id: 'trakt-movie-watched', mediaKind: 'movie' },
    { id: 'trakt-movie-fresh', mediaKind: 'movie' },
    { id: 'trakt-movie-saved', mediaKind: 'movie' },
  ],
  {
    mediaKind: 'movie',
    moviesState: {
      'trakt-movie-watched': { watched: true, rating: 8, saved: false },
      'trakt-movie-saved': { watched: false, saved: true },
    },
  }
);
expect('exclusion watched/rated', exclusion.watchedOrRated, 1);
expect('exclusion other', exclusion.otherExclusion, 1);
expect('exclusion eligible', exclusion.eligible, 1);

expect(
  'project ref parse',
  rpc.resolveSupabaseProjectRef('https://abcd1234.supabase.co'),
  'abcd1234'
);
expect('safe error code prefers code', rpc.safeFriendsRpcErrorCode({ code: '42501' }), '42501');

const failed = checks.filter((row) => !row.pass);
if (failed.length) {
  console.error('check-friends-liked-media-rpc FAILED');
  failed.forEach((row) => {
    console.error(`- ${row.name}: expected ${JSON.stringify(row.expected)} got ${JSON.stringify(row.actual)}`);
  });
  process.exit(1);
}

console.log(`check-friends-liked-media-rpc OK (${checks.length})`);
