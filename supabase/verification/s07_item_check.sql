-- S07: read-only catalog check for 20261211000200_items.sql. No user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying the migration.
-- Objects and privileges only: this does not prove JWT/PostgREST or concurrent-session behaviour.
with expected_functions(signature, security_definer, authenticated_execute) as (
  values
    ('public.create_item(uuid,uuid,uuid,text,text,integer,text,text,text,date,text[])', true, true),
    ('public.update_item(uuid,uuid,uuid,integer,uuid,text,text,integer,text,text,text,date,text[])', true, true),
    ('public.move_item(uuid,uuid,uuid,integer,uuid)', true, true),
    ('public.verify_item_location(uuid,uuid,uuid,uuid)', true, true),
    ('public.delete_item(uuid,uuid,uuid,integer)', true, true),
    ('public.delete_location(uuid,uuid,uuid,integer)', true, true),
    ('public.list_items(uuid,text,text,uuid,boolean,text,timestamptz,text,uuid,integer)', false, true),
    ('public.get_item(uuid,uuid)', false, true),
    ('public.list_locations(uuid,uuid,text,text,uuid,integer)', false, true),
    ('public.get_location(uuid,uuid)', false, true),
    ('zipmori_private.location_item_total(uuid)', false, true),
    ('zipmori_private.normalize_tags(text[])', false, false),
    ('zipmori_private.check_item_fields(uuid,text,text,integer,text,text,text,text[])', false, false),
    ('zipmori_private.check_item_location(uuid,uuid)', false, false)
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
), location_reads as (
  -- The recreated location reads expose the item counts the app expects.
  select count(*) = 2 as ok from pg_proc p
  where p.oid in (to_regprocedure('public.list_locations(uuid,uuid,text,text,uuid,integer)'), to_regprocedure('public.get_location(uuid,uuid)'))
    and p.proargnames @> array['item_count', 'total_item_count']
), table_check as (
  select c.oid is not null
      and c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      and (select array_agg(policyname::text order by policyname) from pg_policies
        where schemaname = 'public' and tablename = 'items') = array['read_household_items']
      and (select count(*) from pg_constraint where conrelid = c.oid
        and conname in ('items_household_scope', 'items_location_same_household')) = 2
      as ok
  from (select to_regclass('public.items') as oid) r left join pg_class c on c.oid = r.oid
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'f7e46f76ed8000d5ddf754287683efbf' and octet_length(statements[1]) = 28204), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211000200'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select ok from location_reads), false)
    and coalesce((select ok from table_check), false)
    and (select entries = 1 and matches_local from history) as s07_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  coalesce((select ok from location_reads), false) as location_reads_ok,
  coalesce((select ok from table_check), false) as table_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
