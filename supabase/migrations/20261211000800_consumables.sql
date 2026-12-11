-- S12-A: consumable replacement (CNS-001~003, TC-008~010).
-- A consumable belongs to a live item of its household and carries a replacement schedule: the last
-- actual replacement, a cycle in days, weeks or calendar months, and the next date (computed from the
-- last replacement unless set by hand). A monthly cycle follows the calendar and falls back to the
-- month's last day (1/31 + 1 month = 2/28); each replacement restarts from its actual date (D-09).
-- Replacing records one history row per round. The command names the round the person saw, so two
-- people completing the same round record it once (TC-010, consumable_replacements_one_per_round).
-- The history row, the new dates and the reminder schedule change in one transaction (TC-009).
-- Reminders are the reservation the S16 worker delivers (D-07: N days before at 09:00 household
-- time, by default 3 days before and on the day). Every schedule change cancels the pending reminders
-- of earlier schedule versions and adds the new ones in the same transaction, so the reminder table is
-- the outbox of schedule changes. A reminder whose time has already passed is never created.
-- An item with live consumables cannot be deleted (ITM-003): the consumables are deleted first.

create table public.consumables (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  item_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  last_replaced_on date not null,
  cycle_value integer not null check (cycle_value between 1 and 999),
  cycle_unit text not null check (cycle_unit in ('DAY', 'WEEK', 'MONTH')),
  next_replace_on date not null,
  assignee_id uuid,
  -- Days before the next date, 0 = on the day; sorted and distinct.
  reminders integer[] not null default '{0,3}',
  model_number text check (char_length(model_number) between 1 and 100),
  purchase_url text check (char_length(purchase_url) between 1 and 2000),
  description text check (char_length(description) between 1 and 1000),
  -- The replacement round now due; a replacement closes it and opens the next.
  round integer not null default 1 check (round > 0),
  -- Bumped whenever the next date or the reminders change: older reminders are void.
  schedule_version integer not null default 1 check (schedule_version > 0),
  version integer not null default 1 check (version > 0),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint consumables_household_scope unique (household_id, id),
  constraint consumables_item_same_household foreign key (household_id, item_id)
    references public.items (household_id, id),
  constraint consumables_assignee_member foreign key (household_id, assignee_id)
    references public.household_memberships (household_id, user_id),
  constraint consumables_next_after_last check (next_replace_on > last_replaced_on),
  constraint consumables_reminders_shape check (
    cardinality(reminders) <= 5 and array_position(reminders, null) is null
    and 0 <= all (reminders) and 30 >= all (reminders))
);
create index consumables_by_next on public.consumables (household_id, next_replace_on, id) where deleted_at is null;
create index consumables_by_item on public.consumables (household_id, item_id) where deleted_at is null;

-- CNS003_History: one row per completed round.
create table public.consumable_replacements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  consumable_id uuid not null,
  round integer not null check (round > 0),
  replaced_on date not null,
  -- The next date this replacement answered, and the one it set.
  scheduled_on date not null,
  next_replace_on date not null,
  cycle_value integer not null,
  cycle_unit text not null,
  replaced_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint consumable_replacements_same_household foreign key (household_id, consumable_id)
    references public.consumables (household_id, id),
  constraint consumable_replacements_one_per_round unique (consumable_id, round)
);

-- The delivery queue for S16. Not readable by members; the worker claims due rows as service_role.
create table zipmori_private.reminders (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households(id),
  subject_type text not null check (subject_type in ('CONSUMABLE')),
  subject_id uuid not null,
  schedule_version integer not null,
  due_on date not null,
  days_before integer not null check (days_before between 0 and 30),
  remind_at timestamptz not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'PROCESSED', 'CANCELLED')),
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  constraint reminders_one_per_schedule unique (subject_type, subject_id, schedule_version, days_before),
  constraint reminders_processed_state check ((status = 'PENDING') = (processed_at is null))
);
create index reminders_pending on zipmori_private.reminders (remind_at, id) where status = 'PENDING';
create index reminders_by_subject on zipmori_private.reminders (subject_type, subject_id) where status = 'PENDING';

