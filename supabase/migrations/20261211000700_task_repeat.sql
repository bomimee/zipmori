-- S11-A: repeating tasks (TSK-005, TC-013). A task gets versioned repeat rules; each rule version
-- generates dated occurrences into a unique slot (rule, scheduled date), so concurrent or repeated
-- fills never duplicate and a deleted occurrence stays deleted. One date function serves both the
-- generation and the preview, so the preview always matches the real occurrences. Policies: P-07,
-- D-04, D-05, D-06 and the S11 development decisions in docs/DECISIONS.md.

-- One version of a repeat rule (D-05: a change for the future closes the version and opens a new one).
create table public.task_rules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  task_id uuid not null,
  frequency text not null check (frequency in ('DAILY', 'WEEKLY', 'MONTHLY')),
  interval_count integer not null check (interval_count between 1 and 365),
  -- ISO weekdays, 1 = Monday .. 7 = Sunday; WEEKLY only.
  weekdays integer[],
  -- MONTHLY only; a short month uses its last day and the next month returns to this day.
  day_of_month integer check (day_of_month between 1 and 31),
  -- The first date the version may generate, and the anchor of its interval.
  starts_on date not null,
  -- TSK005_EndDate (inclusive); null is NEVER.
  end_date date,
  -- The first date this version no longer covers: set when a later version or a stop replaces it.
  cutoff date,
  -- FIXED assignment (TSK005_AssignmentMode): what every generated occurrence gets.
  due_time time,
  assignees uuid[] not null default '{}',
  -- The steps each generated occurrence starts with: [{title, description, assignee_id}].
  steps jsonb not null default '[]'::jsonb,
  -- TSK005_NotifyBefore, delivered by S16.
  notify_before integer not null default 0 check (notify_before between 0 and 30),
  -- Every slot up to this date has been considered by a fill.
  generated_through date,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint task_rules_household_scope unique (household_id, id),
  constraint task_rules_task_same_household foreign key (household_id, task_id)
    references public.tasks (household_id, id),
  constraint task_rules_shape check (
    (frequency = 'WEEKLY') = (weekdays is not null and cardinality(weekdays) between 1 and 7)
    and (frequency = 'MONTHLY') = (day_of_month is not null)
  ),
  constraint task_rules_end_after_start check (end_date is null or end_date >= starts_on),
  constraint task_rules_steps_array check (jsonb_typeof(steps) = 'array')
);
create unique index task_rules_one_active on public.task_rules (task_id) where cutoff is null;
create index task_rules_by_household on public.task_rules (household_id);

alter table public.task_occurrences
  add column rule_id uuid,
  add column scheduled_date date,
  add constraint task_occurrences_rule_same_household foreign key (household_id, rule_id)
    references public.task_rules (household_id, id),
  -- Includes deleted occurrences: a deleted slot is never generated again by the same version.
  add constraint task_occurrences_rule_slot unique (rule_id, scheduled_date),
  add constraint task_occurrences_rule_has_slot check ((rule_id is null) = (scheduled_date is null));

alter table public.task_events drop constraint task_events_kind_check;
alter table public.task_events add constraint task_events_kind_check check (kind in (
  'CREATED', 'UPDATED', 'STARTED', 'COMPLETED', 'REOPENED', 'DELETED', 'UNASSIGNED',
  'STEP_ADDED', 'STEP_UPDATED', 'STEP_COMPLETED', 'STEP_REOPENED', 'STEP_DELETED', 'STEPS_REORDERED',
  'REPEAT_SET', 'REPEAT_STOPPED'
));

alter table public.task_rules enable row level security;
revoke all on public.task_rules from public, anon, authenticated;
grant select on public.task_rules to authenticated;
create policy read_household_task_rules on public.task_rules for select to authenticated
  using (zipmori_private.task_visible(household_id, task_id));

