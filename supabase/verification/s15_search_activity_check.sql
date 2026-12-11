-- S15: read-only catalog check for 20261211001100_search.sql and 20261211001200_activity.sql. No user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying 20261211001000_home_calendar.sql and these migrations.
-- Objects and privileges only: this does not prove JWT/PostgREST behaviour or the server clock (docs/SEARCH_ACTIVITY_DB.md).
with expected_functions(signature, security_definer, authenticated_execute) as (
  values
    -- The search runs as the caller, so the row policies below decide what is matched and counted (TC-018, P-05, D-10).
    ('public.search_household(uuid,text,text,integer)', false, true),
    ('public.list_recent_searches(uuid)', false, true),
    ('public.clear_recent_searches(uuid)', true, true),
    ('zipmori_private.remember_search(uuid,text)', true, true),
    ('zipmori_private.forget_removed_member_searches()', true, false),
    -- The activity keeps deleted sources, so it reads as definer and applies deadline_readable itself (D-10, D-11).
    ('public.list_family_activity(uuid,text,uuid,date,date,timestamptz,text,integer)', true, true),
    ('zipmori_private.record_item_event()', true, false),
    ('zipmori_private.deadline_readable(uuid,uuid,uuid)', true, false),
    -- Helpers the invoker search evaluates as the signed-in user.
    ('zipmori_private.normalize_text(text)', false, true),
    ('zipmori_private.location_path(uuid)', false, true),
    ('zipmori_private.household_today(uuid)', false, true),
    ('zipmori_private.task_overdue(uuid,text,date,time)', false, true),
    ('zipmori_private.deadline_status(date,date)', false, true),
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
  -- Each table the search reads keeps row security and a read policy that asks the visibility rule.
  values
    ('items', 'household_role'), ('locations', 'household_role'), ('tasks', 'task_visible'),
    ('task_occurrences', 'task_visible'), ('deadlines', 'deadline_visible')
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
), history_table as (
  -- Recent keywords: row security on, the owner reads only their own, nobody writes but the definer functions.
  select coalesce(
    (select c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and (select count(*) = 1 and bool_and(p.cmd = 'SELECT' and p.qual like '%auth.uid()%' and p.qual like '%household_role%')
        from pg_policies p where p.schemaname = 'public' and p.tablename = 'search_history')
      and exists (select 1 from pg_indexes i where i.schemaname = 'public' and i.indexname = 'search_history_keyword'
        and i.indexdef like 'CREATE UNIQUE INDEX%lower(keyword)%')
     from pg_class c where c.oid = to_regclass('public.search_history')),
    false) as ok
), events_table as (
  -- Item history: row security on and no direct access; it is read only through list_family_activity.
  select coalesce(
    (select c.relrowsecurity
      and not has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'item_events')
     from pg_class c where c.oid = to_regclass('public.item_events')),
    false) as ok
), trigger_checks as (
  select t.name,
    exists (select 1 from pg_trigger g
      where g.tgrelid = to_regclass(t.relation) and g.tgname = t.name and g.tgenabled = 'O' and not g.tgisinternal
        and g.tgfoid = to_regprocedure(t.handler)) as ok
  from (values
    ('record_item_event', 'public.items', 'zipmori_private.record_item_event()'),
    ('forget_removed_member_searches', 'public.household_memberships', 'zipmori_private.forget_removed_member_searches()')
  ) t(name, relation, handler)
), index_checks as (
  select i.name, to_regclass('public.' || i.name) is not null as ok
  from (values ('search_history_recent'), ('item_events_recent'), ('task_events_recent'), ('consumable_replacements_recent'),
    ('deadline_renewals_recent')) i(name)
), history as (
  select count(*) as entries,
    coalesce(bool_and(case version
      when '20261211001100' then md5(statements[1]) = 'f86d3dc8a76e51e1ae9093dff7455862' and octet_length(statements[1]) = 9720
      when '20261211001200' then md5(statements[1]) = '8f0c6368e5b37f6c6250f598b72e8643' and octet_length(statements[1]) = 9873
    end), false) as matches_local
  from supabase_migrations.schema_migrations where version in ('20261211001100', '20261211001200')
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select bool_and(ok) from table_checks), false)
    and (select ok from history_table)
    and (select ok from events_table)
    and coalesce((select bool_and(ok) from trigger_checks), false)
    and coalesce((select bool_and(ok) from index_checks), false)
    and (select entries = 2 and matches_local from history) as s15_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  coalesce((select string_agg(name, ', ') from table_checks where ok is not true), '') as failing_tables,
  (select ok from history_table) as search_history_ok,
  (select ok from events_table) as item_events_ok,
  coalesce((select string_agg(name, ', ') from trigger_checks where ok is not true), '') as failing_triggers,
  coalesce((select string_agg(name, ', ') from index_checks where ok is not true), '') as failing_indexes,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
