-- S16: read-only catalog check for 20261211001300_notifications.sql. No user data, token or notification is read.
-- Run through Supabase SQL Editor or execute_sql after applying 20261211001200_activity.sql and this migration.
-- Objects and privileges only: this does not prove the worker, Expo delivery, pg_cron or the server clock
-- (docs/NOTIFICATION_DB.md).
with expected_functions(signature, security_definer, authenticated_execute, service_execute) as (
  values
    -- The worker's entry points: service_role only.
    ('public.claim_due_reminders(timestamp with time zone,integer)', true, false, true),
    ('public.process_activity_outbox(timestamp with time zone,integer)', true, false, true),
    ('public.fill_all_task_occurrences(integer)', true, false, true),
    ('public.claim_push_jobs(timestamp with time zone,integer,integer)', true, false, true),
    ('public.finish_push_job(bigint,uuid,text,jsonb,text,text[],timestamp with time zone)', true, false, true),
    ('public.claim_push_receipts(timestamp with time zone,integer)', true, false, true),
    ('public.record_push_receipts(bigint,jsonb,text[],timestamp with time zone)', true, false, true),
    ('public.start_notification_run(timestamp with time zone)', true, false, true),
    ('public.finish_notification_run(bigint,jsonb,text,timestamp with time zone)', true, false, true),
    ('public.notification_queue_status(timestamp with time zone)', true, false, true),
    -- The read policy asks the caller's view only; whether someone else may read is never exposed.
    ('zipmori_private.notification_visible(uuid,text,uuid)', true, true, null),
    ('zipmori_private.notification_readable(uuid,text,uuid,uuid)', true, false, null),
    ('zipmori_private.wants_notification(uuid,text)', true, false, null),
    ('zipmori_private.push_allowed(uuid)', true, false, null),
    ('zipmori_private.push_time(uuid,uuid,timestamp with time zone)', true, false, null),
    ('zipmori_private.task_reminder_slot(uuid)', false, false, null),
    ('zipmori_private.schedule_task_reminder(uuid)', false, false, null),
    ('zipmori_private.reschedule_task_reminder()', true, false, null),
    ('zipmori_private.reschedule_task_series_reminders()', true, false, null),
    ('zipmori_private.task_reminder_to(uuid,uuid)', true, false, null),
    ('zipmori_private.reminder_recipients(uuid,text,uuid)', true, false, null),
    ('zipmori_private.reminder_current(zipmori_private.reminders)', true, false, null),
    ('zipmori_private.notification_subject(uuid,text,uuid)', true, false, null),
    ('zipmori_private.queue_pushes(bigint[],timestamp with time zone)', false, false, null),
    ('zipmori_private.cancel_removed_member_pushes()', true, false, null)
), function_checks as (
  select e.signature,
    p.oid is not null
      and p.prosecdef = e.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.authenticated_execute
      and (e.service_execute is null or has_function_privilege('service_role', p.oid, 'EXECUTE') = e.service_execute)
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE') as ok
  from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
), own_tables as (
  -- Inbox rows and settings: row security on, each person reads only their own, nobody writes directly.
  select t.name,
    coalesce((select c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and (select count(*) = 1 and bool_and(p.cmd = 'SELECT' and p.qual like '%auth.uid()%' and p.qual like '%' || t.rule || '%')
        from pg_policies p where p.schemaname = 'public' and p.tablename = t.name)
     from pg_class c where c.oid = to_regclass('public.' || t.name)), false) as ok
  from (values ('notifications', 'notification_visible'), ('notification_settings', 'user_id')) t(name, rule)
), private_tables as (
  -- The push queue, devices and the run log: reached only through the definer functions, by nobody directly.
  select t.name,
    coalesce((select c.relrowsecurity
      and not has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     from pg_class c where c.oid = to_regclass('zipmori_private.' || t.name)), false) as ok
  from (values ('push_jobs'), ('push_tokens'), ('notification_runs'), ('reminders')) t(name)
), constraint_checks as (
  -- One inbox row per event and recipient, one push per inbox row, one lease holder, task reminders and expiry.
  select k.name,
    exists (select 1 from pg_constraint c where c.conrelid = to_regclass(k.relation) and c.conname = k.name
      and pg_get_constraintdef(c.oid) like k.shape) as ok
  from (values
    ('notifications_one_per_reminder', 'public.notifications', 'UNIQUE (reminder_id, recipient_id)'),
    ('notifications_one_per_activity', 'public.notifications', 'UNIQUE (activity_id, recipient_id)'),
    ('notifications_member', 'public.notifications', 'FOREIGN KEY (household_id, recipient_id)%'),
    ('push_jobs_one_per_notification', 'zipmori_private.push_jobs', 'UNIQUE (notification_id)'),
    ('push_jobs_lease', 'zipmori_private.push_jobs', 'CHECK%SENDING%lease_id IS NOT NULL%leased_until IS NOT NULL%'),
    ('notification_settings_quiet_window', 'public.notification_settings', 'CHECK%quiet_start <> quiet_end%'),
    ('reminders_subject_type_check', 'zipmori_private.reminders', '%TASK%'),
    ('reminders_status_check', 'zipmori_private.reminders', '%EXPIRED%')
  ) k(name, relation, shape)
), index_checks as (
  select i.name,
    exists (select 1 from pg_indexes x where x.schemaname = i.schema and x.indexname = i.name and x.indexdef like i.shape) as ok
  from (values
    ('zipmori_private', 'reminders_one_pending', 'CREATE UNIQUE INDEX%(subject_type, subject_id, days_before) WHERE (status = ''PENDING''::text)'),
    ('public', 'notifications_inbox', '%(recipient_id, created_at DESC, id DESC)'),
    ('zipmori_private', 'push_jobs_due', '%WHERE (status = ''PENDING''::text)'),
    ('zipmori_private', 'push_jobs_leased', '%WHERE (status = ''SENDING''::text)'),
    ('zipmori_private', 'push_jobs_unread_receipts', '%WHERE ((status = ''SENT''::text) AND (receipts_checked_at IS NULL))'),
    ('zipmori_private', 'push_tokens_active', '%WHERE (disabled_at IS NULL)'),
    ('zipmori_private', 'notification_runs_by_start', '%(started_at)')
  ) i(schema, name, shape)
), trigger_checks as (
  select t.name,
    exists (select 1 from pg_trigger g
      where g.tgrelid = to_regclass(t.relation) and g.tgname = t.name and g.tgenabled = 'O' and not g.tgisinternal
        and g.tgfoid = to_regprocedure(t.handler)) as ok
  from (values
    ('reschedule_task_reminder', 'public.task_occurrences', 'zipmori_private.reschedule_task_reminder()'),
    ('reschedule_task_series_reminders', 'public.tasks', 'zipmori_private.reschedule_task_series_reminders()'),
    ('cancel_removed_member_pushes', 'public.household_memberships', 'zipmori_private.cancel_removed_member_pushes()')
  ) t(name, relation, handler)
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'b19bb5b3d692e88e308a6e311726641b' and octet_length(statements[1]) = 46523), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211001300'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select bool_and(ok) from own_tables), false)
    and coalesce((select bool_and(ok) from private_tables), false)
    and coalesce((select bool_and(ok) from constraint_checks), false)
    and coalesce((select bool_and(ok) from index_checks), false)
    and coalesce((select bool_and(ok) from trigger_checks), false)
    and (select entries = 1 and matches_local from history) as s16_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  coalesce((select string_agg(name, ', ') from own_tables where ok is not true), '') as failing_own_tables,
  coalesce((select string_agg(name, ', ') from private_tables where ok is not true), '') as failing_private_tables,
  coalesce((select string_agg(name, ', ') from constraint_checks where ok is not true), '') as failing_constraints,
  coalesce((select string_agg(name, ', ') from index_checks where ok is not true), '') as failing_indexes,
  coalesce((select string_agg(name, ', ') from trigger_checks where ok is not true), '') as failing_triggers,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