-- TSK005 field checks shared by the save and the preview. The start date and the end date are
-- checked against each other by the caller once the start is known.
create function zipmori_private.check_repeat_fields(
  frequency text, every integer, weekdays integer[], day_of_month integer, notify_before integer
) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if frequency is null or frequency not in ('DAILY', 'WEEKLY', 'MONTHLY')
    or every is null or every not between 1 and 365
    or notify_before is null or notify_before not between 0 and 30
    or (frequency = 'MONTHLY') <> (day_of_month is not null) or day_of_month not between 1 and 31
    or (frequency <> 'WEEKLY' and weekdays is not null)
    or array_position(weekdays, null) is not null
    or exists (select 1 from unnest(weekdays) w where w not between 1 and 7) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if frequency = 'WEEKLY' and coalesce(cardinality(weekdays), 0) = 0 then
    raise exception using errcode = '22023', message = 'WEEKDAYS_REQUIRED';
  end if;
end;
$$;

-- The dates of one rule between from_date and to_date (inclusive), never before the anchor.
-- DAILY: every n days from the anchor. WEEKLY: the chosen weekdays of every n-th week, weeks counted
-- Monday to Sunday from the anchor's week. MONTHLY: the chosen day of every n-th month from the
-- anchor's month, the last day in a shorter month (D-05: 1/31 -> 2/28 or 2/29 -> 3/31).
create function zipmori_private.rule_dates(
  frequency text, every integer, weekdays integer[], day_of_month integer, anchor date, from_date date, to_date date
) returns setof date
language plpgsql immutable set search_path = '' as $$
declare
  first_day date := greatest(from_date, anchor);
  anchor_week date := anchor - (extract(isodow from anchor)::integer - 1);
  step integer;
  slot date;
  month_start date;
begin
  if first_day is null or to_date is null or first_day > to_date then
    return;
  end if;
  if frequency = 'DAILY' then
    step := (first_day - anchor + every - 1) / every;
    loop
      slot := anchor + step * every;
      exit when slot > to_date;
      return next slot;
      step := step + 1;
    end loop;
  elsif frequency = 'WEEKLY' then
    slot := first_day;
    while slot <= to_date loop
      if ((slot - anchor_week) / 7) % every = 0 and extract(isodow from slot)::integer = any(weekdays) then
        return next slot;
      end if;
      slot := slot + 1;
    end loop;
  elsif frequency = 'MONTHLY' then
    step := ((extract(year from first_day) - extract(year from anchor)) * 12
      + extract(month from first_day) - extract(month from anchor))::integer / every;
    loop
      month_start := (date_trunc('month', anchor) + make_interval(months => step * every))::date;
      exit when month_start > to_date;
      slot := least(month_start + (day_of_month - 1), (month_start + interval '1 month')::date - 1);
      if slot between first_day and to_date then
        return next slot;
      end if;
      step := step + 1;
    end loop;
  end if;
end;
$$;

-- Generates the missing occurrences of one rule version up to `through`, with its assignees (active
-- members only) and its steps. Locks the rule, and the slot key makes any racing fill a no-op.
create function zipmori_private.fill_task_rule(target_rule uuid, through date) returns integer
language plpgsql set search_path = '' as $$
declare
  current_rule public.task_rules%rowtype;
  upper_date date;
  slot date;
  occurrence uuid;
  made integer := 0;
