-- S07-C: read-only catalog check for 20261211000300_photos.sql. No user data or files are read.
-- Run through Supabase SQL Editor or execute_sql after applying the migration.
-- Objects and privileges only: this does not prove Storage API uploads, JWT/PostgREST behaviour
-- or the clean-up Edge Function (see docs/ITEM_DB.md).
with expected_functions(signature, security_definer, authenticated_execute, service_execute) as (
  values
    ('public.begin_photo_upload(uuid,uuid,text,uuid,text)', true, true, null::boolean),
    ('public.complete_photo_upload(uuid,uuid,uuid)', true, true, null),
    ('public.delete_photo(uuid,uuid,uuid)', true, true, null),
    ('public.list_photos(uuid,text,uuid)', false, true, null),
    ('public.photo_cleanup_candidates(integer)', true, false, true),
    ('public.mark_photo_objects_purged(text[])', true, false, true),
    ('zipmori_private.photo_object_access(text,text)', true, true, null),
    ('zipmori_private.retire_target_photos()', true, false, null),
    ('zipmori_private.check_photo_target(uuid,text,uuid)', false, false, null)
), function_checks as (
  select e.signature,
    p.oid is not null
      and p.prosecdef = e.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.authenticated_execute
      and (e.service_execute is null or has_function_privilege('service_role', p.oid, 'EXECUTE') = e.service_execute)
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
        where schemaname = 'public' and tablename = 'photos') = array['read_household_photos']
      and (select count(*) from pg_constraint where conrelid = c.oid
        and conname in ('photos_one_target', 'photos_item_same_household', 'photos_location_same_household')) = 3
      as ok
  from (select to_regclass('public.photos') as oid) r left join pg_class c on c.oid = r.oid
), bucket_check as (
  select count(*) = 1 as ok from storage.buckets b
  where b.id = 'item-photos' and not b.public and b.file_size_limit = 10485760
    and b.allowed_mime_types::text[] @> array['image/jpeg', 'image/png', 'image/webp']
    and b.allowed_mime_types::text[] <@ array['image/jpeg', 'image/png', 'image/webp']
), storage_policy_check as (
  select count(*) = 3 as ok from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and roles = array['authenticated']::name[]
    and (policyname, cmd) in (('read_item_photo', 'SELECT'), ('upload_item_photo', 'INSERT'), ('remove_item_photo', 'DELETE'))
), trigger_check as (
  select count(*) = 2 as ok from pg_trigger t
  where not t.tgisinternal
    and ((t.tgname = 'retire_item_photos' and t.tgrelid = to_regclass('public.items'))
      or (t.tgname = 'retire_location_photos' and t.tgrelid = to_regclass('public.locations')))
    and t.tgfoid = to_regprocedure('zipmori_private.retire_target_photos()')
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '009d48846af12792dc545fb2b372c084' and octet_length(statements[1]) = 15133), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211000300'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from table_check) is true
    and (select ok from bucket_check)
    and (select ok from storage_policy_check)
    and (select ok from trigger_check)
    and (select entries = 1 and matches_local from history) as s07c_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where ok is not true), '') as failing_functions,
  coalesce((select ok from table_check), false) as table_ok,
  (select ok from bucket_check) as bucket_ok,
  (select ok from storage_policy_check) as storage_policies_ok,
  (select ok from trigger_check) as triggers_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
