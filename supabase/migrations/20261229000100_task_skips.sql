-- S24-F: a chore that was passed over (docs/TASK_DB.md, docs/DECISIONS.md S24-F). Until now a chore was open or done, so
-- one nobody did stayed open for ever. SKIPPED says it was not done and is no longer to do: by a person ('이번엔 넘어가기'),
-- or by itself once a repeating chore's next turn has come. Nothing becomes DONE by itself, and a chore for once waits
-- until somebody answers. Also the list of what is behind the family (list_task_history). After 45 (S24-B-B).
alter table public.task_occurrences drop constraint task_occurrences_status_check;
alter table public.task_occurrences
  add column skipped_at timestamptz,
  -- Null when nobody pressed it: its next turn came.
  add column skipped_by uuid references auth.users(id) on delete set null,
  add constraint task_occurrences_status_check check (status in ('READY', 'IN_PROGRESS', 'DONE', 'SKIPPED')),
  add constraint task_occurrences_skipped_state check ((status = 'SKIPPED') = (skipped_at is not null)),
  add constraint task_occurrences_skipped_by_state check (skipped_by is null or skipped_at is not null);

alter table public.task_events drop constraint task_events_kind_check;
alter table public.task_events add constraint task_events_kind_check check (kind in (
  'CREATED', 'UPDATED', 'STARTED', 'COMPLETED', 'REOPENED', 'DELETED', 'UNASSIGNED', 'SKIPPED',
  'STEP_ADDED', 'STEP_UPDATED', 'STEP_COMPLETED', 'STEP_REOPENED', 'STEP_DELETED', 'STEPS_REORDERED',
  'REPEAT_SET', 'REPEAT_STOPPED'
));

-- Whether a later turn of the same repeating chore has come, whatever became of that turn.
create function zipmori_private.next_turn_came(task uuid, due date, today date) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.task_occurrences n
    where n.task_id = task and n.deleted_at is null and n.rule_id is not null and n.due_date > due and n.due_date <= today);
$$;

-- Turns nobody did or started before the next one came. One that somebody started, or that a command holds right now,
-- is left alone. No event is written: nobody did anything, and a daily chore would fill the family's activity.
create function zipmori_private.pass_over_turns(household uuid) returns integer
language plpgsql set search_path = '' as $$
declare
  today date := zipmori_private.household_today(household);
  passed integer;
begin
  with missed as (
    select o.id from public.task_occurrences o
    where o.household_id = household and o.deleted_at is null and o.status = 'READY' and o.rule_id is not null
      and o.due_date < today and zipmori_private.next_turn_came(o.task_id, o.due_date, today)
    order by o.id
    for update of o skip locked
  )
  update public.task_occurrences o set status = 'SKIPPED', skipped_at = now(), version = o.version + 1, updated_at = now()
    from missed m where o.id = m.id;
  get diagnostics passed = row_count;
  return passed;
end;
$$;

-- D-06 as in S11, and then the turns that were missed are passed over.
create or replace function public.fill_task_occurrences(p_household_id uuid, p_through date default null) returns jsonb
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
  perform zipmori_private.pass_over_turns(p_household_id);
  return jsonb_build_object('household_id', p_household_id, 'through', through, 'generated', made);
end;
$$;

-- TSK003 as in S10, with SKIP, and from SKIPPED a COMPLETE ('사실 했어요') or a REOPEN.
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
  if p_household_id is null or p_occurrence_id is null or p_action is null or p_action not in ('START', 'COMPLETE', 'REOPEN', 'SKIP') then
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
    if current_occurrence.status = 'SKIPPED' then raise exception using errcode = 'PT409', message = 'ALREADY_SKIPPED'; end if;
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
    -- From SKIPPED too: it had been done after all.
    update public.task_occurrences set status = 'DONE', completed_at = now(), completed_by = actor, skipped_at = null, skipped_by = null,
        version = version + 1, updated_at = now()
      where id = p_occurrence_id;
    next_status := 'DONE';
  elsif p_action = 'SKIP' then
    if current_occurrence.status = 'DONE' then raise exception using errcode = 'PT409', message = 'ALREADY_DONE'; end if;
    if current_occurrence.status = 'SKIPPED' then raise exception using errcode = 'PT409', message = 'ALREADY_SKIPPED'; end if;
    update public.task_occurrences set status = 'SKIPPED', skipped_at = now(), skipped_by = actor,
        version = version + 1, updated_at = now()
      where id = p_occurrence_id;
    next_status := 'SKIPPED';
  else
    if current_occurrence.status not in ('DONE', 'SKIPPED') then raise exception using errcode = 'PT409', message = 'NOT_DONE'; end if;
    next_status := case when current_occurrence.started_at is null then 'READY' else 'IN_PROGRESS' end;
    -- It would be passed over again at once.
    if current_occurrence.status = 'SKIPPED' and next_status = 'READY' and current_occurrence.rule_id is not null
      and zipmori_private.next_turn_came(current_occurrence.task_id, current_occurrence.due_date, zipmori_private.household_today(p_household_id)) then
      raise exception using errcode = 'PT409', message = 'NEXT_TURN_CAME';
    end if;
    update public.task_occurrences set status = next_status, completed_at = null, completed_by = null, skipped_at = null, skipped_by = null,
        version = version + 1, updated_at = now()
      where id = p_occurrence_id;
  end if;
  insert into public.task_events (household_id, occurrence_id, actor_id, kind, detail)
    values (p_household_id, p_occurrence_id, actor,
      case p_action when 'START' then 'STARTED' when 'COMPLETE' then 'COMPLETED' when 'SKIP' then 'SKIPPED' else 'REOPENED' end,
      jsonb_build_object('from', current_occurrence.status, 'to', next_status));
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', p_occurrence_id,
    'status', next_status, 'version', current_occurrence.version + 1);
  insert into zipmori_private.commands values (actor, 'change_task_status', p_request_id, payload, response);
  return response;
