-- S23-E: read-only catalog check for 20261223000200_family_wish.sql. No wish and no heart is read. Run through
-- Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges and
-- command bodies only: this does not prove that a wish can be made with a real account (docs/WISH_DB.md).
with wish_table as (
  -- Row security on, no policy, and no role reads or writes it directly: the commands do.
  select coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.family_wishes')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.family_wishes'))
    and not has_table_privilege('anon', 'zipmori_private.family_wishes', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('authenticated', 'zipmori_private.family_wishes', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('service_role', 'zipmori_private.family_wishes', 'SELECT,INSERT,UPDATE,DELETE')
    -- It goes with the household; its writer's account going only empties who wrote it.
    and coalesce((select string_agg(c.conname || ':' || c.contype::text || case when c.contype = 'f' then c.confdeltype::text else '' end, ',' order by c.conname) from pg_constraint c
      where c.conrelid = to_regclass('zipmori_private.family_wishes')), '')
      = 'family_wishes_created_by_fkey:fn,family_wishes_granted_check:c,family_wishes_hearts_check:c,family_wishes_household_id_fkey:fc,family_wishes_pkey:p,family_wishes_title_check:c,family_wishes_version_check:c'
    -- What a wish may say and take: one trimmed line of 1 to 40 letters, 10 to 1000 hearts.
    and coalesce((select pg_get_constraintdef(c.oid) like '%(hearts_needed >= 10) AND (hearts_needed <= 1000)%'
      from pg_constraint c where c.conname = 'family_wishes_hearts_check' and c.conrelid = to_regclass('zipmori_private.family_wishes')), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%(title = btrim(title))%'
        and pg_get_constraintdef(c.oid) like '%(char_length(title) >= 1) AND (char_length(title) <= 40)%'
        and pg_get_constraintdef(c.oid) like '%(title !~ ''[[:cntrl:]]''%'
      from pg_constraint c where c.conname = 'family_wishes_title_check' and c.conrelid = to_regclass('zipmori_private.family_wishes')), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%(version >= 1)%'
      from pg_constraint c where c.conname = 'family_wishes_version_check' and c.conrelid = to_regclass('zipmori_private.family_wishes')), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%(granted_at IS NULL) OR (granted_at >= created_at)%'
      from pg_constraint c where c.conname = 'family_wishes_granted_check' and c.conrelid = to_regclass('zipmori_private.family_wishes')), false)
    -- One open wish per household.
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'family_wishes_one_open'
      and i.indexdef like 'CREATE UNIQUE INDEX%' and i.indexdef like '%(household_id) WHERE (granted_at IS NULL)')
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'family_wishes_granted'
      and i.indexdef like '%(household_id, granted_at DESC) WHERE (granted_at IS NOT NULL)')
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'family_wishes_by_writer'
      and i.indexdef like '%(created_by) WHERE (created_by IS NOT NULL)')
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'heart_awards_by_time'
      and i.indexdef like '%(household_id, created_at)%') as ok
), commands(signature, result, security_definer, app) as (
  values ('public.make_family_wish(uuid,uuid,text,integer)', 'jsonb', true, true),
    ('public.change_family_wish(uuid,uuid,uuid,integer,text,integer)', 'jsonb', true, true),
    ('public.remove_family_wish(uuid,uuid,uuid,integer)', 'jsonb', true, true),
    ('public.grant_family_wish(uuid,uuid,uuid,integer)', 'jsonb', true, true),
    ('public.get_family_wish(uuid)', 'jsonb', true, true),
    ('zipmori_private.hearts_since(uuid,timestamp with time zone)', 'integer', false, false),
    ('zipmori_private.open_family_wish(uuid,uuid,integer)', 'zipmori_private.family_wishes', false, false),
    ('zipmori_private.family_wish_receipt(zipmori_private.family_wishes)', 'jsonb', false, false),
    ('zipmori_private.family_wish_title(text)', 'text', false, false)
), command_checks as (
  -- The commands: signed-in accounts only, as DEFINER with a pinned path. Their helpers: nobody calls them directly.
  select c.signature,
    coalesce(p.oid is not null
      and p.prosecdef = c.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_result(p.oid) = c.result
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = c.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from commands c left join pg_proc p on p.oid = to_regprocedure(c.signature)
), bodies as (
  -- The rules of a wish: a member of the household, one open wish, as last seen, true only with its hearts.
  select coalesce((select p.prosrc like '%zipmori_private.command_actor(p_request_id)%'
      and p.prosrc like '%zipmori_private.lock_location_household(p_household_id)%'
      and p.prosrc like '%zipmori_private.replay(actor, ''make_family_wish'', p_request_id, payload)%'
      and p.prosrc like '%zipmori_private.family_wish_title(p_title)%'
      and p.prosrc like '%p_hearts_needed not between 10 and 1000%'
      and p.prosrc like '%on conflict do nothing%' and p.prosrc like '%WISH_EXISTS%'
      from pg_proc p where p.oid = to_regprocedure('public.make_family_wish(uuid,uuid,text,integer)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.lock_location_household(p_household_id)%'
      and p.prosrc like '%zipmori_private.replay(actor, ''change_family_wish'', p_request_id, payload)%'
      and p.prosrc like '%zipmori_private.open_family_wish(p_household_id, p_wish_id, p_expected_version)%'
      and p.prosrc like '%p_hearts_needed not between 10 and 1000%' and p.prosrc like '%version = w.version + 1%'
      from pg_proc p where p.oid = to_regprocedure('public.change_family_wish(uuid,uuid,uuid,integer,text,integer)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.lock_location_household(p_household_id)%'
      and p.prosrc like '%zipmori_private.replay(actor, ''remove_family_wish'', p_request_id, payload)%'
      and p.prosrc like '%zipmori_private.open_family_wish(p_household_id, p_wish_id, p_expected_version)%'
      from pg_proc p where p.oid = to_regprocedure('public.remove_family_wish(uuid,uuid,uuid,integer)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.lock_location_household(p_household_id)%'
      and p.prosrc like '%zipmori_private.replay(actor, ''grant_family_wish'', p_request_id, payload)%'
      and p.prosrc like '%zipmori_private.open_family_wish(p_household_id, p_wish_id, p_expected_version)%'
      and p.prosrc like '%zipmori_private.hearts_since(p_household_id, wish.created_at) < wish.hearts_needed%'
      and p.prosrc like '%NOT_REACHED%' and p.prosrc like '%granted_at = now(), version = w.version + 1%'
      from pg_proc p where p.oid = to_regprocedure('public.grant_family_wish(uuid,uuid,uuid,integer)')), false)
    and coalesce((select p.prosrc like '%where w.household_id = household and w.id = wish_id and w.granted_at is null;%'
      and p.prosrc like '%wish.version <> expected_version%' and p.prosrc like '%WISH_CHANGED%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.open_family_wish(uuid,uuid,integer)')), false)
    and coalesce((select p.prosrc like '%a.household_id = household and a.created_at >= since%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.hearts_since(uuid,timestamp with time zone)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.household_role(p_household_id) is null%'
      and p.prosrc like '%''daily_limit'', zipmori_private.daily_heart_limit()%'
      and p.prosrc like '%zipmori_private.hearts_since(w.household_id, w.created_at)%'
      and p.prosrc like '%m.user_id = w.created_by and m.removed_at is null%'
      and p.prosrc like '%w.household_id = p_household_id and w.granted_at is null%'
      and p.prosrc like '%order by w.granted_at desc, w.id limit 20%'
      from pg_proc p where p.oid = to_regprocedure('public.get_family_wish(uuid)')), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'cd94bfbeb3cb91cb3b3d669aa105566f' and octet_length(statements[1]) = 12963), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261223000200'
)
select
  (select ok from wish_table)
    and coalesce((select bool_and(ok) from command_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s23e_catalog_ok,
  (select ok from wish_table) as wish_table_ok,
  (select count(*) filter (where ok) || '/' || count(*) from command_checks) as commands_ok,
  coalesce((select string_agg(signature, ', ') from command_checks where not ok), '') as failing_commands,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
