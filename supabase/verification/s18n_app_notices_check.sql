-- S18-N: read-only catalog check for 20261221000300_app_notices.sql. No notice or read row is read. Run through Supabase
-- SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges and command
-- bodies only: this does not prove that the app shows a notice (docs/APP_NOTICE_DB.md).
with tables(name) as (
  values ('zipmori_private.app_notices'), ('zipmori_private.app_notice_reads')
), table_checks as (
  -- Row security on, no policy, and no role reads or writes them directly: the two commands do.
  select t.name,
    coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass(t.name)), false)
      and not exists (select 1 from pg_policy p where p.polrelid = to_regclass(t.name))
      and not has_table_privilege('anon', t.name, 'SELECT,INSERT,UPDATE,DELETE')
      and not has_table_privilege('authenticated', t.name, 'SELECT,INSERT,UPDATE,DELETE')
      and not has_table_privilege('service_role', t.name, 'SELECT,INSERT,UPDATE,DELETE') as ok
  from tables t
), shape as (
  -- A title, a body, an https link and a period; a read goes with its notice and with its account.
  select coalesce((select string_agg(c.conname, ',' order by c.conname) from pg_constraint c
      where c.conrelid = to_regclass('zipmori_private.app_notices') and c.contype = 'c'), '')
      = 'app_notices_body_check,app_notices_link_check,app_notices_period_check,app_notices_title_check'
    and coalesce((select pg_get_constraintdef(c.oid) like '%https://%' from pg_constraint c
      where c.conname = 'app_notices_link_check' and c.conrelid = to_regclass('zipmori_private.app_notices')), false)
    and coalesce((select string_agg(a.attname::text || ':' || c.confdeltype::text, ',' order by a.attname)
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.conrelid = to_regclass('zipmori_private.app_notice_reads') and c.contype = 'f'), '') = 'notice_id:c,user_id:c'
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.tablename = 'app_notice_reads'
      and i.indexname = 'app_notice_reads_user') as ok
), commands(signature) as (
  values ('public.get_my_app_notices()'), ('public.read_app_notice(uuid)')
), command_checks as (
  -- Signed-in accounts only, as DEFINER with a pinned path; each reads or writes only the caller's own reads.
  select c.signature,
    coalesce(p.oid is not null
      and p.prosecdef
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_result(p.oid) = 'jsonb'
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      and p.prosrc like '%me uuid := auth.uid();%'
      and p.prosrc like '%if me is null then raise exception using errcode = ''42501''%', false) as ok
  from commands c left join pg_proc p on p.oid = to_regprocedure(c.signature)
), bodies as (
  select coalesce((select p.prosrc like '%n.starts_at <= now() and (n.ends_at is null or n.ends_at > now())%'
      and p.prosrc like '%r.notice_id = n.id and r.user_id = me%'
      from pg_proc p where p.oid = to_regprocedure('public.get_my_app_notices()')), false)
    and coalesce((select p.prosrc like '%n.id = p_notice_id and n.starts_at <= now()%'
      and p.prosrc like '%values (p_notice_id, me) on conflict do nothing%'
      from pg_proc p where p.oid = to_regprocedure('public.read_app_notice(uuid)')), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '980390e98d3cc6cef0db46a37f65f0a6' and octet_length(statements[1]) = 3980), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261221000300'
)
select
  coalesce((select bool_and(ok) from table_checks), false)
    and (select ok from shape)
    and coalesce((select bool_and(ok) from command_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s18n_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from table_checks) as tables_ok,
  (select ok from shape) as shape_ok,
  (select count(*) filter (where ok) || '/' || count(*) from command_checks) as commands_ok,
  coalesce((select string_agg(signature, ', ') from command_checks where not ok), '') as failing_commands,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
