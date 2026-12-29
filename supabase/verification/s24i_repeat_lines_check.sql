-- S24-I: read-only catalog check for 20261229000200_repeat_lines.sql. No chore, member or household is read. Run through
-- Supabase SQL Editor or execute_sql after applying the migrations before it and this one. The function and its body
-- only: this does not prove what a real household's list shows (docs/TASK_DB.md).
with list as (
  -- The list for a signed-in account as itself, with how often a chore comes back as its last column.
  select coalesce((select not p.prosecdef
      and p.provolatile = 's'
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_result(p.oid) like '%, repeating boolean, picture text, rhythm jsonb)'
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      from pg_proc p where p.oid = to_regprocedure('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)')), false)
    -- One list only: another with the same name would make the app's call ambiguous.
    and (select count(*) = 1 from pg_proc p where p.pronamespace = to_regnamespace('public') and p.proname = 'list_tasks') as ok
), needles(needle, times) as (
  values
    ($s$if zipmori_private.household_role(p_household_id) is null then$s$, 1),
    -- How often comes from the rule in force, and a chore without one does not repeat.
    ('left join public.task_rules r on r.task_id = o.task_id and r.cutoff is null', 1),
    ('r.id is not null as repeating,', 1),
    ($s$case when r.id is not null then jsonb_build_object('frequency', r.frequency, 'interval', r.interval_count,$s$, 1),
    ($s$'weekdays', to_jsonb(r.weekdays), 'day_of_month', r.day_of_month, 'end_date', r.end_date) end as rhythm$s$, 1),
    -- Only turns nobody started, of a chore that repeats, still ahead; the first of them that was asked for.
    ($s$b.repeating and b.status = 'READY' and coalesce(b.due_date > today, false) as later$s$, 1),
    ('row_number() over (partition by m.task_id, m.later order by m.sort_date, m.sort_time, m.occurrence_id) as turn', 1),
    ('select t.* from turns t where not t.later or t.turn = 1', 1),
    -- Counted and paged as listed.
    ('(select count(*)::integer from shown)', 1),
    ('m.picture, m.rhythm', 1),
    ('    from shown m
    where p_after_id is null or (m.sort_date, m.sort_time, m.occurrence_id) > (p_after_due_date, p_after_due_time, p_after_id)', 1),
    -- The seven days of before are gone.
    ('not exists', 0)
), bodies as (
  select coalesce(bool_and(coalesce((length(p.prosrc) - length(replace(p.prosrc, n.needle, ''))) / length(n.needle) = n.times, false)), false) as ok
  from needles n left join pg_proc p on p.oid = to_regprocedure('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)')
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = 'd73dfa668d13b1e69c9bbeb051b46926' and octet_length(statements[1]) = 5462), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261229000200'
)
select
  (select ok from list)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s24i_catalog_ok,
  (select ok from list) as list_ok,
  (select ok from bodies) as bodies_ok,
  coalesce((select string_agg(n.needle, ' | ') from needles n left join pg_proc p on p.oid = to_regprocedure('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)')
    where coalesce((length(p.prosrc) - length(replace(p.prosrc, n.needle, ''))) / length(n.needle) <> n.times, true)), '') as failing_bodies,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
