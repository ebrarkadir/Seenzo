-- TC-007 hardened: media_feature_cache RLS, grants, coordination, integrity.
begin;
select plan(34);

select ok(
  to_regprocedure('public.set_updated_at()') is not null,
  'public.set_updated_at() exists from earlier migration'
);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.media_feature_cache'::regclass),
  'media_feature_cache has row level security'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.media_feature_trakt_budget'::regclass),
  'media_feature_trakt_budget has row level security'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.media_feature_fetch_lease'::regclass),
  'media_feature_fetch_lease has row level security'
);

select results_eq(
  $$ select has_table_privilege('authenticated', 'public.media_feature_cache', 'SELECT') $$,
  array[false],
  'authenticated cannot select media_feature_cache'
);
select results_eq(
  $$ select has_table_privilege('authenticated', 'public.media_feature_cache', 'INSERT') $$,
  array[false],
  'authenticated cannot insert media_feature_cache'
);
select results_eq(
  $$ select has_table_privilege('anon', 'public.media_feature_cache', 'SELECT') $$,
  array[false],
  'anon cannot select media_feature_cache'
);
select results_eq(
  $$ select has_table_privilege('service_role', 'public.media_feature_cache', 'INSERT') $$,
  array[true],
  'service_role can insert media_feature_cache'
);

select results_eq(
  $$ select has_function_privilege('authenticated', 'public.media_feature_reserve_trakt_budget(text,integer,integer,integer,timestamptz)', 'EXECUTE') $$,
  array[false],
  'authenticated cannot execute reserve budget RPC'
);
select results_eq(
  $$ select has_function_privilege('anon', 'public.media_feature_reserve_trakt_budget(text,integer,integer,integer,timestamptz)', 'EXECUTE') $$,
  array[false],
  'anon cannot execute reserve budget RPC'
);
select results_eq(
  $$ select has_function_privilege('service_role', 'public.media_feature_reserve_trakt_budget(text,integer,integer,integer,timestamptz)', 'EXECUTE') $$,
  array[true],
  'service_role can execute reserve budget RPC'
);
select results_eq(
  $$ select has_function_privilege('authenticated', 'public.media_feature_set_trakt_cooldown(text,integer,timestamptz)', 'EXECUTE') $$,
  array[false],
  'authenticated cannot execute cooldown RPC'
);
select results_eq(
  $$ select has_function_privilege('authenticated', 'public.media_feature_try_fetch_lease(text,text,integer,timestamptz)', 'EXECUTE') $$,
  array[false],
  'authenticated cannot execute lease RPC'
);
select results_eq(
  $$ select has_function_privilege('authenticated', 'public.media_feature_release_fetch_lease(text,text)', 'EXECUTE') $$,
  array[false],
  'authenticated cannot execute release lease RPC'
);

set local role authenticated;
select throws_ok(
  $$
    insert into public.media_feature_cache (
      media_id, media_type, trakt_id, genres, subgenres, overview, completeness, expires_at
    ) values (
      'trakt-movie-1', 'movie', 1, array['drama'], '{}', null, 'partial', now() + interval '1 day'
    )
  $$,
  '42501',
  null,
  'authenticated direct insert denied'
);
reset role;

set local role anon;
select throws_ok(
  $$ select public.media_feature_reserve_trakt_budget('compatibility_metadata', 1, 300, 200, now()) $$,
  '42501',
  null,
  'anon cannot call coordination RPC'
);
reset role;

set local role service_role;

select throws_ok(
  $$
    insert into public.media_feature_cache (
      media_id, media_type, trakt_id, genres, subgenres, overview, completeness, expires_at
    ) values (
      'trakt-movie-9', 'show', 9, array['drama'], '{}', null, 'partial', now() + interval '1 day'
    )
  $$,
  '23514',
  null,
  'identity mismatch media_type/media_id rejected'
);

select throws_ok(
  $$
    insert into public.media_feature_cache (
      media_id, media_type, trakt_id, genres, subgenres, overview, completeness, expires_at
    ) values (
      'trakt-movie-2', 'movie', 2, '{}', '{}', null, 'complete', now() + interval '1 day'
    )
  $$,
  '23514',
  null,
  'inconsistent complete without genres rejected'
);

