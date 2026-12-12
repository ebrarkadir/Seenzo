/**
 * TC-012 Taste Compatibility stale-cache invalidation checks.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'src') + path.sep;
const EXPECTED = 47;

const previousJs = Module._extensions['.js'];
Module._extensions['.js'] = function loadJs(module, filename) {
  if (filename.startsWith(srcDir)) {
    const source = fs.readFileSync(filename, 'utf8');
    const out = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
      fileName: filename,
    }).outputText;
    module._compile(out, filename);
    return;
  }
  return previousJs(module, filename);
};

let passed = 0;
function check(condition, label) {
  assert.ok(condition, label);
  passed += 1;
}

function stub(modulePath, exports) {
  require.cache[modulePath] = {
    id: modulePath,
    filename: modulePath,
    loaded: true,
    exports,
    children: [],
    paths: [],
  };
}

stub(path.join(root, 'src', 'services', 'supabase', 'client.js'), {
  getSupabase: () => null,
});

const session = require(path.join(
  root,
  'src',
  'tracking',
  'compatibility',
  'tasteCompatibilitySession.js',
));

function seed(actor, peer, score = 70) {
  return session.setTasteCompatibilityCached(actor, peer, {
    status: 'available',
    peerUserId: peer,
    overall: { status: 'available', score, confidence: 'medium' },
  });
}

session.__resetTasteCompatibilitySessionForTests();
check(session.TASTE_COMPATIBILITY_CACHE_TTL_MS === 60 * 1000, 'ttl_default_60s');
check(typeof session.subscribeTasteCompatibilityCache === 'function', 'subscribe_api');
check(typeof session.invalidateTasteCompatibilityAfterTitleRatingChange === 'function', 'title_rating_api');
check(typeof session.getTasteCompatibilityRevision === 'function', 'revision_api');

// --- Rating create / update / delete invalidation ---
seed('actor-a', 'peer-b', 80);
check(session.getTasteCompatibilityCached('actor-a', 'peer-b')?.overall?.score === 80, 'seed_cache');
check(
  session.invalidateTasteCompatibilityAfterTitleRatingChange('actor-a', null, 8) === true,
  'create_invalidates',
);
check(session.getTasteCompatibilityCached('actor-a', 'peer-b') == null, 'create_clears_cache');

seed('actor-a', 'peer-b', 80);
check(
  session.invalidateTasteCompatibilityAfterTitleRatingChange('actor-a', 8, 5) === true,
  'update_invalidates',
);
check(session.getTasteCompatibilityCached('actor-a', 'peer-b') == null, 'update_clears_cache');

seed('actor-a', 'peer-b', 80);
check(
  session.invalidateTasteCompatibilityAfterTitleRatingChange('actor-a', 5, null) === true,
  'delete_invalidates',
);
check(session.getTasteCompatibilityCached('actor-a', 'peer-b') == null, 'delete_clears_cache');

// Rated tracking entry deletion ≡ previous rating → null
seed('actor-a', 'peer-b', 80);
check(
  session.invalidateTasteCompatibilityAfterTitleRatingChange('actor-a', 9, null) === true,
  'rated_tracking_delete_invalidates',
);

// Failed / no-op mutations preserve cache
seed('actor-a', 'peer-b', 77);
check(
  session.invalidateTasteCompatibilityAfterTitleRatingChange('actor-a', 7, 7) === false,
  'same_rating_no_invalidate',
);
check(
  session.invalidateTasteCompatibilityAfterTitleRatingChange('actor-a', null, null) === false,
  'null_null_no_invalidate',
);
check(session.getTasteCompatibilityCached('actor-a', 'peer-b')?.overall?.score === 77, 'failed_preserves_cache');

// --- Mounted UI observes invalidation ---
session.__resetTasteCompatibilitySessionForTests();
seed('actor-a', 'peer-b', 60);
let observed = 0;
let lastReason = null;
const unsub = session.subscribeTasteCompatibilityCache((_rev, reason) => {
  observed += 1;
  lastReason = reason;
});
session.invalidateTasteCompatibilityForActor('actor-a');
check(observed === 1 && lastReason === 'invalidate_actor', 'mounted_ui_notified');
check(session.getTasteCompatibilityCached('actor-a', 'peer-b') == null, 'mounted_ui_cache_cleared');
unsub();

// Silent peer invalidate does not notify subscribers
session.__resetTasteCompatibilitySessionForTests();
seed('actor-a', 'peer-b', 60);
observed = 0;
const unsub2 = session.subscribeTasteCompatibilityCache(() => {
  observed += 1;
});
session.invalidateTasteCompatibilityPeer('actor-a', 'peer-b');
check(observed === 0, 'silent_peer_invalidate_no_notify');
check(session.getTasteCompatibilityCached('actor-a', 'peer-b') == null, 'silent_peer_clears_entry');
unsub2();

// --- In-flight stale response cannot restore invalidated result ---
session.__resetTasteCompatibilitySessionForTests();
const revBefore = session.getTasteCompatibilityRevision();
seed('actor-a', 'peer-b', 50);
session.invalidateTasteCompatibilityForActor('actor-a');
const rejected = session.setTasteCompatibilityCached(
  'actor-a',
  'peer-b',
  { status: 'available', peerUserId: 'peer-b', overall: { score: 99 } },
  { expectedRevision: revBefore },
);
check(rejected === false, 'stale_inflight_write_rejected');
check(session.getTasteCompatibilityCached('actor-a', 'peer-b') == null, 'stale_inflight_not_restored');

const revFresh = session.getTasteCompatibilityRevision();
const accepted = session.setTasteCompatibilityCached(
  'actor-a',
  'peer-b',
  { status: 'available', peerUserId: 'peer-b', overall: { score: 55 } },
  { expectedRevision: revFresh },
);
check(accepted === true, 'fresh_write_accepted');
check(session.getTasteCompatibilityCached('actor-a', 'peer-b')?.overall?.score === 55, 'fresh_write_visible');

// --- Manual refresh bypasses cached result ---
session.__resetTasteCompatibilitySessionForTests();
seed('actor-a', 'peer-b', 40);
session.invalidateTasteCompatibilityPeer('actor-a', 'peer-b');
check(session.getTasteCompatibilityCached('actor-a', 'peer-b') == null, 'refresh_bypasses_cache');

// --- TTL expiration ---
session.__resetTasteCompatibilitySessionForTests();
const now = Date.now();
session.setTasteCompatibilityCached(
  'actor-a',
  'peer-b',
  { status: 'available', peerUserId: 'peer-b', overall: { score: 33 } },
  { fetchedAt: now - (session.TASTE_COMPATIBILITY_CACHE_TTL_MS + 1) },
);
check(session.getTasteCompatibilityCached('actor-a', 'peer-b', now) == null, 'ttl_expired_not_fresh');
session.setTasteCompatibilityCached(
  'actor-a',
  'peer-b',
  { status: 'available', peerUserId: 'peer-b', overall: { score: 34 } },
  { fetchedAt: now - 1000 },
);
check(session.getTasteCompatibilityCached('actor-a', 'peer-b', now)?.overall?.score === 34, 'ttl_fresh_reusable');

// --- Profile card → detail reuse (no duplicate warm cache) ---
session.__resetTasteCompatibilitySessionForTests();
seed('actor-a', 'peer-b', 91);
const cardHit = session.getTasteCompatibilityCached('actor-a', 'peer-b');
const detailHit = session.getTasteCompatibilityCached('actor-a', 'peer-b');
check(cardHit === detailHit && cardHit?.overall?.score === 91, 'card_detail_share_cache');

// --- Account / peer switching ---
session.__resetTasteCompatibilitySessionForTests();
session.setTasteCompatibilityActor('actor-a');
seed('actor-a', 'peer-b', 70);
seed('actor-a', 'peer-c', 71);
session.setTasteCompatibilityActor('actor-z');
check(session.getTasteCompatibilityCached('actor-a', 'peer-b') == null, 'account_switch_clears');
check(session.getTasteCompatibilityCached('actor-a', 'peer-c') == null, 'account_switch_clears_all_peers');

session.__resetTasteCompatibilitySessionForTests();
seed('actor-a', 'peer-b', 70);
session.invalidateTasteCompatibilityPeer('actor-a', 'peer-b');
seed('actor-a', 'peer-c', 72);
check(session.getTasteCompatibilityCached('actor-a', 'peer-c')?.overall?.score === 72, 'peer_switch_keeps_other');

// --- Central wiring in TrackingContext (title ratings only) ---
const trackingSrc = fs.readFileSync(
  path.join(root, 'src', 'tracking', 'TrackingContext.js'),
  'utf8',
);
check(
  trackingSrc.includes('invalidateTasteCompatibilityAfterTitleRatingChange'),
  'tracking_imports_invalidate',
);
check(/setMovieRating[\s\S]*invalidateTasteCompatibilityAfterTitleRatingChange/.test(trackingSrc), 'movie_rating_invalidates');
check(/setShowRating[\s\S]*invalidateTasteCompatibilityAfterTitleRatingChange/.test(trackingSrc), 'show_rating_invalidates');
check(/removeMovie[\s\S]*invalidateTasteCompatibilityAfterTitleRatingChange/.test(trackingSrc), 'movie_remove_invalidates');

const setEpisodeBlock = trackingSrc.slice(
  trackingSrc.indexOf('const setEpisodeRating'),
  trackingSrc.indexOf('const saveMovie'),
);
check(
  !setEpisodeBlock.includes('invalidateTasteCompatibility'),
  'episode_rating_no_invalidate',
);

const watchlistBlocks = [
  trackingSrc.slice(trackingSrc.indexOf('const toggleShowWatchlist'), trackingSrc.indexOf('const toggleMovieWatchlist')),
  trackingSrc.slice(trackingSrc.indexOf('const toggleMovieWatchlist'), trackingSrc.indexOf('const setShowRating')),
];
check(
  watchlistBlocks.every((block) => !block.includes('invalidateTasteCompatibility')),
  'watchlist_no_invalidate',
);

const removeShowBlock = trackingSrc.slice(
  trackingSrc.indexOf('const removeShow'),
  trackingSrc.indexOf('const toggleShowWatchlist'),
);
check(
  !removeShowBlock.includes('invalidateTasteCompatibility'),
  'show_remove_preserves_rating_no_invalidate',
);

// --- Hook refresh / rate-limit / revision guards ---
const hookSrc = fs.readFileSync(path.join(root, 'src', 'hooks', 'useTasteCompatibility.js'), 'utf8');
check(hookSrc.includes('force: true') || hookSrc.includes('force = Boolean'), 'hook_force_refresh');
check(hookSrc.includes('subscribeTasteCompatibilityCache'), 'hook_subscribes_invalidation');
check(hookSrc.includes('expectedRevision'), 'hook_revision_guard');
check(hookSrc.includes("code === 'rate_limited'"), 'hook_rate_limit_handling');
check(hookSrc.includes('invalidateTasteCompatibilityPeer'), 'hook_refresh_bypasses_peer_cache');

const detailSrc = fs.readFileSync(
  path.join(root, 'src', 'components', 'compatibility', 'TasteCompatibilityDetailView.js'),
  'utf8',
);
check(detailSrc.includes('refresh-outline') && detailSrc.includes('onRefresh'), 'detail_refresh_action');
check(detailSrc.includes('refreshing'), 'detail_refresh_loading');

const screenSrc = fs.readFileSync(
  path.join(root, 'src', 'app', 'compatibility', '[username].js'),
  'utf8',
);
check(screenSrc.includes('onRefresh={refresh}') || screenSrc.includes('onRefresh={refresh}'), 'screen_wires_refresh');

const en = JSON.parse(fs.readFileSync(path.join(root, 'src', 'i18n', 'locales', 'en.json'), 'utf8'));
check(en.compatibility?.refreshAction, 'i18n_refresh_action');

const privacySrc = fs.readFileSync(path.join(root, 'src', 'app', 'edit-profile.js'), 'utf8');
check(privacySrc.includes('invalidateTasteCompatibilityForActor'), 'privacy_invalidation_preserved');

Module._extensions['.js'] = previousJs;
console.log(`TC-012 taste-compatibility cache checks: ${passed}/${EXPECTED} passed`);
if (passed !== EXPECTED) {
  console.error(`Assertion count mismatch: expected ${EXPECTED}, got ${passed}`);
  process.exitCode = 1;
}
