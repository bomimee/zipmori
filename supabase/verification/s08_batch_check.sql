-- S08: read-only catalog check for 20261211000400_item_batches.sql. No user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying the S07 migrations and this one.
-- Objects and privileges only: this does not prove JWT/PostgREST or concurrent-session behaviour.
with fn as (
  select p.oid, p.prosecdef, p.proconfig, p.proacl, p.proowner
  from pg_proc p where p.oid = to_regprocedure('public.create_items_in_box(uuid,uuid,uuid,text[],text)')
), function_check as (
  select count(*) = 1 and coalesce(bool_and(
      fn.prosecdef
      and 'search_path=""' = any(fn.proconfig)
      and has_function_privilege('authenticated', fn.oid, 'EXECUTE')
      and not has_function_privilege('anon', fn.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')), false) as ok
  from fn
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'd311b83889a7236569a2d5704113f6ec' and octet_length(statements[1]) = 3280), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211000400'
)
select
  (select ok from function_check) and (select entries = 1 and matches_local from history) as s08_catalog_ok,
  (select ok from function_check) as function_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
