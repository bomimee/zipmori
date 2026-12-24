-- S23-H: the turns of a repeating task go round the family (TSK005_AssignmentMode). A rule version gives every
-- occurrence it makes to all of its assignees (FIXED, as before) or to one of them at a time, in the order they are
-- kept in (ROTATE). The occurrence the repeat is set from keeps whoever it has, and the turns go on from there: when
-- one member of the order has it (alone or with people outside the order), the next occurrence made goes to the
-- member after them, otherwise to the first. A date that is not made (a past one, one that is already there) takes
-- no turn.

alter table public.task_rules
  -- With ROTATE, `assignees` is the order of the turns.
  add column assign_mode text not null default 'FIXED',
  -- The place in the order, counted from 0, of the member who takes the next occurrence this version makes.
  add column next_turn integer not null default 0,
  add constraint task_rules_assign_mode_check check (assign_mode in ('FIXED', 'ROTATE')),
  add constraint task_rules_next_turn_check check (next_turn >= 0);

-- As before, and a rotating version gives each occurrence it makes to one member: the next of its order among those
-- who are members now.
create or replace function zipmori_private.fill_task_rule(target_rule uuid, through date) returns integer
language plpgsql set search_path = '' as $$
declare
  current_rule public.task_rules%rowtype;
  upper_date date;
  slot date;
  occurrence uuid;
  made integer := 0;
  takers uuid[];
  rotating boolean;
begin
  select r.* into current_rule from public.task_rules r where r.id = target_rule for update;
  if not found or exists (select 1 from public.tasks t where t.id = current_rule.task_id and t.deleted_at is not null) then
    return 0;
  end if;
  upper_date := least(through, coalesce(current_rule.end_date, through), coalesce(current_rule.cutoff - 1, through));
  takers := array(select u.user_id from unnest(current_rule.assignees) with ordinality as u(user_id, place)
    join public.household_memberships m
      on m.household_id = current_rule.household_id and m.user_id = u.user_id and m.removed_at is null
    order by u.place);
  rotating := current_rule.assign_mode = 'ROTATE' and cardinality(takers) > 0;
  for slot in
    select d from zipmori_private.rule_dates(current_rule.frequency, current_rule.interval_count, current_rule.weekdays,
      current_rule.day_of_month, current_rule.starts_on, coalesce(current_rule.generated_through + 1, current_rule.starts_on), upper_date) d
  loop
    occurrence := null;
    insert into public.task_occurrences (household_id, task_id, rule_id, scheduled_date, due_date, due_time)
      values (current_rule.household_id, current_rule.task_id, current_rule.id, slot, slot, current_rule.due_time)
      on conflict (rule_id, scheduled_date) do nothing
      returning id into occurrence;
    if occurrence is not null then
      insert into public.task_assignees (household_id, occurrence_id, user_id, assigned_by)
        select current_rule.household_id, occurrence, t.user_id, current_rule.created_by
        from unnest(takers) with ordinality as t(user_id, place)
        where not rotating or t.place = (current_rule.next_turn + made) % cardinality(takers) + 1;
      made := made + 1;
      insert into public.task_steps (household_id, occurrence_id, title, description, assignee_id, position, created_by)
        select current_rule.household_id, occurrence, s.value ->> 'title', s.value ->> 'description',
          (select m.user_id from public.household_memberships m
            where m.household_id = current_rule.household_id and m.user_id = (s.value ->> 'assignee_id')::uuid and m.removed_at is null),
          s.ordinal::integer, current_rule.created_by
        from jsonb_array_elements(current_rule.steps) with ordinality as s(value, ordinal);
    end if;
  end loop;
  if upper_date >= coalesce(current_rule.generated_through + 1, current_rule.starts_on) then
    update public.task_rules set generated_through = upper_date,
        next_turn = case when rotating then (current_rule.next_turn + made) % cardinality(takers) else next_turn end
      where id = current_rule.id;
  end if;
  return made;
end;
$$;

-- D-08 for rules, and for an order of turns: the turn stays with whoever was next. When the member who leaves was
-- next, it goes to the member after them.
create or replace function zipmori_private.unassign_removed_rule_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    update public.task_rules r set
        next_turn = case
          when cardinality(r.assignees) < 2 then 0
          when r.next_turn % cardinality(r.assignees) > array_position(r.assignees, new.user_id) - 1
            then r.next_turn % cardinality(r.assignees) - 1
          else r.next_turn % cardinality(r.assignees) % (cardinality(r.assignees) - 1)
        end,
        assignees = array_remove(r.assignees, new.user_id), updated_at = now()
      where r.household_id = new.household_id and new.user_id = any(r.assignees);
  end if;
  return new;
end;
$$;

