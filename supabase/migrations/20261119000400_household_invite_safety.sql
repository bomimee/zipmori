-- S05-F development defaults. These operational limits are not paid-plan limits.
create table zipmori_private.invite_policy (
  singleton boolean primary key default true check (singleton),
  max_members integer not null check (max_members >= 2),
  code_attempt_limit integer not null check (code_attempt_limit between 1 and 100),
  code_window_seconds integer not null check (code_window_seconds between 60 and 86400)
);
insert into zipmori_private.invite_policy values (true, 20, 5, 900);

create table zipmori_private.invite_code_attempts (
  actor_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null,
  attempts integer not null check (attempts > 0)
);
alter table zipmori_private.invite_policy enable row level security;
alter table zipmori_private.invite_code_attempts enable row level security;
revoke all on zipmori_private.invite_policy, zipmori_private.invite_code_attempts
  from public, anon, authenticated;

alter table zipmori_private.household_invites add column code_hash bytea unique
  check (code_hash is null or octet_length(code_hash) = 32);

create function zipmori_private.invite_code_digest(invite_code text) returns bytea
language plpgsql immutable set search_path = '' as $$
declare normalized text := upper(btrim(invite_code));
begin
  if normalized is null or normalized !~ '^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-?[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$' then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  return extensions.digest('zipmori:invite-code:' || replace(normalized, '-', ''), 'sha256');
end;
$$;

create function zipmori_private.issue_invite(
  actor uuid, request uuid, household uuid, token_digest bytea, code_digest bytea, command_kind text
) returns jsonb
language plpgsql set search_path = '' as $$
declare
  payload bytea := extensions.digest(household::text || ':' || encode(token_digest, 'hex') ||
    case when code_digest is null then '' else ':' || encode(code_digest, 'hex') end, 'sha256');
  invite zipmori_private.household_invites%rowtype;
  policy zipmori_private.invite_policy%rowtype;
  response jsonb;
begin
  perform 1 from public.households where id = household and deleted_at is null for update;
  if not found or zipmori_private.household_role(household) is distinct from 'ADMIN' then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  response := zipmori_private.replay(actor, command_kind, request, payload);
  if response is not null then return response; end if;
  select * into strict policy from zipmori_private.invite_policy;
  if (select count(*) from public.household_memberships where household_id = household and removed_at is null) >= policy.max_members then
    raise exception using errcode = 'PT422', message = 'HOUSEHOLD_FULL';
  end if;

  update zipmori_private.household_invites set revoked_at = now()
    where household_id = household and revoked_at is null and consumed_at is null;
  insert into zipmori_private.household_invites (household_id, token_hash, code_hash, issued_by)
    values (household, token_digest, code_digest, actor) returning * into invite;
  response := jsonb_build_object('household_id', household, 'invite_id', invite.id, 'expires_at', invite.expires_at);
  insert into zipmori_private.commands values (actor, command_kind, request, payload, response);
  return response;
exception when unique_violation then
  raise exception using errcode = 'PT409', message = 'CONFLICT';
end;
$$;