begin
  select r.* into current_rule from public.task_rules r where r.id = target_rule for update;
  if not found or exists (select 1 from public.tasks t where t.id = current_rule.task_id and t.deleted_at is not null) then
    return 0;
  end if;
  upper_date := least(through, coalesce(current_rule.end_date, through), coalesce(current_rule.cutoff - 1, through));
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
      made := made + 1;
      insert into public.task_assignees (household_id, occurrence_id, user_id, assigned_by)
        select current_rule.household_id, occurrence, m.user_id, current_rule.created_by
        from public.household_memberships m
        where m.household_id = current_rule.household_id and m.user_id = any(current_rule.assignees) and m.removed_at is null;
      insert into public.task_steps (household_id, occurrence_id, title, description, assignee_id, position, created_by)
        select current_rule.household_id, occurrence, s.value ->> 'title', s.value ->> 'description',
          (select m.user_id from public.household_memberships m
            where m.household_id = current_rule.household_id and m.user_id = (s.value ->> 'assignee_id')::uuid and m.removed_at is null),
          s.ordinal::integer, current_rule.created_by
        from jsonb_array_elements(current_rule.steps) with ordinality as s(value, ordinal);
    end if;
  end loop;
  if upper_date >= coalesce(current_rule.generated_through + 1, current_rule.starts_on) then
    update public.task_rules set generated_through = upper_date where id = current_rule.id;
  end if;
  return made;
end;
$$;

-- D-06: the one fill used by reads and by the S16 worker. Fills every rule version of the household
-- that has slots left before `through`; a gap left by a missed fill is filled the same way.
create function zipmori_private.fill_household_rules(household uuid, through date) returns integer
language plpgsql set search_path = '' as $$
declare
  next_rule uuid;
  made integer := 0;
begin
  for next_rule in
    select r.id from public.task_rules r
    join public.tasks t on t.household_id = r.household_id and t.id = r.task_id and t.deleted_at is null
    where r.household_id = household
      and coalesce(r.generated_through, r.starts_on - 1) < least(through, coalesce(r.end_date, through), coalesce(r.cutoff - 1, through))
    order by r.id
  loop
    made := made + zipmori_private.fill_task_rule(next_rule, through);
  end loop;
  return made;
end;
$$;

-- Ends every rule version of a task before `from_date` and deletes the occurrences from that date on
-- that nobody has touched yet (still READY, no history other than an automatic unassignment). Done,
-- started, edited or stepped occurrences stay. Returns how many were deleted.
create function zipmori_private.cut_task_series(task uuid, from_date date, keep uuid) returns integer
language plpgsql set search_path = '' as $$
declare removed integer;
begin
  update public.task_rules set cutoff = from_date, updated_at = now()
    where task_id = task and (cutoff is null or cutoff > from_date);
  with untouched as (
    update public.task_occurrences o set deleted_at = now(), version = o.version + 1, updated_at = now()
      where o.task_id = task and o.deleted_at is null and o.rule_id is not null and o.scheduled_date >= from_date
        and o.id <> keep and o.status = 'READY'
        and not exists (select 1 from public.task_events e where e.occurrence_id = o.id and e.kind <> 'UNASSIGNED')
      returning 1
  )
  select count(*)::integer into removed from untouched;
  return removed;
end;
$$;

