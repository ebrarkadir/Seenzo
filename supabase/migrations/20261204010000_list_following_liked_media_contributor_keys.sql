-- From Friends V3.1: opaque per-title contributor keys for post-exclusion friend counts.
-- DO NOT auto-apply. Review, then run manually after approval.
--
-- Why:
--   Dynamic limits and support scores must count friends who still contribute to the
--   viewer's *eligible* pool after local watched/rated exclusions. Pool-level
--   contributing_friend_count alone can over-count friends whose only ≥min titles
--   were already tracked by the viewer. Returning raw friend UUIDs is unnecessary;
--   short md5 prefixes let the client unique-count contributors without identities.
--
-- Unchanged: function signature, SECURITY DEFINER, search_path, grants, filters.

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
      avg(me.rating::numeric)::numeric(4, 1) as average_rating,
      coalesce(
        (
          select jsonb_agg(to_jsonb(keys.contributor_key) order by keys.contributor_key)
          from (
            select left(md5(me2.user_id::text), 16) as contributor_key
            from public.media_entries as me2
            join visible_friends as vf2
              on vf2.friend_id = me2.user_id
            where me2.media_id = me.media_id
              and me2.media_type = v_type
              and me2.rating is not null
              and me2.rating >= v_min
          ) as keys
        ),
        '[]'::jsonb
      ) as contributor_keys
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
      aggregated.average_rating,
      aggregated.contributor_keys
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
          'average_rating', page.average_rating,
          'contributor_keys', page.contributor_keys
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
  'V3.1: Liked media aggregation with contributing_friend_count and opaque contributor_keys (md5 prefixes) for post-exclusion unique friend counts. No raw friend UUIDs. auth.uid(); share + block gated.';
