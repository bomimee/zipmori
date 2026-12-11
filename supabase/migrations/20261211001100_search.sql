-- S15-A: COM-003 integrated search over items, locations, tasks and deadlines, and the caller's recent keywords.
-- The search is SECURITY INVOKER: the row policies of those tables decide what is matched, titled, previewed and
-- counted, so another household's rows and a PRIVATE/SELECTED deadline (or the prep tasks behind it) the caller
-- cannot read never appear, not even as a count (TC-018, P-05, D-10). Every match is scoped by household id, so the
-- existing (household_id, id) indexes bound the scan; matching is a case-insensitive substring, like the list filters.

-- COM003_RecentKeywords: the caller's own, at most 10 per household, newest first. Only the owner reads them.
create table public.search_history (
  household_id uuid not null references public.households(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  keyword text not null check (char_length(keyword) between 1 and 100),
  searched_at timestamptz not null default clock_timestamp(),
  constraint search_history_member foreign key (household_id, user_id)
    references public.household_memberships (household_id, user_id)
);
create unique index search_history_keyword on public.search_history (household_id, user_id, lower(keyword));
create index search_history_recent on public.search_history (household_id, user_id, searched_at desc);

alter table public.search_history enable row level security;
revoke all on public.search_history from public, anon, authenticated;
grant select on public.search_history to authenticated;
create policy read_own_search_history on public.search_history for select to authenticated
  using (user_id = (select auth.uid()) and zipmori_private.household_role(household_id) is not null);

create function zipmori_private.remember_search(p_household_id uuid, p_keyword text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  clean text := zipmori_private.normalize_text(p_keyword);
begin
  if me is null or clean is null or char_length(clean) > 100 or zipmori_private.household_role(p_household_id) is null then
    return;
  end if;
  insert into public.search_history as h (household_id, user_id, keyword)
    values (p_household_id, me, clean)
    on conflict (household_id, user_id, lower(keyword)) do update set keyword = excluded.keyword, searched_at = clock_timestamp();
  delete from public.search_history h
    where h.household_id = p_household_id and h.user_id = me
      and lower(h.keyword) not in (
        select lower(r.keyword) from public.search_history r
        where r.household_id = p_household_id and r.user_id = me
        order by r.searched_at desc, lower(r.keyword)
        limit 10);
end;
$$;

-- A removed member's recent keywords leave with them (D-08: access ends at once; nothing is kept for later).
create function zipmori_private.forget_removed_member_searches() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    delete from public.search_history h where h.household_id = new.household_id and h.user_id = new.user_id;
  end if;
  return new;
end;
$$;
create trigger forget_removed_member_searches after update of removed_at on public.household_memberships
  for each row execute function zipmori_private.forget_removed_member_searches();

-- COM003_EVT_Search / COM003_BTN_Filter: matches of one kind (`p_category`) or all four, up to `p_limit` of each kind,
-- with `kind_count` (every readable match of that kind). Within a kind, titles starting with the keyword lead, then
-- by title. Item: name, brand, model, memo, tags; its place is the path to its location. Location: name, memo; its
-- place is the path to its parent. Task: title, memo; the row is its earliest open occurrence (else its latest one).
-- Deadline: title, memo. The keyword is remembered for the caller.
create function public.search_household(
  p_household_id uuid, p_keyword text, p_category text default 'ALL', p_limit integer default 5
) returns table (
  kind text, id uuid, title text, place_path jsonb, category text, event_date date, status text, late boolean,
  visibility text, kind_count integer
)
language plpgsql set search_path = '' as $$
declare
  keyword text := zipmori_private.normalize_text(p_keyword);
  search text := lower(keyword);
  today date := zipmori_private.household_today(p_household_id);
begin
  if p_household_id is null or keyword is null or char_length(keyword) > 100 or p_category is null
    or p_category not in ('ALL', 'ITEM', 'LOCATION', 'TASK', 'DEADLINE') or p_limit is null or p_limit not between 1 and 50 then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  perform zipmori_private.remember_search(p_household_id, keyword);
  return query
    with matches as (
      select 'ITEM'::text as row_kind, 0 as kind_rank, i.id as row_id, i.name as row_title,
        zipmori_private.location_path(i.location_id) as row_place, i.category as row_category, null::date as row_date,
        null::text as row_status, false as row_late, null::text as row_visibility
      from public.items i
      where p_category in ('ALL', 'ITEM') and i.household_id = p_household_id
        and (strpos(lower(i.name), search) > 0 or strpos(lower(coalesce(i.brand, '')), search) > 0
          or strpos(lower(coalesce(i.model_name, '')), search) > 0 or strpos(lower(coalesce(i.description, '')), search) > 0
          or exists (select 1 from unnest(i.tags) tag where strpos(lower(tag), search) > 0))
      union all
      select 'LOCATION', 1, l.id, l.name, zipmori_private.location_path(l.parent_id), l.kind, null, null, false, null
      from public.locations l
      where p_category in ('ALL', 'LOCATION') and l.household_id = p_household_id
        and (strpos(lower(l.name), search) > 0 or strpos(lower(coalesce(l.description, '')), search) > 0)
      union all
      select 'TASK', 2, o.id, t.title, null, null, o.due_date, o.status,
        zipmori_private.task_overdue(p_household_id, o.status, o.due_date, o.due_time), null
      from public.tasks t
      cross join lateral (
        select x.id, x.due_date, x.due_time, x.status from public.task_occurrences x
        where x.household_id = t.household_id and x.task_id = t.id
        order by x.status = 'DONE', case when x.status <> 'DONE' then coalesce(x.due_date, 'infinity'::date) end,
          x.due_date desc nulls last, x.id
        limit 1
      ) o
      where p_category in ('ALL', 'TASK') and t.household_id = p_household_id
        and (strpos(lower(t.title), search) > 0 or strpos(lower(coalesce(t.description, '')), search) > 0)
      union all
      select 'DEADLINE', 3, d.id, d.title, null, d.category, d.expires_on, zipmori_private.deadline_status(d.expires_on, today),
        d.expires_on < today, d.visibility
      from public.deadlines d
      where p_category in ('ALL', 'DEADLINE') and d.household_id = p_household_id
        and (strpos(lower(d.title), search) > 0 or strpos(lower(coalesce(d.description, '')), search) > 0)
    ), ranked as (
      select m.*, (count(*) over (partition by m.row_kind))::integer as row_count,
        row_number() over (partition by m.row_kind
          order by strpos(lower(m.row_title), search) <> 1, lower(m.row_title) collate "C", m.row_id) as row_rank
      from matches m
    )
    select r.row_kind, r.row_id, r.row_title, r.row_place, r.row_category, r.row_date, r.row_status, r.row_late,
      r.row_visibility, r.row_count
    from ranked r
    where r.row_rank <= p_limit
    order by r.kind_rank, r.row_rank;
end;
$$;

create function public.list_recent_searches(p_household_id uuid) returns table (keyword text, searched_at timestamptz)
language plpgsql stable set search_path = '' as $$
begin
  if p_household_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  return query
    select h.keyword, h.searched_at from public.search_history h
    where h.household_id = p_household_id and h.user_id = auth.uid()
    order by h.searched_at desc, lower(h.keyword)
    limit 10;
end;
$$;

-- COM003_BTN_DeleteHistory: removes only the caller's own keywords in this household.
create function public.clear_recent_searches(p_household_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  removed integer;
begin
  if p_household_id is null then
    raise exception using errcode = '22023', message = 'VALIDATION_ERROR';
  end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'FORBIDDEN';
  end if;
  delete from public.search_history h where h.household_id = p_household_id and h.user_id = auth.uid();
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function zipmori_private.remember_search(uuid, text), zipmori_private.forget_removed_member_searches(),
  public.search_household(uuid, text, text, integer), public.list_recent_searches(uuid), public.clear_recent_searches(uuid)
  from public, anon, authenticated;
-- The invoker search calls remember_search as the signed-in user; it writes only that user's own keywords.
grant execute on function zipmori_private.remember_search(uuid, text),
  public.search_household(uuid, text, text, integer), public.list_recent_searches(uuid), public.clear_recent_searches(uuid)
  to authenticated;
