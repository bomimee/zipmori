-- S24-B-A: 냉장고 (user decision 2026-12-28 "냉장고 제안대로 진행해"). What food the household has, and where: a name and
-- one of three places, with a use-by date only when someone gives one. No quantity. Something bought on the shopping
-- list is put here without writing it again, and something eaten up can go back on that list in the same step. Any
-- member writes, changes and finishes. Nothing here earns hearts, sends a notification, is written to the activity
-- log or says who did it.

create table zipmori_private.fridge_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  -- The fridge, the freezer, or outside both (실온).
  place text not null,
  use_by date,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  constraint fridge_items_title_check check (
    title = btrim(title) and char_length(title) between 1 and 60 and title !~ '[[:cntrl:]]'),
  constraint fridge_items_place_check check (place in ('FRIDGE', 'FREEZER', 'PANTRY')),
  constraint fridge_items_use_by_check check (use_by between date '2000-01-01' and date '2100-12-31')
);
create index fridge_items_household on zipmori_private.fridge_items (household_id, use_by);
alter table zipmori_private.fridge_items enable row level security;
revoke all on zipmori_private.fridge_items from public, anon, authenticated, service_role;

-- When a bought line was put in the fridge, so the family does not put it there twice. It counts only for the buying
-- before it: a line put back on the list and bought again can be put away again.
alter table zipmori_private.shopping_items add column stored_at timestamptz;

-- What a command answers with: the food as it is stored.
create function zipmori_private.fridge_receipt(item zipmori_private.fridge_items) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('household_id', item.household_id, 'id', item.id, 'title', item.title,
    'place', item.place, 'use_by', item.use_by, 'version', item.version);
$$;

-- Puts something in. With a shopping line it is what was bought there: the line is then marked as put away.
create function public.add_fridge_item(
  p_request_id uuid, p_household_id uuid, p_title text, p_place text, p_use_by date default null,
  p_shopping_item_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  kept_title text := zipmori_private.shopping_title(p_title);
  payload bytea;
  response jsonb;
  line zipmori_private.shopping_items%rowtype;
  item zipmori_private.fridge_items%rowtype;
begin
  if p_household_id is null or kept_title is null or p_place is null or p_place not in ('FRIDGE', 'FREEZER', 'PANTRY')
    or p_use_by not between date '2000-01-01' and date '2100-12-31' then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_title, p_place, p_use_by, p_shopping_item_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'add_fridge_item', p_request_id, payload);
  if response is not null then return response; end if;

  if p_shopping_item_id is not null then
    -- A consumable's part is not food: its mark is not found here.
    select * into line from zipmori_private.shopping_items s
      where s.household_id = p_household_id and s.id = p_shopping_item_id and s.consumable_id is null;
    if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
    if line.bought_at is null then
      raise exception using errcode = 'PT409', message = 'NOT_BOUGHT';
    end if;
    if line.stored_at >= line.bought_at then
      raise exception using errcode = 'PT409', message = 'ALREADY_STORED';
    end if;
  end if;
  if (select count(*) from zipmori_private.fridge_items f where f.household_id = p_household_id) >= 200 then
    raise exception using errcode = 'PT409', message = 'FRIDGE_FULL';
  end if;
  insert into zipmori_private.fridge_items (household_id, title, place, use_by)
    values (p_household_id, kept_title, p_place, p_use_by)
    returning * into item;
  update zipmori_private.shopping_items s set stored_at = now() where s.id = line.id;
  response := zipmori_private.fridge_receipt(item);
  insert into zipmori_private.commands values (actor, 'add_fridge_item', p_request_id, payload, response);
  return response;
end;
$$;

-- Corrects the name, the place or the date of what the person saw (its version).
create function public.update_fridge_item(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_version integer, p_title text, p_place text,
  p_use_by date default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  kept_title text := zipmori_private.shopping_title(p_title);
  payload bytea;
  response jsonb;
  item zipmori_private.fridge_items%rowtype;
begin
  if p_household_id is null or p_item_id is null or p_expected_version is null or kept_title is null or p_place is null
    or p_place not in ('FRIDGE', 'FREEZER', 'PANTRY') or p_use_by not between date '2000-01-01' and date '2100-12-31' then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_version, p_title, p_place, p_use_by)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'update_fridge_item', p_request_id, payload);
  if response is not null then return response; end if;

  select * into item from zipmori_private.fridge_items f where f.household_id = p_household_id and f.id = p_item_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if item.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'FRIDGE_ITEM_CHANGED';
  end if;
  update zipmori_private.fridge_items f set title = kept_title, place = p_place, use_by = p_use_by, version = f.version + 1
    where f.id = item.id returning * into item;
  response := zipmori_private.fridge_receipt(item);
  insert into zipmori_private.commands values (actor, 'update_fridge_item', p_request_id, payload, response);
  return response;