-- TSK005_BTN_Save from an occurrence. With a frequency, the rule applies from this occurrence on:
-- every earlier version ends there, untouched later occurrences are replaced, and the rest (this one,
-- done or changed ones) join the new version. The assignees, due time and steps of this occurrence
-- become the rule's. Without a frequency the repeat stops after this occurrence (TSK005_RepeatEnabled
-- false). Past occurrences and their history are kept either way (P-07).
create function public.set_task_repeat(
  p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer,
  p_frequency text, p_interval integer, p_weekdays integer[], p_day_of_month integer, p_end_date date, p_notify_before integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  weekdays integer[];
  payload bytea;
  response jsonb;
  current_occurrence public.task_occurrences%rowtype;
  slot date;
  today date;
  new_rule uuid;
  rule_assignees uuid[];
  removed integer;
  made integer := 0;
begin
  if p_household_id is null or p_occurrence_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if p_frequency is not null then
    perform zipmori_private.check_repeat_fields(p_frequency, p_interval, p_weekdays, p_day_of_month, p_notify_before);
    weekdays := (select array_agg(distinct w order by w) from unnest(p_weekdays) w);
  elsif p_interval is not null or p_weekdays is not null or p_day_of_month is not null or p_end_date is not null
    or p_notify_before is not null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_occurrence_id, p_expected_version, p_frequency,
    p_interval, weekdays, p_day_of_month, p_end_date, p_notify_before)::text, 'sha256');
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
    rule_assignees := (select array_agg(a.user_id order by a.user_id) from public.task_assignees a
      join public.household_memberships m on m.household_id = a.household_id and m.user_id = a.user_id and m.removed_at is null
      where a.occurrence_id = p_occurrence_id);
    if rule_assignees is null then
      raise exception using errcode = '22023', message = 'ASSIGNEE_REQUIRED';
    end if;
    removed := zipmori_private.cut_task_series(current_occurrence.task_id, slot, p_occurrence_id);
    insert into public.task_rules (household_id, task_id, frequency, interval_count, weekdays, day_of_month, starts_on,
        end_date, due_time, assignees, steps, notify_before, generated_through, created_by)
      values (p_household_id, current_occurrence.task_id, p_frequency, p_interval, weekdays, p_day_of_month, slot,
        p_end_date, current_occurrence.due_time, rule_assignees,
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
    insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
      values (p_household_id, p_occurrence_id, actor, 'REPEAT_SET', jsonb_build_object(
        'frequency', p_frequency, 'interval', p_interval, 'weekdays', to_jsonb(weekdays), 'day_of_month', p_day_of_month,
        'starts_on', slot, 'end_date', p_end_date, 'notify_before', p_notify_before, 'generated', made, 'removed', removed));
  end if;
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', p_occurrence_id,
    'task_id', current_occurrence.task_id, 'rule_id', new_rule, 'version', current_occurrence.version + 1,
    'generated', made, 'removed', removed);
  insert into zipmori_private.commands values (actor, 'set_task_repeat', p_request_id, payload, response);
  return response;
end;
$$;

-- TSK005_BTN_Preview: the first `p_count` dates from `p_starts_on`, computed by the same function as
-- the occurrences themselves.
create function public.preview_task_repeat(
  p_household_id uuid, p_frequency text, p_interval integer, p_weekdays integer[], p_day_of_month integer,
  p_starts_on date, p_end_date date default null, p_count integer default 5
) returns setof date
language plpgsql stable set search_path = '' as $$
declare upper_date date;
begin
  if p_household_id is null or p_starts_on is null or p_count is null or p_count not between 1 and 10 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  perform zipmori_private.check_repeat_fields(p_frequency, p_interval, p_weekdays, p_day_of_month, 0);
  if p_end_date is not null and p_end_date < p_starts_on then
    raise exception using errcode = '22023', message = 'END_BEFORE_START';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  -- Far enough for p_count dates under any valid rule.
  upper_date := case p_frequency
    when 'DAILY' then p_starts_on + p_count * p_interval
    when 'WEEKLY' then p_starts_on + 7 * (p_count * p_interval + 1)
    else (p_starts_on + make_interval(months => p_count * p_interval + 1))::date
  end;
  return query
    select d from zipmori_private.rule_dates(p_frequency, p_interval, p_weekdays, p_day_of_month, p_starts_on,
      p_starts_on, least(upper_date, coalesce(p_end_date, upper_date))) d
    limit p_count;
end;
$$;

