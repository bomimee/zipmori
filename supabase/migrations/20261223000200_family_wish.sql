-- S23-E: 가족 소원 (user decision 2026-12-23). The household names one thing it wants to do together and how many
-- hearts it takes. Hearts it earns from then on count towards it. When there are enough, any member says it came
-- true and it joins the wishes that came true; then the next wish can be made. A wish spends nothing: the sticker
-- book keeps its total. Hearts stay the household's (S21-C): nothing here counts who earned them.

create table zipmori_private.family_wishes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  hearts_needed integer not null,
  -- Who wrote it down; emptied when that account is deleted.
  created_by uuid references auth.users(id) on delete set null,
  -- Hearts count from here.
  created_at timestamptz not null default now(),
  version integer not null default 1,
  -- When the household said it came true. Open until then.
  granted_at timestamptz,
  constraint family_wishes_title_check check (
    title = btrim(title) and char_length(title) between 1 and 40 and title !~ '[[:cntrl:]]'),
  constraint family_wishes_hearts_check check (hearts_needed between 10 and 1000),
  constraint family_wishes_version_check check (version >= 1),
  constraint family_wishes_granted_check check (granted_at is null or granted_at >= created_at)
);
-- One open wish per household.
create unique index family_wishes_one_open on zipmori_private.family_wishes (household_id) where granted_at is null;
create index family_wishes_granted on zipmori_private.family_wishes (household_id, granted_at desc)
  where granted_at is not null;
create index family_wishes_by_writer on zipmori_private.family_wishes (created_by) where created_by is not null;
alter table zipmori_private.family_wishes enable row level security;
revoke all on zipmori_private.family_wishes from public, anon, authenticated, service_role;

-- A wish counts the hearts earned since it was made (the awards of S21-C). An award given back, by reopening a
-- task, no longer counts; one earned again counts from when it was earned again. Like the other helpers below it
-- is reached only through the commands and runs with their rights.
create index heart_awards_by_time on zipmori_private.heart_awards (household_id, created_at);
create function zipmori_private.hearts_since(household uuid, since timestamptz) returns integer
language sql stable set search_path = '' as $$
  select coalesce(sum(a.hearts), 0)::integer from zipmori_private.heart_awards a
  where a.household_id = household and a.created_at >= since;
$$;

-- What a command answers with: the wish as it is stored. Its hearts are read with get_family_wish.
create function zipmori_private.family_wish_receipt(wish zipmori_private.family_wishes) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('household_id', wish.household_id, 'id', wish.id, 'title', wish.title,
    'hearts_needed', wish.hearts_needed, 'version', wish.version, 'granted_at', wish.granted_at);
$$;

-- A title as it is kept: without the blanks around it. Null when it cannot be a title.
create function zipmori_private.family_wish_title(title text) returns text
language sql immutable set search_path = '' as $$
  select case when cleaned ~ '[[:cntrl:]]' or char_length(cleaned) not between 1 and 40 then null else cleaned end
  from (select regexp_replace(title, '^[[:space:]]+|[[:space:]]+$', '', 'g') as cleaned) t;
$$;

-- Writes down the household's wish. Refused while another one is open, so two people cannot make two.
create function public.make_family_wish(p_request_id uuid, p_household_id uuid, p_title text, p_hearts_needed integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  kept_title text := zipmori_private.family_wish_title(p_title);
  payload bytea;
  response jsonb;
  wish zipmori_private.family_wishes%rowtype;
begin
  if p_household_id is null or kept_title is null or p_hearts_needed is null or p_hearts_needed not between 10 and 1000 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_title, p_hearts_needed)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'make_family_wish', p_request_id, payload);
  if response is not null then return response; end if;

  insert into zipmori_private.family_wishes (household_id, title, hearts_needed, created_by)
    values (p_household_id, kept_title, p_hearts_needed, actor)
    on conflict do nothing
    returning * into wish;
  if wish.id is null then
    raise exception using errcode = 'PT409', message = 'WISH_EXISTS';
  end if;
  response := zipmori_private.family_wish_receipt(wish);
  insert into zipmori_private.commands values (actor, 'make_family_wish', p_request_id, payload, response);
  return response;
end;
$$;

-- The open wish as the person last saw it. A wish that came true or is gone is not found. The caller holds the
-- household's lock, so no other command changes the wish meanwhile.
create function zipmori_private.open_family_wish(household uuid, wish_id uuid, expected_version integer)
returns zipmori_private.family_wishes
language plpgsql set search_path = '' as $$
declare wish zipmori_private.family_wishes%rowtype;
begin
  select * into wish from zipmori_private.family_wishes w
    where w.household_id = household and w.id = wish_id and w.granted_at is null;
  if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;
  if wish.version <> expected_version then
    raise exception using errcode = 'PT409', message = 'WISH_CHANGED';
  end if;
  return wish;
end;
$$;

