-- S18-E: the withdrawal log (D-08 backups, user decision 2026-12-15). Restoring a backup brings the whole database,
-- Auth included, back to the moment it was taken: a withdrawal asked, restored or finished since then would be undone
-- (a deleted account could sign in again, one its owner restored could be deleted on the old date). So every step is
-- logged with the account id and its time only (no name, e-mail or household) and kept 35 days, longer than the
-- oldest backup Supabase restores (30 days). The log is exported before a restore; afterwards
-- reapply_account_deletion_log brings each account in it to its last logged step (docs/ACCOUNT_DELETION.md).

create table zipmori_private.account_deletion_log (
  user_id uuid not null,
  event text not null check (event in ('REQUESTED', 'CANCELLED', 'PURGED')),
  happened_at timestamptz not null,
  -- The request's deadline, for REQUESTED only.
  purge_after timestamptz,
  primary key (user_id, happened_at, event),
  constraint account_deletion_log_deadline check (
    (event = 'REQUESTED') = (purge_after is not null) and (purge_after is null or purge_after > happened_at))
);
create index account_deletion_log_happened_at on zipmori_private.account_deletion_log (happened_at);
alter table zipmori_private.account_deletion_log enable row level security;
revoke all on zipmori_private.account_deletion_log from public, anon, authenticated, service_role;

-- A request inserts the waiting row; a restore deletes it before the purge, the last purge step after it.
create function zipmori_private.log_account_deletion() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into zipmori_private.account_deletion_log (user_id, event, happened_at, purge_after)
      values (new.user_id, 'REQUESTED', new.requested_at, new.purge_after) on conflict do nothing;
  else
    insert into zipmori_private.account_deletion_log (user_id, event, happened_at)
      values (old.user_id, case when old.purged_at is null then 'CANCELLED' else 'PURGED' end, now())
      on conflict do nothing;
  end if;
  return null;
end;
$$;
create trigger account_deletions_log after insert or delete on zipmori_private.account_deletions
  for each row execute function zipmori_private.log_account_deletion();

-- account-purge (service_role), once a run: what no backup can need any more.
create function public.prune_account_deletion_log() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  removed integer;
begin
  delete from zipmori_private.account_deletion_log where happened_at < now() - interval '35 days';
  get diagnostics removed = row_count;
  return removed;
end;
$$;

-- A request found in the log but lost by the restore: the account leaves every household again, as the request
-- did. The admin hand-over the request needed was lost with it, so an admin with others hands the role to the member
-- who joined first, as purge_account_data does. The account's devices are forgotten.
create function zipmori_private.leave_for_deletion(account uuid) returns void
language plpgsql set search_path = '' as $$
declare
  membership record;
  heir uuid;
begin
  for membership in
    select m.household_id, m.role from public.household_memberships m join public.households h on h.id = m.household_id
      where m.user_id = account and m.removed_at is null and h.deleted_at is null order by m.household_id
  loop
    perform 1 from public.households where id = membership.household_id for update;
    select m.user_id into heir from public.household_memberships m
      where m.household_id = membership.household_id and m.user_id <> account and m.removed_at is null
      order by m.joined_at, m.user_id limit 1;
    if heir is not null and membership.role = 'ADMIN' then
      update public.household_memberships set role = 'ADMIN' where household_id = membership.household_id and user_id = heir;
      update public.household_memberships set role = 'MEMBER' where household_id = membership.household_id and user_id = account;
      update public.households set version = version + 1 where id = membership.household_id;
      update zipmori_private.household_invites set revoked_at = now()
        where household_id = membership.household_id and issued_by = account and revoked_at is null and consumed_at is null;
      perform zipmori_private.record_activity(membership.household_id, account, 'ADMIN_TRANSFERRED');
    end if;
    update public.household_memberships set removed_at = now()
      where household_id = membership.household_id and user_id = account and removed_at is null;
    perform zipmori_private.record_activity(membership.household_id, account, 'MEMBER_LEFT');
    if heir is null then
      update public.households set deleted_at = now(), version = version + 1 where id = membership.household_id;
    end if;
    insert into zipmori_private.account_deletion_households values (account, membership.household_id, heir is null)
      on conflict (user_id, household_id) do update set closed = excluded.closed;
  end loop;
  delete from zipmori_private.push_tokens where user_id = account;
end;
$$;

-- A restore found in the log but lost by the restore: the same steps as cancel_account_deletion, whatever the date.
create function zipmori_private.rejoin_after_deletion(account uuid) returns void
language plpgsql set search_path = '' as $$
declare
  left_household record;
  capacity integer;
  active integer;
begin
  select p.max_members into capacity from zipmori_private.invite_policy p;
  for left_household in
    select dh.household_id, dh.closed from zipmori_private.account_deletion_households dh
      where dh.user_id = account order by dh.household_id
  loop
    perform 1 from public.households where id = left_household.household_id for update;
    if left_household.closed and not exists (select 1 from public.household_memberships m
        where m.household_id = left_household.household_id and m.removed_at is null) then
      update public.households set deleted_at = null, version = version + 1
        where id = left_household.household_id and deleted_at is not null;
    end if;
    select count(*) into active from public.household_memberships m
      where m.household_id = left_household.household_id and m.removed_at is null;
    if exists (select 1 from public.households where id = left_household.household_id and deleted_at is null)
        and active < capacity then
      update public.household_memberships set removed_at = null
        where household_id = left_household.household_id and user_id = account and removed_at is not null;
      perform zipmori_private.record_activity(left_household.household_id, account, 'MEMBER_JOINED');
    end if;
  end loop;
  delete from zipmori_private.account_deletions where user_id = account;
