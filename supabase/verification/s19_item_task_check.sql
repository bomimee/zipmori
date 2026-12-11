-- S19-D: read-only catalog check for 20261211001600_item_tasks.sql. No user data, item or task is read.
-- Run through Supabase SQL Editor or execute_sql after applying S07~S18 and this migration.
-- Objects and privileges only: this does not prove the screen or a real session (docs/TASK_DB.md).
with item_tasks as (
  -- An INVOKER read for signed-in people only: not anon, not PUBLIC, and not the worker's service role.
  select coalesce((select not p.prosecdef
      and p.provolatile = 's'
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      and pg_get_function_result(p.oid) like '%occurrence_id uuid%repeating boolean%total_count integer%'
      and p.prosrc like '%distinct on (t.id)%' and p.prosrc like '%t.item_id = p_item_id%'
    from pg_proc p where p.oid = to_regprocedure('public.list_item_tasks(uuid,uuid,integer)')), false) as ok
), task_policies as (
  -- The read relies on these: deleted rows and the tasks of an unreadable deadline stay hidden (S09, S12).
  select coalesce((select bool_and(c.relrowsecurity) from pg_class c
      where c.oid in (to_regclass('public.tasks'), to_regclass('public.task_occurrences'))), false)
    and (select count(*) = 2 and bool_and(p.cmd = 'SELECT' and p.qual like '%deleted_at IS NULL%' and p.qual like '%task_visible%')
      from pg_policies p where p.schemaname = 'public' and p.tablename in ('tasks', 'task_occurrences')) as ok
), item_index as (
  select coalesce((select x.indexdef like '%(household_id, item_id)%' and x.indexdef like '%item_id IS NOT NULL%'
      and x.indexdef like '%deleted_at IS NULL%'
    from pg_indexes x where x.schemaname = 'public' and x.tablename = 'tasks' and x.indexname = 'tasks_by_item'), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'd3df3bcfcdf1d4c0c4cb4985b92e6f1f' and octet_length(statements[1]) = 3325), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211001600'
)
select
  (select ok from item_tasks) and (select ok from task_policies) and (select ok from item_index)
    and (select entries = 1 and matches_local from history) as s19_catalog_ok,
  (select ok from item_tasks) as item_tasks_ok,
  (select ok from task_policies) as task_policies_ok,
  (select ok from item_index) as item_index_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
