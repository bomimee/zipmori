-- S05-G-A: read-only catalog/auth readiness. No user identifiers or credentials.
-- Run through Supabase SQL Editor or execute_sql before and after migrations.
-- Catalog readiness does not prove JWT/PostgREST, concurrency, or device flows.
with required_rpcs(signature, migration) as (
  values
    ('public.create_household(uuid,text)', '20261119000100'),
    ('public.issue_household_invite(uuid,uuid,text)', '20261119000100'),
    ('public.join_household(uuid,text)', '20261119000100'),
    ('public.rename_household(uuid,uuid,text)', '20261119000200'),
    ('public.revoke_household_invite(uuid,uuid,uuid)', '20261119000200'),
    ('public.remove_household_member(uuid,uuid,uuid)', '20261119000200'),
    ('public.transfer_household_admin(uuid,uuid,uuid,integer)', '20261119000300'),
    ('public.issue_household_invite_with_code(uuid,uuid,text,text)', '20261119000400'),
    ('public.join_household_code(uuid,text)', '20261119000400')
), rpc_checks as (
  select r.signature, r.migration, p.oid is not null as present,
    coalesce(p.prosecdef, false) as security_definer,
    coalesce(has_function_privilege('authenticated', p.oid, 'EXECUTE'), false) as authenticated_execute,
    coalesce(has_function_privilege('anon', p.oid, 'EXECUTE'), false) as anon_execute,
    coalesce('search_path=""' = any(p.proconfig), false) as empty_search_path
  from required_rpcs r
  left join pg_proc p on p.oid = to_regprocedure(r.signature)
), required_tables(schema_name, table_name) as (
  values
    ('public', 'profiles'),
    ('public', 'households'),
    ('public', 'household_memberships'),
    ('public', 'household_activity'),
    ('zipmori_private', 'commands'),
    ('zipmori_private', 'household_invites'),
    ('zipmori_private', 'outbox'),
    ('zipmori_private', 'invite_policy'),
    ('zipmori_private', 'invite_code_attempts')
), table_checks as (
  select r.schema_name, r.table_name, c.oid is not null as present,
    coalesce(c.relrowsecurity, false) as rls_enabled,
    coalesce(has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'), false) as anon_data_access,
    coalesce(has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE'), false) as authenticated_data_access
  from required_tables r
  left join pg_namespace n on n.nspname = r.schema_name
  left join pg_class c on c.relnamespace = n.oid and c.relname = r.table_name and c.relkind = 'r'
), column_check as (
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'zipmori_private' and table_name = 'household_invites' and column_name = 'code_hash'
  ) as code_hash_present
)
select jsonb_build_object(
  'checked_at', now(),
  'postgres_version', current_setting('server_version'),
  'catalog_prerequisites_met',
    (select bool_and(present and security_definer and authenticated_execute and not anon_execute and empty_search_path) from rpc_checks)
    and (select bool_and(present and rls_enabled and case when schema_name = 'zipmori_private'
      then not anon_data_access and not authenticated_data_access else true end) from table_checks)
    and (select code_hash_present from column_check),
  'rpcs', (select jsonb_agg(to_jsonb(r) order by r.migration, r.signature) from rpc_checks r),
  'tables', (select jsonb_agg(to_jsonb(t) order by t.schema_name, t.table_name) from table_checks t),
  'code_hash_present', (select code_hash_present from column_check),
  'auth_readiness', (select jsonb_build_object(
    'users', count(*),
    'confirmed_email_users', count(*) filter (where email_confirmed_at is not null),
    'anonymous_users', count(*) filter (where is_anonymous)
  ) from auth.users)
) as s05_service_preflight;
