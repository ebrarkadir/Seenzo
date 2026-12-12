/**
 * TC-007 hardened media feature cache unit tests.
 * Explicit expected assertion total — never passed/passed.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const sharedDir = path.join(root, 'supabase', 'functions', '_shared', 'media-feature-cache');
const EXPECTED_ASSERTIONS = 78;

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
  return previousJs(module, filename);
};

let passed = 0;
function check(condition, label, detail) {
  assert.ok(condition, detail ? `${label}: ${detail}` : label);
  passed += 1;
}

function loadApi() {
  Object.keys(require.cache).forEach((key) => {
    if (key.startsWith(sharedDir)) delete require.cache[key];
  });
  return require(path.join(sharedDir, 'index.ts'));
}

function partialRecord(identity, now, ttlSeconds, extra = {}) {
  return {
    media_id: identity.mediaId || identity,
    media_type: identity.mediaType || (String(identity).includes('show') ? 'show' : 'movie'),
    trakt_id: identity.traktId || Number(String(identity).split('-').pop()),
    genres: ['drama'],
    subgenres: [],
    overview: null,
    completeness: 'partial',
    metadata_schema_version: 'mfc-1',
    fetched_at: new Date(now).toISOString(),
    expires_at: new Date(now + ttlSeconds * 1000).toISOString(),
    last_error: null,
    ...extra,
  };
}

async function run() {
  const api = loadApi();
  const {
    createMediaFeatureCacheConfig,
    createMemoryMediaFeatureCacheRepository,
    createTraktFeatureFetcher,
    hydrateMediaFeatures,
    parseMediaId,
    dedupeMediaIds,
    deriveCompleteness,
    buildRecordFromTraktPayload,
    parseRetryAfterHeader,
    parseProviderStringList,
    shouldWriteCacheRecord,
    MEDIA_FEATURE_CACHE_HARD_LIMITS,
  } = api;

  // --- Identity ---
  check(parseMediaId('trakt-movie-1')?.mediaType === 'movie', 'movie identity');
  check(parseMediaId('trakt-show-1')?.mediaType === 'show', 'show identity');
  check(parseMediaId('trakt-movie-1').mediaId !== parseMediaId('trakt-show-1').mediaId, 'movie/show separation');
  check(parseMediaId('trakt-movie-0') === null, 'reject zero id');
  check(dedupeMediaIds(['trakt-movie-1', 'trakt-movie-1', 'bad']).length === 1, 'dedupe');

  // --- Completeness / list parsing ---
  check(deriveCompleteness(['drama'], [], null) === 'partial', 'partial');
  check(deriveCompleteness(['drama'], ['noir'], null) === 'complete', 'complete subgenres');
  check(parseProviderStringList('drama', 32, 'invalid_genres').ok === false, 'reject malformed genres string');
  check(parseProviderStringList([{ foo: 1 }], 32, 'invalid_genres').ok === false, 'reject malformed genre objects');
  check(parseProviderStringList(null, 32, 'invalid_genres').ok === true, 'null genres is missing not invalid');

  const identity50 = parseMediaId('trakt-movie-50');
  const cfgTtl = createMediaFeatureCacheConfig();
  check(
    buildRecordFromTraktPayload(identity50, { ids: { trakt: 50 }, genres: 'drama' }, 'mfc-1', Date.now(), cfgTtl).error === 'invalid_genres',
    'build rejects malformed genres',
  );
  check(
    buildRecordFromTraktPayload(identity50, { ids: { trakt: 50 }, genres: [] }, 'mfc-1', Date.now(), cfgTtl).error === 'missing_genres',
    'empty genres is missing_genres not unavailable write',
  );
  check(
    buildRecordFromTraktPayload(identity50, { ids: { trakt: 99 }, genres: ['drama'] }, 'mfc-1', Date.now(), cfgTtl).error === 'mismatched_trakt_id',
    'mismatched identity',
  );

  // --- Retry-After parsing ---
  const now = Date.parse('2026-12-11T12:00:00.000Z');
  check(parseRetryAfterHeader('120', now) === 120, 'Retry-After delta-seconds');
  check(parseRetryAfterHeader('0', now) === 0, 'Retry-After zero preserved');
  const httpDate = 'Fri, 11 Dec 2026 12:05:00 GMT';
  check(parseRetryAfterHeader(httpDate, now) === 300, 'Retry-After HTTP-date', String(parseRetryAfterHeader(httpDate, now)));
  check(parseRetryAfterHeader('not-a-date', now) === null, 'invalid Retry-After');

  // --- shouldWriteCacheRecord ---
  const complete = {
    ...partialRecord('trakt-movie-1', now, 1000),
    genres: ['drama'],
    subgenres: ['crime'],
    overview: 'Overview text',
    completeness: 'complete',
  };
  const partial = partialRecord('trakt-movie-1', now, 1000);
  const unavailable = {
    ...partialRecord('trakt-movie-1', now, 1000),
    genres: [],
    subgenres: [],
    overview: null,
    completeness: 'unavailable',
    last_error: 'trakt_404',
  };
  check(shouldWriteCacheRecord(complete, partial) === false, 'do not overwrite complete with partial');
  check(shouldWriteCacheRecord(partial, complete) === true, 'upgrade partial to complete');
  check(shouldWriteCacheRecord(complete, unavailable, { confirmedNotFound: false }) === false, 'no unconfirmed unavailable overwrite');
  check(shouldWriteCacheRecord(null, unavailable, { confirmedNotFound: false }) === false, 'no unconfirmed negative cache create');
  check(shouldWriteCacheRecord(null, unavailable, { confirmedNotFound: true }) === true, 'confirmed 404 may negative-cache');

  // --- Config caps ---
  const capped = createMediaFeatureCacheConfig({}, { maxTraktFetchesPerAnalysis: 999, maxConcurrency: 99 });
  check(capped.maxTraktFetchesPerAnalysis === MEDIA_FEATURE_CACHE_HARD_LIMITS.maxTraktFetchesPerAnalysis.max, 'fetch hard cap');
  check(capped.maxConcurrency === MEDIA_FEATURE_CACHE_HARD_LIMITS.maxConcurrency.max, 'concurrency hard cap');

  const config = createMediaFeatureCacheConfig({}, {
    maxTraktFetchesPerAnalysis: 12,
    maxConcurrency: 3,
    hydrationDeadlineMs: 8000,
    fetchTimeoutMs: 3000,
    budgetLimitPerWindow: 200,
    budgetWindowSeconds: 300,
    leaseTtlSeconds: 8,
  });

  const mockTrakt = (handler) => async (identity, cfg, options) => handler(identity, cfg, options);

  // Fresh hit without HTTP
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    await repo.upsert({
      ...partialRecord('trakt-movie-10', t, 86400, {
        subgenres: ['crime'],
        overview: 'Fresh overview text for theme tokens here.',
        completeness: 'complete',
      }),
    });
    let httpCalls = 0;
    const result = await hydrateMediaFeatures(['trakt-movie-10'], {
      repository: repo,
      config,
      now: () => t,
      traktFetch: mockTrakt(async () => { httpCalls += 1; throw new Error('no'); }),
    });
    check(httpCalls === 0 && result.freshHits === 1 && result.fetched === 0, 'fresh hit skips HTTP');
  }

  // Expired refresh
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    await repo.upsert(partialRecord('trakt-show-20', t - 10 * 86400000, -1));
    const result = await hydrateMediaFeatures(['trakt-show-20'], {
      repository: repo,
      config,
      now: () => t,
      traktFetch: mockTrakt(async (identity) => ({
        ok: true,
        confirmedNotFound: false,
        record: {
          ...partialRecord(identity, t, config.completeTtlSeconds, {
            subgenres: ['sitcom'],
            overview: 'Refreshed overview with enough length for tokens.',
            completeness: 'complete',
          }),
        },
      })),
    });
    check(result.fetched === 1 && result.items['trakt-show-20'].status === 'fresh', 'expired refreshed');
  }

  // Partial usable
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    const result = await hydrateMediaFeatures(['trakt-movie-30'], {
      repository: repo,
      config,
      now: () => t,
      traktFetch: mockTrakt(async (identity) => ({
        ok: true,
        confirmedNotFound: false,
        record: partialRecord(identity, t, config.partialTtlSeconds),
      })),
    });
    check(result.usable === 1 && result.items['trakt-movie-30'].record.completeness === 'partial', 'partial usable');
  }

  // Confirmed 404 only
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    const result = await hydrateMediaFeatures(['trakt-movie-404'], {
      repository: repo,
      config,
      now: () => t,
      traktFetch: mockTrakt(async (identity) => ({
        ok: true,
        confirmedNotFound: true,
        record: {
          ...partialRecord(identity, t, config.unavailableTtlSeconds),
          genres: [],
          subgenres: [],
          overview: null,
          completeness: 'unavailable',
          last_error: 'trakt_404',
        },
      })),
    });
    check(result.items['trakt-movie-404'].status === 'unavailable', '404 negative cached');
    check(result.items['trakt-movie-404'].media === null, '404 has no media');
  }

  // Timeout preserves stale
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    await repo.upsert({
      ...partialRecord('trakt-movie-40', t - 90 * 86400000, -1, {
        genres: ['horror'],
        overview: 'Stale but valid overview text content.',
        completeness: 'complete',
        subgenres: ['slash'],
      }),
    });
    const result = await hydrateMediaFeatures(['trakt-movie-40'], {
      repository: repo,
      config,
      now: () => t,
      traktFetch: mockTrakt(async () => ({
        ok: false, code: 'timeout', retryAfterSeconds: null, httpStatus: null, confirmedNotFound: false,
      })),
    });
    check(result.items['trakt-movie-40'].status === 'stale', 'timeout keeps stale');
    check(repo.rows.get('trakt-movie-40').genres.includes('horror'), 'row preserved on timeout');
  }

  // Missing genres must not overwrite stale / must not create unavailable
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    await repo.upsert({
      ...partialRecord('trakt-movie-41', t - 90 * 86400000, -1, {
        genres: ['fantasy'],
        subgenres: ['high-fantasy'],
        overview: 'Keep me.',
        completeness: 'complete',
      }),
    });
    const result = await hydrateMediaFeatures(['trakt-movie-41'], {
      repository: repo,
      config,
      now: () => t,
      traktFetch: mockTrakt(async () => ({
        ok: false, code: 'missing_genres', retryAfterSeconds: null, httpStatus: 200, confirmedNotFound: false,
      })),
    });
    check(result.items['trakt-movie-41'].media.genres.includes('fantasy'), 'missing_genres preserves stale');
    check(repo.rows.get('trakt-movie-41').completeness === 'complete', 'cache not replaced with unavailable');
  }

  // Malformed genres via real fetcher
  {
    const fetcher = createTraktFeatureFetcher({
      clientId: 'test-client',
      now: () => Date.now(),
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ ids: { trakt: 42 }, genres: 'drama', title: 'Bad' }),
      }),
    });
    const out = await fetcher(parseMediaId('trakt-movie-42'), config);
    check(out.ok === false && out.code === 'invalid_genres', 'fetcher rejects malformed genres');
  }

  // Partial must not overwrite complete stale
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    await repo.upsert({
      ...partialRecord('trakt-movie-43', t - 90 * 86400000, -1, {
        genres: ['fantasy'],
        subgenres: ['epic'],
        overview: 'Rich stale overview text.',
        completeness: 'complete',
      }),
    });
    const result = await hydrateMediaFeatures(['trakt-movie-43'], {
      repository: repo,
      config,
      now: () => t,
      traktFetch: mockTrakt(async (identity) => ({
        ok: true,
        confirmedNotFound: false,
        record: partialRecord(identity, t, config.partialTtlSeconds, { genres: ['drama'] }),
      })),
    });
    check(repo.rows.get('trakt-movie-43').completeness === 'complete', 'complete stale not overwritten by partial');
    check(result.items['trakt-movie-43'].record.completeness === 'complete', 'response keeps complete');
  }

  // 429 cooldown — preserve long Retry-After, no same-analysis retry
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    let calls = 0;
    const ids = Array.from({ length: 5 }, (_, i) => `trakt-movie-${110 + i}`);
    const result = await hydrateMediaFeatures(ids, {
      repository: repo,
      config: createMediaFeatureCacheConfig({}, { maxConcurrency: 1, maxTraktFetchesPerAnalysis: 12 }),
      now: () => t,
      holderId: 'holder-429',
      traktFetch: mockTrakt(async () => {
        calls += 1;
        return {
          ok: false,
          code: 'trakt_429',
          retryAfterSeconds: 1200,
          httpStatus: 429,
          confirmedNotFound: false,
        };
      }),
    });
    check(result.rateLimited === true, '429 rateLimited');
    check(calls === 1, 'no retry after 429 in same analysis', `calls=${calls}`);
    check(repo.budget.cooldownUntil - t >= 1200_000, 'cooldown preserves 1200s Retry-After');

    // Shorter subsequent cooldown must not shrink
    const until = await repo.setCooldown(30, config, new Date(t + 1000).toISOString());
    check(Date.parse(until) - t >= 1200_000, 'shorter Retry-After does not shrink cooldown');

    const second = await hydrateMediaFeatures(['trakt-movie-200'], {
      repository: repo,
      config,
      now: () => t + 2000,
      traktFetch: mockTrakt(async () => { throw new Error('blocked'); }),
    });
    check(second.rateLimited && second.fetched === 0, 'cooldown blocks next analysis');
  }

  // HTTP-date Retry-After through fetcher
  {
    const fetcher = createTraktFeatureFetcher({
      clientId: 'test-client',
      now: () => now,
      fetchImpl: async () => ({
        ok: false,
        status: 429,
        headers: { get: (name) => (String(name).toLowerCase() === 'retry-after' ? httpDate : null) },
        json: async () => ({}),
      }),
    });
    const out = await fetcher(parseMediaId('trakt-movie-201'), config);
    check(out.ok === false && out.retryAfterSeconds === 300, 'fetcher parses HTTP-date Retry-After');
  }

  // Distributed budget: config change does not reset used
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t0 = Date.parse('2026-12-11T00:00:00.000Z');
    const cfgA = createMediaFeatureCacheConfig({}, { budgetLimitPerWindow: 10, budgetWindowSeconds: 300 });
    const cfgB = createMediaFeatureCacheConfig({}, { budgetLimitPerWindow: 200, budgetWindowSeconds: 600 });
    const a = await repo.reserveBudget(5, cfgA, new Date(t0).toISOString());
    check(a.granted === 5, 'budget A grants 5');
    const b = await repo.reserveBudget(3, cfgB, new Date(t0 + 60_000).toISOString());
    check(
      b.granted === 3 && repo.budget.used === 8 && repo.budget.limit === 10,
      'config B does not reset used or adopt higher mid-window limit',
      `used=${repo.budget.used} granted=${b.granted} limit=${repo.budget.limit}`,
    );
    const c = await repo.reserveBudget(5, cfgA, new Date(t0 + 60_000).toISOString());
    check(c.granted === 2 && repo.budget.used === 10, 'remaining capacity still under original window limit', `granted=${c.granted}`);
  }

  // Concurrent callers with different configs share quota
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t0 = Date.parse('2026-12-11T01:00:00.000Z');
    repo.budget.windowStartedAt = t0;
    repo.budget.windowSeconds = 300;
    repo.budget.limit = 10;
    repo.budget.used = 0;
    const cfgLow = createMediaFeatureCacheConfig({}, { budgetLimitPerWindow: 10, budgetWindowSeconds: 300 });
    const cfgHigh = createMediaFeatureCacheConfig({}, { budgetLimitPerWindow: 200, budgetWindowSeconds: 900 });
    const [x, y] = await Promise.all([
      repo.reserveBudget(6, cfgLow, new Date(t0 + 1000).toISOString()),
      repo.reserveBudget(6, cfgHigh, new Date(t0 + 1000).toISOString()),
    ]);
    check(x.granted + y.granted === 10, 'concurrent different configs share fixed window quota', `${x.granted}+${y.granted}`);
    check(repo.budget.used === 10, 'used is 10 after concurrent reserves');
  }

  // Fixed-window boundary: after expiry, new window with new limit
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t0 = Date.parse('2026-12-11T02:00:00.000Z');
    await repo.reserveBudget(10, createMediaFeatureCacheConfig({}, { budgetLimitPerWindow: 10, budgetWindowSeconds: 300 }), new Date(t0).toISOString());
    const after = await repo.reserveBudget(
      4,
      createMediaFeatureCacheConfig({}, { budgetLimitPerWindow: 20, budgetWindowSeconds: 300 }),
      new Date(t0 + 301_000).toISOString(),
    );
    check(after.granted === 4 && repo.budget.limit === 20, 'window boundary opens new limit');
  }

  // Hydration budget 12
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    let calls = 0;
    const ids = Array.from({ length: 40 }, (_, i) => `trakt-movie-${300 + i}`);
    const result = await hydrateMediaFeatures(ids, {
      repository: repo,
      config,
      now: () => t,
      traktFetch: mockTrakt(async (identity) => {
        calls += 1;
        return { ok: true, confirmedNotFound: false, record: partialRecord(identity, t, 10000) };
      }),
    });
    check(calls === 12 && result.budgetExhausted && result.requested === 40, 'fetch budget 12', `calls=${calls}`);
    check(result.missing === 28, 'unfetched explicitly missing');
  }

  // Concurrency <= 3
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    let inFlight = 0;
    let maxInFlight = 0;
    const ids = Array.from({ length: 9 }, (_, i) => `trakt-show-${400 + i}`);
    await hydrateMediaFeatures(ids, {
      repository: repo,
      config: createMediaFeatureCacheConfig({}, { maxConcurrency: 3, maxTraktFetchesPerAnalysis: 9 }),
      now: () => t,
      traktFetch: mockTrakt(async (identity) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 20));
        inFlight -= 1;
        return { ok: true, confirmedNotFound: false, record: partialRecord(identity, t, 10000) };
      }),
    });
    check(maxInFlight <= 3, 'concurrency <= 3', `max=${maxInFlight}`);
  }

  // Real elapsed-time deadline with bounded in-flight HTTP (no nested assertions)
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    let sawNonPositiveRemaining = false;
    let calls = 0;
    const ids = Array.from({ length: 6 }, (_, i) => `trakt-movie-${520 + i}`);
    const startedAt = Date.now();
    const result = await hydrateMediaFeatures(ids, {
      repository: repo,
      config: createMediaFeatureCacheConfig({}, {
        maxTraktFetchesPerAnalysis: 6,
        maxConcurrency: 1,
        hydrationDeadlineMs: 1000,
        fetchTimeoutMs: 3000,
      }),
      now: () => Date.now(),
      traktFetch: mockTrakt(async (identity, cfg, options) => {
        calls += 1;
        const remaining = (options?.deadlineAtMs ?? 0) - Date.now();
        if (remaining <= 0) sawNonPositiveRemaining = true;
        await new Promise((r) => setTimeout(r, 350));
        return { ok: true, confirmedNotFound: false, record: partialRecord(identity, Date.now(), 10000) };
      }),
    });
    const elapsed = Date.now() - startedAt;
    check(result.deadlineExceeded === true, 'real clock deadline exceeded');
    check(result.fetched <= 3, 'few fetches before deadline', `fetched=${result.fetched}`);
    check(sawNonPositiveRemaining === false, 'no HTTP started after deadline remaining<=0');
    check(elapsed < 4000, 'deadline bounds wall time', `elapsed=${elapsed}`);
    check(calls === result.fetched, 'call count matches fetched under deadline', `calls=${calls} fetched=${result.fetched}`);
  }

  // Large history with cache hits — no 80 truncate
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    const ids = Array.from({ length: 100 }, (_, i) => `trakt-movie-${600 + i}`);
    for (let i = 0; i < 90; i += 1) {
      await repo.upsert(partialRecord(ids[i], t, 86400));
    }
    let calls = 0;
    const result = await hydrateMediaFeatures(ids, {
      repository: repo,
      config,
      now: () => t,
      traktFetch: mockTrakt(async (identity) => {
        calls += 1;
        return { ok: true, confirmedNotFound: false, record: partialRecord(identity, t, 86400) };
      }),
    });
    check(result.requested === 100 && calls === 10 && result.usable === 100, 'large history cache-first');
  }

  // Single-flight: two simultaneous hydrates → exactly one provider fetch
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const flight = new Map();
    let calls = 0;
    const fetchFn = mockTrakt(async (identity) => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 80));
      return { ok: true, confirmedNotFound: false, record: partialRecord(identity, Date.now(), 10000) };
    });
    const cfg = createMediaFeatureCacheConfig({}, { maxTraktFetchesPerAnalysis: 2, maxConcurrency: 2 });
    await Promise.all([
      hydrateMediaFeatures(['trakt-movie-701'], {
        repository: repo, config: cfg, now: () => Date.now(), holderId: 'a', flightRegistry: flight, traktFetch: fetchFn,
      }),
      hydrateMediaFeatures(['trakt-movie-701'], {
        repository: repo, config: cfg, now: () => Date.now(), holderId: 'b', flightRegistry: flight, traktFetch: fetchFn,
      }),
    ]);
    check(calls === 1, 'single-flight one provider fetch', `calls=${calls}`);
    check(repo.rows.has('trakt-movie-701'), 'shared flight populated cache');
  }

  // Lease ownership / expiry / failed holder does not leave stale write from loser
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    const leased = await repo.tryLease('trakt-movie-702', 'owner', config, new Date(t).toISOString());
    check(leased === true, 'lease owner acquired');
    const blocked = await repo.tryLease('trakt-movie-702', 'other', config, new Date(t + 1).toISOString());
    check(blocked === false, 'non-owner blocked');
    await repo.releaseLease('trakt-movie-702', 'stranger');
    check(repo.leases.has('trakt-movie-702'), 'non-owner cannot release');
    await repo.releaseLease('trakt-movie-702', 'owner');
    check(!repo.leases.has('trakt-movie-702'), 'owner released lease');

    await repo.tryLease('trakt-movie-703', 'old', config, new Date(t).toISOString());
    const takeover = await repo.tryLease(
      'trakt-movie-703',
      'new',
      config,
      new Date(t + config.leaseTtlSeconds * 1000 + 1).toISOString(),
    );
    check(takeover === true, 'expired lease takeover');
  }

  // Failed lease holder: second caller waits and reads winner's write
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const flight = new Map();
    let calls = 0;
    const cfg = createMediaFeatureCacheConfig({}, { maxTraktFetchesPerAnalysis: 2, maxConcurrency: 1, leaseTtlSeconds: 8 });
    // Pre-hold lease so first hydrate path still uses flight; simulate cross-isolate by holding lease briefly
    const t = Date.now();
    await repo.tryLease('trakt-movie-704', 'external', cfg, new Date(t).toISOString());
    const result = await hydrateMediaFeatures(['trakt-movie-704'], {
      repository: repo,
      config: cfg,
      now: () => Date.now(),
      holderId: 'local',
      flightRegistry: flight,
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
      traktFetch: mockTrakt(async (identity) => {
        calls += 1;
        return { ok: true, confirmedNotFound: false, record: partialRecord(identity, Date.now(), 10000) };
      }),
    });
    // Lease blocked → no fetch by local; missing unless external wrote
    check(calls === 0, 'lease holder failure path skips fetch', `calls=${calls}`);
    check(result.items['trakt-movie-704'].status === 'miss', 'blocked lease remains miss without cache row');
  }

  // Coverage honesty
  {
    const repo = createMemoryMediaFeatureCacheRepository();
    const t = Date.now();
    const result = await hydrateMediaFeatures(['trakt-movie-800', 'trakt-movie-801'], {
      repository: repo,
      config: createMediaFeatureCacheConfig({}, { maxTraktFetchesPerAnalysis: 1 }),
      now: () => t,
      traktFetch: mockTrakt(async (identity) => ({
        ok: true, confirmedNotFound: false, record: partialRecord(identity, t, 10000),
      })),
    });
    check(result.usable === 1 && result.missing === 1 && result.budgetExhausted, 'explicit incomplete coverage');
  }

  // Migration static security + set_updated_at reference
  const migration = fs.readFileSync(
    path.join(root, 'supabase', 'migrations', '20261211140000_media_feature_cache.sql'),
    'utf8',
  );
  const tracking = fs.readFileSync(
    path.join(root, 'supabase', 'migrations', '20261114153000_create_tracking_schema.sql'),
    'utf8',
  );
  check(tracking.includes('create or replace function public.set_updated_at()'), 'set_updated_at defined earlier');
  check(migration.includes('execute function public.set_updated_at()'), 'new table uses set_updated_at trigger');
  check(migration.includes('enable row level security'), 'RLS enabled');
  check(migration.includes('revoke all on table public.media_feature_cache from public, anon, authenticated'), 'cache revoke');
  check(!/create policy/i.test(migration), 'no client policies');
  check(migration.includes('Configuration changes must NOT reset consumed quota mid-window'), 'budget hardening comment');
  check(migration.includes('86400'), 'cooldown allows long Retry-After up to 24h');
  check(!migration.includes('least(900'), 'cooldown no longer shortens at 900s');
  check(!migration.includes('user_id'), 'no user_id in migration');

  // pgTAP plan matches file assertion count (static)
  const pgtap = fs.readFileSync(
    path.join(root, 'supabase', 'tests', 'database', 'media_feature_cache_security.test.sql'),
    'utf8',
  );
  const planMatch = pgtap.match(/select\s+plan\((\d+)\)/i);
  const assertCalls = (pgtap.match(/\bselect\s+(ok|is|isnt|results_eq|throws_ok|lives_ok|is_empty|isnt_empty)\s*\(/gi) || []).length;
  check(planMatch != null, 'pgTAP has plan()');
  check(Number(planMatch[1]) === assertCalls, 'pgTAP plan matches assertion count', `plan=${planMatch[1]} asserts=${assertCalls}`);

  if (passed !== EXPECTED_ASSERTIONS) {
    throw new Error(`assertion count mismatch: expected ${EXPECTED_ASSERTIONS}, got ${passed}`);
  }
  console.log(`TC-007 media feature cache checks: ${passed}/${EXPECTED_ASSERTIONS} passed`);
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  if (previousTs) Module._extensions['.ts'] = previousTs;
  else delete Module._extensions['.ts'];
  Module._extensions['.js'] = previousJs;
});
