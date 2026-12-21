-- S18-L: 만 14세 미만 가입 (개인정보 보호법 제22조의2, user decision 2026-12-21: 가구 안 보호자 승인, 방식 A).
-- Everyone says once whether they are under 14. A child joins only through a 아이 초대: an invite that a household
-- admin aged 14 or over makes with the guardian's consent attached; using it records that consent for the child.
-- Until then an account that said it is under 14 cannot create a household or use an ordinary invite.
-- An account that has not answered yet (null: accounts from before this migration) is not refused here: the app asks
-- first. Members see nothing of this: the answer and the consent are read by their owner only.

-- The answer, once (temporary assumption: it cannot be changed afterwards), and when a guardian's consent reached it.
alter table public.profiles
  add column age_group text,
  add column age_group_set_at timestamptz,
  add column guardian_consented_at timestamptz,
  add constraint profiles_age_group_check check (age_group in ('UNDER_14', 'AT_LEAST_14')),
  add constraint profiles_age_group_set_check check ((age_group is null) = (age_group_set_at is null)),
  add constraint profiles_guardian_consent_check check (guardian_consented_at is null or age_group = 'UNDER_14');

-- A 아이 초대 is an ordinary invite (one open invite per household, as before) that carries the consent: the version of
-- the consent text the guardian agreed to and when.
alter table zipmori_private.household_invites
  add column guardian_consent_version text,
  add column guardian_consented_at timestamptz,
  add constraint household_invites_guardian_consent_check
    check ((guardian_consent_version is null) = (guardian_consented_at is null));

-- The record of each consent that reached a child: who agreed, to which text, when, and when it was used. It stays
-- while the child's account does (a guardian who leaves later is blanked, the invite may be purged with its household).
create table zipmori_private.guardian_consents (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references auth.users(id) on delete cascade,
  guardian_id uuid references auth.users(id) on delete set null,
  invite_id uuid unique references zipmori_private.household_invites(id) on delete set null,
  consent_version text not null,
  consented_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  constraint guardian_consents_not_self check (guardian_id is distinct from child_id)
);
create index guardian_consents_child on zipmori_private.guardian_consents (child_id);
create index guardian_consents_guardian on zipmori_private.guardian_consents (guardian_id);
alter table zipmori_private.guardian_consents enable row level security;
revoke all on zipmori_private.guardian_consents from public, anon, authenticated, service_role;

-- The consent text the app shows (src/features/household), by its date. A new text needs a new version here and in
-- the app; an older app is refused rather than recording consent to a text it did not show.
create function zipmori_private.guardian_consent_version() returns text
language sql immutable set search_path = '' as $$
  select '2026-12-21'::text;
$$;

-- An account that said it is under 14 and has no guardian's consent yet.
create function zipmori_private.needs_guardian_consent(account uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.profiles p
    where p.user_id = account and p.age_group = 'UNDER_14' and p.guardian_consented_at is null);
$$;

