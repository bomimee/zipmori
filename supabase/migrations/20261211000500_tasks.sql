-- S09: single tasks with assignees (TSK-001~003, TC-011).
-- A task (the series, 원본) owns its occurrences (회차). A single task has exactly one occurrence;
-- recurrence (S11) adds a rule and more occurrences without changing this contract (P-07). Status,
-- due date and assignees belong to the occurrence, so completed occurrences keep their history.
-- Who can read a task is decided in one place, zipmori_private.task_visible, so later sensitive
-- sources (S13, D-10/D-11) narrow it there. Today every active member reads and edits (P-02).
-- OVERDUE is never stored: it is computed from the due date in the household time zone (D-04).

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  title text not null check (char_length(title) between 1 and 100),
  description text check (char_length(description) <= 1000),
  priority text not null default 'NORMAL' check (priority in ('LOW', 'NORMAL', 'HIGH')),
  -- TSK002_Notify: stored now, delivered by S16.
  notify boolean not null default true,
  item_id uuid,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint tasks_household_scope unique (household_id, id),
  constraint tasks_item_same_household foreign key (household_id, item_id)
    references public.items (household_id, id)
);

create table public.task_occurrences (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  task_id uuid not null,
  due_date date,
  -- Wall-clock time in the household time zone.
  due_time time,
  status text not null default 'READY' check (status in ('READY', 'IN_PROGRESS', 'DONE')),
  started_at timestamptz,
  started_by uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  completed_by uuid references auth.users(id) on delete set null,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint task_occurrences_household_scope unique (household_id, id),
  constraint task_occurrences_task_same_household foreign key (household_id, task_id)
    references public.tasks (household_id, id),
  constraint task_occurrences_time_needs_date check (due_time is null or due_date is not null),
  constraint task_occurrences_done_state check ((status = 'DONE') = (completed_at is not null))
);
create index task_occurrences_by_due on public.task_occurrences (household_id, due_date, due_time, id)
  where deleted_at is null;
create index task_occurrences_by_task on public.task_occurrences (task_id);

create table public.task_assignees (
  household_id uuid not null,
  occurrence_id uuid not null,
  user_id uuid not null,
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now(),
  primary key (occurrence_id, user_id),
  constraint task_assignees_occurrence_same_household foreign key (household_id, occurrence_id)
    references public.task_occurrences (household_id, id),
  -- Only someone who is (or was) a member of the same household.
  constraint task_assignees_member foreign key (household_id, user_id)
    references public.household_memberships (household_id, user_id)
);
create index task_assignees_by_user on public.task_assignees (household_id, user_id);

