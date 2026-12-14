-- S14: HOM-001 counts and task cards, CAL-001 events over a date range.
-- Every read here is SECURITY INVOKER: the row policies of tasks, consumables and deadlines decide what the caller
-- sees, so a PRIVATE or SELECTED deadline (and the prep tasks behind it) is neither listed nor counted for anyone
-- who cannot read it (P-05, D-10). Nothing is written; repeat occurrences are filled beforehand by
-- `fill_task_occurrences` (D-06), and the calendar shows the occurrences that exist in its range.

-- The status windows (D-07) in one place each, for the invoker reads below.
grant execute on function zipmori_private.deadline_status(date, date) to authenticated;

create function zipmori_private.consumable_status(next_on date, today date) returns text
language sql immutable set search_path = '' as $$
  select case when next_on < today then 'OVERDUE' when next_on <= today + 7 then 'DUE_SOON' else 'NORMAL' end;
$$;

-- HOM001_TodayTaskCount (open, due today), overdue open tasks, HOM001_ReplaceCount (replacement due within 7 days or
-- late) and HOM001_ExpiryCount (expiring within 30 days or expired), all as the caller may read them.
create function public.get_home_summary(p_household_id uuid) returns table (
  today_task_count integer, overdue_task_count integer, replace_count integer, expiry_count integer
)
language plpgsql stable set search_path = '' as $$
declare
  today date := zipmori_private.household_today(p_household_id);
begin
  if p_household_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    with open_tasks as (
      select o.due_date
      from public.task_occurrences o
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      where o.household_id = p_household_id and o.status <> 'DONE' and o.due_date <= today
    )
    select
      (select count(*)::integer from open_tasks w where w.due_date = today),
      (select count(*)::integer from open_tasks w where w.due_date < today),
      (select count(*)::integer from public.consumables c
        where c.household_id = p_household_id and zipmori_private.consumable_status(c.next_replace_on, today) <> 'NORMAL'),
      (select count(*)::integer from public.deadlines d
        where d.household_id = p_household_id and zipmori_private.deadline_status(d.expires_on, today) <> 'NORMAL');
end;
$$;

-- HOM001_MyTasks (`MY`: assigned to the caller) and HOM001_FamilyTasks (`SHARED`: two or more assignees): open work,
-- one row per task (a repeating task shows its earliest open occurrence), soonest first; undated tasks last.
create function public.list_home_tasks(p_household_id uuid, p_view text, p_limit integer default 5) returns table (
  occurrence_id uuid, task_id uuid, title text, priority text, due_date date, due_time time, status text,
  overdue boolean, assignees uuid[], step_count integer, done_step_count integer, repeating boolean, total_count integer
)
language plpgsql stable set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if p_household_id is null or p_view is null or p_view not in ('MY', 'SHARED') or p_limit is null or p_limit not between 1 and 20 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    with open_work as (
      select o.id as occurrence_id, o.task_id, t.title, t.priority, o.due_date, o.due_time, o.status,
        zipmori_private.task_overdue(p_household_id, o.status, o.due_date, o.due_time) as overdue,
        (select coalesce(array_agg(a.user_id order by a.user_id), '{}') from public.task_assignees a where a.occurrence_id = o.id) as assignees,
        (select count(*)::integer from public.task_steps s where s.occurrence_id = o.id and s.deleted_at is null) as step_count,
        (select count(s.completed_at)::integer from public.task_steps s where s.occurrence_id = o.id and s.deleted_at is null) as done_step_count,
        exists (select 1 from public.task_rules r where r.task_id = o.task_id and r.cutoff is null) as repeating,
        coalesce(o.due_date, 'infinity'::date) as sort_date, coalesce(o.due_time, '24:00'::time) as sort_time
      from public.task_occurrences o
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      where o.household_id = p_household_id and o.status <> 'DONE'
    ), picked as (
      select distinct on (w.task_id) w.*
      from open_work w
      where (p_view = 'MY' and me = any(w.assignees)) or (p_view = 'SHARED' and cardinality(w.assignees) >= 2)
      order by w.task_id, w.sort_date, w.sort_time, w.occurrence_id
    )
    select p.occurrence_id, p.task_id, p.title, p.priority, p.due_date, p.due_time, p.status, p.overdue, p.assignees,
      p.step_count, p.done_step_count, p.repeating, (select count(*)::integer from picked)
    from picked p
    order by p.sort_date, p.sort_time, p.occurrence_id
    limit p_limit;
