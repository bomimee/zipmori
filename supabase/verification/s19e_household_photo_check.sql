-- S19-E: read-only catalog check for 20261214000100_household_photo.sql. No household, photo or user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying S05~S19-D and this migration.
-- Objects and privileges only: this does not prove the screen, an upload or a real session (docs/HOUSEHOLD_DB.md).
with photo_column as (
  -- The current photo stays inside its own household's folder whoever writes the row.
  select coalesce((select a.atttypid = 'text'::regtype and not a.attnotnull
      from pg_attribute a where a.attrelid = 'public.households'::regclass and a.attname = 'photo_path' and not a.attisdropped), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%split_part(photo_path, ''/''::text, 1) = (id)::text%'
      from pg_constraint c where c.conrelid = 'public.households'::regclass and c.conname = 'households_photo_path_check'), false) as ok
), photo_command as (
  -- A definer command for signed-in people only: not anon, not PUBLIC, not the service role.
  select coalesce((select p.prosecdef
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      and pg_get_function_result(p.oid) = 'text'
      and p.prosrc like '%household_role(p_household_id) is distinct from ''ADMIN''%'
      and p.prosrc like '%for update%' and p.prosrc like '%PHOTO_NOT_UPLOADED%'
    from pg_proc p where p.oid = to_regprocedure('public.set_household_photo(uuid,text)')), false) as ok
), photo_bucket as (
  -- COM002_GroupImage: private, 10MB, JPEG·PNG·WebP. The S03 policies decide who reads and writes the folder.
  select coalesce((select not b.public and b.file_size_limit = 10485760
      and b.allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']
      and cardinality(b.allowed_mime_types) = 3
    from storage.buckets b where b.id = 'household-photos'), false)
    and (select count(*) = 3 from pg_policies p where p.schemaname = 'storage' and p.tablename = 'objects'
      and p.policyname in ('read_household_photo', 'upload_household_photo', 'delete_household_photo')) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '8f36e53ce88a971c3c8a0a3d3c3fc52e' and octet_length(statements[1]) = 2845), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261214000100'
)
select
  (select ok from photo_column) and (select ok from photo_command) and (select ok from photo_bucket)
    and (select entries = 1 and matches_local from history) as s19e_catalog_ok,
  (select ok from photo_column) as photo_column_ok,
  (select ok from photo_command) as photo_command_ok,
  (select ok from photo_bucket) as photo_bucket_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
