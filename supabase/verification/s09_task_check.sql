-- S09: read-only catalog check for 20261211000500_tasks.sql. No user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying the migration.
-- Objects and privileges only: this does not prove JWT/PostgREST behaviour, the household
-- time zone on a real server clock or concurrent completion from two sessions (docs/TASK_DB.md).
with expected_functions(signature, security_definer, authenticated_execute) as (
  values
    ('public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean)', true, true),
    ('public.update_task(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean)', true, true),
    ('public.change_task_status(uuid,uuid,uuid,text)', true, true),
    ('public.delete_task(uuid,uuid,uuid,integer)', true, true),
    ('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)', false, true),
    ('public.get_task(uuid,uuid)', false, true),
    ('public.list_task_events(uuid,uuid,integer)', false, true),
    ('zipmori_private.task_visible(uuid,uuid)', true, true),
    ('zipmori_private.household_today(uuid)', false, true),
    ('zipmori_private.task_overdue(uuid,text,date,time)', false, true),
    ('zipmori_private.check_task_fields(uuid,text,text,text,boolean,date,time,uuid[])', false, false),
    ('zipmori_private.check_task_links(uuid,uuid[],uuid)', false, false),
    ('zipmori_private.lock_task_occurrence(uuid,uuid)', false, false),
    ('zipmori_private.unassign_removed_member()', true, false)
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
), expected_tables(name, policy) as (
  values
    ('tasks', 'read_household_tasks'),
    ('task_occurrences', 'read_household_task_occurrences'),
    ('task_assignees', 'read_household_task_assignees'),
    ('task_events', 'read_household_task_events')
), table_checks as (
  select e.name,
    c.oid is not null
      and c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and (select array_agg(policyname::text) from pg_policies
        where schemaname = 'public' and tablename = e.name) = array[e.policy] as ok
  from expected_tables e left join pg_class c on c.oid = to_regclass('public.' || e.name)
), constraint_check as (
  select count(*) = 7 as ok from pg_constraint
  where connamespace = 'public'::regnamespace and conname in (
    'tasks_item_same_household', 'task_occurrences_task_same_household', 'task_occurrences_time_needs_date',
    'task_occurrences_done_state', 'task_assignees_occurrence_same_household', 'task_assignees_member',
    'task_events_occurrence_same_household')
), trigger_check as (
  select count(*) = 1 as ok from pg_trigger t
  where not t.tgisinternal and t.tgname = 'unassign_removed_member'
    and t.tgrelid = to_regclass('public.household_memberships')
    and t.tgfoid = to_regprocedure('zipmori_private.unassign_removed_member()')
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '015c58ba5d7dc9dce6114b05a5c28328' and octet_length(statements[1]) = 30926), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211000500'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select bool_and(ok) from table_checks), false)
    and (select ok from constraint_check)
    and (select ok from trigger_check)
    and (select entries = 1 and matches_local from history) as s09_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  (select count(*) filter (where ok) || '/' || count(*) from table_checks) as tables_ok,
  (select ok from constraint_check) as constraints_ok,
  (select ok from trigger_check) as trigger_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
