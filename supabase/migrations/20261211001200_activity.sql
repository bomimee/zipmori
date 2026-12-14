-- S15-B: FAM-003 family activity: who did what to tasks, items, consumable replacements and deadline renewals, newest
-- first. Records keep ids and kinds only (no copies of names or memos); titles are read from the source when listed,
-- so an edited name shows as it is now. Activity on a deleted source stays listed and is flagged, and only the people
-- who may read that source see it: a PRIVATE/SELECTED deadline's renewals and its prep tasks' events follow the
-- deadline's readers even after deletion (P-05, D-10, D-11), never everyone.

-- Item history (S06/S07 kept none). Filled by a trigger, so every item command (and the box batch) records it. The id
-- follows insertion, so records made at the same instant (an edit that also moves) keep their order in the list.
create table public.item_events (
  id bigint generated always as identity primary key,
  household_id uuid not null,
  item_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  kind text not null check (kind in ('CREATED', 'UPDATED', 'MOVED', 'VERIFIED', 'DELETED')),
  from_location_id uuid,
  to_location_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  constraint item_events_same_household foreign key (household_id, item_id) references public.items (household_id, id)
);
create index item_events_recent on public.item_events (household_id, created_at desc);
alter table public.item_events enable row level security;
revoke all on public.item_events from public, anon, authenticated;

-- What changed, judged from the row: a delete, a move, a content edit, or a location check (verify without moving).
create function zipmori_private.record_item_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := coalesce(auth.uid(), new.updated_by, new.created_by);
begin
  if tg_op = 'INSERT' then
    insert into public.item_events (household_id, item_id, actor_id, kind, to_location_id)
      values (new.household_id, new.id, coalesce(auth.uid(), new.created_by), 'CREATED', new.location_id);
    return null;
  end if;
  if new.deleted_at is not null and old.deleted_at is null then
    insert into public.item_events (household_id, item_id, actor_id, kind) values (new.household_id, new.id, actor, 'DELETED');
    return null;
  end if;
  if new.location_id is distinct from old.location_id then
    insert into public.item_events (household_id, item_id, actor_id, kind, from_location_id, to_location_id)
      values (new.household_id, new.id, actor, 'MOVED', old.location_id, new.location_id);
  elsif new.last_verified_at is distinct from old.last_verified_at then
    insert into public.item_events (household_id, item_id, actor_id, kind, to_location_id)
      values (new.household_id, new.id, coalesce(auth.uid(), new.last_verified_by), 'VERIFIED', new.location_id);
  end if;
  if (new.name, new.category, new.quantity, new.description, new.brand, new.model_name, new.purchase_date, new.tags)
    is distinct from (old.name, old.category, old.quantity, old.description, old.brand, old.model_name, old.purchase_date, old.tags) then
    insert into public.item_events (household_id, item_id, actor_id, kind) values (new.household_id, new.id, actor, 'UPDATED');
  end if;
  return null;
end;
$$;
create trigger record_item_event after insert or update on public.items
  for each row execute function zipmori_private.record_item_event();

-- Items made before this migration keep their registration (and deletion) in the history.
insert into public.item_events (household_id, item_id, actor_id, kind, to_location_id, created_at)
  select i.household_id, i.id, i.created_by, 'CREATED', i.location_id, i.created_at from public.items i;
insert into public.item_events (household_id, item_id, actor_id, kind, created_at)
  select i.household_id, i.id, i.updated_by, 'DELETED', i.deleted_at from public.items i where i.deleted_at is not null;

-- Newest-first reads per household for the other sources.
create index task_events_recent on public.task_events (household_id, created_at desc);
create index consumable_replacements_recent on public.consumable_replacements (household_id, created_at desc);
create index deadline_renewals_recent on public.deadline_renewals (household_id, created_at desc);

-- FAM003_ActivityList / TotalCount: one kind (`p_type`) or all, by whom (`p_member_id`: the actor), between two
-- household dates (both ends included), newest first, `p_limit` at a time after the cursor (`occurred_at`, `cursor_key`
-- of the last row). `total_count` counts every activity the filters match. `source_deleted`: the source is gone, so it
-- cannot be opened. `target_id` opens TSK-003 (an occurrence), ITM-003, CNS-003 or EXP-003.
create function public.list_family_activity(
  p_household_id uuid, p_type text default 'ALL', p_member_id uuid default null, p_from date default null,
  p_to date default null, p_before_at timestamptz default null, p_before_key text default null, p_limit integer default 20
) returns table (
  kind text, action text, actor_id uuid, occurred_at timestamptz, target_id uuid, title text, item_name text, detail jsonb,
  source_deleted boolean, cursor_key text, total_count integer
)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  zone text := coalesce((select h.timezone from public.households h where h.id = p_household_id), 'Asia/Seoul');
  since timestamptz;
  until timestamptz;
