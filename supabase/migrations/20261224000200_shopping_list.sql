-- S23-G: 장보기 목록 (user decision 2026-12-23). One list for the household of what to buy. A consumable whose
-- replacement is due soon or late stands on it by itself until someone says its part was bought for that round;
-- anything else is written by hand. Any member writes, ticks off, puts back and removes. Nothing here earns
-- hearts, sends a notification or is written to the activity log.

create table zipmori_private.shopping_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  -- What to buy, written by hand. Empty on a row that marks a consumable's part as bought: that one is called by
  -- the consumable's name as it is when the list is read.
  title text,
  consumable_id uuid,
  -- The replacement round the part was bought for. The next round asks again.
  consumable_round integer,
  -- Who wrote it down and who bought it; emptied when that account is deleted.
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  bought_by uuid references auth.users(id) on delete set null,
  -- Still to buy until then.
  bought_at timestamptz,
  constraint shopping_items_title_check check (
    title = btrim(title) and char_length(title) between 1 and 60 and title !~ '[[:cntrl:]]'),
  constraint shopping_items_kind_check check (
    (consumable_id is null) = (consumable_round is null) and (consumable_id is null) = (title is not null)),
  constraint shopping_items_round_check check (consumable_round > 0),
  -- A consumable is on the list by being due, not by a row: its row exists only once its part was bought.
  constraint shopping_items_supply_bought check (consumable_id is null or bought_at is not null),
  constraint shopping_items_bought_check check (bought_at is null or bought_at >= created_at),
  constraint shopping_items_consumable foreign key (household_id, consumable_id)
    references public.consumables (household_id, id) on delete cascade
);
-- One open line per name, whatever its capitals.
create unique index shopping_items_open_title on zipmori_private.shopping_items (household_id, lower(title))
  where bought_at is null;
-- A part is bought once for a round.
create unique index shopping_items_supply on zipmori_private.shopping_items (consumable_id, consumable_round)
  where consumable_id is not null;
create index shopping_items_bought on zipmori_private.shopping_items (household_id, bought_at desc)
  where bought_at is not null;
create index shopping_items_by_writer on zipmori_private.shopping_items (created_by) where created_by is not null;
create index shopping_items_by_buyer on zipmori_private.shopping_items (bought_by) where bought_by is not null;
alter table zipmori_private.shopping_items enable row level security;
revoke all on zipmori_private.shopping_items from public, anon, authenticated, service_role;

-- A name as it is kept: without the blanks around it. Null when it cannot be one.
create function zipmori_private.shopping_title(title text) returns text
language sql immutable set search_path = '' as $$
  select case when cleaned ~ '[[:cntrl:]]' or char_length(cleaned) not between 1 and 60 then null else cleaned end
  from (select regexp_replace(title, '^[[:space:]]+|[[:space:]]+$', '', 'g') as cleaned) t;
$$;

-- What a command answers with: the line as it is stored.
create function zipmori_private.shopping_receipt(item zipmori_private.shopping_items) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('household_id', item.household_id, 'id', item.id, 'title', item.title,
    'consumable_id', item.consumable_id, 'bought', item.bought_at is not null);
$$;

-- What was bought long ago is dropped as the list is used: by the two commands that add a row. A part bought for
-- a round that is still open stays, or the consumable would ask for it again.
create function zipmori_private.drop_old_shopping(household uuid) returns void
language sql set search_path = '' as $$
  delete from zipmori_private.shopping_items s
    where s.household_id = household and s.bought_at < now() - interval '30 days'
      -- A written line has no consumable, so nothing keeps it.
      and not exists (select 1 from public.consumables c
        where c.id = s.consumable_id and c.round = s.consumable_round and c.deleted_at is null);
$$;

-- Before a line joins those still to buy, under the household lock: a name that already waits is refused, so two
-- people do not buy it twice, and so is one more than the list holds.
create function zipmori_private.check_shopping_room(household uuid, name text) returns void
language plpgsql stable set search_path = '' as $$
begin
  if exists (select 1 from zipmori_private.shopping_items s
      where s.household_id = household and s.bought_at is null and lower(s.title) = lower(name)) then
    raise exception using errcode = 'PT409', message = 'ALREADY_LISTED';
  end if;
  if (select count(*) from zipmori_private.shopping_items s
      where s.household_id = household and s.bought_at is null) >= 100 then
    raise exception using errcode = 'PT409', message = 'LIST_FULL';
  end if;
