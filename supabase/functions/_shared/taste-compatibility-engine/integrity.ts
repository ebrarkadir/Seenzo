/**
 * Verify the committed ESM bundle still matches the generated integrity stamp.
 * Prevents silent drift from frozen Compatibility V1.0.1 sources.
 */
import { TASTE_COMPATIBILITY_BUNDLE_SHA256 } from './bundleIntegrity.generated.ts';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyBundleBytes(bundleBytes: Uint8Array): Promise<{
  ok: boolean;
  expected: string;
  actual: string;
}> {
  const expected = TASTE_COMPATIBILITY_BUNDLE_SHA256;
  const actual = await sha256Hex(bundleBytes);
  return { ok: expected === actual, expected, actual };
}

export { TASTE_COMPATIBILITY_BUNDLE_SHA256 };