alter table public.consumables enable row level security;
alter table public.consumable_replacements enable row level security;
alter table zipmori_private.reminders enable row level security;
revoke all on public.consumables, public.consumable_replacements from public, anon, authenticated;
revoke all on zipmori_private.reminders from public, anon, authenticated, service_role;
grant select on public.consumables, public.consumable_replacements to authenticated;
create policy read_household_consumables on public.consumables for select to authenticated
  using (deleted_at is null and zipmori_private.household_role(household_id) is not null);
create policy read_household_consumable_replacements on public.consumable_replacements for select to authenticated
  using (exists (select 1 from public.consumables c
    where c.household_id = consumable_replacements.household_id and c.id = consumable_replacements.consumable_id));

-- CNS002_Reminders: NULL means the D-07 default; an array with a NULL in it is invalid (NULL here).
create function zipmori_private.reminder_offsets(offsets integer[]) returns integer[]
language sql immutable set search_path = '' as $$
  select case
    when offsets is null then '{0,3}'::integer[]
    when array_position(offsets, null) is not null then null
    else (select coalesce(array_agg(distinct d order by d), '{}') from unnest(offsets) d)
  end;
$$;

-- CNS002_EVT_Calculate: the actual date plus the cycle; months follow the calendar (month end).
create function zipmori_private.consumable_next_date(last date, cycle_value integer, cycle_unit text) returns date
language sql immutable set search_path = '' as $$
  select case cycle_unit
    when 'DAY' then last + cycle_value
    when 'WEEK' then last + 7 * cycle_value
    else (last + make_interval(months => cycle_value))::date
  end;
$$;

create function zipmori_private.check_consumable_fields(
  household uuid, item uuid, consumable_name text, last date, cycle_value integer, cycle_unit text, next date,
  offsets integer[], model text, url text, memo text
) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if household is null or item is null or consumable_name is null or char_length(consumable_name) > 100
    or last is null or cycle_value is null or cycle_value not between 1 and 999
    or cycle_unit is null or cycle_unit not in ('DAY', 'WEEK', 'MONTH')
    or offsets is null or cardinality(offsets) > 5 or not (0 <= all (offsets) and 30 >= all (offsets))
    or char_length(model) > 100 or char_length(url) > 2000 or char_length(memo) > 1000 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if url is not null and url !~* '^https?://[^[:space:]/?#]+[^[:space:]]*$' then
    raise exception using errcode = '22023', message = 'INVALID_URL';
  end if;
  if next is not null and next <= last then
    raise exception using errcode = '22023', message = 'NEXT_BEFORE_LAST';
  end if;
end;
$$;

-- Called under the household lock: no future replacement, a live item, an active assignee.
create function zipmori_private.check_consumable_links(household uuid, item uuid, assignee uuid, last date) returns void
language plpgsql stable set search_path = '' as $$
begin
  if last > zipmori_private.household_today(household) then
    raise exception using errcode = '22023', message = 'FUTURE_DATE';
  end if;
  if not exists (select 1 from public.items i where i.household_id = household and i.id = item and i.deleted_at is null) then
    raise exception using errcode = 'PT404', message = 'ITEM_NOT_FOUND';
  end if;
  if assignee is not null and not exists (select 1 from public.household_memberships m
      where m.household_id = household and m.user_id = assignee and m.removed_at is null) then
    raise exception using errcode = '22023', message = 'ASSIGNEE_NOT_MEMBER';
  end if;
end;
$$;

create function zipmori_private.lock_consumable(household uuid, consumable uuid) returns public.consumables
language plpgsql set search_path = '' as $$
declare current_consumable public.consumables%rowtype;
begin
  select * into current_consumable from public.consumables c
    where c.household_id = household and c.id = consumable and c.deleted_at is null for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  return current_consumable;
end;
$$;

-- Voids every pending reminder of the subject older than `schedule`; returns how many.
create function zipmori_private.cancel_reminders(subject_kind text, subject uuid, schedule integer) returns integer
language plpgsql set search_path = '' as $$
declare cancelled integer;
begin
  update zipmori_private.reminders r set status = 'CANCELLED', processed_at = now()
    where r.subject_type = subject_kind and r.subject_id = subject and r.status = 'PENDING' and r.schedule_version < schedule;
  get diagnostics cancelled = row_count;
  return cancelled;
end;
$$;

