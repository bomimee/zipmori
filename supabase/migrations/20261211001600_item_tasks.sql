-- S19-D (QA-02): ITM003_LinkedTasks, the tasks linked to one item on its detail screen.
-- One row a task: its earliest open occurrence (an overdue one comes first by date) or, once every
-- occurrence is done, the latest completed one. Open tasks come first by due date, then done ones,
-- the latest completion first. An INVOKER read: the S09 policies already hide deleted tasks and
-- occurrences and, since S12, the tasks of a deadline the caller cannot read (task_visible), exactly
-- as in TSK-001. Repeating occurrences are filled by the caller first (D-06), as TSK-001 does.

create index tasks_by_item on public.tasks (household_id, item_id) where item_id is not null and deleted_at is null;

create function public.list_item_tasks(p_household_id uuid, p_item_id uuid, p_limit integer default 20) returns table (
  occurrence_id uuid, task_id uuid, title text, status text, due_date date, due_time time, overdue boolean,
  assignees uuid[], repeating boolean, completed_at timestamptz, total_count integer
)
language plpgsql stable set search_path = '' as $$
begin
  if p_household_id is null or p_item_id is null or p_limit is null or p_limit not between 1 and 50 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.items i where i.household_id = p_household_id and i.id = p_item_id and i.deleted_at is null) then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  return query
    with picked as (
      select distinct on (t.id) o.id as occurrence_id, t.id as task_id, t.title, o.status, o.due_date, o.due_time,
        zipmori_private.task_overdue(p_household_id, o.status, o.due_date, o.due_time) as overdue,
        o.completed_at, o.created_at
      from public.tasks t
      join public.task_occurrences o on o.household_id = t.household_id and o.task_id = t.id and o.deleted_at is null
      where t.household_id = p_household_id and t.item_id = p_item_id and t.deleted_at is null
      order by t.id, o.status = 'DONE',
        case when o.status <> 'DONE' then coalesce(o.due_date, 'infinity'::date) end,
        case when o.status <> 'DONE' then coalesce(o.due_time, '24:00'::time) end,
        o.completed_at desc nulls last, o.created_at, o.id
    )
    select p.occurrence_id, p.task_id, p.title, p.status, p.due_date, p.due_time, p.overdue,
      (select coalesce(array_agg(a.user_id order by a.user_id), '{}') from public.task_assignees a where a.occurrence_id = p.occurrence_id),
      exists (select 1 from public.task_rules r where r.task_id = p.task_id and r.cutoff is null),
      p.completed_at, (select count(*)::integer from picked)
    from picked p
    order by p.status = 'DONE',
      case when p.status <> 'DONE' then coalesce(p.due_date, 'infinity'::date) end,
      case when p.status <> 'DONE' then coalesce(p.due_time, '24:00'::time) end,
      p.completed_at desc nulls last, p.created_at, p.task_id
    limit p_limit;
end;
$$;

revoke all on function public.list_item_tasks(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.list_item_tasks(uuid, uuid, integer) to authenticated;
