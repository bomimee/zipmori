-- S16: server notification scheduling and retry (server only; the COM-004 inbox and SET-002 screens are S17).
-- Flow: commands book reminders (S12 consumables, S13 deadlines and, from here, task occurrences) in the
-- reminder outbox. The worker (service_role) turns due reminders and family activity into one inbox row per
-- recipient (public.notifications: one per event and recipient, so a repeated or concurrent run adds none)
-- and one push job each. Push jobs are leased, sent through Expo and finished with their tickets (the
-- delivery receipts); Expo receipts are read later. Each step checks again, at its own time, who may still
-- receive it: membership, the source ACL, the source's current schedule and the recipient's settings.
-- Policies: P-04, D-06, D-07, D-08, D-12 and the S16 decisions in docs/DECISIONS.md.

-- Task occurrences join the reminder outbox; a reminder found a day late is EXPIRED, never sent (D-06).
alter table zipmori_private.reminders drop constraint reminders_subject_type_check;
alter table zipmori_private.reminders add constraint reminders_subject_type_check
  check (subject_type in ('CONSUMABLE', 'DEADLINE', 'TASK'));
alter table zipmori_private.reminders drop constraint reminders_status_check;
alter table zipmori_private.reminders add constraint reminders_status_check
  check (status in ('PENDING', 'PROCESSED', 'CANCELLED', 'EXPIRED'));
-- At most one pending reminder per source and offset. The booking functions already void older schedules
-- first; this makes it a rule (older duplicates, if any, are voided before the index is built).
update zipmori_private.reminders r set status = 'CANCELLED', processed_at = now()
  where r.status = 'PENDING' and exists (select 1 from zipmori_private.reminders n
    where n.subject_type = r.subject_type and n.subject_id = r.subject_id and n.days_before = r.days_before
      and n.status = 'PENDING' and n.schedule_version > r.schedule_version);
create unique index reminders_one_pending on zipmori_private.reminders (subject_type, subject_id, days_before)
  where status = 'PENDING';

-- SET-002, one row per person once S17 saves it; no row means these defaults.
create table public.notification_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  push_enabled boolean not null default true,
  task_enabled boolean not null default true,
  consumable_enabled boolean not null default true,
  deadline_enabled boolean not null default true,
  family_activity_enabled boolean not null default false,
  -- D-07: off by default, 22:00-08:00 when turned on; the window may cross midnight. Household wall clock.
  quiet_enabled boolean not null default false,
  quiet_start time not null default '22:00',
  quiet_end time not null default '08:00',
  version integer not null default 1 check (version > 0),
  updated_at timestamptz not null default now(),
  constraint notification_settings_quiet_window check (
    quiet_start <> quiet_end and extract(second from quiet_start) = 0 and extract(second from quiet_end) = 0)
);

-- Expo push tokens. Registered by S17; read only by the worker functions.
create table zipmori_private.push_tokens (
  token text primary key check (char_length(token) between 1 and 512),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('ios', 'android', 'web')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  disabled_at timestamptz,
  disabled_reason text,
  constraint push_tokens_disabled_state check ((disabled_at is null) = (disabled_reason is null))
);
create index push_tokens_active on zipmori_private.push_tokens (user_id) where disabled_at is null;

-- COM-004 rows: one per recipient and event. No title is copied: readers see the source as it is now.
create table public.notifications (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households(id),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY')),
  -- The task occurrence, consumable or deadline; null for family activity.
  subject_id uuid,
  reminder_id bigint references zipmori_private.reminders(id),
  activity_id uuid references public.household_activity(id),
  due_on date,
  days_before integer,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint notifications_member foreign key (household_id, recipient_id)
    references public.household_memberships (household_id, user_id),
  constraint notifications_one_per_reminder unique (reminder_id, recipient_id),
  constraint notifications_one_per_activity unique (activity_id, recipient_id),
  constraint notifications_source check (
    (kind = 'FAMILY') = (activity_id is not null) and (activity_id is null) = (reminder_id is not null)
    and (kind = 'FAMILY') = (subject_id is null))
);
create index notifications_inbox on public.notifications (recipient_id, created_at desc, id desc);
create index notifications_by_household on public.notifications (household_id, recipient_id);

