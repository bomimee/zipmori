-- S24-I: a repeating chore is one line of what is to come. The list gave a repeating chore's turns of the next 7 days a
-- line each, so one daily chore took seven. Now it gives what is behind, what is today and what somebody started as
-- before, and of the turns still ahead only the next one that the asked view, assignee and words match. `rhythm` says
-- how often it comes back (null: it does not repeat). A chore whose repeat was stopped is listed turn by turn again, so
-- turning it off (S24-E) finds all that is left. No data is changed.

drop function public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer);

-- TSK-001 as in S23-K, with the turns ahead folded and the rhythm.
create function public.list_tasks(
  p_household_id uuid, p_view text default 'ALL', p_period text default 'ALL', p_status text default 'ALL',
  p_assignee uuid default null, p_query text default null,
  p_after_due_date date default null, p_after_due_time time default null, p_after_id uuid default null,
  p_limit integer default 50
) returns table (
  occurrence_id uuid, task_id uuid, title text, priority text, due_date date, due_time time, status text,
  overdue boolean, assignees uuid[], item_id uuid, version integer, updated_at timestamptz, total_count integer,
  step_count integer, done_step_count integer, repeating boolean, picture text, rhythm jsonb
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
      select o.id as occurrence_id, o.task_id, t.title, t.picture, t.description, t.priority, o.due_date, o.due_time, o.status,
        zipmori_private.task_overdue(p_household_id, o.status, o.due_date, o.due_time) as overdue,
        (select coalesce(array_agg(a.user_id order by a.user_id), '{}') from public.task_assignees a where a.occurrence_id = o.id) as assignees,
        t.item_id, o.version, greatest(o.updated_at, t.updated_at) as updated_at,
        coalesce(o.due_date, 'infinity'::date) as sort_date, coalesce(o.due_time, '24:00'::time) as sort_time,
        (select count(*)::integer from public.task_steps s where s.occurrence_id = o.id and s.deleted_at is null) as step_count,
        (select count(s.completed_at)::integer from public.task_steps s where s.occurrence_id = o.id and s.deleted_at is null) as done_step_count,
        r.id is not null as repeating,
        case when r.id is not null then jsonb_build_object('frequency', r.frequency, 'interval', r.interval_count,
          'weekdays', to_jsonb(r.weekdays), 'day_of_month', r.day_of_month, 'end_date', r.end_date) end as rhythm
      from public.task_occurrences o
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      left join public.task_rules r on r.task_id = o.task_id and r.cutoff is null
      where o.household_id = p_household_id
    ), matches as (
      select b.*, b.repeating and b.status = 'READY' and coalesce(b.due_date > today, false) as later from base b
      where (p_view = 'ALL' or (p_view = 'MY' and me = any(b.assignees)) or (p_view = 'SHARED' and cardinality(b.assignees) >= 2))
        and (p_assignee is null or p_assignee = any(b.assignees))
        and (p_status = 'ALL' or (p_status = 'OVERDUE' and b.overdue) or b.status = p_status)
        and (p_period = 'ALL' or b.overdue
          or (p_period = 'TODAY' and b.due_date = today)
          or (p_period = 'WEEK' and b.due_date between today and today + 6))
        and (search is null or strpos(lower(b.title), search) > 0 or strpos(lower(coalesce(b.description, '')), search) > 0)
    ), turns as (
      select m.*, row_number() over (partition by m.task_id, m.later order by m.sort_date, m.sort_time, m.occurrence_id) as turn
      from matches m
    ), shown as (
      select t.* from turns t where not t.later or t.turn = 1
    )
    select m.occurrence_id, m.task_id, m.title, m.priority, m.due_date, m.due_time, m.status, m.overdue, m.assignees,
      m.item_id, m.version, m.updated_at, (select count(*)::integer from shown), m.step_count, m.done_step_count, m.repeating,
      m.picture, m.rhythm
    from shown m
    where p_after_id is null or (m.sort_date, m.sort_time, m.occurrence_id) > (p_after_due_date, p_after_due_time, p_after_id)
    order by m.sort_date, m.sort_time, m.occurrence_id
    limit p_limit;
end;
$$;

-- As before: for signed-in accounts, as themselves.
revoke all on function public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer) from public, anon, service_role;
grant execute on function public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer) to authenticated;
