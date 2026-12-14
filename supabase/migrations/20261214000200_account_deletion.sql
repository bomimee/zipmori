-- S18-D: SET003_BTN_Withdraw (D-08, user decision 2026-12-14). Withdrawing waits 30 days; signing in again within
-- them can restore the account. On request the account leaves every household at once with the S18 leave clean-up
-- (access, open assignments, pending pushes, recent searches), and a household it was the last member of closes.
-- After 30 days the account-purge function deletes what was only this account's: the households it closed last
-- (every row and file), its 나만 보기 deadlines with their preparation tasks, its profile photo, its inbox. Shared
-- records stay: references to its memberships are blanked (or the rows naming only it removed), then the Auth user is
-- deleted, whose foreign keys remove its personal rows and blank its name everywhere else ('탈퇴한 구성원').

create table zipmori_private.account_deletions (
  -- No foreign key: the row outlives the Auth user until the purge has finished.
  user_id uuid primary key,
  requested_at timestamptz not null default now(),
  purge_after timestamptz not null,
  purged_at timestamptz,
  -- Storage objects to remove, kept so a retried run removes the same files: [{ "bucket": ..., "name": ... }].
  files jsonb check (jsonb_typeof(files) = 'array'),
  constraint account_deletions_purge_after check (purge_after > requested_at),
  constraint account_deletions_purged_files check ((purged_at is null) = (files is null))
);
-- The households the request left, and whether it closed them (a restore reopens those).
create table zipmori_private.account_deletion_households (
  user_id uuid not null references zipmori_private.account_deletions(user_id) on delete cascade,
  household_id uuid not null,
  closed boolean not null,
  primary key (user_id, household_id)
);
alter table zipmori_private.account_deletions enable row level security;
alter table zipmori_private.account_deletion_households enable row level security;
revoke all on zipmori_private.account_deletions, zipmori_private.account_deletion_households
  from public, anon, authenticated, service_role;

-- Re-authentication for withdrawal: a sign-in (any method) within the last `window_seconds`, read from the JWT's
-- `amr`. A refreshed token keeps its sign-in time, so only signing in again counts.
create function zipmori_private.signed_in_within(window_seconds integer) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from jsonb_array_elements(
      case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) entry
    where jsonb_typeof(entry -> 'timestamp') = 'number'
      and (entry ->> 'timestamp')::numeric
        between extract(epoch from now()) - window_seconds and extract(epoch from now()) + 60);
$$;

-- One withdrawal step at a time per account (a double tap must not leave twice, a restore must not race the purge).
create function zipmori_private.lock_account_deletion(account uuid) returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('zipmori.account_deletion.' || account::text, 0));
$$;