-- D-06: what a read calls before listing. Fills today and the next 90 days, or further up to a year
-- when a view asks for it; returns only counts.
create function public.fill_task_occurrences(p_household_id uuid, p_through date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  today date;
  through date;
  made integer;
begin
  if auth.uid() is null then
    raise exception using errcode = '28000', message = 'UNAUTHENTICATED';
  end if;
  if p_household_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  today := zipmori_private.household_today(p_household_id);
  if p_through > today + 365 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  through := greatest(today + 90, coalesce(p_through, today));
  made := zipmori_private.fill_household_rules(p_household_id, through);
  return jsonb_build_object('household_id', p_household_id, 'through', through, 'generated', made);
end;
$$;

-- A repeating occurrence is deleted on its own: the series goes on and the slot is not generated
-- again. A single task is deleted with its occurrence as before.
create or replace function public.delete_task(p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_occurrence public.task_occurrences%rowtype;
begin
  if p_household_id is null or p_occurrence_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_occurrence_id, p_expected_version)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'delete_task', p_request_id, payload);
  if response is not null then return response; end if;

  current_occurrence := zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);
  if current_occurrence.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'TASK_CHANGED';
  end if;
  insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
    values (p_household_id, p_occurrence_id, actor, 'DELETED',
      case when current_occurrence.rule_id is null then '{}'::jsonb else jsonb_build_object('scope', 'OCCURRENCE') end);
  update public.task_occurrences set deleted_at = now(), version = version + 1, updated_at = now() where id = p_occurrence_id;
  if current_occurrence.rule_id is null then
    update public.tasks set deleted_at = now(), updated_by = actor, updated_at = now() where id = current_occurrence.task_id;
  end if;
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', p_occurrence_id, 'deleted', true);
  insert into zipmori_private.commands values (actor, 'delete_task', p_request_id, payload, response);
  return response;
end;
$$;

-- D-08 for rules: a removed member is no longer assigned to occurrences generated later.
create function zipmori_private.unassign_removed_rule_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    update public.task_rules r set assignees = array_remove(r.assignees, new.user_id), updated_at = now()
      where r.household_id = new.household_id and new.user_id = any(r.assignees);
  end if;
  return new;
end;
$$;
create trigger unassign_removed_rule_member after update of removed_at on public.household_memberships
  for each row execute function zipmori_private.unassign_removed_rule_member();

-- TSK-001 shows whether a task repeats and, in the whole-period view, keeps a repeating series to its
-- next 7 days (or, with nothing due then, its next open occurrence) instead of every generated date.
-- TSK-003 carries the repeat rule. The arguments are unchanged.
drop function public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer);
drop function public.get_task(uuid, uuid);
create function public.list_tasks(
  p_household_id uuid, p_view text default 'ALL', p_period text default 'ALL', p_status text default 'ALL',
  p_assignee uuid default null, p_query text default null,
  p_after_due_date date default null, p_after_due_time time default null, p_after_id uuid default null,
  p_limit integer default 50
) returns table (
  occurrence_id uuid, task_id uuid, title text, priority text, due_date date, due_time time, status text,
  overdue boolean, assignees uuid[], item_id uuid, version integer, updated_at timestamptz, total_count integer,
  step_count integer, done_step_count integer, repeating boolean
)
language plpgsql stable set search_path = '' as $$
declare
  search text := lower(zipmori_private.normalize_text(p_query));
  today date := zipmori_private.household_today(p_household_id);
  me uuid := auth.uid();
