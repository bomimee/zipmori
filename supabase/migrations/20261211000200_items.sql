-- S07: household items (ITM-001~003).
-- P-01 development default: an item needs a name and a live location of the same household.
-- The location path is never copied onto an item, so moving a box moves its contents (TC-007).
-- Locations gain item counts, and P-06 now refuses deleting a location that still holds items.

create table public.items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  location_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  category text not null default 'OTHER' check (category in
    ('APPLIANCE', 'KITCHEN', 'CLOTHING', 'LIVING', 'TOOL', 'HEALTH', 'DOCUMENT', 'HOBBY', 'OTHER')),
  quantity integer not null default 1 check (quantity between 0 and 999999),
  description text check (char_length(description) between 1 and 1000),
  brand text check (char_length(brand) between 1 and 100),
  model_name text check (char_length(model_name) between 1 and 100),
  purchase_date date,
  tags text[] not null default '{}' check (cardinality(tags) <= 10),
  last_verified_at timestamptz not null default now(),
  last_verified_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1 check (version > 0),
  deleted_at timestamptz,
  constraint items_household_scope unique (household_id, id),
  -- An item can only ever be stored in a location of its own household.
  constraint items_location_same_household foreign key (household_id, location_id)
    references public.locations (household_id, id)
);
create index items_by_location on public.items (household_id, location_id, name, id);
create index items_recent on public.items (household_id, updated_at desc, id desc) where deleted_at is null;
create index items_by_name on public.items (household_id, name, id) where deleted_at is null;

alter table public.items enable row level security;
revoke all on public.items from public, anon, authenticated;
grant select on public.items to authenticated;
create policy read_household_items on public.items for select to authenticated
  using (deleted_at is null and zipmori_private.household_role(household_id) is not null);

-- Trimmed, non-empty tags; the first spelling wins among case-insensitive duplicates.
create function zipmori_private.normalize_tags(value text[]) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(d.tag order by d.first_at), '{}'::text[])
  from (
    select min(t.ord) as first_at, (array_agg(t.tag order by t.ord))[1] as tag
    from (
      select zipmori_private.normalize_text(u.raw) as tag, u.ord
      from unnest(coalesce(value, '{}'::text[])) with ordinality as u(raw, ord)
    ) t
    where t.tag is not null
    group by lower(t.tag)
  ) d;
$$;

create function zipmori_private.check_item_fields(
  household uuid, item_name text, item_category text, item_quantity integer, item_description text,
  item_brand text, item_model text, item_tags text[]
) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if household is null or item_name is null or char_length(item_name) > 100
    or item_category is null
    or item_category not in ('APPLIANCE', 'KITCHEN', 'CLOTHING', 'LIVING', 'TOOL', 'HEALTH', 'DOCUMENT', 'HOBBY', 'OTHER')
    or item_quantity is null or item_quantity not between 0 and 999999
    or char_length(item_description) > 1000 or char_length(item_brand) > 100 or char_length(item_model) > 100
    or cardinality(item_tags) > 10
    or exists (select 1 from unnest(item_tags) t where char_length(t) > 30) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
end;
$$;

