-- S24-K-B: the day food was bought (user decision 2026-12-30: "1은 1안, 2는 언제샀어요 추가해줘"). A recommended date is
-- counted from that day, not from the day someone got round to writing the food down, so the day is kept beside it:
-- without a day nothing is recommended, and food that went in without one can be given it later. The app works the
-- recommended date out, as before; the server keeps both and says which dates are recommended ones.

alter table zipmori_private.fridge_items add column bought_on date,
  add constraint fridge_items_bought_on_check check (bought_on between date '2000-01-01' and date '2100-12-31');

-- As in S24-J-A, with the day it was bought, or null when nobody said.
create or replace function zipmori_private.fridge_receipt(item zipmori_private.fridge_items) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('household_id', item.household_id, 'id', item.id, 'title', item.title, 'suggested', item.suggested,
    'bought_on', item.bought_on, 'place', item.place, 'use_by', item.use_by, 'version', item.version);
$$;

-- As in S24-J-A; a thing can also have `bought_on`, the day it was bought.
create or replace function public.add_fridge_items(p_request_id uuid, p_household_id uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  answers jsonb := '[]'::jsonb;
  asked record;
  line zipmori_private.shopping_items%rowtype;
  item zipmori_private.fridge_items%rowtype;
  outcome text;
begin
  if p_household_id is null or p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_items)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'add_fridge_items', p_request_id, payload);
  if response is not null then return response; end if;

  for asked in
    select e.ordinality as at, zipmori_private.shopping_title(e.value ->> 'title') as title, e.value ->> 'place' as place,
      (e.value ->> 'use_by')::date as use_by, coalesce((e.value ->> 'suggested')::boolean, false) as suggested,
      (e.value ->> 'bought_on')::date as bought_on, (e.value ->> 'shopping_item_id')::uuid as line_id
    from jsonb_array_elements(p_items) with ordinality e
    order by e.ordinality
  loop
    -- What is not an object has no title.
    if asked.title is null or asked.place is null or asked.place not in ('FRIDGE', 'FREEZER', 'PANTRY')
      or asked.bought_on not between date '2000-01-01' and date '2100-12-31'
      or asked.use_by not between date '2000-01-01' and date '2100-12-31' or (asked.suggested and asked.use_by is null) then
      raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
    end if;
    outcome := 'PUT';
    if asked.line_id is not null then
      -- A consumable's part is not food: its mark is not found here.
      select * into line from zipmori_private.shopping_items s
        where s.household_id = p_household_id and s.id = asked.line_id and s.consumable_id is null;
      outcome := case when not found or line.bought_at is null then 'GONE'
        when line.stored_at >= line.bought_at then 'ALREADY' else 'PUT' end;
    end if;
    if outcome <> 'PUT' then
      answers := answers || jsonb_build_object('shopping_item_id', asked.line_id, 'outcome', outcome);
      continue;
    end if;
    -- A moment of its own for each, so that what has no date stays in the order sent.
    insert into zipmori_private.fridge_items (household_id, title, place, use_by, suggested, created_at, bought_on)
      values (p_household_id, asked.title, asked.place, asked.use_by, asked.suggested, now() + asked.at * interval '1 microsecond', asked.bought_on)
      returning * into item;
    update zipmori_private.shopping_items s set stored_at = now() where s.id = asked.line_id;
    answers := answers || (zipmori_private.fridge_receipt(item) || jsonb_build_object('shopping_item_id', asked.line_id, 'outcome', outcome));
  end loop;
  if (select count(*) from zipmori_private.fridge_items f where f.household_id = p_household_id) > 200 then
    raise exception using errcode = 'PT409', message = 'FRIDGE_FULL';
  end if;
  response := jsonb_build_object('household_id', p_household_id, 'items', answers);
  insert into zipmori_private.commands values (actor, 'add_fridge_items', p_request_id, payload, response);
  return response;
exception
  -- An id, a date or a yes that cannot be read as one.
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
end;
$$;

-- As in S24-J-A, with two more things to say. `p_suggested`: whether the date is a recommended one, which it can now
-- become, and with it `p_bought_on`, the day it was bought or null when nobody knows. An app from before them says
-- neither (null): the date then stays a recommended one while it is left as it is, and the day stays as it was.
drop function public.update_fridge_item(uuid, uuid, uuid, integer, text, text, date);
create function public.update_fridge_item(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_version integer, p_title text, p_place text,
  p_use_by date default null, p_suggested boolean default null, p_bought_on date default null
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
    or p_place not in ('FRIDGE', 'FREEZER', 'PANTRY') or p_use_by not between date '2000-01-01' and date '2100-12-31'
    or p_bought_on not between date '2000-01-01' and date '2100-12-31' or (p_suggested and p_use_by is null) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_version, p_title, p_place, p_use_by,
    p_suggested, p_bought_on)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'update_fridge_item', p_request_id, payload);
  if response is not null then return response; end if;

  select * into item from zipmori_private.fridge_items f where f.household_id = p_household_id and f.id = p_item_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if item.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'FRIDGE_ITEM_CHANGED';
  end if;
  update zipmori_private.fridge_items f
    set title = kept_title, place = p_place, use_by = p_use_by, version = f.version + 1,
      suggested = coalesce(p_suggested, f.suggested and p_use_by is not distinct from f.use_by),
      bought_on = case when p_suggested is null then f.bought_on else p_bought_on end
    where f.id = item.id returning * into item;
  response := zipmori_private.fridge_receipt(item);
  insert into zipmori_private.commands values (actor, 'update_fridge_item', p_request_id, payload, response);
  return response;
end;
$$;

-- As in S24-J-A, with the day each thing was bought.
create or replace function public.get_fridge(p_household_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date;
  zone text;
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  today := zipmori_private.household_today(p_household_id);
  zone := coalesce((select h.timezone from public.households h where h.id = p_household_id), 'Asia/Seoul');
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title,
      'place', f.place, 'use_by', f.use_by, 'days_left', f.use_by - today, 'version', f.version, 'suggested', f.suggested,
      'bought_on', f.bought_on, 'days_kept', today - (f.created_at at time zone zone)::date)
      order by f.use_by nulls last, f.created_at, f.id)
    from zipmori_private.fridge_items f where f.household_id = p_household_id), '[]'::jsonb));
end;
$$;

revoke all on function public.update_fridge_item(uuid, uuid, uuid, integer, text, text, date, boolean, date) from public, anon, service_role;
grant execute on function public.update_fridge_item(uuid, uuid, uuid, integer, text, text, date, boolean, date) to authenticated;
