-- S23-D: 고마워요 보내기 (user decision 2026-12-23). A household member says thanks for a task someone else finished,
-- and the one who finished it gets one inbox row of the new kind THANKS and one push. The push goes through the S16
-- queue as any other: the push switch and quiet hours apply. The kind has no switch of its own (the row is the
-- message), a thanks changes nothing about the task, and it earns no heart.

-- One thanks per sender for the person who finished the occurrence. It stays when the task is reopened: finished
-- again by the same person it still counts; finished by someone else, that person can be thanked anew.
create table zipmori_private.task_thanks (
  id bigint generated always as identity primary key,
  household_id uuid not null,
  occurrence_id uuid not null,
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint task_thanks_occurrence foreign key (household_id, occurrence_id)
    references public.task_occurrences (household_id, id),
  constraint task_thanks_once unique (occurrence_id, sender_id, recipient_id),
  constraint task_thanks_not_self check (sender_id <> recipient_id)
);
create index task_thanks_by_sender on zipmori_private.task_thanks (sender_id);
create index task_thanks_by_recipient on zipmori_private.task_thanks (recipient_id);
alter table zipmori_private.task_thanks enable row level security;
revoke all on zipmori_private.task_thanks from public, anon, authenticated, service_role;

-- What the home asks for: tasks finished lately, newest first. A task has its completion time only while it is
-- finished (task_occurrences_done_state), so that alone picks the finished ones.
create index task_occurrences_done_lately on public.task_occurrences (household_id, completed_at desc)
  where completed_at is not null and deleted_at is null;

-- The inbox row of a thanks: about the task occurrence (so it opens the task and follows who may read it), from the
-- thanks. It goes with the thanks when the sender's account is deleted.
alter table public.notifications add column thanks_id bigint references zipmori_private.task_thanks(id) on delete cascade;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS'));
alter table public.notifications add constraint notifications_one_per_thanks unique (thanks_id, recipient_id);
alter table public.notifications drop constraint notifications_source;
alter table public.notifications add constraint notifications_source check (
  (kind = 'FAMILY') = (activity_id is not null) and (kind = 'THANKS') = (thanks_id is not null)
  and (kind in ('FAMILY', 'THANKS')) = (reminder_id is null) and (kind = 'FAMILY') = (subject_id is null));

-- Who may see a notification: a thanks is read by whoever may read its task (S13 ACL), as a task reminder is.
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
      else false
    end;
$$;

-- A thanks is always wanted: SET-002 has no switch for it.
create or replace function zipmori_private.wants_notification(reader uuid, notification_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case notification_kind
      when 'TASK' then coalesce(s.task_enabled, true)
      when 'CONSUMABLE' then coalesce(s.consumable_enabled, true)
      when 'DEADLINE' then coalesce(s.deadline_enabled, true)
      when 'FAMILY' then coalesce(s.family_activity_enabled, false)
      when 'THANKS' then true
      else false
    end
  from (select reader as user_id) u
  left join public.notification_settings s on s.user_id = u.user_id;
$$;

-- The task's title for the push of a thanks, withheld for a sensitive task as for its reminder (D-12).
create or replace function zipmori_private.notification_subject(household uuid, notification_kind text, subject uuid)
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
      where notification_kind in ('TASK', 'THANKS') and o.household_id = household and o.id = subject
  ) s;
$$;

-- A thanks has nothing to do: its state only says whether its task can still be opened.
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
  end;
$$;

-- Who sent the thanks behind one of the caller's inbox rows. Only the one thanked is told.
create function zipmori_private.thanks_sender(thanks bigint) returns uuid
language sql stable security definer set search_path = '' as $$
  select k.sender_id from zipmori_private.task_thanks k where k.id = thanks and k.recipient_id = auth.uid();
$$;

