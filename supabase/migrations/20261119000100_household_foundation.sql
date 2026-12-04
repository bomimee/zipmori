create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists zipmori_private;
revoke all on schema zipmori_private from public, anon, authenticated;
grant usage on schema zipmori_private to authenticated, service_role;

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(btrim(display_name)) between 1 and 50),
  created_at timestamptz not null default now()
);

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 50),
  timezone text not null default 'Asia/Seoul',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  version integer not null default 1 check (version > 0),
  deleted_at timestamptz
);

create table public.household_memberships (
  household_id uuid not null references public.households(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('ADMIN', 'MEMBER')),
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  primary key (household_id, user_id)
);
create index household_memberships_active_user on public.household_memberships (user_id, household_id)
  where removed_at is null;

create table zipmori_private.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  token_hash bytea not null unique,
  issued_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '72 hours'),
  revoked_at timestamptz,
  consumed_at timestamptz,
  consumed_by uuid references auth.users(id) on delete set null
);
create unique index household_invites_one_open on zipmori_private.household_invites (household_id)
  where revoked_at is null and consumed_at is null;

create table public.household_activity (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  actor_id uuid references auth.users(id) on delete set null,
  kind text not null check (kind in ('HOUSEHOLD_CREATED', 'MEMBER_JOINED')),
  created_at timestamptz not null default now()
);
create index household_activity_cursor on public.household_activity (household_id, created_at desc, id desc);

create table zipmori_private.outbox (
  activity_id uuid primary key references public.household_activity(id),
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

create table zipmori_private.commands (
  actor_id uuid not null references auth.users(id) on delete cascade,
  command text not null,
  request_id uuid not null,
  payload_hash bytea not null,
  result jsonb not null,
  primary key (actor_id, command, request_id)
);

alter table public.profiles enable row level security;
alter table public.households enable row level security;
alter table public.household_memberships enable row level security;
alter table public.household_activity enable row level security;
alter table zipmori_private.household_invites enable row level security;
alter table zipmori_private.commands enable row level security;
alter table zipmori_private.outbox enable row level security;

revoke all on public.profiles, public.households, public.household_memberships, public.household_activity
  from public, anon, authenticated;
grant select on public.profiles, public.households, public.household_memberships, public.household_activity
  to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant select, update (processed_at) on zipmori_private.outbox to service_role;

create function zipmori_private.create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id) values (new.id);
  return new;
end;
$$;
create trigger zipmori_create_profile after insert on auth.users
  for each row execute function zipmori_private.create_profile();
insert into public.profiles (user_id) select id from auth.users on conflict do nothing;

create function zipmori_private.household_role(household uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.household_memberships m
  join public.households h on h.id = m.household_id
  where m.household_id = household and m.user_id = auth.uid()
    and m.removed_at is null and h.deleted_at is null;
$$;

create policy read_own_profile on public.profiles for select to authenticated using (user_id = (select auth.uid()));
create policy update_own_profile on public.profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy read_active_households on public.households for select to authenticated
  using (zipmori_private.household_role(id) is not null);
create policy read_active_memberships on public.household_memberships for select to authenticated
  using (removed_at is null and zipmori_private.household_role(household_id) is not null);
create policy read_household_activity on public.household_activity for select to authenticated
  using (zipmori_private.household_role(household_id) is not null);

-- S03 photo scope is household cover images. Other media will have separate policies.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('household-photos', 'household-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']);

create function zipmori_private.photo_role(object_name text) returns text
language sql stable set search_path = '' as $$
  select case when object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-zA-Z0-9_-]+[.](jpg|jpeg|png|webp)$'
    then zipmori_private.household_role(split_part(object_name, '/', 1)::uuid)
    end;
$$;
create policy read_household_photo on storage.objects for select to authenticated
  using (bucket_id = 'household-photos' and zipmori_private.photo_role(name) is not null);
create policy upload_household_photo on storage.objects for insert to authenticated
  with check (bucket_id = 'household-photos' and zipmori_private.photo_role(name) = 'ADMIN');
create policy delete_household_photo on storage.objects for delete to authenticated
  using (bucket_id = 'household-photos' and zipmori_private.photo_role(name) = 'ADMIN');

create function zipmori_private.command_actor(request_id uuid) returns uuid
language plpgsql set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null then
    raise exception using errcode = '28000', message = 'UNAUTHENTICATED';
  end if;
  if request_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text || ':' || request_id::text, 0));
  return actor;
end;
$$;

