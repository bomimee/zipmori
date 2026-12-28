-- S24-B-B: read-only catalog check for 20261228000300_fridge_alerts.sql. No food, inbox row, day or member is read.
-- Run through Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects,
-- privileges and function bodies only: this does not prove that a real household hears of its fridge at nine, that the
-- push arrives, or what two workers taking the same household at once do (docs/FRIDGE_DB.md).
with inbox_rules as (
  -- A notice of the fridge is a kind of its own, about a date and no one thing (no subject, reminder, activity or
  -- thanks), for the day itself or three days before, and comes once to each member of each household.
  select coalesce((select pg_get_constraintdef(c.oid) like '%''FRIDGE''::text%'
      from pg_constraint c where c.conrelid = to_regclass('public.notifications') and c.conname = 'notifications_kind_check'), false)
    and coalesce((select bool_and(strpos(pg_get_constraintdef(c.oid), n.needle) > 0)
      from pg_constraint c cross join (values
        ('(kind = ''FAMILY''::text) = (activity_id IS NOT NULL)'),
        ('(kind = ''THANKS''::text) = (thanks_id IS NOT NULL)'),
        ('(kind = ANY (ARRAY[''FAMILY''::text, ''THANKS''::text, ''FRIDGE''::text, ''NEWS''::text])) = (reminder_id IS NULL)'),
        ('(kind = ANY (ARRAY[''FAMILY''::text, ''FRIDGE''::text, ''NEWS''::text])) = (subject_id IS NULL)'),
        ('(kind <> ''FRIDGE''::text) OR ((due_on IS NOT NULL) AND (days_before IS NOT NULL) AND (days_before = ANY (ARRAY[0, 3])))')
      ) n(needle)
      where c.conrelid = to_regclass('public.notifications') and c.conname = 'notifications_source'), false)
    and exists (select 1 from pg_indexes i where i.schemaname = 'public' and i.tablename = 'notifications'
      and i.indexname = 'notifications_one_fridge_notice' and i.indexdef like 'CREATE UNIQUE INDEX %'
      and i.indexdef like '% USING btree (household_id, recipient_id, due_on, days_before) WHERE (kind = ''FRIDGE''::text)') as ok
), days_table as (
  select
    -- Row security on, no policy, and no role reads or writes it directly: the worker's step does.
    coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.fridge_days')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.fridge_days'))
    and coalesce((select bool_and(not has_table_privilege(r.name, 'zipmori_private.fridge_days', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        and not has_any_column_privilege(r.name, 'zipmori_private.fridge_days', 'SELECT,INSERT,UPDATE,REFERENCES'))
      from (values ('anon'), ('authenticated'), ('service_role')) r(name)), false)
    and not exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
      where c.oid = to_regclass('zipmori_private.fridge_days') and a.grantee = 0)
    -- What it keeps: the household, the last day looked at and when. Nothing about anyone.
    and coalesce((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || a.atthasdef::text, ',' order by a.attnum)
      from pg_attribute a where a.attrelid = to_regclass('zipmori_private.fridge_days') and a.attnum > 0 and not a.attisdropped), '')
      = 'household_id:uuid:true:false,looked_on:date:true:false,looked_at:timestamp with time zone:true:false'
    -- One row for a household, gone with it.
    and coalesce((select string_agg(c.conname || ':' || c.contype::text || case when c.contype = 'f' then c.confdeltype::text else '' end, ',' order by c.conname)
      from pg_constraint c where c.conrelid = to_regclass('zipmori_private.fridge_days') and c.contype <> 'n'), '')
      = 'fridge_days_household_id_fkey:fc,fridge_days_pkey:p'
    and coalesce((select pg_get_constraintdef(c.oid) = 'PRIMARY KEY (household_id)'
      from pg_constraint c where c.conname = 'fridge_days_pkey' and c.conrelid = to_regclass('zipmori_private.fridge_days')), false)
    and coalesce((select c.confrelid = to_regclass('public.households')
      from pg_constraint c where c.conname = 'fridge_days_household_id_fkey' and c.conrelid = to_regclass('zipmori_private.fridge_days')), false) as ok
), functions(signature, arguments, result, security_definer, volatility, app, worker) as (
  -- New: the worker's step for its service role only, and the words of a notice, which the inbox of a signed-in
  -- account reads. Made again with the fridge in them: who may run them is as it was.
  values
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 100',
      'TABLE(household_id uuid, looked_on date, outcome text, recipients uuid[])', true, 'v', false, true),
    ('zipmori_private.fridge_due_title(uuid,date)', 'household uuid, day date', 'text', true, 's', true, false),
    ('public.claim_push_jobs(timestamp with time zone,integer,integer)',
      'p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 100, p_lease_seconds integer DEFAULT 120',
      'TABLE(job_id bigint, lease_id uuid, attempt integer, notification_id bigint, household_id uuid, kind text, subject_id uuid, title text, sensitive boolean, due_on date, days_before integer, due_time time without time zone, activity_kind text, actor_name text, tokens text[])',
      true, 'v', false, true),
    ('public.snooze_notification(bigint,timestamp with time zone)', 'p_notification_id bigint, p_until timestamp with time zone DEFAULT NULL::timestamp with time zone',
      'TABLE(notification_id bigint, snoozed_until timestamp with time zone)', true, 'v', true, false),
    ('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)',
      'p_household_id uuid, p_kind text DEFAULT ''ALL''::text, p_unread_only boolean DEFAULT false, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id bigint DEFAULT NULL::bigint, p_limit integer DEFAULT 20',
      'TABLE(id bigint, kind text, subject_id uuid, due_on date, days_before integer, shown_at timestamp with time zone, read_at timestamp with time zone, snoozed boolean, title text, source_state text, due_time time without time zone, activity_kind text, actor_id uuid, category text)',
      false, 's', true, false)
), function_checks as (
  select f.signature,
    coalesce(p.oid is not null
      and p.prosecdef = f.security_definer
      and p.provolatile::text = f.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_arguments(p.oid) = f.arguments
      and pg_get_function_result(p.oid) = f.result
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = f.app
      and has_function_privilege('service_role', p.oid, 'EXECUTE') = f.worker
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from functions f left join pg_proc p on p.oid = to_regprocedure(f.signature)
), replaced(signature, security_definer) as (
  -- Helpers made again with the fridge in them; who may run them is checked by S16, S17 and S23-D.
  values ('zipmori_private.notification_readable(uuid,text,uuid,uuid)', true), ('zipmori_private.wants_notification(uuid,text)', true),
    ('zipmori_private.notification_source_state(public.notifications)', false)
), replaced_checks as (
  select r.signature, coalesce(p.oid is not null and p.prosecdef = r.security_definer
    and coalesce('search_path=""' = any(p.proconfig), false), false) as ok
  from replaced r left join pg_proc p on p.oid = to_regprocedure(r.signature)
), needles(signature, needle, times) as (
  values
    -- What a notice says: the food with that date there now, the oldest first; a signed-in reader for their own
    -- household only.
    ('zipmori_private.fridge_due_title(uuid,date)', 'select (array_agg(f.title order by f.created_at, f.id))[1]', 1),
    ('zipmori_private.fridge_due_title(uuid,date)', $s$case when count(*) > 1 then ' 외 ' || (count(*) - 1) || '개' else '' end$s$, 1),
    ('zipmori_private.fridge_due_title(uuid,date)', 'where f.household_id = household and f.use_by = day', 1),
    ('zipmori_private.fridge_due_title(uuid,date)', 'and (auth.uid() is null or zipmori_private.household_role(household) is not null)', 1),
    -- Every member reads it, it goes by the switch for expiry dates, and it is open while something has its date.
    ('zipmori_private.notification_readable(uuid,text,uuid,uuid)', $s$when 'FRIDGE' then true$s$, 1),
    ('zipmori_private.wants_notification(uuid,text)', $s$when 'FRIDGE' then coalesce(s.deadline_enabled, true)$s$, 1),
    ('zipmori_private.notification_source_state(public.notifications)',
      $s$when 'FRIDGE' then case when zipmori_private.fridge_due_title(note.household_id, note.due_on) is null then 'DONE' else 'OPEN' end$s$, 1),
    -- The inbox: a kind of its filter, named by what is there now, with nothing to come back to.
    ('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)', $s$and p_kind <> 'FRIDGE')$s$, 1),
    ('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)',
      $s$when 'FRIDGE' then zipmori_private.fridge_due_title(n.household_id, n.due_on)$s$, 1),
    ('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)', 'where n.recipient_id = auth.uid() and n.household_id = p_household_id', 1),
    ('public.snooze_notification(bigint,timestamp with time zone)', $s$if note.kind = 'FRIDGE' then$s$, 1),
    ('public.snooze_notification(bigint,timestamp with time zone)', $s$raise exception 'NOT_SNOOZABLE' using errcode = '22023';$s$, 1),
    -- The push: only while something has its date and on the day it was made for, saying what is there now.
    ('public.claim_push_jobs(timestamp with time zone,integer,integer)',
      $s$when note.kind = 'FRIDGE' and zipmori_private.fridge_due_title(note.household_id, note.due_on) is null then 'SOURCE_CHANGED'$s$, 1),
    ('public.claim_push_jobs(timestamp with time zone,integer,integer)',
      $s$when note.kind = 'FRIDGE' and note.due_on - note.days_before <> (select (p_now at time zone h.timezone)::date$s$, 1),
    ('public.claim_push_jobs(timestamp with time zone,integer,integer)',
      $s$if note.kind = 'FRIDGE' then title := zipmori_private.fridge_due_title(note.household_id, note.due_on); end if;$s$, 1),
    ('public.claim_push_jobs(timestamp with time zone,integer,integer)', $s$then 'NO_ACCESS'$s$, 1),
    ('public.claim_push_jobs(timestamp with time zone,integer,integer)', $s$then 'TYPE_OFF'$s$, 1),
    ('public.claim_push_jobs(timestamp with time zone,integer,integer)', $s$then 'PUSH_OFF'$s$, 1),
    -- The step: households not closed whose day has reached 09:00 on their own clock and was not looked at, a number
    -- at a time, skipping those held.
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'if p_now is null or p_limit is null or p_limit not between 1 and 500 then', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'select h.id, (p_now at time zone h.timezone)::date as today', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'where h.deleted_at is null', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', $s$and (p_now at time zone h.timezone)::time >= time '09:00'$s$, 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'where d.household_id = h.id and d.looked_on >= (p_now at time zone h.timezone)::date)', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'order by h.id', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'limit p_limit', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'for no key update of h skip locked', 1),
    -- For today and for in three days, one row and one push for each member now in the household who may read it and
    -- wants it, when something has that date.
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'from (values (0), (3)) as notice(days)', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', $s$select home.id, m.user_id, 'FRIDGE', home.today + notice.days, notice.days, p_now$s$, 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'where m.household_id = home.id', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'and zipmori_private.fridge_due_title(home.id, home.today + notice.days) is not null', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', $s$and zipmori_private.notification_readable(home.id, 'FRIDGE', null, m.user_id)$s$, 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', $s$and zipmori_private.wants_notification(m.user_id, 'FRIDGE')$s$, 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'on conflict do nothing', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'perform zipmori_private.queue_pushes(created, p_now);', 1),
    -- Either way the day is looked at once.
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'values (home.id, home.today, p_now)', 1),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'do update set looked_on = excluded.looked_on, looked_at = excluded.looked_at;', 1),
    -- It names nobody and no food.
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'profiles', 0),
    ('public.queue_fridge_alerts(timestamp with time zone,integer)', 'fridge_items', 0)
), bodies as (
  select coalesce(bool_and(coalesce((length(p.prosrc) - length(replace(p.prosrc, n.needle, ''))) / length(n.needle) = n.times, false)), false) as ok
  from needles n left join pg_proc p on p.oid = to_regprocedure(n.signature)
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = '8ec551f858e6bfd159a5ead34757dae8' and octet_length(statements[1]) = 20894), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261228000300'
)
select
  (select ok from inbox_rules)
    and (select ok from days_table)
    and coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select bool_and(ok) from replaced_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s24bb_catalog_ok,
  (select ok from inbox_rules) as inbox_rules_ok,
  (select ok from days_table) as days_table_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  coalesce((select string_agg(signature, ', ') from replaced_checks where not ok), '') as failing_replaced,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
