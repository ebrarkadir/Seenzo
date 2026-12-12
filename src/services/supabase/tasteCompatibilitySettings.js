import { getSupabase } from './client';

export const TASTE_COMPATIBILITY_VISIBILITY = Object.freeze({
  EVERYONE: 'everyone',
  FOLLOWERS: 'followers',
  NOBODY: 'nobody',
});

const ALLOWED = new Set(Object.values(TASTE_COMPATIBILITY_VISIBILITY));

function markCoded(code, cause) {
  const failure = new Error(code);
  failure.code = code;
  failure.cause = cause;
  return failure;
}

export function normalizeTasteCompatibilityVisibility(value) {
  const next = String(value || '').trim().toLowerCase();
  return ALLOWED.has(next) ? next : TASTE_COMPATIBILITY_VISIBILITY.NOBODY;
}

/**
 * Owner-only read of taste_compatibility_settings via RLS.
 */
export async function fetchOwnTasteCompatibilityVisibility(userId) {
  const supabase = getSupabase();
  if (!supabase) {
    throw markCoded('config', new Error('config'));
  }
  if (!userId) {
    throw markCoded('auth', new Error('auth'));
  }

  const { data, error } = await supabase
    .from('taste_compatibility_settings')
    .select('visibility, updated_at')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw markCoded(error.code || 'settings_failed', error);
  }

  return {
    visibility: normalizeTasteCompatibilityVisibility(data?.visibility),
    updatedAt: data?.updated_at || null,
  };
}

/**
 * Owner-only update. Does not auto-create beyond existing trigger/backfill.
 */
export async function updateOwnTasteCompatibilityVisibility(userId, visibility) {
  const supabase = getSupabase();
  if (!supabase) {
    throw markCoded('config', new Error('config'));
  }
  if (!userId) {
    throw markCoded('auth', new Error('auth'));
  }
  const next = normalizeTasteCompatibilityVisibility(visibility);
  if (!ALLOWED.has(next)) {
    throw markCoded('invalid_visibility', new Error('invalid_visibility'));
  }

  const { data, error } = await supabase
    .from('taste_compatibility_settings')
    .upsert(
      {
        user_id: userId,
        visibility: next,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    )
    .select('visibility, updated_at')
    .single();

  if (error) {
    throw markCoded(error.code || 'settings_failed', error);
  }

  return {
    visibility: normalizeTasteCompatibilityVisibility(data?.visibility),
    updatedAt: data?.updated_at || null,
  };
}
