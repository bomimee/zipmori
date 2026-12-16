-- S21-C: hearts the household earns together, and the stickers they unlock (docs/DECISIONS.md, 디자인 방향 and S21-C).
-- Hearts belong to the household, never to a person: nothing here records who earned them. They are earned by the
-- commands that already finish work (a task done, a consumable replaced, a deadline renewed), through triggers on
-- the rows those commands write, so the commands themselves are unchanged.

-- The sticker catalog. The app keeps the same ids, names and drawings (src/features/stickers/stickerCatalog.ts).
create table zipmori_private.stickers (
  id text primary key check (id ~ '^[a-z][a-z_]{0,31}$'),
  hearts_needed integer not null check (hearts_needed between 0 and 10000)
);
insert into zipmori_private.stickers (id, hearts_needed) values
  ('plant', 0), ('frame', 5), ('lamp', 10), ('sofa', 20), ('bookshelf', 30), ('cat', 40),
  ('drawer', 50), ('rug', 60), ('clock', 80), ('table', 100), ('fireplace', 120), ('tree', 150);

-- One row per finished piece of work. The key makes an award happen once per task occurrence (each repeat round is
-- its own occurrence), consumable replacement or deadline renewal. Reopening a task deletes its row.
create table zipmori_private.heart_awards (
  household_id uuid not null references public.households(id) on delete cascade,
  source_type text not null check (source_type in ('TASK', 'CONSUMABLE', 'DEADLINE')),
  source_id uuid not null,
  hearts integer not null check (hearts between 0 and 2),
  earned_on date not null,
  created_at timestamptz not null default now(),
  primary key (household_id, source_type, source_id)
);
create index heart_awards_by_day on zipmori_private.heart_awards (household_id, earned_on);

-- When a household first reached each sticker. A sticker stays unlocked when hearts are later given back.
create table zipmori_private.household_stickers (
  household_id uuid not null references public.households(id) on delete cascade,
  sticker_id text not null references zipmori_private.stickers(id),
  unlocked_at timestamptz not null default now(),
  primary key (household_id, sticker_id)
);

revoke all on zipmori_private.stickers, zipmori_private.heart_awards, zipmori_private.household_stickers
  from public, anon, authenticated, service_role;

-- Hearts a household can earn in one of its days (its own time zone).
create function zipmori_private.daily_heart_limit() returns integer
language sql immutable set search_path = '' as $$ select 10 $$;

-- Awards up to `base` hearts for one finished piece of work, within the day's limit, and records newly reached
-- stickers. A second award for the same work gives nothing. Returns the hearts given.
create function zipmori_private.award_hearts(household uuid, source text, subject uuid, base integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  today date;
  earned integer;
  given integer;
  total integer;
begin
  -- The commands already hold this lock; taking it here keeps the day's limit exact for any caller.
  perform 1 from public.households h where h.id = household for update;
  today := zipmori_private.household_today(household);
  select coalesce(sum(a.hearts), 0) into earned
    from zipmori_private.heart_awards a where a.household_id = household and a.earned_on = today;
  given := greatest(0, least(base, zipmori_private.daily_heart_limit() - earned));
  insert into zipmori_private.heart_awards (household_id, source_type, source_id, hearts, earned_on)
    values (household, source, subject, given, today)
    on conflict do nothing;
  if not found then return 0; end if;
  select coalesce(sum(a.hearts), 0) into total from zipmori_private.heart_awards a where a.household_id = household;
  insert into zipmori_private.household_stickers (household_id, sticker_id)
    select household, s.id from zipmori_private.stickers s where s.hearts_needed > 0 and s.hearts_needed <= total
    on conflict do nothing;
  return given;
end;
$$;

-- A task occurrence becoming done earns 1 heart; leaving done (reopened) gives that award back.
create function zipmori_private.task_hearts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'DONE' then
    perform zipmori_private.award_hearts(new.household_id, 'TASK', new.id, 1);
  else
    delete from zipmori_private.heart_awards a
      where a.household_id = new.household_id and a.source_type = 'TASK' and a.source_id = new.id;
  end if;
  return null;
end;
$$;
create trigger task_hearts after update of status on public.task_occurrences
  for each row when ((old.status = 'DONE') is distinct from (new.status = 'DONE'))
  execute function zipmori_private.task_hearts();

-- A consumable replaced or a deadline renewed earns 2 hearts; neither can be undone.
create function zipmori_private.replacement_hearts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform zipmori_private.award_hearts(new.household_id, 'CONSUMABLE', new.id, 2);
  return null;
end;
$$;
create trigger replacement_hearts after insert on public.consumable_replacements
  for each row execute function zipmori_private.replacement_hearts();

create function zipmori_private.renewal_hearts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform zipmori_private.award_hearts(new.household_id, 'DEADLINE', new.id, 2);
  return null;
end;
$$;
create trigger renewal_hearts after insert on public.deadline_renewals
  for each row execute function zipmori_private.renewal_hearts();

-- The household's sticker book: its hearts in all and today, the day's limit, and every sticker with whether it is
-- unlocked and since when (null: from the start, or reached before it was recorded). Totals only, never sources.
create function public.get_sticker_book(p_household_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  total integer;
  today_hearts integer;
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  select coalesce(sum(a.hearts), 0),
      coalesce(sum(a.hearts) filter (where a.earned_on = zipmori_private.household_today(p_household_id)), 0)
    into total, today_hearts
    from zipmori_private.heart_awards a where a.household_id = p_household_id;
  return jsonb_build_object('hearts', total, 'today', today_hearts, 'daily_limit', zipmori_private.daily_heart_limit(),
    'stickers', (select jsonb_agg(jsonb_build_object('id', s.id, 'hearts_needed', s.hearts_needed,
        'unlocked', s.hearts_needed <= total or u.unlocked_at is not null, 'unlocked_at', u.unlocked_at)
        order by s.hearts_needed, s.id)
      from zipmori_private.stickers s
      left join zipmori_private.household_stickers u on u.household_id = p_household_id and u.sticker_id = s.id));
end;
$$;

revoke all on function zipmori_private.daily_heart_limit(), zipmori_private.award_hearts(uuid, text, uuid, integer),
  zipmori_private.task_hearts(), zipmori_private.replacement_hearts(), zipmori_private.renewal_hearts()
  from public, anon, authenticated, service_role;
revoke all on function public.get_sticker_book(uuid) from public, anon, service_role;
grant execute on function public.get_sticker_book(uuid) to authenticated;