-- Replaces the subject's pending reminders with those of `schedule` for `due`: 09:00 household time,
-- `offsets` days before. Times already past are skipped (no late reminders). Returns how many were added.
create function zipmori_private.schedule_reminders(
  household uuid, subject_kind text, subject uuid, schedule integer, due date, offsets integer[]
) returns integer
language plpgsql set search_path = '' as $$
declare
  household_zone text := coalesce((select h.timezone from public.households h where h.id = household), 'Asia/Seoul');
  added integer;
begin
  perform zipmori_private.cancel_reminders(subject_kind, subject, schedule);
  insert into zipmori_private.reminders (household_id, subject_type, subject_id, schedule_version, due_on, days_before, remind_at)
    select household, subject_kind, subject, schedule, due, d, ((due - d) + time '09:00') at time zone household_zone
    from unnest(offsets) d
    where ((due - d) + time '09:00') at time zone household_zone > now()
    on conflict (subject_type, subject_id, schedule_version, days_before) do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;

-- CNS002_BTN_Save (create).
create function public.create_consumable(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_name text, p_last_replaced_on date,
  p_cycle_value integer, p_cycle_unit text, p_next_replace_on date, p_assignee_id uuid, p_reminders integer[],
  p_model_number text, p_purchase_url text, p_description text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  consumable_name text := zipmori_private.normalize_text(p_name);
  model text := zipmori_private.normalize_text(p_model_number);
  url text := zipmori_private.normalize_text(p_purchase_url);
  memo text := zipmori_private.normalize_text(p_description);
  offsets integer[] := zipmori_private.reminder_offsets(p_reminders);
  next_date date;
  payload bytea;
  response jsonb;
  consumable uuid;
  scheduled integer;
begin
  perform zipmori_private.check_consumable_fields(p_household_id, p_item_id, consumable_name, p_last_replaced_on,
    p_cycle_value, p_cycle_unit, p_next_replace_on, offsets, model, url, memo);
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, consumable_name, p_last_replaced_on,
    p_cycle_value, p_cycle_unit, p_next_replace_on, p_assignee_id, offsets, model, url, memo)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'create_consumable', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.check_consumable_links(p_household_id, p_item_id, p_assignee_id, p_last_replaced_on);
  next_date := coalesce(p_next_replace_on, zipmori_private.consumable_next_date(p_last_replaced_on, p_cycle_value, p_cycle_unit));
  insert into public.consumables (household_id, item_id, name, last_replaced_on, cycle_value, cycle_unit, next_replace_on,
      assignee_id, reminders, model_number, purchase_url, description, created_by, updated_by)
    values (p_household_id, p_item_id, consumable_name, p_last_replaced_on, p_cycle_value, p_cycle_unit, next_date,
      p_assignee_id, offsets, model, url, memo, actor, actor)
    returning id into consumable;
  scheduled := zipmori_private.schedule_reminders(p_household_id, 'CONSUMABLE', consumable, 1, next_date, offsets);
  response := jsonb_build_object('household_id', p_household_id, 'consumable_id', consumable, 'version', 1, 'round', 1,
    'next_replace_on', next_date, 'reminders_scheduled', scheduled);
  insert into zipmori_private.commands values (actor, 'create_consumable', p_request_id, payload, response);
  return response;
end;
$$;

