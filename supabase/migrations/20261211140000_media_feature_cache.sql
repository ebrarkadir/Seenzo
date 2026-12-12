-- TC-007: shared media feature cache + Trakt request coordination.
-- Catalog feature inputs only. No user ratings, preferences, or histories.
-- Writes via service_role (future Edge callers). No public client policies.
-- DRAFT applied as additive migration file only — do not auto-apply remotely from agents.

create table public.media_feature_cache (
  media_id text primary key,
  media_type text not null,
  trakt_id bigint not null,
  genres text[] not null default '{}'::text[],
  subgenres text[] not null default '{}'::text[],
  overview text,
  completeness text not null,
  metadata_schema_version text not null default 'mfc-1',
  fetched_at timestamptz,
  expires_at timestamptz not null,
  last_error text,
  updated_at timestamptz not null default now(),

  constraint media_feature_cache_type_check
    check (media_type in ('movie', 'show')),
  constraint media_feature_cache_trakt_id_check
    check (trakt_id > 0),
  constraint media_feature_cache_identity_check
    check (
      (media_type = 'movie' and media_id = ('trakt-movie-' || trakt_id::text))
      or (media_type = 'show' and media_id = ('trakt-show-' || trakt_id::text))
    ),
  constraint media_feature_cache_genres_bound_check
    check (cardinality(genres) <= 32),
  constraint media_feature_cache_subgenres_bound_check
    check (cardinality(subgenres) <= 64),
  constraint media_feature_cache_overview_len_check
    check (overview is null or char_length(overview) <= 4000),
  constraint media_feature_cache_last_error_len_check
    check (last_error is null or char_length(last_error) <= 64),
  constraint media_feature_cache_schema_version_len_check
    check (char_length(metadata_schema_version) between 1 and 32),
  constraint media_feature_cache_completeness_check
    check (completeness in ('complete', 'partial', 'unavailable')),
  constraint media_feature_cache_completeness_state_check
    check (
      (
        completeness = 'complete'
        and cardinality(genres) > 0
        and (
          (overview is not null and length(btrim(overview)) > 0)
          or cardinality(subgenres) > 0
        )
      )
      or (
        completeness = 'partial'
        and cardinality(genres) > 0
        and (overview is null or length(btrim(overview)) = 0)
        and cardinality(subgenres) = 0
      )
      or (
        completeness = 'unavailable'
        and cardinality(genres) = 0
        and cardinality(subgenres) = 0
        and overview is null
      )
    )
);

create unique index media_feature_cache_type_trakt_uidx
  on public.media_feature_cache (media_type, trakt_id);

create index media_feature_cache_expires_at_idx
  on public.media_feature_cache (expires_at);

create trigger set_media_feature_cache_updated_at
  before update on public.media_feature_cache
  for each row execute function public.set_updated_at();

comment on table public.media_feature_cache is
  'Demand-shaped Trakt feature inputs (genres/subgenres/overview) for Compatibility and Watch Together. Not user data. Not a full catalog mirror.';

revoke all on table public.media_feature_cache from public, anon, authenticated;
grant select, insert, update, delete on table public.media_feature_cache to service_role;
alter table public.media_feature_cache enable row level security;
-- No policies for anon/authenticated.

-- ---------------------------------------------------------------------------
-- Distributed Trakt GET budget + cooldown (Compatibility metadata bucket only).
-- ---------------------------------------------------------------------------

create table public.media_feature_trakt_budget (
  bucket text primary key,
  window_started_at timestamptz not null,
  window_seconds integer not null,
  used_count integer not null default 0,
  limit_count integer not null,
  cooldown_until timestamptz,
  updated_at timestamptz not null default now(),
  constraint media_feature_trakt_budget_window_check check (window_seconds between 60 and 3600),
  constraint media_feature_trakt_budget_used_check check (used_count >= 0),
  constraint media_feature_trakt_budget_limit_check check (limit_count between 1 and 500),
  constraint media_feature_trakt_budget_bucket_len_check check (char_length(bucket) between 1 and 64)
);

revoke all on table public.media_feature_trakt_budget from public, anon, authenticated;
grant select, insert, update, delete on table public.media_feature_trakt_budget to service_role;
alter table public.media_feature_trakt_budget enable row level security;

create table public.media_feature_fetch_lease (
  media_id text primary key,
  holder text not null,
  leased_until timestamptz not null,
  updated_at timestamptz not null default now(),
  constraint media_feature_fetch_lease_holder_len_check check (char_length(holder) between 1 and 128),
  constraint media_feature_fetch_lease_media_id_check
    check (media_id ~ '^trakt-(movie|show)-[0-9]+$')
);

revoke all on table public.media_feature_fetch_lease from public, anon, authenticated;
grant select, insert, update, delete on table public.media_feature_fetch_lease to service_role;
alter table public.media_feature_fetch_lease enable row level security;

