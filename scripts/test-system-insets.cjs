const assert = require('assert');

// Keep in sync with src/layout/systemInsets.js — pure padding math only.
function systemBottomPadding(insetBottom, extra = 0) {
  const bottom = typeof insetBottom === 'number' && Number.isFinite(insetBottom)
    ? Math.max(0, insetBottom)
    : 0;
  const base = typeof extra === 'number' && Number.isFinite(extra) ? Math.max(0, extra) : 0;
  return bottom + base;
}

function check(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`fail - ${name}`);
    throw error;
  }
}

check('adds system inset to extra padding', () => {
  assert.strictEqual(systemBottomPadding(48, 24), 72);
});

check('gesture-sized inset still clears chrome', () => {
  assert.strictEqual(systemBottomPadding(24, 16), 40);
});

check('zero inset keeps only extra', () => {
  assert.strictEqual(systemBottomPadding(0, 32), 32);
});

check('ignores negative inset', () => {
  assert.strictEqual(systemBottomPadding(-10, 12), 12);
});

check('guards non-finite values', () => {
  assert.strictEqual(systemBottomPadding(Number.NaN, 8), 8);
  assert.strictEqual(systemBottomPadding(20, Number.NaN), 20);
  assert.strictEqual(systemBottomPadding(undefined, 8), 8);
});

console.log('system insets tests passed');
