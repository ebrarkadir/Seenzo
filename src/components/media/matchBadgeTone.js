/**
 * Presentation tones for Seenzo Match badges.
 * Does not alter Match calculation — maps an already-computed 0–100 index to UI colors.
 */

export const MATCH_BADGE_TONES = Object.freeze({
  high: Object.freeze({ background: '#123C2C', foreground: '#6EE7A0' }),
  good: Object.freeze({ background: '#40391C', foreground: '#FACC65' }),
  mid: Object.freeze({ background: '#452D1B', foreground: '#FDBA74' }),
  low: Object.freeze({ background: '#422326', foreground: '#FCA5A5' }),
});

/**
 * @param {number|null|undefined} percent Already-rounded Match index (0–100).
 * @returns {{ background: string, foreground: string }}
 */
export function matchBadgeTone(percent) {
  const value = Number(percent);
  if (!Number.isFinite(value)) {
    return MATCH_BADGE_TONES.low;
  }
  if (value >= 80) {
    return MATCH_BADGE_TONES.high;
  }
  if (value >= 60) {
    return MATCH_BADGE_TONES.good;
  }
  if (value >= 40) {
    return MATCH_BADGE_TONES.mid;
  }
  return MATCH_BADGE_TONES.low;
}
