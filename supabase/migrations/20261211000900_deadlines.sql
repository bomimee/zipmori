-- S13: expiry dates with visibility (EXP-001~003, TC-015/016; P-02, P-05, D-07, D-09~D-12).
-- A deadline (만료일) is HOUSEHOLD (every active member reads and edits, P-02), PRIVATE (its owner only)
-- or SELECTED (its owner and chosen active members, who only read; D-11). Admins get no exception.
-- One rule decides who may read a deadline: zipmori_private.deadline_readable(household, deadline, reader).
-- It ignores deletion, so the prep tasks of a deleted deadline never become public (D-10). Prep tasks
-- link to a deadline and inherit that rule through zipmori_private.task_visible, the single task hook
-- (S09). Assignees of a deadline, its tasks and their steps must be readers; narrowing the ACL takes the
-- others off open tasks (D-11). Renewal takes an explicit later date (D-09) and keeps every past round.
-- Reminders reuse the S12 outbox; a sensitive deadline reaches the worker without its title (D-12).

create table public.deadlines (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  category text not null check (category in ('INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER')),
  title text not null check (char_length(title) between 1 and 100),
  expires_on date not null,
  -- EXP002_TargetMember: who it is about. A label only: it grants no access.
  target_member_id uuid,
  assignee_id uuid,
  -- EXP002_Repeat: the usual renewal period, offered as the next date on renewal (D-09: the date is still entered).
  repeat_value integer check (repeat_value between 1 and 999),
  repeat_unit text check (repeat_unit in ('MONTH', 'YEAR')),
  reminders integer[] not null default '{0,7,30}',
  description text check (char_length(description) <= 1000),
  visibility text not null default 'HOUSEHOLD' check (visibility in ('HOUSEHOLD', 'PRIVATE', 'SELECTED')),
  -- The creator; the only one who changes the ACL, and the only editor of a sensitive deadline (D-11).
  owner_id uuid references auth.users(id) on delete set null,
  round integer not null default 1 check (round > 0),
  schedule_version integer not null default 1 check (schedule_version > 0),
  version integer not null default 1 check (version > 0),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint deadlines_household_scope unique (household_id, id),
  constraint deadlines_target_member foreign key (household_id, target_member_id)
    references public.household_memberships (household_id, user_id),
  constraint deadlines_assignee_member foreign key (household_id, assignee_id)
    references public.household_memberships (household_id, user_id),
  constraint deadlines_repeat_pair check ((repeat_value is null) = (repeat_unit is null)),
  constraint deadlines_reminders_shape check (cardinality(reminders) <= 5 and array_position(reminders, null) is null
    and 0 <= all(reminders) and 30 >= all(reminders))
);
create index deadlines_by_expiry on public.deadlines (household_id, expires_on, id) where deleted_at is null;

-- SELECTED readers besides the owner.
create table public.deadline_members (
  household_id uuid not null,
  deadline_id uuid not null,
  user_id uuid not null,
  added_by uuid references auth.users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (deadline_id, user_id),
  constraint deadline_members_deadline_same_household foreign key (household_id, deadline_id)
    references public.deadlines (household_id, id),
  constraint deadline_members_member foreign key (household_id, user_id)
    references public.household_memberships (household_id, user_id)
);
create index deadline_members_by_user on public.deadline_members (household_id, user_id);

-- EXP003_History: one row per renewed round (TC-016).
create table public.deadline_renewals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  deadline_id uuid not null,
  round integer not null check (round > 0),
  previous_expires_on date not null,
  expires_on date not null,
  renewed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint deadline_renewals_same_household foreign key (household_id, deadline_id)
    references public.deadlines (household_id, id),
  constraint deadline_renewals_one_per_round unique (deadline_id, round),
  constraint deadline_renewals_later check (expires_on > previous_expires_on)
);

-- EXP003_BTN_CreateTask: a prep task keeps its deadline for good (no unlink, D-10).
alter table public.tasks add column deadline_id uuid;
alter table public.tasks add constraint tasks_deadline_same_household foreign key (household_id, deadline_id)
  references public.deadlines (household_id, id);
create index tasks_by_deadline on public.tasks (deadline_id) where deadline_id is not null;

alter table zipmori_private.reminders drop constraint reminders_subject_type_check;
alter table zipmori_private.reminders add constraint reminders_subject_type_check check (subject_type in ('CONSUMABLE', 'DEADLINE'));

-- The one ACL rule (P-05, D-11) for any reader. Deletion does not widen it (D-10).
create function zipmori_private.deadline_readable(household uuid, deadline uuid, reader uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.deadlines d
    join public.household_memberships m on m.household_id = d.household_id and m.user_id = reader and m.removed_at is null
    where d.household_id = household and d.id = deadline
      and (d.visibility = 'HOUSEHOLD' or d.owner_id = reader
        or (d.visibility = 'SELECTED' and exists (
          select 1 from public.deadline_members x where x.deadline_id = d.id and x.user_id = reader))));
