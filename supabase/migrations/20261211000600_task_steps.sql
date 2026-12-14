-- S10: steps of a task (TSK-004, TC-012).
-- Steps belong to the occurrence, like its status and assignees (P-07): every occurrence keeps its
-- own step history, and recurrence (S11) copies the steps into the occurrences it creates. A step
-- without an assignee follows the parent's assignees (TSK004_Assignee default). Steps never
-- complete the parent: that needs every live step done and an explicit command (P-03).
-- A completed parent is frozen: reopen it before adding, changing, reordering or deleting steps.

create table public.task_steps (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  occurrence_id uuid not null,
  title text not null check (char_length(title) between 1 and 100),
  description text check (char_length(description) <= 1000),
  assignee_id uuid,
  position integer not null check (position > 0),
  completed_at timestamptz,
  completed_by uuid references auth.users(id) on delete set null,
  version integer not null default 1 check (version > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint task_steps_occurrence_same_household foreign key (household_id, occurrence_id)
    references public.task_occurrences (household_id, id),
  constraint task_steps_assignee_member foreign key (household_id, assignee_id)
    references public.household_memberships (household_id, user_id)
);
-- TSK004_Order: live steps are numbered 1..n without gaps.
create unique index task_steps_live_position on public.task_steps (occurrence_id, position) where deleted_at is null;

alter table public.task_steps enable row level security;
revoke all on public.task_steps from public, anon, authenticated;
grant select on public.task_steps to authenticated;
-- Steps follow the visibility of their occurrence (zipmori_private.task_visible).
create policy read_household_task_steps on public.task_steps for select to authenticated
  using (deleted_at is null and exists (
    select 1 from public.task_occurrences o where o.household_id = task_steps.household_id and o.id = task_steps.occurrence_id
  ));

alter table public.task_events drop constraint task_events_kind_check;
alter table public.task_events add constraint task_events_kind_check check (kind in (
  'CREATED', 'UPDATED', 'STARTED', 'COMPLETED', 'REOPENED', 'DELETED', 'UNASSIGNED',
  'STEP_ADDED', 'STEP_UPDATED', 'STEP_COMPLETED', 'STEP_REOPENED', 'STEP_DELETED', 'STEPS_REORDERED'
));

create function zipmori_private.check_step_fields(household uuid, step_title text, step_description text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if household is null or step_title is null or char_length(step_title) > 100 or char_length(step_description) > 1000 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
end;
$$;

-- Called under the household lock: a chosen assignee is an active member.
create function zipmori_private.check_step_assignee(household uuid, assignee uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if assignee is not null and not exists (
    select 1 from public.household_memberships m where m.household_id = household and m.user_id = assignee and m.removed_at is null
  ) then
    raise exception using errcode = '22023', message = 'ASSIGNEE_NOT_MEMBER';
  end if;
end;
$$;

-- The occurrence (locked through the visibility hook) and then the live step, for a change.
create function zipmori_private.lock_task_step(household uuid, step uuid) returns public.task_steps
language plpgsql set search_path = '' as $$
declare
  current_step public.task_steps%rowtype;
begin
  select s.* into current_step from public.task_steps s
    where s.household_id = household and s.id = step and s.deleted_at is null;
  if not found then
    raise exception using errcode = 'PT404', message = 'STEP_NOT_FOUND';
  end if;
  perform zipmori_private.lock_task_occurrence(household, current_step.occurrence_id);
  select s.* into current_step from public.task_steps s where s.id = step and s.deleted_at is null for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'STEP_NOT_FOUND';
  end if;
  return current_step;
end;
$$;

create function zipmori_private.require_open_parent(occurrence uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if exists (select 1 from public.task_occurrences o where o.id = occurrence and o.status = 'DONE') then
    raise exception using errcode = 'PT409', message = 'PARENT_DONE';
  end if;
end;
$$;

-- Renumbers the live steps in the given order. The detour above every live position keeps the
-- unique index satisfied row by row.
create function zipmori_private.renumber_steps(occurrence uuid, ordered uuid[]) returns void
language sql set search_path = '' as $$
  update public.task_steps s set position = s.position + 1000
    where s.occurrence_id = occurrence and s.deleted_at is null;
  update public.task_steps s set position = o.n, updated_at = now()
    from unnest(ordered) with ordinality as o(id, n)
    where s.id = o.id and s.occurrence_id = occurrence and s.deleted_at is null;
$$;

-- Live (total, done) steps of an occurrence; (0, 0) means progress N/A.
create function zipmori_private.step_progress(occurrence uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('step_count', count(*), 'done_step_count', count(s.completed_at))
  from public.task_steps s where s.occurrence_id = occurrence and s.deleted_at is null;
$$;

-- TSK004_BTN_AddStep: appended after the last live step.
create function public.add_task_step(
  p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_title text, p_description text, p_assignee uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  step_title text := zipmori_private.normalize_text(p_title);
  step_description text := zipmori_private.normalize_text(p_description);
  payload bytea;
  response jsonb;
  step uuid;
begin
  if p_occurrence_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  perform zipmori_private.check_step_fields(p_household_id, step_title, step_description);
  payload := extensions.digest(jsonb_build_array(p_household_id, p_occurrence_id, step_title, step_description, p_assignee)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'add_task_step', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);
  perform zipmori_private.require_open_parent(p_occurrence_id);
  if (select count(*) from public.task_steps s where s.occurrence_id = p_occurrence_id and s.deleted_at is null) >= 50 then
    raise exception using errcode = '22023', message = 'STEP_LIMIT';
  end if;
  perform zipmori_private.check_step_assignee(p_household_id, p_assignee);
  insert into public.task_steps (household_id, occurrence_id, title, description, assignee_id, position, created_by)
    values (p_household_id, p_occurrence_id, step_title, step_description, p_assignee,
      (select coalesce(max(s.position), 0) + 1 from public.task_steps s where s.occurrence_id = p_occurrence_id and s.deleted_at is null),
      actor)
    returning id into step;
  insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
    values (p_household_id, p_occurrence_id, actor, 'STEP_ADDED', jsonb_build_object('step_id', step, 'title', step_title));
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', p_occurrence_id, 'step_id', step, 'version', 1)
    || zipmori_private.step_progress(p_occurrence_id);
  insert into zipmori_private.commands values (actor, 'add_task_step', p_request_id, payload, response);
  return response;
end;
$$;

-- TSK004_BTN_EditStep / _Assign: name, description and assignee of an open step, by version.
create function public.update_task_step(
  p_request_id uuid, p_household_id uuid, p_step_id uuid, p_expected_version integer,
  p_title text, p_description text, p_assignee uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  step_title text := zipmori_private.normalize_text(p_title);
  step_description text := zipmori_private.normalize_text(p_description);
  payload bytea;
  response jsonb;
  current_step public.task_steps%rowtype;
  changed text[] := '{}';
begin
  if p_step_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  perform zipmori_private.check_step_fields(p_household_id, step_title, step_description);
  payload := extensions.digest(jsonb_build_array(p_household_id, p_step_id, p_expected_version, step_title,
    step_description, p_assignee)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'update_task_step', p_request_id, payload);
  if response is not null then return response; end if;

  current_step := zipmori_private.lock_task_step(p_household_id, p_step_id);
  if current_step.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'STEP_CHANGED';
  end if;
  perform zipmori_private.require_open_parent(current_step.occurrence_id);
  if current_step.completed_at is not null then
    raise exception using errcode = 'PT409', message = 'STEP_DONE';
  end if;
  perform zipmori_private.check_step_assignee(p_household_id, p_assignee);
  if current_step.title is distinct from step_title then changed := array_append(changed, 'title'); end if;
  if current_step.description is distinct from step_description then changed := array_append(changed, 'description'); end if;
  if current_step.assignee_id is distinct from p_assignee then changed := array_append(changed, 'assignee'); end if;
  update public.task_steps set title = step_title, description = step_description, assignee_id = p_assignee,
      version = version + 1, updated_at = now()
    where id = p_step_id;
  insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
    values (p_household_id, current_step.occurrence_id, actor, 'STEP_UPDATED',
      jsonb_build_object('step_id', p_step_id, 'title', step_title, 'fields', to_jsonb(changed)));
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', current_step.occurrence_id,
    'step_id', p_step_id, 'version', current_step.version + 1);
  insert into zipmori_private.commands values (actor, 'update_task_step', p_request_id, payload, response);
  return response;
end;
$$;

-- TSK004_BTN_CompleteStep, and its undo. Judged by the current state, like the parent's status, so
-- a second completion is refused. The first finished step starts a parent that was not started.
create function public.change_task_step(p_request_id uuid, p_household_id uuid, p_step_id uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_step public.task_steps%rowtype;
  parent public.task_occurrences%rowtype;
begin
  if p_household_id is null or p_step_id is null or p_action is null or p_action not in ('COMPLETE', 'REOPEN') then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_step_id, p_action)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'change_task_step', p_request_id, payload);
  if response is not null then return response; end if;

  current_step := zipmori_private.lock_task_step(p_household_id, p_step_id);
  perform zipmori_private.require_open_parent(current_step.occurrence_id);
  select o.* into parent from public.task_occurrences o where o.id = current_step.occurrence_id;
  if p_action = 'COMPLETE' then
    if current_step.completed_at is not null then
      raise exception using errcode = 'PT409', message = 'STEP_ALREADY_DONE';
    end if;
    update public.task_steps set completed_at = now(), completed_by = actor, version = version + 1, updated_at = now()
      where id = p_step_id;
    if parent.status = 'READY' then
      update public.task_occurrences set status = 'IN_PROGRESS', started_at = now(), started_by = actor,
          version = version + 1, updated_at = now()
        where id = parent.id;
      insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
        values (p_household_id, parent.id, actor, 'STARTED', jsonb_build_object('from', 'READY', 'to', 'IN_PROGRESS', 'step_id', p_step_id));
    end if;
  else
    if current_step.completed_at is null then
      raise exception using errcode = 'PT409', message = 'STEP_NOT_DONE';
    end if;
    update public.task_steps set completed_at = null, completed_by = null, version = version + 1, updated_at = now()
      where id = p_step_id;
  end if;
  insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
    values (p_household_id, parent.id, actor, case p_action when 'COMPLETE' then 'STEP_COMPLETED' else 'STEP_REOPENED' end,
      jsonb_build_object('step_id', p_step_id, 'title', current_step.title));
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', parent.id, 'step_id', p_step_id,
    'completed', p_action = 'COMPLETE', 'version', current_step.version + 1,
    'parent_status', case when p_action = 'COMPLETE' and parent.status = 'READY' then 'IN_PROGRESS' else parent.status end)
    || zipmori_private.step_progress(parent.id);
  insert into zipmori_private.commands values (actor, 'change_task_step', p_request_id, payload, response);
  return response;
end;
$$;

-- TSK004_BTN_DeleteStep: logical delete; the later steps move up.
create function public.delete_task_step(p_request_id uuid, p_household_id uuid, p_step_id uuid, p_expected_version integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_step public.task_steps%rowtype;
begin
  if p_household_id is null or p_step_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_step_id, p_expected_version)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'delete_task_step', p_request_id, payload);
  if response is not null then return response; end if;

  current_step := zipmori_private.lock_task_step(p_household_id, p_step_id);
  if current_step.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'STEP_CHANGED';
  end if;
  perform zipmori_private.require_open_parent(current_step.occurrence_id);
  update public.task_steps set deleted_at = now(), version = version + 1, updated_at = now() where id = p_step_id;
  perform zipmori_private.renumber_steps(current_step.occurrence_id, (
    select coalesce(array_agg(s.id order by s.position), '{}') from public.task_steps s
    where s.occurrence_id = current_step.occurrence_id and s.deleted_at is null
  ));
  insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
    values (p_household_id, current_step.occurrence_id, actor, 'STEP_DELETED',
      jsonb_build_object('step_id', p_step_id, 'title', current_step.title));
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', current_step.occurrence_id,
    'step_id', p_step_id, 'deleted', true) || zipmori_private.step_progress(current_step.occurrence_id);
  insert into zipmori_private.commands values (actor, 'delete_task_step', p_request_id, payload, response);
  return response;
end;
$$;

-- TSK004_BTN_Reorder: the whole order as read. A list that no longer matches the live steps (one
-- was added or deleted meanwhile) is an order conflict.
create function public.reorder_task_steps(p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_step_ids uuid[])
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
begin
  if p_household_id is null or p_occurrence_id is null or p_step_ids is null or array_position(p_step_ids, null) is not null
    or cardinality(p_step_ids) <> (select count(distinct s) from unnest(p_step_ids) s) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_occurrence_id, p_step_ids)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'reorder_task_steps', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);
  perform zipmori_private.require_open_parent(p_occurrence_id);
  if (select coalesce(array_agg(s.id order by s.id), '{}') from public.task_steps s
      where s.occurrence_id = p_occurrence_id and s.deleted_at is null)
    is distinct from (select coalesce(array_agg(s order by s), '{}') from unnest(p_step_ids) s) then
    raise exception using errcode = 'PT409', message = 'STEPS_CHANGED';
  end if;
  perform zipmori_private.renumber_steps(p_occurrence_id, p_step_ids);
  insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
    values (p_household_id, p_occurrence_id, actor, 'STEPS_REORDERED', jsonb_build_object('step_ids', to_jsonb(p_step_ids)));
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', p_occurrence_id, 'step_ids', to_jsonb(p_step_ids));
  insert into zipmori_private.commands values (actor, 'reorder_task_steps', p_request_id, payload, response);
  return response;
