-- S18-K: read-only catalog check for 20261218000200_profile_photo_source.sql. No profile, photo or user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying the migrations before it and this one.
-- Objects, privileges and command bodies only: this does not prove the screen, a real social picture or a session.
with expected_functions(signature, result) as (
  values
    -- The new command, for signed-in people only: not anon, not PUBLIC, and not the service role.
    ('public.set_social_profile_photo(text,text)', 'text'),
    -- Replaced in place: the same signature and privileges as migrations 19 and 29 gave it.
    ('public.set_profile_photo(text)', 'text')
), function_checks as (
  select e.signature,
    coalesce(p.oid is not null
      and p.prosecdef
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      and pg_get_function_result(p.oid) = e.result, false) as ok
  from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
), commands as (
  -- An album or camera photo is 'upload' and none clears it; a social picture keeps its login, of the three known,
  -- and is shown at once; both check the file's folder and that it was uploaded.
  select coalesce((select p.prosrc like '%photo_source = case when p_object_name is null then null else ''upload'' end%'
      and p.prosrc like '%face = case when p_object_name is null then ''avatar'' else ''photo'' end%'
      from pg_proc p where p.oid = to_regprocedure('public.set_profile_photo(text)')), false)
    and coalesce((select p.prosrc like '%p_provider not in (''google'', ''kakao'', ''naver'')%'
      and p.prosrc like '%face = ''photo'', photo_source = p_provider%'
      and p.prosrc like '%profile_photo_owner(p_object_name) is distinct from me%'
      and p.prosrc like '%PHOTO_NOT_UPLOADED%' and p.prosrc like '%where p.user_id = me%'
      from pg_proc p where p.oid = to_regprocedure('public.set_social_profile_photo(text,text)')), false) as ok
), source_column as (
  select coalesce((select a.atttypid = 'text'::regtype and not a.attnotnull
      from pg_attribute a where a.attrelid = 'public.profiles'::regclass and a.attname = 'photo_source' and not a.attisdropped), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%avatar_path IS NOT NULL%'
      and pg_get_constraintdef(c.oid) like '%''upload''%''google''%''kakao''%''naver''%'
      from pg_constraint c where c.conrelid = 'public.profiles'::regclass and c.conname = 'profiles_photo_source_check'), false)
    -- Writes still go through the commands only.
    and not has_any_column_privilege('authenticated', 'public.profiles'::regclass, 'INSERT,UPDATE') as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'b93c5530e38a2a255afbe4637065fc64' and octet_length(statements[1]) = 3621), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261218000200'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from commands) and (select ok from source_column)
    and (select entries = 1 and matches_local from history) as s18k_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from commands) as commands_ok,
  (select ok from source_column) as source_column_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