end;
$$;

-- After restoring a backup, as postgres in the SQL Editor, with the account-purge schedule removed (refused while it
-- is on, so it cannot delete someone the log restores first). Merges the log exported before the restore, then for
-- each account in it, its last logged step:
--   PURGED    the Auth user is back: it leaves every household and is due now (account-purge deletes it next run).
--   REQUESTED not waiting: it leaves again with the logged dates; waiting with other dates: the logged ones.
--   CANCELLED still waiting: it rejoins as the restore did, and is no longer waiting.
-- Running it twice changes nothing more. Returns counts only.
create function zipmori_private.reapply_account_deletion_log(exported jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  scheduled boolean := false;
  last record;
  pending zipmori_private.account_deletions%rowtype;
  waiting boolean;
  imported integer;
  purge_now integer := 0;
  withdrawn integer := 0;
  rescheduled integer := 0;
  rejoined integer := 0;
begin
  if jsonb_typeof(exported) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if to_regclass('cron.job') is not null then
    execute 'select exists (select 1 from cron.job where jobname = $1 and active)' into scheduled using 'account-purge';
  end if;
  if scheduled then
    raise exception using errcode = '55000', message = 'ACCOUNT_PURGE_SCHEDULED',
      hint = 'select cron.unschedule(''account-purge''); then schedule it again afterwards';
  end if;

  insert into zipmori_private.account_deletion_log (user_id, event, happened_at, purge_after)
    select e.user_id, e.event, e.happened_at, e.purge_after
    from jsonb_to_recordset(exported) as e(user_id uuid, event text, happened_at timestamptz, purge_after timestamptz)
  on conflict do nothing;
  get diagnostics imported = row_count;

  -- In the order they happened, so a hand-over sees the households as they were.
  for last in
    select * from (
      select distinct on (l.user_id) l.user_id, l.event, l.happened_at, l.purge_after
      from zipmori_private.account_deletion_log l
      order by l.user_id, l.happened_at desc, array_position(array['REQUESTED', 'CANCELLED', 'PURGED'], l.event) desc
    ) last_steps order by happened_at, user_id
  loop
    perform zipmori_private.lock_account_deletion(last.user_id);
    select * into pending from zipmori_private.account_deletions where user_id = last.user_id for update;
    waiting := found;
    if last.event = 'PURGED' then
      -- Gone already, or caught half way (account-purge finishes those).
      continue when not exists (select 1 from auth.users where id = last.user_id)
        or (waiting and pending.purged_at is not null);
      if not waiting then
        insert into zipmori_private.account_deletions (user_id, requested_at, purge_after)
          select last.user_id, coalesce(max(l.happened_at), last.happened_at - interval '30 days'), now()
          from zipmori_private.account_deletion_log l
          where l.user_id = last.user_id and l.event = 'REQUESTED' and l.happened_at < last.happened_at;
        purge_now := purge_now + 1;
      elsif pending.purge_after > now() then
        update zipmori_private.account_deletions set purge_after = now() where user_id = last.user_id;
        purge_now := purge_now + 1;
      end if;
      perform zipmori_private.leave_for_deletion(last.user_id);
    elsif last.event = 'REQUESTED' then
      continue when not exists (select 1 from auth.users where id = last.user_id);
      if not waiting then
        insert into zipmori_private.account_deletions (user_id, requested_at, purge_after)
          values (last.user_id, last.happened_at, last.purge_after);
        perform zipmori_private.leave_for_deletion(last.user_id);
        withdrawn := withdrawn + 1;
      elsif pending.purged_at is null
          and (pending.requested_at, pending.purge_after) is distinct from (last.happened_at, last.purge_after) then
        -- Restored and asked again since the backup: out of the households it rejoined, with the later dates.
        update zipmori_private.account_deletions set requested_at = last.happened_at, purge_after = last.purge_after
          where user_id = last.user_id;
        perform zipmori_private.leave_for_deletion(last.user_id);
        rescheduled := rescheduled + 1;
      end if;
    elsif waiting and pending.purged_at is null then
      perform zipmori_private.rejoin_after_deletion(last.user_id);
      rejoined := rejoined + 1;
    end if;
  end loop;
  return jsonb_build_object('imported', imported, 'purge_now', purge_now, 'withdrawn', withdrawn,
    'rescheduled', rescheduled, 'rejoined', rejoined);
end;
$$;

revoke all on function zipmori_private.log_account_deletion(), zipmori_private.leave_for_deletion(uuid),
  zipmori_private.rejoin_after_deletion(uuid), zipmori_private.reapply_account_deletion_log(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.prune_account_deletion_log() from public, anon, authenticated, service_role;
grant execute on function public.prune_account_deletion_log() to service_role;
