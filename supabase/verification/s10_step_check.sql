-- S10: read-only catalog check for 20261211000600_task_steps.sql. No user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying 20261211000500_tasks.sql and this migration.
-- Objects and privileges only: this does not prove JWT/PostgREST behaviour or concurrent step
-- changes from two sessions (docs/TASK_DB.md).
with expected_functions(signature, security_definer, authenticated_execute) as (
  values
    ('public.add_task_step(uuid,uuid,uuid,text,text,uuid)', true, true),
    ('public.update_task_step(uuid,uuid,uuid,integer,text,text,uuid)', true, true),
    ('public.change_task_step(uuid,uuid,uuid,text)', true, true),
    ('public.delete_task_step(uuid,uuid,uuid,integer)', true, true),
    ('public.reorder_task_steps(uuid,uuid,uuid,uuid[])', true, true),
    ('public.list_task_steps(uuid,uuid)', false, true),
    ('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)', false, true),
    ('public.get_task(uuid,uuid)', false, true),
    ('public.change_task_status(uuid,uuid,uuid,text)', true, true),
    ('zipmori_private.check_step_fields(uuid,text,text)', false, false),
    ('zipmori_private.check_step_assignee(uuid,uuid)', false, false),
    ('zipmori_private.lock_task_step(uuid,uuid)', false, false),
    ('zipmori_private.require_open_parent(uuid)', false, false),
    ('zipmori_private.renumber_steps(uuid,uuid[])', false, false),
    ('zipmori_private.step_progress(uuid)', false, false),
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
), behaviour_check as (
  -- The replaced functions carry the S10 changes, not the S09 bodies.
  select coalesce(
    (select 'step_count' = any(p.proargnames) and 'done_step_count' = any(p.proargnames)
      from pg_proc p where p.oid = to_regprocedure('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)'))
    and (select 'step_count' = any(p.proargnames) from pg_proc p where p.oid = to_regprocedure('public.get_task(uuid,uuid)'))
    and (select p.prosrc like '%STEPS_REMAINING%' from pg_proc p where p.oid = to_regprocedure('public.change_task_status(uuid,uuid,uuid,text)'))
    and (select p.prosrc like '%task_steps%' from pg_proc p where p.oid = to_regprocedure('zipmori_private.unassign_removed_member()'))
    and (select pg_get_constraintdef(c.oid) like '%STEPS_REORDERED%' from pg_constraint c
      where c.conrelid = to_regclass('public.task_events') and c.conname = 'task_events_kind_check'), false) as ok
), table_check as (
  select c.oid is not null
      and c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and (select array_agg(policyname::text) from pg_policies
        where schemaname = 'public' and tablename = 'task_steps') = array['read_household_task_steps']
      and (select count(*) from pg_constraint where conrelid = c.oid
        and conname in ('task_steps_occurrence_same_household', 'task_steps_assignee_member')) = 2
      and exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisunique
        and i.indexrelid = to_regclass('public.task_steps_live_position') and i.indpred is not null) as ok
  from (select to_regclass('public.task_steps') as oid) r left join pg_class c on c.oid = r.oid
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '993895cb3dd37a489473572e378333ab' and octet_length(statements[1]) = 31740), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211000600'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from behaviour_check)
    and (select ok from table_check) is true
    and (select entries = 1 and matches_local from history) as s10_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  (select ok from behaviour_check) as replaced_functions_ok,
  coalesce((select ok from table_check), false) as table_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
