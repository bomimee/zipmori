-- S18-L-C: read-only catalog check for 20261221000200_unconsented_child_cleanup.sql. No profile, account or log row is
-- read. Run through Supabase SQL Editor or execute_sql after applying the migrations before it and this one.
-- Objects, privileges and command bodies only: this does not prove a real deletion, the account-purge run or its
-- schedule (docs/ACCOUNT_DELETION.md).
with helpers(signature) as (
  values
    ('zipmori_private.guardian_consent_wait()'),
    ('zipmori_private.schedule_unconsented_deletions()'),
    ('zipmori_private.age_answer(uuid)')
), helper_checks as (
  -- Called by the commands only: no role, not even the service role, calls them directly.
  select h.signature,
    coalesce(p.oid is not null
      and not p.prosecdef
      and coalesce('search_path=""' = any(p.proconfig), false)
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from helpers h left join pg_proc p on p.oid = to_regprocedure(h.signature)
), commands as (
  -- account-purge's list hands the children over first and still returns only what is due; it stays the service
  -- role's. The answer shows the deadline and stays its owner's.
  select coalesce((select p.prosecdef and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      and pg_get_function_result(p.oid) = 'TABLE(user_id uuid)'
      and p.prosrc like '%perform zipmori_private.schedule_unconsented_deletions();%'
      and p.prosrc like '%where d.purge_after <= now()%'
      from pg_proc p where p.oid = to_regprocedure('public.due_account_deletions(integer)')), false)
    and coalesce((select p.prosecdef and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and p.prosrc like '%''delete_after'', null%'
      from pg_proc p where p.oid = to_regprocedure('public.get_my_age_group()')), false)
    and coalesce((select p.prosrc like '%''delete_after''%zipmori_private.guardian_consent_wait()%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.age_answer(uuid)')), false)
    -- Only an answer of under 14 without consent, checked again under the profile row's lock, and logged as a request.
    and coalesce((select p.prosrc like '%p.age_group = ''UNDER_14'' and p.guardian_consented_at is null%'
      and p.prosrc like '%zipmori_private.lock_account_deletion(candidate.user_id)%'
      and p.prosrc like '%for update;%continue when not found or deadline >= now();%'
      and p.prosrc like '%insert into zipmori_private.account_deletions (user_id, requested_at, purge_after)%'
      and p.prosrc like '%set purge_after = now()%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.schedule_unconsented_deletions()')), false)
    and zipmori_private.guardian_consent_wait() = interval '7 days' as ok
), index_ok as (
  select exists (select 1 from pg_indexes i where i.schemaname = 'public' and i.tablename = 'profiles'
    and i.indexname = 'profiles_waiting_for_guardian'
    and i.indexdef like '%(age_group_set_at)%' and i.indexdef like '%guardian_consented_at IS NULL%') as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'fc2cd72f36d58e36ce0375bf26c784bc' and octet_length(statements[1]) = 4930), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261221000200'
)
select
  coalesce((select bool_and(ok) from helper_checks), false)
    and (select ok from commands) and (select ok from index_ok)
    and (select entries = 1 and matches_local from history) as s18l_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from helper_checks) as helpers_ok,
  coalesce((select string_agg(signature, ', ') from helper_checks where not ok), '') as failing_helpers,
  (select ok from commands) as commands_ok,
  (select ok from index_ok) as index_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
