-- S14: read-only catalog check for 20261211001000_home_calendar.sql. No user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying 20261211000900_deadlines.sql and this migration.
-- Objects and privileges only: this does not prove JWT/PostgREST behaviour or the server clock (docs/HOME_CALENDAR_DB.md).
with expected_functions(signature, security_definer, authenticated_execute) as (
  values
    -- The reads run as the caller, so the row policies below decide what is listed and counted (P-05, D-10).
    ('public.get_home_summary(uuid)', false, true),
    ('public.list_home_tasks(uuid,text,integer)', false, true),
    ('public.list_calendar_events(uuid,date,date,text[],uuid)', false, true),
    ('zipmori_private.consumable_status(date,date)', false, true),
    ('zipmori_private.deadline_status(date,date)', false, true),
    ('zipmori_private.task_visible(uuid,uuid)', true, true),
    ('zipmori_private.deadline_visible(uuid,uuid)', true, true),
    ('zipmori_private.household_role(uuid)', true, true)
), function_checks as (
  select e.signature,
    p.oid is not null
      and p.prosecdef = e.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.authenticated_execute
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE') as ok
  from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
), read_tables(name, rule) as (
  -- Each table the reads touch keeps row security and a read policy that asks the visibility rule.
  values
    ('tasks', 'task_visible'), ('task_occurrences', 'task_visible'), ('task_assignees', 'task_occurrences'),
    ('consumables', 'household_role'), ('items', 'household_role'), ('deadlines', 'deadline_visible')
), table_checks as (
  select t.name,
    c.oid is not null
      and c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('anon', c.oid, 'SELECT')
      and exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.name and p.cmd = 'SELECT')
      and (select bool_and(p.qual like '%' || t.rule || '%') from pg_policies p
        where p.schemaname = 'public' and p.tablename = t.name and p.cmd in ('SELECT', 'ALL')) as ok
  from read_tables t left join pg_class c on c.oid = to_regclass('public.' || t.name)
), behaviour_check as (
  -- D-07 windows: a replacement is due within 7 days, late before today; the status helper stays a pure function.
  select coalesce(
    (select p.provolatile = 'i' from pg_proc p where p.oid = to_regprocedure('zipmori_private.consumable_status(date,date)'))
    and zipmori_private.consumable_status(date '2027-01-08', date '2027-01-01') = 'DUE_SOON'
    and zipmori_private.consumable_status(date '2027-01-09', date '2027-01-01') = 'NORMAL'
    and zipmori_private.consumable_status(date '2026-12-31', date '2027-01-01') = 'OVERDUE'
    and zipmori_private.consumable_status(date '2027-01-01', date '2027-01-01') = 'DUE_SOON',
    false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '0632cbce2b43ecfb0260dabf31b4b688' and octet_length(statements[1]) = 9561), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211001000'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select bool_and(ok) from table_checks), false)
    and (select ok from behaviour_check)
    and (select entries = 1 and matches_local from history) as s14_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  coalesce((select string_agg(name, ', ') from table_checks where ok is not true), '') as failing_tables,
  (select ok from behaviour_check) as behaviour_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
