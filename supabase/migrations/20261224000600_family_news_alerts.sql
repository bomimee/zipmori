-- S23-J-B: the week's family news on Sunday evening (user decision 2026-12-23 "모두 적용해줘"; the rules below are
-- proposals). Once a household's Sunday reaches 19:00 on its own clock, each member who wants it gets one inbox row
-- of the new kind NEWS and one push, if anything was done together that week (S23-J-A, `family_week`). A week with
-- nothing in it sends nothing, and a Sunday evening the worker missed is not made up on Monday. The push goes
-- through the S16 queue as any other: the push switch and quiet hours apply. The news has its own switch in
-- SET-002, on unless turned off, and like the S23-J-A screen it names nobody.

-- SET-002: the switch. Rows kept before this keep every other value and have it on.
alter table public.notification_settings add column news_enabled boolean not null default true;

-- An inbox row of the news is about no one thing: no subject, reminder, activity or thanks. Its `due_on` is the
-- Monday of its week, and a member has at most one for each week of each household.
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS', 'NEWS'));
alter table public.notifications drop constraint notifications_source;
alter table public.notifications add constraint notifications_source check (
  (kind = 'FAMILY') = (activity_id is not null) and (kind = 'THANKS') = (thanks_id is not null)
  and (kind in ('FAMILY', 'THANKS', 'NEWS')) = (reminder_id is null) and (kind in ('FAMILY', 'NEWS')) = (subject_id is null)
  and (kind <> 'NEWS' or (due_on is not null and extract(isodow from due_on) = 1 and days_before is null)));
create unique index notifications_one_news_a_week on public.notifications (household_id, recipient_id, due_on)
  where kind = 'NEWS';

-- Each household's week is looked at once, on its Sunday evening, whether or not there was news to send. Nothing
-- here is about a person.
create table zipmori_private.family_news_weeks (
  household_id uuid not null references public.households(id) on delete cascade,
  week_from date not null check (extract(isodow from week_from) = 1),
  sent boolean not null,
  looked_at timestamptz not null,
  primary key (household_id, week_from)
);
alter table zipmori_private.family_news_weeks enable row level security;
revoke all on zipmori_private.family_news_weeks from public, anon, authenticated, service_role;

-- Who may see a notification: the news is read by every member, as family activity is.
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
      else false
    end;
$$;

