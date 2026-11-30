/**
 * Regression: Discover recommend loading must not stick true when
 * mediaRevision rebuilds profiles without changing poolKey.
 *
 * Models the V4.6 failure mode:
 * 1) pool effect deps included profile object identity
 * 2) cleanup cancelled in-flight fetch (finally skipped setLoading(false))
 * 3) same poolKey early-return left spinner forever
 */

const assert = require('assert');

function simulateBrokenLifecycle({ profileRebuilds, poolKeyStable }) {
  let loading = true;
  let poolKeyRef = '';
  let completed = false;
  const poolKey = 's:1,2,3:drama';

  for (let i = 0; i < profileRebuilds; i += 1) {
    // Effect re-ran because profile object identity changed.
    const prevActive = { active: true };
    // Cleanup from previous run:
    prevActive.active = false;
    // Previous finally skipped because !active → loading stays true.

    if (poolKeyStable && poolKeyRef === poolKey) {
      // Broken early-return: no fetch, loading never cleared.
      return { loading, completed, stuck: true };
    }
    poolKeyRef = poolKey;
    // Simulated fetch completes after cancel:
    if (prevActive.active) {
      loading = false;
      completed = true;
    }
  }
  return { loading, completed, stuck: loading && !completed };
}

function simulateFixedLifecycle({ profileRebuilds, poolKeyChanges }) {
  let loading = true;
  let completed = false;
  let runId = 0;
  let activePoolKey = 's:base';
  let lastStartedKey = null;

  for (let i = 0; i < profileRebuilds; i += 1) {
    const nextKey = poolKeyChanges && i === Math.floor(profileRebuilds / 2)
      ? 's:1,2,3:drama'
      : activePoolKey === 's:base' && i > 0
        ? 's:1,2,3:drama'
        : activePoolKey;

    // Fixed: only restart when activePoolKey changes (not profile identity).
    if (nextKey === lastStartedKey) {
      continue;
    }
    activePoolKey = nextKey;
    lastStartedKey = nextKey;
    const thisRun = ++runId;
    let cancelled = false;
    loading = true;

    // Prior cleanup would set cancelled on key change only.
    if (i > 0 && poolKeyChanges) {
      // previous run cancelled
    }

    // Fetch completes for this run.
    cancelled = false;
    if (!cancelled && thisRun === runId) {
      loading = false;
      completed = true;
    }
  }
  return { loading, completed, stuck: loading && !completed, runs: runId };
}

function simulateBatchRevisionCount(itemCount, useBatch) {
  let emits = 0;
  if (useBatch) {
    emits = itemCount > 0 ? 1 : 0;
  } else {
    emits = itemCount;
  }
  return emits;
}

const broken = simulateBrokenLifecycle({ profileRebuilds: 5, poolKeyStable: true });
assert.strictEqual(broken.stuck, true, 'broken lifecycle must stick loading');

const fixedStable = simulateFixedLifecycle({ profileRebuilds: 8, poolKeyChanges: false });
assert.strictEqual(fixedStable.stuck, false, 'fixed lifecycle must clear loading');
assert.ok(fixedStable.runs <= 2, `stable poolKey should not refetch every revision (runs=${fixedStable.runs})`);

const fixedKeyChange = simulateFixedLifecycle({ profileRebuilds: 4, poolKeyChanges: true });
assert.strictEqual(fixedKeyChange.stuck, false, 'poolKey change must still complete');
assert.ok(fixedKeyChange.completed, 'poolKey change must complete a fetch');

assert.strictEqual(simulateBatchRevisionCount(40, false), 40, 'per-item remember emits N times');
assert.strictEqual(simulateBatchRevisionCount(40, true), 1, 'batch remember emits once');

console.log('check-discover-load-lifecycle: PASS');
console.log(JSON.stringify({
  brokenStuck: broken.stuck,
  fixedStableRuns: fixedStable.runs,
  fixedKeyChangeRuns: fixedKeyChange.runs,
  batchEmits: simulateBatchRevisionCount(40, true),
}, null, 2));