-- CNS-002 EDIT, checked against the version read. A changed next date or reminder set voids the old reminders.
create function public.update_consumable(
  p_request_id uuid, p_household_id uuid, p_consumable_id uuid, p_expected_version integer, p_item_id uuid, p_name text,
  p_last_replaced_on date, p_cycle_value integer, p_cycle_unit text, p_next_replace_on date, p_assignee_id uuid,
  p_reminders integer[], p_model_number text, p_purchase_url text, p_description text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  consumable_name text := zipmori_private.normalize_text(p_name);
  model text := zipmori_private.normalize_text(p_model_number);
  url text := zipmori_private.normalize_text(p_purchase_url);
  memo text := zipmori_private.normalize_text(p_description);
  offsets integer[] := zipmori_private.reminder_offsets(p_reminders);
  current_consumable public.consumables%rowtype;
  next_date date;
  rescheduled boolean;
  schedule integer;
  payload bytea;
  response jsonb;
begin
  if p_consumable_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  perform zipmori_private.check_consumable_fields(p_household_id, p_item_id, consumable_name, p_last_replaced_on,
    p_cycle_value, p_cycle_unit, p_next_replace_on, offsets, model, url, memo);
  payload := extensions.digest(jsonb_build_array(p_household_id, p_consumable_id, p_expected_version, p_item_id, consumable_name,
    p_last_replaced_on, p_cycle_value, p_cycle_unit, p_next_replace_on, p_assignee_id, offsets, model, url, memo)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'update_consumable', p_request_id, payload);
  if response is not null then return response; end if;

  current_consumable := zipmori_private.lock_consumable(p_household_id, p_consumable_id);
  if current_consumable.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'CONSUMABLE_CHANGED';
  end if;
  perform zipmori_private.check_consumable_links(p_household_id, p_item_id, p_assignee_id, p_last_replaced_on);
  next_date := coalesce(p_next_replace_on, zipmori_private.consumable_next_date(p_last_replaced_on, p_cycle_value, p_cycle_unit));
  rescheduled := next_date <> current_consumable.next_replace_on or offsets <> current_consumable.reminders;
  schedule := current_consumable.schedule_version + case when rescheduled then 1 else 0 end;
  update public.consumables set item_id = p_item_id, name = consumable_name, last_replaced_on = p_last_replaced_on,
      cycle_value = p_cycle_value, cycle_unit = p_cycle_unit, next_replace_on = next_date, assignee_id = p_assignee_id,
      reminders = offsets, model_number = model, purchase_url = url, description = memo, schedule_version = schedule,
      version = version + 1, updated_by = actor, updated_at = now()
    where id = p_consumable_id;
  if rescheduled then
    perform zipmori_private.schedule_reminders(p_household_id, 'CONSUMABLE', p_consumable_id, schedule, next_date, offsets);
  end if;
  response := jsonb_build_object('household_id', p_household_id, 'consumable_id', p_consumable_id,
    'version', current_consumable.version + 1, 'next_replace_on', next_date, 'rescheduled', rescheduled);
  insert into zipmori_private.commands values (actor, 'update_consumable', p_request_id, payload, response);
  return response;
end;
$$;

-- CNS001_BTN_Complete / CNS003_BTN_Replace: closes the round the person saw with the actual date.
-- The history row, the next date from that date, and the new reminders are one transaction.
create function public.replace_consumable(
  p_request_id uuid, p_household_id uuid, p_consumable_id uuid, p_expected_round integer, p_replaced_on date
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  current_consumable public.consumables%rowtype;
  next_date date;
  replacement uuid;
  scheduled integer;
  payload bytea;
  response jsonb;
begin
  if p_household_id is null or p_consumable_id is null or p_expected_round is null or p_expected_round < 1
    or p_replaced_on is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_consumable_id, p_expected_round, p_replaced_on)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'replace_consumable', p_request_id, payload);
  if response is not null then return response; end if;

  current_consumable := zipmori_private.lock_consumable(p_household_id, p_consumable_id);
  if current_consumable.round <> p_expected_round then
    if exists (select 1 from public.consumable_replacements r where r.consumable_id = p_consumable_id and r.round = p_expected_round) then
      raise exception using errcode = 'PT409', message = 'ALREADY_REPLACED';
    end if;
    raise exception using errcode = 'PT409', message = 'CONSUMABLE_CHANGED';
  end if;
  if p_replaced_on > zipmori_private.household_today(p_household_id) then
    raise exception using errcode = '22023', message = 'FUTURE_DATE';
  end if;
  if p_replaced_on < current_consumable.last_replaced_on then
    raise exception using errcode = '22023', message = 'BEFORE_LAST_REPLACEMENT';
  end if;
  next_date := zipmori_private.consumable_next_date(p_replaced_on, current_consumable.cycle_value, current_consumable.cycle_unit);
  insert into public.consumable_replacements (household_id, consumable_id, round, replaced_on, scheduled_on, next_replace_on,
      cycle_value, cycle_unit, replaced_by)
    values (p_household_id, p_consumable_id, current_consumable.round, p_replaced_on, current_consumable.next_replace_on, next_date,
      current_consumable.cycle_value, current_consumable.cycle_unit, actor)
    returning id into replacement;
  update public.consumables set last_replaced_on = p_replaced_on, next_replace_on = next_date, round = round + 1,
      schedule_version = schedule_version + 1, version = version + 1, updated_by = actor, updated_at = now()
    where id = p_consumable_id;
  scheduled := zipmori_private.schedule_reminders(p_household_id, 'CONSUMABLE', p_consumable_id,
    current_consumable.schedule_version + 1, next_date, current_consumable.reminders);
  response := jsonb_build_object('household_id', p_household_id, 'consumable_id', p_consumable_id, 'replacement_id', replacement,
    'round', current_consumable.round + 1, 'version', current_consumable.version + 1, 'replaced_on', p_replaced_on,
    'next_replace_on', next_date, 'reminders_scheduled', scheduled);
  insert into zipmori_private.commands values (actor, 'replace_consumable', p_request_id, payload, response);
  return response;