end;
$$;

-- From here on: every place that took 'not done' for 'still to do'. The bodies are as they were but for that.
create or replace function zipmori_private.task_overdue(household uuid, task_status text, due date, due_at time) returns boolean
language sql stable set search_path = '' as $$
  select task_status in ('READY', 'IN_PROGRESS') and due is not null and (
    due < zipmori_private.household_today(household)
    or (due = zipmori_private.household_today(household) and due_at is not null
      and due_at < (now() at time zone coalesce((select h.timezone from public.households h where h.id = household), 'Asia/Seoul'))::time)
  );
$$;

create or replace function zipmori_private.task_reminder_slot(occurrence uuid)
returns table (household uuid, due date, notice integer, remind timestamptz)
language sql stable set search_path = '' as $$
  select o.household_id, o.due_date, coalesce(r.notify_before, 0),
    ((o.due_date - coalesce(r.notify_before, 0)) + coalesce(o.due_time, time '09:00')) at time zone coalesce(h.timezone, 'Asia/Seoul')
  from public.task_occurrences o
  join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
  join public.households h on h.id = o.household_id
  left join public.task_rules r on r.household_id = o.household_id and r.id = o.rule_id
  where o.id = occurrence and o.deleted_at is null and o.status in ('READY', 'IN_PROGRESS') and o.due_date is not null
    and t.deleted_at is null and t.notify;
$$;