create function zipmori_private.replay(actor uuid, kind text, request uuid, payload bytea) returns jsonb
language plpgsql set search_path = '' as $$
declare previous zipmori_private.commands%rowtype;
begin
  select * into previous from zipmori_private.commands c
  where (c.actor_id, c.command, c.request_id) = (actor, kind, request);
  if found then
    if previous.payload_hash <> payload then
      raise exception using errcode = 'PT409', message = 'CONFLICT';
    end if;
    if zipmori_private.household_role((previous.result->>'household_id')::uuid) is null then
      raise exception using errcode = 'PT404', message = 'NOT_FOUND';
    end if;
    return previous.result;
  end if;
  return null;
end;
$$;

create function zipmori_private.record_activity(household uuid, actor uuid, event_kind text) returns void
language plpgsql set search_path = '' as $$
declare activity uuid;
begin
  insert into public.household_activity (household_id, actor_id, kind)
    values (household, actor, event_kind) returning id into activity;
  insert into zipmori_private.outbox (activity_id) values (activity);
end;
$$;

create function zipmori_private.invite_digest(invite_token text) returns bytea
language plpgsql immutable set search_path = '' as $$
begin
  if invite_token is null or invite_token !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  return extensions.digest(decode(invite_token, 'hex'), 'sha256');
end;
$$;

create function public.create_household(p_request_id uuid, p_name text) returns jsonb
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

create function public.issue_household_invite(p_request_id uuid, p_household_id uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  token_digest bytea := zipmori_private.invite_digest(p_token);
  payload bytea := extensions.digest(p_household_id::text || ':' || encode(token_digest, 'hex'), 'sha256');
  invite zipmori_private.household_invites%rowtype;
  response jsonb;
begin
  if zipmori_private.household_role(p_household_id) is distinct from 'ADMIN' then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  perform 1 from public.households where id = p_household_id and deleted_at is null for update;
  if not found or zipmori_private.household_role(p_household_id) is distinct from 'ADMIN' then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  response := zipmori_private.replay(actor, 'issue_household_invite', p_request_id, payload);
  if response is not null then return response; end if;

  update zipmori_private.household_invites set revoked_at = now()
    where household_id = p_household_id and revoked_at is null and consumed_at is null;
  insert into zipmori_private.household_invites (household_id, token_hash, issued_by)
    values (p_household_id, token_digest, actor) returning * into invite;
  response := jsonb_build_object('household_id', p_household_id, 'invite_id', invite.id, 'expires_at', invite.expires_at);
  insert into zipmori_private.commands values (actor, 'issue_household_invite', p_request_id, payload, response);
  return response;
exception when unique_violation then
  raise exception using errcode = 'PT409', message = 'CONFLICT';
end;
$$;

create function public.join_household(p_request_id uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  token_digest bytea := zipmori_private.invite_digest(p_token);
  invite zipmori_private.household_invites%rowtype;
  membership_role text;
  response jsonb;
begin
  response := zipmori_private.replay(actor, 'join_household', p_request_id, token_digest);
  if response is not null then return response; end if;

  select * into invite from zipmori_private.household_invites where token_hash = token_digest;
  perform 1 from public.households where id = invite.household_id and deleted_at is null for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;

  -- Read again under the same household lock used by issuance and future role changes.
  select * into invite from zipmori_private.household_invites where token_hash = token_digest;
  membership_role := zipmori_private.household_role(invite.household_id);
  if invite.revoked_at is not null or invite.expires_at <= clock_timestamp()
    or (invite.consumed_at is not null and invite.consumed_by is distinct from actor)
    or not exists (
      select 1 from public.household_memberships m where m.household_id = invite.household_id
        and m.user_id = invite.issued_by and m.role = 'ADMIN' and m.removed_at is null
    ) then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;

  if membership_role is null then
    if invite.consumed_at is not null or exists (
      select 1 from public.household_memberships m where m.household_id = invite.household_id
        and m.user_id = actor and m.removed_at >= invite.created_at
    ) then
      raise exception using errcode = 'PT404', message = 'NOT_FOUND';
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
  insert into zipmori_private.commands values (actor, 'join_household', p_request_id, token_digest, response);
  return response;
end;
$$;

revoke all on all functions in schema zipmori_private from public, anon, authenticated;
grant execute on function zipmori_private.household_role(uuid), zipmori_private.photo_role(text) to authenticated;
revoke all on function public.create_household(uuid, text), public.issue_household_invite(uuid, uuid, text),
  public.join_household(uuid, text) from public, anon, authenticated;
grant execute on function public.create_household(uuid, text), public.issue_household_invite(uuid, uuid, text),
  public.join_household(uuid, text) to authenticated;
