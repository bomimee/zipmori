-- S23-J-A: read-only catalog check for 20261224000500_family_news.sql. No task, thanks or member is read. Run through
-- Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges and
-- function bodies only: this does not prove what a real household's week adds up to (docs/NEWS_DB.md).
with thanks_index as (
  -- Thanks are found by household and time.
  select exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.tablename = 'task_thanks'
      and i.indexname = 'task_thanks_by_household'
      and i.indexdef like 'CREATE INDEX %' and i.indexdef like '% USING btree (household_id, created_at DESC)') as ok
), functions(signature, arguments, result, security_definer, volatility, app) as (
  values ('public.get_family_news(uuid)', 'p_household_id uuid', 'jsonb', true, 's', true),
    ('zipmori_private.family_week(uuid,date,text)', 'household uuid, week_from date, zone text', 'jsonb', false, 's', false)
), function_checks as (
  -- The read: signed-in accounts only, as DEFINER with a pinned path. The week: nobody calls it but the read, and it
  -- has no rights of its own.
  select f.signature,
    coalesce(p.oid is not null
      and p.prosecdef = f.security_definer
      and p.provolatile = f.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_arguments(p.oid) = f.arguments
      and pg_get_function_result(p.oid) = f.result
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = f.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from functions f left join pg_proc p on p.oid = to_regprocedure(f.signature)
), needles(signature, needle, times) as (
  -- How many times each piece is in the body: the finished tasks and the thanks for them read a task the same way,
  -- so those pieces are there twice, and a change to one of the two is seen.
  values
    -- The read: members of the household only; this week from its Monday on the household's calendar, then the week
    -- before, both in the household's own time zone.
    ('public.get_family_news(uuid)', $s$if p_household_id is null then raise exception using errcode = '22023', message = 'VALIDATION_ERROR'; end if;$s$, 1),
    ('public.get_family_news(uuid)', 'if zipmori_private.household_role(p_household_id) is null then', 1),
    ('public.get_family_news(uuid)', $s$raise exception using errcode = '42501', message = 'NOT_MEMBER';$s$, 1),
    ('public.get_family_news(uuid)', 'select h.timezone into zone from public.households h where h.id = p_household_id;', 1),
    ('public.get_family_news(uuid)', 'today := zipmori_private.household_today(p_household_id);', 1),
    ('public.get_family_news(uuid)', 'monday := today - (extract(isodow from today)::integer - 1);', 1),
    ('public.get_family_news(uuid)', $s$return jsonb_build_object('today', today, 'weeks', jsonb_build_array($s$, 1),
    ('public.get_family_news(uuid)', 'zipmori_private.family_week(', 2),
    ('public.get_family_news(uuid)', 'zipmori_private.family_week(p_household_id, monday, zone),', 1),
    ('public.get_family_news(uuid)', 'zipmori_private.family_week(p_household_id, monday - 7, zone)));', 1),
    -- The week: seven days from Monday, read in the zone.
    ('zipmori_private.family_week(uuid,date,text)', 'select week_from::timestamp at time zone zone as since, (week_from + 7)::timestamp at time zone zone as until', 1),
    ('zipmori_private.family_week(uuid,date,text)', $s$'from', week_from,$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', $s$'to', week_from + 6,$s$, 1),
    -- Finished tasks and the thanks for them: not deleted, and not prepared for a deadline kept to a few. The tasks done
    -- most often go by title, the most first, then the latest, then the title.
    ('zipmori_private.family_week(uuid,date,text)', 'select t.title, o.completed_at from public.task_occurrences o', 1),
    ('zipmori_private.family_week(uuid,date,text)', 'join public.tasks t on t.id = o.task_id', 2),
    ('zipmori_private.family_week(uuid,date,text)', 'left join public.deadlines d on d.id = t.deadline_id', 2),
    ('zipmori_private.family_week(uuid,date,text)', $s$and (t.deadline_id is null or d.visibility = 'HOUSEHOLD')$s$, 2),
    ('zipmori_private.family_week(uuid,date,text)', 'where o.household_id = household and o.deleted_at is null and t.deleted_at is null', 1),
    ('zipmori_private.family_week(uuid,date,text)', 'and o.completed_at >= b.since and o.completed_at < b.until', 1),
    ('zipmori_private.family_week(uuid,date,text)', 'select x.title, count(*) as times, max(x.completed_at) as latest from done x', 1),
    ('zipmori_private.family_week(uuid,date,text)', 'group by x.title order by times desc, latest desc, x.title limit 3', 1),
    ('zipmori_private.family_week(uuid,date,text)', $s$'tasks_done', (select count(*) from done),$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', $s$'top_tasks', coalesce((select jsonb_agg(jsonb_build_object('title', f.title, 'count', f.times)$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', 'order by f.times desc, f.latest desc, f.title) from often f)', 1),
    ('zipmori_private.family_week(uuid,date,text)', $s$'thanks', (select count(*) from zipmori_private.task_thanks k$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', 'join public.task_occurrences o on o.id = k.occurrence_id', 1),
    ('zipmori_private.family_week(uuid,date,text)', 'where k.household_id = household and o.deleted_at is null and t.deleted_at is null', 1),
    ('zipmori_private.family_week(uuid,date,text)', 'and k.created_at >= b.since and k.created_at < b.until),', 1),
    -- Consumables replaced and deadlines renewed that are still kept; a birthday moved on is not work done.
    ('zipmori_private.family_week(uuid,date,text)', $s$'replaced', (select count(*) from public.consumable_replacements r$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', 'join public.consumables c on c.id = r.consumable_id', 1),
    ('zipmori_private.family_week(uuid,date,text)', 'where r.household_id = household and c.deleted_at is null and r.created_at >= b.since and r.created_at < b.until),', 1),
    ('zipmori_private.family_week(uuid,date,text)', $s$'renewed', (select count(*) from public.deadline_renewals r$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', 'join public.deadlines d on d.id = r.deadline_id', 1),
    ('zipmori_private.family_week(uuid,date,text)', $s$where r.household_id = household and d.deleted_at is null and d.visibility = 'HOUSEHOLD' and d.category <> 'BIRTHDAY'$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', 'and r.created_at >= b.since and r.created_at < b.until),', 2),
    -- Things bought (a written line, or the part of a consumable still kept) and things added that are still kept.
    ('zipmori_private.family_week(uuid,date,text)', $s$'bought', (select count(*) from zipmori_private.shopping_items s$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', 'left join public.consumables c on c.id = s.consumable_id', 1),
    ('zipmori_private.family_week(uuid,date,text)', 'where s.household_id = household and s.bought_at >= b.since and s.bought_at < b.until and c.deleted_at is null),', 1),
    ('zipmori_private.family_week(uuid,date,text)', $s$'items_added', (select count(*) from public.items i cross join bounds b$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', 'where i.household_id = household and i.deleted_at is null and i.created_at >= b.since and i.created_at < b.until),', 1),
    -- The wishes that came true and the stickers that unlocked, in the order they did (then by title; by the hearts a
    -- sticker takes and its id); none is an empty list.
    ('zipmori_private.family_week(uuid,date,text)', $s$'wishes', coalesce((select jsonb_agg(w.title order by w.granted_at, w.title) from zipmori_private.family_wishes w$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', 'where w.household_id = household and w.granted_at >= b.since and w.granted_at < b.until)', 1),
    ('zipmori_private.family_week(uuid,date,text)', $s$'stickers', coalesce((select jsonb_agg(x.sticker_id order by x.unlocked_at, n.hearts_needed, x.sticker_id)$s$, 1),
    ('zipmori_private.family_week(uuid,date,text)', 'from zipmori_private.household_stickers x', 1),
    ('zipmori_private.family_week(uuid,date,text)', 'join zipmori_private.stickers n on n.id = x.sticker_id', 1),
    ('zipmori_private.family_week(uuid,date,text)', 'where x.household_id = household and x.unlocked_at >= b.since and x.unlocked_at < b.until)', 1),
    ('zipmori_private.family_week(uuid,date,text)', $s$'[]'::jsonb$s$, 3),
    -- Who did it, sent it or got it is never read: completed_by, replaced_by, renewed_by, bought_by, created_by ...
    ('zipmori_private.family_week(uuid,date,text)', '_by', 0),
    ('zipmori_private.family_week(uuid,date,text)', 'user_id', 0),
    ('zipmori_private.family_week(uuid,date,text)', 'sender_id', 0),
    ('zipmori_private.family_week(uuid,date,text)', 'recipient_id', 0)
), bodies as (
  select coalesce(bool_and(coalesce((length(p.prosrc) - length(replace(p.prosrc, n.needle, ''))) / length(n.needle) = n.times, false)), false) as ok
  from needles n left join pg_proc p on p.oid = to_regprocedure(n.signature)
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = 'e2179007c2e37e47e3f678e80277318f' and octet_length(statements[1]) = 6126), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261224000500'
)
select
  (select ok from thanks_index)
    and coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s23j_catalog_ok,
  (select ok from thanks_index) as thanks_index_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