-- Changes what the open wish says or how many hearts it takes. The hearts gathered so far stay.
create function public.change_family_wish(
  p_request_id uuid, p_household_id uuid, p_wish_id uuid, p_expected_version integer, p_title text, p_hearts_needed integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  kept_title text := zipmori_private.family_wish_title(p_title);
  payload bytea;
  response jsonb;
  wish zipmori_private.family_wishes%rowtype;
begin
  if p_household_id is null or p_wish_id is null or p_expected_version is null or kept_title is null
    or p_hearts_needed is null or p_hearts_needed not between 10 and 1000 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(
    jsonb_build_array(p_household_id, p_wish_id, p_expected_version, p_title, p_hearts_needed)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'change_family_wish', p_request_id, payload);
  if response is not null then return response; end if;

  wish := zipmori_private.open_family_wish(p_household_id, p_wish_id, p_expected_version);
  update zipmori_private.family_wishes w set title = kept_title, hearts_needed = p_hearts_needed, version = w.version + 1
    where w.id = wish.id
    returning * into wish;
  response := zipmori_private.family_wish_receipt(wish);
  insert into zipmori_private.commands values (actor, 'change_family_wish', p_request_id, payload, response);
  return response;
end;
$$;

-- Takes the open wish away. It leaves no trace: only wishes that came true are kept.
create function public.remove_family_wish(p_request_id uuid, p_household_id uuid, p_wish_id uuid, p_expected_version integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  wish zipmori_private.family_wishes%rowtype;
begin
  if p_household_id is null or p_wish_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_wish_id, p_expected_version)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'remove_family_wish', p_request_id, payload);
  if response is not null then return response; end if;

  wish := zipmori_private.open_family_wish(p_household_id, p_wish_id, p_expected_version);
  delete from zipmori_private.family_wishes w where w.id = wish.id;
  response := jsonb_build_object('household_id', p_household_id, 'id', p_wish_id, 'removed', true);
  insert into zipmori_private.commands values (actor, 'remove_family_wish', p_request_id, payload, response);
  return response;
end;
$$;

-- Says the open wish came true. Only once its hearts are gathered.
create function public.grant_family_wish(p_request_id uuid, p_household_id uuid, p_wish_id uuid, p_expected_version integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := zipmori_private.command_actor(p_request_id);
  payload bytea;
  response jsonb;
  wish zipmori_private.family_wishes%rowtype;
begin
  if p_household_id is null or p_wish_id is null or p_expected_version is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  payload := extensions.digest(jsonb_build_array(p_household_id, p_wish_id, p_expected_version)::text, 'sha256');
  perform zipmori_private.lock_location_household(p_household_id);
  response := zipmori_private.replay(actor, 'grant_family_wish', p_request_id, payload);
  if response is not null then return response; end if;

  wish := zipmori_private.open_family_wish(p_household_id, p_wish_id, p_expected_version);
  if zipmori_private.hearts_since(p_household_id, wish.created_at) < wish.hearts_needed then
    raise exception using errcode = 'PT409', message = 'NOT_REACHED';
  end if;
  update zipmori_private.family_wishes w set granted_at = now(), version = w.version + 1
    where w.id = wish.id
    returning * into wish;
  response := zipmori_private.family_wish_receipt(wish);
  insert into zipmori_private.commands values (actor, 'grant_family_wish', p_request_id, payload, response);
  return response;
end;
$$;

-- The household's wish board: the open wish with the hearts gathered for it, the wishes that came true, the latest
-- first, and how many hearts a day can bring. The writer is named only while they are in the household.
create function public.get_family_wish(p_household_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  return jsonb_build_object('daily_limit', zipmori_private.daily_heart_limit(),
    'wish', (select jsonb_build_object('id', w.id, 'title', w.title, 'hearts_needed', w.hearts_needed,
        'hearts', zipmori_private.hearts_since(w.household_id, w.created_at),
        'created_by', (select m.user_id from public.household_memberships m
          where m.household_id = w.household_id and m.user_id = w.created_by and m.removed_at is null),
        'created_at', w.created_at, 'version', w.version)
      from zipmori_private.family_wishes w where w.household_id = p_household_id and w.granted_at is null),
    'granted', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'title', g.title, 'hearts_needed', g.hearts_needed,
        'created_at', g.created_at, 'granted_at', g.granted_at) order by g.granted_at desc, g.id)
      from (select * from zipmori_private.family_wishes w
        where w.household_id = p_household_id and w.granted_at is not null
        order by w.granted_at desc, w.id limit 20) g), '[]'::jsonb));
end;
$$;

revoke all on function zipmori_private.hearts_since(uuid, timestamptz),
  zipmori_private.family_wish_receipt(zipmori_private.family_wishes), zipmori_private.family_wish_title(text),
  zipmori_private.open_family_wish(uuid, uuid, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.make_family_wish(uuid, uuid, text, integer),
  public.change_family_wish(uuid, uuid, uuid, integer, text, integer),
  public.remove_family_wish(uuid, uuid, uuid, integer), public.grant_family_wish(uuid, uuid, uuid, integer),
  public.get_family_wish(uuid) from public, anon, service_role;
grant execute on function public.make_family_wish(uuid, uuid, text, integer),
  public.change_family_wish(uuid, uuid, uuid, integer, text, integer),
  public.remove_family_wish(uuid, uuid, uuid, integer), public.grant_family_wish(uuid, uuid, uuid, integer),
  public.get_family_wish(uuid) to authenticated;