-- TSK003_History.
create table public.task_events (
  id bigint generated always as identity primary key,
  household_id uuid not null,
  occurrence_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  kind text not null check (kind in ('CREATED', 'UPDATED', 'STARTED', 'COMPLETED', 'REOPENED', 'DELETED', 'UNASSIGNED')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint task_events_occurrence_same_household foreign key (household_id, occurrence_id)
    references public.task_occurrences (household_id, id)
);
create index task_events_by_occurrence on public.task_events (occurrence_id, id);

-- The single visibility rule for tasks and everything hanging off them.
create function zipmori_private.task_visible(household uuid, task uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select zipmori_private.household_role(household) is not null
    and exists (select 1 from public.tasks t where t.household_id = household and t.id = task and t.deleted_at is null);
$$;

alter table public.tasks enable row level security;
alter table public.task_occurrences enable row level security;
alter table public.task_assignees enable row level security;
alter table public.task_events enable row level security;
revoke all on public.tasks, public.task_occurrences, public.task_assignees, public.task_events from public, anon, authenticated;
grant select on public.tasks, public.task_occurrences, public.task_assignees, public.task_events to authenticated;
create policy read_household_tasks on public.tasks for select to authenticated
  using (deleted_at is null and zipmori_private.task_visible(household_id, id));
create policy read_household_task_occurrences on public.task_occurrences for select to authenticated
  using (deleted_at is null and zipmori_private.task_visible(household_id, task_id));
create policy read_household_task_assignees on public.task_assignees for select to authenticated
  using (exists (select 1 from public.task_occurrences o where o.household_id = task_assignees.household_id and o.id = task_assignees.occurrence_id));
create policy read_household_task_events on public.task_events for select to authenticated
  using (exists (select 1 from public.task_occurrences o where o.household_id = task_events.household_id and o.id = task_events.occurrence_id));

create function zipmori_private.household_today(household uuid) returns date
language sql stable set search_path = '' as $$
  select (now() at time zone coalesce((select h.timezone from public.households h where h.id = household), 'Asia/Seoul'))::date;
$$;

-- Not done and past its due date (or due time today) in the household time zone.
create function zipmori_private.task_overdue(household uuid, task_status text, due date, due_at time) returns boolean
language sql stable set search_path = '' as $$
  select task_status <> 'DONE' and due is not null and (
    due < zipmori_private.household_today(household)
    or (due = zipmori_private.household_today(household) and due_at is not null
      and due_at < (now() at time zone coalesce((select h.timezone from public.households h where h.id = household), 'Asia/Seoul'))::time)
  );
$$;

create function zipmori_private.check_task_fields(
  household uuid, task_title text, task_description text, task_priority text, task_notify boolean,
  due date, due_at time, assignees uuid[]
) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if household is null or task_title is null or char_length(task_title) > 100
    or char_length(task_description) > 1000
    or task_priority is null or task_priority not in ('LOW', 'NORMAL', 'HIGH')
    or task_notify is null or (due_at is not null and due is null)
    or assignees is null or array_position(assignees, null) is not null or cardinality(assignees) > 20 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if cardinality(assignees) = 0 then
    raise exception using errcode = '22023', message = 'ASSIGNEE_REQUIRED';
  end if;
end;
$$;

-- Called under the household lock: every assignee is an active member, the item is live.
create function zipmori_private.check_task_links(household uuid, assignees uuid[], item uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if (select count(*) from public.household_memberships m
      where m.household_id = household and m.user_id = any(assignees) and m.removed_at is null)
    <> (select count(distinct a) from unnest(assignees) a) then
    raise exception using errcode = '22023', message = 'ASSIGNEE_NOT_MEMBER';
  end if;
  if item is not null and not exists (
    select 1 from public.items i where i.household_id = household and i.id = item and i.deleted_at is null
  ) then
    raise exception using errcode = 'PT404', message = 'ITEM_NOT_FOUND';
  end if;
end;
$$;

-- The live occurrence of a visible task, locked for a change. Every write goes through here, so the
-- visibility hook narrows commands and reads alike.
create function zipmori_private.lock_task_occurrence(household uuid, occurrence uuid) returns public.task_occurrences
language plpgsql set search_path = '' as $$
declare current_occurrence public.task_occurrences%rowtype;
begin
  select o.* into current_occurrence from public.task_occurrences o
    join public.tasks t on t.household_id = o.household_id and t.id = o.task_id and t.deleted_at is null
    where o.household_id = household and o.id = occurrence and o.deleted_at is null
      and zipmori_private.task_visible(household, o.task_id)
    for update of o;
  if not found then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  return current_occurrence;
end;
$$;

create function public.create_task(
  p_request_id uuid, p_household_id uuid, p_title text, p_description text, p_priority text,
  p_due_date date, p_due_time time, p_assignees uuid[], p_item_id uuid, p_notify boolean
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
  payload := extensions.digest(jsonb_build_array(p_household_id, task_title, task_description, p_priority, p_due_date,
    p_due_time, assignees, p_item_id, p_notify)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'create_task', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.check_task_links(p_household_id, assignees, p_item_id);
  insert into public.tasks (household_id, title, description, priority, notify, item_id, created_by, updated_by)
    values (p_household_id, task_title, task_description, p_priority, p_notify, p_item_id, actor, actor)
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

-- TSK-002 EDIT of a single task: content, due date and assignees, checked against the version read.
create function public.update_task(
  p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer,
  p_title text, p_description text, p_priority text, p_due_date date, p_due_time time,
  p_assignees uuid[], p_item_id uuid, p_notify boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
begin
  if p_occurrence_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  perform zipmori_private.check_task_fields(p_household_id, task_title, task_description, p_priority, p_notify,
    p_due_date, p_due_time, case when p_assignees is null or array_position(p_assignees, null) is not null then null else assignees end);
  payload := extensions.digest(jsonb_build_array(p_household_id, p_occurrence_id, p_expected_version, task_title,
    task_description, p_priority, p_due_date, p_due_time, assignees, p_item_id, p_notify)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'update_task', p_request_id, payload);
  if response is not null then return response; end if;

  current_occurrence := zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);
  if current_occurrence.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'TASK_CHANGED';
  end if;
  perform zipmori_private.check_task_links(p_household_id, assignees, p_item_id);
  select * into current_task from public.tasks t where t.id = current_occurrence.task_id for update;
  select coalesce(array_agg(a.user_id order by a.user_id), '{}') into previous
    from public.task_assignees a where a.occurrence_id = p_occurrence_id;

  if current_task.title is distinct from task_title then changed := array_append(changed, 'title'); end if;
  if current_task.description is distinct from task_description then changed := array_append(changed, 'description'); end if;
  if current_task.priority is distinct from p_priority then changed := array_append(changed, 'priority'); end if;
  if current_task.notify is distinct from p_notify then changed := array_append(changed, 'notify'); end if;
  if current_task.item_id is distinct from p_item_id then changed := array_append(changed, 'item'); end if;
  if current_occurrence.due_date is distinct from p_due_date or current_occurrence.due_time is distinct from p_due_time then
    changed := array_append(changed, 'due');
  end if;
  if previous is distinct from assignees then changed := array_append(changed, 'assignees'); end if;

  update public.tasks set title = task_title, description = task_description, priority = p_priority, notify = p_notify,
      item_id = p_item_id, updated_by = actor, updated_at = now()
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

-- TSK003_BTN_Start / _Complete / _Reopen. A status change checks the current status, not the
-- version, so an edit elsewhere does not block it; it raises the version so open edits re-read.
create function public.change_task_status(p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_occurrence public.task_occurrences%rowtype;
  next_status text;
begin
  if p_household_id is null or p_occurrence_id is null or p_action is null or p_action not in ('START', 'COMPLETE', 'REOPEN') then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_occurrence_id, p_action)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'change_task_status', p_request_id, payload);
  if response is not null then return response; end if;

  current_occurrence := zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);
  if p_action = 'START' then
    if current_occurrence.status = 'DONE' then raise exception using errcode = 'PT409', message = 'ALREADY_DONE'; end if;
    if current_occurrence.status = 'IN_PROGRESS' then raise exception using errcode = 'PT409', message = 'ALREADY_STARTED'; end if;
    update public.task_occurrences set status = 'IN_PROGRESS', started_at = now(), started_by = actor,
        version = version + 1, updated_at = now()
      where id = p_occurrence_id;
    next_status := 'IN_PROGRESS';
  elsif p_action = 'COMPLETE' then
    -- S10 adds: refuse while steps remain (P-03).
    if current_occurrence.status = 'DONE' then raise exception using errcode = 'PT409', message = 'ALREADY_DONE'; end if;
    update public.task_occurrences set status = 'DONE', completed_at = now(), completed_by = actor,
        version = version + 1, updated_at = now()
      where id = p_occurrence_id;
    next_status := 'DONE';
  else
    if current_occurrence.status <> 'DONE' then raise exception using errcode = 'PT409', message = 'NOT_DONE'; end if;
    next_status := case when current_occurrence.started_at is null then 'READY' else 'IN_PROGRESS' end;
    update public.task_occurrences set status = next_status, completed_at = null, completed_by = null,
        version = version + 1, updated_at = now()
      where id = p_occurrence_id;
  end if;
  insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
    values (p_household_id, p_occurrence_id, actor,
      case p_action when 'START' then 'STARTED' when 'COMPLETE' then 'COMPLETED' else 'REOPENED' end,
      jsonb_build_object('from', current_occurrence.status, 'to', next_status));
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', p_occurrence_id,
    'status', next_status, 'version', current_occurrence.version + 1);
  insert into zipmori_private.commands values (actor, 'change_task_status', p_request_id, payload, response);
  return response;
end;
$$;

-- TSK003_BTN_Delete: a single task and its occurrence are logically deleted together (P-08).
create function public.delete_task(p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer)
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
  insert into public.task_events (household_id, occurrence_id, actor_id, kind)
    values (p_household_id, p_occurrence_id, actor, 'DELETED');
  update public.task_occurrences set deleted_at = now(), version = version + 1, updated_at = now() where id = p_occurrence_id;
  update public.tasks set deleted_at = now(), updated_by = actor, updated_at = now() where id = current_occurrence.task_id;
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', p_occurrence_id, 'deleted', true);
  insert into zipmori_private.commands values (actor, 'delete_task', p_request_id, payload, response);
  return response;
end;
$$;

-- D-08: a removed member stops being an assignee of every open occurrence at once. Completed
-- occurrences keep their assignees as history.
create function zipmori_private.unassign_removed_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    with dropped as (
      delete from public.task_assignees a
        using public.task_occurrences o
        where a.household_id = new.household_id and a.user_id = new.user_id
          and o.id = a.occurrence_id and o.status <> 'DONE' and o.deleted_at is null
        returning a.household_id, a.occurrence_id
    ), bumped as (
      update public.task_occurrences o set version = o.version + 1, updated_at = now()
        from dropped d where o.id = d.occurrence_id
        returning o.household_id, o.id
    )
    insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
      select b.household_id, b.id, auth.uid(), 'UNASSIGNED',
        jsonb_build_object('user_id', new.user_id, 'reason', 'MEMBER_REMOVED')
      from bumped b;
  end if;
  return new;
end;
$$;
create trigger unassign_removed_member after update of removed_at on public.household_memberships
  for each row execute function zipmori_private.unassign_removed_member();

-- TSK-001. View MY (I am assigned), SHARED (two or more assignees) or ALL; period TODAY or WEEK
-- (the next 7 days) always include overdue work; status OVERDUE selects overdue work only.
-- Ordered by due date and time (none last), then id; the cursor carries the same key, where a
-- missing date is 'infinity' and a missing time '24:00'.
create function public.list_tasks(
  p_household_id uuid, p_view text default 'ALL', p_period text default 'ALL', p_status text default 'ALL',
  p_assignee uuid default null, p_query text default null,
  p_after_due_date date default null, p_after_due_time time default null, p_after_id uuid default null,
  p_limit integer default 50
) returns table (
  occurrence_id uuid, task_id uuid, title text, priority text, due_date date, due_time time, status text,
  overdue boolean, assignees uuid[], item_id uuid, version integer, updated_at timestamptz, total_count integer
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
        coalesce(o.due_date, 'infinity'::date) as sort_date, coalesce(o.due_time, '24:00'::time) as sort_time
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
        and (search is null or strpos(lower(b.title), search) > 0 or strpos(lower(coalesce(b.description, '')), search) > 0)
    )
    select m.occurrence_id, m.task_id, m.title, m.priority, m.due_date, m.due_time, m.status, m.overdue, m.assignees,
      m.item_id, m.version, m.updated_at, (select count(*)::integer from matches)
    from matches m
    where p_after_id is null or (m.sort_date, m.sort_time, m.occurrence_id) > (p_after_due_date, p_after_due_time, p_after_id)
    order by m.sort_date, m.sort_time, m.occurrence_id
    limit p_limit;
end;
$$;

-- TSK-003.
create function public.get_task(p_household_id uuid, p_occurrence_id uuid) returns table (
  occurrence_id uuid, task_id uuid, title text, description text, priority text, notify boolean,
  due_date date, due_time time, status text, overdue boolean, assignees uuid[], item_id uuid, item_name text,
  started_at timestamptz, started_by uuid, completed_at timestamptz, completed_by uuid,
  created_by uuid, created_at timestamptz, updated_at timestamptz, version integer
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
      t.created_by, t.created_at, greatest(o.updated_at, t.updated_at), o.version
    from public.task_occurrences o
    join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
    where o.household_id = p_household_id and o.id = p_occurrence_id;
  if not found then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
end;
$$;

-- TSK003_History, newest first.
create function public.list_task_events(p_household_id uuid, p_occurrence_id uuid, p_limit integer default 50)
returns table (id bigint, actor_id uuid, kind text, detail jsonb, created_at timestamptz)
language plpgsql stable set search_path = '' as $$
begin
  if p_household_id is null or p_occurrence_id is null or p_limit is null or p_limit not between 1 and 50 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.task_occurrences o where o.household_id = p_household_id and o.id = p_occurrence_id) then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  return query
    select e.id, e.actor_id, e.kind, e.detail, e.created_at from public.task_events e
    where e.household_id = p_household_id and e.occurrence_id = p_occurrence_id
    order by e.id desc limit p_limit;
end;
$$;

revoke all on function
  zipmori_private.task_visible(uuid, uuid), zipmori_private.household_today(uuid),
  zipmori_private.task_overdue(uuid, text, date, time),
  zipmori_private.check_task_fields(uuid, text, text, text, boolean, date, time, uuid[]),
  zipmori_private.check_task_links(uuid, uuid[], uuid), zipmori_private.lock_task_occurrence(uuid, uuid),
  zipmori_private.unassign_removed_member()
  from public, anon, authenticated;
-- Row policies and the invoker reads evaluate these as the signed-in user.
grant execute on function zipmori_private.task_visible(uuid, uuid), zipmori_private.household_today(uuid),
  zipmori_private.task_overdue(uuid, text, date, time) to authenticated;
revoke all on function
  public.create_task(uuid, uuid, text, text, text, date, time, uuid[], uuid, boolean),
  public.update_task(uuid, uuid, uuid, integer, text, text, text, date, time, uuid[], uuid, boolean),
  public.change_task_status(uuid, uuid, uuid, text),
  public.delete_task(uuid, uuid, uuid, integer),
  public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer),
  public.get_task(uuid, uuid),
  public.list_task_events(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function
  public.create_task(uuid, uuid, text, text, text, date, time, uuid[], uuid, boolean),
  public.update_task(uuid, uuid, uuid, integer, text, text, text, date, time, uuid[], uuid, boolean),
  public.change_task_status(uuid, uuid, uuid, text),
  public.delete_task(uuid, uuid, uuid, integer),
  public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer),
  public.get_task(uuid, uuid),
  public.list_task_events(uuid, uuid, integer)
  to authenticated;