-- Keep the legacy token-only RPC available, with the same capacity check.
create or replace function public.issue_household_invite(p_request_id uuid, p_household_id uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := zipmori_private.command_actor(p_request_id);
begin
  return zipmori_private.issue_invite(actor, p_request_id, p_household_id,
    zipmori_private.invite_digest(p_token), null, 'issue_household_invite');
end;
$$;

create function public.issue_household_invite_with_code(
  p_request_id uuid, p_household_id uuid, p_token text, p_code text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := zipmori_private.command_actor(p_request_id);
begin
  return zipmori_private.issue_invite(actor, p_request_id, p_household_id,
    zipmori_private.invite_digest(p_token), zipmori_private.invite_code_digest(p_code), 'issue_household_invite_with_code');
end;
$$;

-- Shared consumption path: both credentials consume the same invite under the
-- household lock used by issue/revoke/remove/transfer. No plaintext is stored.
create function zipmori_private.accept_invite(actor uuid, request uuid, credential bytea, command_kind text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  invite zipmori_private.household_invites%rowtype;
  membership_role text;
  policy zipmori_private.invite_policy%rowtype;
  response jsonb;
begin
  response := zipmori_private.replay(actor, command_kind, request, credential);
  if response is not null then return response; end if;
  select * into invite from zipmori_private.household_invites
    where case when command_kind = 'join_household_code' then code_hash = credential else token_hash = credential end;
  perform 1 from public.households where id = invite.household_id and deleted_at is null for update;
  if not found then return jsonb_build_object('error_code', 'PT404'); end if;

  select * into invite from zipmori_private.household_invites where id = invite.id;
  membership_role := zipmori_private.household_role(invite.household_id);
  if invite.revoked_at is not null or invite.expires_at <= clock_timestamp()
    or (invite.consumed_at is not null and invite.consumed_by is distinct from actor)
    or not exists (
      select 1 from public.household_memberships m where m.household_id = invite.household_id
        and m.user_id = invite.issued_by and m.role = 'ADMIN' and m.removed_at is null
    ) then
    return jsonb_build_object('error_code', 'PT404');
  end if;

  if membership_role is null then
    if invite.consumed_at is not null or exists (
      select 1 from public.household_memberships m where m.household_id = invite.household_id
        and m.user_id = actor and m.removed_at >= invite.created_at
    ) then
      return jsonb_build_object('error_code', 'PT404');
    end if;
    select * into strict policy from zipmori_private.invite_policy;
    if (select count(*) from public.household_memberships where household_id = invite.household_id and removed_at is null) >= policy.max_members then
      return jsonb_build_object('error_code', 'PT422');
    end if;
    insert into public.household_memberships (household_id, user_id, role)
      values (invite.household_id, actor, 'MEMBER')
      on conflict (household_id, user_id) do update
        set role = 'MEMBER', removed_at = null, joined_at = now();
    update zipmori_private.household_invites set consumed_at = now(), consumed_by = actor where id = invite.id;
    perform zipmori_private.record_activity(invite.household_id, actor, 'MEMBER_JOINED');
    membership_role := 'MEMBER';
  end if;

  response := jsonb_build_object('household_id', invite.household_id, 'role', membership_role);
  insert into zipmori_private.commands values (actor, command_kind, request, credential, response);
  return response;
end;
$$;

create or replace function public.join_household(p_request_id uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  response jsonb;
begin
  response := zipmori_private.accept_invite(actor, p_request_id, zipmori_private.invite_digest(p_token), 'join_household');
  if response ? 'error_code' then
    raise exception using errcode = response->>'error_code', message = 'INVITE_UNAVAILABLE';
  end if;
  return response;
end;
$$;

-- Expected code failures are VALUES, not exceptions: PostgREST must commit the
-- attempt even on invalid/expired/full invitations. Never raise after counting.
create function public.join_household_code(p_request_id uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  credential bytea;
  policy zipmori_private.invite_policy%rowtype;
  attempt zipmori_private.invite_code_attempts%rowtype;
  checked_at timestamptz;
  response jsonb;
begin
  -- Serialize across request UUIDs, devices and candidate codes for this actor.
  perform pg_advisory_xact_lock(hashtextextended('invite-code:' || actor::text, 0));
  begin
    credential := zipmori_private.invite_code_digest(p_code);
    response := zipmori_private.replay(actor, 'join_household_code', p_request_id, credential);
    if response is not null then return response; end if;
  exception
    when sqlstate '22023' then credential := null;
    when sqlstate 'PT404' or sqlstate 'PT409' then return jsonb_build_object('error_code', sqlstate);
  end;

  select * into strict policy from zipmori_private.invite_policy;
  checked_at := clock_timestamp();
  select * into attempt from zipmori_private.invite_code_attempts where actor_id = actor;
  if found and attempt.window_started_at + make_interval(secs => policy.code_window_seconds) > checked_at
    and attempt.attempts >= policy.code_attempt_limit then
    return jsonb_build_object('error_code', 'PT429', 'retry_after_seconds',
      greatest(1, ceil(extract(epoch from attempt.window_started_at + make_interval(secs => policy.code_window_seconds) - checked_at))::integer));
  end if;
  insert into zipmori_private.invite_code_attempts values (actor, checked_at, 1)
    on conflict (actor_id) do update set
      window_started_at = case when invite_code_attempts.window_started_at + make_interval(secs => policy.code_window_seconds) <= checked_at
        then checked_at else invite_code_attempts.window_started_at end,
      attempts = case when invite_code_attempts.window_started_at + make_interval(secs => policy.code_window_seconds) <= checked_at
        then 1 else invite_code_attempts.attempts + 1 end;
  if credential is null then return jsonb_build_object('error_code', '22023'); end if;

  begin
    return zipmori_private.accept_invite(actor, p_request_id, credential, 'join_household_code');
  exception when sqlstate 'PT404' or sqlstate 'PT409' then
    return jsonb_build_object('error_code', sqlstate);
  end;
end;
$$;

revoke all on function zipmori_private.invite_code_digest(text),
  zipmori_private.issue_invite(uuid, uuid, uuid, bytea, bytea, text),
  zipmori_private.accept_invite(uuid, uuid, bytea, text) from public, anon, authenticated;
revoke all on function public.issue_household_invite_with_code(uuid, uuid, text, text),
  public.join_household_code(uuid, text) from public, anon, authenticated;
grant execute on function public.issue_household_invite_with_code(uuid, uuid, text, text),
  public.join_household_code(uuid, text) to authenticated;