end;
$$;

-- CNS003_BTN_Delete: logical delete; history stays, pending reminders are void.
create function public.delete_consumable(
  p_request_id uuid, p_household_id uuid, p_consumable_id uuid, p_expected_version integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  current_consumable public.consumables%rowtype;
  cancelled integer;
  payload bytea;
  response jsonb;
begin
  if p_household_id is null or p_consumable_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_consumable_id, p_expected_version)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'delete_consumable', p_request_id, payload);
  if response is not null then return response; end if;

  current_consumable := zipmori_private.lock_consumable(p_household_id, p_consumable_id);
  if current_consumable.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'CONSUMABLE_CHANGED';
  end if;
  update public.consumables set deleted_at = now(), schedule_version = schedule_version + 1, version = version + 1,
      updated_by = actor, updated_at = now()
    where id = p_consumable_id;
  cancelled := zipmori_private.cancel_reminders('CONSUMABLE', p_consumable_id, current_consumable.schedule_version + 1);
  response := jsonb_build_object('household_id', p_household_id, 'consumable_id', p_consumable_id,
    'version', current_consumable.version + 1, 'deleted', true, 'reminders_cancelled', cancelled);
  insert into zipmori_private.commands values (actor, 'delete_consumable', p_request_id, payload, response);
  return response;
end;
$$;

-- CNS-001 (and ITM003_LinkedConsumables with p_item_id). Status from the household date (D-04, D-07):
-- OVERDUE before today, DUE_SOON within 7 days, else NORMAL. Ordered by next date, then id; the cursor
-- carries the same key. due_count is every DUE_SOON or OVERDUE consumable in scope (the household, or the
-- item), whatever the status and search filters.
-- P-04: who receives a consumable's reminders: the assignee while an active member, otherwise the
-- creator while an active member. Null means nobody: shown as needing reassignment, never sent to all.
create function zipmori_private.consumable_reminder_to(p_household_id uuid, p_assignee_id uuid, p_created_by uuid)
returns uuid language sql stable set search_path = '' as $$
  select coalesce(
    (select m.user_id from public.household_memberships m
      where m.household_id = p_household_id and m.user_id = p_assignee_id and m.removed_at is null),
    (select m.user_id from public.household_memberships m
      where m.household_id = p_household_id and m.user_id = p_created_by and m.removed_at is null));
$$;

create function public.list_consumables(
  p_household_id uuid, p_status text default 'ALL', p_query text default null, p_item_id uuid default null,
  p_after_next_date date default null, p_after_id uuid default null, p_limit integer default 50
) returns table (
  consumable_id uuid, item_id uuid, item_name text, name text, last_replaced_on date, next_replace_on date,
  cycle_value integer, cycle_unit text, status text, days_left integer, assignee_id uuid, reminder_to uuid, round integer,
  version integer, updated_at timestamptz, total_count integer, due_count integer
)
language plpgsql stable set search_path = '' as $$
declare
  search text := lower(zipmori_private.normalize_text(p_query));
  today date := zipmori_private.household_today(p_household_id);
