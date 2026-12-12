-- TC-008: Taste Compatibility privacy setting, bilateral authorization,
-- and service-role-only rated-media retrieval for a future Edge Function.
-- Additive only. Does not weaken media_entries RLS or modify TC-007.
-- Default visibility is nobody (opt-in). Independent of share_activity_with_followers.

-- ---------------------------------------------------------------------------
-- 1) Dedicated settings table (owner-only; not on public profiles row)
-- ---------------------------------------------------------------------------
create table if not exists public.taste_compatibility_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  visibility text not null default 'nobody',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint taste_compatibility_settings_visibility_check
    check (visibility in ('everyone', 'followers', 'nobody'))
);

create trigger set_taste_compatibility_settings_updated_at
  before update on public.taste_compatibility_settings
  for each row execute function public.set_updated_at();

comment on table public.taste_compatibility_settings is
  'Per-user Taste Compatibility visibility. Default nobody. Independent of share_activity_with_followers. Owner-only client access.';

comment on column public.taste_compatibility_settings.visibility is
  'everyone | followers | nobody';

revoke all on table public.taste_compatibility_settings from public, anon;
grant select, insert, update, delete on table public.taste_compatibility_settings to authenticated, service_role;

alter table public.taste_compatibility_settings enable row level security;

drop policy if exists taste_compatibility_settings_select_own on public.taste_compatibility_settings;
create policy taste_compatibility_settings_select_own
  on public.taste_compatibility_settings
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists taste_compatibility_settings_insert_own on public.taste_compatibility_settings;
create policy taste_compatibility_settings_insert_own
  on public.taste_compatibility_settings
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists taste_compatibility_settings_update_own on public.taste_compatibility_settings;
create policy taste_compatibility_settings_update_own
  on public.taste_compatibility_settings
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists taste_compatibility_settings_delete_own on public.taste_compatibility_settings;
create policy taste_compatibility_settings_delete_own
  on public.taste_compatibility_settings
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Ensure every profile has a settings row defaulting to nobody (existing + new).
insert into public.taste_compatibility_settings (user_id, visibility)
select p.user_id, 'nobody'
from public.profiles as p
on conflict (user_id) do nothing;

-- Keep settings rows in sync when profiles are created.
create or replace function public.taste_compatibility_settings_ensure_for_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.taste_compatibility_settings (user_id, visibility)
  values (new.user_id, 'nobody')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists taste_compatibility_settings_on_profile on public.profiles;
create trigger taste_compatibility_settings_on_profile
  after insert on public.profiles
  for each row execute function public.taste_compatibility_settings_ensure_for_profile();

revoke all on function public.taste_compatibility_settings_ensure_for_profile() from public, anon, authenticated;

-- Resolve visibility with nobody default when row missing (defensive).
create or replace function public.taste_compatibility_visibility_of(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select s.visibility
      from public.taste_compatibility_settings as s
      where s.user_id = p_user_id
    ),
    'nobody'
  );
$$;

revoke all on function public.taste_compatibility_visibility_of(uuid) from public, anon, authenticated;
grant execute on function public.taste_compatibility_visibility_of(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 2) Helpers (service_role / DEFINER internals)
-- ---------------------------------------------------------------------------