-- Called under the household lock, so the location cannot be deleted before the write commits.
create function zipmori_private.check_item_location(household uuid, location uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if location is null then
    raise exception using errcode = '22023', message = 'LOCATION_REQUIRED';
  end if;
  perform 1 from public.locations l where l.household_id = household and l.id = location and l.deleted_at is null;
  if not found then
    raise exception using errcode = 'PT404', message = 'LOCATION_NOT_FOUND';
  end if;
end;
$$;

-- Live items in a location and everything inside it (LOC001_ItemCount, LOC003_TotalItemCount).
create function zipmori_private.location_item_total(location uuid) returns integer
language sql stable set search_path = '' as $$
  with recursive down as (
    select l.id, 1 as level from public.locations l where l.id = location and l.deleted_at is null
    union all
    select c.id, down.level + 1 from public.locations c join down on c.parent_id = down.id
      where c.deleted_at is null and down.level < 6
  )
  select count(*)::integer from public.items i join down on i.location_id = down.id where i.deleted_at is null;
$$;

create function public.create_item(
  p_request_id uuid, p_household_id uuid, p_location_id uuid, p_name text, p_category text,
  p_quantity integer, p_description text, p_brand text, p_model_name text, p_purchase_date date, p_tags text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  item_name text := zipmori_private.normalize_text(p_name);
  item_description text := zipmori_private.normalize_text(p_description);
  item_brand text := zipmori_private.normalize_text(p_brand);
  item_model text := zipmori_private.normalize_text(p_model_name);
  item_tags text[] := zipmori_private.normalize_tags(p_tags);
  payload bytea;
  response jsonb;
  item uuid;
begin
  perform zipmori_private.check_item_fields(p_household_id, item_name, p_category, p_quantity, item_description,
    item_brand, item_model, item_tags);
  if p_location_id is null then
    raise exception using errcode = '22023', message = 'LOCATION_REQUIRED';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_location_id, item_name, p_category, p_quantity,
    item_description, item_brand, item_model, p_purchase_date, item_tags)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'create_item', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.check_item_location(p_household_id, p_location_id);
  -- Whoever stores an item has just seen where it is.
  insert into public.items (household_id, location_id, name, category, quantity, description, brand, model_name,
      purchase_date, tags, last_verified_by, created_by, updated_by)
    values (p_household_id, p_location_id, item_name, p_category, p_quantity, item_description, item_brand, item_model,
      p_purchase_date, item_tags, actor, actor, actor)
    returning id into item;
  response := jsonb_build_object('household_id', p_household_id, 'item_id', item, 'version', 1);
  insert into zipmori_private.commands values (actor, 'create_item', p_request_id, payload, response);
  return response;
end;
$$;

-- ITM-002 EDIT. A changed location also records the editor as the last one who checked it.
create function public.update_item(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_version integer, p_location_id uuid,
  p_name text, p_category text, p_quantity integer, p_description text, p_brand text, p_model_name text,
  p_purchase_date date, p_tags text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  item_name text := zipmori_private.normalize_text(p_name);
  item_description text := zipmori_private.normalize_text(p_description);
  item_brand text := zipmori_private.normalize_text(p_brand);
  item_model text := zipmori_private.normalize_text(p_model_name);
  item_tags text[] := zipmori_private.normalize_tags(p_tags);
  payload bytea;
  response jsonb;
  current_item public.items%rowtype;
  moved boolean;
begin
  perform zipmori_private.check_item_fields(p_household_id, item_name, p_category, p_quantity, item_description,
    item_brand, item_model, item_tags);
  if p_item_id is null or p_expected_version is null or p_expected_version < 1 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if p_location_id is null then
    raise exception using errcode = '22023', message = 'LOCATION_REQUIRED';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_version, p_location_id, item_name,
    p_category, p_quantity, item_description, item_brand, item_model, p_purchase_date, item_tags)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'update_item', p_request_id, payload);
  if response is not null then return response; end if;

  select * into current_item from public.items
    where household_id = p_household_id and id = p_item_id and deleted_at is null for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if current_item.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'ITEM_CHANGED';
  end if;
  moved := p_location_id <> current_item.location_id;
  if moved then perform zipmori_private.check_item_location(p_household_id, p_location_id); end if;
  update public.items set location_id = p_location_id, name = item_name, category = p_category, quantity = p_quantity,
      description = item_description, brand = item_brand, model_name = item_model, purchase_date = p_purchase_date,
      tags = item_tags, updated_by = actor, updated_at = now(), version = version + 1,
      last_verified_at = case when moved then now() else last_verified_at end,
      last_verified_by = case when moved then actor else last_verified_by end
    where id = p_item_id;
  response := jsonb_build_object('household_id', p_household_id, 'item_id', p_item_id, 'version', current_item.version + 1);
  insert into zipmori_private.commands values (actor, 'update_item', p_request_id, payload, response);
  return response;
end;
$$;

-- ITM003_BTN_Move: the item now sits where the mover put it.
create function public.move_item(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_version integer, p_location_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_item public.items%rowtype;
begin
  if p_household_id is null or p_item_id is null or p_expected_version is null or p_expected_version < 1 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if p_location_id is null then
    raise exception using errcode = '22023', message = 'LOCATION_REQUIRED';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_version, p_location_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'move_item', p_request_id, payload);
  if response is not null then return response; end if;

  select * into current_item from public.items
    where household_id = p_household_id and id = p_item_id and deleted_at is null for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if current_item.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'ITEM_CHANGED';
  end if;
  perform zipmori_private.check_item_location(p_household_id, p_location_id);
  update public.items set location_id = p_location_id, last_verified_at = now(), last_verified_by = actor,
      updated_by = actor, updated_at = now(), version = version + 1
    where id = p_item_id;
  response := jsonb_build_object('household_id', p_household_id, 'item_id', p_item_id, 'version', current_item.version + 1);
  insert into zipmori_private.commands values (actor, 'move_item', p_request_id, payload, response);
  return response;
end;
$$;

