-- S23-J-B: read-only catalog check for 20261224000600_family_news_alerts.sql. No setting, inbox row, week or member is
-- read. Run through Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects,
-- privileges and function bodies only: this does not prove that a real household hears of its week on Sunday evening,
-- that the push arrives, or what two workers taking the same household at once do (docs/NEWS_DB.md).
with switch as (
  -- SET-002: the news switch is always there and on unless turned off.
  select coalesce((select format_type(a.atttypid, a.atttypmod) = 'boolean' and a.attnotnull
      and pg_get_expr(d.adbin, d.adrelid) = 'true'
    from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid = to_regclass('public.notification_settings') and a.attname = 'news_enabled' and not a.attisdropped), false) as ok
), inbox_rules as (
  -- A news row is a kind of its own, about no one thing (no subject, reminder, activity or thanks), due on its week's
  -- Monday with no day before, and comes once a week to each member of each household.
  select coalesce((select pg_get_constraintdef(c.oid) like '%''NEWS''::text%'
      from pg_constraint c where c.conrelid = to_regclass('public.notifications') and c.conname = 'notifications_kind_check'), false)
    and coalesce((select bool_and(strpos(pg_get_constraintdef(c.oid), n.needle) > 0)
      from pg_constraint c cross join (values
        ('(kind = ''FAMILY''::text) = (activity_id IS NOT NULL)'),
        ('(kind = ''THANKS''::text) = (thanks_id IS NOT NULL)'),
        ('''NEWS''::text])) = (reminder_id IS NULL)'),
        ('''NEWS''::text])) = (subject_id IS NULL)'),
        ('(kind <> ''NEWS''::text) OR ((due_on IS NOT NULL) AND (EXTRACT(isodow FROM due_on) = (1)::numeric) AND (days_before IS NULL))')
      ) n(needle)
      where c.conrelid = to_regclass('public.notifications') and c.conname = 'notifications_source'), false)
    and exists (select 1 from pg_indexes i where i.schemaname = 'public' and i.tablename = 'notifications'
      and i.indexname = 'notifications_one_news_a_week' and i.indexdef like 'CREATE UNIQUE INDEX %'
      and i.indexdef like '% USING btree (household_id, recipient_id, due_on) WHERE (kind = ''NEWS''::text)') as ok
), weeks_table as (
  select
    -- Row security on, no policy, and no role reads or writes it directly: the worker's step does.
    coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.family_news_weeks')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.family_news_weeks'))
    and coalesce((select bool_and(not has_table_privilege(r.name, 'zipmori_private.family_news_weeks', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        and not has_any_column_privilege(r.name, 'zipmori_private.family_news_weeks', 'SELECT,INSERT,UPDATE,REFERENCES'))
      from (values ('anon'), ('authenticated'), ('service_role')) r(name)), false)
    and not exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
      where c.oid = to_regclass('zipmori_private.family_news_weeks') and a.grantee = 0)
    -- What it keeps: the household, the week's Monday, whether news was sent and when it was looked at. Nothing about
    -- anyone, and the step writes every value (no default).
    and coalesce((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || a.atthasdef::text, ',' order by a.attnum)
      from pg_attribute a where a.attrelid = to_regclass('zipmori_private.family_news_weeks') and a.attnum > 0 and not a.attisdropped), '')
      = 'household_id:uuid:true:false,week_from:date:true:false,sent:boolean:true:false,looked_at:timestamp with time zone:true:false'
    -- Each week of a household once, named by its Monday, and gone with its household.
    and coalesce((select string_agg(c.conname || ':' || c.contype::text || case when c.contype = 'f' then c.confdeltype::text else '' end, ',' order by c.conname)
      from pg_constraint c where c.conrelid = to_regclass('zipmori_private.family_news_weeks')), '')
      = 'family_news_weeks_household_id_fkey:fc,family_news_weeks_pkey:p,family_news_weeks_week_from_check:c'
    and coalesce((select pg_get_constraintdef(c.oid) = 'PRIMARY KEY (household_id, week_from)'
      from pg_constraint c where c.conname = 'family_news_weeks_pkey' and c.conrelid = to_regclass('zipmori_private.family_news_weeks')), false)
    and coalesce((select c.confrelid = to_regclass('public.households')
        and replace(pg_get_constraintdef(c.oid), 'public.', '') = 'FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE'
      from pg_constraint c where c.conname = 'family_news_weeks_household_id_fkey' and c.conrelid = to_regclass('zipmori_private.family_news_weeks')), false)
    and coalesce((select pg_get_constraintdef(c.oid) = 'CHECK ((EXTRACT(isodow FROM week_from) = (1)::numeric))'
      from pg_constraint c where c.conname = 'family_news_weeks_week_from_check' and c.conrelid = to_regclass('zipmori_private.family_news_weeks')), false) as ok
), functions(signature, arguments, result, volatility, app, worker) as (
  values
    ('public.get_notification_settings()', '',
      'TABLE(push_enabled boolean, task_enabled boolean, consumable_enabled boolean, deadline_enabled boolean, family_activity_enabled boolean, quiet_enabled boolean, quiet_start time without time zone, quiet_end time without time zone, version integer, news_enabled boolean)',
      's', true, false),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone,boolean)',
      'p_expected_version integer, p_push_enabled boolean, p_task_enabled boolean, p_consumable_enabled boolean, p_deadline_enabled boolean, p_family_activity_enabled boolean, p_quiet_enabled boolean, p_quiet_start time without time zone, p_quiet_end time without time zone, p_news_enabled boolean',
      'TABLE(push_enabled boolean, task_enabled boolean, consumable_enabled boolean, deadline_enabled boolean, family_activity_enabled boolean, quiet_enabled boolean, quiet_start time without time zone, quiet_end time without time zone, version integer, news_enabled boolean)',
      'v', true, false),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone)',
      'p_expected_version integer, p_push_enabled boolean, p_task_enabled boolean, p_consumable_enabled boolean, p_deadline_enabled boolean, p_family_activity_enabled boolean, p_quiet_enabled boolean, p_quiet_start time without time zone, p_quiet_end time without time zone',
      'TABLE(push_enabled boolean, task_enabled boolean, consumable_enabled boolean, deadline_enabled boolean, family_activity_enabled boolean, quiet_enabled boolean, quiet_start time without time zone, quiet_end time without time zone, version integer, news_enabled boolean)',
      'v', true, false),
    ('public.queue_family_news(timestamp with time zone,integer)', 'p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 100',
      'TABLE(household_id uuid, week_from date, outcome text, recipients uuid[])', 'v', false, true)
), function_checks as (
  -- The settings: signed-in accounts only. The news step: the worker's service role only. All as DEFINER with a
  -- pinned path, called by these names.
  select f.signature,
    coalesce(p.oid is not null
      and p.prosecdef
      and p.provolatile = f.volatility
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
  -- Made again with the news in them; who may run them is checked by S16, S17 and S23-D.
  values ('zipmori_private.notification_readable(uuid,text,uuid,uuid)', true), ('zipmori_private.wants_notification(uuid,text)', true),
    ('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)', false),
    ('public.snooze_notification(bigint,timestamp with time zone)', true)
), replaced_checks as (
  select r.signature, coalesce(p.oid is not null and p.prosecdef = r.security_definer
    and coalesce('search_path=""' = any(p.proconfig), false), false) as ok
  from replaced r left join pg_proc p on p.oid = to_regprocedure(r.signature)
), needles(signature, needle, times) as (
  values
    -- Every member reads the news; it is wanted unless its switch is off; it is a kind of the inbox's filter; it has
    -- nothing to come back to.
    ('zipmori_private.notification_readable(uuid,text,uuid,uuid)', $s$when 'NEWS' then true$s$, 1),
    ('zipmori_private.wants_notification(uuid,text)', $s$when 'NEWS' then coalesce(s.news_enabled, true)$s$, 1),
    ('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)', $s$p_kind not in ('ALL', 'TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS', 'NEWS')$s$, 1),
    ('public.snooze_notification(bigint,timestamp with time zone)', $s$if note.kind in ('FAMILY', 'THANKS') or note.kind = 'NEWS' then$s$, 1),
    ('public.snooze_notification(bigint,timestamp with time zone)', $s$raise exception using errcode = '22023', message = 'NOT_SNOOZABLE';$s$, 1),
    -- The settings read the switch as on until it is saved, and the save of ten values checks it and keeps it with the
    -- rest against the version read. The save of nine values leaves it as it is.
    ('public.get_notification_settings()', 'coalesce(s.news_enabled, true)', 1),
    ('public.get_notification_settings()', $s$raise exception using errcode = '42501', message = 'NOT_SIGNED_IN';$s$, 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone,boolean)',
      'or p_quiet_enabled is null or p_quiet_start is null or p_quiet_end is null or p_news_enabled is null then', 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone,boolean)',
      $s$raise exception using errcode = '22023', message = 'QUIET_WINDOW';$s$, 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone,boolean)',
      'if coalesce(current_version, 0) <> p_expected_version then', 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone,boolean)',
      $s$raise exception using errcode = 'PT409', message = 'SETTINGS_CHANGED';$s$, 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone,boolean)',
      'family_activity_enabled, quiet_enabled, quiet_start, quiet_end, news_enabled)', 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone,boolean)',
      'p_quiet_enabled, p_quiet_start, p_quiet_end, p_news_enabled)', 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone,boolean)',
      'quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end, news_enabled = excluded.news_enabled,', 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone,boolean)',
      'return query select * from public.get_notification_settings();', 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone)',
      'select * from public.save_notification_settings(p_expected_version, p_push_enabled, p_task_enabled,', 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone)',
      'p_consumable_enabled, p_deadline_enabled, p_family_activity_enabled, p_quiet_enabled, p_quiet_start, p_quiet_end,', 1),
    ('public.save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone)',
      'coalesce((select s.news_enabled from public.notification_settings s where s.user_id = auth.uid()), true));', 1),
    -- The step: households not closed whose Sunday has reached 19:00 on their own clock, whose week (from the Monday
    -- six days before) was not looked at, a number at a time, skipping those held.
    ('public.queue_family_news(timestamp with time zone,integer)', 'if p_now is null or p_limit is null or p_limit not between 1 and 500 then', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$raise exception using errcode = '22023', message = 'VALIDATION_ERROR';$s$, 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'select h.id, h.timezone, (p_now at time zone h.timezone)::date - 6 as monday', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'where h.deleted_at is null', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'and extract(isodow from (p_now at time zone h.timezone)) = 7', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$and (p_now at time zone h.timezone)::time >= time '19:00'$s$, 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'where w.household_id = h.id and w.week_from = (p_now at time zone h.timezone)::date - 6)', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'order by h.id', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'limit p_limit', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'for no key update of h skip locked', 1),
    -- The week as the S23-J-A screen tells it, in the household's zone; anything in it is news.
    ('public.queue_family_news(timestamp with time zone,integer)', 'week := zipmori_private.family_week(home.id, home.monday, home.timezone);', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$if (week ->> 'tasks_done')::integer + (week ->> 'replaced')::integer + (week ->> 'renewed')::integer$s$, 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$+ (week ->> 'bought')::integer + (week ->> 'items_added')::integer + (week ->> 'thanks')::integer > 0$s$, 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$or jsonb_array_length(week -> 'wishes') > 0 or jsonb_array_length(week -> 'stickers') > 0 then$s$, 1),
    -- One row and one push for each member now in the household who may read it and wants it, at the worker's time.
    ('public.queue_family_news(timestamp with time zone,integer)', 'insert into public.notifications (household_id, recipient_id, kind, due_on, created_at)', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$select home.id, m.user_id, 'NEWS', home.monday, p_now$s$, 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'where m.household_id = home.id', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$and zipmori_private.notification_readable(home.id, 'NEWS', null, m.user_id)$s$, 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$and zipmori_private.wants_notification(m.user_id, 'NEWS')$s$, 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'on conflict do nothing', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'perform zipmori_private.queue_pushes(created, p_now);', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$outcome := 'SENT';$s$, 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$outcome := 'EMPTY';$s$, 1),
    -- Either way the week is looked at once.
    ('public.queue_family_news(timestamp with time zone,integer)', 'insert into zipmori_private.family_news_weeks (household_id, week_from, sent, looked_at)', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', $s$values (home.id, home.monday, outcome = 'SENT', p_now)$s$, 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'on conflict on constraint family_news_weeks_pkey do nothing;', 1),
    ('public.queue_family_news(timestamp with time zone,integer)', 'return next;', 1),
    -- It names nobody.
    ('public.queue_family_news(timestamp with time zone,integer)', 'profiles', 0),
    ('public.queue_family_news(timestamp with time zone,integer)', 'display_name', 0)
), bodies as (
  select coalesce(bool_and(coalesce((length(p.prosrc) - length(replace(p.prosrc, n.needle, ''))) / length(n.needle) = n.times, false)), false) as ok
  from needles n left join pg_proc p on p.oid = to_regprocedure(n.signature)
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = '5bee2a410f5d4ec31ba653be39463e12' and octet_length(statements[1]) = 19083), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261224000600'
)
select
  (select ok from switch)
    and (select ok from inbox_rules)
    and (select ok from weeks_table)
    and coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select bool_and(ok) from replaced_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s23jb_catalog_ok,
  (select ok from switch) as switch_ok,
  (select ok from inbox_rules) as inbox_rules_ok,
  (select ok from weeks_table) as weeks_table_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  coalesce((select string_agg(signature, ', ') from replaced_checks where not ok), '') as failing_replaced,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
