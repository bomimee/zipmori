-- S17-D: read-only catalog check for 20261216000100_notification_policy_initplan.sql. No notification or setting is read.
-- Run through Supabase SQL Editor or execute_sql after applying S16, S17-A and this migration.
-- Policies and history only: the Performance Advisor's auth_rls_initplan lint is the server's own view of the same rule.
with expected(tablename, policyname, qual) as (
  -- The whole condition as PostgreSQL 17 prints it: the same rule as before, with the caller's id read once.
  values
    ('notification_settings', 'read_own_notification_settings', '(user_id = ( SELECT auth.uid() AS uid))'),
    ('notifications', 'read_own_notifications',
      '((recipient_id = ( SELECT auth.uid() AS uid)) AND ((snoozed_until IS NULL) OR (snoozed_until <= now())) '
        || 'AND zipmori_private.notification_visible(household_id, kind, subject_id))')
), policies as (
  -- Still the table's only policy, SELECT for signed-in people.
  select e.policyname,
    coalesce((select count(*) = 1 and bool_and(p.policyname = e.policyname and p.cmd = 'SELECT' and p.permissive = 'PERMISSIVE'
        and p.roles = array['authenticated']::name[] and p.with_check is null and p.qual = e.qual)
      from pg_policies p where p.schemaname = 'public' and p.tablename = e.tablename), false) as ok
  from expected e
), bare as (
  -- What the lint looks for, counted per call: an auth.*() or current_setting() call not wrapped in its own SELECT runs
  -- for every row it filters. Every policy in public and storage, not only these two.
  select p.schemaname || '.' || p.tablename || '.' || p.policyname as policy,
    regexp_count(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''), '(auth\.(uid|jwt|role|email)|current_setting)\(')
      - regexp_count(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''), 'SELECT (auth\.(uid|jwt|role|email)|current_setting)\(')
      as calls
  from pg_policies p where p.schemaname in ('public', 'storage')
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'a509e01a0901b96fdf61c189d666c368' and octet_length(statements[1]) = 912), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261216000100'
)
select
  coalesce((select bool_and(ok) from policies), false)
    and not exists (select 1 from bare where calls <> 0)
    and (select entries = 1 and matches_local from history) as s17d_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from policies) as policies_ok,
  coalesce((select string_agg(policyname, ', ') from policies where not ok), '') as failing_policies,
  coalesce((select string_agg(policy, ', ' order by policy) from bare where calls <> 0), '') as per_row_auth_calls,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
