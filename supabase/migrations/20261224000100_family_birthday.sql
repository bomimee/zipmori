-- S23-F: 가족 생일 (user decision 2026-12-23). A birthday is a deadline of its own category, so that it can be
-- kept from the person it is about with the rule deadlines already have (P-05, D-11): who reads it is its
-- visibility and its chosen members, and nothing here changes that rule. The app registers a member's birthday
-- for everyone but that member (SELECTED, or PRIVATE when nobody else is there), and the birthday of someone
-- outside the household for everyone (HOUSEHOLD).
-- What is new:
--   1. the category 'BIRTHDAY' (the table check, the command check and the list filter);
--   2. a birthday reminds every active member who reads it, except the person it is about. Any other deadline
--      still reminds one person: its assignee, else its owner (D-07);
--   3. a push never carries a birthday's name, whoever reads it: the worker has only the words of an expiry for a
--      named deadline, and a name on a lock screen would give a kept birthday away (D-12);
--   4. a birthday that repeats moves to its next year by itself once its day has passed (the worker's reminder
--      step does it), so it is registered once;
--   5. the inbox list tells the category of a deadline reminder;
--   6. the counts of what is due soon or expired (the home summary and the list) leave birthdays out.

alter table public.deadlines drop constraint deadlines_category_check;
alter table public.deadlines add constraint deadlines_category_check
  check (category in ('INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER', 'BIRTHDAY'));

-- As in S13, with the new category.
create or replace function zipmori_private.check_deadline_fields(
  household uuid, deadline_category text, deadline_title text, expires date, repeat_count integer, repeat_kind text,
  offsets integer[], memo text, deadline_visibility text, selected uuid[]
) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if household is null or deadline_category is null
    or deadline_category not in ('INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER', 'BIRTHDAY')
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

-- EXP-001 as in S13, with the new category among its filters. A birthday does not expire, so it is not counted
-- among what is due soon or expired (`due_count`); it is still listed.
create or replace function public.list_deadlines(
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
    or p_category is null or p_category not in ('ALL', 'INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER', 'BIRTHDAY')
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
      (select count(*)::integer from base x where x.row_status <> 'NORMAL' and x.row_category <> 'BIRTHDAY')
    from matches m
    where p_after_id is null or m.row_key collate "C" > p_after_key collate "C"
      or (m.row_key = p_after_key and m.row_id > p_after_id)
    order by m.row_key collate "C", m.row_id
    limit p_limit;
end;
$$;

-- HOM-001 as in S14: a birthday is not counted among the expiries either.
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
      where o.household_id = p_household_id and o.status <> 'DONE' and o.due_date <= today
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

-- Who is reminded of a birthday: every member who reads it now (deadline_readable asks for an active member),
-- except the person it is about.
create function zipmori_private.birthday_reminder_to(household uuid, deadline uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.user_id order by m.user_id), '{}')
  from public.deadlines d
  join public.household_memberships m on m.household_id = d.household_id
  where d.household_id = household and d.id = deadline
    and m.user_id is distinct from d.target_member_id
    and zipmori_private.deadline_readable(household, deadline, m.user_id);
$$;

