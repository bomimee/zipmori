-- S06: read-only catalog check for 20261211000100_locations.sql. No user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying the migration.
-- Objects and privileges only: this does not prove JWT/PostgREST or concurrent-session behaviour.
with expected_functions(signature, security_definer, authenticated_execute) as (
  values
    ('public.create_location(uuid,uuid,uuid,text,text,text)', true, true),
    ('public.update_location(uuid,uuid,uuid,integer,uuid,text,text,text)', true, true),
    ('public.delete_location(uuid,uuid,uuid,integer)', true, true),
    ('public.list_locations(uuid,uuid,text,text,uuid,integer)', false, true),
    ('public.get_location(uuid,uuid)', false, true),
    ('zipmori_private.normalize_text(text)', false, true),
    ('zipmori_private.location_path(uuid)', false, true),
    ('zipmori_private.lock_location_household(uuid)', false, false),
    ('zipmori_private.check_location_fields(uuid,text,text,text)', false, false),
    ('zipmori_private.check_location_parent(uuid,uuid,uuid)', false, false)
), function_checks as (
  select e.signature,
    p.oid is not null
      and p.prosecdef = e.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.authenticated_execute
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE') as ok
  from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
), table_check as (
  select c.oid is not null
      and c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and (select array_agg(policyname::text order by policyname) from pg_policies
        where schemaname = 'public' and tablename = 'locations') = array['read_household_locations']
      and (select count(*) from pg_constraint where conrelid = c.oid
        and conname in ('locations_household_scope', 'locations_parent_same_household', 'locations_not_own_parent')) = 3
      as ok
  from (select to_regclass('public.locations') as oid) r left join pg_class c on c.oid = r.oid
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '6afba1c687798ff1238dc42a32aa6f2f' and octet_length(statements[1]) = 15589), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211000100'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select ok from table_check), false)
    and (select entries = 1 and matches_local from history) as s06_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  coalesce((select ok from table_check), false) as table_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
