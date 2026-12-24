-- S23-H: read-only catalog check for 20261224000300_task_rotation.sql. No rule, occurrence or member is read. Run
-- through Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects,
-- privileges and function bodies only: this does not prove that a turn is given with a real account, or what two
-- sessions filling the same rule at once do (docs/TASK_DB.md).
with rule_table as (
  select
    -- The two columns, with what a rule made before them reads as: everyone at once, from the first place. The app
    -- reads them and writes neither: the command and the fill do.
    (select count(*) from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where a.attrelid = to_regclass('public.task_rules') and not a.attisdropped and a.attnotnull
        and (a.attname::text, format_type(a.atttypid, a.atttypmod), pg_get_expr(d.adbin, d.adrelid))
          in (('assign_mode', 'text', '''FIXED''::text'), ('next_turn', 'integer', '0'))
        and has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT')
        and not has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT,UPDATE,REFERENCES')
        and not has_column_privilege('anon', a.attrelid, a.attnum, 'SELECT,INSERT,UPDATE,REFERENCES')) = 2
    and coalesce((select pg_get_constraintdef(c.oid) = 'CHECK ((assign_mode = ANY (ARRAY[''FIXED''::text, ''ROTATE''::text])))'
      from pg_constraint c where c.conname = 'task_rules_assign_mode_check' and c.conrelid = to_regclass('public.task_rules')), false)
    and coalesce((select pg_get_constraintdef(c.oid) = 'CHECK ((next_turn >= 0))'
      from pg_constraint c where c.conname = 'task_rules_next_turn_check' and c.conrelid = to_regclass('public.task_rules')), false) as ok
), functions(signature, result, security_definer, volatility, app, service_too) as (
  -- The command with an order is new, so nobody but a signed-in account may have it. The others are replaced and keep
  -- the rights the S11 check names.
  values ('public.set_task_repeat(uuid,uuid,uuid,integer,text,integer,integer[],integer,date,integer,uuid[])', 'jsonb', true, 'v', true, true),
    ('public.set_task_repeat(uuid,uuid,uuid,integer,text,integer,integer[],integer,date,integer)', 'jsonb', true, 'v', true, false),
    ('public.get_task(uuid,uuid)', null, false, 's', true, false),
    ('zipmori_private.fill_task_rule(uuid,date)', 'integer', false, 'v', false, false),
    ('zipmori_private.unassign_removed_rule_member()', 'trigger', true, 'v', false, false)
), function_checks as (
  select f.signature,
    coalesce(p.oid is not null
      and p.prosecdef = f.security_definer
      and p.provolatile = f.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and (f.result is null or pg_get_function_result(p.oid) = f.result)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = f.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not (f.service_too and has_function_privilege('service_role', p.oid, 'EXECUTE'))
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from functions f left join pg_proc p on p.oid = to_regprocedure(f.signature)
), bodies as (
  select
    -- The fill: the members of the order who are members now, one of them for each occurrence made, and the place
    -- moves on by as many as were made.
    coalesce((select strpos(p.prosrc, 'select r.* into current_rule from public.task_rules r where r.id = target_rule for update;') > 0
      and strpos(p.prosrc, 'takers := array(select u.user_id from unnest(current_rule.assignees) with ordinality as u(user_id, place)') > 0
      and strpos(p.prosrc, 'on m.household_id = current_rule.household_id and m.user_id = u.user_id and m.removed_at is null') > 0
      and strpos(p.prosrc, 'order by u.place);') > 0
      and strpos(p.prosrc, $s$rotating := current_rule.assign_mode = 'ROTATE' and cardinality(takers) > 0;$s$) > 0
      and strpos(p.prosrc, 'on conflict (rule_id, scheduled_date) do nothing') > 0
      and strpos(p.prosrc, 'if occurrence is not null then') > 0
      and strpos(p.prosrc, 'from unnest(takers) with ordinality as t(user_id, place)') > 0
      and strpos(p.prosrc, 'where not rotating or t.place = (current_rule.next_turn + made) % cardinality(takers) + 1;') > 0
      and strpos(p.prosrc, 'made := made + 1;') > 0
      and strpos(p.prosrc, 'next_turn = case when rotating then (current_rule.next_turn + made) % cardinality(takers) else next_turn end') > 0
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.fill_task_rule(uuid,date)')), false)
    -- A member who leaves: out of every order of the household, and the turn stays with whoever was next.
    and coalesce((select strpos(p.prosrc, 'if new.removed_at is not null and old.removed_at is null then') > 0
      and strpos(p.prosrc, 'when cardinality(r.assignees) < 2 then 0') > 0
      and strpos(p.prosrc, 'when r.next_turn % cardinality(r.assignees) > array_position(r.assignees, new.user_id) - 1') > 0
      and strpos(p.prosrc, 'then r.next_turn % cardinality(r.assignees) - 1') > 0
      and strpos(p.prosrc, 'else r.next_turn % cardinality(r.assignees) % (cardinality(r.assignees) - 1)') > 0
      and strpos(p.prosrc, 'assignees = array_remove(r.assignees, new.user_id), updated_at = now()') > 0
      and strpos(p.prosrc, 'where r.household_id = new.household_id and new.user_id = any(r.assignees);') > 0
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.unassign_removed_rule_member()')), false)
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.household_memberships')
      and t.tgname = 'unassign_removed_rule_member' and not t.tgisinternal and t.tgenabled = 'O'
      and t.tgfoid = to_regprocedure('zipmori_private.unassign_removed_rule_member()')
      and pg_get_triggerdef(t.oid) like '% AFTER UPDATE OF removed_at ON public.household_memberships FOR EACH ROW EXECUTE FUNCTION %unassign_removed_rule_member()')
    -- The command: an order of two or more members, each once; the request told apart by it; the turns from whoever
    -- of the order has this occurrence; a count in the history.
    and coalesce((select strpos(p.prosrc, 'actor uuid := zipmori_private.command_actor(p_request_id);') > 0
      and strpos(p.prosrc, 'rotation uuid[] := array(select u.member from unnest(p_rotation) with ordinality as u(member, place) order by u.place);') > 0
      and strpos(p.prosrc, 'if p_rotation is not null and (cardinality(rotation) < 2') > 0
      and strpos(p.prosrc, 'or cardinality(rotation) <> (select count(distinct u) from unnest(rotation) u)) then') > 0
      and strpos(p.prosrc, 'or p_notify_before is not null or p_rotation is not null then') > 0
      and strpos(p.prosrc, 'payload := extensions.digest((jsonb_build_array(p_household_id, p_occurrence_id, p_expected_version, p_frequency,') > 0
      and strpos(p.prosrc, 'p_interval, weekdays, p_day_of_month, p_end_date, p_notify_before)') > 0
      and strpos(p.prosrc, $s$|| case when p_rotation is null then '[]'::jsonb else jsonb_build_array(to_jsonb(rotation)) end)::text, 'sha256');$s$) > 0
      and strpos(p.prosrc, 'perform zipmori_private.lock_location_household(p_household_id);') > 0
      and strpos(p.prosrc, $s$response := zipmori_private.replay(actor, 'set_task_repeat', p_request_id, payload);$s$) > 0
      and strpos(p.prosrc, 'current_occurrence := zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);') > 0
      and strpos(p.prosrc, 'if current_occurrence.version <> p_expected_version then') > 0
      and strpos(p.prosrc, 'join public.household_memberships m on m.household_id = a.household_id and m.user_id = a.user_id and m.removed_at is null') > 0
      and strpos(p.prosrc, 'where a.occurrence_id = p_occurrence_id order by a.user_id);') > 0
      and strpos(p.prosrc, 'if p_rotation is null then') > 0
      and strpos(p.prosrc, 'if cardinality(holders) = 0 then') > 0
      and strpos(p.prosrc, 'ASSIGNEE_REQUIRED') > 0
      and strpos(p.prosrc, 'rule_assignees := holders;') > 0
      and strpos(p.prosrc, 'if exists (select 1 from unnest(rotation) u where not exists (select 1 from public.household_memberships m') > 0
      and strpos(p.prosrc, 'where m.household_id = p_household_id and m.user_id = u and m.removed_at is null)) then') > 0
      and strpos(p.prosrc, 'ASSIGNEE_NOT_MEMBER') > 0
      and strpos(p.prosrc, 'rule_assignees := rotation;') > 0
      and strpos(p.prosrc, 'holders := array(select h from unnest(holders) h where h = any(rotation));') > 0
      and strpos(p.prosrc, 'if cardinality(holders) = 1 then') > 0
      and strpos(p.prosrc, 'first_turn := array_position(rotation, holders[1]) % cardinality(rotation);') > 0
      and strpos(p.prosrc, 'end_date, due_time, assignees, assign_mode, next_turn, steps, notify_before, generated_through, created_by)') > 0
      and strpos(p.prosrc, $s$p_end_date, current_occurrence.due_time, rule_assignees, case when p_rotation is null then 'FIXED' else 'ROTATE' end, first_turn,$s$) > 0
      and strpos(p.prosrc, 'made := zipmori_private.fill_task_rule(new_rule, today + 90);') > 0
      and strpos(p.prosrc, $s$|| case when p_rotation is null then '{}'::jsonb else jsonb_build_object('rotation', cardinality(rotation)) end);$s$) > 0
      and strpos(p.prosrc, $s$insert into zipmori_private.commands values (actor, 'set_task_repeat', p_request_id, payload, response);$s$) > 0
      from pg_proc p where p.oid = to_regprocedure('public.set_task_repeat(uuid,uuid,uuid,integer,text,integer,integer[],integer,date,integer,uuid[])')), false)
    -- The command as it was called is the same command without an order, and nothing else.
    and coalesce((select regexp_replace(p.prosrc, '\s+', '', 'g') = 'beginreturnpublic.set_task_repeat(p_request_id,p_household_id,p_occurrence_id,p_expected_version,'
        || 'p_frequency,p_interval,p_weekdays,p_day_of_month,p_end_date,p_notify_before,null::uuid[]);end;'
      from pg_proc p where p.oid = to_regprocedure('public.set_task_repeat(uuid,uuid,uuid,integer,text,integer,integer[],integer,date,integer)')), false)
    -- The detail says the order of a rotating rule, to members of the household only.
    and coalesce((select 'repeat' = any(p.proargnames)
      and strpos(p.prosrc, 'if zipmori_private.household_role(p_household_id) is null then') > 0
      and strpos(p.prosrc, $s$'rotation', case when r.assign_mode = 'ROTATE' then to_jsonb(r.assignees) end)$s$) > 0
      and strpos(p.prosrc, 'where r.task_id = o.task_id and (r.cutoff is null or r.id = o.rule_id)') > 0
      and strpos(p.prosrc, 'where o.household_id = p_household_id and o.id = p_occurrence_id;') > 0
      from pg_proc p where p.oid = to_regprocedure('public.get_task(uuid,uuid)')), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '74f3b4c095bc9452342658acce3cd366' and octet_length(statements[1]) = 17074), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261224000300'
)
select
  (select ok from rule_table)
    and coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s23h_catalog_ok,
  (select ok from rule_table) as rule_table_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