create or replace function zipmori_private.unassign_removed_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    with dropped as (
      delete from public.task_assignees a
        using public.task_occurrences o
        where a.household_id = new.household_id and a.user_id = new.user_id
          and o.id = a.occurrence_id and o.status in ('READY', 'IN_PROGRESS') and o.deleted_at is null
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

-- A turn that is about to be passed over does not count as late.
create or replace function public.get_home_summary(p_household_id uuid) returns table (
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
      where o.household_id = p_household_id and o.status <> 'DONE' and o.due_date <= today and o.status <> 'SKIPPED'
        and not (o.status = 'READY' and o.rule_id is not null and zipmori_private.next_turn_came(o.task_id, o.due_date, today))
    )
    select
      (select count(*)::integer from open_tasks w where w.due_date = today),
      (select count(*)::integer from open_tasks w where w.due_date < today),
      (select count(*)::integer from public.consumables c
        where c.household_id = p_household_id and zipmori_private.consumable_status(c.next_replace_on, today) <> 'NORMAL'),
      (select count(*)::integer from public.deadlines d
        where d.household_id = p_household_id and d.category <> 'BIRTHDAY'
          and zipmori_private.deadline_status(d.expires_on, today) <> 'NORMAL');
end;
$$;

create or replace function public.list_home_tasks(p_household_id uuid, p_view text, p_limit integer default 5) returns table (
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
      where o.household_id = p_household_id and o.status in ('READY', 'IN_PROGRESS')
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

-- A task's open turn stands for it, then what was done last, then what was passed over last.
create or replace function public.list_item_tasks(p_household_id uuid, p_item_id uuid, p_limit integer default 20) returns table (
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
        o.completed_at, o.skipped_at, o.created_at
      from public.tasks t
      join public.task_occurrences o on o.household_id = t.household_id and o.task_id = t.id and o.deleted_at is null
      where t.household_id = p_household_id and t.item_id = p_item_id and t.deleted_at is null
      order by t.id, case o.status when 'DONE' then 1 when 'SKIPPED' then 2 else 0 end,
        case when o.status in ('READY', 'IN_PROGRESS') then coalesce(o.due_date, 'infinity'::date) end,
        case when o.status in ('READY', 'IN_PROGRESS') then coalesce(o.due_time, '24:00'::time) end,
        o.completed_at desc nulls last, o.skipped_at desc nulls last, o.created_at, o.id
    )
    select p.occurrence_id, p.task_id, p.title, p.status, p.due_date, p.due_time, p.overdue,
      (select coalesce(array_agg(a.user_id order by a.user_id), '{}') from public.task_assignees a where a.occurrence_id = p.occurrence_id),
      exists (select 1 from public.task_rules r where r.task_id = p.task_id and r.cutoff is null),
      p.completed_at, (select count(*)::integer from picked)
    from picked p
    order by case p.status when 'DONE' then 1 when 'SKIPPED' then 2 else 0 end,
      case when p.status in ('READY', 'IN_PROGRESS') then coalesce(p.due_date, 'infinity'::date) end,
      case when p.status in ('READY', 'IN_PROGRESS') then coalesce(p.due_time, '24:00'::time) end,
      p.completed_at desc nulls last, p.skipped_at desc nulls last, p.created_at, p.task_id
    limit p_limit;
end;
$$;

create or replace function public.search_household(
  p_household_id uuid, p_keyword text, p_category text default 'ALL', p_limit integer default 5
) returns table (
  kind text, id uuid, title text, place_path jsonb, category text, event_date date, status text, late boolean,
  visibility text, kind_count integer
)
language plpgsql set search_path = '' as $$
declare
  keyword text := zipmori_private.normalize_text(p_keyword);
  search text := lower(keyword);
  today date := zipmori_private.household_today(p_household_id);
begin
  if p_household_id is null or keyword is null or char_length(keyword) > 100 or p_category is null
    or p_category not in ('ALL', 'ITEM', 'LOCATION', 'TASK', 'DEADLINE') or p_limit is null or p_limit not between 1 and 50 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  perform zipmori_private.remember_search(p_household_id, keyword);
  return query
    with matches as (
      select 'ITEM'::text as row_kind, 0 as kind_rank, i.id as row_id, i.name as row_title,
        zipmori_private.location_path(i.location_id) as row_place, i.category as row_category, null::date as row_date,
        null::text as row_status, false as row_late, null::text as row_visibility
      from public.items i
      where p_category in ('ALL', 'ITEM') and i.household_id = p_household_id
        and (strpos(lower(i.name), search) > 0 or strpos(lower(coalesce(i.brand, '')), search) > 0
          or strpos(lower(coalesce(i.model_name, '')), search) > 0 or strpos(lower(coalesce(i.description, '')), search) > 0
          or exists (select 1 from unnest(i.tags) tag where strpos(lower(tag), search) > 0))
      union all
      select 'LOCATION', 1, l.id, l.name, zipmori_private.location_path(l.parent_id), l.kind, null, null, false, null
      from public.locations l
      where p_category in ('ALL', 'LOCATION') and l.household_id = p_household_id
        and (strpos(lower(l.name), search) > 0 or strpos(lower(coalesce(l.description, '')), search) > 0)
      union all
      select 'TASK', 2, o.id, t.title, null, null, o.due_date, o.status,
        zipmori_private.task_overdue(p_household_id, o.status, o.due_date, o.due_time), null
      from public.tasks t
      cross join lateral (
        select x.id, x.due_date, x.due_time, x.status from public.task_occurrences x
        where x.household_id = t.household_id and x.task_id = t.id
        order by case x.status when 'DONE' then 1 when 'SKIPPED' then 2 else 0 end, case when x.status in ('READY', 'IN_PROGRESS') then coalesce(x.due_date, 'infinity'::date) end,
          x.due_date desc nulls last, x.id
        limit 1
      ) o
      where p_category in ('ALL', 'TASK') and t.household_id = p_household_id
        and (strpos(lower(t.title), search) > 0 or strpos(lower(coalesce(t.description, '')), search) > 0)
      union all
      select 'DEADLINE', 3, d.id, d.title, null, d.category, d.expires_on, zipmori_private.deadline_status(d.expires_on, today),
        d.expires_on < today, d.visibility
      from public.deadlines d
      where p_category in ('ALL', 'DEADLINE') and d.household_id = p_household_id
        and (strpos(lower(d.title), search) > 0 or strpos(lower(coalesce(d.description, '')), search) > 0)
    ), ranked as (
      select m.*, (count(*) over (partition by m.row_kind))::integer as row_count,
        row_number() over (partition by m.row_kind
          order by strpos(lower(m.row_title), search) <> 1, lower(m.row_title) collate "C", m.row_id) as row_rank
      from matches m
    )
    select r.row_kind, r.row_id, r.row_title, r.row_place, r.row_category, r.row_date, r.row_status, r.row_late,
      r.row_visibility, r.row_count
    from ranked r
    where r.row_rank <= p_limit
    order by r.kind_rank, r.row_rank;
end;
$$;

create or replace function public.list_deadline_tasks(p_household_id uuid, p_deadline_id uuid) returns table (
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
    order by o.status in ('DONE', 'SKIPPED'), o.due_date nulls last, o.due_time nulls last, o.created_at, o.id
    limit 100;
end;
$$;

-- The inbox: a reminder of what was passed over is neither open nor done.
create or replace function zipmori_private.notification_source_state(note public.notifications) returns text
language sql stable set search_path = '' as $$
  select case note.kind
    when 'TASK' then coalesce((select case o.status when 'DONE' then 'DONE' when 'SKIPPED' then 'SKIPPED' else 'OPEN' end
      from public.task_occurrences o join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      where o.household_id = note.household_id and o.id = note.subject_id and o.deleted_at is null and t.deleted_at is null),
      'DELETED')
    when 'CONSUMABLE' then coalesce((select case when c.next_replace_on > note.due_on then 'DONE' else 'OPEN' end
      from public.consumables c where c.household_id = note.household_id and c.id = note.subject_id and c.deleted_at is null),
      'DELETED')
    when 'DEADLINE' then coalesce((select case when d.expires_on > note.due_on then 'DONE' else 'OPEN' end
      from public.deadlines d where d.household_id = note.household_id and d.id = note.subject_id and d.deleted_at is null),
      'DELETED')
    when 'THANKS' then (select 'DELETED' where not exists (select 1
      from public.task_occurrences o join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      where o.household_id = note.household_id and o.id = note.subject_id and o.deleted_at is null and t.deleted_at is null))
    when 'FRIDGE' then case when zipmori_private.fridge_due_title(note.household_id, note.due_on) is null then 'DONE' else 'OPEN' end
  end;
$$;

-- TSK-001 '지난 기록': what was done and what was passed over, the latest day first. A done chore belongs to the day it was
-- done; one passed over to the day it was for, not to the later day somebody looked. `ended_by` is null when it was
-- passed over by itself; `next_due_date` is the next turn of a chore that was passed over.
create function public.list_task_history(
  p_household_id uuid, p_kind text default 'ALL', p_before_day date default null, p_before_at timestamptz default null,
  p_before_id uuid default null, p_limit integer default 50
) returns table (
  occurrence_id uuid, task_id uuid, title text, picture text, status text, day date, ended_at timestamptz, ended_by uuid,
  next_due_date date
)
language plpgsql stable set search_path = '' as $$
declare
  zone text := coalesce((select h.timezone from public.households h where h.id = p_household_id), 'Asia/Seoul');
begin
  if p_household_id is null or p_kind is null or p_kind not in ('ALL', 'DONE', 'SKIPPED') or p_limit is null or p_limit not between 1 and 50
    or (p_before_id is null) <> (p_before_day is null) or (p_before_id is null) <> (p_before_at is null) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    with ended as (
      select o.id, o.task_id, t.title, t.picture, o.status, o.due_date,
        coalesce(o.completed_at, o.skipped_at) as at, coalesce(o.completed_by, o.skipped_by) as who,
        case o.status when 'DONE' then (o.completed_at at time zone zone)::date
          else least(o.due_date, (o.skipped_at at time zone zone)::date) end as on_day
      from public.task_occurrences o
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      where o.household_id = p_household_id and o.deleted_at is null and t.deleted_at is null
        and o.status in ('DONE', 'SKIPPED') and (p_kind = 'ALL' or o.status = p_kind)
    )
    select e.id, e.task_id, e.title, e.picture, e.status, e.on_day, e.at, e.who,
      case when e.status = 'SKIPPED' then (select min(n.due_date) from public.task_occurrences n
        where n.task_id = e.task_id and n.deleted_at is null and n.status in ('READY', 'IN_PROGRESS') and n.due_date > e.due_date) end
    from ended e
    where p_before_id is null or (e.on_day, e.at, e.id) < (p_before_day, p_before_at, p_before_id)
    order by e.on_day desc, e.at desc, e.id desc
    limit p_limit;
end;
$$;

revoke all on function zipmori_private.next_turn_came(uuid, date, date), zipmori_private.pass_over_turns(uuid)
  from public, anon, authenticated, service_role;
-- Read by get_home_summary as the caller, under the caller's own row security.
grant execute on function zipmori_private.next_turn_came(uuid, date, date) to authenticated;
revoke all on function public.list_task_history(uuid, text, date, timestamptz, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.list_task_history(uuid, text, date, timestamptz, uuid, integer) to authenticated;
