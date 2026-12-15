-- S18-D: read-only catalog check for 20261214000200_account_deletion.sql. No account, household or file is read.
-- Run through Supabase SQL Editor or execute_sql after applying S05~S19-E and this migration.
-- Objects and privileges only: this does not prove a withdrawal, a restore, the account-purge function or its
-- schedule (docs/ACCOUNT_DELETION.md).
with deletion_tables as (
  -- The waiting list and the households each request left: private, row security on, nobody reads them directly.
  select count(*) = 2 and bool_and(c.relrowsecurity)
      and bool_and(not has_table_privilege('anon', c.oid, 'SELECT') and not has_table_privilege('authenticated', c.oid, 'SELECT')
        and not has_table_privilege('service_role', c.oid, 'SELECT')) as ok
  from pg_class c where c.oid in (to_regclass('zipmori_private.account_deletions'), to_regclass('zipmori_private.account_deletion_households'))
), commands as (
  select p.oid, p.proname, p.prosecdef, p.prosrc,
    coalesce('search_path=""' = any(p.proconfig), false) as pinned,
    has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
    has_function_privilege('service_role', p.oid, 'EXECUTE') as service,
    exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_execute
  from pg_proc p
  where p.oid in (to_regprocedure('public.request_account_deletion(uuid)'), to_regprocedure('public.get_account_deletion()'),
    to_regprocedure('public.cancel_account_deletion(uuid)'), to_regprocedure('public.due_account_deletions(integer)'),
    to_regprocedure('public.purge_account_data(uuid)'), to_regprocedure('public.finish_account_deletion(uuid)'),
    to_regprocedure('zipmori_private.signed_in_within(integer)'), to_regprocedure('zipmori_private.lock_account_deletion(uuid)'),
    to_regprocedure('zipmori_private.purge_rows(regclass,text,integer)'), to_regprocedure('zipmori_private.purge_household(uuid)'),
    to_regprocedure('zipmori_private.forget_account_ids(uuid)'), to_regprocedure('zipmori_private.release_member_references(uuid)'))
), user_commands as (
  -- SET003_BTN_Withdraw and the restore: definer commands for signed-in people only, 10-minute sign-in, 30 days.
  select count(*) = 3 and bool_and(prosecdef and pinned and signed_in and not anon and not service and not public_execute)
    and bool_or(proname = 'request_account_deletion' and prosrc like '%signed_in_within(600)%' and prosrc like '%REAUTH_REQUIRED%'
      and prosrc like '%TRANSFER_ADMIN_FIRST%' and prosrc like '%interval ''30 days''%')
    and bool_or(proname = 'cancel_account_deletion' and prosrc like '%DELETION_IN_PROGRESS%' and prosrc like '%max_members%') as ok
  from commands where proname in ('request_account_deletion', 'get_account_deletion', 'cancel_account_deletion')
), purge_commands as (
  -- account-purge: the service role only, never people.
  select count(*) = 3 and bool_and(prosecdef and pinned and service and not signed_in and not anon and not public_execute)
    and bool_or(proname = 'finish_account_deletion' and prosrc like '%USER_NOT_DELETED%') as ok
  from commands where proname in ('due_account_deletions', 'purge_account_data', 'finish_account_deletion')
), helpers as (
  select count(*) = 6 and bool_and(pinned and not signed_in and not anon and not service and not public_execute) as ok
  from commands where proname in ('signed_in_within', 'lock_account_deletion', 'purge_rows', 'purge_household',
    'forget_account_ids', 'release_member_references')
), jwt as (
  -- The sign-in times come from Supabase's auth.jwt().
  select to_regprocedure('auth.jwt()') is not null as ok
), storage_owner as (
  -- Older Storage versions keep storage.objects.owner as a foreign key to auth.users that blocks deleting the user.
  -- The purge clears it, so its owner must be able to update every row there (row security included).
  select exists (select 1 from pg_constraint c where c.conrelid = 'storage.objects'::regclass and c.contype = 'f'
        and c.confrelid = 'auth.users'::regclass) as fk_present,
    (select p.proowner from pg_proc p where p.oid = to_regprocedure('public.purge_account_data(uuid)')) as purger
), storage_owner_ok as (
  select not fk_present or (purger is not null and has_table_privilege(purger, 'storage.objects', 'UPDATE')
      and ((select r.rolsuper or r.rolbypassrls from pg_roles r where r.oid = purger)
        or (select c.relowner from pg_class c where c.oid = 'storage.objects'::regclass) = purger)) as ok
  from storage_owner
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '834047f7875b05bd4b478843be28a2e6' and octet_length(statements[1]) = 23895), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261214000200'
)
select
  (select ok from deletion_tables) and (select ok from user_commands) and (select ok from purge_commands)
    and (select ok from helpers) and (select ok from jwt) and (select ok from storage_owner_ok)
    and (select entries = 1 and matches_local from history) as s18d_catalog_ok,
  (select ok from deletion_tables) as deletion_tables_ok,
  (select ok from user_commands) as user_commands_ok,
  (select ok from purge_commands) as purge_commands_ok,
  (select ok from helpers) as helpers_ok,
  (select ok from jwt) as auth_jwt_ok,
  (select fk_present from storage_owner) as storage_owner_fk_present,
  (select ok from storage_owner_ok) as storage_owner_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
