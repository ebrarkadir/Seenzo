-- TC-009: distributed Compatibility request budget security.
begin;
select plan(18);

insert into auth.users (id, email)
values
  ('11111111-1111-1111-1111-111111111111', 'rl_a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'rl_b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'rl_c@example.com')
on conflict (id) do nothing;

select ok(
  (select relrowsecurity from pg_class where oid = 'public.taste_compatibility_request_budget'::regclass),
  'request_budget has RLS'
);

select results_eq(
  $$ select has_table_privilege('authenticated', 'public.taste_compatibility_request_budget', 'SELECT') $$,
  array[false],
  'authenticated cannot select request_budget'
);
select results_eq(
  $$ select has_table_privilege('anon', 'public.taste_compatibility_request_budget', 'SELECT') $$,
  array[false],
  'anon cannot select request_budget'
);
select results_eq(
  $$ select has_table_privilege('service_role', 'public.taste_compatibility_request_budget', 'INSERT') $$,
  array[true],
  'service_role can insert request_budget'
);

select results_eq(
  $$ select has_function_privilege(
       'authenticated',
       'public.taste_compatibility_consume_request_budget(uuid,uuid,integer,integer,integer,timestamptz)',
       'EXECUTE'
     ) $$,
  array[false],
  'authenticated cannot execute consume budget'
);
select results_eq(
  $$ select has_function_privilege(
       'anon',
       'public.taste_compatibility_consume_request_budget(uuid,uuid,integer,integer,integer,timestamptz)',
       'EXECUTE'
     ) $$,
  array[false],
  'anon cannot execute consume budget'
);
select results_eq(
  $$ select has_function_privilege(
       'service_role',
       'public.taste_compatibility_consume_request_budget(uuid,uuid,integer,integer,integer,timestamptz)',
       'EXECUTE'
     ) $$,
  array[true],
  'service_role can execute consume budget'
);

-- Fixed clock for deterministic budget windows
select ok(
  (public.taste_compatibility_consume_request_budget(
    '11111111-1111-1111-1111-111111111111',
    '22222222-2222-2222-2222-222222222222',
    900, 3, 2,
    '2026-12-11 12:00:00+00'
  )->>'allowed')::boolean,
  'first request allowed'
);

select ok(
  (public.taste_compatibility_consume_request_budget(
    '11111111-1111-1111-1111-111111111111',
    '22222222-2222-2222-2222-222222222222',
    900, 3, 2,
    '2026-12-11 12:01:00+00'
  )->>'allowed')::boolean,
  'repeat peer still counts as request'
);

select ok(
  (public.taste_compatibility_consume_request_budget(
    '11111111-1111-1111-1111-111111111111',
    '33333333-3333-3333-3333-333333333333',
    900, 3, 2,
    '2026-12-11 12:02:00+00'
  )->>'allowed')::boolean,
  'second distinct peer allowed within peer-scan budget'
);

select is(
  public.taste_compatibility_consume_request_budget(
    '11111111-1111-1111-1111-111111111111',
    '22222222-2222-2222-2222-222222222222',
    900, 3, 2,
    '2026-12-11 12:03:00+00'
  )->>'allowed',
  'false',
  'fourth request denied by max_requests=3'
);

-- Reset window for peer-scan focus
delete from public.taste_compatibility_request_budget
where user_id = '11111111-1111-1111-1111-111111111111';

select ok(
  (public.taste_compatibility_consume_request_budget(
    '11111111-1111-1111-1111-111111111111',
    '22222222-2222-2222-2222-222222222222',
    900, 30, 1,
    '2026-12-11 13:00:00+00'
  )->>'allowed')::boolean,
  'peer scan slot 1 allowed'
);

select is(
  public.taste_compatibility_consume_request_budget(
    '11111111-1111-1111-1111-111111111111',
    '33333333-3333-3333-3333-333333333333',
    900, 30, 1,
    '2026-12-11 13:01:00+00'
  )->>'reason',
  'peer_scan_budget',
  'new peer denied when peer_scan budget exhausted'
);

select ok(
  (public.taste_compatibility_consume_request_budget(
    '11111111-1111-1111-1111-111111111111',
    '22222222-2222-2222-2222-222222222222',
    900, 30, 1,
    '2026-12-11 13:02:00+00'
  )->>'allowed')::boolean,
  'same peer still allowed after peer-scan cap'
);

-- Window rollover restores budget
select ok(
  (public.taste_compatibility_consume_request_budget(
    '11111111-1111-1111-1111-111111111111',
    '33333333-3333-3333-3333-333333333333',
    900, 30, 1,
    '2026-12-11 13:20:00+00'
  )->>'allowed')::boolean,
  'new window restores peer-scan budget'
);

select is(
  public.taste_compatibility_consume_request_budget(
    '11111111-1111-1111-1111-111111111111',
    '11111111-1111-1111-1111-111111111111',
    900, 30, 20,
    '2026-12-11 14:00:00+00'
  )->>'reason',
  'self_comparison',
  'self comparison rejected by budget RPC'
);

select is(
  (
    select prosecdef from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'taste_compatibility_consume_request_budget'
  ),
  true,
  'consume budget is SECURITY DEFINER'
);

select is(
  (
    select p.provolatile from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'taste_compatibility_consume_request_budget'
  ),
  'v'::"char",
  'consume budget is VOLATILE'
);

select * from finish();
rollback;
