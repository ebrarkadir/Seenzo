/**
 * TC-009 Edge Function / response contract / pipeline / Deno-parity checks.
 * Explicit expected assertion total — never passed/passed.
 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { spawnSync } = require('node:child_process');
const ts = require('typescript');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const sharedDir = path.join(root, 'supabase', 'functions', '_shared', 'taste-compatibility');
const engineDir = path.join(root, 'supabase', 'functions', '_shared', 'taste-compatibility-engine');
const srcDir = path.join(root, 'src') + path.sep;
const EXPECTED_ASSERTIONS = 68;

const previousTs = Module._extensions['.ts'];
const previousJs = Module._extensions['.js'];

function compileTs(filename) {
  const source = fs.readFileSync(filename, 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      strict: false,
    },
    fileName: filename,
  }).outputText;
}

Module._extensions['.ts'] = function loadTs(module, filename) {
  module._compile(compileTs(filename), filename);
};
Module._extensions['.js'] = function loadJs(module, filename) {
  if (filename.startsWith(sharedDir)) {
    module._compile(compileTs(filename), filename);
    return;
  }
  if (filename.startsWith(srcDir)) {
    // Mirror check-taste-compatibility.cjs: ESM sources → CJS for Node tests.
    module._compile(compileTs(filename), filename);
    return;
  }
  return previousJs(module, filename);
};

let passed = 0;
function check(condition, label, detail) {
  assert.ok(condition, detail ? `${label}: ${detail}` : label);
  passed += 1;
}

function loadShared() {
  Object.keys(require.cache).forEach((key) => {
    if (key.startsWith(sharedDir) || key.startsWith(engineDir)) delete require.cache[key];
  });
  return require(path.join(sharedDir, 'index.ts'));
}

function loadNodeEngine() {
  Object.keys(require.cache).forEach((key) => {
    if (key.startsWith(srcDir)) delete require.cache[key];
  });
  return require(path.join(root, 'src', 'tracking', 'compatibility', 'tasteCompatibility.js'));
}

function loadBundleEngine() {
  const bundlePath = path.join(engineDir, 'tasteCompatibility.bundle.js');
  const transformed = esbuild.transformSync(fs.readFileSync(bundlePath, 'utf8'), {
    format: 'cjs',
    target: 'node18',
    loader: 'js',
  }).code;
  const module = { exports: {} };
  // eslint-disable-next-line no-new-func
  const runner = new Function('exports', 'module', 'require', transformed);
  runner(module.exports, module, require);
  return module.exports;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function emptyHydrate(mediaIds, overrides = {}) {
  const items = {};
  for (const id of mediaIds) {
    items[id] = {
      mediaId: id,
      status: 'miss',
      record: null,
      media: null,
      error: null,
    };
  }
  return {
    items,
    requested: mediaIds.length,
    usable: 0,
    freshHits: 0,
    staleHits: 0,
    fetched: 0,
    missing: mediaIds.length,
    failed: 0,
    budgetExhausted: false,
    rateLimited: false,
    deadlineExceeded: false,
    ...overrides,
  };
}

function withMedia(hydrate, mediaId, genres = ['crime']) {
  hydrate.items[mediaId] = {
    mediaId,
    status: 'fresh',
    record: null,
    media: { id: mediaId, genres, subgenres: ['gangster'], overview: 'x' },
    error: null,
  };
  hydrate.usable += 1;
  hydrate.missing = Math.max(0, hydrate.missing - 1);
  return hydrate;
}

function makeEntries(prefix, n, rating = 9, mediaType = 'movie') {
  return Array.from({ length: n }, (_, i) => ({
    media_id: `trakt-${mediaType}-${1000 + prefix * 100 + i}`,
    media_type: mediaType,
    rating,
  }));
}

async function run() {
  // Bundle integrity rebuild check
  const integrity = spawnSync(process.execPath, [path.join('scripts', 'build-taste-compatibility-edge-bundle.cjs'), '--check'], {
    cwd: root,
    encoding: 'utf8',
  });
  check(integrity.status === 0, 'bundle_integrity_check', integrity.stderr || integrity.stdout);

  const manifest = JSON.parse(fs.readFileSync(path.join(engineDir, 'SOURCE_MANIFEST.json'), 'utf8'));
  const bundleBytes = fs.readFileSync(path.join(engineDir, 'tasteCompatibility.bundle.js'));
  check(manifest.bundleSha256 === sha256(bundleBytes), 'manifest_bundle_hash_matches');
  check(manifest.sources.length === 6, 'manifest_source_count');

  const api = loadShared();
  const nodeEngine = loadNodeEngine();
  const bundleEngine = loadBundleEngine();

  check(typeof api.parseTasteCompatibilityRequest === 'function', 'exports_parse');
  check(typeof api.runTasteCompatibilityPipeline === 'function', 'exports_pipeline');
  check(bundleEngine.TASTE_COMPATIBILITY_VERSION === nodeEngine.TASTE_COMPATIBILITY_VERSION, 'version_parity');

  // Request validation
  check(api.parseTasteCompatibilityRequest(null).ok === false, 'reject_null_body');
  check(api.parseTasteCompatibilityRequest([]).error === 'invalid_request', 'reject_array_body');
  check(api.parseTasteCompatibilityRequest({}).error === 'invalid_request', 'reject_empty_object');
  check(
    api.parseTasteCompatibilityRequest({ peer_user_id: 'not-a-uuid' }).error === 'invalid_peer',
    'reject_invalid_peer',
  );
  check(
    api.parseTasteCompatibilityRequest({
      peer_user_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      actor_id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    }).error === 'unexpected_field',
    'reject_actor_injection',
  );
  check(
    api.parseTasteCompatibilityRequest({
      peer_user_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      ratings: [{ media_id: 'trakt-movie-1', rating: 9 }],
    }).error === 'unexpected_field',
    'reject_rating_injection',
  );
  check(
    api.parseTasteCompatibilityRequest({
      peer_user_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      score: 99,
    }).error === 'unexpected_field',
    'reject_score_injection',
  );
  const okParse = api.parseTasteCompatibilityRequest({
    peer_user_id: 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA',
  });
  check(okParse.ok === true && okParse.peerUserId === 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'accept_peer_uuid');
  check(
    api.rejectSelfComparison('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    'reject_self_comparison',
  );

  // Hydration priority symmetry + balance
  const actor = [
    ...makeEntries(1, 3, 9, 'movie'),
    ...makeEntries(2, 3, 5, 'show'),
    { media_id: 'trakt-movie-42', media_type: 'movie', rating: 9 },
  ];
  const peer = [
    ...makeEntries(3, 3, 2, 'movie'),
    ...makeEntries(4, 3, 8, 'show'),
    { media_id: 'trakt-movie-42', media_type: 'movie', rating: 8 },
  ];
  const planA = api.planHydrationOrder(actor, peer);
  const planB = api.planHydrationOrder(peer, actor);
  check(
    JSON.stringify(planA.map((x) => x.mediaId)) === JSON.stringify(planB.map((x) => x.mediaId)),
    'hydration_order_actor_peer_symmetric',
  );
  check(planA[0].informative === true, 'hydration_prioritizes_informative');
  check(planA.find((x) => x.mediaId === 'trakt-movie-42')?.shared === true, 'shared_flag_set');
  const ids = api.hydrationMediaIds(planA);
  check(ids.length === new Set(ids).size, 'hydration_ids_deduped');

  // Engine input preserves rows without inventing genres
  const rows = api.buildEngineRows(
    [{ media_id: 'trakt-movie-1', media_type: 'movie', rating: 9 }],
    {},
  );
  check(rows.length === 1 && rows[0].media.genres.length === 0, 'preserve_row_without_metadata');
  const rowsHydrated = api.buildEngineRows(
    [{ media_id: 'trakt-movie-1', media_type: 'movie', rating: 9 }],
    { 'trakt-movie-1': { id: 'trakt-movie-1', genres: ['crime'], subgenres: [], overview: '' } },
  );
  check(rowsHydrated[0].media.genres[0] === 'crime', 'attach_hydrated_genres');

  // Exact Node vs bundle parity on identical snapshots
  const left = Array.from({ length: 10 }, (_, i) => ({
    id: `trakt-movie-${i + 1}`,
    mediaKind: 'movie',
    rating: 9,
    media: { genres: ['crime', 'thriller'], subgenres: ['gangster'], overview: 'x' },
  }));
  const right = left.map((row) => ({ ...row, rating: 8 }));
  const nodeResult = nodeEngine.calculateTasteCompatibility(left, right);
  const bundleResult = bundleEngine.calculateTasteCompatibility(left, right);
  check(JSON.stringify(nodeResult) === JSON.stringify(bundleResult), 'exact_engine_parity_node_bundle');
  const reversed = bundleEngine.calculateTasteCompatibility(right, left);
  check(JSON.stringify(bundleResult) === JSON.stringify(reversed), 'bundle_symmetry');

  // Response mapper allowlist + no leakage
  const unavailable = api.mapUnavailableResponse('1.0.1-offline');
  check(unavailable.status === 'unavailable', 'map_unavailable');
  check(unavailable.overall === null && unavailable.insights === null, 'unavailable_null_fields');
  check(api.assertSafePublicPayload(unavailable).length === 0, 'unavailable_safe');

  const availableMapped = api.mapEngineToPublicResponse(nodeResult, { metadataIncomplete: false });
  check(availableMapped.status === 'available', 'map_available');
  check(availableMapped.contract_version === 'tc009-1', 'contract_version');
  check(Number.isInteger(availableMapped.overall.score), 'overall_score_integer');
  check(!('counts' in (availableMapped.movies || {})), 'no_counts_in_public_movies');
  check(api.assertSafePublicPayload(availableMapped).length === 0, 'available_safe');

  const sparse = nodeEngine.calculateTasteCompatibility(left.slice(0, 2), right.slice(0, 2));
  const insuff = api.mapEngineToPublicResponse(sparse, { metadataIncomplete: false });
  check(insuff.status === 'insufficient_data', 'map_insufficient_ratings');
  check(insuff.insights.rating_signal_insufficient === true, 'rating_signal_flag');

  const insuffMeta = api.mapEngineToPublicResponse(sparse, { metadataIncomplete: true });
  check(insuffMeta.insights.metadata_incomplete === true, 'metadata_incomplete_flag');

  // Partial category must not become score 0
  const movieOnlyLeft = left;
  const movieOnlyRight = right;
  const movieOnly = nodeEngine.calculateTasteCompatibility(movieOnlyLeft, movieOnlyRight);
  const partialDto = api.mapEngineToPublicResponse(movieOnly, { metadataIncomplete: false });
  check(partialDto.shows.status === 'insufficient_data', 'show_category_insufficient');
  check(partialDto.shows.score === null, 'unavailable_category_not_zero');
  check(partialDto.insights.overall_partial === true, 'overall_partial_flag');

  // Pipeline: bilateral denied
  {
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: false }),
      fetchRatedMedia: async () => ({ ok: true, actorEntries: [], peerEntries: [] }),
      hydrate: async () => emptyHydrate([]),
      calculate: () => nodeResult,
    });
    check(result.kind === 'business' && result.body.status === 'unavailable', 'pipeline_permission_denied');
  }

  // Pipeline: successful retrieval + cache-style hydrate
  {
    const actorEntries = makeEntries(5, 8, 9, 'movie');
    const peerEntries = makeEntries(5, 8, 8, 'movie');
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({ ok: true, actorEntries, peerEntries }),
      hydrate: async (mediaIds) => {
        let h = emptyHydrate(mediaIds, { missing: 0, requested: mediaIds.length });
        for (const id of mediaIds) h = withMedia(h, id, ['crime']);
        h.freshHits = mediaIds.length;
        h.usable = mediaIds.length;
        return h;
      },
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    check(result.kind === 'business' && result.body.status === 'available', 'pipeline_success_available');
    check(api.assertSafePublicPayload(result.body).length === 0, 'pipeline_success_no_leak');
    check(!JSON.stringify(result.body).includes('trakt-movie-'), 'no_peer_media_id_leak');
  }

  // Insufficient rated history
  {
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({
        ok: true,
        actorEntries: makeEntries(6, 2, 9, 'movie'),
        peerEntries: makeEntries(6, 2, 9, 'movie'),
      }),
      hydrate: async (ids) => emptyHydrate(ids),
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    check(result.body.status === 'insufficient_data', 'pipeline_insufficient_history');
  }

  // Missing metadata still runs engine; may be insufficient_data or available via direct overlap
  {
    const shared = makeEntries(7, 10, 9, 'movie');
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({ ok: true, actorEntries: shared, peerEntries: shared }),
      hydrate: async (ids) => emptyHydrate(ids, { missing: ids.length }),
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    check(['available', 'insufficient_data'].includes(result.body.status), 'missing_metadata_handled');
    check(result.body.insights.metadata_incomplete === true, 'missing_metadata_flagged');
  }

  // Partial metadata
  {
    const actorEntries = makeEntries(8, 10, 9, 'movie');
    const peerEntries = makeEntries(8, 10, 8, 'movie');
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({ ok: true, actorEntries, peerEntries }),
      hydrate: async (ids) => {
        let h = emptyHydrate(ids);
        withMedia(h, ids[0], ['crime']);
        withMedia(h, ids[1], ['crime']);
        h.budgetExhausted = true;
        return h;
      },
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    check(result.body.insights.metadata_incomplete === true, 'partial_metadata_flag');
  }

  // Movie/show separation preserved through pipeline
  {
    const actorEntries = [
      ...makeEntries(9, 8, 9, 'movie'),
      ...makeEntries(10, 8, 9, 'show'),
    ];
    const peerEntries = [
      ...makeEntries(9, 8, 8, 'movie'),
      ...makeEntries(10, 8, 2, 'show'),
    ];
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({ ok: true, actorEntries, peerEntries }),
      hydrate: async (ids) => {
        let h = emptyHydrate(ids, { missing: 0 });
        for (const id of ids) withMedia(h, id, id.includes('show') ? ['drama'] : ['crime']);
        h.usable = ids.length;
        return h;
      },
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    check(result.body.movies.status === 'available', 'movies_separated_available');
    check(result.body.shows.status === 'available', 'shows_separated_available');
    check(result.body.insights.overall_partial === false, 'both_categories_not_partial');
  }

  // Trakt rate limiting / deadline flags
  {
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({
        ok: true,
        actorEntries: makeEntries(11, 8, 9, 'movie'),
        peerEntries: makeEntries(11, 8, 9, 'movie'),
      }),
      hydrate: async (ids) => emptyHydrate(ids, { rateLimited: true, missing: ids.length }),
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    check(result.body.insights.metadata_incomplete === true, 'trakt_rate_limit_flagged');
  }
  {
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({
        ok: true,
        actorEntries: makeEntries(12, 8, 9, 'movie'),
        peerEntries: makeEntries(12, 8, 9, 'movie'),
      }),
      hydrate: async (ids) => emptyHydrate(ids, { deadlineExceeded: true, missing: ids.length }),
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    check(result.body.insights.metadata_incomplete === true, 'hydrate_deadline_flagged');
  }

  // Permission revoked during hydration (final auth false)
  {
    let authCalls = 0;
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => {
        authCalls += 1;
        return { allowed: authCalls === 1 };
      },
      fetchRatedMedia: async () => ({
        ok: true,
        actorEntries: makeEntries(13, 8, 9, 'movie'),
        peerEntries: makeEntries(13, 8, 9, 'movie'),
      }),
      hydrate: async (ids) => {
        let h = emptyHydrate(ids, { missing: 0 });
        for (const id of ids) withMedia(h, id);
        h.usable = ids.length;
        return h;
      },
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    check(authCalls === 2, 'final_authorize_invoked');
    check(result.body.status === 'unavailable', 'permission_revoked_discards_score');
  }

  // User blocked during scoring (final auth false after calculate)
  {
    let phase = 0;
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => {
        phase += 1;
        return { allowed: phase < 2 };
      },
      fetchRatedMedia: async () => ({
        ok: true,
        actorEntries: makeEntries(14, 8, 9, 'movie'),
        peerEntries: makeEntries(14, 8, 9, 'movie'),
      }),
      hydrate: async (ids) => {
        let h = emptyHydrate(ids, { missing: 0 });
        for (const id of ids) withMedia(h, id);
        return h;
      },
      calculate: (l, r) => {
        // Simulate block mid-score: next authorize fails.
        return bundleEngine.calculateTasteCompatibility(l, r);
      },
    });
    check(result.body.status === 'unavailable', 'blocked_during_scoring_unavailable');
  }

  // Database / ratings failure
  {
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({ ok: false, status: 'error' }),
      hydrate: async () => emptyHydrate([]),
      calculate: () => nodeResult,
    });
    check(result.kind === 'error' && result.error === 'ratings_failed', 'database_ratings_failure');
  }

  // Hydrate failure
  {
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({
        ok: true,
        actorEntries: makeEntries(15, 5, 9, 'movie'),
        peerEntries: makeEntries(15, 5, 9, 'movie'),
      }),
      hydrate: async () => {
        throw new Error('boom');
      },
      calculate: () => nodeResult,
    });
    check(result.kind === 'error' && result.error === 'hydrate_failed', 'hydrate_throws');
  }

  // Deadline before response
  {
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      now: () => 2000,
      deadlineAtMs: 1000,
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({ ok: true, actorEntries: [], peerEntries: [] }),
      hydrate: async () => emptyHydrate([]),
      calculate: () => nodeResult,
    });
    check(result.kind === 'error' && result.error === 'deadline_exceeded', 'deadline_before_work');
  }

  // Title-level disclosure never present
  {
    const actorEntries = makeEntries(16, 8, 9, 'movie');
    const peerEntries = makeEntries(16, 8, 9, 'movie');
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({ ok: true, actorEntries, peerEntries }),
      hydrate: async (ids) => {
        let h = emptyHydrate(ids, { missing: 0 });
        for (const id of ids) withMedia(h, id);
        return h;
      },
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    const json = JSON.stringify(result.body);
    check(!/"titles?"\s*:/.test(json), 'no_title_disclosure_field');
    check(!/"shared_titles?"\s*:/.test(json), 'no_shared_title_list');
    check(!/"rating"\s*:/.test(json), 'no_raw_rating_field');
  }

  // Mobile adapter normalize — stub client to avoid Expo/RN ESM graph.
  const clientPath = path.join(root, 'src', 'services', 'supabase', 'client.js');
  require.cache[clientPath] = {
    id: clientPath,
    filename: clientPath,
    loaded: true,
    exports: { getSupabase: () => null },
    children: [],
    paths: [],
  };
  Object.keys(require.cache).forEach((key) => {
    if (key.endsWith(`${path.sep}tasteCompatibility.js`)) delete require.cache[key];
  });
  const mobile = require(path.join(root, 'src', 'services', 'supabase', 'tasteCompatibility.js'));
  const normalized = mobile.normalizeTasteCompatibilityResponse(availableMapped);
  check(normalized.status === 'available', 'mobile_normalize_available');
  check(normalized.insights.overallPartial === availableMapped.insights.overall_partial, 'mobile_insight_map');
  check(mobile.normalizeTasteCompatibilityResponse({ status: 'weird' }).status === 'unavailable', 'mobile_unknown_status');

  // Cache-hit path: hydrate returns usable without fetched
  {
    const actorEntries = makeEntries(17, 8, 9, 'movie');
    const peerEntries = makeEntries(17, 8, 8, 'movie');
    let fetched = 0;
    const result = await api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({ ok: true, actorEntries, peerEntries }),
      hydrate: async (ids) => {
        let h = emptyHydrate(ids, { missing: 0, fetched: 0, freshHits: ids.length, usable: ids.length });
        for (const id of ids) withMedia(h, id);
        fetched = h.fetched;
        return h;
      },
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    check(result.body.status === 'available', 'cache_hit_available');
    check(fetched === 0, 'cache_hit_no_fetch');
  }

  // Actor/peer reversal identical snapshots through pipeline mapper
  {
    const shared = makeEntries(18, 10, 9, 'movie');
    const build = async (leftEntries, rightEntries) => api.runTasteCompatibilityPipeline('a', 'b', {
      engineVersion: '1.0.1-offline',
      authorize: async () => ({ allowed: true }),
      fetchRatedMedia: async () => ({ ok: true, actorEntries: leftEntries, peerEntries: rightEntries }),
      hydrate: async (ids) => {
        let h = emptyHydrate(ids, { missing: 0 });
        for (const id of ids) withMedia(h, id);
        return h;
      },
      calculate: (l, r) => bundleEngine.calculateTasteCompatibility(l, r),
    });
    const forward = await build(shared, shared.map((e) => ({ ...e, rating: 8 })));
    const backward = await build(shared.map((e) => ({ ...e, rating: 8 })), shared);
    check(
      forward.body.overall.score === backward.body.overall.score,
      'pipeline_reversal_same_score',
    );
  }

  // Config.toml registers function
  const config = fs.readFileSync(path.join(root, 'supabase', 'config.toml'), 'utf8');
  check(/\[functions\.taste-compatibility\]/.test(config), 'config_registers_function');
  check(/verify_jwt\s*=\s*true/.test(config), 'config_verify_jwt');

  // Edge entry exists
  check(
    fs.existsSync(path.join(root, 'supabase', 'functions', 'taste-compatibility', 'index.ts')),
    'edge_entry_exists',
  );

  Module._extensions['.ts'] = previousTs;
  Module._extensions['.js'] = previousJs;

  console.log(`TC-009 taste-compatibility edge checks: ${passed}/${EXPECTED_ASSERTIONS} passed`);
  if (passed !== EXPECTED_ASSERTIONS) {
    console.error(`Assertion count mismatch: expected ${EXPECTED_ASSERTIONS}, got ${passed}`);
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
