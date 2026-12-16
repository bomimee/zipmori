-- S21-B: read-only catalog check for 20261216000200_member_avatars.sql. No profile, avatar or user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying the migrations before it and this one.
-- Objects, privileges and the validator on fixed samples only: this does not prove the screen or a real session.
with expected_functions(signature, security_definer, signed_in, result) as (
  values
    -- Commands for signed-in people only: not anon, not PUBLIC, and not the service role.
    ('public.set_my_avatar(jsonb)', true, true, 'jsonb'),
    ('public.list_member_avatars(uuid)', true, true, 'TABLE(user_id uuid, avatar_style jsonb)'),
    -- The validator runs inside the profile constraint and the command, as the owner.
    ('zipmori_private.valid_avatar_style(jsonb)', false, false, 'boolean')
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
  -- Your own row only; members of the household you are in, and nobody else.
  select coalesce((select p.prosrc like '%where p.user_id = auth.uid()%' and p.prosrc like '%VALIDATION_ERROR%'
      from pg_proc p where p.oid = to_regprocedure('public.set_my_avatar(jsonb)')), false)
    and coalesce((select p.prosrc like '%household_role(p_household_id) is null%' and p.prosrc like '%m.removed_at is null%'
      from pg_proc p where p.oid = to_regprocedure('public.list_member_avatars(uuid)')), false) as ok
), avatar_column as (
  select coalesce((select a.atttypid = 'jsonb'::regtype and not a.attnotnull
      from pg_attribute a where a.attrelid = 'public.profiles'::regclass and a.attname = 'avatar_style' and not a.attisdropped), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%valid_avatar_style(avatar_style)%'
      from pg_constraint c where c.conrelid = 'public.profiles'::regclass and c.conname = 'profiles_avatar_style_check'), false)
    -- Writes still go through the commands only.
    and not has_any_column_privilege('authenticated', 'public.profiles'::regclass, 'INSERT,UPDATE') as ok
), validator as (
  -- One full choice passes; a missing, extra, unknown or non-text part fails.
  select coalesce(zipmori_private.valid_avatar_style(
        '{"hair": "bun", "hair_color": "chestnut", "skin": "fair", "outfit": "sage", "accessory": "ribbon"}')
      and not zipmori_private.valid_avatar_style('{"hair": "bun", "hair_color": "chestnut", "skin": "fair", "outfit": "sage"}')
      and not zipmori_private.valid_avatar_style(
        '{"hair": "bun", "hair_color": "chestnut", "skin": "fair", "outfit": "sage", "accessory": "ribbon", "hat": "cap"}')
      and not zipmori_private.valid_avatar_style(
        '{"hair": "mohawk", "hair_color": "chestnut", "skin": "fair", "outfit": "sage", "accessory": "ribbon"}')
      and not zipmori_private.valid_avatar_style(
        '{"hair": ["bun"], "hair_color": "chestnut", "skin": "fair", "outfit": "sage", "accessory": "ribbon"}')
      and not zipmori_private.valid_avatar_style('"bun"'), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '70129f9924dd97e52e553658d64faa6c' and octet_length(statements[1]) = 3344), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261216000200'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from commands) and (select ok from avatar_column) and (select ok from validator)
    and (select entries = 1 and matches_local from history) as s21b_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from commands) as commands_ok,
  (select ok from avatar_column) as avatar_column_ok,
  (select ok from validator) as validator_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