begin
  if p_household_id is null or p_limit is null or p_limit not between 1 and 50 or char_length(search) > 100
    or p_status is null or p_status not in ('ALL', 'DUE_SOON', 'OVERDUE', 'NORMAL')
    or (p_after_id is null) <> (p_after_next_date is null) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    with base as (
      select c.id as row_id, c.item_id as row_item, i.name as row_item_name, c.name as row_name, c.model_number as row_model,
        c.last_replaced_on as row_last, c.next_replace_on as row_next, c.cycle_value as row_cycle, c.cycle_unit as row_unit,
        case when c.next_replace_on < today then 'OVERDUE' when c.next_replace_on <= today + 7 then 'DUE_SOON' else 'NORMAL' end as row_status,
        c.assignee_id as row_assignee, zipmori_private.consumable_reminder_to(c.household_id, c.assignee_id, c.created_by) as row_to,
        c.round as row_round, c.version as row_version, c.updated_at as row_updated
      from public.consumables c
      join public.items i on i.household_id = c.household_id and i.id = c.item_id
      where c.household_id = p_household_id and (p_item_id is null or c.item_id = p_item_id)
    ), matches as (
      select b.* from base b
      where (p_status = 'ALL' or b.row_status = p_status)
        and (search is null or strpos(lower(b.row_name), search) > 0 or strpos(lower(b.row_item_name), search) > 0
          or strpos(lower(coalesce(b.row_model, '')), search) > 0)
    )
    select m.row_id, m.row_item, m.row_item_name, m.row_name, m.row_last, m.row_next, m.row_cycle, m.row_unit, m.row_status,
      m.row_next - today, m.row_assignee, m.row_to, m.row_round, m.row_version, m.row_updated,
      (select count(*)::integer from matches),
      (select count(*)::integer from base x where x.row_status <> 'NORMAL')
    from matches m
    where p_after_id is null or (m.row_next, m.row_id) > (p_after_next_date, p_after_id)
    order by m.row_next, m.row_id
    limit p_limit;
end;
$$;

-- CNS-003.
create function public.get_consumable(p_household_id uuid, p_consumable_id uuid) returns table (
  consumable_id uuid, item_id uuid, item_name text, location_id uuid, location_path jsonb, name text,
  last_replaced_on date, next_replace_on date, cycle_value integer, cycle_unit text, status text, days_left integer,
  assignee_id uuid, reminder_to uuid, reminders integer[], model_number text, purchase_url text, description text, round integer,
  created_by uuid, created_at timestamptz, updated_at timestamptz, version integer
)
language plpgsql stable set search_path = '' as $$
declare today date := zipmori_private.household_today(p_household_id);
begin
  if p_household_id is null or p_consumable_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    select c.id, c.item_id, i.name, i.location_id, zipmori_private.location_path(i.location_id), c.name,
      c.last_replaced_on, c.next_replace_on, c.cycle_value, c.cycle_unit,
      case when c.next_replace_on < today then 'OVERDUE' when c.next_replace_on <= today + 7 then 'DUE_SOON' else 'NORMAL' end,
      c.next_replace_on - today, c.assignee_id, zipmori_private.consumable_reminder_to(c.household_id, c.assignee_id, c.created_by),
      c.reminders, c.model_number, c.purchase_url, c.description, c.round,
      c.created_by, c.created_at, c.updated_at, c.version
    from public.consumables c
    join public.items i on i.household_id = c.household_id and i.id = c.item_id
    where c.household_id = p_household_id and c.id = p_consumable_id;
  if not found then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
end;
$$;

-- CNS003_History, newest first.
create function public.list_consumable_replacements(p_household_id uuid, p_consumable_id uuid, p_limit integer default 50)
returns table (
  replacement_id uuid, round integer, replaced_on date, scheduled_on date, next_replace_on date,
  cycle_value integer, cycle_unit text, replaced_by uuid, created_at timestamptz
)
language plpgsql stable set search_path = '' as $$
begin
  if p_household_id is null or p_consumable_id is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if not exists (select 1 from public.consumables c where c.household_id = p_household_id and c.id = p_consumable_id) then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  return query
    select r.id, r.round, r.replaced_on, r.scheduled_on, r.next_replace_on, r.cycle_value, r.cycle_unit, r.replaced_by, r.created_at
    from public.consumable_replacements r
    where r.household_id = p_household_id and r.consumable_id = p_consumable_id
    order by r.round desc
    limit p_limit;
end;
$$;

