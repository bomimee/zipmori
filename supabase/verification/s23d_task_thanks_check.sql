-- S23-D: read-only catalog check for 20261223000100_task_thanks.sql. No thanks, inbox row or push is read. Run
-- through Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects,
-- privileges and command bodies only: this does not prove that a thanks reaches a device (docs/NOTIFICATION_DB.md).
with thanks_table as (
  -- Row security on, no policy, and no role reads or writes it directly: the commands do.
  select coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.task_thanks')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.task_thanks'))
    and not has_table_privilege('anon', 'zipmori_private.task_thanks', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('authenticated', 'zipmori_private.task_thanks', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('service_role', 'zipmori_private.task_thanks', 'SELECT,INSERT,UPDATE,DELETE')
    -- One thanks per sender and doer, never to oneself; it goes with either account and stays with the occurrence.
    and coalesce((select string_agg(c.conname || ':' || c.contype::text || case when c.contype = 'f' then c.confdeltype::text else '' end, ',' order by c.conname) from pg_constraint c
      where c.conrelid = to_regclass('zipmori_private.task_thanks')), '')
      = 'task_thanks_not_self:c,task_thanks_occurrence:fa,task_thanks_once:u,task_thanks_pkey:p,task_thanks_recipient_id_fkey:fc,task_thanks_sender_id_fkey:fc'
    and coalesce((select pg_get_constraintdef(c.oid) = 'UNIQUE (occurrence_id, sender_id, recipient_id)' from pg_constraint c
      where c.conname = 'task_thanks_once' and c.conrelid = to_regclass('zipmori_private.task_thanks')), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%(sender_id <> recipient_id)%' from pg_constraint c
      where c.conname = 'task_thanks_not_self' and c.conrelid = to_regclass('zipmori_private.task_thanks')), false)
    and (select count(*) = 2 from pg_indexes i where i.schemaname = 'zipmori_private' and i.tablename = 'task_thanks'
      and i.indexname in ('task_thanks_by_sender', 'task_thanks_by_recipient'))
    and exists (select 1 from pg_indexes i where i.schemaname = 'public' and i.indexname = 'task_occurrences_done_lately'
      and i.indexdef like '%(household_id, completed_at DESC)%' and i.indexdef like '%completed_at IS NOT NULL%'
      and i.indexdef like '%deleted_at IS NULL%') as ok
), inbox as (
  -- A fifth kind whose row points at its thanks and at the task; the other kinds keep their one source.
  select coalesce((select pg_get_constraintdef(c.oid) like '%''THANKS''%' and pg_get_constraintdef(c.oid) like '%''FAMILY''%'
      from pg_constraint c where c.conname = 'notifications_kind_check' and c.conrelid = to_regclass('public.notifications')), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%thanks_id IS NOT NULL%' and pg_get_constraintdef(c.oid) like '%reminder_id IS NULL%'
        and pg_get_constraintdef(c.oid) like '%activity_id IS NOT NULL%' and pg_get_constraintdef(c.oid) like '%subject_id IS NULL%'
      from pg_constraint c where c.conname = 'notifications_source' and c.conrelid = to_regclass('public.notifications')), false)
    and coalesce((select pg_get_constraintdef(c.oid) = 'UNIQUE (thanks_id, recipient_id)' from pg_constraint c
      where c.conname = 'notifications_one_per_thanks' and c.conrelid = to_regclass('public.notifications')), false)
    and coalesce((select c.confdeltype = 'c' and c.confrelid = to_regclass('zipmori_private.task_thanks') from pg_constraint c
      where c.conname = 'notifications_thanks_id_fkey' and c.conrelid = to_regclass('public.notifications')), false)
    -- Still read-only for the app, through the one policy of S17.
    and not has_table_privilege('authenticated', 'public.notifications', 'INSERT,UPDATE,DELETE,TRUNCATE')
    and (select count(*) = 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'notifications') as ok
), commands(signature, result) as (
  values ('public.send_task_thanks(uuid,uuid,uuid)', 'jsonb'),
    ('public.list_thankable_tasks(uuid,integer)', 'TABLE(occurrence_id uuid, title text, completed_by uuid, completed_at timestamp with time zone)'),
    ('public.list_task_thanks(uuid,uuid)', 'TABLE(sender_id uuid, created_at timestamp with time zone)'),
    ('zipmori_private.thanks_sender(bigint)', 'uuid')
), command_checks as (
  -- Signed-in accounts only, as DEFINER with a pinned path.
  select c.signature,
    coalesce(p.oid is not null
      and p.prosecdef
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_result(p.oid) = c.result
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from commands c left join pg_proc p on p.oid = to_regprocedure(c.signature)
), bodies as (
  -- The rules of a thanks: a member who reads the task, a finished task, not one's own, a doer still here; once;
  -- the doer's inbox row only when they may read it, with its push.
  select coalesce((select p.prosrc like '%zipmori_private.command_actor(p_request_id)%'
      and p.prosrc like '%zipmori_private.lock_location_household(p_household_id)%'
      and p.prosrc like '%zipmori_private.replay(actor, ''send_task_thanks'', p_request_id, payload)%'
      and p.prosrc like '%zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id)%'
      and p.prosrc like '%finished.status <> ''DONE''%' and p.prosrc like '%finished.completed_by = actor%'
      and p.prosrc like '%m.user_id = finished.completed_by and m.removed_at is null%'
      and p.prosrc like '%on conflict on constraint task_thanks_once do nothing%'
      and p.prosrc like '%zipmori_private.notification_readable(p_household_id, ''THANKS'', p_occurrence_id, finished.completed_by)%'
      and p.prosrc like '%zipmori_private.queue_pushes(array[note], now())%'
      from pg_proc p where p.oid = to_regprocedure('public.send_task_thanks(uuid,uuid,uuid)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.household_role(p_household_id) is null%'
      and p.prosrc like '%o.completed_by <> me and o.completed_at >= now() - interval ''7 days''%'
      and p.prosrc like '%zipmori_private.task_visible(p_household_id, o.task_id)%'
      and p.prosrc like '%k.sender_id = me and k.recipient_id = o.completed_by%'
      and p.prosrc like '%m.user_id = o.completed_by and m.removed_at is null%'
      from pg_proc p where p.oid = to_regprocedure('public.list_thankable_tasks(uuid,integer)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.household_role(p_household_id) is null%'
      and p.prosrc like '%o.completed_by = k.recipient_id%'
      and p.prosrc like '%zipmori_private.task_visible(p_household_id, o.task_id)%'
      and p.prosrc like '%m.user_id = k.sender_id and m.removed_at is null%'
      from pg_proc p where p.oid = to_regprocedure('public.list_task_thanks(uuid,uuid)')), false)
    and coalesce((select p.prosrc like '%k.id = thanks and k.recipient_id = auth.uid()%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.thanks_sender(bigint)')), false) as ok
), replaced(signature, security_definer, app, service, needle) as (
  -- The S16 and S17 functions that learned the kind: same security and callers as before.
  values
    ('zipmori_private.notification_readable(uuid,text,uuid,uuid)', true, false, false, '%when ''THANKS'' then exists (%'),
    ('zipmori_private.wants_notification(uuid,text)', true, false, false, '%when ''THANKS'' then true%'),
    ('zipmori_private.notification_subject(uuid,text,uuid)', true, false, false, '%notification_kind in (''TASK'', ''THANKS'')%'),
    ('zipmori_private.notification_source_state(public.notifications)', false, true, false, '%when ''THANKS'' then (select ''DELETED'' where not exists%'),
    ('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)', false, true, false,
      '%coalesce(a.actor_id, zipmori_private.thanks_sender(n.thanks_id))%'),
    ('public.snooze_notification(bigint,timestamp with time zone)', true, true, false, '%note.kind in (''FAMILY'', ''THANKS'')%'),
    ('public.claim_push_jobs(timestamp with time zone,integer,integer)', true, false, true, '%k.sender_id where k.id = note.thanks_id%')
), replaced_checks as (
  select r.signature,
    coalesce(p.oid is not null
      and p.prosecdef = r.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = r.app
      and has_function_privilege('service_role', p.oid, 'EXECUTE') = r.service
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      and p.prosrc like r.needle, false) as ok
  from replaced r left join pg_proc p on p.oid = to_regprocedure(r.signature)
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '8357ea73efe9a993f0c39162a9fe708f' and octet_length(statements[1]) = 24027), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261223000100'
)
select
  (select ok from thanks_table)
    and (select ok from inbox)
    and coalesce((select bool_and(ok) from command_checks), false)
    and (select ok from bodies)
    and coalesce((select bool_and(ok) from replaced_checks), false)
    and (select entries = 1 and matches_local from history) as s23d_catalog_ok,
  (select ok from thanks_table) as thanks_table_ok,
  (select ok from inbox) as inbox_ok,
  (select count(*) filter (where ok) || '/' || count(*) from command_checks) as commands_ok,
  coalesce((select string_agg(signature, ', ') from command_checks where not ok), '') as failing_commands,
  (select ok from bodies) as bodies_ok,
  (select count(*) filter (where ok) || '/' || count(*) from replaced_checks) as replaced_ok,
  coalesce((select string_agg(signature, ', ') from replaced_checks where not ok), '') as failing_replaced,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
