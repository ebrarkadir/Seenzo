-- From Friends V2: list_following_liked_media security (pgTAP).
-- Run manually AFTER applying 20261203000000_list_following_liked_media.sql.
-- Disposable test DB only — do not run against production user data.
begin;
select plan(11);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'alpha@example.com'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'beta@example.com'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'gamma@example.com'),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'delta@example.com')
on conflict (id) do nothing;

insert into public.profiles (
  user_id, username, display_name, is_public, allow_profile_discovery, share_activity_with_followers
)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'alpha_one', 'Alpha', true, true, true),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'beta_two', 'Beta', true, true, true),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'gamma_three', 'Gamma', true, true, false),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'delta_four', 'Delta', true, true, true)
on conflict (user_id) do update
set username = excluded.username,
    display_name = excluded.display_name,
    is_public = excluded.is_public,
    allow_profile_discovery = excluded.allow_profile_discovery,
    share_activity_with_followers = excluded.share_activity_with_followers;

insert into public.media_entries (
  user_id, media_type, media_id, movie_saved, movie_watched, rating, show_intent
) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'movie', 'trakt-movie-601', true, true, 9, null),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'movie', 'trakt-movie-602', true, true, 7, null),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'show', 'trakt-show-601', null, null, 8, 'watching')
on conflict (user_id, media_id) do update
set rating = excluded.rating,
    movie_saved = excluded.movie_saved,
    movie_watched = excluded.movie_watched,
    show_intent = excluded.show_intent;

insert into public.media_entries (
  user_id, media_type, media_id, movie_saved, movie_watched, rating
) values (
  'dddddddd-dddd-dddd-dddd-dddddddddddd', 'movie', 'trakt-movie-601', true, true, 10
) on conflict (user_id, media_id) do update
set rating = excluded.rating;

insert into public.media_entries (
  user_id, media_type, media_id, movie_saved, movie_watched, rating
) values (
  'cccccccc-cccc-cccc-cccc-cccccccccccc', 'movie', 'trakt-movie-701', true, true, 10
) on conflict (user_id, media_id) do update
set rating = excluded.rating;

insert into public.profile_follows (follower_id, following_id, created_at)
values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '1 day'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'dddddddd-dddd-dddd-dddd-dddddddddddd', now() - interval '1 day'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'cccccccc-cccc-cccc-cccc-cccccccccccc', now() - interval '1 day')
on conflict (follower_id, following_id) do nothing;

set local role authenticated;
set local request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

select is(
  (public.list_following_liked_media('movie', 8, 100, null)->>'total_count')::integer,
  1,
  'movie pool includes only shared ≥8 titles (601), excludes 602 and gamma'
);

select is(
  (public.list_following_liked_media('movie', 8, 100, null)->'items'->0->>'friend_count')::integer,
  2,
  'same title liked by two sharing friends counts once per friend'
);

select is(
  (public.list_following_liked_media('movie', 8, 100, null)->'items'->0->>'average_rating')::numeric,
  9.5,
  'average uses current ratings (9 and 10)'
);

select is(
  (public.list_following_liked_media('show', 8, 100, null)->>'total_count')::integer,
  1,
  'show pool stays separate from movies'
);

select ok(
  position('trakt-movie-701' in public.list_following_liked_media('movie', 8, 100, null)::text) = 0,
  'gamma share-off rating never appears'
);

set local request.jwt.claim.sub = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
select is(
  (public.list_following_liked_media('movie', 8, 100, null)->>'total_count')::integer,
  0,
  'user who does not follow alpha gets empty movie likes'
);

reset role;
insert into public.user_blocks (blocker_id, blocked_id)
values (
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  'dddddddd-dddd-dddd-dddd-dddddddddddd'
) on conflict do nothing;

set local role authenticated;
set local request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

select is(
  (public.list_following_liked_media('movie', 8, 100, null)->'items'->0->>'friend_count')::integer,
  1,
  'blocked friend ratings are excluded'
);

reset role;
set local role anon;
select throws_ok(
  $$select public.list_following_liked_media('movie', 8, 100, null)$$,
  '42501',
  null,
  'anon cannot execute list_following_liked_media'
);

set local role authenticated;
set local request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
select is(
  (select count(*)::integer
     from public.media_entries
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  0,
  'RLS still blocks direct select of friends media_entries'
);

select throws_ok(
  $$select public.list_following_liked_media('tv', 8, 100, null)$$,
  'invalid_media_type',
  'rejects invalid media type'
);

select throws_ok(
  $$select public.list_following_liked_media('movie', 8, 100, 'bad-id')$$,
  'invalid_cursor',
  'rejects invalid cursor'
);

select * from finish();
rollback;