end;
$$;

-- Eaten up, thrown away or written by mistake: it leaves the fridge. With `p_buy_again` its name goes on the shopping
-- list in the same step (ADDED), unless a line of that name already waits there (ALREADY). A full list refuses the
-- whole step, so the food is still there to be finished without it.
create function public.finish_fridge_item(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_buy_again boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  item zipmori_private.fridge_items%rowtype;
  listed text;
begin
  if p_household_id is null or p_item_id is null or p_buy_again is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_buy_again)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'finish_fridge_item', p_request_id, payload);
  if response is not null then return response; end if;

  select * into item from zipmori_private.fridge_items f where f.household_id = p_household_id and f.id = p_item_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if p_buy_again then
    if exists (select 1 from zipmori_private.shopping_items s
        where s.household_id = p_household_id and s.bought_at is null and lower(s.title) = lower(item.title)) then
      listed := 'ALREADY';
    else
      perform zipmori_private.drop_old_shopping(p_household_id);
      perform zipmori_private.check_shopping_room(p_household_id, item.title);
      insert into zipmori_private.shopping_items (household_id, title, created_by) values (p_household_id, item.title, actor);
      listed := 'ADDED';
    end if;
  end if;
  delete from zipmori_private.fridge_items f where f.id = item.id;
  response := jsonb_build_object('household_id', p_household_id, 'id', p_item_id, 'finished', true, 'shopping', listed);
  insert into zipmori_private.commands values (actor, 'finish_fridge_item', p_request_id, payload, response);
  return response;
end;
$$;

-- What the household has: the soonest use-by date first, then what has none, the oldest first.
create function public.get_fridge(p_household_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date;
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  today := zipmori_private.household_today(p_household_id);
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title,
      'place', f.place, 'use_by', f.use_by, 'days_left', f.use_by - today, 'version', f.version)
      order by f.use_by nulls last, f.created_at, f.id)
    from zipmori_private.fridge_items f where f.household_id = p_household_id), '[]'::jsonb));
end;
$$;

-- As in S23-G, with `stored` on what was bought: whether a written line was put in the fridge since it was bought.
-- Null for a consumable's part, which does not go there.
create or replace function public.get_shopping_list(p_household_id uuid) returns jsonb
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
        'stored', case when b.consumable_id is null then coalesce(b.stored_at >= b.bought_at, false) end,
        'bought_at', b.bought_at) order by b.bought_at desc, b.id)
      from (select s.id, coalesce(s.title, c.name) as title, s.consumable_id, s.bought_by, s.bought_at, s.stored_at
        from zipmori_private.shopping_items s
        left join public.consumables c on c.id = s.consumable_id
        where s.household_id = p_household_id and s.bought_at >= now() - interval '7 days'
          -- A written line joins no consumable; a mark is left out with its deleted consumable.
          and c.deleted_at is null
        order by s.bought_at desc, s.id limit 30) b), '[]'::jsonb));
end;
$$;

revoke all on function zipmori_private.fridge_receipt(zipmori_private.fridge_items) from public, anon, authenticated, service_role;
revoke all on function public.add_fridge_item(uuid, uuid, text, text, date, uuid),
  public.update_fridge_item(uuid, uuid, uuid, integer, text, text, date),
  public.finish_fridge_item(uuid, uuid, uuid, boolean), public.get_fridge(uuid) from public, anon, service_role;
grant execute on function public.add_fridge_item(uuid, uuid, text, text, date, uuid),
  public.update_fridge_item(uuid, uuid, uuid, integer, text, text, date),
  public.finish_fridge_item(uuid, uuid, uuid, boolean), public.get_fridge(uuid) to authenticated;
