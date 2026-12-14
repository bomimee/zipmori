-- S12: read-only catalog check for 20261211000800_consumables.sql. No user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying 20261211000700_task_repeat.sql and this migration.
-- Objects and privileges only: this does not prove JWT/PostgREST behaviour, the server clock, two sessions
-- completing the same round at once, or delivery by the S16 worker (docs/CONSUMABLE_DB.md).
with expected_functions(signature, security_definer, authenticated_execute) as (
  values
    ('public.create_consumable(uuid,uuid,uuid,text,date,integer,text,date,uuid,integer[],text,text,text)', true, true),
    ('public.update_consumable(uuid,uuid,uuid,integer,uuid,text,date,integer,text,date,uuid,integer[],text,text,text)', true, true),
    ('public.replace_consumable(uuid,uuid,uuid,integer,date)', true, true),
    ('public.delete_consumable(uuid,uuid,uuid,integer)', true, true),
    ('public.list_consumables(uuid,text,text,uuid,date,uuid,integer)', false, true),
    ('public.get_consumable(uuid,uuid)', false, true),
    ('public.list_consumable_replacements(uuid,uuid,integer)', false, true),
    ('public.claim_due_reminders(timestamp with time zone,integer)', true, false),
    ('public.delete_item(uuid,uuid,uuid,integer)', true, true),
    ('zipmori_private.reminder_offsets(integer[])', false, false),
    ('zipmori_private.consumable_next_date(date,integer,text)', false, false),
    ('zipmori_private.check_consumable_fields(uuid,uuid,text,date,integer,text,date,integer[],text,text,text)', false, false),
    ('zipmori_private.check_consumable_links(uuid,uuid,uuid,date)', false, false),
    ('zipmori_private.lock_consumable(uuid,uuid)', false, false),
    ('zipmori_private.cancel_reminders(text,uuid,integer)', false, false),
    ('zipmori_private.schedule_reminders(uuid,text,uuid,integer,date,integer[])', false, false),
    ('zipmori_private.unassign_removed_consumable_member()', true, false),
    ('zipmori_private.consumable_reminder_to(uuid,uuid,uuid)', false, true)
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
  -- The worker entry is service_role only; delete_item carries the S12 refusal; the removal trigger exists.
  select coalesce(
    has_function_privilege('service_role', to_regprocedure('public.claim_due_reminders(timestamp with time zone,integer)'), 'EXECUTE')
    and (select p.prosrc like '%ITEM_HAS_CONSUMABLES%' from pg_proc p where p.oid = to_regprocedure('public.delete_item(uuid,uuid,uuid,integer)'))
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.household_memberships')
      and t.tgname = 'unassign_removed_consumable_member' and not t.tgisinternal),
    false) as ok
), member_tables(name, policy, constraint_names) as (
  values
    ('consumables', 'read_household_consumables', array['consumables_item_same_household', 'consumables_assignee_member',
      'consumables_next_after_last', 'consumables_reminders_shape']),
    ('consumable_replacements', 'read_household_consumable_replacements', array['consumable_replacements_same_household',
      'consumable_replacements_one_per_round'])
), table_checks as (
  select t.name,
    c.oid is not null
      and c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and (select array_agg(policyname::text) from pg_policies where schemaname = 'public' and tablename = t.name) = array[t.policy]
      and (select count(*) from pg_constraint where conrelid = c.oid and conname = any(t.constraint_names)) = cardinality(t.constraint_names) as ok
  from member_tables t left join pg_class c on c.oid = to_regclass('public.' || t.name)
), queue_check as (
  -- The reminder queue is private: no member, anon or service_role table access (the worker goes through the function).
  select c.oid is not null
      and c.relrowsecurity
      and not has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and exists (select 1 from pg_constraint where conrelid = c.oid and conname = 'reminders_one_per_schedule') as ok
  from (select to_regclass('zipmori_private.reminders') as oid) r left join pg_class c on c.oid = r.oid
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '0e9ebbd29bd6d991894e0a478448b2ae' and octet_length(statements[1]) = 36840), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211000800'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from behaviour_check)
    and coalesce((select bool_and(ok) from table_checks), false)
    and (select ok from queue_check) is true
    and (select entries = 1 and matches_local from history) as s12_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  (select ok from behaviour_check) as behaviour_ok,
  coalesce((select string_agg(name, ', ') from table_checks where ok is not true), '') as failing_tables,
  coalesce((select ok from queue_check), false) as reminder_queue_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