end;
$$;

-- TSK004 list, in order.
create function public.list_task_steps(p_household_id uuid, p_occurrence_id uuid) returns table (
  id uuid, title text, description text, assignee_id uuid, step_position integer,
  completed_at timestamptz, completed_by uuid, version integer
)
language plpgsql stable set search_path = '' as $$
begin
  if p_household_id is null or p_occurrence_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.task_occurrences o where o.household_id = p_household_id and o.id = p_occurrence_id) then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  return query
    select s.id, s.title, s.description, s.assignee_id, s.position, s.completed_at, s.completed_by, s.version
    from public.task_steps s
    where s.household_id = p_household_id and s.occurrence_id = p_occurrence_id
    order by s.position;
end;
$$;

create or replace function public.change_task_status(p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_action text)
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
    if current_occurrence.status = 'DONE' then raise exception using errcode = 'PT409', message = 'ALREADY_DONE'; end if;
    -- P-03: every live step is done first; steps never complete the parent by themselves.
    if exists (select 1 from public.task_steps s
        where s.occurrence_id = p_occurrence_id and s.deleted_at is null and s.completed_at is null) then
      raise exception using errcode = 'PT409', message = 'STEPS_REMAINING';
    end if;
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

create or replace function zipmori_private.unassign_removed_member() returns trigger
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
    -- Open steps of theirs fall back to the parent's assignees; finished steps keep the record.
    with released as (
      update public.task_steps s set assignee_id = null, version = s.version + 1, updated_at = now()
        where s.household_id = new.household_id and s.assignee_id = new.user_id
          and s.completed_at is null and s.deleted_at is null
        returning s.household_id, s.occurrence_id, s.id
    )
    insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
      select r.household_id, r.occurrence_id, auth.uid(), 'UNASSIGNED',
        jsonb_build_object('user_id', new.user_id, 'reason', 'MEMBER_REMOVED', 'step_id', r.id)
      from released r;
  end if;
  return new;
