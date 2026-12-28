-- S23-F: read-only catalog check for 20261224000100_family_birthday.sql. No deadline and no notification is read. Run
-- through Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges
-- and function bodies only: this does not prove that a birthday reminder reaches a phone (docs/DEADLINE_DB.md).
with category as (
  -- The table takes the five categories it had and a birthday, nothing else.
  select coalesce((select c.contype = 'c' and c.convalidated
      and pg_get_constraintdef(c.oid) like '%(category = ANY (ARRAY[''INSURANCE''::text, ''CAR''::text, ''CONTRACT''::text, ''DOCUMENT''::text, ''OTHER''::text, ''BIRTHDAY''::text]))%'
    from pg_constraint c where c.conname = 'deadlines_category_check' and c.conrelid = to_regclass('public.deadlines')), false)
    -- What the worker looks through for birthdays to move on.
    and exists (select 1 from pg_indexes i where i.schemaname = 'public' and i.tablename = 'deadlines' and i.indexname = 'deadlines_birthdays_to_roll'
      and i.indexdef like '%(expires_on) WHERE ((category = ''BIRTHDAY''::text) AND (deleted_at IS NULL) AND (repeat_value IS NOT NULL))') as ok
), functions(signature, result, security_definer, volatility, app, worker) as (
  values
    ('zipmori_private.check_deadline_fields(uuid,text,text,date,integer,text,integer[],text,text,uuid[])', 'void', false, 'i', false, false),
    ('public.list_deadlines(uuid,text,text,uuid,text,text,text,uuid,integer)',
      'TABLE(deadline_id uuid, category text, title text, expires_on date, status text, days_left integer, target_member_id uuid, assignee_id uuid, visibility text, owner_id uuid, can_edit boolean, reminder_to uuid, round integer, version integer, updated_at timestamp with time zone, sort_key text, total_count integer, due_count integer)',
      true, 's', true, null),
    ('public.get_home_summary(uuid)',
      'TABLE(today_task_count integer, overdue_task_count integer, replace_count integer, expiry_count integer)', false, 's', true, null),
    ('zipmori_private.birthday_reminder_to(uuid,uuid)', 'uuid[]', true, 's', false, false),
    ('zipmori_private.reminder_recipients(uuid,text,uuid)', 'uuid[]', true, 's', false, false),
    ('zipmori_private.notification_subject(uuid,text,uuid)', 'TABLE(title text, sensitive boolean)', true, 's', false, false),
    ('zipmori_private.roll_birthdays(timestamp with time zone,integer)', 'integer', true, 'v', false, false),
    ('public.claim_due_reminders(timestamp with time zone,integer)',
      'TABLE(reminder_id bigint, household_id uuid, subject_type text, subject_id uuid, subject_name text, sensitive boolean, due_on date, days_before integer, remind_at timestamp with time zone, outcome text, recipients uuid[])',
      true, 'v', false, true),
    ('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)',
      'TABLE(id bigint, kind text, subject_id uuid, due_on date, days_before integer, shown_at timestamp with time zone, read_at timestamp with time zone, snoozed boolean, title text, source_state text, due_time time without time zone, activity_kind text, actor_id uuid, category text)',
      false, 's', true, false)
), function_checks as (
  -- Made or made again here: the lists and the home's counts for signed-in accounts, the reminder step for the worker
  -- only, the rest for nobody but the database's own functions. Never anon or PUBLIC; a pinned path everywhere.
  -- worker null: not judged. S13 and S14 made those two, and "create or replace" keeps their rights: Supabase gives
  -- the server's own role new functions by default, and neither migration took that back.
  select f.signature,
    coalesce(p.oid is not null
      and p.prosecdef = f.security_definer
      and p.provolatile::text = f.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_result(p.oid) = f.result
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = f.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and (f.worker is null or has_function_privilege('service_role', p.oid, 'EXECUTE') = f.worker)
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from functions f left join pg_proc p on p.oid = to_regprocedure(f.signature)
), bodies as (
  -- The category is known to the command check and the list filter; the list still shows only what its reader may
  -- read, and counts no birthday among what is due soon or expired.
  select coalesce((select p.prosrc like '%deadline_category not in (''INSURANCE'', ''CAR'', ''CONTRACT'', ''DOCUMENT'', ''OTHER'', ''BIRTHDAY'')%'
      and p.prosrc like '%VALIDATION_ERROR%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.check_deadline_fields(uuid,text,text,date,integer,text,integer[],text,text,uuid[])')), false)
    and coalesce((select p.prosrc like '%p_category not in (''ALL'', ''INSURANCE'', ''CAR'', ''CONTRACT'', ''DOCUMENT'', ''OTHER'', ''BIRTHDAY'')%'
      and p.prosrc like '%zipmori_private.household_role(p_household_id) is null%'
      and p.prosrc like '%d.household_id = p_household_id and d.deleted_at is null%'
      and p.prosrc like '%and zipmori_private.deadline_readable(p_household_id, d.id, actor)%'
      and p.prosrc like '%from base x where x.row_status <> ''NORMAL'' and x.row_category <> ''BIRTHDAY'')%'
      from pg_proc p where p.oid = to_regprocedure('public.list_deadlines(uuid,text,text,uuid,text,text,text,uuid,integer)')), false)
    -- A birthday is not an expiry on the home either; the other counts are as they were.
    and coalesce((select p.prosrc like '%zipmori_private.household_role(p_household_id) is null%'
      and p.prosrc like '%where o.household_id = p_household_id and o.status <> ''DONE'' and o.due_date <= today%'
      and p.prosrc like '%where c.household_id = p_household_id and zipmori_private.consumable_status(c.next_replace_on, today) <> ''NORMAL''),%'
      and p.prosrc like '%where d.household_id = p_household_id and d.category <> ''BIRTHDAY''%and zipmori_private.deadline_status(d.expires_on, today) <> ''NORMAL'');%'
      from pg_proc p where p.oid = to_regprocedure('public.get_home_summary(uuid)')), false)
    -- A birthday reminds the members who read it now, except its person; any other deadline one person, as before.
    and coalesce((select p.prosrc like '%join public.household_memberships m on m.household_id = d.household_id%'
      and p.prosrc like '%where d.household_id = household and d.id = deadline%'
      and p.prosrc like '%and m.user_id is distinct from d.target_member_id%'
      and p.prosrc like '%and zipmori_private.deadline_readable(household, deadline, m.user_id);%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.birthday_reminder_to(uuid,uuid)')), false)
    and coalesce((select p.prosrc like '%when ''TASK'' then zipmori_private.task_reminder_to(household, subject)%'
      and p.prosrc like '%select zipmori_private.consumable_reminder_to(c.household_id, c.assignee_id, c.created_by)%'
      and p.prosrc like '%where d.household_id = household and d.id = subject and d.category = ''BIRTHDAY'')%'
      and p.prosrc like '%then zipmori_private.birthday_reminder_to(household, subject)%'
      and p.prosrc like '%else array_remove(array[zipmori_private.deadline_reminder_to(household, subject)], null)%'
      and p.prosrc like '%else ''{}''::uuid[]%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.reminder_recipients(uuid,text,uuid)')), false)
    -- A push never names a birthday; the other subjects are named as before.
    and coalesce((select p.prosrc like '%select case when s.hidden then null else s.name end, s.hidden%'
      and p.prosrc like '%select c.name, false as hidden from public.consumables c%'
      and p.prosrc like '%select d.title, d.visibility <> ''HOUSEHOLD'' or d.category = ''BIRTHDAY'' from public.deadlines d%'
      and p.prosrc like '%where notification_kind = ''DEADLINE'' and d.household_id = household and d.id = subject%'
      and p.prosrc like '%select t.title, coalesce(d.visibility <> ''HOUSEHOLD'', false) from public.task_occurrences o%'
      and p.prosrc like '%where notification_kind in (''TASK'', ''THANKS'') and o.household_id = household and o.id = subject%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.notification_subject(uuid,text,uuid)')), false)
    -- A birthday that repeats moves on once its day has passed where its household is: its date, its reminders and
    -- its version, and nothing else. The worker's step does it before it takes what is due.
    and coalesce((select p.prosrc like '%join public.households h on h.id = d.household_id and h.deleted_at is null%'
      and p.prosrc like '%where d.category = ''BIRTHDAY'' and d.deleted_at is null and d.repeat_value is not null%'
      and p.prosrc like '%and d.expires_on < (p_now at time zone coalesce(h.timezone, ''Asia/Seoul''))::date%'
      and p.prosrc like '%order by d.expires_on, d.id%limit p_limit%for update of d skip locked%'
      and p.prosrc like '%step := case passed.repeat_unit when ''YEAR'' then make_interval(years => passed.repeat_value)%else make_interval(months => passed.repeat_value) end;%'
      and p.prosrc like '%next_day := (passed.expires_on + turns * step)::date;%exit when next_day >= passed.today;%'
      and p.prosrc like '%set expires_on = next_day, schedule_version = d.schedule_version + 1, version = d.version + 1,%updated_at = now()%where d.id = passed.id;%'
      and p.prosrc like '%perform zipmori_private.schedule_reminders(passed.household_id, ''DEADLINE'', passed.id, passed.schedule_version + 1,%next_day, passed.reminders);%'
      and p.prosrc not like '%deadline_renewals%' and p.prosrc not like '%round%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.roll_birthdays(timestamp with time zone,integer)')), false)
    and coalesce((select p.prosrc like '%p_limit not between 1 and 500%'
      and p.prosrc like '%end if;%begin%perform zipmori_private.roll_birthdays(p_now, p_limit);%exception when others then%raise warning ''roll_birthdays:%sqlerrm, sqlstate;%end;%for due_reminder in%'
      and p.prosrc like '%where r.status = ''PENDING'' and r.remind_at <= p_now%for update skip locked%'
      and p.prosrc like '%when not zipmori_private.reminder_current(due_reminder) then ''CANCELLED''%'
      and p.prosrc like '%when (p_now at time zone zone)::date > (due_reminder.remind_at at time zone zone)::date then ''EXPIRED''%'
      and p.prosrc like '%from unnest(zipmori_private.reminder_recipients(due_reminder.household_id, due_reminder.subject_type,%'
      and p.prosrc like '%where zipmori_private.notification_readable(due_reminder.household_id, due_reminder.subject_type,%'
      and p.prosrc like '%and zipmori_private.wants_notification(t.user_id, due_reminder.subject_type)%'
      and p.prosrc like '%perform zipmori_private.queue_pushes(created, p_now);%'
      from pg_proc p where p.oid = to_regprocedure('public.claim_due_reminders(timestamp with time zone,integer)')), false)
    -- The inbox: one's own rows of the household, through row security, with the category of a deadline's reminder.
    and coalesce((select p.prosrc like '%zipmori_private.household_role(p_household_id) is null%'
      and p.prosrc like '%when ''DEADLINE'' then (select d.title from public.deadlines d where d.household_id = n.household_id and d.id = n.subject_id)%'
      and p.prosrc like '%a.kind, coalesce(a.actor_id, zipmori_private.thanks_sender(n.thanks_id)),%'
      and p.prosrc like '%case when n.kind = ''DEADLINE'' then (select d.category from public.deadlines d%where d.household_id = n.household_id and d.id = n.subject_id) end%'
      and p.prosrc like '%where n.recipient_id = auth.uid() and n.household_id = p_household_id%'
      from pg_proc p where p.oid = to_regprocedure('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)')), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '5c9f54c91976dd2b9854d0bffced7253' and octet_length(statements[1]) = 20514), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261224000100'
)
select
  (select ok from category)
    and coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s23f_catalog_ok,
  (select ok from category) as category_and_index_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
