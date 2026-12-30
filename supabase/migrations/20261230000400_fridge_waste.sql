-- S24-N: 버린 음식 돌아보기 (user decision 2026-12-30: "버린음식 돌아보기 기능 좋아"). What was thrown away is kept by its
-- name and the household's day, so the family can look back on a month and buy less of it. Who threw it away, the hour and
-- where it was are not kept. Food that was eaten, or taken off as a mistake, leaves nothing, as before.

create table zipmori_private.fridge_waste (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  thrown_on date not null,
  constraint fridge_waste_title_check check (
    title = btrim(title) and char_length(title) between 1 and 60 and title !~ '[[:cntrl:]]')
);
create index fridge_waste_household on zipmori_private.fridge_waste (household_id, thrown_on);
alter table zipmori_private.fridge_waste enable row level security;
revoke all on zipmori_private.fridge_waste from public, anon, authenticated, service_role;

-- As in S24-B-A, and with `p_thrown_away` the food is remembered as thrown away. An app from before does not say it. The
-- names are kept for this month and the twelve before it. The old command goes: two of one name could not be told apart.
drop function public.finish_fridge_item(uuid, uuid, uuid, boolean);
create function public.finish_fridge_item(
  p_request_id uuid, p_household_id uuid, p_item_id uuid, p_buy_again boolean, p_thrown_away boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  item zipmori_private.fridge_items%rowtype;
  listed text;
  today date;
begin
  if p_household_id is null or p_item_id is null or p_buy_again is null or p_thrown_away is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  -- One that was not thrown away is told as before, so a request sent before this migration can still be sent again.
  payload := extensions.digest((jsonb_build_array(p_household_id, p_item_id, p_buy_again)
    || case when p_thrown_away then '[true]'::jsonb else '[]'::jsonb end)::text, 'sha256');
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
  if p_thrown_away then
    today := zipmori_private.household_today(p_household_id);
    delete from zipmori_private.fridge_waste w
      where w.household_id = p_household_id and w.thrown_on < date_trunc('month', today::timestamp) - interval '12 months';
    insert into zipmori_private.fridge_waste (household_id, title, thrown_on) values (p_household_id, item.title, today);
  end if;
  delete from zipmori_private.fridge_items f where f.id = item.id;
  response := jsonb_build_object('household_id', p_household_id, 'id', p_item_id, 'finished', true, 'shopping', listed);
  insert into zipmori_private.commands values (actor, 'finish_fridge_item', p_request_id, payload, response);
  return response;
end;
$$;

-- Takes one off what was thrown away: it was pressed by mistake.
create function public.remove_fridge_waste(p_request_id uuid, p_household_id uuid, p_waste_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
begin
  if p_household_id is null or p_waste_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_waste_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'remove_fridge_waste', p_request_id, payload);
  if response is not null then return response; end if;

  delete from zipmori_private.fridge_waste w where w.household_id = p_household_id and w.id = p_waste_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  response := jsonb_build_object('household_id', p_household_id, 'id', p_waste_id, 'removed', true);
  insert into zipmori_private.commands values (actor, 'remove_fridge_waste', p_request_id, payload, response);
  return response;
end;
$$;

-- What was thrown away from one day to another, at most two months of it, the latest first.
create function public.get_fridge_waste(p_household_id uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 61 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'title', w.title, 'thrown_on', w.thrown_on)
      order by w.thrown_on desc, w.title, w.id)
    from zipmori_private.fridge_waste w where w.household_id = p_household_id and w.thrown_on between p_from and p_to), '[]'::jsonb));
end;
$$;

revoke all on function public.finish_fridge_item(uuid, uuid, uuid, boolean, boolean), public.remove_fridge_waste(uuid, uuid, uuid),
  public.get_fridge_waste(uuid, date, date) from public, anon, service_role;
grant execute on function public.finish_fridge_item(uuid, uuid, uuid, boolean, boolean), public.remove_fridge_waste(uuid, uuid, uuid),
  public.get_fridge_waste(uuid, date, date) to authenticated;
