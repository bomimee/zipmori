-- S24-B-B: a notice about the fridge three days before a use-by date and on the day itself (user decision 2026-12-28
-- "냉장고 제안대로 진행해"; the rules below are proposals). Once a household's day reaches 09:00 on its own clock, each
-- member who wants it gets one inbox row and one push of the new kind FRIDGE for what is due that day, and one for
-- what is due in three days. What shares a date shares a notice. Food put in later that day is not told about at
-- once, and a day the worker missed is not made up. The switch is the one for expiry dates and birthdays in SET-002;
-- the push switch and quiet hours apply as to any other.

-- An inbox row of the fridge is about a date, not one food: no subject, reminder, activity or thanks. A member has at
-- most one for each date and notice of each household.
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS', 'NEWS', 'FRIDGE'));
alter table public.notifications drop constraint notifications_source;
alter table public.notifications add constraint notifications_source check (
  (kind = 'FAMILY') = (activity_id is not null) and (kind = 'THANKS') = (thanks_id is not null)
  and (kind in ('FAMILY', 'THANKS', 'FRIDGE', 'NEWS')) = (reminder_id is null)
  and (kind in ('FAMILY', 'FRIDGE', 'NEWS')) = (subject_id is null)
  and (kind <> 'NEWS' or (due_on is not null and extract(isodow from due_on) = 1 and days_before is null))
  and (kind <> 'FRIDGE' or (due_on is not null and days_before is not null and days_before in (0, 3))));
create unique index notifications_one_fridge_notice on public.notifications (household_id, recipient_id, due_on, days_before)
  where kind = 'FRIDGE';

-- The last day each household's fridge was looked at, whether or not there was something to tell. Nothing here is
-- about a person.
create table zipmori_private.fridge_days (
  household_id uuid primary key references public.households(id) on delete cascade,
  looked_on date not null,
  looked_at timestamptz not null
);
alter table zipmori_private.fridge_days enable row level security;
revoke all on zipmori_private.fridge_days from public, anon, authenticated, service_role;

-- What the household has with that use-by date, in the words of a notice: "우유", or "우유 외 1개" for more than one,
-- the oldest first. Null when there is nothing (any more). A signed-in reader is answered for their own household only.
create function zipmori_private.fridge_due_title(household uuid, day date) returns text
language sql stable security definer set search_path = '' as $$
  select (array_agg(f.title order by f.created_at, f.id))[1]
    || case when count(*) > 1 then ' 외 ' || (count(*) - 1) || '개' else '' end
  from zipmori_private.fridge_items f
  where f.household_id = household and f.use_by = day
    and (auth.uid() is null or zipmori_private.household_role(household) is not null);
$$;

-- Who may see a notification: a notice of the fridge is read by every member, as the fridge is.
create or replace function zipmori_private.notification_readable(household uuid, notification_kind text, subject uuid, reader uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from public.household_memberships m
      join public.households h on h.id = m.household_id and h.deleted_at is null
      where m.household_id = household and m.user_id = reader and m.removed_at is null)
    and case notification_kind
      when 'TASK' then exists (
        select 1 from public.task_occurrences o
        join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
        where o.household_id = household and o.id = subject
          and (t.deadline_id is null or zipmori_private.deadline_readable(household, t.deadline_id, reader)))
      when 'DEADLINE' then zipmori_private.deadline_readable(household, subject, reader)
      when 'CONSUMABLE' then exists (select 1 from public.consumables c where c.household_id = household and c.id = subject)
      when 'THANKS' then exists (
        select 1 from public.task_occurrences o
        join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
        where o.household_id = household and o.id = subject
          and (t.deadline_id is null or zipmori_private.deadline_readable(household, t.deadline_id, reader)))
      when 'FAMILY' then true
      when 'NEWS' then true
      when 'FRIDGE' then true
      else false
    end;
$$;

