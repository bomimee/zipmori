-- S08: ITM-004 box batch registration (TC-006). Up to 50 item names are stored in one BOX location
-- in a single command: one invalid name refuses the whole batch, and a retried request returns the
-- first receipt instead of storing the names twice.

create function public.create_items_in_box(
  p_request_id uuid, p_household_id uuid, p_location_id uuid, p_names text[], p_category text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  item_names text[];
  payload bytea;
  response jsonb;
  box_kind text;
  stored uuid[];
begin
  if p_household_id is null or p_names is null or p_category is null
    or p_category not in ('APPLIANCE', 'KITCHEN', 'CLOTHING', 'LIVING', 'TOOL', 'HEALTH', 'DOCUMENT', 'HOBBY', 'OTHER') then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  -- The app drops empty lines before asking; an empty or overlong name here refuses the batch.
  select coalesce(array_agg(zipmori_private.normalize_text(n) order by i), '{}') into item_names
    from unnest(p_names) with ordinality as t(n, i);
  if cardinality(item_names) = 0 then
    raise exception using errcode = '22023', message = 'BATCH_EMPTY';
  end if;
  if cardinality(item_names) > 50 then
    raise exception using errcode = '22023', message = 'BATCH_TOO_LARGE';
  end if;
  if exists (select 1 from unnest(item_names) n where n is null or char_length(n) > 100) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if p_location_id is null then
    raise exception using errcode = '22023', message = 'LOCATION_REQUIRED';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_location_id, item_names, p_category)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'create_items_in_box', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.check_item_location(p_household_id, p_location_id);
  select l.kind into box_kind from public.locations l where l.household_id = p_household_id and l.id = p_location_id;
  if box_kind <> 'BOX' then
    raise exception using errcode = '22023', message = 'BOX_REQUIRED';
  end if;
  -- Whoever packs the box has just seen where the items are.
  with inserted as (
    insert into public.items (household_id, location_id, name, category, last_verified_by, created_by, updated_by)
      select p_household_id, p_location_id, t.n, p_category, actor, actor, actor
      from unnest(item_names) with ordinality as t(n, i) order by t.i
      returning id
  )
  select array_agg(id) into stored from inserted;
  response := jsonb_build_object('household_id', p_household_id, 'location_id', p_location_id,
    'count', cardinality(stored), 'item_ids', to_jsonb(stored));
  insert into zipmori_private.commands values (actor, 'create_items_in_box', p_request_id, payload, response);
  return response;
end;
$$;

revoke all on function public.create_items_in_box(uuid, uuid, uuid, text[], text) from public, anon, authenticated;
grant execute on function public.create_items_in_box(uuid, uuid, uuid, text[], text) to authenticated;
