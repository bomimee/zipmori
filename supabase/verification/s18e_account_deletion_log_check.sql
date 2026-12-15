-- S18-E: read-only catalog check for 20261215000100_account_deletion_log.sql. No account or log entry is read.
-- Run through Supabase SQL Editor or execute_sql after applying S18-D and this migration.
-- Objects and privileges only: this does not prove a restore or the account-purge prune (docs/ACCOUNT_DELETION.md).
with log_table as (
  -- The log: private, row security on, nobody reads it directly.
  select count(*) = 1 and bool_and(c.relrowsecurity)
      and bool_and(not has_table_privilege('anon', c.oid, 'SELECT') and not has_table_privilege('authenticated', c.oid, 'SELECT')
        and not has_table_privilege('service_role', c.oid, 'SELECT')) as ok
  from pg_class c where c.oid = to_regclass('zipmori_private.account_deletion_log')
), log_trigger as (
  -- Every request (insert) and every restore or purge (delete) of a waiting row is logged: AFTER, ROW, INSERT|DELETE.
  select count(*) = 1 as ok
  from pg_trigger g
  where g.tgrelid = to_regclass('zipmori_private.account_deletions') and g.tgname = 'account_deletions_log'
    and g.tgfoid = to_regprocedure('zipmori_private.log_account_deletion()') and g.tgenabled = 'O' and g.tgtype = 13
), commands as (
  select p.proname, p.prosecdef, p.prosrc,
    coalesce('search_path=""' = any(p.proconfig), false) as pinned,
    has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
    has_function_privilege('service_role', p.oid, 'EXECUTE') as service,
    exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_execute
  from pg_proc p
  where p.oid in (to_regprocedure('public.prune_account_deletion_log()'),
    to_regprocedure('zipmori_private.log_account_deletion()'), to_regprocedure('zipmori_private.leave_for_deletion(uuid)'),
    to_regprocedure('zipmori_private.rejoin_after_deletion(uuid)'),
    to_regprocedure('zipmori_private.reapply_account_deletion_log(jsonb)'))
), prune as (
  -- account-purge only, 35 days.
  select count(*) = 1 and bool_and(prosecdef and pinned and service and not signed_in and not anon and not public_execute
      and prosrc like '%interval ''35 days''%') as ok
  from commands where proname = 'prune_account_deletion_log'
), helpers as (
  -- After a restore, run as postgres; refused while account-purge is scheduled.
  select count(*) = 4 and bool_and(not prosecdef and pinned and not service and not signed_in and not anon and not public_execute)
      and bool_or(proname = 'reapply_account_deletion_log' and prosrc like '%ACCOUNT_PURGE_SCHEDULED%') as ok
  from commands where proname <> 'prune_account_deletion_log'
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '34bf9789923e85964d1a80317e4ee944' and octet_length(statements[1]) = 12024), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261215000100'
)
select
  (select ok from log_table) and (select ok from log_trigger) and (select ok from prune) and (select ok from helpers)
    and (select entries = 1 and matches_local from history) as s18e_catalog_ok,
  (select ok from log_table) as log_table_ok,
  (select ok from log_trigger) as log_trigger_ok,
  (select ok from prune) as prune_ok,
  (select ok from helpers) as helpers_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