-- A notice of the fridge goes by the switch for expiry dates.
create or replace function zipmori_private.wants_notification(reader uuid, notification_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case notification_kind
      when 'TASK' then coalesce(s.task_enabled, true)
      when 'CONSUMABLE' then coalesce(s.consumable_enabled, true)
      when 'DEADLINE' then coalesce(s.deadline_enabled, true)
      when 'FAMILY' then coalesce(s.family_activity_enabled, false)
      when 'THANKS' then true
      when 'NEWS' then coalesce(s.news_enabled, true)
      when 'FRIDGE' then coalesce(s.deadline_enabled, true)
      else false
    end
  from (select reader as user_id) u
  left join public.notification_settings s on s.user_id = u.user_id;
$$;

-- A notice of the fridge is open while something with its date is still there.
create or replace function zipmori_private.notification_source_state(note public.notifications) returns text
language sql stable set search_path = '' as $$
  select case note.kind
    when 'TASK' then coalesce((select case when o.status = 'DONE' then 'DONE' else 'OPEN' end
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

-- COM-004: `FRIDGE` filters to the fridge. Its title is what is there with that date now.
create or replace function public.list_notifications(
  p_household_id uuid, p_kind text default 'ALL', p_unread_only boolean default false,
  p_before_at timestamptz default null, p_before_id bigint default null, p_limit integer default 20
) returns table (
  id bigint, kind text, subject_id uuid, due_on date, days_before integer, shown_at timestamptz, read_at timestamptz,
  snoozed boolean, title text, source_state text, due_time time, activity_kind text, actor_id uuid, category text
)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_household_id is null or p_kind is null
    or (p_kind not in ('ALL', 'TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS', 'NEWS') and p_kind <> 'FRIDGE')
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
        when 'FRIDGE' then zipmori_private.fridge_due_title(n.household_id, n.due_on)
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

-- A notice of the fridge has a day; the day after it is about something else.
create or replace function public.snooze_notification(p_notification_id bigint, p_until timestamptz default null)
returns table (notification_id bigint, snoozed_until timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  reader uuid := auth.uid();
  note public.notifications%rowtype;
  wake_at timestamptz := coalesce(p_until, now() + interval '1 day');
begin
  if p_notification_id is null or wake_at <= now() or wake_at > now() + interval '30 days' then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  select n.* into note from public.notifications n
    where n.id = p_notification_id and n.recipient_id = reader
      and (n.snoozed_until is null or n.snoozed_until <= now())
      and zipmori_private.notification_readable(n.household_id, n.kind, n.subject_id, reader)
    for update;
  if note.id is null then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  if note.kind = 'FRIDGE' then
    raise exception 'NOT_SNOOZABLE' using errcode = '22023';
  end if;
  if note.kind in ('FAMILY', 'THANKS') or note.kind = 'NEWS' then
    raise exception using errcode = '22023', message = 'NOT_SNOOZABLE';
  end if;
  if zipmori_private.notification_source_state(note) <> 'OPEN' then
    raise exception using errcode = 'PT409', message = 'SOURCE_CHANGED';
  end if;
  update public.notifications n set snoozed_until = wake_at, read_at = null where n.id = note.id;
  -- The one push job of this row is queued again; an earlier send's unread Expo receipts are not read.
  insert into zipmori_private.push_jobs (notification_id, status, send_after, expires_at)
    values (note.id, 'PENDING', wake_at, wake_at + interval '1 day')
    on conflict on constraint push_jobs_one_per_notification do update set
      status = 'PENDING', send_after = excluded.send_after, expires_at = excluded.expires_at, attempts = 0,
      lease_id = null, leased_until = null, reason = null, tickets = null, receipts = null, receipts_checked_at = null,
      finished_at = null, updated_at = now();
  notification_id := note.id;
  snoozed_until := wake_at;
  return next;
end;
$$;

-- As in S23-D, with what a notice of the fridge needs before it is sent: something with its date is still there, and
-- it is still the day it was made for.
create or replace function public.claim_push_jobs(
  p_now timestamptz default now(), p_limit integer default 100, p_lease_seconds integer default 120
) returns table (
  job_id bigint, lease_id uuid, attempt integer, notification_id bigint, household_id uuid, kind text, subject_id uuid,
  title text, sensitive boolean, due_on date, days_before integer, due_time time, activity_kind text, actor_name text,
  tokens text[]
)
language plpgsql security definer set search_path = '' as $$
declare
  job zipmori_private.push_jobs%rowtype;
  note public.notifications%rowtype;
  booked zipmori_private.reminders%rowtype;
  verdict text;
  deferred timestamptz;
  devices text[];
  lease uuid;
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 500
    or p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  for job in
    select j.* from zipmori_private.push_jobs j
    where (j.status = 'PENDING' and j.send_after <= p_now) or (j.status = 'SENDING' and j.leased_until <= p_now)
    order by j.id
    limit p_limit
    for update skip locked
  loop
    select n.* into note from public.notifications n where n.id = job.notification_id;
    booked := null;
    if note.reminder_id is not null then
      select r.* into booked from zipmori_private.reminders r where r.id = note.reminder_id;
    end if;
    verdict := case
      when job.attempts >= 5 then 'LEASE_EXPIRED'
      when p_now >= job.expires_at then 'STALE'
      when not zipmori_private.notification_readable(note.household_id, note.kind, note.subject_id, note.recipient_id)
        then 'NO_ACCESS'
      when note.reminder_id is not null and not zipmori_private.reminder_current(booked) then 'SOURCE_CHANGED'
      when note.reminder_id is not null and not (note.recipient_id = any(
        zipmori_private.reminder_recipients(note.household_id, note.kind, note.subject_id))) then 'RECIPIENT_CHANGED'
      -- S24-B-B: eaten or given another date since, or held back past the day its words are about.
      when note.kind = 'FRIDGE' and zipmori_private.fridge_due_title(note.household_id, note.due_on) is null then 'SOURCE_CHANGED'
      when note.kind = 'FRIDGE' and note.due_on - note.days_before <> (select (p_now at time zone h.timezone)::date
        from public.households h where h.id = note.household_id) then 'STALE'
      when not zipmori_private.wants_notification(note.recipient_id, note.kind) then 'TYPE_OFF'
      when not zipmori_private.push_allowed(note.recipient_id) then 'PUSH_OFF'
    end;
    if verdict is null then
      deferred := zipmori_private.push_time(note.recipient_id, note.household_id, p_now);
      if deferred > p_now then
        verdict := 'QUIET';
      else
        select coalesce(array_agg(d.token order by d.created_at, d.token), '{}') into devices
          from zipmori_private.push_tokens d where d.user_id = note.recipient_id and d.disabled_at is null;
        if cardinality(devices) = 0 then verdict := 'NO_DEVICE'; end if;
      end if;
    end if;
    if verdict = 'QUIET' then
      update zipmori_private.push_jobs j set status = 'PENDING', send_after = deferred, lease_id = null, leased_until = null,
          updated_at = now()
        where j.id = job.id;
    elsif verdict is not null then
      update zipmori_private.push_jobs j set
          status = case when verdict = 'LEASE_EXPIRED' then 'FAILED'
            when verdict in ('NO_ACCESS', 'SOURCE_CHANGED', 'RECIPIENT_CHANGED') then 'CANCELLED' else 'SKIPPED' end,
          reason = verdict, lease_id = null, leased_until = null, finished_at = p_now, updated_at = now()
        where j.id = job.id;
    else
      lease := gen_random_uuid();
      update zipmori_private.push_jobs j set status = 'SENDING', lease_id = lease,
          leased_until = p_now + make_interval(secs => p_lease_seconds), attempts = j.attempts + 1, updated_at = now()
        where j.id = job.id;
      job_id := job.id;
      lease_id := lease;
      attempt := job.attempts + 1;
      notification_id := note.id;
      household_id := note.household_id;
      kind := note.kind;
      subject_id := note.subject_id;
      title := null;
      sensitive := false;
      select s.title, s.sensitive into title, sensitive
        from zipmori_private.notification_subject(note.household_id, note.kind, note.subject_id) s;
      sensitive := coalesce(sensitive, false);
      if note.kind = 'FRIDGE' then title := zipmori_private.fridge_due_title(note.household_id, note.due_on); end if;
      due_on := note.due_on;
      days_before := note.days_before;
      due_time := case when note.kind = 'TASK' then
        (select o.due_time from public.task_occurrences o where o.household_id = note.household_id and o.id = note.subject_id) end;
      activity_kind := (select a.kind from public.household_activity a where a.id = note.activity_id);
      actor_name := coalesce(
        (select p.display_name from public.household_activity a
          join public.profiles p on p.user_id = a.actor_id where a.id = note.activity_id),
        (select p.display_name from zipmori_private.task_thanks k
          join public.profiles p on p.user_id = k.sender_id where k.id = note.thanks_id));
      tokens := devices;
      return next;
    end if;
  end loop;
end;
$$;

-- The worker's step for the fridge. Takes the households whose day has reached 09:00 on their own clock and whose
-- fridge was not looked at yet that day (skipping those a command or another worker holds), and in the same
-- transaction gives each member who wants it an inbox row and a push job for what is due today and for what is due
-- in three days (SENT), or nothing (EMPTY). Either way the day is marked looked at. Members are decided now. `p_now`
-- is the worker's clock (tests move it).
create function public.queue_fridge_alerts(p_now timestamptz default now(), p_limit integer default 100)
returns table (household_id uuid, looked_on date, outcome text, recipients uuid[])
language plpgsql security definer set search_path = '' as $$
declare
  home record;
  created bigint[];
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 500 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  for home in
    select h.id, (p_now at time zone h.timezone)::date as today
    from public.households h
    where h.deleted_at is null
      and (p_now at time zone h.timezone)::time >= time '09:00'
      and not exists (select 1 from zipmori_private.fridge_days d
        where d.household_id = h.id and d.looked_on >= (p_now at time zone h.timezone)::date)
    order by h.id
    limit p_limit
    for no key update of h skip locked
  loop
    with made as (
      insert into public.notifications (household_id, recipient_id, kind, due_on, days_before, created_at)
        select home.id, m.user_id, 'FRIDGE', home.today + notice.days, notice.days, p_now
        from (values (0), (3)) as notice(days)
        cross join public.household_memberships m
        where m.household_id = home.id
          and zipmori_private.fridge_due_title(home.id, home.today + notice.days) is not null
          and zipmori_private.notification_readable(home.id, 'FRIDGE', null, m.user_id)
          and zipmori_private.wants_notification(m.user_id, 'FRIDGE')
        order by notice.days, m.user_id
        on conflict do nothing
        returning id, recipient_id
    )
    select array_agg(made.id), coalesce(array_agg(made.recipient_id order by made.id), '{}')
      into created, recipients from made;
    perform zipmori_private.queue_pushes(created, p_now);
    insert into zipmori_private.fridge_days as d (household_id, looked_on, looked_at) values (home.id, home.today, p_now)
      on conflict on constraint fridge_days_pkey do update set looked_on = excluded.looked_on, looked_at = excluded.looked_at;
    household_id := home.id;
    looked_on := home.today;
    outcome := case when cardinality(recipients) > 0 then 'SENT' else 'EMPTY' end;
    return next;
  end loop;
end;
$$;

revoke all on function zipmori_private.fridge_due_title(uuid, date) from public, anon, service_role;
grant execute on function zipmori_private.fridge_due_title(uuid, date) to authenticated;
revoke all on function public.queue_fridge_alerts(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.queue_fridge_alerts(timestamptz, integer) to service_role;
