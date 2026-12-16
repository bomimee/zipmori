-- S21-D: read-only catalog check for 20261216000400_room_stickers.sql. No household, room or user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying the migrations before it and this one.
-- Objects, privileges and foreign keys only: this does not prove the screen or a real session.
with expected_functions(signature, security_definer, signed_in, result) as (
  values
    -- Commands for signed-in people only: not anon, not PUBLIC, and not the service role.
    ('public.place_sticker(uuid,uuid,text,integer,integer)', true, true, 'jsonb'),
    ('public.move_sticker(uuid,uuid,text,integer,integer,integer,boolean)', true, true, 'jsonb'),
    ('public.remove_sticker(uuid,uuid,text,integer)', true, true, 'jsonb'),
    ('public.list_room_stickers(uuid)', true, true,
      'TABLE(sticker_id text, x integer, y integer, flipped boolean, placed_by uuid, placed_at timestamp with time zone, updated_by uuid, updated_at timestamp with time zone, version integer)'),
    -- Used inside the commands as the owner.
    ('zipmori_private.sticker_unlocked(uuid,text)', true, false, 'boolean'),
    ('zipmori_private.room_sticker_receipt(zipmori_private.room_stickers)', false, false, 'jsonb')
), function_checks as (
  select e.signature,
    coalesce(p.oid is not null
      and p.prosecdef = e.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.signed_in
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      and pg_get_function_result(p.oid) = e.result, false) as ok
  from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
), commands as (
  -- Every change takes the household lock, replays a retry, and checks what the person saw; placing needs an unlocked
  -- sticker; reading needs an active member.
  select coalesce(bool_and(p.prosrc like '%lock_location_household(p_household_id)%' and p.prosrc like '%zipmori_private.replay(%'
      and p.prosrc like '%insert into zipmori_private.commands%'), false)
    and coalesce(bool_and(p.prosrc like '%STICKER_CHANGED%') filter (where p.proname in ('move_sticker', 'remove_sticker')), false)
    and coalesce(bool_and(p.prosrc like '%sticker_unlocked(p_household_id, p_sticker_id)%' and p.prosrc like '%ALREADY_PLACED%')
      filter (where p.proname = 'place_sticker'), false) as ok
  from pg_proc p
  where p.oid in (to_regprocedure('public.place_sticker(uuid,uuid,text,integer,integer)'),
    to_regprocedure('public.move_sticker(uuid,uuid,text,integer,integer,integer,boolean)'),
    to_regprocedure('public.remove_sticker(uuid,uuid,text,integer)'))
), reader as (
  select coalesce((select p.prosrc like '%household_role(p_household_id) is null%' and p.prosrc like '%NOT_MEMBER%'
    from pg_proc p where p.oid = to_regprocedure('public.list_room_stickers(uuid)')), false) as ok
), room_table as (
  -- Reached through the functions only; one place per sticker; positions in percent; people go with their account.
  select coalesce(to_regclass('zipmori_private.room_stickers') is not null
      and not has_table_privilege('anon', to_regclass('zipmori_private.room_stickers'), 'SELECT,INSERT,UPDATE,DELETE')
      and not has_table_privilege('authenticated', to_regclass('zipmori_private.room_stickers'), 'SELECT,INSERT,UPDATE,DELETE')
      and not has_table_privilege('service_role', to_regclass('zipmori_private.room_stickers'), 'SELECT,INSERT,UPDATE,DELETE'), false)
    and coalesce((select pg_get_constraintdef(c.oid) = 'PRIMARY KEY (household_id, sticker_id)'
      from pg_constraint c where c.conrelid = to_regclass('zipmori_private.room_stickers') and c.contype = 'p'), false)
    and (select count(*) = 2 from pg_constraint c where c.conrelid = to_regclass('zipmori_private.room_stickers') and c.contype = 'c'
      and (pg_get_constraintdef(c.oid) like '%x >= 0%x <= 100%' or pg_get_constraintdef(c.oid) like '%y >= 0%y <= 100%'))
    and (select count(*) = 2 from pg_constraint c where c.conrelid = to_regclass('zipmori_private.room_stickers') and c.contype = 'f'
      and c.confrelid = 'auth.users'::regclass and c.confdeltype = 'n') as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '89aacd39dc43e09087c95dc52bdd4f6b' and octet_length(statements[1]) = 9210), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261216000400'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from commands) and (select ok from reader) and (select ok from room_table)
    and (select entries = 1 and matches_local from history) as s21d_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from commands) as commands_ok,
  (select ok from reader) as reader_ok,
  (select ok from room_table) as room_table_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