select lives_ok(
  $$
    insert into public.media_feature_cache (
      media_id, media_type, trakt_id, genres, subgenres, overview, completeness, expires_at
    ) values (
      'trakt-movie-3', 'movie', 3, array['drama'], '{}', null, 'partial', now() + interval '7 days'
    )
  $$,
  'valid partial row accepted'
);

select lives_ok(
  $$
    insert into public.media_feature_cache (
      media_id, media_type, trakt_id, genres, subgenres, overview, completeness, expires_at
    ) values (
      'trakt-show-4', 'show', 4, array['drama'], array['crime'], 'Overview text', 'complete', now() + interval '60 days'
    )
  $$,
  'valid complete row accepted'
);

select lives_ok(
  $$
    insert into public.media_feature_cache (
      media_id, media_type, trakt_id, genres, subgenres, overview, completeness, expires_at, last_error
    ) values (
      'trakt-movie-5', 'movie', 5, '{}', '{}', null, 'unavailable', now() + interval '1 day', 'trakt_404'
    )
  $$,
  'valid unavailable row accepted'
);

-- Trigger compatibility with set_updated_at
select lives_ok(
  $$
    update public.media_feature_cache
    set overview = null
    where media_id = 'trakt-movie-3'
  $$,
  'update trigger with set_updated_at succeeds'
);

-- Budget: grants, capacity, config change does not reset used, cooldown preserved
select results_eq(
  $$
    select granted from public.media_feature_reserve_trakt_budget('compat_budget_a', 5, 300, 10, '2026-12-11T00:00:00Z')
  $$,
  array[5],
  'budget grants requested amount within limit'
);

select results_eq(
  $$
    select granted from public.media_feature_reserve_trakt_budget('compat_budget_a', 10, 300, 10, '2026-12-11T00:00:00Z')
  $$,
  array[5],
  'budget cannot exceed remaining window capacity'
);

-- Different config mid-window must not reset consumed quota
select results_eq(
  $$
    select granted from public.media_feature_reserve_trakt_budget('compat_budget_a', 3, 600, 200, '2026-12-11T00:01:00Z')
  $$,
  array[0],
  'config change does not reset used quota in active window'
);

select is(
  public.media_feature_set_trakt_cooldown('compat_budget_a', 1200, '2026-12-11T00:02:00Z'),
  '2026-12-11T00:22:00Z'::timestamptz,
  'cooldown preserves long Retry-After (1200s) without 900s shortening'
);

select results_eq(
  $$
    select granted from public.media_feature_reserve_trakt_budget('compat_budget_a', 3, 300, 10, '2026-12-11T00:02:10Z')
  $$,
  array[0],
  'active cooldown blocks reservations'
);

-- Shorter later Retry-After must not shrink cooldown
select is(
  public.media_feature_set_trakt_cooldown('compat_budget_a', 30, '2026-12-11T00:02:20Z'),
  '2026-12-11T00:22:00Z'::timestamptz,
  'later shorter Retry-After does not shorten cooldown'
);

-- New window after expiry (and after cooldown ends) uses new config
select results_eq(
  $$
    select granted from public.media_feature_reserve_trakt_budget('compat_budget_a', 4, 300, 20, '2026-12-11T00:30:00Z')
  $$,
  array[4],
  'expired window+cooldown allows new reservation with new limit'
);

-- Lease acquire / conflict / expiry / ownership release
select ok(
  public.media_feature_try_fetch_lease('trakt-movie-3', 'holder-a', 8, '2026-12-11T00:00:00Z'),
  'lease acquired'
);
select ok(
  not public.media_feature_try_fetch_lease('trakt-movie-3', 'holder-b', 8, '2026-12-11T00:00:01Z'),
  'active lease blocks other holder'
);
select ok(
  public.media_feature_try_fetch_lease('trakt-movie-3', 'holder-a', 8, '2026-12-11T00:00:02Z'),
  'same holder can renew lease'
);
select ok(
  public.media_feature_try_fetch_lease('trakt-movie-3', 'holder-b', 8, '2026-12-11T00:00:11Z'),
  'expired lease can be taken over'
);
select lives_ok(
  $$ select public.media_feature_release_fetch_lease('trakt-movie-3', 'holder-b') $$,
  'lease release succeeds for owner'
);

reset role;

select * from finish();
rollback;