-- SET003_BTN_Withdraw. Refused with REAUTH_REQUIRED unless signed in within 10 minutes, and with
-- TRANSFER_ADMIN_FIRST (detail: the household names, one per line) while it is the admin of a household with others.
-- Asking again while waiting returns the same dates.
create function public.request_account_deletion(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  pending zipmori_private.account_deletions%rowtype;
  blocked text;
  membership record;
  others integer;
begin
  perform zipmori_private.lock_account_deletion(actor);
  select * into pending from zipmori_private.account_deletions where user_id = actor;
  if found then
    return jsonb_build_object('requested_at', pending.requested_at, 'purge_after', pending.purge_after);
  end if;
  if not zipmori_private.signed_in_within(600) then
    raise exception using errcode = '42501', message = 'REAUTH_REQUIRED';
  end if;
  -- Lock every household it is in (in id order, like the other commands), then decide.
  perform 1 from public.households h
    where h.deleted_at is null and exists (select 1 from public.household_memberships m
      where m.household_id = h.id and m.user_id = actor and m.removed_at is null)
    order by h.id for update;
  select string_agg(h.name, E'\n' order by h.name, h.id) into blocked
    from public.household_memberships m join public.households h on h.id = m.household_id
    where m.user_id = actor and m.removed_at is null and m.role = 'ADMIN' and h.deleted_at is null
      and exists (select 1 from public.household_memberships o
        where o.household_id = m.household_id and o.user_id <> actor and o.removed_at is null);
  if blocked is not null then
    raise exception using errcode = '22023', message = 'TRANSFER_ADMIN_FIRST', detail = blocked;
  end if;
  insert into zipmori_private.account_deletions (user_id, purge_after)
    values (actor, now() + interval '30 days') returning * into pending;
  for membership in
    select m.household_id from public.household_memberships m join public.households h on h.id = m.household_id
      where m.user_id = actor and m.removed_at is null and h.deleted_at is null order by m.household_id
  loop
    select count(*) into others from public.household_memberships m
      where m.household_id = membership.household_id and m.user_id <> actor and m.removed_at is null;
    -- The same steps as leave_household (S18): the removal triggers end access and open assignments.
    update public.household_memberships set removed_at = now()
      where household_id = membership.household_id and user_id = actor and removed_at is null;
    perform zipmori_private.record_activity(membership.household_id, actor, 'MEMBER_LEFT');
    if others = 0 then
      update public.households set deleted_at = now(), version = version + 1 where id = membership.household_id;
    end if;
    insert into zipmori_private.account_deletion_households values (actor, membership.household_id, others = 0);
  end loop;
  -- No pushes while waiting: this account's devices are forgotten (each registers again after a restore).
  delete from zipmori_private.push_tokens where user_id = actor;
  return jsonb_build_object('requested_at', pending.requested_at, 'purge_after', pending.purge_after);
end;
$$;

-- After signing in: whether this account is waiting to be deleted, and whether it can still be restored.
create function public.get_account_deletion()
returns table (requested_at timestamptz, purge_after timestamptz, restorable boolean)
language sql stable security definer set search_path = '' as $$
  select d.requested_at, d.purge_after, d.purged_at is null and now() < d.purge_after
  from zipmori_private.account_deletions d where d.user_id = auth.uid();
$$;

-- The restore: the account rejoins the households the request left, with the role it had, reopening the ones the
-- request closed. A household closed since, or full (S05-F), is skipped and listed. Open assignments, selected
-- deadlines and recent searches ended by the leave do not come back.
create function public.cancel_account_deletion(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  pending zipmori_private.account_deletions%rowtype;
  left_household record;
  capacity integer;
  active integer;
  restored uuid[] := '{}';
  skipped uuid[] := '{}';
begin
  perform zipmori_private.lock_account_deletion(actor);
  select * into pending from zipmori_private.account_deletions where user_id = actor for update;
  if not found then
    return jsonb_build_object('cancelled', false, 'restored', '[]'::jsonb, 'skipped', '[]'::jsonb);
  end if;
  if pending.purged_at is not null or now() >= pending.purge_after then
    raise exception using errcode = 'PT409', message = 'DELETION_IN_PROGRESS';
  end if;
  select p.max_members into capacity from zipmori_private.invite_policy p;
  for left_household in
    select dh.household_id, dh.closed from zipmori_private.account_deletion_households dh
      where dh.user_id = actor order by dh.household_id
  loop
    perform 1 from public.households where id = left_household.household_id for update;
    -- Closed by this request and nobody in it since (nobody can join a closed household): it reopens.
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
        where household_id = left_household.household_id and user_id = actor and removed_at is not null;
      perform zipmori_private.record_activity(left_household.household_id, actor, 'MEMBER_JOINED');
      restored := restored || left_household.household_id;
    else
      skipped := skipped || left_household.household_id;
    end if;
  end loop;
  delete from zipmori_private.account_deletions where user_id = actor;
  return jsonb_build_object('cancelled', true, 'restored', to_jsonb(restored), 'skipped', to_jsonb(skipped));
end;
$$;

-- Deletes the rows of `target` matching `condition` after the rows that reference them through a foreign key that
-- would block or cascade (recursively, so the order is always safe). SET NULL keys are left to PostgreSQL.
create function zipmori_private.purge_rows(target regclass, condition text, depth integer default 0) returns void
language plpgsql set search_path = '' as $$
declare
  fk record;
  child_condition text;
  matched boolean;
begin
  if depth > 32 then raise exception using errcode = '54001', message = 'PURGE_TOO_DEEP'; end if;
  for fk in
    select c.conrelid::regclass as child,
      (select string_agg(quote_ident(a.attname), ', ' order by k.ord)
        from unnest(c.conkey) with ordinality k(attnum, ord)
        join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as child_columns,
      (select string_agg(quote_ident(a.attname), ', ' order by k.ord)
        from unnest(c.confkey) with ordinality k(attnum, ord)
        join pg_catalog.pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) as parent_columns
    from pg_catalog.pg_constraint c
    where c.contype = 'f' and c.confrelid = target and c.confdeltype in ('a', 'r', 'c')
    order by c.conrelid::regclass::text, c.conname
  loop
    child_condition := format('(%s) in (select %s from %s where %s)', fk.child_columns, fk.parent_columns, target, condition);
    execute format('select exists (select 1 from %s where %s)', fk.child, child_condition) into matched;
    if matched then perform zipmori_private.purge_rows(fk.child, child_condition, depth + 1); end if;
  end loop;
  execute format('delete from %s where %s', target, condition);
end;
$$;

-- A household nobody can open again: every row of every table that names it (with or without a foreign key, such
-- as reminders and item events), then the household.
create function zipmori_private.purge_household(household uuid) returns void
language plpgsql set search_path = '' as $$
declare
  scoped record;
begin
  for scoped in
    select c.oid::regclass as rel from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'household_id' and not a.attisdropped
    where c.relkind in ('r', 'p') and n.nspname in ('public', 'zipmori_private')
      and c.oid <> 'public.households'::regclass
    order by c.oid::regclass::text
  loop
    perform zipmori_private.purge_rows(scoped.rel, format('household_id = %L', household));
  end loop;
  perform zipmori_private.purge_rows('public.households'::regclass, format('id = %L', household));
end;
$$;

-- Before the Auth user goes: every row naming one of its memberships through a foreign key without a delete rule
-- is blanked when that column may be empty (a deadline's person, a step's assignee; the row's version moves so an
-- older edit cannot put the name back) or removed when it may not (its assignments, its inbox). Then its
-- membership rows go.
create function zipmori_private.release_member_references(account uuid) returns void
language plpgsql set search_path = '' as $$
declare
  fk record;
  bump text;
begin
  for fk in
    select c.conrelid::regclass as child, a.attname as user_column, not a.attnotnull as nullable,
      exists (select 1 from pg_catalog.pg_attribute v where v.attrelid = c.conrelid and v.attname = 'version'
        and not v.attisdropped) as versioned,
      exists (select 1 from pg_catalog.pg_attribute v where v.attrelid = c.conrelid and v.attname = 'updated_at'
        and not v.attisdropped) as stamped
    from pg_catalog.pg_constraint c
    cross join lateral unnest(c.conkey, c.confkey) k(child_attnum, parent_attnum)
    join pg_catalog.pg_attribute parent on parent.attrelid = c.confrelid and parent.attnum = k.parent_attnum
      and parent.attname = 'user_id'
    join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.child_attnum
    where c.contype = 'f' and c.confrelid = 'public.household_memberships'::regclass and c.confdeltype in ('a', 'r')
    order by c.conrelid::regclass::text, c.conname
  loop
    if fk.nullable then
      bump := case when fk.versioned then ', version = version + 1' else '' end
        || case when fk.stamped then ', updated_at = now()' else '' end;
      execute format('update %s set %I = null%s where %I = %L', fk.child, fk.user_column, bump, fk.user_column, account);
    else
      perform zipmori_private.purge_rows(fk.child, format('%I = %L', fk.user_column, account));
    end if;
  end loop;
  delete from public.household_memberships where user_id = account;
end;
$$;

-- Account ids copied into history and templates (no foreign key holds them): blanked so the records read
-- '탈퇴한 구성원' instead of the id. Task history keeps its events; a repeat rule stops naming it for later steps.
create function zipmori_private.forget_account_ids(account uuid) returns void
language plpgsql set search_path = '' as $$
declare
  id_text jsonb := to_jsonb(account::text);
begin
  update public.task_events set detail = jsonb_set(detail, '{user_id}', 'null'::jsonb)
    where detail -> 'user_id' = id_text;
  update public.task_events e set detail = jsonb_set(e.detail, '{assignees}', (
      select coalesce(jsonb_agg(a.value order by a.ordinality), '[]'::jsonb)
      from jsonb_array_elements(e.detail -> 'assignees') with ordinality a where a.value <> id_text))
    where jsonb_typeof(e.detail -> 'assignees') = 'array' and e.detail -> 'assignees' @> jsonb_build_array(id_text);
  update public.task_rules r set assignees = array_remove(r.assignees, account), updated_at = now()
    where account = any(r.assignees);
  update public.task_rules r set steps = (
      select coalesce(jsonb_agg(case when s.value -> 'assignee_id' = id_text
        then jsonb_set(s.value, '{assignee_id}', 'null'::jsonb) else s.value end order by s.ordinality), '[]'::jsonb)
      from jsonb_array_elements(r.steps) with ordinality s), updated_at = now()
    where r.steps @> jsonb_build_array(jsonb_build_object('assignee_id', id_text));
end;
$$;

-- account-purge (service_role): the accounts whose 30 days are over, oldest first, including any left half done.
create function public.due_account_deletions(max_rows integer) returns table (user_id uuid)
language sql stable security definer set search_path = '' as $$
  select d.user_id from zipmori_private.account_deletions d
  where d.purge_after <= now()
  order by d.purge_after, d.user_id
  limit greatest(1, least(coalesce(max_rows, 20), 100));
$$;

-- account-purge (service_role): deletes the account's own data in one transaction and returns the files to remove.
-- Run again after a failure, it returns the same files without deleting anything twice.
create function public.purge_account_data(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pending zipmori_private.account_deletions%rowtype;
  membership record;
  heir uuid;
  doomed uuid[];
  household uuid;
  collected jsonb;
  deadline uuid;
begin
  if p_user_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  perform zipmori_private.lock_account_deletion(p_user_id);
  select * into pending from zipmori_private.account_deletions where user_id = p_user_id for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_PENDING'; end if;
  if pending.purged_at is not null then return pending.files; end if;
  if now() < pending.purge_after then raise exception using errcode = '22023', message = 'NOT_DUE'; end if;

  -- A membership still active (joined while waiting) ends like a leave. An admin with others hands the role to the
  -- member who joined first, as transfer_household_admin does, so no household is left without one.
  for membership in
    select m.household_id, m.role from public.household_memberships m join public.households h on h.id = m.household_id
      where m.user_id = p_user_id and m.removed_at is null and h.deleted_at is null order by m.household_id
  loop
    perform 1 from public.households where id = membership.household_id for update;
    select m.user_id into heir from public.household_memberships m
      where m.household_id = membership.household_id and m.user_id <> p_user_id and m.removed_at is null
      order by m.joined_at, m.user_id limit 1;
    if heir is not null and membership.role = 'ADMIN' then
      update public.household_memberships set role = 'ADMIN' where household_id = membership.household_id and user_id = heir;
      update public.household_memberships set role = 'MEMBER' where household_id = membership.household_id and user_id = p_user_id;
      update public.households set version = version + 1 where id = membership.household_id;
      update zipmori_private.household_invites set revoked_at = now()
        where household_id = membership.household_id and issued_by = p_user_id and revoked_at is null and consumed_at is null;
      perform zipmori_private.record_activity(membership.household_id, p_user_id, 'ADMIN_TRANSFERRED');
    end if;
    update public.household_memberships set removed_at = now()
      where household_id = membership.household_id and user_id = p_user_id;
    perform zipmori_private.record_activity(membership.household_id, p_user_id, 'MEMBER_LEFT');
    if heir is null then
      update public.households set deleted_at = now(), version = version + 1 where id = membership.household_id;
    end if;
  end loop;

  -- Households this account was the last to leave: closed, and nobody can open them again.
  select coalesce(array_agg(h.id order by h.id), '{}') into doomed
  from public.households h join public.household_memberships m on m.household_id = h.id and m.user_id = p_user_id
  where h.deleted_at is not null and m.removed_at is not null
    and not exists (select 1 from public.household_memberships o where o.household_id = h.id and o.user_id <> p_user_id
      and (o.removed_at is null or o.removed_at > m.removed_at));

  select coalesce(jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'name', o.name) order by o.bucket_id, o.name), '[]'::jsonb)
    into collected from storage.objects o
    where (o.bucket_id = 'profile-photos' and split_part(o.name, '/', 1) = p_user_id::text)
       or (o.bucket_id in ('item-photos', 'household-photos')
         and split_part(o.name, '/', 1) in (select d::text from unnest(doomed) d));

  foreach household in array doomed loop
    perform zipmori_private.purge_household(household);
  end loop;

  -- 나만 보기 deadlines: nobody else can read them, so they go with their preparation tasks and pending reminders.
  -- 선택한 가족만 ones stay for their readers (the owner is blanked with the Auth user; nobody can change them).
  for deadline in select d.id from public.deadlines d where d.owner_id = p_user_id and d.visibility = 'PRIVATE' loop
    perform zipmori_private.purge_rows('zipmori_private.reminders'::regclass, format(
      '(subject_type = %L and subject_id = %L) or (subject_type = %L and subject_id in (select o.id from public.task_occurrences o join public.tasks t on t.id = o.task_id where t.deadline_id = %L))',
      'DEADLINE', deadline, 'TASK', deadline));
    perform zipmori_private.purge_rows('public.notifications'::regclass, format(
      '(kind = %L and subject_id = %L) or (kind = %L and subject_id in (select o.id from public.task_occurrences o join public.tasks t on t.id = o.task_id where t.deadline_id = %L))',
      'DEADLINE', deadline, 'TASK', deadline));
    perform zipmori_private.purge_rows('public.deadlines'::regclass, format('id = %L', deadline));
  end loop;

  -- Files that stay in shared households keep no link to the account: older Storage versions refuse to delete an
  -- Auth user who still owns objects (storage.objects.owner), and owner_id would keep its id.
  if exists (select 1 from pg_catalog.pg_attribute where attrelid = 'storage.objects'::regclass and attname = 'owner'
      and not attisdropped) then
    execute 'update storage.objects set owner = null where owner = $1' using p_user_id;
  end if;
  if exists (select 1 from pg_catalog.pg_attribute where attrelid = 'storage.objects'::regclass and attname = 'owner_id'
      and not attisdropped) then
    execute 'update storage.objects set owner_id = null where owner_id = $1' using p_user_id::text;
  end if;

  perform zipmori_private.forget_account_ids(p_user_id);
  perform zipmori_private.release_member_references(p_user_id);
  update zipmori_private.account_deletions set purged_at = now(), files = collected where user_id = p_user_id;
  return collected;
end;
$$;

-- account-purge (service_role): the last step, once the Auth user is gone.
create function public.finish_account_deletion(p_user_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform zipmori_private.lock_account_deletion(p_user_id);
  if exists (select 1 from auth.users where id = p_user_id) then
    raise exception using errcode = 'PT409', message = 'USER_NOT_DELETED';
  end if;
  delete from zipmori_private.account_deletions where user_id = p_user_id and purged_at is not null;
  return found;
end;
$$;

revoke all on function zipmori_private.signed_in_within(integer), zipmori_private.lock_account_deletion(uuid),
  zipmori_private.purge_rows(regclass, text, integer), zipmori_private.purge_household(uuid),
  zipmori_private.forget_account_ids(uuid), zipmori_private.release_member_references(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.request_account_deletion(uuid), public.get_account_deletion(),
  public.cancel_account_deletion(uuid), public.due_account_deletions(integer), public.purge_account_data(uuid),
  public.finish_account_deletion(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.request_account_deletion(uuid), public.get_account_deletion(),
  public.cancel_account_deletion(uuid) to authenticated;
grant execute on function public.due_account_deletions(integer), public.purge_account_data(uuid),
  public.finish_account_deletion(uuid) to service_role;
