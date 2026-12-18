-- S18-J: read-only catalog check for 20261218000100_profile_face.sql. No profile, photo or user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying the migrations before it and this one.
-- Objects, privileges and command bodies only: this does not prove the screen, signed links or a real session.
with expected_functions(signature, security_definer, signed_in, result) as (
  values
    -- The new command, for signed-in people only: not anon, not PUBLIC, and not the service role.
    ('public.set_my_face(text)', true, true, 'text'),
    -- Replaced in place: the same signatures and privileges as migration 19 gave them.
    ('public.set_profile_photo(text)', true, true, 'text'),
    ('public.list_member_profiles(uuid)', true, true, 'TABLE(user_id uuid, display_name text, avatar_path text)'),
    ('zipmori_private.profile_photo_readable(text)', true, true, 'boolean')
), function_checks as (
  select e.signature,
    coalesce(p.oid is not null
      and p.prosecdef = e.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.signed_in
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and (e.signature like 'zipmori_private.%' or not has_function_privilege('service_role', p.oid, 'EXECUTE'))
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      and pg_get_function_result(p.oid) = e.result, false) as ok
  from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
), commands as (
  -- Your own row; the photo face needs a photo; a new photo shows it; others get the photo only while it is shown.
  select coalesce((select p.prosrc like '%where p.user_id = me%' and p.prosrc like '%PHOTO_REQUIRED%' and p.prosrc like '%VALIDATION_ERROR%'
      from pg_proc p where p.oid = to_regprocedure('public.set_my_face(text)')), false)
    and coalesce((select p.prosrc like '%face = case when p_object_name is null then ''avatar'' else ''photo'' end%'
      from pg_proc p where p.oid = to_regprocedure('public.set_profile_photo(text)')), false)
    and coalesce((select p.prosrc like '%case when p.face = ''photo'' then p.avatar_path end%' and p.prosrc like '%household_role(p_household_id) is null%'
      from pg_proc p where p.oid = to_regprocedure('public.list_member_profiles(uuid)')), false)
    and coalesce((select p.prosrc like '%p.face = ''photo''%' and p.prosrc like '%shares_household(p.user_id)%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.profile_photo_readable(text)')), false) as ok
), face_column as (
  select coalesce((select a.atttypid = 'text'::regtype and a.attnotnull
      and pg_get_expr(d.adbin, d.adrelid) like '%''avatar''%'
      from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where a.attrelid = 'public.profiles'::regclass and a.attname = 'face' and not a.attisdropped), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%''avatar''%''photo''%' and pg_get_constraintdef(c.oid) like '%avatar_path IS NOT NULL%'
      from pg_constraint c where c.conrelid = 'public.profiles'::regclass and c.conname = 'profiles_face_check'), false)
    -- Writes still go through the commands only.
    and not has_any_column_privilege('authenticated', 'public.profiles'::regclass, 'INSERT,UPDATE') as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '0161eedb5d72555eef5e85a1de0bbfca' and octet_length(statements[1]) = 4309), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261218000100'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from commands) and (select ok from face_column)
    and (select entries = 1 and matches_local from history) as s18j_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from commands) as commands_ok,
  (select ok from face_column) as face_column_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
