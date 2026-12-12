-- TC-009: distributed Taste Compatibility Edge request budget (additive).
-- Enforces per-authenticated-user rate limits across Edge isolates via Postgres.
-- Not applied remotely by agents — local apply only until an explicit deploy task.

create table if not exists public.taste_compatibility_request_budget (
  user_id uuid primary key references auth.users (id) on delete cascade,
  window_started_at timestamptz not null,
  request_count integer not null default 0
    check (request_count >= 0),
  peer_scan_count integer not null default 0
    check (peer_scan_count >= 0),
  last_peer_id uuid null,
  updated_at timestamptz not null default now()
);

comment on table public.taste_compatibility_request_budget is
  'Server-only Edge request budgets for Taste Compatibility. Not for mobile clients.';

alter table public.taste_compatibility_request_budget enable row level security;

revoke all on table public.taste_compatibility_request_budget from public, anon, authenticated;
grant select, insert, update, delete on table public.taste_compatibility_request_budget to service_role;

drop policy if exists taste_compatibility_request_budget_service_all
  on public.taste_compatibility_request_budget;
-- No policies for anon/authenticated: RLS denies by default with no grants.

create or replace function public.taste_compatibility_consume_request_budget(
  p_user_id uuid,
  p_peer_id uuid,
  p_window_seconds integer default 900,
  p_max_requests integer default 30,
  p_max_peer_scans integer default 20,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_window_seconds integer := greatest(60, least(coalesce(p_window_seconds, 900), 3600));
  v_max_requests integer := greatest(1, least(coalesce(p_max_requests, 30), 120));
  v_max_peer_scans integer := greatest(1, least(coalesce(p_max_peer_scans, 20), 100));
  v_now timestamptz := coalesce(p_now, now());
  v_row public.taste_compatibility_request_budget%rowtype;
  v_window_started timestamptz;
  v_request_count integer;
  v_peer_scan_count integer;
  v_is_new_peer boolean;
  v_retry integer;
begin
  if p_user_id is null or p_peer_id is null then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'invalid_args',
      'retry_after_seconds', v_window_seconds,
      'remaining_requests', 0,
      'remaining_peer_scans', 0
    );
  end if;

  if p_user_id = p_peer_id then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'self_comparison',
      'retry_after_seconds', 0,
      'remaining_requests', 0,
      'remaining_peer_scans', 0
    );
  end if;

  insert into public.taste_compatibility_request_budget as b (
    user_id,
    window_started_at,
    request_count,
    peer_scan_count,
    last_peer_id,
    updated_at
  ) values (
    p_user_id,
    v_now,
    0,
    0,
    null,
    v_now
  )
  on conflict (user_id) do nothing;

  select *
  into v_row
  from public.taste_compatibility_request_budget as b
  where b.user_id = p_user_id
  for update;

  if v_row.window_started_at is null
     or v_row.window_started_at <= (v_now - make_interval(secs => v_window_seconds)) then
    v_window_started := v_now;
    v_request_count := 0;
    v_peer_scan_count := 0;
  else
    v_window_started := v_row.window_started_at;
    v_request_count := coalesce(v_row.request_count, 0);
    v_peer_scan_count := coalesce(v_row.peer_scan_count, 0);
  end if;

  v_is_new_peer := v_row.last_peer_id is distinct from p_peer_id;

  if v_request_count >= v_max_requests then
    v_retry := greatest(
      1,
      ceil(extract(epoch from ((v_window_started + make_interval(secs => v_window_seconds)) - v_now)))::integer
    );
    return jsonb_build_object(
      'allowed', false,
      'reason', 'request_budget',
      'retry_after_seconds', v_retry,
      'remaining_requests', 0,
      'remaining_peer_scans', greatest(0, v_max_peer_scans - v_peer_scan_count)
    );
  end if;

  if v_is_new_peer and v_peer_scan_count >= v_max_peer_scans then
    v_retry := greatest(
      1,
      ceil(extract(epoch from ((v_window_started + make_interval(secs => v_window_seconds)) - v_now)))::integer
    );
    return jsonb_build_object(
      'allowed', false,
      'reason', 'peer_scan_budget',
      'retry_after_seconds', v_retry,
      'remaining_requests', greatest(0, v_max_requests - v_request_count),
      'remaining_peer_scans', 0
    );
  end if;

  v_request_count := v_request_count + 1;
  if v_is_new_peer then
    v_peer_scan_count := v_peer_scan_count + 1;
  end if;

  update public.taste_compatibility_request_budget as b
  set
    window_started_at = v_window_started,
    request_count = v_request_count,
    peer_scan_count = v_peer_scan_count,
    last_peer_id = p_peer_id,
    updated_at = v_now
  where b.user_id = p_user_id;

  return jsonb_build_object(
    'allowed', true,
    'reason', null,
    'retry_after_seconds', 0,
    'remaining_requests', greatest(0, v_max_requests - v_request_count),
    'remaining_peer_scans', greatest(0, v_max_peer_scans - v_peer_scan_count)
  );
end;
$$;

revoke all on function public.taste_compatibility_consume_request_budget(uuid, uuid, integer, integer, integer, timestamptz)
  from public, anon, authenticated;
grant execute on function public.taste_compatibility_consume_request_budget(uuid, uuid, integer, integer, integer, timestamptz)
  to service_role;

comment on function public.taste_compatibility_consume_request_budget(uuid, uuid, integer, integer, integer, timestamptz) is
  'TC-009 service_role only. Consumes per-user Compatibility request + distinct-peer scan budget.';