end;
$$;

-- TSK-001 and TSK-003 now carry step progress (TSK003_Progress); the arguments are unchanged.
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
  step_count integer, done_step_count integer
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
        (select count(s.completed_at)::integer from public.task_steps s where s.occurrence_id = o.id and s.deleted_at is null) as done_step_count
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
      m.item_id, m.version, m.updated_at, (select count(*)::integer from matches), m.step_count, m.done_step_count
    from matches m
    where p_after_id is null or (m.sort_date, m.sort_time, m.occurrence_id) > (p_after_due_date, p_after_due_time, p_after_id)
    order by m.sort_date, m.sort_time, m.occurrence_id
    limit p_limit;
end;
$$;

create function public.get_task(p_household_id uuid, p_occurrence_id uuid) returns table (
  occurrence_id uuid, task_id uuid, title text, description text, priority text, notify boolean,
  due_date date, due_time time, status text, overdue boolean, assignees uuid[], item_id uuid, item_name text,
  started_at timestamptz, started_by uuid, completed_at timestamptz, completed_by uuid,
  created_by uuid, created_at timestamptz, updated_at timestamptz, version integer,
  step_count integer, done_step_count integer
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
        (select count(s.completed_at)::integer from public.task_steps s where s.occurrence_id = o.id and s.deleted_at is null)
    from public.task_occurrences o
    join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
    where o.household_id = p_household_id and o.id = p_occurrence_id;
  if not found then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
end;
$$;

revoke all on function
  zipmori_private.check_step_fields(uuid, text, text), zipmori_private.check_step_assignee(uuid, uuid),
  zipmori_private.lock_task_step(uuid, uuid), zipmori_private.require_open_parent(uuid),
  zipmori_private.renumber_steps(uuid, uuid[]), zipmori_private.step_progress(uuid)
  from public, anon, authenticated;
revoke all on function
  public.add_task_step(uuid, uuid, uuid, text, text, uuid),
  public.update_task_step(uuid, uuid, uuid, integer, text, text, uuid),
  public.change_task_step(uuid, uuid, uuid, text),
  public.delete_task_step(uuid, uuid, uuid, integer),
  public.reorder_task_steps(uuid, uuid, uuid, uuid[]),
  public.list_task_steps(uuid, uuid),
  public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer),
  public.get_task(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.add_task_step(uuid, uuid, uuid, text, text, uuid),
  public.update_task_step(uuid, uuid, uuid, integer, text, text, uuid),
  public.change_task_step(uuid, uuid, uuid, text),
  public.delete_task_step(uuid, uuid, uuid, integer),
  public.reorder_task_steps(uuid, uuid, uuid, uuid[]),
  public.list_task_steps(uuid, uuid),
  public.list_tasks(uuid, text, text, text, uuid, text, date, time, uuid, integer),
  public.get_task(uuid, uuid)
  to authenticated;