-- ITM003_BTN_Verify: confirms the location the caller just read. It records who checked and
-- when, without changing the item's content version, so it never invalidates an open edit.
create function public.verify_item_location(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_location_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_item public.items%rowtype;
  verified_at timestamptz := now();
begin
  if p_household_id is null or p_item_id is null or p_expected_location_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_location_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'verify_item_location', p_request_id, payload);
  if response is not null then return response; end if;

  select * into current_item from public.items
    where household_id = p_household_id and id = p_item_id and deleted_at is null for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if current_item.location_id <> p_expected_location_id then
    raise exception using errcode = 'PT409', message = 'ITEM_MOVED';
  end if;
  update public.items set last_verified_at = verified_at, last_verified_by = actor where id = p_item_id;
  response := jsonb_build_object('household_id', p_household_id, 'item_id', p_item_id,
    'version', current_item.version, 'verified_at', verified_at);
  insert into zipmori_private.commands values (actor, 'verify_item_location', p_request_id, payload, response);
  return response;
end;
$$;

create function public.delete_item(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_version integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_item public.items%rowtype;
begin
  if p_household_id is null or p_item_id is null or p_expected_version is null or p_expected_version < 1 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_version)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'delete_item', p_request_id, payload);
  if response is not null then return response; end if;

  select * into current_item from public.items
    where household_id = p_household_id and id = p_item_id and deleted_at is null for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if current_item.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'ITEM_CHANGED';
  end if;
  update public.items set deleted_at = now(), updated_by = actor, updated_at = now(), version = version + 1
    where id = p_item_id;
  response := jsonb_build_object('household_id', p_household_id, 'item_id', p_item_id,
    'version', current_item.version + 1, 'deleted', true);
  insert into zipmori_private.commands values (actor, 'delete_item', p_request_id, payload, response);
  return response;
end;
$$;

-- ITM-001 and LOC-003 contents. Reads run with the caller's rights under RLS.
-- p_location_id limits to that location (and, by default, everything inside it). Sort
-- UPDATED pages by (updated_at desc, id desc); NAME pages by (name, id). total_count is the
-- number of matches for the filters, independent of the page.
create function public.list_items(
  p_household_id uuid, p_query text default null, p_category text default null,
  p_location_id uuid default null, p_include_children boolean default true, p_sort text default 'UPDATED',
  p_after_updated_at timestamptz default null, p_after_name text default null, p_after_id uuid default null,
  p_limit integer default 50
) returns table (
  id uuid, location_id uuid, name text, category text, quantity integer, tags text[], version integer,
  updated_at timestamptz, location_path jsonb, total_count integer
)
language plpgsql stable set search_path = '' as $$
declare search text := lower(zipmori_private.normalize_text(p_query));
begin
  if p_household_id is null or p_limit is null or p_limit not between 1 and 50 or char_length(search) > 100
    or p_include_children is null or p_sort is null or p_sort not in ('UPDATED', 'NAME')
    or (p_category is not null and p_category not in
      ('APPLIANCE', 'KITCHEN', 'CLOTHING', 'LIVING', 'TOOL', 'HEALTH', 'DOCUMENT', 'HOBBY', 'OTHER'))
    or (p_sort = 'UPDATED' and (p_after_name is not null or (p_after_updated_at is null) <> (p_after_id is null)))
    or (p_sort = 'NAME' and (p_after_updated_at is not null or (p_after_name is null) <> (p_after_id is null))) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  if p_location_id is not null and not exists (
    select 1 from public.locations l where l.household_id = p_household_id and l.id = p_location_id
  ) then
    raise exception using errcode = 'PT404', message = 'LOCATION_NOT_FOUND';
  end if;
  return query
    with recursive scope as (
      select l.id, 1 as level from public.locations l
        where p_location_id is not null and l.household_id = p_household_id and l.id = p_location_id
      union all
      select c.id, scope.level + 1 from public.locations c join scope on c.parent_id = scope.id
        where p_include_children and scope.level < 6
    ), matches as (
      select i.* from public.items i
      where i.household_id = p_household_id
        and (p_location_id is null or i.location_id in (select scope.id from scope))
        and (p_category is null or i.category = p_category)
        and (search is null or strpos(lower(i.name), search) > 0
          or strpos(lower(coalesce(i.brand, '')), search) > 0
          or strpos(lower(coalesce(i.model_name, '')), search) > 0
          or exists (select 1 from unnest(i.tags) t where strpos(lower(t), search) > 0))
    )
    select m.id, m.location_id, m.name, m.category, m.quantity, m.tags, m.version, m.updated_at,
      zipmori_private.location_path(m.location_id), (select count(*)::integer from matches)
    from matches m
    where case when p_sort = 'UPDATED'
      then p_after_id is null or (m.updated_at, m.id) < (p_after_updated_at, p_after_id)
      else p_after_id is null or (m.name, m.id) > (p_after_name, p_after_id) end
    order by
      case when p_sort = 'UPDATED' then m.updated_at end desc,
      case when p_sort = 'UPDATED' then m.id end desc,
      case when p_sort = 'NAME' then m.name end,
      case when p_sort = 'NAME' then m.id end
    limit p_limit;
