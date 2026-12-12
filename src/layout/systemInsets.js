import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Bottom padding that clears Android/iOS system bars under edge-to-edge.
 *
 * Use on stack/modal scroll content and absolute bottom chrome that sits in the
 * full window. Do NOT add this on tab scenes — the tab bar already consumes
 * `insets.bottom` via `(tabs)/_layout.js`.
 */
export function systemBottomPadding(insetBottom, extra = 0) {
  const bottom = typeof insetBottom === 'number' && Number.isFinite(insetBottom)
    ? Math.max(0, insetBottom)
    : 0;
  const base = typeof extra === 'number' && Number.isFinite(extra) ? Math.max(0, extra) : 0;
  return bottom + base;
}

export function useSystemBottomPadding(extra = 0) {
  const insets = useSafeAreaInsets();
  return systemBottomPadding(insets.bottom, extra);
}
