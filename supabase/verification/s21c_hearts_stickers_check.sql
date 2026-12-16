-- S21-C: read-only catalog check for 20261216000300_hearts_stickers.sql. No household, heart or user data is read:
-- only the fixed sticker catalog and the database objects.
-- Run through Supabase SQL Editor or execute_sql after applying the migrations before it and this one.
-- Objects, privileges and triggers only: this does not prove the screen or a real session.
with expected_functions(signature, security_definer, signed_in, result) as (
  values
    -- The only way in for the app: signed-in people, not anon, not PUBLIC, and not the service role.
    ('public.get_sticker_book(uuid)', true, true, 'jsonb'),
    -- Run by the triggers as the owner; nobody calls them.
    ('zipmori_private.award_hearts(uuid,text,uuid,integer)', true, false, 'integer'),
    ('zipmori_private.task_hearts()', true, false, 'trigger'),
    ('zipmori_private.replacement_hearts()', true, false, 'trigger'),
    ('zipmori_private.renewal_hearts()', true, false, 'trigger'),
    ('zipmori_private.daily_heart_limit()', false, false, 'integer')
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
  -- Members of the household only; one award per piece of work within the day's limit; a reopened task gives it back.
  select coalesce((select p.prosrc like '%household_role(p_household_id) is null%' and p.prosrc like '%NOT_MEMBER%'
      from pg_proc p where p.oid = to_regprocedure('public.get_sticker_book(uuid)')), false)
    and coalesce((select p.prosrc like '%for update%' and p.prosrc like '%daily_heart_limit()%' and p.prosrc like '%on conflict do nothing%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.award_hearts(uuid,text,uuid,integer)')), false)
    and coalesce((select p.prosrc like '%''TASK'', new.id, 1%' and p.prosrc like '%delete from zipmori_private.heart_awards%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.task_hearts()')), false)
    and coalesce((select p.prosrc like '%''CONSUMABLE'', new.id, 2%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.replacement_hearts()')), false)
    and coalesce((select p.prosrc like '%''DEADLINE'', new.id, 2%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.renewal_hearts()')), false)
    and coalesce(zipmori_private.daily_heart_limit() = 10, false) as ok
), trigger_checks as (
  select t.name,
    exists (select 1 from pg_trigger g
      where g.tgrelid = to_regclass(t.relation) and g.tgname = t.name and g.tgenabled = 'O' and not g.tgisinternal
        and g.tgfoid = to_regprocedure(t.handler)) as ok
  from (values
    ('task_hearts', 'public.task_occurrences', 'zipmori_private.task_hearts()'),
    ('replacement_hearts', 'public.consumable_replacements', 'zipmori_private.replacement_hearts()'),
    ('renewal_hearts', 'public.deadline_renewals', 'zipmori_private.renewal_hearts()')
  ) t(name, relation, handler)
), private_tables as (
  -- Reached through the functions only.
  select t.name,
    coalesce(to_regclass(t.name) is not null
      and not has_table_privilege('anon', to_regclass(t.name), 'SELECT,INSERT,UPDATE,DELETE')
      and not has_table_privilege('authenticated', to_regclass(t.name), 'SELECT,INSERT,UPDATE,DELETE')
      and not has_table_privilege('service_role', to_regclass(t.name), 'SELECT,INSERT,UPDATE,DELETE'), false) as ok
  from (values ('zipmori_private.stickers'), ('zipmori_private.heart_awards'), ('zipmori_private.household_stickers')) t(name)
), ledger as (
  -- One award per household, kind and source, of 0 to 2 hearts; nothing about who earned it.
  select coalesce((select pg_get_constraintdef(c.oid) = 'PRIMARY KEY (household_id, source_type, source_id)'
      from pg_constraint c where c.conrelid = to_regclass('zipmori_private.heart_awards') and c.contype = 'p'), false)
    and coalesce((select string_agg(a.attname, ',' order by a.attnum) from pg_attribute a
      where a.attrelid = to_regclass('zipmori_private.heart_awards') and a.attnum > 0 and not a.attisdropped)
      = 'household_id,source_type,source_id,hearts,earned_on,created_at', false)
    and exists (select 1 from pg_constraint c where c.conrelid = to_regclass('zipmori_private.heart_awards') and c.contype = 'c'
      and pg_get_constraintdef(c.oid) like '%hearts >= 0%hearts <= 2%') as ok
), catalog as (
  -- The app's stickers (src/features/stickers/stickerCatalog.ts) and the hearts each needs.
  select coalesce((select string_agg(s.id || ':' || s.hearts_needed, ',' order by s.hearts_needed, s.id) from zipmori_private.stickers s)
    = 'plant:0,frame:5,lamp:10,sofa:20,bookshelf:30,cat:40,drawer:50,rug:60,clock:80,table:100,fireplace:120,tree:150', false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '2d85b3bb6997f54a83c02bd02bdab054' and octet_length(statements[1]) = 7458), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261216000300'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from commands)
    and coalesce((select bool_and(ok) from trigger_checks), false)
    and coalesce((select bool_and(ok) from private_tables), false)
    and (select ok from ledger) and (select ok from catalog)
    and (select entries = 1 and matches_local from history) as s21c_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from commands) as commands_ok,
  coalesce((select string_agg(name, ', ') from trigger_checks where not ok), '') as failing_triggers,
  coalesce((select string_agg(name, ', ') from private_tables where not ok), '') as failing_tables,
  (select ok from ledger) as ledger_ok,
  (select ok from catalog) as catalog_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
