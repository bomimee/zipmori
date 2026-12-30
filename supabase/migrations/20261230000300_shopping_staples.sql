-- S24-M: 자주 사는 것 (user decision 2026-12-30: "자주 사는 장보기 목록은 따로 저장해서 유저가 바로선택해서 넣을 수 있게 하면
-- 좋을 것 같아"). The household keeps the names of what it often buys, apart from what it has to buy now, and writes the
-- chosen ones on the shopping list in one step. Any member keeps a name, takes it off and writes. Who did is not kept.

create table zipmori_private.shopping_staples (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  created_at timestamptz not null default now(),
  constraint shopping_staples_title_check check (
    title = btrim(title) and char_length(title) between 1 and 60 and title !~ '[[:cntrl:]]')
);
-- One of each name, whatever its capitals.
create unique index shopping_staples_title on zipmori_private.shopping_staples (household_id, lower(title));
alter table zipmori_private.shopping_staples enable row level security;
revoke all on zipmori_private.shopping_staples from public, anon, authenticated, service_role;

-- Keeps a name among what is often bought: once each, up to a hundred.
create function public.add_shopping_staple(p_request_id uuid, p_household_id uuid, p_title text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  kept_title text := zipmori_private.shopping_title(p_title);
  payload bytea;
  response jsonb;
  kept uuid;
begin
  if p_household_id is null or kept_title is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_title)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'add_shopping_staple', p_request_id, payload);
  if response is not null then return response; end if;

  if exists (select 1 from zipmori_private.shopping_staples s
      where s.household_id = p_household_id and lower(s.title) = lower(kept_title)) then
    raise exception using errcode = 'PT409', message = 'ALREADY_SAVED';
  end if;
  if (select count(*) from zipmori_private.shopping_staples s where s.household_id = p_household_id) >= 100 then
    raise exception using errcode = 'PT409', message = 'STAPLES_FULL';
  end if;
  insert into zipmori_private.shopping_staples (household_id, title) values (p_household_id, kept_title) returning id into kept;
  response := jsonb_build_object('household_id', p_household_id, 'id', kept, 'title', kept_title);
  insert into zipmori_private.commands values (actor, 'add_shopping_staple', p_request_id, payload, response);
  return response;
end;
$$;

-- Takes a name off what is often bought. What is written on the shopping list stays.
create function public.remove_shopping_staple(p_request_id uuid, p_household_id uuid, p_staple_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
begin
  if p_household_id is null or p_staple_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_staple_id)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'remove_shopping_staple', p_request_id, payload);
  if response is not null then return response; end if;

  delete from zipmori_private.shopping_staples s where s.household_id = p_household_id and s.id = p_staple_id;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  response := jsonb_build_object('household_id', p_household_id, 'id', p_staple_id, 'removed', true);
  insert into zipmori_private.commands values (actor, 'remove_shopping_staple', p_request_id, payload, response);
  return response;
end;
$$;

-- Writes up to a hundred names on the shopping list at once, or none when one of them cannot be a name or the list has no
-- room for all. A name that already waits there is passed over (LISTED). The answer has one entry for each, in the order
-- sent, with the line it is on.
create function public.add_shopping_items(p_request_id uuid, p_household_id uuid, p_titles text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  answers jsonb := '[]'::jsonb;
  asked record;
  line uuid;
  outcome text;
begin
  if p_household_id is null or p_titles is null or cardinality(p_titles) not between 1 and 100
    or exists (select 1 from unnest(p_titles) t(title) where zipmori_private.shopping_title(t.title) is null) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_titles)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'add_shopping_items', p_request_id, payload);
  if response is not null then return response; end if;

  perform zipmori_private.drop_old_shopping(p_household_id);
  for asked in
    select t.at, zipmori_private.shopping_title(t.title) as title from unnest(p_titles) with ordinality t(title, at) order by t.at
  loop
    outcome := 'LISTED';
    select s.id into line from zipmori_private.shopping_items s
      where s.household_id = p_household_id and s.bought_at is null and lower(s.title) = lower(asked.title);
    if not found then
      outcome := 'ADDED';
      perform zipmori_private.check_shopping_room(p_household_id, asked.title);
      -- A moment of its own for each, so that they stay in the order sent.
      insert into zipmori_private.shopping_items (household_id, title, created_by, created_at)
        values (p_household_id, asked.title, actor, now() + asked.at * interval '1 microsecond') returning id into line;
    end if;
    answers := answers || jsonb_build_object('id', line, 'title', asked.title, 'outcome', outcome);
  end loop;
  response := jsonb_build_object('household_id', p_household_id, 'items', answers);
  insert into zipmori_private.commands values (actor, 'add_shopping_items', p_request_id, payload, response);
  return response;
end;
$$;

-- What the household often buys, the first kept first.
create function public.get_shopping_staples(p_household_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title) order by s.created_at, s.id)
    from zipmori_private.shopping_staples s where s.household_id = p_household_id), '[]'::jsonb));
end;
$$;

revoke all on function public.add_shopping_staple(uuid, uuid, text), public.remove_shopping_staple(uuid, uuid, uuid),
  public.add_shopping_items(uuid, uuid, text[]), public.get_shopping_staples(uuid) from public, anon, service_role;
grant execute on function public.add_shopping_staple(uuid, uuid, text), public.remove_shopping_staple(uuid, uuid, uuid),
  public.add_shopping_items(uuid, uuid, text[]), public.get_shopping_staples(uuid) to authenticated;
