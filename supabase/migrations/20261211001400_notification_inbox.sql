-- S17-A: the user side of S16's notifications. COM-004 reads the caller's inbox with the source as it is now
-- (TC-019), marks rows read and snoozes one (D-12: one day by default, this recipient only, the task's own due
-- date unchanged). SET-002 reads and saves the caller's settings. A device registers its Expo push token and
-- gives it up on sign-out. Reads go through row security; writes only through these functions.

-- Snooze: a row leaves the inbox until `snoozed_until` and comes back unread, ordered by when it reappears.
alter table public.notifications
  add column snoozed_until timestamptz,
  add column shown_at timestamptz generated always as (coalesce(snoozed_until, created_at)) stored;
create index notifications_shown on public.notifications (recipient_id, household_id, shown_at desc, id desc);

drop policy read_own_notifications on public.notifications;
create policy read_own_notifications on public.notifications for select to authenticated
  using (recipient_id = auth.uid() and (snoozed_until is null or snoozed_until <= now())
    and zipmori_private.notification_visible(household_id, kind, subject_id));

-- Whether the source still asks for something: OPEN, DONE (completed, replaced or renewed since), DELETED
-- (or no longer readable to the caller). Family activity has no source state. Row security decides what the
-- caller reads, so a narrowed deadline or a deleted task shows as DELETED with no title; deleted rows are also
-- excluded by name for the definer callers.
create function zipmori_private.notification_source_state(note public.notifications) returns text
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
  end;
$$;

-- COM004_NotificationList / Filter / ReadStatus: the caller's rows in one household, newest first, with the
-- source's current title and state. Paged by (shown_at, id) of the last row.
create function public.list_notifications(
  p_household_id uuid, p_kind text default 'ALL', p_unread_only boolean default false,
  p_before_at timestamptz default null, p_before_id bigint default null, p_limit integer default 20
) returns table (
  id bigint, kind text, subject_id uuid, due_on date, days_before integer, shown_at timestamptz, read_at timestamptz,
  snoozed boolean, title text, source_state text, due_time time, activity_kind text, actor_id uuid
)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_household_id is null or p_kind is null or p_kind not in ('ALL', 'TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY')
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
      end,
      zipmori_private.notification_source_state(n),
      case when n.kind = 'TASK' then (select o.due_time from public.task_occurrences o
        where o.household_id = n.household_id and o.id = n.subject_id) end,
      a.kind, a.actor_id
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

-- COM004_UnreadCount: the caller's unread rows in the household (row security hides the rest).
create function public.count_unread_notifications(p_household_id uuid) returns integer
language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_household_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return (select count(*) from public.notifications n
    where n.recipient_id = auth.uid() and n.household_id = p_household_id and n.read_at is null);
end;
$$;

