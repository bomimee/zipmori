-- S11-A: read-only catalog check for 20261211000700_task_repeat.sql. No user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying 20261211000600_task_steps.sql and this migration.
-- Objects and privileges only: this does not prove JWT/PostgREST behaviour, the server clock, or two
-- sessions filling the same rule at once (docs/TASK_DB.md).
with expected_functions(signature, security_definer, authenticated_execute) as (
  values
    ('public.set_task_repeat(uuid,uuid,uuid,integer,text,integer,integer[],integer,date,integer)', true, true),
    ('public.preview_task_repeat(uuid,text,integer,integer[],integer,date,date,integer)', false, true),
    ('public.fill_task_occurrences(uuid,date)', true, true),
    ('public.delete_task(uuid,uuid,uuid,integer)', true, true),
    ('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)', false, true),
    ('public.get_task(uuid,uuid)', false, true),
    ('zipmori_private.check_repeat_fields(text,integer,integer[],integer,integer)', false, true),
    ('zipmori_private.rule_dates(text,integer,integer[],integer,date,date,date)', false, true),
    ('zipmori_private.fill_task_rule(uuid,date)', false, false),
    ('zipmori_private.fill_household_rules(uuid,date)', false, false),
    ('zipmori_private.cut_task_series(uuid,date,uuid)', false, false),
    ('zipmori_private.unassign_removed_rule_member()', true, false)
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
  -- The replaced functions carry the S11 changes, not the S10 bodies.
  select coalesce(
    (select 'repeating' = any(p.proargnames)
      from pg_proc p where p.oid = to_regprocedure('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)'))
    and (select 'repeat' = any(p.proargnames) from pg_proc p where p.oid = to_regprocedure('public.get_task(uuid,uuid)'))
    and (select p.prosrc like '%OCCURRENCE%' from pg_proc p where p.oid = to_regprocedure('public.delete_task(uuid,uuid,uuid,integer)'))
    and (select pg_get_constraintdef(c.oid) like '%REPEAT_STOPPED%' from pg_constraint c
      where c.conrelid = to_regclass('public.task_events') and c.conname = 'task_events_kind_check')
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.household_memberships')
      and t.tgname = 'unassign_removed_rule_member' and not t.tgisinternal)
    and (select count(*) from pg_constraint where conrelid = to_regclass('public.task_occurrences')
      and conname in ('task_occurrences_rule_same_household', 'task_occurrences_rule_slot', 'task_occurrences_rule_has_slot')) = 3,
    false) as ok
), table_check as (
  select c.oid is not null
      and c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and (select array_agg(policyname::text) from pg_policies
        where schemaname = 'public' and tablename = 'task_rules') = array['read_household_task_rules']
      and (select count(*) from pg_constraint where conrelid = c.oid and conname in ('task_rules_task_same_household',
        'task_rules_shape', 'task_rules_end_after_start', 'task_rules_steps_array')) = 4
      and exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisunique
        and i.indexrelid = to_regclass('public.task_rules_one_active') and i.indpred is not null) as ok
  from (select to_regclass('public.task_rules') as oid) r left join pg_class c on c.oid = r.oid
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '4d568159971fd8bd18e222bf3274cfe8' and octet_length(statements[1]) = 32491), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211000700'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from behaviour_check)
    and (select ok from table_check) is true
    and (select entries = 1 and matches_local from history) as s11_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  (select ok from behaviour_check) as replaced_functions_ok,
  coalesce((select ok from table_check), false) as table_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