-- One push per inbox row. PENDING waits for send_after (quiet hours, retry backoff); SENDING is leased to one
-- worker until leased_until, after which another worker may take it again (crash recovery).
create table zipmori_private.push_jobs (
  id bigint generated always as identity primary key,
  notification_id bigint not null references public.notifications(id) on delete cascade,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED', 'CANCELLED')),
  send_after timestamptz not null,
  -- D-06: a push not sent within a day of its event is dropped.
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  lease_id uuid,
  leased_until timestamptz,
  -- Why it was skipped, cancelled or failed, or the last error before a retry. Never a token or a title.
  reason text check (char_length(reason) <= 500),
  -- Expo push tickets per token: the delivery receipt of the send, then the Expo receipts read later.
  tickets jsonb check (jsonb_typeof(tickets) = 'array'),
  receipts jsonb check (jsonb_typeof(receipts) = 'object'),
  receipts_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint push_jobs_one_per_notification unique (notification_id),
  constraint push_jobs_lease check ((status = 'SENDING') = (lease_id is not null and leased_until is not null)),
  constraint push_jobs_finished check ((status in ('PENDING', 'SENDING')) = (finished_at is null))
);
create index push_jobs_due on zipmori_private.push_jobs (send_after, id) where status = 'PENDING';
create index push_jobs_leased on zipmori_private.push_jobs (leased_until, id) where status = 'SENDING';
create index push_jobs_unread_receipts on zipmori_private.push_jobs (finished_at, id)
  where status = 'SENT' and receipts_checked_at is null;

-- The observability log: one row per worker run with its counts (never tokens, titles or people).
create table zipmori_private.notification_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null,
  finished_at timestamptz,
  stats jsonb check (jsonb_typeof(stats) = 'object'),
  error text check (char_length(error) <= 500)
);
create index notification_runs_by_start on zipmori_private.notification_runs (started_at);

-- Whether `reader` may see a notification about this source now: an active member of a live household and,
-- for tasks and deadlines, a reader under the S13 ACL. A deleted source keeps its ACL; it is not widened.
create function zipmori_private.notification_readable(household uuid, notification_kind text, subject uuid, reader uuid)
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
      when 'FAMILY' then true
      else false
    end;
$$;

