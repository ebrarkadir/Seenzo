-- From Friends V3: contributing_friend_count + min_rating=7 (pgTAP).
-- Run manually AFTER applying 20261203213000_list_following_liked_media_v3.sql.
-- Disposable test DB only — do not run against production user data.
begin;
select plan(6);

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
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'movie', 'trakt-movie-603', true, true, 6, null),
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
  (public.list_following_liked_media('movie', 7, 100, null)->>'total_count')::integer,
  2,
  'movie pool at min 7 includes 601 and 602, excludes 603 and gamma'
);

select is(
  (public.list_following_liked_media('movie', 7, 100, null)->>'contributing_friend_count')::integer,
  2,
  'contributing_friend_count counts distinct sharing friends with ≥7 likes'
);

select is(
  (public.list_following_liked_media('movie', 8, 100, null)->>'total_count')::integer,
  1,
  'raising min_rating to 8 drops the solo 7-rated title'
);

select is(
  (public.list_following_liked_media('movie', 7, 100, null)->'items'->0->>'friend_count')::integer,
  2,
  'shared title still aggregates two friends'
);

select is(
  public.list_following_liked_media('movie', 7, 100, null)->>'source',
  'media_entries',
  'source remains media_entries'
);

reset role;
select throws_ok(
  $$select public.list_following_liked_media('movie', 7, 1, null)$$,
  'unauthenticated',
  'unauthenticated callers are rejected'
);

select * from finish();
rollback;