end;
$$;

create function public.get_item(p_household_id uuid, p_item_id uuid) returns table (
  id uuid, location_id uuid, name text, category text, quantity integer, description text, brand text,
  model_name text, purchase_date date, tags text[], version integer, created_at timestamptz,
  updated_at timestamptz, last_verified_at timestamptz, last_verified_by uuid, location_path jsonb
)
language plpgsql stable set search_path = '' as $$
begin
  if p_household_id is null or p_item_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    select i.id, i.location_id, i.name, i.category, i.quantity, i.description, i.brand, i.model_name,
      i.purchase_date, i.tags, i.version, i.created_at, i.updated_at, i.last_verified_at, i.last_verified_by,
      zipmori_private.location_path(i.location_id)
    from public.items i
    where i.household_id = p_household_id and i.id = p_item_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
end;
$$;

-- P-06: a location that holds live child locations or items is not deleted.
create or replace function public.delete_location(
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
      where c.household_id = p_household_id and c.parent_id = p_location_id and c.deleted_at is null)
    or exists (select 1 from public.items i
      where i.household_id = p_household_id and i.location_id = p_location_id and i.deleted_at is null) then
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

-- Location reads gain item counts: item_count holds items stored directly in the location,
-- total_item_count includes everything inside it. The result type changes, so both are recreated.
drop function public.list_locations(uuid, uuid, text, text, uuid, integer);
drop function public.get_location(uuid, uuid);

create function public.list_locations(
  p_household_id uuid, p_parent_id uuid default null, p_query text default null,
  p_after_name text default null, p_after_id uuid default null, p_limit integer default 50
) returns table (
  id uuid, parent_id uuid, name text, kind text, description text, version integer,
  child_count integer, item_count integer, total_item_count integer, path jsonb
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
      (select count(*)::integer from public.items i
        where i.household_id = l.household_id and i.location_id = l.id and i.deleted_at is null),
      zipmori_private.location_item_total(l.id),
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
  child_count integer, item_count integer, total_item_count integer, path jsonb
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
      (select count(*)::integer from public.items i
        where i.household_id = l.household_id and i.location_id = l.id and i.deleted_at is null),
      zipmori_private.location_item_total(l.id),
      zipmori_private.location_path(l.parent_id)
    from public.locations l
    where l.household_id = p_household_id and l.id = p_location_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
end;
$$;

revoke all on function zipmori_private.normalize_tags(text[]),
  zipmori_private.check_item_fields(uuid, text, text, integer, text, text, text, text[]),
  zipmori_private.check_item_location(uuid, uuid), zipmori_private.location_item_total(uuid)
  from public, anon, authenticated;
-- The invoker location reads count items as the signed-in user, under RLS.
grant execute on function zipmori_private.location_item_total(uuid) to authenticated;
revoke all on function
  public.create_item(uuid, uuid, uuid, text, text, integer, text, text, text, date, text[]),
  public.update_item(uuid, uuid, uuid, integer, uuid, text, text, integer, text, text, text, date, text[]),
  public.move_item(uuid, uuid, uuid, integer, uuid),
  public.verify_item_location(uuid, uuid, uuid, uuid),
  public.delete_item(uuid, uuid, uuid, integer),
  public.list_items(uuid, text, text, uuid, boolean, text, timestamptz, text, uuid, integer),
  public.get_item(uuid, uuid),
  public.list_locations(uuid, uuid, text, text, uuid, integer),
  public.get_location(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.create_item(uuid, uuid, uuid, text, text, integer, text, text, text, date, text[]),
  public.update_item(uuid, uuid, uuid, integer, uuid, text, text, integer, text, text, text, date, text[]),
  public.move_item(uuid, uuid, uuid, integer, uuid),
  public.verify_item_location(uuid, uuid, uuid, uuid),
  public.delete_item(uuid, uuid, uuid, integer),
  public.list_items(uuid, text, text, uuid, boolean, text, timestamptz, text, uuid, integer),
  public.get_item(uuid, uuid),
  public.list_locations(uuid, uuid, text, text, uuid, integer),
  public.get_location(uuid, uuid)
  to authenticated;
