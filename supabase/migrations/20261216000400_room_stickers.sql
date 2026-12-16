-- S21-D: the household's room, decorated with the stickers it has unlocked (docs/DECISIONS.md, 디자인 방향 and S21-D).
-- One shared room per household for now. Any active member places, moves, flips or puts back any sticker; the
-- placement keeps who placed it and who changed it last. Each sticker is in the room at most once.

create table zipmori_private.room_stickers (
  household_id uuid not null references public.households(id) on delete cascade,
  sticker_id text not null references zipmori_private.stickers(id),
  -- The sticker's center in percent of the room's width and height.
  x integer not null check (x between 0 and 100),
  y integer not null check (y between 0 and 100),
  flipped boolean not null default false,
  placed_by uuid references auth.users(id) on delete set null,
  placed_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  version integer not null default 1 check (version >= 1),
  primary key (household_id, sticker_id)
);
revoke all on zipmori_private.room_stickers from public, anon, authenticated, service_role;

-- Unlocked: reached by the household's hearts now, or recorded when it was reached (S21-C).
create function zipmori_private.sticker_unlocked(household uuid, sticker text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from zipmori_private.household_stickers u where u.household_id = household and u.sticker_id = sticker)
    or coalesce((select s.hearts_needed <= coalesce((select sum(a.hearts) from zipmori_private.heart_awards a
        where a.household_id = household), 0)
      from zipmori_private.stickers s where s.id = sticker), false);
$$;

create function zipmori_private.room_sticker_receipt(placement zipmori_private.room_stickers) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('household_id', placement.household_id, 'sticker_id', placement.sticker_id, 'x', placement.x,
    'y', placement.y, 'flipped', placement.flipped, 'version', placement.version);
$$;

-- Puts an unlocked sticker into the room. A sticker already there is refused, so two people cannot place it twice.
create function public.place_sticker(p_request_id uuid, p_household_id uuid, p_sticker_id text, p_x integer, p_y integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  placement zipmori_private.room_stickers%rowtype;
begin
  if p_household_id is null or p_sticker_id is null or p_x is null or p_y is null or p_x not between 0 and 100
    or p_y not between 0 and 100 or not exists (select 1 from zipmori_private.stickers s where s.id = p_sticker_id) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_sticker_id, p_x, p_y)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'place_sticker', p_request_id, payload);
  if response is not null then return response; end if;

  if not zipmori_private.sticker_unlocked(p_household_id, p_sticker_id) then
    raise exception using errcode = 'PT409', message = 'STICKER_LOCKED';
  end if;
  insert into zipmori_private.room_stickers (household_id, sticker_id, x, y, placed_by, updated_by)
    values (p_household_id, p_sticker_id, p_x, p_y, actor, actor)
    on conflict do nothing
    returning * into placement;
  if placement.sticker_id is null then
    raise exception using errcode = 'PT409', message = 'ALREADY_PLACED';
  end if;
  response := zipmori_private.room_sticker_receipt(placement);
  insert into zipmori_private.commands values (actor, 'place_sticker', p_request_id, payload, response);
  return response;
end;
$$;

-- Moves or flips a sticker in the room, as the person last saw it.
create function public.move_sticker(
  p_request_id uuid, p_household_id uuid, p_sticker_id text, p_expected_version integer, p_x integer, p_y integer, p_flipped boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  placement zipmori_private.room_stickers%rowtype;
begin
  if p_household_id is null or p_sticker_id is null or p_expected_version is null or p_x is null or p_y is null
    or p_flipped is null or p_x not between 0 and 100 or p_y not between 0 and 100 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_sticker_id, p_expected_version, p_x, p_y, p_flipped)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'move_sticker', p_request_id, payload);
  if response is not null then return response; end if;

  select * into placement from zipmori_private.room_stickers r
    where r.household_id = p_household_id and r.sticker_id = p_sticker_id for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if placement.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'STICKER_CHANGED';
  end if;
  update zipmori_private.room_stickers r set x = p_x, y = p_y, flipped = p_flipped, updated_by = actor, updated_at = now(),
      version = r.version + 1
    where r.household_id = p_household_id and r.sticker_id = p_sticker_id
    returning * into placement;
  response := zipmori_private.room_sticker_receipt(placement);
  insert into zipmori_private.commands values (actor, 'move_sticker', p_request_id, payload, response);
  return response;
end;
$$;

-- Puts a sticker back into the sticker book, as the person last saw it.
create function public.remove_sticker(p_request_id uuid, p_household_id uuid, p_sticker_id text, p_expected_version integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  placement zipmori_private.room_stickers%rowtype;
begin
  if p_household_id is null or p_sticker_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_sticker_id, p_expected_version)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'remove_sticker', p_request_id, payload);
  if response is not null then return response; end if;

  select * into placement from zipmori_private.room_stickers r
    where r.household_id = p_household_id and r.sticker_id = p_sticker_id for update;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if placement.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'STICKER_CHANGED';
  end if;
  delete from zipmori_private.room_stickers r where r.household_id = p_household_id and r.sticker_id = p_sticker_id;
  response := jsonb_build_object('household_id', p_household_id, 'sticker_id', p_sticker_id, 'removed', true);
  insert into zipmori_private.commands values (actor, 'remove_sticker', p_request_id, payload, response);
  return response;
end;
$$;

-- The room as it is: every placed sticker, earliest placed first (drawn first, so later ones sit on top).
create function public.list_room_stickers(p_household_id uuid)
returns table (sticker_id text, x integer, y integer, flipped boolean, placed_by uuid, placed_at timestamptz, updated_by uuid,
  updated_at timestamptz, version integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return query select r.sticker_id, r.x, r.y, r.flipped, r.placed_by, r.placed_at, r.updated_by, r.updated_at, r.version
    from zipmori_private.room_stickers r where r.household_id = p_household_id
    order by r.placed_at, r.sticker_id;
end;
$$;

revoke all on function zipmori_private.sticker_unlocked(uuid, text), zipmori_private.room_sticker_receipt(zipmori_private.room_stickers)
  from public, anon, authenticated, service_role;
revoke all on function public.place_sticker(uuid, uuid, text, integer, integer),
  public.move_sticker(uuid, uuid, text, integer, integer, integer, boolean), public.remove_sticker(uuid, uuid, text, integer),
  public.list_room_stickers(uuid)
  from public, anon, service_role;
grant execute on function public.place_sticker(uuid, uuid, text, integer, integer),
  public.move_sticker(uuid, uuid, text, integer, integer, integer, boolean), public.remove_sticker(uuid, uuid, text, integer),
  public.list_room_stickers(uuid)
  to authenticated;