end;
$$;

-- Writes a line down.
create function public.add_shopping_item(p_request_id uuid, p_household_id uuid, p_title text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  kept_title text := zipmori_private.shopping_title(p_title);
  payload bytea;
  response jsonb;
  item zipmori_private.shopping_items%rowtype;
begin
  if p_household_id is null or kept_title is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_title)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'add_shopping_item', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.drop_old_shopping(p_household_id);
  perform zipmori_private.check_shopping_room(p_household_id, kept_title);
  insert into zipmori_private.shopping_items (household_id, title, created_by)
    values (p_household_id, kept_title, actor)
    returning * into item;
  response := zipmori_private.shopping_receipt(item);
  insert into zipmori_private.commands values (actor, 'add_shopping_item', p_request_id, payload, response);
  return response;
end;
$$;

-- Ticks a written line off: it was bought.
create function public.buy_shopping_item(p_request_id uuid, p_household_id uuid, p_item_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  item zipmori_private.shopping_items%rowtype;
begin
  if p_household_id is null or p_item_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'buy_shopping_item', p_request_id, payload);
  if response is not null then return response; end if;

  select * into item from zipmori_private.shopping_items s where s.household_id = p_household_id and s.id = p_item_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if item.bought_at is not null then
    raise exception using errcode = 'PT409', message = 'ALREADY_BOUGHT';
  end if;
  update zipmori_private.shopping_items s set bought_at = now(), bought_by = actor where s.id = item.id
    returning * into item;
  response := zipmori_private.shopping_receipt(item);
  insert into zipmori_private.commands values (actor, 'buy_shopping_item', p_request_id, payload, response);
  return response;
end;
$$;

-- Says a consumable's part was bought for the round the person saw. It leaves the list until the next round.
create function public.buy_consumable_supply(
  p_request_id uuid, p_household_id uuid, p_consumable_id uuid, p_round integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  current_round integer;
  item zipmori_private.shopping_items%rowtype;
begin
  if p_household_id is null or p_consumable_id is null or p_round is null or p_round < 1 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_consumable_id, p_round)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'buy_consumable_supply', p_request_id, payload);
  if response is not null then return response; end if;

  select c.round into current_round from public.consumables c
    where c.household_id = p_household_id and c.id = p_consumable_id and c.deleted_at is null;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  -- Replaced meanwhile: what was bought belongs to a round that is over.
  if current_round <> p_round then
    raise exception using errcode = 'PT409', message = 'ROUND_CHANGED';
  end if;
  perform zipmori_private.drop_old_shopping(p_household_id);
  insert into zipmori_private.shopping_items (household_id, consumable_id, consumable_round, created_by, bought_by, bought_at)
    values (p_household_id, p_consumable_id, p_round, actor, actor, now())
    on conflict do nothing
    returning * into item;
  if item.id is null then
    raise exception using errcode = 'PT409', message = 'ALREADY_BOUGHT';
  end if;
  response := zipmori_private.shopping_receipt(item);
  insert into zipmori_private.commands values (actor, 'buy_consumable_supply', p_request_id, payload, response);
  return response;
end;
$$;

-- Not bought after all. A written line waits again, while the list has room; a consumable's mark is taken away, so
-- the consumable asks again.
create function public.return_shopping_item(p_request_id uuid, p_household_id uuid, p_item_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  item zipmori_private.shopping_items%rowtype;
begin
  if p_household_id is null or p_item_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'return_shopping_item', p_request_id, payload);
  if response is not null then return response; end if;

  select * into item from zipmori_private.shopping_items s where s.household_id = p_household_id and s.id = p_item_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if item.bought_at is null then
    raise exception using errcode = 'PT409', message = 'NOT_BOUGHT';
  end if;
  if item.consumable_id is not null then
    delete from zipmori_private.shopping_items s where s.id = item.id;
    response := jsonb_build_object('household_id', p_household_id, 'id', p_item_id, 'title', null,
      'consumable_id', item.consumable_id, 'bought', false);
  else
    -- The same name may have been written again meanwhile: that line already waits.
    perform zipmori_private.check_shopping_room(p_household_id, item.title);
    update zipmori_private.shopping_items s set bought_at = null, bought_by = null where s.id = item.id
      returning * into item;
    response := zipmori_private.shopping_receipt(item);
  end if;
  insert into zipmori_private.commands values (actor, 'return_shopping_item', p_request_id, payload, response);
  return response;