create function zipmori_private.age_answer(account uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('age_group', p.age_group, 'guardian_consented_at', p.guardian_consented_at)
  from public.profiles p where p.user_id = account;
$$;

-- The caller's answer and consent (both null before they answer).
create function public.get_my_age_group() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  return coalesce(zipmori_private.age_answer(auth.uid()), jsonb_build_object('age_group', null, 'guardian_consented_at', null));
end;
$$;

-- The answer, given once. The same answer again is accepted (a retried request); another one is refused.
create function public.set_my_age_group(p_age_group text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  answered text;
begin
  if me is null then raise exception using errcode = '42501', message = 'NOT_SIGNED_IN'; end if;
  if p_age_group is null or p_age_group not in ('UNDER_14', 'AT_LEAST_14') then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  select p.age_group into answered from public.profiles p where p.user_id = me for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if answered is null then
    update public.profiles p set age_group = p_age_group, age_group_set_at = now(), updated_at = now() where p.user_id = me;
  elsif answered <> p_age_group then
    raise exception using errcode = 'PT409', message = 'AGE_GROUP_FIXED';
  end if;
  return zipmori_private.age_answer(me);
end;
$$;

-- A 아이 초대: an admin who said they are 14 or over agrees to the consent text of `p_consent_version`; the invite
-- (link and code, as issue_household_invite_with_code) carries it. It replaces the household's open invite.
create function public.issue_household_child_invite(
  p_request_id uuid, p_household_id uuid, p_token text, p_code text, p_consent_version text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  response jsonb;
begin
  if p_consent_version is distinct from zipmori_private.guardian_consent_version() then
    raise exception using errcode = '22023', message = 'CONSENT_OUTDATED';
  end if;
  if (select p.age_group from public.profiles p where p.user_id = actor) is distinct from 'AT_LEAST_14' then
    raise exception using errcode = 'PT403', message = 'GUARDIAN_AGE_REQUIRED';
  end if;
  response := zipmori_private.issue_invite(actor, p_request_id, p_household_id, zipmori_private.invite_digest(p_token),
    zipmori_private.invite_code_digest(p_code), 'issue_household_child_invite');
  -- A retried request returns the first answer; its invite already carries the consent (or has been replaced).
  update zipmori_private.household_invites i set guardian_consent_version = p_consent_version, guardian_consented_at = now()
    where i.id = (response ->> 'invite_id')::uuid and i.guardian_consent_version is null
      and i.revoked_at is null and i.consumed_at is null;
  return response;
end;
$$;

-- S05-F's invite consumption, with who may use which invite. A 아이 초대 is for an account that said it is under 14
-- (not consumed otherwise); using it records the consent. An ordinary invite is refused to an account under 14
-- without consent. A member under 14 from before this migration uses a 아이 초대 of their household to record the
-- consent (the invite is consumed; nothing else changes). Refusals are values ({error_code, reason}) like the rest.
create or replace function zipmori_private.accept_invite(actor uuid, request uuid, credential bytea, command_kind text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  invite zipmori_private.household_invites%rowtype;
  membership_role text;
  policy zipmori_private.invite_policy%rowtype;
  response jsonb;
  answered text;
  consented timestamptz;
  consumed boolean := false;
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

  -- S18-L: the profile row is locked so the answer cannot change while the invite is used.
  select p.age_group, p.guardian_consented_at into answered, consented
    from public.profiles p where p.user_id = actor for update;
  if invite.guardian_consent_version is not null then
    if answered is null then
      return jsonb_build_object('error_code', 'PT403', 'reason', 'AGE_GROUP_REQUIRED');
    elsif answered <> 'UNDER_14' then
      return jsonb_build_object('error_code', 'PT403', 'reason', 'CHILD_INVITE');
    end if;
  elsif answered = 'UNDER_14' and consented is null then
    return jsonb_build_object('error_code', 'PT403', 'reason', 'GUARDIAN_CONSENT_REQUIRED');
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
    consumed := true;
  elsif invite.guardian_consent_version is not null and invite.consumed_at is null and consented is null then
    update zipmori_private.household_invites set consumed_at = now(), consumed_by = actor where id = invite.id;
    consumed := true;
  end if;

  if consumed and invite.guardian_consent_version is not null then
    insert into zipmori_private.guardian_consents (child_id, guardian_id, invite_id, consent_version, consented_at)
      values (actor, invite.issued_by, invite.id, invite.guardian_consent_version, invite.guardian_consented_at);
    update public.profiles p set guardian_consented_at = coalesce(p.guardian_consented_at, invite.guardian_consented_at),
      updated_at = now() where p.user_id = actor;
  end if;

  response := jsonb_build_object('household_id', invite.household_id, 'role', membership_role);
  insert into zipmori_private.commands values (actor, command_kind, request, credential, response);
  return response;
end;
$$;

-- The link path raises the refusal; its message names the reason when there is one.
create or replace function public.join_household(p_request_id uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  response jsonb;
begin
  response := zipmori_private.accept_invite(actor, p_request_id, zipmori_private.invite_digest(p_token), 'join_household');
  if response ? 'error_code' then
    raise exception using errcode = response->>'error_code', message = coalesce(response->>'reason', 'INVITE_UNAVAILABLE');
  end if;
  return response;
end;
$$;

-- S03's household creation, refused to an account under 14 without consent (after the replay, so a finished
-- request still answers the same).
create or replace function public.create_household(p_request_id uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  household uuid;
  normalized_name text := regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  payload bytea;
  response jsonb;
begin
  if normalized_name is null or char_length(normalized_name) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(normalized_name, 'sha256');
  response := zipmori_private.replay(actor, 'create_household', p_request_id, payload);
  if response is not null then return response; end if;
  if zipmori_private.needs_guardian_consent(actor) then
    raise exception using errcode = 'PT403', message = 'GUARDIAN_CONSENT_REQUIRED';
  end if;

  insert into public.households (name, created_by)
    values (normalized_name, actor) returning id into household;
  insert into public.household_memberships (household_id, user_id, role)
    values (household, actor, 'ADMIN');
  perform zipmori_private.record_activity(household, actor, 'HOUSEHOLD_CREATED');
  response := jsonb_build_object('household_id', household, 'version', 1);
  insert into zipmori_private.commands values (actor, 'create_household', p_request_id, payload, response);
  return response;
end;
$$;

revoke all on function zipmori_private.guardian_consent_version(), zipmori_private.needs_guardian_consent(uuid),
  zipmori_private.age_answer(uuid) from public, anon, authenticated;
revoke all on function public.get_my_age_group(), public.set_my_age_group(text),
  public.issue_household_child_invite(uuid, uuid, text, text, text) from public, anon, service_role;
grant execute on function public.get_my_age_group(), public.set_my_age_group(text),
  public.issue_household_child_invite(uuid, uuid, text, text, text) to authenticated;