-- Reserve up to p_want external request slots. Does not hold locks across HTTP.
create or replace function public.media_feature_reserve_trakt_budget(
  p_bucket text,
  p_want integer,
  p_window_seconds integer,
  p_limit_count integer,
  p_now timestamptz default now()
)
returns table (
  granted integer,
  remaining integer,
  cooldown_until timestamptz,
  window_started_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.media_feature_trakt_budget%rowtype;
  v_granted integer := 0;
  v_now timestamptz := coalesce(p_now, now());
  v_window integer := greatest(60, least(3600, coalesce(p_window_seconds, 300)));
  v_limit integer := greatest(1, least(500, coalesce(p_limit_count, 200)));
  v_want integer := greatest(0, least(50, coalesce(p_want, 0)));
begin
  if p_bucket is null or char_length(btrim(p_bucket)) = 0 or char_length(p_bucket) > 64 then
    raise exception 'invalid_bucket';
  end if;

  insert into public.media_feature_trakt_budget as b (
    bucket, window_started_at, window_seconds, used_count, limit_count, cooldown_until, updated_at
  ) values (
    p_bucket, v_now, v_window, 0, v_limit, null, v_now
  )
  on conflict (bucket) do update
    set updated_at = excluded.updated_at
  returning * into v_row;

  select * into v_row
  from public.media_feature_trakt_budget
  where bucket = p_bucket
  for update;

  -- Active provider cooldown always wins; never clear it here.
  if v_row.cooldown_until is not null and v_row.cooldown_until > v_now then
    granted := 0;
    remaining := greatest(v_row.limit_count - v_row.used_count, 0);
    cooldown_until := v_row.cooldown_until;
    window_started_at := v_row.window_started_at;
    return next;
    return;
  end if;

  -- Roll the window only when the active window has ended.
  -- Configuration changes must NOT reset consumed quota mid-window.
  if v_row.window_started_at + make_interval(secs => v_row.window_seconds) <= v_now then
    v_row.window_started_at := v_now;
    v_row.window_seconds := v_window;
    v_row.limit_count := v_limit;
    v_row.used_count := 0;
    -- Cooldown already known expired/null from check above.
    v_row.cooldown_until := null;
  end if;

  v_granted := least(v_want, greatest(v_row.limit_count - v_row.used_count, 0));
  v_row.used_count := v_row.used_count + v_granted;
  v_row.updated_at := v_now;

  update public.media_feature_trakt_budget
  set
    window_started_at = v_row.window_started_at,
    window_seconds = v_row.window_seconds,
    used_count = v_row.used_count,
    limit_count = v_row.limit_count,
    cooldown_until = v_row.cooldown_until,
    updated_at = v_row.updated_at
  where bucket = p_bucket;

  granted := v_granted;
  remaining := greatest(v_row.limit_count - v_row.used_count, 0);
  cooldown_until := v_row.cooldown_until;
  window_started_at := v_row.window_started_at;
  return next;
end;
$$;

create or replace function public.media_feature_set_trakt_cooldown(
  p_bucket text,
  p_retry_after_seconds integer,
  p_now timestamptz default now()
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  -- Preserve provider Retry-After. Absolute safety cap is 24h (never shorten below provider within that).
  v_seconds integer := coalesce(p_retry_after_seconds, 10);
  v_until timestamptz;
  v_stored timestamptz;
begin
  if p_bucket is null or char_length(btrim(p_bucket)) = 0 or char_length(p_bucket) > 64 then
    raise exception 'invalid_bucket';
  end if;

  if v_seconds < 0 then
    v_seconds := 0;
  end if;
  if v_seconds > 86400 then
    v_seconds := 86400;
  end if;

  v_until := v_now + make_interval(secs => v_seconds);

  insert into public.media_feature_trakt_budget as b (
    bucket, window_started_at, window_seconds, used_count, limit_count, cooldown_until, updated_at
  ) values (
    p_bucket, v_now, 300, 0, 200, v_until, v_now
  )
  on conflict (bucket) do update
    set
      -- Never shorten an existing active cooldown.
      -- Use excluded/alias form: table name is invalid when INSERT target is aliased.
      cooldown_until = greatest(coalesce(b.cooldown_until, v_until), v_until),
      updated_at = v_now
  returning cooldown_until into v_stored;

  return v_stored;
end;
$$;

-- Short lease for concurrent miss protection. Never held across HTTP inside a SQL transaction.
create or replace function public.media_feature_try_fetch_lease(
  p_media_id text,
  p_holder text,
  p_ttl_seconds integer,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_ttl integer := greatest(1, least(60, coalesce(p_ttl_seconds, 8)));
  v_until timestamptz := v_now + make_interval(secs => v_ttl);
begin
  if p_media_id is null or p_media_id !~ '^trakt-(movie|show)-[0-9]+$' then
    raise exception 'invalid_media_id';
  end if;
  if p_holder is null or char_length(btrim(p_holder)) = 0 or char_length(p_holder) > 128 then
    raise exception 'invalid_holder';
  end if;

  delete from public.media_feature_fetch_lease
  where media_id = p_media_id
    and leased_until <= v_now;

  begin
    insert into public.media_feature_fetch_lease (media_id, holder, leased_until, updated_at)
    values (p_media_id, p_holder, v_until, v_now);
    return true;
  exception when unique_violation then
    update public.media_feature_fetch_lease
    set holder = p_holder,
        leased_until = v_until,
        updated_at = v_now
    where media_id = p_media_id
      and (leased_until <= v_now or holder = p_holder);
    return found;
  end;
end;
$$;

create or replace function public.media_feature_release_fetch_lease(
  p_media_id text,
  p_holder text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.media_feature_fetch_lease
  where media_id = p_media_id
    and holder = p_holder;
end;
$$;

revoke all on function public.media_feature_reserve_trakt_budget(text, integer, integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.media_feature_set_trakt_cooldown(text, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.media_feature_try_fetch_lease(text, text, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.media_feature_release_fetch_lease(text, text) from public, anon, authenticated;

grant execute on function public.media_feature_reserve_trakt_budget(text, integer, integer, integer, timestamptz) to service_role;
grant execute on function public.media_feature_set_trakt_cooldown(text, integer, timestamptz) to service_role;
grant execute on function public.media_feature_try_fetch_lease(text, text, integer, timestamptz) to service_role;
grant execute on function public.media_feature_release_fetch_lease(text, text) to service_role;
