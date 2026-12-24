-- S23-J-A: 주간 가족 소식 (user decision 2026-12-23). What the household did together in a week, as one family: the
-- tasks finished, consumables replaced, deadlines renewed, things bought, things added and thanks sent, the tasks
-- done most often, the wishes that came true and the stickers that unlocked. Nobody is named and nothing is counted
-- per person. Every member reads the same numbers: only what all of the household may read is counted, so a prep
-- task of a deadline kept to a few (a birthday prepared in secret, say) does not show as a difference between them.
-- What was deleted is not counted. Weeks run Monday to Sunday in the household's time zone. Nothing is written. Every
-- list has one order, down to its last tie, so two readings of the same week are the same.

-- Thanks are counted by household and time.
create index task_thanks_by_household on zipmori_private.task_thanks (household_id, created_at desc);

-- One week of the household from Monday `week_from`, its days read in `zone`.
create function zipmori_private.family_week(household uuid, week_from date, zone text) returns jsonb
language sql stable set search_path = '' as $$
  with bounds as (
    select week_from::timestamp at time zone zone as since, (week_from + 7)::timestamp at time zone zone as until
  ),
  -- Finished tasks all of the household may read: not deleted, and not prepared for a deadline kept to a few.
  done as (
    select t.title, o.completed_at from public.task_occurrences o
    join public.tasks t on t.id = o.task_id
    left join public.deadlines d on d.id = t.deadline_id
    cross join bounds b
    where o.household_id = household and o.deleted_at is null and t.deleted_at is null
      and (t.deadline_id is null or d.visibility = 'HOUSEHOLD')
      and o.completed_at >= b.since and o.completed_at < b.until
  ),
  -- By title: the same chore kept as a task for each child is one for the family. Ties go to the latest, then the title.
  often as (
    select x.title, count(*) as times, max(x.completed_at) as latest from done x
    group by x.title order by times desc, latest desc, x.title limit 3
  )
  select jsonb_build_object(
    'from', week_from,
    'to', week_from + 6,
    'tasks_done', (select count(*) from done),
    'top_tasks', coalesce((select jsonb_agg(jsonb_build_object('title', f.title, 'count', f.times)
      order by f.times desc, f.latest desc, f.title) from often f), '[]'::jsonb),
    'replaced', (select count(*) from public.consumable_replacements r
      join public.consumables c on c.id = r.consumable_id
      cross join bounds b
      where r.household_id = household and c.deleted_at is null and r.created_at >= b.since and r.created_at < b.until),
    -- A birthday is moved on to its next date, which is not work done.
    'renewed', (select count(*) from public.deadline_renewals r
      join public.deadlines d on d.id = r.deadline_id
      cross join bounds b
      where r.household_id = household and d.deleted_at is null and d.visibility = 'HOUSEHOLD' and d.category <> 'BIRTHDAY'
        and r.created_at >= b.since and r.created_at < b.until),
    -- A written line, or the part of a consumable that is still kept.
    'bought', (select count(*) from zipmori_private.shopping_items s
      left join public.consumables c on c.id = s.consumable_id
      cross join bounds b
      where s.household_id = household and s.bought_at >= b.since and s.bought_at < b.until and c.deleted_at is null),
    'items_added', (select count(*) from public.items i cross join bounds b
      where i.household_id = household and i.deleted_at is null and i.created_at >= b.since and i.created_at < b.until),
    -- For a task all of the household may read, as above.
    'thanks', (select count(*) from zipmori_private.task_thanks k
      join public.task_occurrences o on o.id = k.occurrence_id
      join public.tasks t on t.id = o.task_id
      left join public.deadlines d on d.id = t.deadline_id
      cross join bounds b
      where k.household_id = household and o.deleted_at is null and t.deleted_at is null
        and (t.deadline_id is null or d.visibility = 'HOUSEHOLD')
        and k.created_at >= b.since and k.created_at < b.until),
    'wishes', coalesce((select jsonb_agg(w.title order by w.granted_at, w.title) from zipmori_private.family_wishes w
      cross join bounds b
      where w.household_id = household and w.granted_at >= b.since and w.granted_at < b.until), '[]'::jsonb),
    -- As in the sticker book: by the hearts it takes, then by its id.
    'stickers', coalesce((select jsonb_agg(x.sticker_id order by x.unlocked_at, n.hearts_needed, x.sticker_id)
      from zipmori_private.household_stickers x
      join zipmori_private.stickers n on n.id = x.sticker_id
      cross join bounds b
      where x.household_id = household and x.unlocked_at >= b.since and x.unlocked_at < b.until), '[]'::jsonb));
$$;

-- The household's news: this week so far and the week before, this week first.
create function public.get_family_news(p_household_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  zone text;
  today date;
  monday date;
begin
  if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;
  if zipmori_private.household_role(p_household_id) is null then
    raise exception using errcode = '42501', message = 'NOT_MEMBER';
  end if;
  select h.timezone into zone from public.households h where h.id = p_household_id;
  today := zipmori_private.household_today(p_household_id);
  monday := today - (extract(isodow from today)::integer - 1);
  return jsonb_build_object('today', today, 'weeks', jsonb_build_array(
    zipmori_private.family_week(p_household_id, monday, zone),
    zipmori_private.family_week(p_household_id, monday - 7, zone)));
end;
$$;

revoke all on function zipmori_private.family_week(uuid, date, text) from public, anon, authenticated, service_role;
revoke all on function public.get_family_news(uuid) from public, anon, service_role;
grant execute on function public.get_family_news(uuid) to authenticated;
