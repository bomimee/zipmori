-- S24-F: read-only catalog check for 20261229000100_task_skips.sql. No chore, member or household is read. Run through
-- Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges and
-- function bodies only: this does not prove that a real household's turns are passed over, or what two people answering
-- for the same chore at once do (docs/TASK_DB.md).
with columns as (
  -- When it was passed over and by whom: empty for every chore there already was, and the name leaves with its account.
  select coalesce((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || a.atthasdef::text, ',' order by a.attname)
      from pg_attribute a where a.attrelid = to_regclass('public.task_occurrences') and a.attname in ('skipped_at', 'skipped_by') and not a.attisdropped), '')
      = 'skipped_at:timestamp with time zone:false:false,skipped_by:uuid:false:false'
    and coalesce((select bool_and(pg_get_constraintdef(c.oid) = r.definition) and count(*) = 5
      from (values
        ('task_occurrences_status_check', 'CHECK ((status = ANY (ARRAY[''READY''::text, ''IN_PROGRESS''::text, ''DONE''::text, ''SKIPPED''::text])))'),
        ('task_occurrences_done_state', 'CHECK (((status = ''DONE''::text) = (completed_at IS NOT NULL)))'),
        ('task_occurrences_skipped_state', 'CHECK (((status = ''SKIPPED''::text) = (skipped_at IS NOT NULL)))'),
        ('task_occurrences_skipped_by_state', 'CHECK (((skipped_by IS NULL) OR (skipped_at IS NOT NULL)))'),
        ('task_occurrences_skipped_by_fkey', 'FOREIGN KEY (skipped_by) REFERENCES auth.users(id) ON DELETE SET NULL')
      ) r(name, definition)
      join pg_constraint c on c.conrelid = to_regclass('public.task_occurrences') and c.conname = r.name and c.convalidated), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%''CREATED''::text, ''UPDATED''::text, ''STARTED''::text, ''COMPLETED''::text, ''REOPENED''::text, ''DELETED''::text, ''UNASSIGNED''::text, ''SKIPPED''::text%'
      from pg_constraint c where c.conrelid = to_regclass('public.task_events') and c.conname = 'task_events_kind_check'), false)
    -- Written by the commands only, as the rest of a chore.
    and coalesce((select bool_and(not has_any_column_privilege(r.name, 'public.task_occurrences', 'INSERT,UPDATE'))
      from (values ('anon'), ('authenticated')) r(name)), false) as ok
), functions(signature, arguments, result, security_definer, volatility, app, service) as (
  -- New: the history for a signed-in account as itself, whether a later turn came (get_home_summary runs it as the
  -- caller), and the step that passes turns over, which nobody runs directly. Made again: as they were. `service`
  -- null: left as the checks of S09, S11 and S14 have it.
  values
    ('public.list_task_history(uuid,text,date,timestamp with time zone,uuid,integer)',
      'p_household_id uuid, p_kind text DEFAULT ''ALL''::text, p_before_day date DEFAULT NULL::date, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50',
      'TABLE(occurrence_id uuid, task_id uuid, title text, picture text, status text, day date, ended_at timestamp with time zone, ended_by uuid, next_due_date date)',
      false, 's', true, false),
    ('zipmori_private.next_turn_came(uuid,date,date)', 'task uuid, due date, today date', 'boolean', false, 's', true, false),
    ('zipmori_private.pass_over_turns(uuid)', 'household uuid', 'integer', false, 'v', false, false),
    ('public.fill_task_occurrences(uuid,date)', 'p_household_id uuid, p_through date DEFAULT NULL::date', 'jsonb', true, 'v', true, null),
    ('public.change_task_status(uuid,uuid,uuid,text)', 'p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_action text', 'jsonb', true, 'v', true, null),
    ('public.get_home_summary(uuid)', 'p_household_id uuid',
      'TABLE(today_task_count integer, overdue_task_count integer, replace_count integer, expiry_count integer)', false, 's', true, null)
), function_checks as (
  select f.signature,
    coalesce(p.oid is not null
      and p.prosecdef = f.security_definer
      and p.provolatile::text = f.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_arguments(p.oid) = f.arguments
      and pg_get_function_result(p.oid) = f.result
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = f.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and (f.service is null or has_function_privilege('service_role', p.oid, 'EXECUTE') = f.service)
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from functions f left join pg_proc p on p.oid = to_regprocedure(f.signature)
), replaced(signature, security_definer) as (
  -- The other bodies made again; who may run them is checked by S09, S13, S14, S15, S16, S17 and S19.
  values ('zipmori_private.task_overdue(uuid,text,date,time without time zone)', false), ('zipmori_private.task_reminder_slot(uuid)', false),
    ('zipmori_private.unassign_removed_member()', true), ('public.list_home_tasks(uuid,text,integer)', false),
    ('public.list_item_tasks(uuid,uuid,integer)', false), ('public.search_household(uuid,text,text,integer)', false),
    ('public.list_deadline_tasks(uuid,uuid)', true), ('zipmori_private.notification_source_state(public.notifications)', false)
), replaced_checks as (
  select r.signature, coalesce(p.oid is not null and p.prosecdef = r.security_definer
    and coalesce('search_path=""' = any(p.proconfig), false), false) as ok
  from replaced r left join pg_proc p on p.oid = to_regprocedure(r.signature)
), needles(signature, needle, times) as (
  values
    -- A later turn of the same repeating chore, up to today.
    ('zipmori_private.next_turn_came(uuid,date,date)', 'where n.task_id = task and n.deleted_at is null and n.rule_id is not null and n.due_date > due and n.due_date <= today', 1),
    -- Only turns of a repeating chore that nobody started, whose day is behind and whose next turn came, one household
    -- at a time, leaving what a command holds. Passed over, never done, with nobody's name and no event.
    ('zipmori_private.pass_over_turns(uuid)', $s$where o.household_id = household and o.deleted_at is null and o.status = 'READY' and o.rule_id is not null$s$, 1),
    ('zipmori_private.pass_over_turns(uuid)', 'and o.due_date < today and zipmori_private.next_turn_came(o.task_id, o.due_date, today)', 1),
    ('zipmori_private.pass_over_turns(uuid)', 'for update of o skip locked', 1),
    ('zipmori_private.pass_over_turns(uuid)', $s$set status = 'SKIPPED', skipped_at = now(), version = o.version + 1, updated_at = now()$s$, 1),
    ('zipmori_private.pass_over_turns(uuid)', 'DONE', 0),
    ('zipmori_private.pass_over_turns(uuid)', 'task_events', 0),
    ('zipmori_private.pass_over_turns(uuid)', 'skipped_by', 0),
    ('public.fill_task_occurrences(uuid,date)', 'if zipmori_private.household_role(p_household_id) is null then', 1),
    ('public.fill_task_occurrences(uuid,date)', 'made := zipmori_private.fill_household_rules(p_household_id, through);', 1),
    ('public.fill_task_occurrences(uuid,date)', 'perform zipmori_private.pass_over_turns(p_household_id);', 1),
    ('public.fill_task_occurrences(uuid,date)', $s$return jsonb_build_object('household_id', p_household_id, 'through', through, 'generated', made);$s$, 1),
    -- The answer of a person: once, under the household's lock, and steps first.
    ('public.change_task_status(uuid,uuid,uuid,text)', $s$p_action not in ('START', 'COMPLETE', 'REOPEN', 'SKIP')$s$, 1),
    ('public.change_task_status(uuid,uuid,uuid,text)', 'perform zipmori_private.lock_location_household(p_household_id);', 1),
    ('public.change_task_status(uuid,uuid,uuid,text)', $s$response := zipmori_private.replay(actor, 'change_task_status', p_request_id, payload);$s$, 1),
    ('public.change_task_status(uuid,uuid,uuid,text)', 'current_occurrence := zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);', 1),
    ('public.change_task_status(uuid,uuid,uuid,text)', $s$if current_occurrence.status = 'SKIPPED' then raise exception using errcode = 'PT409', message = 'ALREADY_SKIPPED'; end if;$s$, 2),
    ('public.change_task_status(uuid,uuid,uuid,text)', $s$if current_occurrence.status = 'DONE' then raise exception using errcode = 'PT409', message = 'ALREADY_DONE'; end if;$s$, 3),
    ('public.change_task_status(uuid,uuid,uuid,text)', $s$message = 'STEPS_REMAINING'$s$, 1),
    ('public.change_task_status(uuid,uuid,uuid,text)', $s$set status = 'DONE', completed_at = now(), completed_by = actor, skipped_at = null, skipped_by = null,$s$, 1),
    ('public.change_task_status(uuid,uuid,uuid,text)', $s$set status = 'SKIPPED', skipped_at = now(), skipped_by = actor,$s$, 1),
    ('public.change_task_status(uuid,uuid,uuid,text)', $s$message = 'NEXT_TURN_CAME'$s$, 1),
    ('public.change_task_status(uuid,uuid,uuid,text)', 'set status = next_status, completed_at = null, completed_by = null, skipped_at = null, skipped_by = null,', 1),
    -- What was passed over is not still to do.
    ('zipmori_private.task_overdue(uuid,text,date,time without time zone)', $s$select task_status in ('READY', 'IN_PROGRESS') and due is not null$s$, 1),
    ('zipmori_private.task_reminder_slot(uuid)', $s$o.deleted_at is null and o.status in ('READY', 'IN_PROGRESS') and o.due_date is not null$s$, 1),
    ('zipmori_private.unassign_removed_member()', $s$o.status in ('READY', 'IN_PROGRESS') and o.deleted_at is null$s$, 1),
    ('public.get_home_summary(uuid)', $s$o.status <> 'DONE' and o.due_date <= today and o.status <> 'SKIPPED'$s$, 1),
    ('public.get_home_summary(uuid)', $s$and not (o.status = 'READY' and o.rule_id is not null and zipmori_private.next_turn_came(o.task_id, o.due_date, today))$s$, 1),
    ('public.list_home_tasks(uuid,text,integer)', $s$where o.household_id = p_household_id and o.status in ('READY', 'IN_PROGRESS')$s$, 1),
    ('public.list_item_tasks(uuid,uuid,integer)', $s$case o.status when 'DONE' then 1 when 'SKIPPED' then 2 else 0 end$s$, 1),
    ('public.list_item_tasks(uuid,uuid,integer)', $s$case p.status when 'DONE' then 1 when 'SKIPPED' then 2 else 0 end$s$, 1),
    ('public.search_household(uuid,text,text,integer)', $s$case x.status when 'DONE' then 1 when 'SKIPPED' then 2 else 0 end$s$, 1),
    ('public.list_deadline_tasks(uuid,uuid)', $s$order by o.status in ('DONE', 'SKIPPED'), o.due_date nulls last$s$, 1),
    ('public.list_deadline_tasks(uuid,uuid)', 'zipmori_private.deadline_visible(p_household_id, p_deadline_id)', 1),
    ('zipmori_private.notification_source_state(public.notifications)', $s$case o.status when 'DONE' then 'DONE' when 'SKIPPED' then 'SKIPPED' else 'OPEN' end$s$, 1),
    -- The history: a member's own household, what is left and was done or passed over, the latest day first.
    ('public.list_task_history(uuid,text,date,timestamp with time zone,uuid,integer)', 'if zipmori_private.household_role(p_household_id) is null then', 1),
    ('public.list_task_history(uuid,text,date,timestamp with time zone,uuid,integer)', $s$p_kind not in ('ALL', 'DONE', 'SKIPPED') or p_limit is null or p_limit not between 1 and 50$s$, 1),
    ('public.list_task_history(uuid,text,date,timestamp with time zone,uuid,integer)', 'where o.household_id = p_household_id and o.deleted_at is null and t.deleted_at is null', 1),
    ('public.list_task_history(uuid,text,date,timestamp with time zone,uuid,integer)', $s$and o.status in ('DONE', 'SKIPPED') and (p_kind = 'ALL' or o.status = p_kind)$s$, 1),
    ('public.list_task_history(uuid,text,date,timestamp with time zone,uuid,integer)', $s$case o.status when 'DONE' then (o.completed_at at time zone zone)::date$s$, 1),
    ('public.list_task_history(uuid,text,date,timestamp with time zone,uuid,integer)', 'else least(o.due_date, (o.skipped_at at time zone zone)::date) end as on_day', 1),
    ('public.list_task_history(uuid,text,date,timestamp with time zone,uuid,integer)', '(e.on_day, e.at, e.id) < (p_before_day, p_before_at, p_before_id)', 1),
    ('public.list_task_history(uuid,text,date,timestamp with time zone,uuid,integer)', 'order by e.on_day desc, e.at desc, e.id desc', 1)
), bodies as (
  select coalesce(bool_and(coalesce((length(p.prosrc) - length(replace(p.prosrc, n.needle, ''))) / length(n.needle) = n.times, false)), false) as ok
  from needles n left join pg_proc p on p.oid = to_regprocedure(n.signature)
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = 'e62bb2edb94c3fa1051affec5ca6e36a' and octet_length(statements[1]) = 28917), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261229000100'
)
select
  (select ok from columns)
    and coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select bool_and(ok) from replaced_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s24f_catalog_ok,
  (select ok from columns) as columns_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  coalesce((select string_agg(signature, ', ') from replaced_checks where not ok), '') as failing_replaced,
  (select ok from bodies) as bodies_ok,
  coalesce((select string_agg(n.signature || ': ' || n.needle, ' | ') from needles n left join pg_proc p on p.oid = to_regprocedure(n.signature)
    where coalesce((length(p.prosrc) - length(replace(p.prosrc, n.needle, ''))) / length(n.needle) <> n.times, true)), '') as failing_bodies,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
