-- TC-008: Taste Compatibility privacy, bilateral auth, service-role rating fetch.
begin;
select plan(49);

-- Fixtures
insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@example.com'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@example.com'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'c@example.com'),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'd@example.com'),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'e@example.com')
on conflict (id) do nothing;

insert into public.profiles (user_id, username, display_name, is_public, allow_profile_discovery, share_activity_with_followers)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'user_a', 'A', true, false, false),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'user_b', 'B', true, false, false),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'user_c', 'C', false, false, false),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'user_d', 'D', true, false, true),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'user_e', 'E', true, false, false)
on conflict (user_id) do update
set username = excluded.username,
    display_name = excluded.display_name,
    is_public = excluded.is_public,
    allow_profile_discovery = excluded.allow_profile_discovery,
    share_activity_with_followers = excluded.share_activity_with_followers;

-- Trigger should have created settings rows; force nobody defaults for clarity.
insert into public.taste_compatibility_settings (user_id, visibility)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'nobody'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'nobody'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'nobody'),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'nobody'),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'nobody')
on conflict (user_id) do update set visibility = 'nobody';

-- 1) Default nobody for existing accounts
select is(
  (select visibility from public.taste_compatibility_settings
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  'nobody',
  'existing account defaults to nobody'
);

-- New account defaults to nobody via profile insert trigger
insert into auth.users (id, email)
values ('ffffffff-ffff-ffff-ffff-ffffffffffff', 'f@example.com')
on conflict (id) do nothing;
insert into public.profiles (user_id, username, display_name, is_public)
values ('ffffffff-ffff-ffff-ffff-ffffffffffff', 'user_f', 'F', true)
on conflict (user_id) do nothing;

select is(
  (select visibility from public.taste_compatibility_settings
    where user_id = 'ffffffff-ffff-ffff-ffff-ffffffffffff'),
  'nobody',
  'new account settings row defaults to nobody'
);

-- 2) Valid / invalid visibility values
select lives_ok(
  $$
    update public.taste_compatibility_settings
    set visibility = 'everyone'
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  $$,
  'valid visibility everyone accepted'
);
select throws_ok(
  $$
    update public.taste_compatibility_settings
    set visibility = 'friends'
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  $$,
  '23514',
  null,
  'invalid visibility value rejected'
);

-- Reset A for owner update tests
update public.taste_compatibility_settings
set visibility = 'nobody'
where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- 3) Owner can update own setting
set local role authenticated;
set local request.jwt.claim.sub = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
set local request.jwt.claim.role = 'authenticated';

select lives_ok(
  $$
    update public.taste_compatibility_settings
    set visibility = 'followers'
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  $$,
  'owner can update own compatibility visibility'
);

select results_eq(
  $$
    select visibility from public.taste_compatibility_settings
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  $$,
  array['followers'::text],
  'owner can read own updated visibility'
);

-- 4) Another user cannot update the setting
set local request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
select results_eq(
  $$
    with u as (
      update public.taste_compatibility_settings
      set visibility = 'everyone'
      where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
      returning user_id
    )
    select count(*)::int from u
  $$,
  array[0],
  'peer cannot update another users visibility'
);

select results_eq(
  $$
    select count(*)::int from public.taste_compatibility_settings
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  $$,
  array[0],
  'peer cannot select another users settings row'
);

-- 5) Anonymous access denied
set local role anon;
reset request.jwt.claim.sub;
select throws_ok(
  $$
    update public.taste_compatibility_settings
    set visibility = 'everyone'
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  $$,
  '42501',
  null,
  'anonymous cannot update compatibility settings'
);

select throws_ok(
  $$ select public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  ) $$,
  '42501',
  null,
  'anon cannot execute rating fetch RPC'
);

reset role;

-- Prepare authorized pairs as service_role for follow edges / ratings
set local role service_role;
set local request.jwt.claim.role = 'service_role';

update public.taste_compatibility_settings
set visibility = 'everyone'
where user_id in (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
);

-- 6) Everyone / everyone authorization (public profiles)
select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[true],
  'everyone/everyone allows mutual public profiles'
);

-- 17) Authorization symmetry
select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    )
  $$,
  array[true],
  'authorization is symmetric for everyone/everyone'
);

-- 7) Everyone / followers in both directions
update public.taste_compatibility_settings
set visibility = 'followers'
where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

-- Without follow: deny
select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[false],
  'everyone/followers denies without approved follower'
);

-- A follows B ⇒ A is follower of B ⇒ B's followers setting allows A
insert into public.profile_follows (follower_id, following_id)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
on conflict do nothing;

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[true],
  'everyone/followers allows when actor is approved follower of followers-side'
);

-- authorize(B,A): B followers requires A follows B; A everyone requires B can access A.
select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    )
  $$,
  array[true],
  'everyone/followers is bilateral once follower edge exists'
);

-- 8) Followers / followers with mutual approved follows
update public.taste_compatibility_settings
set visibility = 'followers'
where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