create or replace function public.taste_compatibility_is_approved_follower(
  p_viewer uuid,
  p_owner uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_viewer is not null
    and p_owner is not null
    and p_viewer <> p_owner
    and exists (
      select 1
      from public.profile_follows as f
      where f.follower_id = p_viewer
        and f.following_id = p_owner
    );
$$;

-- Legitimate profile access for Compatibility "everyone" mode.
-- Aligned with existing profile privacy (not broader than RLS/public reads):
--   * Public profiles (is_public + username) are readable by authenticated users.
--   * Approved followers (viewer → owner in profile_follows) are the accepted
--     private-account connection after follow-request acceptance.
-- Explicitly NOT sufficient alone:
--   * allow_profile_discovery — search/discoverability card only; does not grant
--     profile page access (see profiles.allow_profile_discovery comment).
--   * Reverse-only follow (owner → viewer) — relationship awareness only; does not
--     grant the viewer access to a private profile.
-- Pending/rejected requests never appear in profile_follows (requests table only).
create or replace function public.taste_compatibility_can_access_profile(
  p_viewer uuid,
  p_owner uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_viewer is not null
    and p_owner is not null
    and exists (
      select 1
      from public.profiles as p
      where p.user_id = p_owner
        and (
          (p.is_public = true and p.username is not null)
          or public.taste_compatibility_is_approved_follower(p_viewer, p_owner)
        )
    );
$$;

create or replace function public.taste_compatibility_is_blocked_pair(
  p_user_a uuid,
  p_user_b uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_user_a is not null
    and p_user_b is not null
    and p_user_a <> p_user_b
    and exists (
      select 1
      from public.user_blocks as b
      where (b.blocker_id = p_user_a and b.blocked_id = p_user_b)
         or (b.blocker_id = p_user_b and b.blocked_id = p_user_a)
    );
$$;

create or replace function public.taste_compatibility_setting_allows(
  p_owner uuid,
  p_viewer uuid,
  p_setting text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_setting is null or p_setting = 'nobody' then false
    when p_setting = 'everyone' then public.taste_compatibility_can_access_profile(p_viewer, p_owner)
    when p_setting = 'followers' then (
      public.taste_compatibility_is_approved_follower(p_viewer, p_owner)
      and public.taste_compatibility_can_access_profile(p_viewer, p_owner)
    )
    else false
  end;
$$;

revoke all on function public.taste_compatibility_is_approved_follower(uuid, uuid) from public, anon, authenticated;
revoke all on function public.taste_compatibility_can_access_profile(uuid, uuid) from public, anon, authenticated;
revoke all on function public.taste_compatibility_is_blocked_pair(uuid, uuid) from public, anon, authenticated;
revoke all on function public.taste_compatibility_setting_allows(uuid, uuid, text) from public, anon, authenticated;

grant execute on function public.taste_compatibility_is_approved_follower(uuid, uuid) to service_role;
grant execute on function public.taste_compatibility_can_access_profile(uuid, uuid) to service_role;
grant execute on function public.taste_compatibility_is_blocked_pair(uuid, uuid) to service_role;
grant execute on function public.taste_compatibility_setting_allows(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3) Bilateral authorization
-- ---------------------------------------------------------------------------
create or replace function public.taste_compatibility_authorize(
  p_actor uuid,
  p_peer uuid
)
returns table (
  allowed boolean,
  reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor_setting text;
  v_peer_setting text;
  v_actor_exists boolean := false;
  v_peer_exists boolean := false;
begin
  if p_actor is null or p_peer is null then
    allowed := false;
    reason := 'missing_user';
    return next;
    return;
  end if;

  if p_actor = p_peer then
    allowed := false;
    reason := 'self_comparison';
    return next;
    return;
  end if;

  select true into v_actor_exists
  from public.profiles as p
  where p.user_id = p_actor;

  select true into v_peer_exists
  from public.profiles as p
  where p.user_id = p_peer;

  if not coalesce(v_actor_exists, false) or not coalesce(v_peer_exists, false) then
    allowed := false;
    reason := 'missing_user';
    return next;
    return;
  end if;

  if not exists (select 1 from auth.users as u where u.id = p_actor)
     or not exists (select 1 from auth.users as u where u.id = p_peer) then
    allowed := false;
    reason := 'missing_user';
    return next;
    return;
  end if;

  if public.taste_compatibility_is_blocked_pair(p_actor, p_peer) then
    allowed := false;
    reason := 'blocked';
    return next;
    return;
  end if;

  v_actor_setting := public.taste_compatibility_visibility_of(p_actor);
  v_peer_setting := public.taste_compatibility_visibility_of(p_peer);

  if v_actor_setting = 'nobody' or v_peer_setting = 'nobody' then
    allowed := false;
    reason := 'nobody';
    return next;
    return;
  end if;

  if not public.taste_compatibility_setting_allows(p_actor, p_peer, v_actor_setting) then
    allowed := false;
    reason := 'actor_setting';
    return next;
    return;
  end if;

  if not public.taste_compatibility_setting_allows(p_peer, p_actor, v_peer_setting) then
    allowed := false;
    reason := 'peer_setting';
    return next;
    return;
  end if;

  allowed := true;
  reason := null;
  return next;
end;
$$;

revoke all on function public.taste_compatibility_authorize(uuid, uuid) from public, anon, authenticated;
grant execute on function public.taste_compatibility_authorize(uuid, uuid) to service_role;

comment on function public.taste_compatibility_authorize(uuid, uuid) is
  'Bilateral Taste Compatibility authorization. service_role only. Reasons are internal; Edge must map denials to opaque unavailable.';

-- ---------------------------------------------------------------------------
-- 4) Service-role rated media fetch (both sides, single snapshot)
-- ---------------------------------------------------------------------------
-- STABLE: read-only; authorize + both rating SELECTs run in one function call /
-- one statement snapshot (same transaction). Do not mark VOLATILE.
create or replace function public.taste_compatibility_fetch_rated_media(
  p_actor uuid,
  p_peer uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_auth boolean;
  v_actor_entries jsonb := '[]'::jsonb;
  v_peer_entries jsonb := '[]'::jsonb;
begin
  select a.allowed
  into v_auth
  from public.taste_compatibility_authorize(p_actor, p_peer) as a
  limit 1;

  if not coalesce(v_auth, false) then
    return jsonb_build_object(
      'ok', false,
      'status', 'unavailable'
    );
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'media_id', me.media_id,
      'media_type', me.media_type,
      'rating', me.rating
    )
    order by me.media_id
  ), '[]'::jsonb)
  into v_actor_entries
  from public.media_entries as me
  where me.user_id = p_actor
    and me.media_type in ('movie', 'show')
    and me.rating is not null
    and me.rating between 1 and 10;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'media_id', me.media_id,
      'media_type', me.media_type,
      'rating', me.rating
    )
    order by me.media_id
  ), '[]'::jsonb)
  into v_peer_entries
  from public.media_entries as me
  where me.user_id = p_peer
    and me.media_type in ('movie', 'show')
    and me.rating is not null
    and me.rating between 1 and 10;

  return jsonb_build_object(
    'ok', true,
    'status', 'available',
    'actor_entries', v_actor_entries,
    'peer_entries', v_peer_entries
  );