$$;

-- The caller's view of a live deadline: every policy, read and command goes through here.
create function zipmori_private.deadline_visible(household uuid, deadline uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.deadlines d where d.household_id = household and d.id = deadline and d.deleted_at is null)
    and zipmori_private.deadline_readable(household, deadline, auth.uid());
$$;

-- Tasks narrow to the readers of their deadline; the rest of the S09 rule is unchanged.
create or replace function zipmori_private.task_visible(household uuid, task uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select zipmori_private.household_role(household) is not null
    and exists (select 1 from public.tasks t where t.household_id = household and t.id = task and t.deleted_at is null
      and (t.deadline_id is null or zipmori_private.deadline_readable(household, t.deadline_id, auth.uid())));
$$;

alter table public.deadlines enable row level security;
alter table public.deadline_members enable row level security;
alter table public.deadline_renewals enable row level security;
revoke all on public.deadlines, public.deadline_members, public.deadline_renewals from public, anon, authenticated;
grant select on public.deadlines, public.deadline_members, public.deadline_renewals to authenticated;
create policy read_visible_deadlines on public.deadlines for select to authenticated
  using (deleted_at is null and zipmori_private.deadline_visible(household_id, id));
create policy read_visible_deadline_members on public.deadline_members for select to authenticated
  using (zipmori_private.deadline_visible(household_id, deadline_id));
create policy read_visible_deadline_renewals on public.deadline_renewals for select to authenticated
  using (zipmori_private.deadline_visible(household_id, deadline_id));

-- D-07: due soon within 30 days.
create function zipmori_private.deadline_status(expires date, today date) returns text
language sql immutable set search_path = '' as $$
  select case when expires < today then 'EXPIRED' when expires <= today + 30 then 'DUE_SOON' else 'NORMAL' end;
$$;

create function zipmori_private.check_deadline_fields(
  household uuid, deadline_category text, deadline_title text, expires date, repeat_count integer, repeat_kind text,
  offsets integer[], memo text, deadline_visibility text, selected uuid[]
) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if household is null or deadline_category is null
    or deadline_category not in ('INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER')
    or deadline_title is null or char_length(deadline_title) > 100 or expires is null
    or (repeat_count is null) <> (repeat_kind is null) or repeat_count not between 1 and 999 or repeat_kind not in ('MONTH', 'YEAR')
    or offsets is null or cardinality(offsets) > 5 or exists (select 1 from unnest(offsets) d where d not between 0 and 30)
    or char_length(memo) > 1000
    or deadline_visibility is null or deadline_visibility not in ('HOUSEHOLD', 'PRIVATE', 'SELECTED')
    or selected is null or cardinality(selected) > 20
    or (deadline_visibility = 'SELECTED') <> (cardinality(selected) > 0) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
end;
$$;

-- Under the household lock: people are active members, and the assignee can read under the new ACL (D-10).
create function zipmori_private.check_deadline_links(
  household uuid, owner uuid, target uuid, assignee uuid, deadline_visibility text, selected uuid[]
) returns void
language plpgsql stable set search_path = '' as $$
begin
  if target is not null and not exists (select 1 from public.household_memberships m
      where m.household_id = household and m.user_id = target and m.removed_at is null) then
    raise exception using errcode = '22023', message = 'TARGET_NOT_MEMBER';
  end if;
  if (select count(*) from public.household_memberships m
      where m.household_id = household and m.user_id = any(selected) and m.removed_at is null) <> cardinality(selected) then
    raise exception using errcode = '22023', message = 'SELECTED_NOT_MEMBER';
  end if;
  if assignee is not null then
    if not exists (select 1 from public.household_memberships m
        where m.household_id = household and m.user_id = assignee and m.removed_at is null) then
      raise exception using errcode = '22023', message = 'ASSIGNEE_NOT_MEMBER';
    end if;
    if not (deadline_visibility = 'HOUSEHOLD' or assignee = owner
        or (deadline_visibility = 'SELECTED' and assignee = any(selected))) then
      raise exception using errcode = '22023', message = 'ASSIGNEE_NOT_ALLOWED';
    end if;
  end if;
end;
$$;

-- A live deadline the caller can read, locked for a change; anything else is NOT_FOUND (no existence leak).
create function zipmori_private.lock_deadline(household uuid, deadline uuid) returns public.deadlines
language plpgsql set search_path = '' as $$
declare current_deadline public.deadlines%rowtype;
begin
  select * into current_deadline from public.deadlines d
    where d.household_id = household and d.id = deadline and d.deleted_at is null
      and zipmori_private.deadline_visible(household, deadline)
    for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  return current_deadline;
end;
$$;

-- D-11: shared deadlines are edited by any member (P-02); sensitive ones by their owner only.
create function zipmori_private.require_deadline_editor(current_deadline public.deadlines, actor uuid) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if current_deadline.visibility <> 'HOUSEHOLD' and current_deadline.owner_id is distinct from actor then
    raise exception using errcode = '42501', message = 'NOT_OWNER';
  end if;
end;
$$;

-- Who is reminded: the assignee while a reader, otherwise the owner while a member, otherwise nobody.
create function zipmori_private.deadline_reminder_to(household uuid, deadline uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select case
    when d.assignee_id is not null and zipmori_private.deadline_readable(household, deadline, d.assignee_id) then d.assignee_id
    when d.owner_id is not null and zipmori_private.deadline_readable(household, deadline, d.owner_id) then d.owner_id
  end
  from public.deadlines d where d.household_id = household and d.id = deadline;
$$;

-- D-11: after the ACL narrows, people who can no longer read leave the open occurrences and steps of its tasks.
create function zipmori_private.prune_deadline_tasks(household uuid, deadline uuid, actor uuid) returns integer
language plpgsql set search_path = '' as $$
declare
  dropped_count integer;
  released_count integer;
begin
  with dropped as (
    delete from public.task_assignees a
      using public.task_occurrences o, public.tasks t
      where a.household_id = household and o.household_id = a.household_id and o.id = a.occurrence_id
        and o.status <> 'DONE' and o.deleted_at is null
        and t.household_id = o.household_id and t.id = o.task_id and t.deadline_id = deadline
        and not zipmori_private.deadline_readable(household, deadline, a.user_id)
      returning a.occurrence_id, a.user_id
  ), bumped as (
    update public.task_occurrences o set version = o.version + 1, updated_at = now()
      where o.id in (select d.occurrence_id from dropped d)
      returning o.id
  ), logged as (
    insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
      select household, d.occurrence_id, actor, 'UNASSIGNED',
        jsonb_build_object('user_id', d.user_id, 'reason', 'ACCESS_REVOKED')
      from dropped d
      returning 1
  )
  select count(*)::integer into dropped_count from logged;
  -- Open steps of theirs fall back to the parent's assignees, as when a member leaves (S10).
  with doomed as (
    select s.id, s.occurrence_id, s.assignee_id from public.task_steps s
      join public.task_occurrences o on o.household_id = s.household_id and o.id = s.occurrence_id and o.deleted_at is null
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id and t.deadline_id = deadline
      where s.household_id = household and s.assignee_id is not null and s.completed_at is null and s.deleted_at is null
        and not zipmori_private.deadline_readable(household, deadline, s.assignee_id)
  ), released as (
    update public.task_steps s set assignee_id = null, version = s.version + 1, updated_at = now()
      from doomed x where s.id = x.id
      returning s.id
  ), logged as (
    insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
      select household, x.occurrence_id, actor, 'UNASSIGNED',
        jsonb_build_object('user_id', x.assignee_id, 'reason', 'ACCESS_REVOKED', 'step_id', x.id)
      from doomed x
      returning 1
  )
  select count(*)::integer into released_count from logged;
  return dropped_count + released_count;
end;
$$;

-- EXP002_BTN_Save (create). A past date is kept and shown as expired; past reminders are never booked (TC-015).
create function public.create_deadline(
  p_request_id uuid, p_household_id uuid, p_category text, p_title text, p_expires_on date, p_target_id uuid,
  p_assignee_id uuid, p_repeat_value integer, p_repeat_unit text, p_reminders integer[], p_description text,
  p_visibility text, p_members uuid[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  deadline_title text := zipmori_private.normalize_text(p_title);
  memo text := zipmori_private.normalize_text(p_description);
  offsets integer[] := case when p_reminders is null then '{0,7,30}'::integer[] else zipmori_private.reminder_offsets(p_reminders) end;
  -- The creator is the owner and always reads: listing them adds nothing.
  selected uuid[] := case when p_members is null then '{}'::uuid[] when array_position(p_members, null) is not null then null
    else (select coalesce(array_agg(distinct s order by s), '{}') from unnest(p_members) s where s <> actor) end;
  deadline uuid;
  scheduled integer;
  payload bytea;
  response jsonb;
begin
  perform zipmori_private.check_deadline_fields(p_household_id, p_category, deadline_title, p_expires_on, p_repeat_value,
    p_repeat_unit, offsets, memo, p_visibility, selected);
  payload := extensions.digest(jsonb_build_array(p_household_id, p_category, deadline_title, p_expires_on, p_target_id,
    p_assignee_id, p_repeat_value, p_repeat_unit, offsets, memo, p_visibility, selected)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'create_deadline', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.check_deadline_links(p_household_id, actor, p_target_id, p_assignee_id, p_visibility, selected);
  insert into public.deadlines (household_id, category, title, expires_on, target_member_id, assignee_id, repeat_value,
      repeat_unit, reminders, description, visibility, owner_id, updated_by)
    values (p_household_id, p_category, deadline_title, p_expires_on, p_target_id, p_assignee_id, p_repeat_value,
      p_repeat_unit, offsets, memo, p_visibility, actor, actor)
    returning id into deadline;
  insert into public.deadline_members (household_id, deadline_id, user_id, added_by)
    select p_household_id, deadline, s, actor from unnest(selected) s;
  scheduled := zipmori_private.schedule_reminders(p_household_id, 'DEADLINE', deadline, 1, p_expires_on, offsets);
  response := jsonb_build_object('household_id', p_household_id, 'deadline_id', deadline, 'version', 1, 'round', 1,
    'status', zipmori_private.deadline_status(p_expires_on, zipmori_private.household_today(p_household_id)),
    'reminders_scheduled', scheduled);
  insert into zipmori_private.commands values (actor, 'create_deadline', p_request_id, payload, response);
  return response;
end;
$$;

-- EXP-002 EDIT with the version read. Only the owner changes the ACL; narrowing it prunes the prep tasks.
create function public.update_deadline(
  p_request_id uuid, p_household_id uuid, p_deadline_id uuid, p_expected_version integer, p_category text, p_title text,
  p_expires_on date, p_target_id uuid, p_assignee_id uuid, p_repeat_value integer, p_repeat_unit text, p_reminders integer[],
  p_description text, p_visibility text, p_members uuid[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  deadline_title text := zipmori_private.normalize_text(p_title);
  memo text := zipmori_private.normalize_text(p_description);
  offsets integer[] := case when p_reminders is null then '{0,7,30}'::integer[] else zipmori_private.reminder_offsets(p_reminders) end;
  -- The owner always reads; listing them is allowed and dropped once the owner is known.
  selected uuid[] := case when p_members is null then '{}'::uuid[] when array_position(p_members, null) is not null then null
    else (select coalesce(array_agg(distinct s order by s), '{}') from unnest(p_members) s) end;
  current_deadline public.deadlines%rowtype;
  current_members uuid[];
  acl_changed boolean;
  rescheduled boolean;
  pruned integer := 0;
  payload bytea;
  response jsonb;
begin
  if p_deadline_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  perform zipmori_private.check_deadline_fields(p_household_id, p_category, deadline_title, p_expires_on, p_repeat_value,
    p_repeat_unit, offsets, memo, p_visibility, selected);
  payload := extensions.digest(jsonb_build_array(p_household_id, p_deadline_id, p_expected_version, p_category, deadline_title,
    p_expires_on, p_target_id, p_assignee_id, p_repeat_value, p_repeat_unit, offsets, memo, p_visibility, selected)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'update_deadline', p_request_id, payload);
  if response is not null then return response; end if;

  current_deadline := zipmori_private.lock_deadline(p_household_id, p_deadline_id);
  if current_deadline.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'DEADLINE_CHANGED';
  end if;
  perform zipmori_private.require_deadline_editor(current_deadline, actor);
  selected := array_remove(selected, current_deadline.owner_id);
  if p_visibility = 'SELECTED' and cardinality(selected) = 0 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  current_members := (select coalesce(array_agg(x.user_id order by x.user_id), '{}') from public.deadline_members x
    where x.deadline_id = p_deadline_id);
  acl_changed := current_deadline.visibility <> p_visibility or current_members <> selected;
  if acl_changed and current_deadline.owner_id is distinct from actor then
    raise exception using errcode = '42501', message = 'NOT_OWNER';
  end if;
  perform zipmori_private.check_deadline_links(p_household_id, current_deadline.owner_id, p_target_id, p_assignee_id,
    p_visibility, selected);
  rescheduled := current_deadline.expires_on <> p_expires_on or current_deadline.reminders <> offsets;
  update public.deadlines set category = p_category, title = deadline_title, expires_on = p_expires_on,
      target_member_id = p_target_id, assignee_id = p_assignee_id, repeat_value = p_repeat_value, repeat_unit = p_repeat_unit,
      reminders = offsets, description = memo, visibility = p_visibility,
      schedule_version = schedule_version + case when rescheduled then 1 else 0 end,
      version = version + 1, updated_by = actor, updated_at = now()
    where id = p_deadline_id;
  if acl_changed then
    delete from public.deadline_members x where x.deadline_id = p_deadline_id;
    insert into public.deadline_members (household_id, deadline_id, user_id, added_by)
      select p_household_id, p_deadline_id, s, actor from unnest(selected) s;
    pruned := zipmori_private.prune_deadline_tasks(p_household_id, p_deadline_id, actor);
  end if;
  if rescheduled then
    perform zipmori_private.schedule_reminders(p_household_id, 'DEADLINE', p_deadline_id, current_deadline.schedule_version + 1,
      p_expires_on, offsets);
  end if;
  response := jsonb_build_object('household_id', p_household_id, 'deadline_id', p_deadline_id,
    'version', current_deadline.version + 1, 'rescheduled', rescheduled, 'tasks_unassigned', pruned);
  insert into zipmori_private.commands values (actor, 'update_deadline', p_request_id, payload, response);
  return response;
end;
$$;

-- EXP003_BTN_Renew (TC-016): a later date entered by hand, for the round shown. History and the new
-- reminders are saved together; a second renewal of the same round is told apart.
create function public.renew_deadline(
  p_request_id uuid, p_household_id uuid, p_deadline_id uuid, p_expected_round integer, p_expires_on date
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  current_deadline public.deadlines%rowtype;
  renewal uuid;
  scheduled integer;
  payload bytea;
  response jsonb;
begin
  if p_household_id is null or p_deadline_id is null or p_expected_round is null or p_expected_round < 1 or p_expires_on is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_deadline_id, p_expected_round, p_expires_on)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'renew_deadline', p_request_id, payload);
  if response is not null then return response; end if;

  current_deadline := zipmori_private.lock_deadline(p_household_id, p_deadline_id);
  perform zipmori_private.require_deadline_editor(current_deadline, actor);
  if current_deadline.round <> p_expected_round then
    if exists (select 1 from public.deadline_renewals r where r.deadline_id = p_deadline_id and r.round = p_expected_round) then
      raise exception using errcode = 'PT409', message = 'ALREADY_RENEWED';
    end if;
    raise exception using errcode = 'PT409', message = 'DEADLINE_CHANGED';
  end if;
  if p_expires_on <= current_deadline.expires_on then
    raise exception using errcode = '22023', message = 'NOT_AFTER_CURRENT';
  end if;
  insert into public.deadline_renewals (household_id, deadline_id, round, previous_expires_on, expires_on, renewed_by)
    values (p_household_id, p_deadline_id, current_deadline.round, current_deadline.expires_on, p_expires_on, actor)
    returning id into renewal;
  update public.deadlines set expires_on = p_expires_on, round = round + 1, schedule_version = schedule_version + 1,
      version = version + 1, updated_by = actor, updated_at = now()
    where id = p_deadline_id;
  scheduled := zipmori_private.schedule_reminders(p_household_id, 'DEADLINE', p_deadline_id,
    current_deadline.schedule_version + 1, p_expires_on, current_deadline.reminders);
  response := jsonb_build_object('household_id', p_household_id, 'deadline_id', p_deadline_id, 'renewal_id', renewal,
    'round', current_deadline.round + 1, 'version', current_deadline.version + 1, 'expires_on', p_expires_on,
    'status', zipmori_private.deadline_status(p_expires_on, zipmori_private.household_today(p_household_id)),
    'reminders_scheduled', scheduled);
  insert into zipmori_private.commands values (actor, 'renew_deadline', p_request_id, payload, response);
  return response;
end;
$$;

-- EXP002_BTN_Delete / EXP003_BTN_Delete: logical delete. Its prep tasks stay, still behind its ACL (D-10).
create function public.delete_deadline(
  p_request_id uuid, p_household_id uuid, p_deadline_id uuid, p_expected_version integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  current_deadline public.deadlines%rowtype;
  cancelled integer;
  payload bytea;
  response jsonb;
begin
  if p_household_id is null or p_deadline_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_deadline_id, p_expected_version)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'delete_deadline', p_request_id, payload);
  if response is not null then return response; end if;

  current_deadline := zipmori_private.lock_deadline(p_household_id, p_deadline_id);
  if current_deadline.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'DEADLINE_CHANGED';
  end if;
  perform zipmori_private.require_deadline_editor(current_deadline, actor);
  update public.deadlines set deleted_at = now(), schedule_version = schedule_version + 1, version = version + 1,
      updated_by = actor, updated_at = now()
    where id = p_deadline_id;
  cancelled := zipmori_private.cancel_reminders('DEADLINE', p_deadline_id, current_deadline.schedule_version + 1);
  response := jsonb_build_object('household_id', p_household_id, 'deadline_id', p_deadline_id,
    'version', current_deadline.version + 1, 'deleted', true, 'reminders_cancelled', cancelled);
  insert into zipmori_private.commands values (actor, 'delete_deadline', p_request_id, payload, response);
  return response;
end;
$$;

-- EXP003_BTN_CreateTask: TSK-002 with DeadlineId. Any reader may prepare; every assignee must be a reader.
-- The task is made by create_task (its own receipt under a derived request id) and linked in the same transaction.
create function public.create_deadline_task(
  p_request_id uuid, p_household_id uuid, p_deadline_id uuid, p_title text, p_description text, p_priority text,
  p_due_date date, p_due_time time, p_assignees uuid[], p_notify boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  created jsonb;
begin
  if p_household_id is null or p_deadline_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_deadline_id, p_title, p_description, p_priority, p_due_date,
    p_due_time, p_assignees, p_notify)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'create_deadline_task', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.lock_deadline(p_household_id, p_deadline_id);
  created := public.create_task(md5(p_request_id::text || ':deadline-task')::uuid, p_household_id, p_title, p_description,
    p_priority, p_due_date, p_due_time, p_assignees, null, p_notify);
  update public.tasks set deadline_id = p_deadline_id where id = (created->>'task_id')::uuid;
  if exists (select 1 from public.task_assignees a where a.occurrence_id = (created->>'occurrence_id')::uuid
      and not zipmori_private.deadline_readable(p_household_id, p_deadline_id, a.user_id)) then
    raise exception using errcode = '22023', message = 'ASSIGNEE_NOT_ALLOWED';
  end if;
  response := created || jsonb_build_object('deadline_id', p_deadline_id);
  insert into zipmori_private.commands values (actor, 'create_deadline_task', p_request_id, payload, response);
  return response;
end;
$$;

-- The guards on prep tasks: assignees and step assignees are readers; prep tasks do not repeat
-- (the deadline repeats by renewal).
create function zipmori_private.check_deadline_task_assignee() returns trigger
language plpgsql security definer set search_path = '' as $$
declare deadline uuid;
begin
  select t.deadline_id into deadline from public.task_occurrences o
    join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
    where o.household_id = new.household_id and o.id = new.occurrence_id;
  if deadline is not null and not zipmori_private.deadline_readable(new.household_id, deadline, new.user_id) then
    raise exception using errcode = '22023', message = 'ASSIGNEE_NOT_ALLOWED';
  end if;
  return new;
end;
$$;
create trigger check_deadline_task_assignee before insert or update on public.task_assignees
  for each row execute function zipmori_private.check_deadline_task_assignee();

create function zipmori_private.check_deadline_step_assignee() returns trigger
language plpgsql security definer set search_path = '' as $$
declare deadline uuid;
begin
  if new.assignee_id is null then return new; end if;
  select t.deadline_id into deadline from public.task_occurrences o
    join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
    where o.household_id = new.household_id and o.id = new.occurrence_id;
  if deadline is not null and not zipmori_private.deadline_readable(new.household_id, deadline, new.assignee_id) then
    raise exception using errcode = '22023', message = 'ASSIGNEE_NOT_ALLOWED';
  end if;
  return new;
end;
$$;
create trigger check_deadline_step_assignee before insert or update of assignee_id on public.task_steps
  for each row execute function zipmori_private.check_deadline_step_assignee();

create function zipmori_private.refuse_deadline_task_repeat() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.tasks t where t.household_id = new.household_id and t.id = new.task_id and t.deadline_id is not null) then
    raise exception using errcode = '22023', message = 'DEADLINE_TASK_NO_REPEAT';
  end if;
  return new;
end;
$$;
create trigger refuse_deadline_task_repeat before insert on public.task_rules
  for each row execute function zipmori_private.refuse_deadline_task_repeat();

-- D-08: a removed member stops being an assignee and a selected reader at once (no access kept for a return).
create function zipmori_private.release_removed_deadline_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    with revoked as (
      delete from public.deadline_members x where x.household_id = new.household_id and x.user_id = new.user_id
        returning x.deadline_id
    )
    update public.deadlines d
      set assignee_id = nullif(d.assignee_id, new.user_id), version = d.version + 1, updated_at = now()
      where d.household_id = new.household_id and d.deleted_at is null
        and (d.assignee_id = new.user_id or d.id in (select r.deadline_id from revoked r));
  end if;
  return new;
end;
$$;
create trigger release_removed_deadline_member after update of removed_at on public.household_memberships
  for each row execute function zipmori_private.release_removed_deadline_member();

-- EXP-001: the deadlines the caller can read (PRIVATE/SELECTED only for their readers), soonest first or by name.
-- `sort_key` is the cursor; `due_count` counts every readable deadline due soon or expired.
create function public.list_deadlines(
  p_household_id uuid, p_category text default 'ALL', p_status text default 'ALL', p_target_id uuid default null,
  p_query text default null, p_sort text default 'DUE', p_after_key text default null, p_after_id uuid default null,
  p_limit integer default 50
) returns table (
  deadline_id uuid, category text, title text, expires_on date, status text, days_left integer, target_member_id uuid,
  assignee_id uuid, visibility text, owner_id uuid, can_edit boolean, reminder_to uuid, round integer, version integer,
  updated_at timestamptz, sort_key text, total_count integer, due_count integer
)
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  search text := lower(zipmori_private.normalize_text(p_query));
  today date := zipmori_private.household_today(p_household_id);
begin
  if p_household_id is null or p_limit is null or p_limit not between 1 and 50 or char_length(search) > 100
    or p_category is null or p_category not in ('ALL', 'INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER')
    or p_status is null or p_status not in ('ALL', 'NORMAL', 'DUE_SOON', 'EXPIRED')
    or p_sort is null or p_sort not in ('DUE', 'NAME')
    or (p_after_id is null) <> (p_after_key is null) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    with base as (
      select d.id as row_id, d.category as row_category, d.title as row_title, d.description as row_memo,
        d.expires_on as row_expires, zipmori_private.deadline_status(d.expires_on, today) as row_status,
        d.target_member_id as row_target, d.assignee_id as row_assignee, d.visibility as row_visibility, d.owner_id as row_owner,
        d.round as row_round, d.version as row_version, d.updated_at as row_updated,
        case when p_sort = 'DUE' then d.expires_on::text else lower(d.title) end as row_key
      from public.deadlines d
      where d.household_id = p_household_id and d.deleted_at is null
        and zipmori_private.deadline_readable(p_household_id, d.id, actor)
    ), matches as (
      select b.* from base b
      where (p_category = 'ALL' or b.row_category = p_category)
        and (p_status = 'ALL' or b.row_status = p_status)
        and (p_target_id is null or b.row_target = p_target_id)
        and (search is null or strpos(lower(b.row_title), search) > 0 or strpos(lower(coalesce(b.row_memo, '')), search) > 0)
    )
    select m.row_id, m.row_category, m.row_title, m.row_expires, m.row_status, m.row_expires - today, m.row_target,
      m.row_assignee, m.row_visibility, m.row_owner, m.row_visibility = 'HOUSEHOLD' or m.row_owner = actor,
      zipmori_private.deadline_reminder_to(p_household_id, m.row_id), m.row_round, m.row_version, m.row_updated, m.row_key,
      (select count(*)::integer from matches),
      (select count(*)::integer from base x where x.row_status <> 'NORMAL')
    from matches m
    where p_after_id is null or m.row_key collate "C" > p_after_key collate "C"
      or (m.row_key = p_after_key and m.row_id > p_after_id)
    order by m.row_key collate "C", m.row_id
    limit p_limit;
end;
$$;

-- EXP-003. `members` are the SELECTED readers; `allowed_assignees` the active readers (EXP002_BTN_SelectAssignee).
create function public.get_deadline(p_household_id uuid, p_deadline_id uuid) returns table (
  deadline_id uuid, category text, title text, expires_on date, status text, days_left integer, target_member_id uuid,
  assignee_id uuid, repeat_value integer, repeat_unit text, reminders integer[], description text, visibility text,
  members uuid[], owner_id uuid, can_edit boolean, can_share boolean, reminder_to uuid, allowed_assignees uuid[],
  round integer, version integer, created_at timestamptz, updated_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  today date := zipmori_private.household_today(p_household_id);
begin
  if p_household_id is null or p_deadline_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    select d.id, d.category, d.title, d.expires_on, zipmori_private.deadline_status(d.expires_on, today), d.expires_on - today,
      d.target_member_id, d.assignee_id, d.repeat_value, d.repeat_unit, d.reminders, d.description, d.visibility,
      (select coalesce(array_agg(x.user_id order by x.user_id), '{}') from public.deadline_members x where x.deadline_id = d.id),
      d.owner_id, d.visibility = 'HOUSEHOLD' or d.owner_id = actor, d.owner_id = actor,
      zipmori_private.deadline_reminder_to(p_household_id, d.id),
      (select coalesce(array_agg(m.user_id order by m.joined_at, m.user_id), '{}') from public.household_memberships m
        where m.household_id = p_household_id and m.removed_at is null
          and zipmori_private.deadline_readable(p_household_id, d.id, m.user_id)),
      d.round, d.version, d.created_at, d.updated_at
    from public.deadlines d
    where d.household_id = p_household_id and d.id = p_deadline_id and d.deleted_at is null
      and zipmori_private.deadline_readable(p_household_id, d.id, actor);
  if not found then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
end;
$$;

-- EXP003_History, newest round first.
create function public.list_deadline_renewals(p_household_id uuid, p_deadline_id uuid, p_limit integer default 50)
returns table (renewal_id uuid, round integer, previous_expires_on date, expires_on date, renewed_by uuid, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null or p_deadline_id is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if not zipmori_private.deadline_visible(p_household_id, p_deadline_id) then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  return query
    select r.id, r.round, r.previous_expires_on, r.expires_on, r.renewed_by, r.created_at
    from public.deadline_renewals r
    where r.household_id = p_household_id and r.deadline_id = p_deadline_id
    order by r.round desc
    limit p_limit;
end;
$$;

-- EXP003_LinkedTasks: open occurrences first, then by due date.
create function public.list_deadline_tasks(p_household_id uuid, p_deadline_id uuid) returns table (
  occurrence_id uuid, task_id uuid, title text, status text, due_date date, due_time time, assignees uuid[],
  completed_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null or p_deadline_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if not zipmori_private.deadline_visible(p_household_id, p_deadline_id) then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  return query
    select o.id, t.id, t.title, o.status, o.due_date, o.due_time,
      (select coalesce(array_agg(a.user_id order by a.user_id), '{}') from public.task_assignees a where a.occurrence_id = o.id),
      o.completed_at
    from public.tasks t
    join public.task_occurrences o on o.household_id = t.household_id and o.task_id = t.id and o.deleted_at is null
    where t.household_id = p_household_id and t.deadline_id = p_deadline_id and t.deleted_at is null
      and zipmori_private.task_visible(p_household_id, t.id)
    order by o.status = 'DONE', o.due_date nulls last, o.due_time nulls last, o.created_at, o.id
    limit 100;
end;
$$;

-- The S16 worker now takes deadline reminders too. A sensitive deadline comes without its title, so the
-- push can use a general wording (D-12); recipients are readers only.
drop function public.claim_due_reminders(timestamptz, integer);
create function public.claim_due_reminders(p_now timestamptz default now(), p_limit integer default 100)
returns table (
  reminder_id bigint, household_id uuid, subject_type text, subject_id uuid, subject_name text, sensitive boolean,
  due_on date, days_before integer, remind_at timestamptz, recipients uuid[]
)
language plpgsql security definer set search_path = '' as $$
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 500 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  return query
    with picked as (
      select r.id from zipmori_private.reminders r
      where r.status = 'PENDING' and r.remind_at <= p_now
      order by r.remind_at, r.id
      limit p_limit
      for update skip locked
    ), claimed as (
      update zipmori_private.reminders r set status = 'PROCESSED', processed_at = now()
        from picked where r.id = picked.id
        returning r.id, r.household_id, r.subject_type, r.subject_id, r.due_on, r.days_before, r.remind_at
    )
    select c.id, c.household_id, c.subject_type, c.subject_id,
      case when c.subject_type = 'CONSUMABLE' then s.name when d.visibility = 'HOUSEHOLD' then d.title end,
      coalesce(d.visibility <> 'HOUSEHOLD', false),
      c.due_on, c.days_before, c.remind_at,
      case when c.subject_type = 'CONSUMABLE'
        then array_remove(array[zipmori_private.consumable_reminder_to(c.household_id, s.assignee_id, s.created_by)], null)
        else array_remove(array[zipmori_private.deadline_reminder_to(c.household_id, c.subject_id)], null) end
    from claimed c
    left join public.consumables s on c.subject_type = 'CONSUMABLE' and s.household_id = c.household_id and s.id = c.subject_id
    left join public.deadlines d on c.subject_type = 'DEADLINE' and d.household_id = c.household_id and d.id = c.subject_id
    order by c.remind_at, c.id;
end;
$$;

revoke all on function
  zipmori_private.deadline_readable(uuid, uuid, uuid), zipmori_private.deadline_status(date, date),
  zipmori_private.check_deadline_fields(uuid, text, text, date, integer, text, integer[], text, text, uuid[]),
  zipmori_private.check_deadline_links(uuid, uuid, uuid, uuid, text, uuid[]),
  zipmori_private.lock_deadline(uuid, uuid), zipmori_private.require_deadline_editor(public.deadlines, uuid),
  zipmori_private.deadline_reminder_to(uuid, uuid), zipmori_private.prune_deadline_tasks(uuid, uuid, uuid),
  zipmori_private.check_deadline_task_assignee(), zipmori_private.check_deadline_step_assignee(),
  zipmori_private.refuse_deadline_task_repeat(), zipmori_private.release_removed_deadline_member(),
  zipmori_private.deadline_visible(uuid, uuid),
  public.claim_due_reminders(timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.claim_due_reminders(timestamptz, integer) to service_role;
-- The read policies ask for the caller's view only.
grant execute on function zipmori_private.deadline_visible(uuid, uuid) to authenticated;
revoke all on function
  public.create_deadline(uuid, uuid, text, text, date, uuid, uuid, integer, text, integer[], text, text, uuid[]),
  public.update_deadline(uuid, uuid, uuid, integer, text, text, date, uuid, uuid, integer, text, integer[], text, text, uuid[]),
  public.renew_deadline(uuid, uuid, uuid, integer, date),
  public.delete_deadline(uuid, uuid, uuid, integer),
  public.create_deadline_task(uuid, uuid, uuid, text, text, text, date, time, uuid[], boolean),
  public.list_deadlines(uuid, text, text, uuid, text, text, text, uuid, integer),
  public.get_deadline(uuid, uuid),
  public.list_deadline_renewals(uuid, uuid, integer),
  public.list_deadline_tasks(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.create_deadline(uuid, uuid, text, text, date, uuid, uuid, integer, text, integer[], text, text, uuid[]),
  public.update_deadline(uuid, uuid, uuid, integer, text, text, date, uuid, uuid, integer, text, integer[], text, text, uuid[]),
  public.renew_deadline(uuid, uuid, uuid, integer, date),
  public.delete_deadline(uuid, uuid, uuid, integer),
  public.create_deadline_task(uuid, uuid, uuid, text, text, text, date, time, uuid[], boolean),
  public.list_deadlines(uuid, text, text, uuid, text, text, text, uuid, integer),
  public.get_deadline(uuid, uuid),
  public.list_deadline_renewals(uuid, uuid, integer),
  public.list_deadline_tasks(uuid, uuid)
  to authenticated;
