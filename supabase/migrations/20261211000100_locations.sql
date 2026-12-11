-- S06: household storage location hierarchy (LOC-001~003).
-- P-06 development defaults: at most 6 levels including the top level, no cascading
-- delete, and a location with live children must be emptied first. S07 extends the
-- delete check to items. Photos and activity events are added with their features.

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  parent_id uuid,
  name text not null check (char_length(name) between 1 and 100),
  kind text not null check (kind in ('ROOM', 'FURNITURE', 'SHELF', 'BOX', 'OTHER')),
  description text check (char_length(description) between 1 and 1000),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1 check (version > 0),
  deleted_at timestamptz,
  constraint locations_household_scope unique (household_id, id),
  -- A parent can only ever be a location of the same household.
  constraint locations_parent_same_household foreign key (household_id, parent_id)
    references public.locations (household_id, id),
  constraint locations_not_own_parent check (parent_id is distinct from id)
);
create index locations_children on public.locations (household_id, parent_id, name, id);

alter table public.locations enable row level security;
revoke all on public.locations from public, anon, authenticated;
grant select on public.locations to authenticated;
create policy read_household_locations on public.locations for select to authenticated
  using (deleted_at is null and zipmori_private.household_role(household_id) is not null);

create function zipmori_private.normalize_text(value text) returns text
language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(value, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
$$;

-- Root-to-target names of a location visible to the caller; [] for none (top level).
create function zipmori_private.location_path(location uuid) returns jsonb
language sql stable set search_path = '' as $$
  with recursive up as (
    select l.id, l.parent_id, l.name, 1 as distance from public.locations l where l.id = location
    union all
    select l.id, l.parent_id, l.name, up.distance + 1
      from public.locations l join up on l.id = up.parent_id
      where up.distance < 6
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', up.id, 'name', up.name) order by up.distance desc), '[]'::jsonb)
  from up;
$$;

-- All location changes of a household share the household row lock used by membership
-- commands. Validation below therefore sees a hierarchy no concurrent move can change.
create function zipmori_private.lock_location_household(household uuid) returns void
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.households where id = household and deleted_at is null for update;
  if not found or zipmori_private.household_role(household) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
end;
$$;

create function zipmori_private.check_location_fields(household uuid, location_name text, location_kind text, location_description text)
returns void
language plpgsql immutable set search_path = '' as $$
begin
  if household is null or location_name is null or char_length(location_name) > 100
    or location_kind is null or location_kind not in ('ROOM', 'FURNITURE', 'SHELF', 'BOX', 'OTHER')
    or char_length(location_description) > 1000 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
end;
$$;

-- Validates placing `location` (null when creating) directly under `parent` (null: top level).
create function zipmori_private.check_location_parent(household uuid, location uuid, parent uuid) returns void
language plpgsql stable set search_path = '' as $$
declare
  parent_depth integer := 0;
  creates_cycle boolean := false;
  subtree_height integer := 1;
begin
  if parent is not null then
    with recursive up as (
      select l.id, l.parent_id, 1 as steps from public.locations l
        where l.household_id = household and l.id = parent and l.deleted_at is null
      union all
      select l.id, l.parent_id, up.steps + 1 from public.locations l join up on l.id = up.parent_id
        where l.household_id = household and l.deleted_at is null and up.steps < 7
    )
    select count(*), coalesce(bool_or(up.id = location), false) into parent_depth, creates_cycle from up;
    if parent_depth = 0 then raise exception using errcode = 'PT404', message = 'PARENT_NOT_FOUND'; end if;
    if creates_cycle then raise exception using errcode = '22023', message = 'LOCATION_CYCLE'; end if;
  end if;
  if location is not null then
    with recursive down as (
      select l.id, 1 as level from public.locations l
        where l.household_id = household and l.id = location and l.deleted_at is null
      union all
      select c.id, down.level + 1 from public.locations c join down on c.parent_id = down.id
        where c.household_id = household and c.deleted_at is null and down.level < 7
    )
    select coalesce(max(down.level), 1) into subtree_height from down;
  end if;
  if parent_depth + subtree_height > 6 then
    raise exception using errcode = '22023', message = 'LOCATION_TOO_DEEP';
  end if;
end;
$$;

create function public.create_location(
  p_request_id uuid, p_household_id uuid, p_parent_id uuid, p_name text, p_kind text, p_description text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  location_name text := zipmori_private.normalize_text(p_name);
  location_description text := zipmori_private.normalize_text(p_description);
  payload bytea;
  response jsonb;
  location uuid;
begin
  perform zipmori_private.check_location_fields(p_household_id, location_name, p_kind, location_description);
  payload := extensions.digest(jsonb_build_array(p_household_id, p_parent_id, location_name, p_kind, location_description)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'create_location', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.check_location_parent(p_household_id, null, p_parent_id);
  insert into public.locations (household_id, parent_id, name, kind, description, created_by, updated_by)
    values (p_household_id, p_parent_id, location_name, p_kind, location_description, actor, actor)
    returning id into location;
  response := jsonb_build_object('household_id', p_household_id, 'location_id', location, 'version', 1);
  insert into zipmori_private.commands values (actor, 'create_location', p_request_id, payload, response);
  return response;
end;
$$;

-- Edits fields and/or moves the location (LOC-002 EDIT, LOC-003 move).
create function public.update_location(
  p_request_id uuid, p_household_id uuid, p_location_id uuid, p_expected_version integer,
  p_parent_id uuid, p_name text, p_kind text, p_description text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  location_name text := zipmori_private.normalize_text(p_name);
  location_description text := zipmori_private.normalize_text(p_description);
  payload bytea;
  response jsonb;
  current_location public.locations%rowtype;
begin
  perform zipmori_private.check_location_fields(p_household_id, location_name, p_kind, location_description);
  if p_location_id is null or p_expected_version is null or p_expected_version < 1 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_location_id, p_expected_version,
    p_parent_id, location_name, p_kind, location_description)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  -- A retry returns its receipt even after later edits advanced the version.
  response := zipmori_private.replay(actor, 'update_location', p_request_id, payload);
  if response is not null then return response; end if;

  select * into current_location from public.locations
    where household_id = p_household_id and id = p_location_id and deleted_at is null for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if current_location.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'LOCATION_CHANGED';
  end if;
  if p_parent_id is distinct from current_location.parent_id then
    perform zipmori_private.check_location_parent(p_household_id, p_location_id, p_parent_id);
  end if;
  update public.locations set parent_id = p_parent_id, name = location_name, kind = p_kind,
    description = location_description, updated_by = actor, updated_at = now(), version = version + 1
    where id = p_location_id;
  response := jsonb_build_object('household_id', p_household_id, 'location_id', p_location_id,
    'version', current_location.version + 1);
  insert into zipmori_private.commands values (actor, 'update_location', p_request_id, payload, response);
  return response;
end;
$$;

create function public.delete_location(
  p_request_id uuid, p_household_id uuid, p_location_id uuid, p_expected_version integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_location public.locations%rowtype;
begin
  if p_household_id is null or p_location_id is null or p_expected_version is null or p_expected_version < 1 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_location_id, p_expected_version)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'delete_location', p_request_id, payload);
  if response is not null then return response; end if;

  select * into current_location from public.locations
    where household_id = p_household_id and id = p_location_id and deleted_at is null for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if current_location.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'LOCATION_CHANGED';
  end if;
  if exists (select 1 from public.locations c
    where c.household_id = p_household_id and c.parent_id = p_location_id and c.deleted_at is null) then
    raise exception using errcode = '22023', message = 'LOCATION_NOT_EMPTY';
  end if;
  update public.locations set deleted_at = now(), updated_by = actor, updated_at = now(), version = version + 1
    where id = p_location_id;
  response := jsonb_build_object('household_id', p_household_id, 'location_id', p_location_id,
    'version', current_location.version + 1, 'deleted', true);
  insert into zipmori_private.commands values (actor, 'delete_location', p_request_id, payload, response);
  return response;
end;
$$;

-- Reads run with the caller's rights, so RLS limits every row and path to the household.
-- Without a query: direct children of p_parent_id (null: top level). With a query: name
-- matches at any level. Keyset order is (name, id); pass the last row to continue.
create function public.list_locations(
  p_household_id uuid, p_parent_id uuid default null, p_query text default null,
  p_after_name text default null, p_after_id uuid default null, p_limit integer default 50
) returns table (
  id uuid, parent_id uuid, name text, kind text, description text, version integer,
  child_count integer, path jsonb
)
language plpgsql stable set search_path = '' as $$
declare search text := lower(zipmori_private.normalize_text(p_query));
begin
  if p_household_id is null or p_limit is null or p_limit not between 1 and 50
    or char_length(search) > 100 or (p_after_name is null) <> (p_after_id is null) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if search is null and p_parent_id is not null and not exists (
    select 1 from public.locations l where l.household_id = p_household_id and l.id = p_parent_id
  ) then
    raise exception using errcode = 'PT404', message = 'NOT_FOUND';
  end if;
  return query
    select l.id, l.parent_id, l.name, l.kind, l.description, l.version,
      (select count(*)::integer from public.locations c where c.household_id = l.household_id and c.parent_id = l.id),
      zipmori_private.location_path(l.parent_id)
    from public.locations l
    where l.household_id = p_household_id
      and (case when search is null
        then (p_parent_id is null and l.parent_id is null) or l.parent_id = p_parent_id
        else strpos(lower(l.name), search) > 0 end)
      and (p_after_name is null or (l.name, l.id) > (p_after_name, p_after_id))
    order by l.name, l.id
    limit p_limit;
end;
$$;

create function public.get_location(p_household_id uuid, p_location_id uuid) returns table (
  id uuid, parent_id uuid, name text, kind text, description text, version integer,
  child_count integer, path jsonb
)
language plpgsql stable set search_path = '' as $$
begin
  if p_household_id is null or p_location_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    select l.id, l.parent_id, l.name, l.kind, l.description, l.version,
      (select count(*)::integer from public.locations c where c.household_id = l.household_id and c.parent_id = l.id),
      zipmori_private.location_path(l.parent_id)
    from public.locations l
    where l.household_id = p_household_id and l.id = p_location_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
end;
$$;

revoke all on function zipmori_private.normalize_text(text), zipmori_private.location_path(uuid),
  zipmori_private.lock_location_household(uuid), zipmori_private.check_location_fields(uuid, text, text, text),
  zipmori_private.check_location_parent(uuid, uuid, uuid) from public, anon, authenticated;
-- The invoker read RPCs call these two as the signed-in user, under RLS.
grant execute on function zipmori_private.normalize_text(text), zipmori_private.location_path(uuid) to authenticated;
revoke all on function
  public.create_location(uuid, uuid, uuid, text, text, text),
  public.update_location(uuid, uuid, uuid, integer, uuid, text, text, text),
  public.delete_location(uuid, uuid, uuid, integer),
  public.list_locations(uuid, uuid, text, text, uuid, integer),
  public.get_location(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.create_location(uuid, uuid, uuid, text, text, text),
  public.update_location(uuid, uuid, uuid, integer, uuid, text, text, text),
  public.delete_location(uuid, uuid, uuid, integer),
  public.list_locations(uuid, uuid, text, text, uuid, integer),
  public.get_location(uuid, uuid)
  to authenticated;