end;
$$;

revoke all on function public.taste_compatibility_fetch_rated_media(uuid, uuid) from public, anon, authenticated;
grant execute on function public.taste_compatibility_fetch_rated_media(uuid, uuid) to service_role;

comment on function public.taste_compatibility_fetch_rated_media(uuid, uuid) is
  'STABLE service_role only. Authorize + both rating reads in one call/snapshot. Never for clients directly.';

-- ---------------------------------------------------------------------------
-- 5) Title-level disclosure — DISABLED for TC-009 V1
-- ---------------------------------------------------------------------------
-- User-level Compatibility auth + share_activity_with_followers must NEVER be
-- treated as permission to dump an owner's full historical rating list.
-- Existing Friends rules are stricter and per-surface:
--   * get_friends_media_ratings: published social_activity_events only,
--     follow-since (activity.created_at >= follow.created_at), share ON.
--   * list_following_liked_media: current high ratings under follow+share,
--     not full history / not negative ratings for "shared disliked" stories.
--   * Moderation/hide and share revocation remove activity visibility.
-- Safe per-title Compatibility explanations would need a dedicated per-media
-- authorization matching those rules. Until that exists, always return false
-- and TC-009 V1 returns aggregate insights only.
create or replace function public.taste_compatibility_can_disclose_titles(
  p_viewer uuid,
  p_owner uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Parameters reserved for a future per-title gate; V1 always denies.
  select false;
$$;

revoke all on function public.taste_compatibility_can_disclose_titles(uuid, uuid) from public, anon, authenticated;
grant execute on function public.taste_compatibility_can_disclose_titles(uuid, uuid) to service_role;

comment on function public.taste_compatibility_can_disclose_titles(uuid, uuid) is
  'TC-009 V1: always false. Title explanations disabled until per-title auth matching Friends/activity rules exists. service_role only.';