begin
  if p_household_id is null or p_limit is null or p_limit not between 1 and 50 or char_length(search) > 100
    or p_view is null or p_view not in ('MY', 'SHARED', 'ALL')
    or p_period is null or p_period not in ('TODAY', 'WEEK', 'ALL')
    or p_status is null or p_status not in ('ALL', 'READY', 'IN_PROGRESS', 'DONE', 'OVERDUE')
    or (p_after_id is null) <> (p_after_due_date is null) or (p_after_id is null) <> (p_after_due_time is null) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    with base as (
      select o.id as occurrence_id, o.task_id, t.title, t.description, t.priority, o.due_date, o.due_time, o.status,
        zipmori_private.task_overdue(p_household_id, o.status, o.due_date, o.due_time) as overdue,
        (select coalesce(array_agg(a.user_id order by a.user_id), '{}') from public.task_assignees a where a.occurrence_id = o.id) as assignees,
        t.item_id, o.version, greatest(o.updated_at, t.updated_at) as updated_at,
        coalesce(o.due_date, 'infinity'::date) as sort_date, coalesce(o.due_time, '24:00'::time) as sort_time,
        (select count(*)::integer from public.task_steps s where s.occurrence_id = o.id and s.deleted_at is null) as step_count,
        (select count(s.completed_at)::integer from public.task_steps s where s.occurrence_id = o.id and s.deleted_at is null) as done_step_count,
        o.rule_id,
        exists (select 1 from public.task_rules r where r.task_id = o.task_id and r.cutoff is null) as repeating
      from public.task_occurrences o
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      where o.household_id = p_household_id
    ), matches as (
      select b.* from base b
      where (p_view = 'ALL' or (p_view = 'MY' and me = any(b.assignees)) or (p_view = 'SHARED' and cardinality(b.assignees) >= 2))
        and (p_assignee is null or p_assignee = any(b.assignees))
        and (p_status = 'ALL' or (p_status = 'OVERDUE' and b.overdue) or b.status = p_status)
        and (p_period = 'ALL' or b.overdue
          or (p_period = 'TODAY' and b.due_date = today)
          or (p_period = 'WEEK' and b.due_date between today and today + 6))
        and (p_period <> 'ALL' or b.rule_id is null or b.status <> 'READY' or b.due_date is null or b.due_date <= today + 6
          or (not exists (select 1 from base p where p.task_id = b.task_id and p.status = 'READY' and p.due_date between today and today + 6)
            and not exists (select 1 from base p where p.task_id = b.task_id and p.status = 'READY' and p.rule_id is not null
              and p.due_date > today + 6 and (p.sort_date, p.sort_time, p.occurrence_id) < (b.sort_date, b.sort_time, b.occurrence_id))))
        and (search is null or strpos(lower(b.title), search) > 0 or strpos(lower(coalesce(b.description, '')), search) > 0)
    )
    select m.occurrence_id, m.task_id, m.title, m.priority, m.due_date, m.due_time, m.status, m.overdue, m.assignees,
      m.item_id, m.version, m.updated_at, (select count(*)::integer from matches), m.step_count, m.done_step_count, m.repeating
    from matches m
    where p_after_id is null or (m.sort_date, m.sort_time, m.occurrence_id) > (p_after_due_date, p_after_due_time, p_after_id)
    order by m.sort_date, m.sort_time, m.occurrence_id
    limit p_limit;
end;
$$;

-- `repeat`: the series' active rule (or, once stopped, this occurrence's), with this occurrence's slot.
create function public.get_task(p_household_id uuid, p_occurrence_id uuid) returns table (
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
          'notify_before', r.notify_before, 'active', r.cutoff is null, 'scheduled_date', o.scheduled_date)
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

revoke all on function
  zipmori_private.check_repeat_fields(text, integer, integer[], integer, integer),
  zipmori_private.rule_dates(text, integer, integer[], integer, date, date, date),
  zipmori_private.fill_task_rule(uuid, date), zipmori_private.fill_household_rules(uuid, date),
  zipmori_private.cut_task_series(uuid, date, uuid), zipmori_private.unassign_removed_rule_member()
  from public, anon, authenticated;
-- The preview is an INVOKER read and computes with the same two functions as the generation.
grant execute on function
  zipmori_private.check_repeat_fields(text, integer, integer[], integer, integer),
  zipmori_private.rule_dates(text, integer, integer[], integer, date, date, date)
  to authenticated;
revoke all on function
  public.set_task_repeat(uuid, uuid, uuid, integer, text, integer, integer[], integer, date, integer),
  public.preview_task_repeat(uuid, text, integer, integer[], integer, date, date, integer),
  public.fill_task_occurrences(uuid, date),
  public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer),
  public.get_task(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.set_task_repeat(uuid, uuid, uuid, integer, text, integer, integer[], integer, date, integer),
  public.preview_task_repeat(uuid, text, integer, integer[], integer, date, date, integer),
  public.fill_task_occurrences(uuid, date),
  public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer),
  public.get_task(uuid, uuid)
  to authenticated;