-- COM004_EVT_Open / BTN_ReadAll: marks the caller's rows read: the given ones, or every unread row of the
-- household when `p_ids` is null. Only rows the caller can see now; already read rows keep their time.
-- Reading is its own event: it never completes the source.
create function public.mark_notifications_read(p_household_id uuid, p_ids bigint[] default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  reader uuid := auth.uid();
  changed integer;
begin
  if p_household_id is null or (p_ids is not null and (cardinality(p_ids) not between 1 and 100 or array_position(p_ids, null) is not null)) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if reader is null or zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  update public.notifications n set read_at = now()
    where n.recipient_id = reader and n.household_id = p_household_id and n.read_at is null
      and (p_ids is null or n.id = any(p_ids))
      and (n.snoozed_until is null or n.snoozed_until <= now())
      and zipmori_private.notification_readable(n.household_id, n.kind, n.subject_id, reader);
  get diagnostics changed = row_count;
  return changed;
end;
$$;

-- COM004_BTN_Snooze (D-12): this recipient's row comes back unread at `p_until` (default one day later) and its
-- push is sent again then, through the same checks as any push. The source and other recipients are untouched.
-- Family activity, and a source already done or deleted, cannot be snoozed.
create function public.snooze_notification(p_notification_id bigint, p_until timestamptz default null)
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
  if note.kind = 'FAMILY' then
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

-- SET-002: the caller's settings, or the defaults with version 0 while nothing is saved.
create function public.get_notification_settings()
returns table (
  push_enabled boolean, task_enabled boolean, consumable_enabled boolean, deadline_enabled boolean,
  family_activity_enabled boolean, quiet_enabled boolean, quiet_start time, quiet_end time, version integer
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'NOT_SIGNED_IN';
  end if;
  return query
    select coalesce(s.push_enabled, true), coalesce(s.task_enabled, true), coalesce(s.consumable_enabled, true),
      coalesce(s.deadline_enabled, true), coalesce(s.family_activity_enabled, false), coalesce(s.quiet_enabled, false),
      coalesce(s.quiet_start, time '22:00'), coalesce(s.quiet_end, time '08:00'), coalesce(s.version, 0)
    from (select auth.uid() as user_id) u
    left join public.notification_settings s on s.user_id = u.user_id;
end;
$$;

-- SET002_EVT_TogglePush / ToggleType / BTN_SaveQuiet / BTN_Reset: saves every field at once against the version
-- the screen read (0 before the first save). Quiet hours: start <> end, whole minutes, crossing midnight allowed.
create function public.save_notification_settings(
  p_expected_version integer, p_push_enabled boolean, p_task_enabled boolean, p_consumable_enabled boolean,
  p_deadline_enabled boolean, p_family_activity_enabled boolean, p_quiet_enabled boolean, p_quiet_start time, p_quiet_end time
) returns table (
  push_enabled boolean, task_enabled boolean, consumable_enabled boolean, deadline_enabled boolean,
  family_activity_enabled boolean, quiet_enabled boolean, quiet_start time, quiet_end time, version integer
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
    or p_quiet_enabled is null or p_quiet_start is null or p_quiet_end is null then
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
      family_activity_enabled, quiet_enabled, quiet_start, quiet_end)
    values (reader, p_push_enabled, p_task_enabled, p_consumable_enabled, p_deadline_enabled, p_family_activity_enabled,
      p_quiet_enabled, p_quiet_start, p_quiet_end)
    on conflict (user_id) do update set push_enabled = excluded.push_enabled, task_enabled = excluded.task_enabled,
      consumable_enabled = excluded.consumable_enabled, deadline_enabled = excluded.deadline_enabled,
      family_activity_enabled = excluded.family_activity_enabled, quiet_enabled = excluded.quiet_enabled,
      quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end, version = s.version + 1, updated_at = now();
  return query select * from public.get_notification_settings();
end;
$$;

-- This device's Expo push token for the caller. A device that changes accounts moves its token to the new
-- account (the previous one stops receiving there); a token turned off by Expo comes back when registered again.
create function public.register_push_token(p_token text, p_platform text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare reader uuid := auth.uid();
begin
  if reader is null then
    raise exception using errcode = '42501', message = 'NOT_SIGNED_IN';
  end if;
  if p_token is null or char_length(p_token) > 512 or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$'
    or p_platform is null or p_platform not in ('ios', 'android') then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  insert into zipmori_private.push_tokens as d (token, user_id, platform)
    values (p_token, reader, p_platform)
    on conflict (token) do update set user_id = reader, platform = excluded.platform, updated_at = now(),
      disabled_at = null, disabled_reason = null;
  return true;
end;
$$;

-- Sign-out on this device: the caller's token stops receiving. Another account's token is never touched.
create function public.unregister_push_token(p_token text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  reader uuid := auth.uid();
  changed integer;
begin
  if reader is null then
    raise exception using errcode = '42501', message = 'NOT_SIGNED_IN';
  end if;
  if p_token is null or char_length(p_token) > 512 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  update zipmori_private.push_tokens d set disabled_at = now(), disabled_reason = 'SIGNED_OUT', updated_at = now()
    where d.token = p_token and d.user_id = reader and d.disabled_at is null;
  get diagnostics changed = row_count;
  return changed > 0;
end;
$$;

revoke all on function
  zipmori_private.notification_source_state(public.notifications),
  public.list_notifications(uuid, text, boolean, timestamptz, bigint, integer),
  public.count_unread_notifications(uuid),
  public.mark_notifications_read(uuid, bigint[]),
  public.snooze_notification(bigint, timestamptz),
  public.get_notification_settings(),
  public.save_notification_settings(integer, boolean, boolean, boolean, boolean, boolean, boolean, time, time),
  public.register_push_token(text, text),
  public.unregister_push_token(text)
from public, anon, service_role;
grant execute on function
  zipmori_private.notification_source_state(public.notifications),
  public.list_notifications(uuid, text, boolean, timestamptz, bigint, integer),
  public.count_unread_notifications(uuid),
  public.mark_notifications_read(uuid, bigint[]),
  public.snooze_notification(bigint, timestamptz),
  public.get_notification_settings(),
  public.save_notification_settings(integer, boolean, boolean, boolean, boolean, boolean, boolean, time, time),
  public.register_push_token(text, text),
  public.unregister_push_token(text)
to authenticated;