-- The caller's view, for the read policy. Whether someone else may read is never asked by the app.
create function zipmori_private.notification_visible(household uuid, notification_kind text, subject uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select zipmori_private.notification_readable(household, notification_kind, subject, auth.uid());
$$;

alter table public.notification_settings enable row level security;
alter table public.notifications enable row level security;
alter table zipmori_private.push_tokens enable row level security;
alter table zipmori_private.push_jobs enable row level security;
alter table zipmori_private.notification_runs enable row level security;
revoke all on public.notification_settings, public.notifications from public, anon, authenticated;
revoke all on zipmori_private.push_tokens, zipmori_private.push_jobs, zipmori_private.notification_runs
  from public, anon, authenticated, service_role;
grant select on public.notification_settings, public.notifications to authenticated;
create policy read_own_notification_settings on public.notification_settings for select to authenticated
  using (user_id = auth.uid());
create policy read_own_notifications on public.notifications for select to authenticated
  using (recipient_id = auth.uid() and zipmori_private.notification_visible(household_id, kind, subject_id));

-- SET-002 type toggles; a kind turned off gets no inbox row and no push.
create function zipmori_private.wants_notification(reader uuid, notification_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case notification_kind
      when 'TASK' then coalesce(s.task_enabled, true)
      when 'CONSUMABLE' then coalesce(s.consumable_enabled, true)
      when 'DEADLINE' then coalesce(s.deadline_enabled, true)
      when 'FAMILY' then coalesce(s.family_activity_enabled, false)
      else false
    end
  from (select reader as user_id) u
  left join public.notification_settings s on s.user_id = u.user_id;
$$;

-- SET002_PushEnabled: off keeps the inbox row and skips the push.
create function zipmori_private.push_allowed(reader uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.push_enabled from public.notification_settings s where s.user_id = reader), true);
$$;

-- D-07 quiet hours on the household wall clock: when they cover `send_at`, the time they end; else `send_at`.
create function zipmori_private.push_time(reader uuid, household uuid, send_at timestamptz) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case
      when not q.quiet then send_at
      when q.quiet_from < q.quiet_to and q.local_at::time >= q.quiet_from and q.local_at::time < q.quiet_to
        then (q.local_at::date + q.quiet_to) at time zone q.zone
      when q.quiet_from > q.quiet_to and q.local_at::time >= q.quiet_from
        then ((q.local_at::date + 1) + q.quiet_to) at time zone q.zone
      when q.quiet_from > q.quiet_to and q.local_at::time < q.quiet_to
        then (q.local_at::date + q.quiet_to) at time zone q.zone
      else send_at
    end
  from (
    select z.zone, coalesce(s.quiet_enabled, false) as quiet, coalesce(s.quiet_start, time '22:00') as quiet_from,
      coalesce(s.quiet_end, time '08:00') as quiet_to, send_at at time zone z.zone as local_at
    from (select coalesce((select h.timezone from public.households h where h.id = household), 'Asia/Seoul') as zone) z
    cross join (select reader as user_id) u
    left join public.notification_settings s on s.user_id = u.user_id
  ) q;
$$;

-- When a task occurrence is reminded (TSK002_Notify, TSK005_NotifyBefore): `notify_before` days before its due
-- date (0 for a single task) at its due time, or 09:00 without one, household time. No row when it is not
-- reminded: no due date, done, deleted, or the task's notifications are off.
create function zipmori_private.task_reminder_slot(occurrence uuid)
returns table (household uuid, due date, notice integer, remind timestamptz)
language sql stable set search_path = '' as $$
  select o.household_id, o.due_date, coalesce(r.notify_before, 0),
    ((o.due_date - coalesce(r.notify_before, 0)) + coalesce(o.due_time, time '09:00')) at time zone coalesce(h.timezone, 'Asia/Seoul')
  from public.task_occurrences o
  join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
  join public.households h on h.id = o.household_id
  left join public.task_rules r on r.household_id = o.household_id and r.id = o.rule_id
  where o.id = occurrence and o.deleted_at is null and o.status <> 'DONE' and o.due_date is not null
    and t.deleted_at is null and t.notify;
$$;

-- Keeps the occurrence's one pending reminder in step with task_reminder_slot. Unchanged: nothing. Changed:
-- the pending one is voided and the new time booked under the next schedule number, unless it has passed
-- (D-06: no late reminders). Returns how many were booked.
create function zipmori_private.schedule_task_reminder(occurrence uuid) returns integer
language plpgsql set search_path = '' as $$
declare
  slot_household uuid;
  slot_due date;
  slot_notice integer;
  slot_remind timestamptz;
  next_schedule integer;
  booked integer;
begin
  select s.household, s.due, s.notice, s.remind into slot_household, slot_due, slot_notice, slot_remind
    from zipmori_private.task_reminder_slot(occurrence) s;
  if slot_remind is not null and exists (select 1 from zipmori_private.reminders x
      where x.subject_type = 'TASK' and x.subject_id = occurrence and x.status = 'PENDING'
        and x.remind_at = slot_remind and x.due_on = slot_due and x.days_before = slot_notice) then
    return 0;
  end if;
  next_schedule := coalesce((select max(x.schedule_version) from zipmori_private.reminders x
    where x.subject_type = 'TASK' and x.subject_id = occurrence), 0) + 1;
  perform zipmori_private.cancel_reminders('TASK', occurrence, next_schedule);
  if slot_remind is null or slot_remind <= now() then
    return 0;
  end if;
  insert into zipmori_private.reminders (household_id, subject_type, subject_id, schedule_version, due_on, days_before, remind_at)
    values (slot_household, 'TASK', occurrence, next_schedule, slot_due, slot_notice, slot_remind)
    on conflict do nothing;
  get diagnostics booked = row_count;
  return booked;
end;
$$;

-- Creating, completing, reopening, rescheduling, moving to a new rule version or deleting an occurrence.
create function zipmori_private.reschedule_task_reminder() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform zipmori_private.schedule_task_reminder(new.id);
  return null;
end;
$$;
create trigger reschedule_task_reminder after insert or update of due_date, due_time, status, deleted_at, rule_id
  on public.task_occurrences for each row execute function zipmori_private.reschedule_task_reminder();

-- Turning a task's notifications off or on, or deleting the task, applies to every live occurrence.
create function zipmori_private.reschedule_task_series_reminders() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.notify is distinct from old.notify or new.deleted_at is distinct from old.deleted_at then
    perform zipmori_private.schedule_task_reminder(o.id)
      from public.task_occurrences o
      where o.household_id = new.household_id and o.task_id = new.id and o.deleted_at is null;
  end if;
  return null;
end;
$$;
create trigger reschedule_task_series_reminders after update of notify, deleted_at on public.tasks
  for each row execute function zipmori_private.reschedule_task_series_reminders();

-- Who is reminded of a task occurrence: its assignees who may read it, otherwise its creator while they may
-- read it, otherwise nobody. Like P-04, never the whole family.
create function zipmori_private.task_reminder_to(household uuid, occurrence uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  with assigned as (
    select a.user_id from public.task_assignees a
    where a.household_id = household and a.occurrence_id = occurrence
      and zipmori_private.notification_readable(household, 'TASK', occurrence, a.user_id)
  )
  select case
    when exists (select 1 from assigned) then (select array_agg(x.user_id order by x.user_id) from assigned x)
    else array_remove(array[(
      select t.created_by from public.task_occurrences o
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      where o.household_id = household and o.id = occurrence
        and zipmori_private.notification_readable(household, 'TASK', occurrence, t.created_by))], null)
  end;
$$;

-- Who a reminder goes to, decided when it is delivered: tasks as above, consumables by P-04, deadlines by
-- the S13 rule (assignee, else owner, while they read it).
create function zipmori_private.reminder_recipients(household uuid, subject_kind text, subject uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select case subject_kind
    when 'TASK' then zipmori_private.task_reminder_to(household, subject)
    when 'CONSUMABLE' then array_remove(array[(
      select zipmori_private.consumable_reminder_to(c.household_id, c.assignee_id, c.created_by)
      from public.consumables c where c.household_id = household and c.id = subject)], null)
    when 'DEADLINE' then array_remove(array[zipmori_private.deadline_reminder_to(household, subject)], null)
    else '{}'::uuid[]
  end;
$$;

-- Whether a reminder still answers its source as it is now: the household and source are live (a task
-- occurrence also not done and still notified), and the schedule is the one it was booked for.
create function zipmori_private.reminder_current(reminder zipmori_private.reminders) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.households h where h.id = reminder.household_id and h.deleted_at is null)
    and case reminder.subject_type
      when 'CONSUMABLE' then exists (select 1 from public.consumables c
        where c.household_id = reminder.household_id and c.id = reminder.subject_id and c.deleted_at is null
          and c.schedule_version = reminder.schedule_version)
      when 'DEADLINE' then exists (select 1 from public.deadlines d
        where d.household_id = reminder.household_id and d.id = reminder.subject_id and d.deleted_at is null
          and d.schedule_version = reminder.schedule_version)
      when 'TASK' then exists (select 1 from zipmori_private.task_reminder_slot(reminder.subject_id) s
        where s.household = reminder.household_id and s.remind = reminder.remind_at and s.due = reminder.due_on
          and s.notice = reminder.days_before)
      else false
    end;
$$;

-- D-12: the title a push may show, or null with sensitive = true for a deadline (or its preparation task)
-- that is not shared with the whole household. No row for family activity.
create function zipmori_private.notification_subject(household uuid, notification_kind text, subject uuid)
returns table (title text, sensitive boolean)
language sql stable security definer set search_path = '' as $$
  select case when s.hidden then null else s.name end, s.hidden
  from (
    select c.name, false as hidden from public.consumables c
      where notification_kind = 'CONSUMABLE' and c.household_id = household and c.id = subject
    union all
    select d.title, d.visibility <> 'HOUSEHOLD' from public.deadlines d
      where notification_kind = 'DEADLINE' and d.household_id = household and d.id = subject
    union all
    select t.title, coalesce(d.visibility <> 'HOUSEHOLD', false) from public.task_occurrences o
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      left join public.deadlines d on d.household_id = t.household_id and d.id = t.deadline_id
      where notification_kind = 'TASK' and o.household_id = household and o.id = subject
  ) s;
$$;

-- One push job per new inbox row: due when the recipient's quiet hours allow, or SKIPPED when push is off.
create function zipmori_private.queue_pushes(notification_ids bigint[], event_at timestamptz) returns integer
language plpgsql set search_path = '' as $$
declare queued integer;
begin
  insert into zipmori_private.push_jobs (notification_id, status, send_after, expires_at, reason, finished_at)
    select n.id, case when p.allowed then 'PENDING' else 'SKIPPED' end,
      zipmori_private.push_time(n.recipient_id, n.household_id, event_at), event_at + interval '1 day',
      case when p.allowed then null else 'PUSH_OFF' end, case when p.allowed then null else now() end
    from public.notifications n
    cross join lateral (select zipmori_private.push_allowed(n.recipient_id) as allowed) p
    where n.id = any(notification_ids)
    order by n.id
    on conflict (notification_id) do nothing;
  get diagnostics queued = row_count;
  return queued;
end;
$$;

-- The worker's first step for reminders (replaces the S12/S13 hand-over of the same name). Takes due
-- reminders once (skipping rows another worker holds) and, in the same transaction, either turns each into
-- inbox rows and push jobs for its recipients (PROCESSED), voids it because its source moved on (CANCELLED),
-- or drops it because its household day has passed (EXPIRED, D-06). Recipients are decided now, so a removed
-- member, a narrowed ACL or a turned-off type gets nothing. `p_now` is the worker's clock (tests move it).
drop function public.claim_due_reminders(timestamptz, integer);
create function public.claim_due_reminders(p_now timestamptz default now(), p_limit integer default 100)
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

-- Family activity from the S03 outbox (SET002_FamilyActivityNotification, off by default): a join or an
-- administrator change tells the other active members who turned it on. Other kinds are only marked; activity
-- older than a day is dropped (D-06). Each outbox row is taken once.
create function public.process_activity_outbox(p_now timestamptz default now(), p_limit integer default 100)
returns table (activity_id uuid, household_id uuid, kind text, outcome text, recipients uuid[])
language plpgsql security definer set search_path = '' as $$
declare
  entry record;
  verdict text;
  created bigint[];
  reached uuid[];
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 500 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  for entry in
    select o.activity_id as id, a.household_id as household, a.kind as activity_kind, a.actor_id as actor,
      a.created_at as happened_at
    from zipmori_private.outbox o
    join public.household_activity a on a.id = o.activity_id
    where o.processed_at is null
    order by o.created_at, o.activity_id
    limit p_limit
    for update of o skip locked
  loop
    verdict := case
      when entry.activity_kind not in ('MEMBER_JOINED', 'ADMIN_TRANSFERRED') then 'IGNORED'
      when entry.happened_at < p_now - interval '1 day' then 'EXPIRED'
      else 'PROCESSED'
    end;
    created := '{}';
    reached := '{}';
    if verdict = 'PROCESSED' then
      with added as (
        insert into public.notifications (household_id, recipient_id, kind, activity_id, created_at)
          select entry.household, m.user_id, 'FAMILY', entry.id, p_now
          from public.household_memberships m
          where m.household_id = entry.household and m.removed_at is null and m.user_id is distinct from entry.actor
            and zipmori_private.notification_readable(entry.household, 'FAMILY', null, m.user_id)
            and zipmori_private.wants_notification(m.user_id, 'FAMILY')
          order by m.user_id
          on conflict do nothing
          returning id, recipient_id
      )
      select coalesce(array_agg(a.id order by a.id), '{}'), coalesce(array_agg(a.recipient_id order by a.recipient_id), '{}')
        into created, reached from added a;
      perform zipmori_private.queue_pushes(created, p_now);
    end if;
    update zipmori_private.outbox o set processed_at = now() where o.activity_id = entry.id;
    activity_id := entry.id;
    household_id := entry.household;
    kind := entry.activity_kind;
    outcome := verdict;
    recipients := reached;
    return next;
  end loop;
end;
$$;

-- D-06 for the worker: the same fill as the reads (today + 90 days), for households with rules behind it.
create function public.fill_all_task_occurrences(p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  next_household uuid;
  households integer := 0;
  made integer := 0;
begin
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  for next_household in
    select distinct r.household_id from public.task_rules r
    join public.tasks t on t.household_id = r.household_id and t.id = r.task_id and t.deleted_at is null
    join public.households h on h.id = r.household_id and h.deleted_at is null
    where coalesce(r.generated_through, r.starts_on - 1) < least(zipmori_private.household_today(r.household_id) + 90,
      coalesce(r.end_date, zipmori_private.household_today(r.household_id) + 90),
      coalesce(r.cutoff - 1, zipmori_private.household_today(r.household_id) + 90))
    order by r.household_id
    limit p_limit
  loop
    made := made + zipmori_private.fill_household_rules(next_household, zipmori_private.household_today(next_household) + 90);
    households := households + 1;
  end loop;
  return jsonb_build_object('households', households, 'generated', made);
end;
$$;

-- Leases due push jobs to one worker. Before each lease it checks again: a job past its day is SKIPPED
-- (STALE); a recipient who left or lost access, a source that moved on, or a recipient who is no longer the
-- one reminded is CANCELLED; a type or push turned off is SKIPPED; quiet hours move it to their end; no
-- device is SKIPPED (NO_DEVICE). A SENDING job whose lease ran out is taken again (a crashed worker); after
-- the fifth attempt it is FAILED. Titles of sensitive sources are withheld (D-12).
create function public.claim_push_jobs(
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
      due_on := note.due_on;
      days_before := note.days_before;
      due_time := case when note.kind = 'TASK' then
        (select o.due_time from public.task_occurrences o where o.household_id = note.household_id and o.id = note.subject_id) end;
      activity_kind := (select a.kind from public.household_activity a where a.id = note.activity_id);
      actor_name := (select p.display_name from public.household_activity a
        join public.profiles p on p.user_id = a.actor_id where a.id = note.activity_id);
      tokens := devices;
      return next;
    end if;
  end loop;
end;
$$;

-- Ends a leased job. SENT keeps the Expo tickets; RETRY waits 1, 5, 15 then 60 minutes and fails after the
-- fifth attempt; FAILED is final. A worker whose lease ran out (another worker took the job, or it was
-- cancelled) changes nothing and is told so. Tokens Expo called unregistered are turned off either way, but
-- only the recipient's own.
create function public.finish_push_job(
  p_job_id bigint, p_lease_id uuid, p_outcome text, p_tickets jsonb default null, p_error text default null,
  p_invalid_tokens text[] default '{}', p_now timestamptz default now()
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  job zipmori_private.push_jobs%rowtype;
  recipient uuid;
  disabled integer;
  next_status text;
begin
  if p_job_id is null or p_lease_id is null or p_now is null or p_outcome is null
    or p_outcome not in ('SENT', 'RETRY', 'FAILED')
    or (p_tickets is not null and jsonb_typeof(p_tickets) <> 'array')
    or p_invalid_tokens is null or array_position(p_invalid_tokens, null) is not null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  select j.* into job from zipmori_private.push_jobs j where j.id = p_job_id for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  select n.recipient_id into recipient from public.notifications n where n.id = job.notification_id;
  update zipmori_private.push_tokens d set disabled_at = p_now, disabled_reason = 'DEVICE_NOT_REGISTERED', updated_at = now()
    where d.user_id = recipient and d.token = any(p_invalid_tokens) and d.disabled_at is null;
  get diagnostics disabled = row_count;
  if job.status <> 'SENDING' or job.lease_id <> p_lease_id then
    return jsonb_build_object('job_id', p_job_id, 'accepted', false, 'status', job.status, 'tokens_disabled', disabled);
  end if;
  next_status := case
    when p_outcome = 'SENT' then 'SENT'
    when p_outcome = 'RETRY' and job.attempts < 5 then 'PENDING'
    else 'FAILED'
  end;
  update zipmori_private.push_jobs j set status = next_status, lease_id = null, leased_until = null,
      tickets = coalesce(p_tickets, j.tickets),
      reason = case when p_outcome = 'SENT' then null else left(coalesce(p_error, p_outcome), 500) end,
      send_after = case when next_status = 'PENDING'
        then p_now + make_interval(mins => (array[1, 5, 15, 60])[job.attempts]) else j.send_after end,
      finished_at = case when next_status = 'PENDING' then null else p_now end, updated_at = now()
    where j.id = p_job_id
    returning j.send_after into job.send_after;
  return jsonb_build_object('job_id', p_job_id, 'accepted', true, 'status', next_status, 'tokens_disabled', disabled,
    'retry_at', case when next_status = 'PENDING' then job.send_after end);
end;
$$;

-- Expo receipts are ready about 15 minutes after a send and kept for a day: sent jobs in that window whose
-- receipts were not read yet, with their tickets.
create function public.claim_push_receipts(p_now timestamptz default now(), p_limit integer default 100)
returns table (job_id bigint, tickets jsonb)
language plpgsql security definer set search_path = '' as $$
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 500 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  return query
    select j.id, j.tickets from zipmori_private.push_jobs j
    where j.status = 'SENT' and j.receipts_checked_at is null and j.tickets is not null
      and j.finished_at <= p_now - interval '15 minutes' and j.finished_at > p_now - interval '1 day'
    order by j.finished_at, j.id
    limit p_limit;
end;
$$;

-- Keeps the Expo receipts of a sent job once and turns off the recipient's tokens Expo called unregistered.
create function public.record_push_receipts(
  p_job_id bigint, p_receipts jsonb, p_invalid_tokens text[] default '{}', p_now timestamptz default now()
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  job zipmori_private.push_jobs%rowtype;
  recipient uuid;
  disabled integer;
begin
  if p_job_id is null or p_now is null or p_receipts is null or jsonb_typeof(p_receipts) <> 'object'
    or p_invalid_tokens is null or array_position(p_invalid_tokens, null) is not null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  select j.* into job from zipmori_private.push_jobs j where j.id = p_job_id for update;
  if not found or job.status <> 'SENT' then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  if job.receipts_checked_at is not null then
    return jsonb_build_object('job_id', p_job_id, 'accepted', false, 'tokens_disabled', 0);
  end if;
  select n.recipient_id into recipient from public.notifications n where n.id = job.notification_id;
  update zipmori_private.push_tokens d set disabled_at = p_now, disabled_reason = 'DEVICE_NOT_REGISTERED', updated_at = now()
    where d.user_id = recipient and d.token = any(p_invalid_tokens) and d.disabled_at is null;
  get diagnostics disabled = row_count;
  update zipmori_private.push_jobs j set receipts = p_receipts, receipts_checked_at = p_now, updated_at = now()
    where j.id = p_job_id;
  return jsonb_build_object('job_id', p_job_id, 'accepted', true, 'tokens_disabled', disabled);
end;
$$;

-- The observability log. A run is opened before any step and closed with its counts or its error, so a
-- crashed run stays open. Runs older than 30 days are removed when a new one starts.
create function public.start_notification_run(p_now timestamptz default now()) returns bigint
language plpgsql security definer set search_path = '' as $$
declare run bigint;
begin
  if p_now is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  delete from zipmori_private.notification_runs r where r.started_at < p_now - interval '30 days';
  insert into zipmori_private.notification_runs (started_at) values (p_now) returning id into run;
  return run;
end;
$$;

create function public.finish_notification_run(
  p_run_id bigint, p_stats jsonb, p_error text default null, p_now timestamptz default now()
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_run_id is null or p_now is null or p_stats is null or jsonb_typeof(p_stats) <> 'object' then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  update zipmori_private.notification_runs r set finished_at = p_now, stats = p_stats, error = left(p_error, 500)
    where r.id = p_run_id and r.finished_at is null;
  return found;
end;
$$;

-- What an operator checks: backlog, leases past their time, recent failures and the last run.
create function public.notification_queue_status(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare last_run zipmori_private.notification_runs%rowtype;
begin
  if p_now is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  select r.* into last_run from zipmori_private.notification_runs r order by r.started_at desc, r.id desc limit 1;
  return jsonb_build_object(
    'reminders_due', (select count(*) from zipmori_private.reminders r where r.status = 'PENDING' and r.remind_at <= p_now),
    'oldest_due_reminder_at', (select min(r.remind_at) from zipmori_private.reminders r
      where r.status = 'PENDING' and r.remind_at <= p_now),
    'activity_waiting', (select count(*) from zipmori_private.outbox o where o.processed_at is null),
    'pushes_due', (select count(*) from zipmori_private.push_jobs j where j.status = 'PENDING' and j.send_after <= p_now),
    'pushes_waiting', (select count(*) from zipmori_private.push_jobs j where j.status = 'PENDING' and j.send_after > p_now),
    'pushes_leased', (select count(*) from zipmori_private.push_jobs j where j.status = 'SENDING' and j.leased_until > p_now),
    'leases_expired', (select count(*) from zipmori_private.push_jobs j where j.status = 'SENDING' and j.leased_until <= p_now),
    'failed_last_day', (select count(*) from zipmori_private.push_jobs j
      where j.status = 'FAILED' and j.finished_at > p_now - interval '1 day'),
    'last_run_started_at', last_run.started_at,
    'last_run_finished_at', last_run.finished_at,
    'last_run_error', last_run.error
  );
end;
$$;

-- D-08: a removed member's waiting pushes in that household stop at once (their inbox rows stop showing).
create function zipmori_private.cancel_removed_member_pushes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    update zipmori_private.push_jobs j set status = 'CANCELLED', reason = 'NO_ACCESS', lease_id = null, leased_until = null,
        finished_at = now(), updated_at = now()
      from public.notifications n
      where n.id = j.notification_id and n.household_id = new.household_id and n.recipient_id = new.user_id
        and j.status in ('PENDING', 'SENDING');
  end if;
  return new;
end;
$$;
create trigger cancel_removed_member_pushes after update of removed_at on public.household_memberships
  for each row execute function zipmori_private.cancel_removed_member_pushes();

-- Open occurrences that already exist get their reminders now (only future times are booked).
select zipmori_private.schedule_task_reminder(o.id) from public.task_occurrences o
  where o.deleted_at is null and o.status <> 'DONE' and o.due_date is not null
  order by o.id;

revoke all on function
  zipmori_private.notification_readable(uuid, text, uuid, uuid), zipmori_private.notification_visible(uuid, text, uuid),
  zipmori_private.wants_notification(uuid, text), zipmori_private.push_allowed(uuid),
  zipmori_private.push_time(uuid, uuid, timestamptz), zipmori_private.task_reminder_slot(uuid),
  zipmori_private.schedule_task_reminder(uuid), zipmori_private.reschedule_task_reminder(),
  zipmori_private.reschedule_task_series_reminders(), zipmori_private.task_reminder_to(uuid, uuid),
  zipmori_private.reminder_recipients(uuid, text, uuid), zipmori_private.reminder_current(zipmori_private.reminders),
  zipmori_private.notification_subject(uuid, text, uuid), zipmori_private.queue_pushes(bigint[], timestamptz),
  zipmori_private.cancel_removed_member_pushes(),
  public.claim_due_reminders(timestamptz, integer), public.process_activity_outbox(timestamptz, integer),
  public.fill_all_task_occurrences(integer), public.claim_push_jobs(timestamptz, integer, integer),
  public.finish_push_job(bigint, uuid, text, jsonb, text, text[], timestamptz),
  public.claim_push_receipts(timestamptz, integer), public.record_push_receipts(bigint, jsonb, text[], timestamptz),
  public.start_notification_run(timestamptz), public.finish_notification_run(bigint, jsonb, text, timestamptz),
  public.notification_queue_status(timestamptz)
  from public, anon, authenticated;
-- The read policy asks for the caller's view only.
grant execute on function zipmori_private.notification_visible(uuid, text, uuid) to authenticated;
grant execute on function
  public.claim_due_reminders(timestamptz, integer), public.process_activity_outbox(timestamptz, integer),
  public.fill_all_task_occurrences(integer), public.claim_push_jobs(timestamptz, integer, integer),
  public.finish_push_job(bigint, uuid, text, jsonb, text, text[], timestamptz),
  public.claim_push_receipts(timestamptz, integer), public.record_push_receipts(bigint, jsonb, text[], timestamptz),
  public.start_notification_run(timestamptz), public.finish_notification_run(bigint, jsonb, text, timestamptz),
  public.notification_queue_status(timestamptz)
  to service_role;