-- TSK005_BTN_Save with an order of turns. `p_rotation` null is the command as it was: the assignees of this
-- occurrence become the rule's and every occurrence gets them all. With an order (two or more members, each once),
-- the occurrences made from here on go to one of them at a time; this occurrence keeps whoever it has.
create function public.set_task_repeat(
  p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer,
  p_frequency text, p_interval integer, p_weekdays integer[], p_day_of_month integer, p_end_date date, p_notify_before integer,
  p_rotation uuid[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  weekdays integer[];
  -- The order as one plain list, whatever shape it came in.
  rotation uuid[] := array(select u.member from unnest(p_rotation) with ordinality as u(member, place) order by u.place);
  payload bytea;
  response jsonb;
  current_occurrence public.task_occurrences%rowtype;
  slot date;
  today date;
  new_rule uuid;
  holders uuid[];
  rule_assignees uuid[];
  first_turn integer := 0;
  removed integer;
  made integer := 0;
begin
  if p_household_id is null or p_occurrence_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if p_frequency is not null then
    perform zipmori_private.check_repeat_fields(p_frequency, p_interval, p_weekdays, p_day_of_month, p_notify_before);
    weekdays := (select array_agg(distinct w order by w) from unnest(p_weekdays) w);
    -- Two or more, each once. `count(distinct)` passes over a null, so an order with one is refused too.
    if p_rotation is not null and (cardinality(rotation) < 2
        or cardinality(rotation) <> (select count(distinct u) from unnest(rotation) u)) then
      raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
    end if;
  elsif p_interval is not null or p_weekdays is not null or p_day_of_month is not null or p_end_date is not null
    or p_notify_before is not null or p_rotation is not null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  -- Without an order the request is told by what it always was, so one recorded before this command still answers.
  payload := extensions.digest((jsonb_build_array(p_household_id, p_occurrence_id, p_expected_version, p_frequency,
      p_interval, weekdays, p_day_of_month, p_end_date, p_notify_before)
    || case when p_rotation is null then '[]'::jsonb else jsonb_build_array(to_jsonb(rotation)) end)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'set_task_repeat', p_request_id, payload);
  if response is not null then return response; end if;

  current_occurrence := zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);
  if current_occurrence.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'TASK_CHANGED';
  end if;
  slot := coalesce(current_occurrence.scheduled_date, current_occurrence.due_date);
  today := zipmori_private.household_today(p_household_id);

  if p_frequency is null then
    if current_occurrence.rule_id is null
      or not exists (select 1 from public.task_rules r where r.task_id = current_occurrence.task_id and (r.cutoff is null or r.cutoff > slot + 1)) then
      raise exception using errcode = 'PT409', message = 'NOT_REPEATING';
    end if;
    removed := zipmori_private.cut_task_series(current_occurrence.task_id, slot + 1, p_occurrence_id);
    update public.task_occurrences set version = version + 1, updated_at = now() where id = p_occurrence_id;
    insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
      values (p_household_id, p_occurrence_id, actor, 'REPEAT_STOPPED', jsonb_build_object('after', slot, 'removed', removed));
  else
    if slot is null then
      raise exception using errcode = '22023', message = 'DUE_DATE_REQUIRED';
    end if;
    if p_end_date is not null and p_end_date < slot then
      raise exception using errcode = '22023', message = 'END_BEFORE_START';
    end if;
    -- A completed occurrence keeps a removed member as history; the rule takes active members only.
    holders := array(select a.user_id from public.task_assignees a
      join public.household_memberships m on m.household_id = a.household_id and m.user_id = a.user_id and m.removed_at is null
      where a.occurrence_id = p_occurrence_id order by a.user_id);
    if p_rotation is null then
      if cardinality(holders) = 0 then
        raise exception using errcode = '22023', message = 'ASSIGNEE_REQUIRED';
      end if;
      rule_assignees := holders;
    else
      if exists (select 1 from unnest(rotation) u where not exists (select 1 from public.household_memberships m
          where m.household_id = p_household_id and m.user_id = u and m.removed_at is null)) then
        raise exception using errcode = '22023', message = 'ASSIGNEE_NOT_MEMBER';
      end if;
      rule_assignees := rotation;
      -- The turns go on from this occurrence: after the one member of the order who has it, or from the first.
      holders := array(select h from unnest(holders) h where h = any(rotation));
      if cardinality(holders) = 1 then
        first_turn := array_position(rotation, holders[1]) % cardinality(rotation);
      end if;
    end if;
    removed := zipmori_private.cut_task_series(current_occurrence.task_id, slot, p_occurrence_id);
    insert into public.task_rules (household_id, task_id, frequency, interval_count, weekdays, day_of_month, starts_on,
        end_date, due_time, assignees, assign_mode, next_turn, steps, notify_before, generated_through, created_by)
      values (p_household_id, current_occurrence.task_id, p_frequency, p_interval, weekdays, p_day_of_month, slot,
        p_end_date, current_occurrence.due_time, rule_assignees, case when p_rotation is null then 'FIXED' else 'ROTATE' end, first_turn,
        (select coalesce(jsonb_agg(jsonb_build_object('title', s.title, 'description', s.description, 'assignee_id', s.assignee_id)
            order by s.position), '[]'::jsonb)
          from public.task_steps s where s.occurrence_id = p_occurrence_id and s.deleted_at is null),
        p_notify_before, greatest(slot, today) - 1, actor)
      returning id into new_rule;
    update public.task_occurrences o set rule_id = new_rule, updated_at = now()
      where o.task_id = current_occurrence.task_id and o.deleted_at is null and o.rule_id is not null
        and o.scheduled_date >= slot and o.id <> p_occurrence_id;
    update public.task_occurrences set rule_id = new_rule, scheduled_date = slot, version = version + 1, updated_at = now()
      where id = p_occurrence_id;
    -- D-06: the first fill covers today and the next 90 days.
    made := zipmori_private.fill_task_rule(new_rule, today + 90);
    -- The history says how many take turns, not who: a detail outlives the accounts it would name.
    insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
      values (p_household_id, p_occurrence_id, actor, 'REPEAT_SET', jsonb_build_object(
        'frequency', p_frequency, 'interval', p_interval, 'weekdays', to_jsonb(weekdays), 'day_of_month', p_day_of_month,
        'starts_on', slot, 'end_date', p_end_date, 'notify_before', p_notify_before, 'generated', made, 'removed', removed)
        || case when p_rotation is null then '{}'::jsonb else jsonb_build_object('rotation', cardinality(rotation)) end);
  end if;
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', p_occurrence_id,
    'task_id', current_occurrence.task_id, 'rule_id', new_rule, 'version', current_occurrence.version + 1,
    'generated', made, 'removed', removed);
  insert into zipmori_private.commands values (actor, 'set_task_repeat', p_request_id, payload, response);
  return response;
