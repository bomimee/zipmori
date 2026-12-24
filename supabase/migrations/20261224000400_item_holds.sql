-- S23-I: 내가 쓰는 중 (user decision 2026-12-23). A member who takes a thing from its place says so, and the others
-- see who has it instead of looking for it. One member has an item at a time. Anyone of the household says it is
-- back, or that they have it now, for the holder they saw. Nothing of the item itself changes: not its place, its
-- version, or when it was last seen there. Nothing here earns hearts, sends a notification or is written to the
-- activity log.

create table zipmori_private.item_holds (
  household_id uuid not null references public.households(id) on delete cascade,
  item_id uuid not null,
  -- A member of the household. Leaving it takes their marks away (the trigger below), and a deleted account
  -- leaves first.
  holder_id uuid not null,
  held_at timestamptz not null,
  constraint item_holds_pkey primary key (item_id),
  constraint item_holds_item foreign key (household_id, item_id)
    references public.items (household_id, id) on delete cascade,
  constraint item_holds_holder_member foreign key (household_id, holder_id)
    references public.household_memberships (household_id, user_id)
);
create index item_holds_by_household on zipmori_private.item_holds (household_id, held_at desc);
create index item_holds_by_holder on zipmori_private.item_holds (household_id, holder_id);
alter table zipmori_private.item_holds enable row level security;
revoke all on zipmori_private.item_holds from public, anon, authenticated, service_role;

-- Says: I have it now. `p_expected_holder_id` is who the caller saw having it (null: nobody), so a thing is not
-- taken over from someone the caller did not see having it.
create function public.hold_item(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_holder_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_holder uuid;
  taken_at timestamptz := now();
begin
  -- Whoever has it already has nothing to take.
  if p_household_id is null or p_item_id is null or p_expected_holder_id = actor then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_holder_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'hold_item', p_request_id, payload);
  if response is not null then return response; end if;

  perform 1 from public.items i where i.household_id = p_household_id and i.id = p_item_id and i.deleted_at is null;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  select h.holder_id into current_holder from zipmori_private.item_holds h where h.item_id = p_item_id;
  if current_holder is distinct from p_expected_holder_id then
    raise exception using errcode = 'PT409', message = 'HOLDER_CHANGED';
  end if;
  if current_holder is null then
    if (select count(*) from zipmori_private.item_holds h where h.household_id = p_household_id) >= 100 then
      raise exception using errcode = 'PT409', message = 'HOLDS_FULL';
    end if;
    insert into zipmori_private.item_holds (household_id, item_id, holder_id, held_at)
      values (p_household_id, p_item_id, actor, taken_at);
  else
    update zipmori_private.item_holds h set holder_id = actor, held_at = taken_at where h.item_id = p_item_id;
  end if;
  response := jsonb_build_object('household_id', p_household_id, 'item_id', p_item_id, 'holder_id', actor,
    'held_at', taken_at);
  insert into zipmori_private.commands values (actor, 'hold_item', p_request_id, payload, response);
  return response;
end;
$$;

-- Says: it is back in its place. For the holder the caller saw: what someone else took meanwhile stays theirs.
create function public.release_item(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_holder_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
begin
  if p_household_id is null or p_item_id is null or p_expected_holder_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_holder_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'release_item', p_request_id, payload);
  if response is not null then return response; end if;

  perform 1 from public.items i where i.household_id = p_household_id and i.id = p_item_id and i.deleted_at is null;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  delete from zipmori_private.item_holds h where h.item_id = p_item_id and h.holder_id = p_expected_holder_id;
  if not found then raise exception using errcode = 'PT409', message = 'HOLDER_CHANGED'; end if;
  response := jsonb_build_object('household_id', p_household_id, 'item_id', p_item_id, 'holder_id', null);
  insert into zipmori_private.commands values (actor, 'release_item', p_request_id, payload, response);
  return response;
end;
$$;

-- Who has what: the things of the household that someone took, the latest first. With an item, that one only
-- (null: all of them).
create function public.list_item_holds(p_household_id uuid, p_item_id uuid)
returns table (item_id uuid, item_name text, holder_id uuid, held_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return query
    select h.item_id, i.name, h.holder_id, h.held_at
    from zipmori_private.item_holds h
    join public.items i on i.id = h.item_id
    where h.household_id = p_household_id and (p_item_id is null or h.item_id = p_item_id)
    order by h.held_at desc;
end;
$$;

-- A deleted item is in nobody's hands.
create function zipmori_private.drop_deleted_item_hold() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is not null then
    delete from zipmori_private.item_holds h where h.item_id = new.id;
  end if;
  return new;
end;
$$;
create trigger drop_deleted_item_hold after update of deleted_at on public.items
  for each row execute function zipmori_private.drop_deleted_item_hold();

-- Someone who left the household has nothing of it: the others stop looking for them.
create function zipmori_private.drop_removed_member_holds() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.removed_at is not null then
    delete from zipmori_private.item_holds h where h.household_id = new.household_id and h.holder_id = new.user_id;
  end if;
  return new;
end;
$$;
create trigger drop_removed_member_holds after update of removed_at on public.household_memberships
  for each row execute function zipmori_private.drop_removed_member_holds();

revoke all on function zipmori_private.drop_deleted_item_hold(), zipmori_private.drop_removed_member_holds()
  from public, anon, authenticated, service_role;
revoke all on function public.hold_item(uuid, uuid, uuid, uuid), public.release_item(uuid, uuid, uuid, uuid),
  public.list_item_holds(uuid, uuid) from public, anon, service_role;
grant execute on function public.hold_item(uuid, uuid, uuid, uuid), public.release_item(uuid, uuid, uuid, uuid),
  public.list_item_holds(uuid, uuid) to authenticated;