-- As in S16, with a birthday going to its readers. The worker asks this again before it sends, so someone who
-- stopped reading meanwhile, or became the person it is about, gets no push (RECIPIENT_CHANGED).
create or replace function zipmori_private.reminder_recipients(household uuid, subject_kind text, subject uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select case subject_kind
    when 'TASK' then zipmori_private.task_reminder_to(household, subject)
    when 'CONSUMABLE' then array_remove(array[(
      select zipmori_private.consumable_reminder_to(c.household_id, c.assignee_id, c.created_by)
      from public.consumables c where c.household_id = household and c.id = subject)], null)
    when 'DEADLINE' then case
      when exists (select 1 from public.deadlines d
        where d.household_id = household and d.id = subject and d.category = 'BIRTHDAY')
        then zipmori_private.birthday_reminder_to(household, subject)
      else array_remove(array[zipmori_private.deadline_reminder_to(household, subject)], null)
    end
    else '{}'::uuid[]
  end;
$$;

-- As in S23-D, with a birthday's name always withheld from the push.
create or replace function zipmori_private.notification_subject(household uuid, notification_kind text, subject uuid)
returns table (title text, sensitive boolean)
language sql stable security definer set search_path = '' as $$
  select case when s.hidden then null else s.name end, s.hidden
  from (
    select c.name, false as hidden from public.consumables c
      where notification_kind = 'CONSUMABLE' and c.household_id = household and c.id = subject
    union all
    select d.title, d.visibility <> 'HOUSEHOLD' or d.category = 'BIRTHDAY' from public.deadlines d
      where notification_kind = 'DEADLINE' and d.household_id = household and d.id = subject
    union all
    select t.title, coalesce(d.visibility <> 'HOUSEHOLD', false) from public.task_occurrences o
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      left join public.deadlines d on d.household_id = t.household_id and d.id = t.deadline_id
      where notification_kind in ('TASK', 'THANKS') and o.household_id = household and o.id = subject
  ) s;
$$;

-- A birthday comes round again. Once its day has passed in its household, a birthday that repeats moves on by its
-- period (the same day next year) and its reminders are booked again, without anyone renewing it. Nobody did
-- anything, so nothing is written to the renewal history, no heart is given and the round stays. The row version
-- moves, so a form opened before it is refused as changed and cannot put the old day back. A birthday that does
-- not repeat (a lunar one, set by hand each year) stays where it is, and so does every other kind of deadline:
-- those are renewed by a person who enters the new date (D-09). The day is counted from the stored one each time,
-- so 29 February lands on the 28th in a year without it. Rows another worker holds are left to it.
create index deadlines_birthdays_to_roll on public.deadlines (expires_on)
  where category = 'BIRTHDAY' and deleted_at is null and repeat_value is not null;

create function zipmori_private.roll_birthdays(p_now timestamptz, p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  passed record;
  step interval;
  next_day date;
  turns integer;
  rolled integer := 0;
begin
  for passed in
    select d.id, d.household_id, d.expires_on, d.repeat_value, d.repeat_unit, d.schedule_version, d.reminders,
      (p_now at time zone coalesce(h.timezone, 'Asia/Seoul'))::date as today
    from public.deadlines d
    join public.households h on h.id = d.household_id and h.deleted_at is null
    where d.category = 'BIRTHDAY' and d.deleted_at is null and d.repeat_value is not null
      and d.expires_on < (p_now at time zone coalesce(h.timezone, 'Asia/Seoul'))::date
    order by d.expires_on, d.id
    limit p_limit
    for update of d skip locked
  loop
    step := case passed.repeat_unit when 'YEAR' then make_interval(years => passed.repeat_value)
      else make_interval(months => passed.repeat_value) end;
    turns := 1;
    loop
      next_day := (passed.expires_on + turns * step)::date;
      exit when next_day >= passed.today;
      turns := turns + 1;
    end loop;
    update public.deadlines d set expires_on = next_day, schedule_version = d.schedule_version + 1, version = d.version + 1,
        updated_at = now()
      where d.id = passed.id;
    perform zipmori_private.schedule_reminders(passed.household_id, 'DEADLINE', passed.id, passed.schedule_version + 1,
      next_day, passed.reminders);
    rolled := rolled + 1;
  end loop;
  return rolled;
end;
$$;

-- The worker's first step as in S16, moving the birthdays on before it takes what is due.
create or replace function public.claim_due_reminders(p_now timestamptz default now(), p_limit integer default 100)
returns table (
  reminder_id bigint, household_id uuid, subject_type text, subject_id uuid, subject_name text, sensitive boolean,
  due_on date, days_before integer, remind_at timestamptz, outcome text, recipients uuid[]
)
language plpgsql security definer set search_path = '' as $$
declare
  due_reminder zipmori_private.reminders%rowtype;
  zone text;
  verdict text;
  created bigint[];
  reached uuid[];
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 500 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  -- Moving the birthdays on must not hold up what is due. If it fails, nothing of it is kept, the reminders below
  -- are still taken, and the birthdays are tried again on the next run.
  begin
    perform zipmori_private.roll_birthdays(p_now, p_limit);
  exception when others then
    raise warning 'roll_birthdays: % (%)', sqlerrm, sqlstate;
  end;
  for due_reminder in
    select r.* from zipmori_private.reminders r
    where r.status = 'PENDING' and r.remind_at <= p_now
    order by r.remind_at, r.id
    limit p_limit
    for update skip locked
  loop
    zone := coalesce((select h.timezone from public.households h where h.id = due_reminder.household_id), 'Asia/Seoul');
    verdict := case
      when not zipmori_private.reminder_current(due_reminder) then 'CANCELLED'
      when (p_now at time zone zone)::date > (due_reminder.remind_at at time zone zone)::date then 'EXPIRED'
      else 'PROCESSED'
    end;
    created := '{}';
    reached := '{}';
    if verdict = 'PROCESSED' then
      with added as (
        insert into public.notifications (household_id, recipient_id, kind, subject_id, reminder_id, due_on, days_before, created_at)
          select due_reminder.household_id, t.user_id, due_reminder.subject_type, due_reminder.subject_id, due_reminder.id,
            due_reminder.due_on, due_reminder.days_before, p_now
          from unnest(zipmori_private.reminder_recipients(due_reminder.household_id, due_reminder.subject_type,
            due_reminder.subject_id)) as t(user_id)
          where zipmori_private.notification_readable(due_reminder.household_id, due_reminder.subject_type,
              due_reminder.subject_id, t.user_id)
            and zipmori_private.wants_notification(t.user_id, due_reminder.subject_type)
          order by t.user_id
          on conflict do nothing
          returning id, recipient_id
      )
      select coalesce(array_agg(a.id order by a.id), '{}'), coalesce(array_agg(a.recipient_id order by a.recipient_id), '{}')
        into created, reached from added a;
      perform zipmori_private.queue_pushes(created, p_now);
    end if;
    update zipmori_private.reminders r set status = verdict, processed_at = now() where r.id = due_reminder.id;
    reminder_id := due_reminder.id;
    household_id := due_reminder.household_id;
    subject_type := due_reminder.subject_type;
    subject_id := due_reminder.subject_id;
    select s.title, s.sensitive into subject_name, sensitive
      from zipmori_private.notification_subject(due_reminder.household_id, due_reminder.subject_type, due_reminder.subject_id) s;
    sensitive := coalesce(sensitive, false);
    due_on := due_reminder.due_on;
    days_before := due_reminder.days_before;
    remind_at := due_reminder.remind_at;
    outcome := verdict;
    recipients := reached;
    return next;
  end loop;
end;
$$;

-- COM-004 as in S23-D, with the category of the deadline a reminder is about, so that the inbox says a birthday
-- and not an expiry. The result gains a column, so the function is made again with the callers it had. It still
-- reads through row security: a category comes only where the title does.
drop function public.list_notifications(uuid, text, boolean, timestamptz, bigint, integer);
create function public.list_notifications(
  p_household_id uuid, p_kind text default 'ALL', p_unread_only boolean default false,
  p_before_at timestamptz default null, p_before_id bigint default null, p_limit integer default 20
) returns table (
  id bigint, kind text, subject_id uuid, due_on date, days_before integer, shown_at timestamptz, read_at timestamptz,
  snoozed boolean, title text, source_state text, due_time time, activity_kind text, actor_id uuid, category text
)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_household_id is null or p_kind is null or p_kind not in ('ALL', 'TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS')
    or p_unread_only is null or p_limit is null or p_limit not between 1 and 50
    or (p_before_at is null) <> (p_before_id is null) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return query
    select n.id, n.kind, n.subject_id, n.due_on, n.days_before, n.shown_at, n.read_at, n.snoozed_until is not null,
      case n.kind
        when 'TASK' then (select t.title from public.task_occurrences o
          join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
          where o.household_id = n.household_id and o.id = n.subject_id)
        when 'CONSUMABLE' then (select c.name from public.consumables c where c.household_id = n.household_id and c.id = n.subject_id)
        when 'DEADLINE' then (select d.title from public.deadlines d where d.household_id = n.household_id and d.id = n.subject_id)
        when 'THANKS' then (select t.title from public.task_occurrences o
          join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
          where o.household_id = n.household_id and o.id = n.subject_id)
      end,
      zipmori_private.notification_source_state(n),
      case when n.kind = 'TASK' then (select o.due_time from public.task_occurrences o
        where o.household_id = n.household_id and o.id = n.subject_id) end,
      a.kind, coalesce(a.actor_id, zipmori_private.thanks_sender(n.thanks_id)),
      case when n.kind = 'DEADLINE' then (select d.category from public.deadlines d
        where d.household_id = n.household_id and d.id = n.subject_id) end
    from public.notifications n
    left join public.household_activity a on a.id = n.activity_id
    where n.recipient_id = auth.uid() and n.household_id = p_household_id
      and (p_kind = 'ALL' or n.kind = p_kind)
      and (not p_unread_only or n.read_at is null)
      and (p_before_at is null or (n.shown_at, n.id) < (p_before_at, p_before_id))
    order by n.shown_at desc, n.id desc
    limit p_limit;
end;
$$;

revoke all on function zipmori_private.birthday_reminder_to(uuid, uuid), zipmori_private.roll_birthdays(timestamptz, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.list_notifications(uuid, text, boolean, timestamptz, bigint, integer) from public, anon, service_role;
grant execute on function public.list_notifications(uuid, text, boolean, timestamptz, bigint, integer) to authenticated;
