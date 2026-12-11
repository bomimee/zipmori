-- S17-A: read-only catalog check for 20261211001400_notification_inbox.sql. No user data, token or notification is read.
-- Run through Supabase SQL Editor or execute_sql after applying 20261211001300_notifications.sql and this migration.
-- Objects and privileges only: this does not prove push delivery, device registration or the server clock
-- (docs/NOTIFICATION_DB.md).
with expected_functions(signature, security_definer) as (
  values
    -- Reads go through row security; writes are definer functions that act on the caller's own rows only.
    ('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)', false),
    ('public.count_unread_notifications(uuid)', false),
    ('public.mark_notifications_read(uuid,bigint[])', true),
    ('public.snooze_notification(bigint,timestamp with time zone)', true),
    ('public.get_notification_settings()', true),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone)', true),
    ('public.register_push_token(text,text)', true),
    ('public.unregister_push_token(text)', true),
    ('zipmori_private.notification_source_state(public.notifications)', false)
), function_checks as (
  -- Signed-in people only: not anon, not PUBLIC, and not the worker's service role.
  select e.signature,
    coalesce(p.oid is not null
      and p.prosecdef = e.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
), inbox as (
  -- Snoozed rows stay hidden from their recipient until they come back; the inbox is still read-only.
  select coalesce((select c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and (select count(*) = 1 and bool_and(p.cmd = 'SELECT' and p.qual like '%auth.uid()%'
          and p.qual like '%snoozed_until%' and p.qual like '%notification_visible%')
        from pg_policies p where p.schemaname = 'public' and p.tablename = 'notifications')
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'snoozed_until' and not a.attisdropped)
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'shown_at' and a.attgenerated = 's')
      and exists (select 1 from pg_indexes x where x.schemaname = 'public' and x.indexname = 'notifications_shown'
        and x.indexdef like '%(recipient_id, household_id, shown_at DESC, id DESC)')
    from pg_class c where c.oid = to_regclass('public.notifications')), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'e8d611649b03e7575e3a2482f73ea8ec' and octet_length(statements[1]) = 16164), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211001400'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from inbox)
    and (select entries = 1 and matches_local from history) as s17_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from inbox) as inbox_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
