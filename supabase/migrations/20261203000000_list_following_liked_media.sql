-- From Friends V2: aggregated liked titles from current media_entries ratings.
-- DO NOT auto-apply. Review, then run manually (CLI or SQL editor) after approval.
--
-- Why SECURITY DEFINER:
--   media_entries RLS is owner-only (media_entries_select_own). SECURITY INVOKER
--   cannot read followed users' rating rows even when share_activity_with_followers
--   is on. This RPC mirrors get_friends_media_ratings: auth.uid() gate, follow +
--   share + block checks inside the function, fixed search_path, EXECUTE only for
--   authenticated/service_role (revoked from PUBLIC/anon).
--
-- Consent model:
--   Current ratings in public.media_entries for accounts the caller follows, when
--   profiles.share_activity_with_followers is true. No activity-feed dependency and
--   no follow-since gate (current rating is authoritative; old valid scores included).
--
-- Depends on:
--   20261114153000_create_tracking_schema.sql (media_entries)
--   20261123180000_social_profiles_and_follows.sql (profile_follows)
--   20261124210000_social_activity_feed.sql (share_activity_with_followers)
--   20261126210000_user_blocks.sql (social_is_blocked)

create index if not exists media_entries_user_type_rating_liked_idx
  on public.media_entries (user_id, media_type, rating)
  where rating is not null;

comment on index public.media_entries_user_type_rating_liked_idx is
  'Speeds follower liked-media aggregation (media_type + rating filters per friend).';

create or replace function public.list_following_liked_media(
  p_media_type text,
  p_min_rating integer default 8,
  p_limit integer default 100,
  p_cursor_media_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := (select auth.uid());
  v_type text := lower(btrim(coalesce(p_media_type, '')));
  v_min integer := greatest(1, least(10, coalesce(p_min_rating, 8)));
  v_size integer := least(100, greatest(1, coalesce(p_limit, 100)));
  v_cursor text := nullif(btrim(coalesce(p_cursor_media_id, '')), '');
  v_total integer := 0;
  v_items jsonb := '[]'::jsonb;
  v_last_media_id text := null;
  v_page_count integer := 0;
begin
  if v_caller is null then
    raise exception 'unauthenticated';
  end if;
  if v_type not in ('movie', 'show') then
    raise exception 'invalid_media_type';
  end if;
  if v_cursor is not null then
    if v_type = 'movie' and v_cursor !~ '^trakt-movie-[0-9]+$' then
      raise exception 'invalid_cursor';
    end if;
    if v_type = 'show' and v_cursor !~ '^trakt-show-[0-9]+$' then
      raise exception 'invalid_cursor';
    end if;
  end if;

  with visible_friends as (
    select f.following_id as friend_id
    from public.profile_follows as f
    join public.profiles as p
      on p.user_id = f.following_id
    where f.follower_id = v_caller
      and p.share_activity_with_followers = true
      and p.username is not null
      and not public.social_is_blocked(v_caller, f.following_id)
  ),
  aggregated as (
    select
      me.media_id,
      me.media_type,
      count(*)::integer as friend_count,
      avg(me.rating::numeric)::numeric(4, 1) as average_rating
    from public.media_entries as me
    join visible_friends as vf
      on vf.friend_id = me.user_id
    where me.media_type = v_type
      and me.rating is not null
      and me.rating >= v_min
    group by me.media_id, me.media_type
  )
  select count(*)::integer
  into v_total
  from aggregated;

  if coalesce(v_total, 0) = 0 then
    return jsonb_build_object(
      'media_type', v_type,
      'min_rating', v_min,
      'items', '[]'::jsonb,
      'total_count', 0,
      'has_more', false,
      'next_cursor_media_id', null,
      'source', 'media_entries'
    );
  end if;

  with visible_friends as (
    select f.following_id as friend_id
    from public.profile_follows as f
    join public.profiles as p
      on p.user_id = f.following_id
    where f.follower_id = v_caller
      and p.share_activity_with_followers = true
      and p.username is not null
      and not public.social_is_blocked(v_caller, f.following_id)
  ),
  aggregated as (
    select
      me.media_id,
      me.media_type,
      count(*)::integer as friend_count,
      avg(me.rating::numeric)::numeric(4, 1) as average_rating
    from public.media_entries as me
    join visible_friends as vf
      on vf.friend_id = me.user_id
    where me.media_type = v_type
      and me.rating is not null
      and me.rating >= v_min
    group by me.media_id, me.media_type
  ),
  page as (
    select
      aggregated.media_id,
      aggregated.media_type,
      aggregated.friend_count,
      aggregated.average_rating
    from aggregated
    where v_cursor is null or aggregated.media_id > v_cursor
    order by aggregated.media_id asc
    limit v_size
  )
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'media_id', page.media_id,
          'media_type', page.media_type,
          'friend_count', page.friend_count,
          'average_rating', page.average_rating
        )
        order by page.media_id asc
      ),
      '[]'::jsonb
    ),
    max(page.media_id),
    count(*)::integer
  into v_items, v_last_media_id, v_page_count
  from page;

  -- Full page implies a possible successor; client also compares collected vs total_count.
  return jsonb_build_object(
    'media_type', v_type,
    'min_rating', v_min,
    'items', coalesce(v_items, '[]'::jsonb),
    'total_count', v_total,
    'has_more', coalesce(v_page_count, 0) >= v_size,
    'next_cursor_media_id', v_last_media_id,
    'source', 'media_entries'
  );
end;
$$;

revoke all on function public.list_following_liked_media(text, integer, integer, text)
  from public, anon;
grant execute on function public.list_following_liked_media(text, integer, integer, text)
  to authenticated, service_role;

comment on function public.list_following_liked_media(text, integer, integer, text) is
  'Paginated aggregated movie/show likes (≥ min rating) from followed users who share activity. Reads current media_entries ratings (not activity feed). auth.uid() only; blocks + share gate; never exposes non-followers or private ratings.';