-- COM-004: thanks rows are listed with the task's title now and the sender as the actor; `THANKS` filters to them.
create or replace function public.list_notifications(
  p_household_id uuid, p_kind text default 'ALL', p_unread_only boolean default false,
  p_before_at timestamptz default null, p_before_id bigint default null, p_limit integer default 20
) returns table (
  id bigint, kind text, subject_id uuid, due_on date, days_before integer, shown_at timestamptz, read_at timestamptz,
  snoozed boolean, title text, source_state text, due_time time, activity_kind text, actor_id uuid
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
      a.kind, coalesce(a.actor_id, zipmori_private.thanks_sender(n.thanks_id))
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

-- A thanks cannot be snoozed, as family activity cannot.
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
  if note.kind in ('FAMILY', 'THANKS') then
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

-- The push of a thanks names its sender, as family activity names its actor.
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

-- TSK003/HOM001 고마워요: the caller thanks whoever finished this task. Once per sender and doer (again is the same
-- answer with `sent` false, and nothing more is sent). Not for one's own work, an unfinished task, or a doer who
-- is no longer in the household. The doer's inbox row and push are made here, in the same transaction.
create function public.send_task_thanks(p_request_id uuid, p_household_id uuid, p_occurrence_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  finished public.task_occurrences%rowtype;
  thanks bigint;
  note bigint;
begin
  if p_household_id is null or p_occurrence_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_occurrence_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'send_task_thanks', p_request_id, payload);
  if response is not null then return response; end if;

  finished := zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);
  if finished.status <> 'DONE' then raise exception using errcode = 'PT409', message = 'NOT_DONE'; end if;
  if finished.completed_by = actor then raise exception using errcode = 'PT409', message = 'OWN_TASK'; end if;
  -- No doer either when the account that finished it is deleted: completed_by is empty then.
  if not exists (select 1 from public.household_memberships m
      where m.household_id = p_household_id and m.user_id = finished.completed_by and m.removed_at is null) then
    raise exception using errcode = 'PT409', message = 'DOER_GONE';
  end if;
  insert into zipmori_private.task_thanks (household_id, occurrence_id, sender_id, recipient_id)
    values (p_household_id, p_occurrence_id, actor, finished.completed_by)
    on conflict on constraint task_thanks_once do nothing
    returning id into thanks;
  if thanks is not null then
    insert into public.notifications (household_id, recipient_id, kind, subject_id, thanks_id)
      select p_household_id, finished.completed_by, 'THANKS', p_occurrence_id, thanks
      where zipmori_private.notification_readable(p_household_id, 'THANKS', p_occurrence_id, finished.completed_by)
      returning id into note;
    if note is not null then perform zipmori_private.queue_pushes(array[note], now()); end if;
  end if;
  response := jsonb_build_object('household_id', p_household_id, 'occurrence_id', p_occurrence_id,
    'recipient_id', finished.completed_by, 'sent', thanks is not null);
  insert into zipmori_private.commands values (actor, 'send_task_thanks', p_request_id, payload, response);
  return response;
end;
$$;

-- HOM-001: tasks others finished in the last seven days that the caller can read and has not thanked yet, newest
-- first. A doer who left the household is not listed.
create function public.list_thankable_tasks(p_household_id uuid, p_limit integer default 5)
returns table (occurrence_id uuid, title text, completed_by uuid, completed_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if p_household_id is null or p_limit is null or p_limit not between 1 and 20 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return query
    select o.id, t.title, o.completed_by, o.completed_at
    from public.task_occurrences o
    join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
    join public.household_memberships m on m.household_id = o.household_id and m.user_id = o.completed_by and m.removed_at is null
    where o.household_id = p_household_id and o.deleted_at is null
      and o.completed_by <> me and o.completed_at >= now() - interval '7 days'
      and zipmori_private.task_visible(p_household_id, o.task_id)
      and not exists (select 1 from zipmori_private.task_thanks k
        where k.occurrence_id = o.id and k.sender_id = me and k.recipient_id = o.completed_by)
    order by o.completed_at desc, o.id
    limit p_limit;
end;
$$;

-- TSK-003: who has thanked the one who finished this task, oldest first. Empty for a task that is not finished,
-- that the caller cannot read, or whose thanks were for someone who finished it before.
create function public.list_task_thanks(p_household_id uuid, p_occurrence_id uuid)
returns table (sender_id uuid, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null or p_occurrence_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return query
    select k.sender_id, k.created_at
    from zipmori_private.task_thanks k
    join public.task_occurrences o on o.household_id = k.household_id and o.id = k.occurrence_id
    join public.household_memberships m on m.household_id = k.household_id and m.user_id = k.sender_id and m.removed_at is null
    where k.household_id = p_household_id and k.occurrence_id = p_occurrence_id
      and o.deleted_at is null and o.completed_by = k.recipient_id
      and zipmori_private.task_visible(p_household_id, o.task_id)
    order by k.created_at, k.id;
end;
$$;

revoke all on function zipmori_private.thanks_sender(bigint) from public, anon, service_role;
grant execute on function zipmori_private.thanks_sender(bigint) to authenticated;
revoke all on function public.send_task_thanks(uuid, uuid, uuid), public.list_thankable_tasks(uuid, integer),
  public.list_task_thanks(uuid, uuid) from public, anon, service_role;
grant execute on function public.send_task_thanks(uuid, uuid, uuid), public.list_thankable_tasks(uuid, integer),
  public.list_task_thanks(uuid, uuid) to authenticated;