end;
$$;

-- Takes a line off the list while it is still to buy. What was bought is put back first, and leaves by itself.
create function public.remove_shopping_item(p_request_id uuid, p_household_id uuid, p_item_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  bought boolean;
begin
  if p_household_id is null or p_item_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'remove_shopping_item', p_request_id, payload);
  if response is not null then return response; end if;

  select s.bought_at is not null into bought from zipmori_private.shopping_items s
    where s.household_id = p_household_id and s.id = p_item_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  -- Someone bought it meanwhile: the person taking it off sees that first.
  if bought then
    raise exception using errcode = 'PT409', message = 'ALREADY_BOUGHT';
  end if;
  delete from zipmori_private.shopping_items s where s.id = p_item_id;
  response := jsonb_build_object('household_id', p_household_id, 'id', p_item_id, 'removed', true);
  insert into zipmori_private.commands values (actor, 'remove_shopping_item', p_request_id, payload, response);
  return response;
end;
$$;

-- The household's list. To buy: the consumables whose replacement is due within a week or late and whose part
-- was not bought for the round now due, the soonest first; then the written lines, the oldest first. Bought: the
-- last week's, the latest first. A person is named only while they are in the household.
create function public.get_shopping_list(p_household_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date;
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  today := zipmori_private.household_today(p_household_id);
  return jsonb_build_object(
    'supplies', coalesce((select jsonb_agg(jsonb_build_object('consumable_id', c.id, 'round', c.round, 'title', c.name,
        'item_name', i.name, 'next_replace_on', c.next_replace_on, 'days_left', c.next_replace_on - today,
        'status', zipmori_private.consumable_status(c.next_replace_on, today),
        'model_number', c.model_number, 'purchase_url', c.purchase_url) order by c.next_replace_on, c.name, c.id)
      from public.consumables c
      join public.items i on i.household_id = c.household_id and i.id = c.item_id
      where c.household_id = p_household_id and c.deleted_at is null
        and zipmori_private.consumable_status(c.next_replace_on, today) <> 'NORMAL'
        and not exists (select 1 from zipmori_private.shopping_items s
          where s.consumable_id = c.id and s.consumable_round = c.round)), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title,
        'created_by', (select m.user_id from public.household_memberships m
          where m.household_id = s.household_id and m.user_id = s.created_by and m.removed_at is null),
        'created_at', s.created_at) order by s.created_at, s.id)
      from zipmori_private.shopping_items s
      where s.household_id = p_household_id and s.bought_at is null), '[]'::jsonb),
    'bought', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title,
        'consumable_id', b.consumable_id,
        'bought_by', (select m.user_id from public.household_memberships m
          where m.household_id = p_household_id and m.user_id = b.bought_by and m.removed_at is null),
        'bought_at', b.bought_at) order by b.bought_at desc, b.id)
      from (select s.id, coalesce(s.title, c.name) as title, s.consumable_id, s.bought_by, s.bought_at
        from zipmori_private.shopping_items s
        left join public.consumables c on c.id = s.consumable_id
        where s.household_id = p_household_id and s.bought_at >= now() - interval '7 days'
          -- A written line joins no consumable; a mark is left out with its deleted consumable.
          and c.deleted_at is null
        order by s.bought_at desc, s.id limit 30) b), '[]'::jsonb));
end;
$$;

revoke all on function zipmori_private.shopping_title(text), zipmori_private.shopping_receipt(zipmori_private.shopping_items),
  zipmori_private.drop_old_shopping(uuid), zipmori_private.check_shopping_room(uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.add_shopping_item(uuid, uuid, text), public.buy_shopping_item(uuid, uuid, uuid),
  public.buy_consumable_supply(uuid, uuid, uuid, integer), public.return_shopping_item(uuid, uuid, uuid),
  public.remove_shopping_item(uuid, uuid, uuid), public.get_shopping_list(uuid) from public, anon, service_role;
grant execute on function public.add_shopping_item(uuid, uuid, text), public.buy_shopping_item(uuid, uuid, uuid),
  public.buy_consumable_supply(uuid, uuid, uuid, integer), public.return_shopping_item(uuid, uuid, uuid),
  public.remove_shopping_item(uuid, uuid, uuid), public.get_shopping_list(uuid) to authenticated;