end;
$$;

-- CAL001_EventList / CAL001_MonthSummary: tasks by due date (dated occurrences, done ones included), consumables by
-- their next replacement and deadlines by their current expiry, from `p_from` to `p_to` (at most 42 days: a month
-- grid). `p_types` (null: all) and `p_assignee` (null: everyone) narrow it. `late`: an overdue task, a replacement
-- past its date or an expired deadline.
create function public.list_calendar_events(
  p_household_id uuid, p_from date, p_to date, p_types text[] default null, p_assignee uuid default null
) returns table (
  kind text, id uuid, title text, event_date date, event_time time, status text, late boolean, assignees uuid[],
  item_name text, category text, visibility text, repeating boolean
)
language plpgsql stable set search_path = '' as $$
declare
  today date := zipmori_private.household_today(p_household_id);
  wanted text[] := coalesce(p_types, array['TASK', 'CONSUMABLE', 'DEADLINE']);
begin
  if p_household_id is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 41
    -- `<@` is false for a null element too.
    or cardinality(wanted) = 0 or not wanted <@ array['TASK', 'CONSUMABLE', 'DEADLINE'] then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    with events as (
      select 'TASK'::text as row_kind, o.id as row_id, t.title as row_title, o.due_date as row_date, o.due_time as row_time,
        o.status as row_status, zipmori_private.task_overdue(p_household_id, o.status, o.due_date, o.due_time) as row_late,
        (select coalesce(array_agg(a.user_id order by a.user_id), '{}') from public.task_assignees a where a.occurrence_id = o.id) as row_assignees,
        null::text as row_item, null::text as row_category, null::text as row_visibility,
        exists (select 1 from public.task_rules r where r.task_id = o.task_id and r.cutoff is null) as row_repeating
      from public.task_occurrences o
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      where 'TASK' = any(wanted) and o.household_id = p_household_id and o.due_date between p_from and p_to
      union all
      select 'CONSUMABLE', c.id, c.name, c.next_replace_on, null::time,
        zipmori_private.consumable_status(c.next_replace_on, today), c.next_replace_on < today,
        case when c.assignee_id is null then '{}'::uuid[] else array[c.assignee_id] end,
        i.name, null, null, false
      from public.consumables c
      join public.items i on i.household_id = c.household_id and i.id = c.item_id
      where 'CONSUMABLE' = any(wanted) and c.household_id = p_household_id and c.next_replace_on between p_from and p_to
      union all
      select 'DEADLINE', d.id, d.title, d.expires_on, null::time,
        zipmori_private.deadline_status(d.expires_on, today), d.expires_on < today,
        case when d.assignee_id is null then '{}'::uuid[] else array[d.assignee_id] end,
        null, d.category, d.visibility, false
      from public.deadlines d
      where 'DEADLINE' = any(wanted) and d.household_id = p_household_id and d.expires_on between p_from and p_to
    )
    select e.row_kind, e.row_id, e.row_title, e.row_date, e.row_time, e.row_status, e.row_late, e.row_assignees,
      e.row_item, e.row_category, e.row_visibility, e.row_repeating
    from events e
    where p_assignee is null or p_assignee = any(e.row_assignees)
    order by e.row_date, e.row_time nulls last, case e.row_kind when 'DEADLINE' then 0 when 'CONSUMABLE' then 1 else 2 end,
      lower(e.row_title) collate "C", e.row_id;
end;
$$;

revoke all on function zipmori_private.consumable_status(date, date) from public, anon, authenticated;
-- The invoker reads evaluate it as the signed-in user.
grant execute on function zipmori_private.consumable_status(date, date) to authenticated;
revoke all on function
  public.get_home_summary(uuid), public.list_home_tasks(uuid, text, integer),
  public.list_calendar_events(uuid, date, date, text[], uuid)
  from public, anon, authenticated;
grant execute on function
  public.get_home_summary(uuid), public.list_home_tasks(uuid, text, integer),
  public.list_calendar_events(uuid, date, date, text[], uuid)
  to authenticated;
