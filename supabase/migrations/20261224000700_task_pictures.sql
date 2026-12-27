-- S23-K: a picture on a task (TSK002_Picture), so that a child who does not read yet knows a task by it. The picture
-- is one of a set, kept by its name on the task, so every occurrence of a repeating task shows it. Where the family's
-- tasks are read for their lists and their detail (TSK-001, HOM-001, TSK-003) it comes with the title. A task has none
-- until someone gives it one.

alter table public.tasks
  add column picture text,
  -- None (null) or one of the set; the app shows each as a picture with its word.
  add constraint tasks_picture_check check (picture in (
    'BROOM', 'SPONGE', 'TOILET', 'DISHES', 'COOK', 'LAUNDRY', 'CLOTHES', 'BED', 'TRASH', 'RECYCLE', 'PLANT', 'PET',
    'SHOPPING', 'MONEY', 'BATH', 'TOOTH', 'MEDICINE', 'STUDY', 'BOOK', 'TOY', 'SHOES', 'EXERCISE', 'CAR', 'REPAIR',
    'STAR'));

-- TSK002_Picture: none (null passes) or one of the set above.
create function zipmori_private.check_task_picture(picture text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if picture not in (
      'BROOM', 'SPONGE', 'TOILET', 'DISHES', 'COOK', 'LAUNDRY', 'CLOTHES', 'BED', 'TRASH', 'RECYCLE', 'PLANT', 'PET',
      'SHOPPING', 'MONEY', 'BATH', 'TOOTH', 'MEDICINE', 'STUDY', 'BOOK', 'TOY', 'SHOES', 'EXERCISE', 'CAR', 'REPAIR',
      'STAR') then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
end;
$$;

-- TSK-002 with a picture: the task as before, and its picture (null: none).
create function public.create_task(
  p_request_id uuid, p_household_id uuid, p_title text, p_description text, p_priority text,
  p_due_date date, p_due_time time, p_assignees uuid[], p_item_id uuid, p_notify boolean, p_picture text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  task_title text := zipmori_private.normalize_text(p_title);
  task_description text := zipmori_private.normalize_text(p_description);
  assignees uuid[] := (select coalesce(array_agg(distinct a order by a), '{}') from unnest(p_assignees) a where a is not null);
  payload bytea;
  response jsonb;
  task uuid;
  occurrence uuid;
begin
  perform zipmori_private.check_task_fields(p_household_id, task_title, task_description, p_priority, p_notify,
    p_due_date, p_due_time, case when p_assignees is null or array_position(p_assignees, null) is not null then null else assignees end);
  perform zipmori_private.check_task_picture(p_picture);
  -- Without a picture the request is told by what it always was, so one recorded before this command still answers.
  payload := extensions.digest((jsonb_build_array(p_household_id, task_title, task_description, p_priority, p_due_date,
      p_due_time, assignees, p_item_id, p_notify)
    || case when p_picture is null then '[]'::jsonb else jsonb_build_array(p_picture) end)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'create_task', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.check_task_links(p_household_id, assignees, p_item_id);
  insert into public.tasks (household_id, title, description, priority, notify, item_id, picture, created_by, updated_by)
    values (p_household_id, task_title, task_description, p_priority, p_notify, p_item_id, p_picture, actor, actor)
    returning id into task;
  insert into public.task_occurrences (household_id, task_id, due_date, due_time)
    values (p_household_id, task, p_due_date, p_due_time)
    returning id into occurrence;
  insert into public.task_assignees (household_id, occurrence_id, user_id, assigned_by)
    select p_household_id, occurrence, a, actor from unnest(assignees) a;
  insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
    values (p_household_id, occurrence, actor, 'CREATED', jsonb_build_object('assignees', to_jsonb(assignees)));
  response := jsonb_build_object('household_id', p_household_id, 'task_id', task, 'occurrence_id', occurrence, 'version', 1);
  insert into zipmori_private.commands values (actor, 'create_task', p_request_id, payload, response);
  return response;
end;
$$;

-- The command as it was called before: the same request, without a picture. It stays a DEFINER function, as the S09
-- catalog check expects of this name.
create or replace function public.create_task(
  p_request_id uuid, p_household_id uuid, p_title text, p_description text, p_priority text,
  p_due_date date, p_due_time time, p_assignees uuid[], p_item_id uuid, p_notify boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return public.create_task(p_request_id, p_household_id, p_title, p_description, p_priority, p_due_date, p_due_time,
    p_assignees, p_item_id, p_notify, null::text);
end;
$$;

-- TSK-002 EDIT, for both ways of calling it: content, due date and assignees, checked against the version read, and the
-- picture (null: none) unless `keep_picture`, the command as it was called before, which leaves it as it is. It runs
-- inside the DEFINER commands below and nobody calls it directly.
create function zipmori_private.save_task_edit(
  p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer,
  p_title text, p_description text, p_priority text, p_due_date date, p_due_time time,
  p_assignees uuid[], p_item_id uuid, p_notify boolean, p_picture text, keep_picture boolean
) returns jsonb
language plpgsql set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  task_title text := zipmori_private.normalize_text(p_title);
  task_description text := zipmori_private.normalize_text(p_description);
  assignees uuid[] := (select coalesce(array_agg(distinct a order by a), '{}') from unnest(p_assignees) a where a is not null);
  payload bytea;
  response jsonb;
  current_occurrence public.task_occurrences%rowtype;
  current_task public.tasks%rowtype;
  previous uuid[];
  changed text[] := '{}';
  next_picture text;
begin
  if p_occurrence_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  perform zipmori_private.check_task_fields(p_household_id, task_title, task_description, p_priority, p_notify,
    p_due_date, p_due_time, case when p_assignees is null or array_position(p_assignees, null) is not null then null else assignees end);
  perform zipmori_private.check_task_picture(p_picture);
  -- The command as it was called before is told by what it always was, so a request recorded before this one
  -- still answers. With a picture, none included, the request says it.
  payload := extensions.digest((jsonb_build_array(p_household_id, p_occurrence_id, p_expected_version, task_title,
      task_description, p_priority, p_due_date, p_due_time, assignees, p_item_id, p_notify)
    || case when keep_picture then '[]'::jsonb else jsonb_build_array(p_picture) end)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'update_task', p_request_id, payload);
  if response is not null then return response; end if;

  current_occurrence := zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);
  if current_occurrence.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'TASK_CHANGED';
  end if;
  perform zipmori_private.check_task_links(p_household_id, assignees, p_item_id);
  select * into current_task from public.tasks t where t.id = current_occurrence.task_id for update;
  next_picture := case when keep_picture then current_task.picture else p_picture end;
  select coalesce(array_agg(a.user_id order by a.user_id), '{}') into previous
    from public.task_assignees a where a.occurrence_id = p_occurrence_id;

  if current_task.title is distinct from task_title then changed := array_append(changed, 'title'); end if;
  if current_task.picture is distinct from next_picture then changed := array_append(changed, 'picture'); end if;
  if current_task.description is distinct from task_description then changed := array_append(changed, 'description'); end if;
  if current_task.priority is distinct from p_priority then changed := array_append(changed, 'priority'); end if;
  if current_task.notify is distinct from p_notify then changed := array_append(changed, 'notify'); end if;
  if current_task.item_id is distinct from p_item_id then changed := array_append(changed, 'item'); end if;
  if current_occurrence.due_date is distinct from p_due_date or current_occurrence.due_time is distinct from p_due_time then
    changed := array_append(changed, 'due');
  end if;
  if previous is distinct from assignees then changed := array_append(changed, 'assignees'); end if;

  update public.tasks set title = task_title, description = task_description, priority = p_priority, notify = p_notify,
      item_id = p_item_id, picture = next_picture, updated_by = actor, updated_at = now()
    where id = current_task.id;
  update public.task_occurrences set due_date = p_due_date, due_time = p_due_time, version = version + 1, updated_at = now()
    where id = p_occurrence_id;
  delete from public.task_assignees a where a.occurrence_id = p_occurrence_id and a.user_id <> all(assignees);
  insert into public.task_assignees (household_id, occurrence_id, user_id, assigned_by)
    select p_household_id, p_occurrence_id, a, actor from unnest(assignees) a
    on conflict (occurrence_id, user_id) do nothing;
  insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
    values (p_household_id, p_occurrence_id, actor, 'UPDATED', jsonb_build_object('fields', to_jsonb(changed),
      'assignees_added', (select coalesce(jsonb_agg(a order by a), '[]') from unnest(assignees) a where a <> all(previous)),
      'assignees_removed', (select coalesce(jsonb_agg(a order by a), '[]') from unnest(previous) a where a <> all(assignees))));
  response := jsonb_build_object('household_id', p_household_id, 'task_id', current_task.id,
    'occurrence_id', p_occurrence_id, 'version', current_occurrence.version + 1);
  insert into zipmori_private.commands values (actor, 'update_task', p_request_id, payload, response);
  return response;
end;
$$;

-- TSK-002 EDIT with a picture (null: none). A change of picture is named in the history like the other fields.
create function public.update_task(
  p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer,
  p_title text, p_description text, p_priority text, p_due_date date, p_due_time time,
  p_assignees uuid[], p_item_id uuid, p_notify boolean, p_picture text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return zipmori_private.save_task_edit(p_request_id, p_household_id, p_occurrence_id, p_expected_version,
    p_title, p_description, p_priority, p_due_date, p_due_time, p_assignees, p_item_id, p_notify, p_picture, false);
end;
$$;

-- The command as it was called before: the same request, and the picture stays as it is. It stays a DEFINER function,
-- as the S09 catalog check expects of this name.
create or replace function public.update_task(
  p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer,
  p_title text, p_description text, p_priority text, p_due_date date, p_due_time time,
  p_assignees uuid[], p_item_id uuid, p_notify boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return zipmori_private.save_task_edit(p_request_id, p_household_id, p_occurrence_id, p_expected_version,
    p_title, p_description, p_priority, p_due_date, p_due_time, p_assignees, p_item_id, p_notify, null::text, true);
end;
$$;

-- The reads of the lists and the detail give the picture after what they gave before; nothing else changes. A new
-- column in what they return means making them again.
drop function public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer);
drop function public.get_task(uuid, uuid);
drop function public.list_home_tasks(uuid, text, integer);

-- TSK-001 as in S11 (the whole-period view keeps a repeating series to its next 7 days), with the picture.
create function public.list_tasks(
  p_household_id uuid, p_view text default 'ALL', p_period text default 'ALL', p_status text default 'ALL',
  p_assignee uuid default null, p_query text default null,
  p_after_due_date date default null, p_after_due_time time default null, p_after_id uuid default null,
  p_limit integer default 50
) returns table (
  occurrence_id uuid, task_id uuid, title text, priority text, due_date date, due_time time, status text,
  overdue boolean, assignees uuid[], item_id uuid, version integer, updated_at timestamptz, total_count integer,
  step_count integer, done_step_count integer, repeating boolean, picture text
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
      m.item_id, m.version, m.updated_at, (select count(*)::integer from matches), m.step_count, m.done_step_count, m.repeating,
      m.picture
    from matches m
    where p_after_id is null or (m.sort_date, m.sort_time, m.occurrence_id) > (p_after_due_date, p_after_due_time, p_after_id)
    order by m.sort_date, m.sort_time, m.occurrence_id
    limit p_limit;
end;
$$;

-- TSK-003 as in S23-H (`repeat` says the order of a rotating rule), with the picture.
create function public.get_task(p_household_id uuid, p_occurrence_id uuid) returns table (
  occurrence_id uuid, task_id uuid, title text, description text, priority text, notify boolean,
  due_date date, due_time time, status text, overdue boolean, assignees uuid[], item_id uuid, item_name text,
  started_at timestamptz, started_by uuid, completed_at timestamptz, completed_by uuid,
  created_by uuid, created_at timestamptz, updated_at timestamptz, version integer,
  step_count integer, done_step_count integer, repeat jsonb, picture text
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
        limit 1),
      t.picture
    from public.task_occurrences o
    join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
    where o.household_id = p_household_id and o.id = p_occurrence_id;
  if not found then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
end;
$$;

-- HOM001_MyTasks (`MY`: assigned to the caller) and HOM001_FamilyTasks (`SHARED`: two or more assignees): open work,
-- one row per task (a repeating task shows its earliest open occurrence), soonest first; undated tasks last.
create function public.list_home_tasks(p_household_id uuid, p_view text, p_limit integer default 5) returns table (
  occurrence_id uuid, task_id uuid, title text, priority text, due_date date, due_time time, status text,
  overdue boolean, assignees uuid[], step_count integer, done_step_count integer, repeating boolean, total_count integer,
  picture text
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
      select o.id as occurrence_id, o.task_id, t.title, t.picture, t.priority, o.due_date, o.due_time, o.status,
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
      p.step_count, p.done_step_count, p.repeating, (select count(*)::integer from picked), p.picture
    from picked p
    order by p.sort_date, p.sort_time, p.occurrence_id
    limit p_limit;
end;
$$;

-- The new commands and the reads made again are for signed-in accounts only, as the reads were; the helpers are for the
-- commands alone.
revoke all on function
  public.create_task(uuid, uuid, text, text, text, date, time, uuid[], uuid, boolean, text),
  public.update_task(uuid, uuid, uuid, integer, text, text, text, date, time, uuid[], uuid, boolean, text),
  public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer),
  public.get_task(uuid, uuid),
  public.list_home_tasks(uuid, text, integer)
  from public, anon, service_role;
grant execute on function
  public.create_task(uuid, uuid, text, text, text, date, time, uuid[], uuid, boolean, text),
  public.update_task(uuid, uuid, uuid, integer, text, text, text, date, time, uuid[], uuid, boolean, text),
  public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer),
  public.get_task(uuid, uuid),
  public.list_home_tasks(uuid, text, integer)
  to authenticated;
revoke all on function
  zipmori_private.check_task_picture(text),
  zipmori_private.save_task_edit(uuid, uuid, uuid, integer, text, text, text, date, time, uuid[], uuid, boolean, text, boolean)
  from public, anon, authenticated, service_role;