-- The news is wanted unless its switch is off.
create or replace function zipmori_private.wants_notification(reader uuid, notification_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case notification_kind
      when 'TASK' then coalesce(s.task_enabled, true)
      when 'CONSUMABLE' then coalesce(s.consumable_enabled, true)
      when 'DEADLINE' then coalesce(s.deadline_enabled, true)
      when 'FAMILY' then coalesce(s.family_activity_enabled, false)
      when 'THANKS' then true
      when 'NEWS' then coalesce(s.news_enabled, true)
      else false
    end
  from (select reader as user_id) u
  left join public.notification_settings s on s.user_id = u.user_id;
$$;

-- COM-004: `NEWS` filters to the news. Its rows have no title, state or actor; `due_on` says which week.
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
    or p_kind not in ('ALL', 'TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS', 'NEWS')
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

-- The news has nothing to come back to, as family activity and a thanks have not.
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

-- SET-002 with the news switch. Both are made again because what they return gains a column; the save that takes
-- nine values stays for an app that does not know the switch, and leaves it as it is.
drop function public.save_notification_settings(integer, boolean, boolean, boolean, boolean, boolean, boolean, time, time);
drop function public.get_notification_settings();
create function public.get_notification_settings()
returns table (
  push_enabled boolean, task_enabled boolean, consumable_enabled boolean, deadline_enabled boolean,
  family_activity_enabled boolean, quiet_enabled boolean, quiet_start time, quiet_end time, version integer,
  news_enabled boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'NOT_SIGNED_IN';
  end if;
  return query
    select coalesce(s.push_enabled, true), coalesce(s.task_enabled, true), coalesce(s.consumable_enabled, true),
      coalesce(s.deadline_enabled, true), coalesce(s.family_activity_enabled, false), coalesce(s.quiet_enabled, false),
      coalesce(s.quiet_start, time '22:00'), coalesce(s.quiet_end, time '08:00'), coalesce(s.version, 0),
      coalesce(s.news_enabled, true)
    from (select auth.uid() as user_id) u
    left join public.notification_settings s on s.user_id = u.user_id;
end;
$$;
create function public.save_notification_settings(
  p_expected_version integer, p_push_enabled boolean, p_task_enabled boolean, p_consumable_enabled boolean,
  p_deadline_enabled boolean, p_family_activity_enabled boolean, p_quiet_enabled boolean, p_quiet_start time, p_quiet_end time,
  p_news_enabled boolean
) returns table (
  push_enabled boolean, task_enabled boolean, consumable_enabled boolean, deadline_enabled boolean,
  family_activity_enabled boolean, quiet_enabled boolean, quiet_start time, quiet_end time, version integer,
  news_enabled boolean
)
language plpgsql security definer set search_path = '' as $$
declare
  reader uuid := auth.uid();
  current_version integer;
begin
  if reader is null then
    raise exception using errcode = '42501', message = 'NOT_SIGNED_IN';
  end if;
  if p_expected_version is null or p_expected_version < 0 or p_push_enabled is null or p_task_enabled is null
    or p_consumable_enabled is null or p_deadline_enabled is null or p_family_activity_enabled is null
    or p_quiet_enabled is null or p_quiet_start is null or p_quiet_end is null or p_news_enabled is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if p_quiet_start = p_quiet_end or extract(second from p_quiet_start) <> 0 or extract(second from p_quiet_end) <> 0 then
    raise exception using errcode = '22023', message = 'QUIET_WINDOW';
  end if;
  select s.version into current_version from public.notification_settings s where s.user_id = reader for update;
  if coalesce(current_version, 0) <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'SETTINGS_CHANGED';
  end if;
  insert into public.notification_settings as s (user_id, push_enabled, task_enabled, consumable_enabled, deadline_enabled,
      family_activity_enabled, quiet_enabled, quiet_start, quiet_end, news_enabled)
    values (reader, p_push_enabled, p_task_enabled, p_consumable_enabled, p_deadline_enabled, p_family_activity_enabled,
      p_quiet_enabled, p_quiet_start, p_quiet_end, p_news_enabled)
    on conflict (user_id) do update set push_enabled = excluded.push_enabled, task_enabled = excluded.task_enabled,
      consumable_enabled = excluded.consumable_enabled, deadline_enabled = excluded.deadline_enabled,
      family_activity_enabled = excluded.family_activity_enabled, quiet_enabled = excluded.quiet_enabled,
      quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end, news_enabled = excluded.news_enabled,
      version = s.version + 1, updated_at = now();
  return query select * from public.get_notification_settings();
end;
$$;
-- The switch as it is now; the version check of the save above turns away a change made since it was read.
create function public.save_notification_settings(
  p_expected_version integer, p_push_enabled boolean, p_task_enabled boolean, p_consumable_enabled boolean,
  p_deadline_enabled boolean, p_family_activity_enabled boolean, p_quiet_enabled boolean, p_quiet_start time, p_quiet_end time
) returns table (
  push_enabled boolean, task_enabled boolean, consumable_enabled boolean, deadline_enabled boolean,
  family_activity_enabled boolean, quiet_enabled boolean, quiet_start time, quiet_end time, version integer,
  news_enabled boolean
)
language sql security definer set search_path = '' as $$
  select * from public.save_notification_settings(p_expected_version, p_push_enabled, p_task_enabled,
    p_consumable_enabled, p_deadline_enabled, p_family_activity_enabled, p_quiet_enabled, p_quiet_start, p_quiet_end,
    coalesce((select s.news_enabled from public.notification_settings s where s.user_id = auth.uid()), true));
$$;

-- The worker's step for the news. Takes the households whose Sunday has reached 19:00 on their own clock and whose
-- week was not looked at yet (skipping those a command or another worker holds; the lock leaves inserts that only
-- check the household alone), and in the same transaction either gives each member who wants it an inbox row and a
-- push job (SENT) or, for a week with nothing in it, nothing (EMPTY). Either way the week is marked looked at, so it
-- is looked at once. Members are decided now: someone who left (who may no longer read it), or who turned the switch
-- off, gets nothing. `p_now` is the worker's clock (tests move it).
create function public.queue_family_news(p_now timestamptz default now(), p_limit integer default 100)
returns table (household_id uuid, week_from date, outcome text, recipients uuid[])
language plpgsql security definer set search_path = '' as $$
declare
  home record;
  week jsonb;
  created bigint[];
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 500 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  for home in
    select h.id, h.timezone, (p_now at time zone h.timezone)::date - 6 as monday
    from public.households h
    where h.deleted_at is null
      and extract(isodow from (p_now at time zone h.timezone)) = 7
      and (p_now at time zone h.timezone)::time >= time '19:00'
      and not exists (select 1 from zipmori_private.family_news_weeks w
        where w.household_id = h.id and w.week_from = (p_now at time zone h.timezone)::date - 6)
    order by h.id
    limit p_limit
    for no key update of h skip locked
  loop
    week := zipmori_private.family_week(home.id, home.monday, home.timezone);
    recipients := '{}';
    outcome := 'EMPTY';
    if (week ->> 'tasks_done')::integer + (week ->> 'replaced')::integer + (week ->> 'renewed')::integer
        + (week ->> 'bought')::integer + (week ->> 'items_added')::integer + (week ->> 'thanks')::integer > 0
      or jsonb_array_length(week -> 'wishes') > 0 or jsonb_array_length(week -> 'stickers') > 0 then
      with made as (
        insert into public.notifications (household_id, recipient_id, kind, due_on, created_at)
          select home.id, m.user_id, 'NEWS', home.monday, p_now
          from public.household_memberships m
          where m.household_id = home.id
            and zipmori_private.notification_readable(home.id, 'NEWS', null, m.user_id)
            and zipmori_private.wants_notification(m.user_id, 'NEWS')
          on conflict do nothing
          returning id, recipient_id
      )
      select array_agg(made.id), coalesce(array_agg(made.recipient_id order by made.recipient_id), '{}')
        into created, recipients from made;
      perform zipmori_private.queue_pushes(created, p_now);
      outcome := 'SENT';
    end if;
    insert into zipmori_private.family_news_weeks (household_id, week_from, sent, looked_at)
      values (home.id, home.monday, outcome = 'SENT', p_now)
      on conflict on constraint family_news_weeks_pkey do nothing;
    household_id := home.id;
    week_from := home.monday;
    return next;
  end loop;
end;
$$;

revoke all on function public.get_notification_settings() from public, anon, service_role;
revoke all on function public.save_notification_settings(integer, boolean, boolean, boolean, boolean, boolean, boolean, time, time, boolean)
  from public, anon, service_role;
revoke all on function public.save_notification_settings(integer, boolean, boolean, boolean, boolean, boolean, boolean, time, time)
  from public, anon, service_role;
grant execute on function public.get_notification_settings() to authenticated;
grant execute on function public.save_notification_settings(integer, boolean, boolean, boolean, boolean, boolean, boolean, time, time, boolean)
  to authenticated;
grant execute on function public.save_notification_settings(integer, boolean, boolean, boolean, boolean, boolean, boolean, time, time)
  to authenticated;
revoke all on function public.queue_family_news(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.queue_family_news(timestamptz, integer) to service_role;