-- The S16 worker (service_role): marks due reminders PROCESSED and returns them with their current
-- recipients (P-04): the assignee while an active member, otherwise the active creator. An empty list
-- means nobody to notify: the worker sends nothing and the screens ask for a new assignee.
-- Rows are claimed with SKIP LOCKED, so two workers never take the same reminder.
create function public.claim_due_reminders(p_now timestamptz default now(), p_limit integer default 100)
returns table (
  reminder_id bigint, household_id uuid, subject_type text, subject_id uuid, subject_name text,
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
    select c.id, c.household_id, c.subject_type, c.subject_id, s.name, c.due_on, c.days_before, c.remind_at,
      array_remove(array[zipmori_private.consumable_reminder_to(c.household_id, s.assignee_id, s.created_by)], null)
    from claimed c
    join public.consumables s on s.household_id = c.household_id and s.id = c.subject_id
    order by c.remind_at, c.id;
end;
$$;

-- ITM-003 exception: an item whose consumables are still managed is not deleted.
create or replace function public.delete_item(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_version integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_item public.items%rowtype;
begin
  if p_household_id is null or p_item_id is null or p_expected_version is null or p_expected_version < 1 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_version)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'delete_item', p_request_id, payload);
  if response is not null then return response; end if;

  select * into current_item from public.items
    where household_id = p_household_id and id = p_item_id and deleted_at is null for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if current_item.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'ITEM_CHANGED';
  end if;
  if exists (select 1 from public.consumables c
      where c.household_id = p_household_id and c.item_id = p_item_id and c.deleted_at is null) then
    raise exception using errcode = '22023', message = 'ITEM_HAS_CONSUMABLES';
  end if;
  update public.items set deleted_at = now(), updated_by = actor, updated_at = now(), version = version + 1
    where id = p_item_id;
  response := jsonb_build_object('household_id', p_household_id, 'item_id', p_item_id,
    'version', current_item.version + 1, 'deleted', true);
  insert into zipmori_private.commands values (actor, 'delete_item', p_request_id, payload, response);
  return response;
end;
$$;

-- D-08: a removed member stops being the assignee of live consumables at once; reminders then go to
-- the active creator, or nobody (P-04; claim_due_reminders reads recipients at delivery time).
create function zipmori_private.unassign_removed_consumable_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    update public.consumables c set assignee_id = null, version = c.version + 1, updated_at = now()
      where c.household_id = new.household_id and c.assignee_id = new.user_id and c.deleted_at is null;
  end if;
  return new;
end;
$$;
create trigger unassign_removed_consumable_member after update of removed_at on public.household_memberships
  for each row execute function zipmori_private.unassign_removed_consumable_member();

revoke all on function
  zipmori_private.reminder_offsets(integer[]), zipmori_private.consumable_next_date(date, integer, text),
  zipmori_private.check_consumable_fields(uuid, uuid, text, date, integer, text, date, integer[], text, text, text),
  zipmori_private.check_consumable_links(uuid, uuid, uuid, date), zipmori_private.lock_consumable(uuid, uuid),
  zipmori_private.cancel_reminders(text, uuid, integer),
  zipmori_private.schedule_reminders(uuid, text, uuid, integer, date, integer[]),
  zipmori_private.unassign_removed_consumable_member(),
  zipmori_private.consumable_reminder_to(uuid, uuid, uuid),
  public.claim_due_reminders(timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.claim_due_reminders(timestamptz, integer) to service_role;
-- The INVOKER reads name the recipient; memberships stay behind their own policy.
grant execute on function zipmori_private.consumable_reminder_to(uuid, uuid, uuid) to authenticated;
revoke all on function
  public.create_consumable(uuid, uuid, uuid, text, date, integer, text, date, uuid, integer[], text, text, text),
  public.update_consumable(uuid, uuid, uuid, integer, uuid, text, date, integer, text, date, uuid, integer[], text, text, text),
  public.replace_consumable(uuid, uuid, uuid, integer, date),
  public.delete_consumable(uuid, uuid, uuid, integer),
  public.list_consumables(uuid, text, text, uuid, date, uuid, integer),
  public.get_consumable(uuid, uuid),
  public.list_consumable_replacements(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function
  public.create_consumable(uuid, uuid, uuid, text, date, integer, text, date, uuid, integer[], text, text, text),
  public.update_consumable(uuid, uuid, uuid, integer, uuid, text, date, integer, text, date, uuid, integer[], text, text, text),
  public.replace_consumable(uuid, uuid, uuid, integer, date),
  public.delete_consumable(uuid, uuid, uuid, integer),
  public.list_consumables(uuid, text, text, uuid, date, uuid, integer),
  public.get_consumable(uuid, uuid),
  public.list_consumable_replacements(uuid, uuid, integer)
  to authenticated;