insert into public.profile_follows (follower_id, following_id)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
on conflict do nothing;

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[true],
  'followers/followers allows with mutual approved follows'
);

-- 9) Followers / followers with one-way follow
delete from public.profile_follows
where follower_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  and following_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[false],
  'followers/followers denies one-way follow'
);

-- Restore mutual for later tests
insert into public.profile_follows (follower_id, following_id)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
on conflict do nothing;

-- 10) Pending follow request does not count
delete from public.profile_follows
where (follower_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and following_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
   or (follower_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and following_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

insert into public.profile_follow_requests (requester_id, target_id, status)
values (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  'pending'
);

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[false],
  'pending follow request does not authorize followers mode'
);

-- 11) Rejected follow request does not count
update public.profile_follow_requests
set status = 'rejected', resolved_at = now()
where requester_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  and target_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  and status = 'pending';

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[false],
  'rejected follow request does not authorize'
);

delete from public.profile_follow_requests
where requester_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  and target_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

-- Restore mutual follows + everyone for remaining tests
insert into public.profile_follows (follower_id, following_id) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
on conflict do nothing;

update public.taste_compatibility_settings
set visibility = 'everyone'
where user_id in (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
);

-- 12) Nobody on either side
update public.taste_compatibility_settings
set visibility = 'nobody'
where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[false],
  'nobody on actor side denies'
);

update public.taste_compatibility_settings
set visibility = 'everyone'
where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
update public.taste_compatibility_settings
set visibility = 'nobody'
where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[false],
  'nobody on peer side denies'
);

update public.taste_compatibility_settings
set visibility = 'everyone'
where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

-- 13) Blocking in both directions
insert into public.user_blocks (blocker_id, blocked_id)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
on conflict do nothing;

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[false],
  'block actor→peer denies'
);

delete from public.user_blocks
where blocker_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  and blocked_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

insert into public.user_blocks (blocker_id, blocked_id)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
on conflict do nothing;

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[false],
  'block peer→actor denies'
);

delete from public.user_blocks
where blocker_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  and blocked_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- 14) Private profile visibility (C is private, non-discoverable, no follow)
update public.taste_compatibility_settings
set visibility = 'everyone'
where user_id in (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'cccccccc-cccc-cccc-cccc-cccccccccccc'
);

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'cccccccc-cccc-cccc-cccc-cccccccccccc'
    )
  $$,
  array[false],
  'private non-accessible peer denies everyone mode'
);

-- 15) Missing/deleted users
select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '99999999-9999-9999-9999-999999999999'
    )
  $$,
  array[false],
  'missing peer denies'
);

-- 16) Self-comparison
select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    )
  $$,
  array[false],
  'self-comparison denied'
);

-- 18) Permission revocation
select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[true],
  'baseline allowed before revocation'
);

update public.taste_compatibility_settings
set visibility = 'nobody'
where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    )
  $$,
  array[false],
  'permission revocation denies immediately'
);

update public.taste_compatibility_settings
set visibility = 'everyone'
where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

-- Seed ratings for fetch tests
insert into public.media_entries (
  user_id, media_type, provider, media_id, movie_saved, movie_watched, rating
) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'movie', 'trakt', 'trakt-movie-101', true, true, 9),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'movie', 'trakt', 'trakt-movie-102', true, true, null),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'show', 'trakt', 'trakt-show-201', null, null, 8),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'movie', 'trakt', 'trakt-movie-103', false, true, 7)
on conflict (user_id, media_id) do update
set rating = excluded.rating,
    movie_saved = excluded.movie_saved,
    movie_watched = excluded.movie_watched,
    show_intent = excluded.show_intent;

-- Show entries need show_intent when no rating... B show has rating 8 OK.
-- A movie 102 unrated needs movie_saved/watched
insert into public.media_entries (
  user_id, media_type, provider, media_id, show_intent, rating
) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'show', 'trakt', 'trakt-show-301', 'watching', 6)
on conflict (user_id, media_id) do update set rating = excluded.rating, show_intent = excluded.show_intent;

insert into public.episode_entries (
  user_id, show_media_id, episode_id, season_number, episode_number, watched, rating
) values (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'trakt-show-301',
  'trakt-episode-901',
  1, 1, true, 10
) on conflict do nothing;

-- 19) Service-role rating retrieval
select ok(
  (public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  )->>'ok')::boolean,
  'service_role rating fetch succeeds when authorized'
);

select ok(
  (public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  )->'actor_entries') @> '[{"media_id":"trakt-movie-101","media_type":"movie","rating":9}]'::jsonb,
  'actor movie rating returned'
);

select ok(
  (public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  )->'peer_entries') @> '[{"media_id":"trakt-show-201","media_type":"show","rating":8}]'::jsonb,
  'peer show rating returned with identity separation'
);

-- 23/24) Movie/show separation + exclude unrated + exclude episodes
select ok(
  not ((public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  )->'actor_entries') @> '[{"media_id":"trakt-movie-102"}]'::jsonb),
  'unrated media_entries excluded'
);

