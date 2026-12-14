-- S13: read-only catalog check for 20261211000900_deadlines.sql. No user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying 20261211000800_consumables.sql and this migration.
-- Objects and privileges only: this does not prove JWT/PostgREST behaviour, the server clock, two sessions
-- renewing the same round at once, or delivery by the S16 worker (docs/DEADLINE_DB.md).
with expected_functions(signature, security_definer, authenticated_execute) as (
  values
    ('public.create_deadline(uuid,uuid,text,text,date,uuid,uuid,integer,text,integer[],text,text,uuid[])', true, true),
    ('public.update_deadline(uuid,uuid,uuid,integer,text,text,date,uuid,uuid,integer,text,integer[],text,text,uuid[])', true, true),
    ('public.renew_deadline(uuid,uuid,uuid,integer,date)', true, true),
    ('public.delete_deadline(uuid,uuid,uuid,integer)', true, true),
    ('public.create_deadline_task(uuid,uuid,uuid,text,text,text,date,time without time zone,uuid[],boolean)', true, true),
    ('public.list_deadlines(uuid,text,text,uuid,text,text,text,uuid,integer)', true, true),
    ('public.get_deadline(uuid,uuid)', true, true),
    ('public.list_deadline_renewals(uuid,uuid,integer)', true, true),
    ('public.list_deadline_tasks(uuid,uuid)', true, true),
    ('public.claim_due_reminders(timestamp with time zone,integer)', true, false),
    ('zipmori_private.deadline_readable(uuid,uuid,uuid)', true, false),
    ('zipmori_private.deadline_visible(uuid,uuid)', true, true),
    ('zipmori_private.task_visible(uuid,uuid)', true, true),
    -- S14 (20261211001000) grants it to authenticated for its invoker reads; either state passes here.
    ('zipmori_private.deadline_status(date,date)', false, null),
    ('zipmori_private.check_deadline_fields(uuid,text,text,date,integer,text,integer[],text,text,uuid[])', false, false),
    ('zipmori_private.check_deadline_links(uuid,uuid,uuid,uuid,text,uuid[])', false, false),
    ('zipmori_private.lock_deadline(uuid,uuid)', false, false),
    ('zipmori_private.require_deadline_editor(public.deadlines,uuid)', false, false),
    ('zipmori_private.deadline_reminder_to(uuid,uuid)', true, false),
    ('zipmori_private.prune_deadline_tasks(uuid,uuid,uuid)', false, false),
    ('zipmori_private.check_deadline_task_assignee()', true, false),
    ('zipmori_private.check_deadline_step_assignee()', true, false),
    ('zipmori_private.refuse_deadline_task_repeat()', true, false),
    ('zipmori_private.release_removed_deadline_member()', true, false)
), function_checks as (
  select e.signature,
    p.oid is not null
      and p.prosecdef = e.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and (e.authenticated_execute is null or has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.authenticated_execute)
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE') as ok
  from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
), expected_triggers(relation, name) as (
  values
    ('public.task_assignees', 'check_deadline_task_assignee'),
    ('public.task_steps', 'check_deadline_step_assignee'),
    ('public.task_rules', 'refuse_deadline_task_repeat'),
    ('public.household_memberships', 'release_removed_deadline_member')
), behaviour_check as (
  -- Tasks narrow to their deadline's readers (D-10); the guards and the removal trigger exist; the worker
  -- entry is service_role only and the queue takes deadline reminders.
  select coalesce(
    (select p.prosrc like '%deadline_readable%' from pg_proc p where p.oid = to_regprocedure('zipmori_private.task_visible(uuid,uuid)'))
    and (select count(*) from expected_triggers e join pg_trigger t on t.tgrelid = to_regclass(e.relation) and t.tgname = e.name
      and not t.tgisinternal) = (select count(*) from expected_triggers)
    and has_function_privilege('service_role', to_regprocedure('public.claim_due_reminders(timestamp with time zone,integer)'), 'EXECUTE')
    and exists (select 1 from pg_constraint where conrelid = to_regclass('zipmori_private.reminders')
      and conname = 'reminders_subject_type_check' and pg_get_constraintdef(oid) like '%DEADLINE%')
    and exists (select 1 from pg_constraint where conrelid = to_regclass('public.tasks') and conname = 'tasks_deadline_same_household'),
    false) as ok
), member_tables(name, policy, constraint_names) as (
  values
    ('deadlines', 'read_visible_deadlines', array['deadlines_household_scope', 'deadlines_target_member', 'deadlines_assignee_member',
      'deadlines_repeat_pair', 'deadlines_reminders_shape']),
    ('deadline_members', 'read_visible_deadline_members', array['deadline_members_deadline_same_household', 'deadline_members_member']),
    ('deadline_renewals', 'read_visible_deadline_renewals', array['deadline_renewals_same_household', 'deadline_renewals_one_per_round',
      'deadline_renewals_later'])
), table_checks as (
  select t.name,
    c.oid is not null
      and c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and (select array_agg(policyname::text) from pg_policies where schemaname = 'public' and tablename = t.name) = array[t.policy]
      -- P-05: every read policy asks the one ACL rule, never the household role alone.
      and (select bool_and(qual like '%deadline_visible%') from pg_policies where schemaname = 'public' and tablename = t.name)
      and (select count(*) from pg_constraint where conrelid = c.oid and conname = any(t.constraint_names)) = cardinality(t.constraint_names) as ok
  from member_tables t left join pg_class c on c.oid = to_regclass('public.' || t.name)
), queue_check as (
  -- The reminder queue stays private: no member, anon or service_role table access.
  select c.oid is not null
      and c.relrowsecurity
      and not has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as ok
  from (select to_regclass('zipmori_private.reminders') as oid) r left join pg_class c on c.oid = r.oid
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '985d574e54ec26145bef8101cc78ec36' and octet_length(statements[1]) = 46129), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211000900'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from behaviour_check)
    and coalesce((select bool_and(ok) from table_checks), false)
    and (select ok from queue_check) is true
    and (select entries = 1 and matches_local from history) as s13_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  (select ok from behaviour_check) as behaviour_ok,
  coalesce((select string_agg(name, ', ') from table_checks where ok is not true), '') as failing_tables,
  coalesce((select ok from queue_check), false) as reminder_queue_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
