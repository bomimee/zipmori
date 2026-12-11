-- S18-A: read-only catalog check for 20261211001500_profiles.sql. No user data, profile or photo is read.
-- Run through Supabase SQL Editor or execute_sql after applying this migration.
-- Objects and privileges only: this does not prove photo uploads, signed links or a real session (docs/PROFILE_DB.md).
with expected_functions(signature, security_definer, signed_in) as (
  values
    -- Commands for signed-in people only: not anon, not PUBLIC, and not the worker's service role.
    ('public.get_my_profile()', true, true),
    ('public.update_my_profile(text)', true, true),
    ('public.set_profile_photo(text)', true, true),
    ('public.list_member_profiles(uuid)', true, true),
    ('public.leave_household(uuid,uuid)', true, true),
    -- Storage policies call these two as the signed-in user; the rest stay internal.
    ('zipmori_private.profile_photo_owner(text)', false, true),
    ('zipmori_private.profile_photo_readable(text)', true, true),
    ('zipmori_private.shares_household(uuid)', true, false),
    ('zipmori_private.sign_up_name(jsonb)', false, false),
    ('zipmori_private.create_profile()', true, false)
), function_checks as (
  select e.signature,
    coalesce(p.oid is not null
      and p.prosecdef = e.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.signed_in
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and (e.signature like 'zipmori_private.%' or not has_function_privilege('service_role', p.oid, 'EXECUTE'))
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
), profiles as (
  -- Read your own row; every write goes through the commands, which validate it.
  select coalesce((select c.relrowsecurity
      and has_table_privilege('authenticated', c.oid, 'SELECT')
      and not has_any_column_privilege('authenticated', c.oid, 'INSERT,UPDATE')
      and not has_table_privilege('authenticated', c.oid, 'DELETE,TRUNCATE')
      and not has_any_column_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE')
      and exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.conname = 'profiles_display_name_check'
        and pg_get_constraintdef(k.oid) like '%btrim(display_name)%' and pg_get_constraintdef(k.oid) like '%30%')
      and exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.conname = 'profiles_avatar_path_check'
        and pg_get_constraintdef(k.oid) like '%split_part(avatar_path%')
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'updated_at' and a.attnotnull and not a.attisdropped)
    from pg_class c where c.oid = to_regclass('public.profiles')), false) as ok
), photos as (
  -- Private, 10MB, JPG·PNG·WEBP; read the current photo of the people you share a household with, write your own folder.
  select coalesce((select not b.public and b.file_size_limit = 10485760
      and b.allowed_mime_types::text[] = array['image/jpeg', 'image/png', 'image/webp']
    from storage.buckets b where b.id = 'profile-photos'), false)
    and (select count(*) = 3
        and bool_and(p.roles = array['authenticated']::name[])
        and bool_or(p.policyname = 'read_profile_photo' and p.cmd = 'SELECT' and p.qual like '%profile_photo_readable%')
        and bool_or(p.policyname = 'upload_profile_photo' and p.cmd = 'INSERT' and p.with_check like '%profile_photo_owner%auth.uid()%')
        and bool_or(p.policyname = 'remove_profile_photo' and p.cmd = 'DELETE' and p.qual like '%profile_photo_owner%auth.uid()%')
      from pg_policies p where p.schemaname = 'storage' and p.tablename = 'objects' and coalesce(p.qual, '') || coalesce(p.with_check, '') like '%profile-photos%') as ok
), leaving as (
  select coalesce((select pg_get_constraintdef(k.oid) like '%MEMBER_LEFT%' from pg_constraint k
    where k.conrelid = to_regclass('public.household_activity') and k.conname = 'household_activity_kind_check'), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '4a0b54b92076d1d272d27134d0d9ed06' and octet_length(statements[1]) = 11228), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261211001500'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from profiles) and (select ok from photos) and (select ok from leaving)
    and (select entries = 1 and matches_local from history) as s18_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from profiles) as profiles_ok,
  (select ok from photos) as photos_ok,
  (select ok from leaving) as leaving_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