end;
$$;

-- The command as it was called before: the same request, without an order. It stays a DEFINER function, as the S11
-- catalog check expects of this name.
create or replace function public.set_task_repeat(
  p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer,
  p_frequency text, p_interval integer, p_weekdays integer[], p_day_of_month integer, p_end_date date, p_notify_before integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return public.set_task_repeat(p_request_id, p_household_id, p_occurrence_id, p_expected_version,
    p_frequency, p_interval, p_weekdays, p_day_of_month, p_end_date, p_notify_before, null::uuid[]);
end;
$$;

-- `repeat` says the order of a rotating rule (`rotation`, null when every occurrence goes to the same people): TSK-005
-- shows it and saves it again.
create or replace function public.get_task(p_household_id uuid, p_occurrence_id uuid) returns table (
  occurrence_id uuid, task_id uuid, title text, description text, priority text, notify boolean,
  due_date date, due_time time, status text, overdue boolean, assignees uuid[], item_id uuid, item_name text,
  started_at timestamptz, started_by uuid, completed_at timestamptz, completed_by uuid,
  created_by uuid, created_at timestamptz, updated_at timestamptz, version integer,
  step_count integer, done_step_count integer, repeat jsonb
)
language plpgsql stable set search_path = '' as $$
begin
  if p_household_id is null or p_occurrence_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    select o.id, o.task_id, t.title, t.description, t.priority, t.notify, o.due_date, o.due_time, o.status,
      zipmori_private.task_overdue(p_household_id, o.status, o.due_date, o.due_time),
      (select coalesce(array_agg(a.user_id order by a.user_id), '{}') from public.task_assignees a where a.occurrence_id = o.id),
      t.item_id, (select i.name from public.items i where i.id = t.item_id),
      o.started_at, o.started_by, o.completed_at, o.completed_by,
      t.created_by, t.created_at, greatest(o.updated_at, t.updated_at), o.version,
      (select count(*)::integer from public.task_steps s where s.occurrence_id = o.id and s.deleted_at is null),
      (select count(s.completed_at)::integer from public.task_steps s where s.occurrence_id = o.id and s.deleted_at is null),
      (select jsonb_build_object('rule_id', r.id, 'frequency', r.frequency, 'interval', r.interval_count,
          'weekdays', to_jsonb(r.weekdays), 'day_of_month', r.day_of_month, 'starts_on', r.starts_on, 'end_date', r.end_date,
          'notify_before', r.notify_before, 'active', r.cutoff is null, 'scheduled_date', o.scheduled_date,
          'rotation', case when r.assign_mode = 'ROTATE' then to_jsonb(r.assignees) end)
        from public.task_rules r
        where r.task_id = o.task_id and (r.cutoff is null or r.id = o.rule_id)
        order by (r.cutoff is null) desc
        limit 1)
    from public.task_occurrences o
    join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
    where o.household_id = p_household_id and o.id = p_occurrence_id;
  if not found then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
end;
$$;

-- The replaced functions keep who may call them. The command with an order is for signed-in accounts, like the other.
revoke all on function
  public.set_task_repeat(uuid, uuid, uuid, integer, text, integer, integer[], integer, date, integer, uuid[])
  from public, anon, service_role;
grant execute on function
  public.set_task_repeat(uuid, uuid, uuid, integer, text, integer, integer[], integer, date, integer, uuid[])
  to authenticated;
