-- From Friends V3: add pool-level contributing_friend_count to list_following_liked_media.
-- DO NOT auto-apply. Review, then run manually (CLI or SQL editor) after approval.
--
-- Why:
--   Dynamic See All initial limits and Social Recommendation support scores need the
--   count of distinct followed friends who contribute ≥ min_rating titles for the
--   requested media type. Returning only per-title friend_count is insufficient and
--   exposing friend UUIDs to the client is unnecessary.
--
-- Unchanged:
--   Signature (text, integer, integer, text), SECURITY DEFINER, search_path='',
--   auth.uid() gate, follow + share + block checks, EXECUTE grants.
--
-- Client still passes p_min_rating (V3 default 7). No schema table changes.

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
  v_contributing integer := 0;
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
  ),
  contributing as (
    select count(distinct me.user_id)::integer as contributing_friend_count
    from public.media_entries as me
    join visible_friends as vf
      on vf.friend_id = me.user_id
    where me.media_type = v_type
      and me.rating is not null
      and me.rating >= v_min
  )
  select
    (select count(*)::integer from aggregated),
    coalesce((select contributing_friend_count from contributing), 0)
  into v_total, v_contributing;

  if coalesce(v_total, 0) = 0 then
    return jsonb_build_object(
      'media_type', v_type,
      'min_rating', v_min,
      'items', '[]'::jsonb,
      'total_count', 0,
      'contributing_friend_count', 0,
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

  return jsonb_build_object(
    'media_type', v_type,
    'min_rating', v_min,
    'items', coalesce(v_items, '[]'::jsonb),
    'total_count', v_total,
    'contributing_friend_count', coalesce(v_contributing, 0),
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
  'V3: Paginated aggregated movie/show likes (≥ min rating) from followed sharers. Adds contributing_friend_count (distinct friends with ≥1 liked title of this type). auth.uid() only; blocks + share gate; never exposes friend identities.';