select ok(
  not ((public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  )->'actor_entries')::text like '%trakt-episode%'),
  'episode ratings excluded from compatibility fetch'
);

select ok(
  (public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  )->'actor_entries') @> '[{"media_id":"trakt-show-301","media_type":"show","rating":6}]'::jsonb,
  'show ratings included separately from movies'
);

-- 25) No unrelated private fields
select ok(
  not (public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  )::text like '%email%'),
  'rating RPC output has no email fields'
);

select ok(
  not (public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  )::text like '%@example.com%'),
  'rating RPC output has no email values'
);

-- Denied fetch is opaque
update public.taste_compatibility_settings
set visibility = 'nobody'
where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

select is(
  public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  ),
  '{"ok": false, "status": "unavailable"}'::jsonb,
  'denied fetch returns opaque unavailable without reasons'
);

update public.taste_compatibility_settings
set visibility = 'everyone'
where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

-- Title disclosure disabled for TC-009 V1 (even with follow+share)
update public.profiles
set share_activity_with_followers = true
where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

select ok(
  not public.taste_compatibility_can_disclose_titles(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  ),
  'title disclosure disabled for V1 even with follow+share'
);

-- Volatility / security properties of rating fetch
select results_eq(
  $$
    select p.provolatile
    from pg_proc as p
    join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'taste_compatibility_fetch_rated_media'
  $$,
  array['s'::"char"],
  'taste_compatibility_fetch_rated_media is STABLE'
);

select ok(
  (select prosecdef from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'taste_compatibility_fetch_rated_media'),
  'taste_compatibility_fetch_rated_media is SECURITY DEFINER'
);

-- Discoverable-only private profile does NOT grant Compatibility access
update public.profiles
set is_public = false, allow_profile_discovery = true
where user_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
update public.taste_compatibility_settings
set visibility = 'everyone'
where user_id in (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'cccccccc-cccc-cccc-cccc-cccccccccccc'
);
delete from public.profile_follows
where (follower_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and following_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc')
   or (follower_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc' and following_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'cccccccc-cccc-cccc-cccc-cccccccccccc'
    )
  $$,
  array[false],
  'private discoverable peer does not authorize everyone mode'
);

-- Reverse-only follow (owner follows viewer) does NOT grant access to private profile
insert into public.profile_follows (follower_id, following_id)
values ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
on conflict do nothing;

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'cccccccc-cccc-cccc-cccc-cccccccccccc'
    )
  $$,
  array[false],
  'reverse-only follow does not authorize private profile Compatibility'
);

-- Approved follower of private profile DOES authorize everyone mode
insert into public.profile_follows (follower_id, following_id)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'cccccccc-cccc-cccc-cccc-cccccccccccc')
on conflict do nothing;

select results_eq(
  $$
    select allowed from public.taste_compatibility_authorize(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'cccccccc-cccc-cccc-cccc-cccccccccccc'
    )
  $$,
  array[true],
  'approved follower of private profile authorizes everyone mode'
);

-- Pending follow requests never live in profile_follows
insert into public.profile_follow_requests (requester_id, target_id, status)
values (
  'dddddddd-dddd-dddd-dddd-dddddddddddd',
  'cccccccc-cccc-cccc-cccc-cccccccccccc',
  'pending'
)
on conflict do nothing;

select is(
  (
    select count(*)::int
    from public.profile_follows
    where follower_id = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
      and following_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
  ),
  0,
  'pending follow request does not appear in profile_follows'
);

-- Independent of share: Compatibility still works when share off (already tested).
-- share off does not auto-opt Compatibility (default nobody already covered).

reset role;

-- 20) Direct authenticated rating RPC access denied
set local role authenticated;
set local request.jwt.claim.sub = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
set local request.jwt.claim.role = 'authenticated';

select throws_ok(
  $$ select public.taste_compatibility_fetch_rated_media(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  ) $$,
  '42501',
  null,
  'authenticated cannot execute rating fetch RPC'
);

select throws_ok(
  $$ select public.taste_compatibility_authorize(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  ) $$,
  '42501',
  null,
  'authenticated cannot execute authorize RPC'
);

-- 22) Existing media_entries RLS remains intact
select results_eq(
  $$
    select count(*)::int from public.media_entries
    where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  $$,
  array[0],
  'authenticated cannot read peer media_entries directly'
);

select results_eq(
  $$
    select count(*)::int from public.media_entries
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
      and rating is not null
  $$,
  array[2],
  'authenticated can still read own rated media_entries'
);

reset role;

-- Share preference does not auto-enable Compatibility
select is(
  (select visibility from public.taste_compatibility_settings
    where user_id = 'dddddddd-dddd-dddd-dddd-dddddddddddd'),
  'nobody',
  'share_activity_with_followers true does not opt into Compatibility'
);

select * from finish();
rollback;