begin
  if p_household_id is null or p_type is null or p_type not in ('ALL', 'TASK', 'ITEM', 'CONSUMABLE', 'DEADLINE')
    or p_from is null or p_to is null or p_to < p_from or p_limit is null or p_limit not between 1 and 50
    or (p_before_at is null) <> (p_before_key is null) then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  since := p_from::timestamp at time zone zone;
  until := (p_to + 1)::timestamp at time zone zone;
  return query
    with activity as (
      select 'TASK'::text as a_kind, e.kind as a_action, e.actor_id as a_actor, e.created_at as a_at, e.occurrence_id as a_target,
        t.title as a_title, null::text as a_item, null::jsonb as a_detail, (t.deleted_at is not null or o.deleted_at is not null) as a_deleted,
        'T' || lpad(e.id::text, 19, '0') as a_key
      from public.task_events e
      join public.task_occurrences o on o.household_id = e.household_id and o.id = e.occurrence_id
      join public.tasks t on t.household_id = o.household_id and t.id = o.task_id
      where p_type in ('ALL', 'TASK') and e.household_id = p_household_id and e.created_at >= since and e.created_at < until
        and (p_member_id is null or e.actor_id = p_member_id)
        -- task_visible without its deletion check: a deleted prep task stays with its deadline's readers.
        and (t.deadline_id is null or zipmori_private.deadline_readable(p_household_id, t.deadline_id, me))
      union all
      select 'ITEM', e.kind, e.actor_id, e.created_at, e.item_id, i.name, null,
        case when e.kind = 'MOVED' then jsonb_build_object('from', f.name, 'to', l.name) end,
        i.deleted_at is not null, 'I' || lpad(e.id::text, 19, '0')
      from public.item_events e
      join public.items i on i.household_id = e.household_id and i.id = e.item_id
      left join public.locations f on f.household_id = e.household_id and f.id = e.from_location_id
      left join public.locations l on l.household_id = e.household_id and l.id = e.to_location_id
      where p_type in ('ALL', 'ITEM') and e.household_id = p_household_id and e.created_at >= since and e.created_at < until
        and (p_member_id is null or e.actor_id = p_member_id)
      union all
      select 'CONSUMABLE', 'REPLACED', r.replaced_by, r.created_at, r.consumable_id, c.name, i.name,
        jsonb_build_object('replaced_on', r.replaced_on, 'next_replace_on', r.next_replace_on),
        c.deleted_at is not null, 'C' || r.id::text
      from public.consumable_replacements r
      join public.consumables c on c.household_id = r.household_id and c.id = r.consumable_id
      join public.items i on i.household_id = c.household_id and i.id = c.item_id
      where p_type in ('ALL', 'CONSUMABLE') and r.household_id = p_household_id and r.created_at >= since and r.created_at < until
        and (p_member_id is null or r.replaced_by = p_member_id)
      union all
      select 'DEADLINE', 'RENEWED', r.renewed_by, r.created_at, r.deadline_id, d.title, null,
        jsonb_build_object('previous_expires_on', r.previous_expires_on, 'expires_on', r.expires_on),
        d.deleted_at is not null, 'D' || r.id::text
      from public.deadline_renewals r
      join public.deadlines d on d.household_id = r.household_id and d.id = r.deadline_id
      where p_type in ('ALL', 'DEADLINE') and r.household_id = p_household_id and r.created_at >= since and r.created_at < until
        and (p_member_id is null or r.renewed_by = p_member_id)
        and zipmori_private.deadline_readable(p_household_id, r.deadline_id, me)
    ), counted as (
      select a.*, (count(*) over ())::integer as a_total from activity a
    )
    select c.a_kind, c.a_action, c.a_actor, c.a_at, c.a_target, c.a_title, c.a_item, c.a_detail, c.a_deleted, c.a_key, c.a_total
    from counted c
    where p_before_at is null or (c.a_at, c.a_key) < (p_before_at, p_before_key)
    order by c.a_at desc, c.a_key desc
    limit p_limit;
end;
$$;

revoke all on function zipmori_private.record_item_event(),
  public.list_family_activity(uuid, text, uuid, date, date, timestamptz, text, integer) from public, anon, authenticated;
grant execute on function public.list_family_activity(uuid, text, uuid, date, date, timestamptz, text, integer) to authenticated;
