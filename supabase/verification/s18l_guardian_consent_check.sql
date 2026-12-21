-- S18-L: read-only catalog check for 20261221000100_guardian_consent.sql. No profile, invite, consent or user data is read.
-- Run through Supabase SQL Editor or execute_sql after applying the migrations before it and this one.
-- Objects, privileges and command bodies only: this does not prove the screens, a real child's sign-up or a session.
with expected_functions(signature, result, new_command) as (
  values
    -- New commands, for signed-in people only: not anon, not PUBLIC, and not the service role.
    ('public.get_my_age_group()', 'jsonb', true),
    ('public.set_my_age_group(text)', 'jsonb', true),
    ('public.issue_household_child_invite(uuid,uuid,text,text,text)', 'jsonb', true),
    -- Replaced in place: the same signature and privileges as migration 1 gave them.
    ('public.create_household(uuid,text)', 'jsonb', false),
    ('public.join_household(uuid,text)', 'jsonb', false)
), function_checks as (
  select e.signature,
    coalesce(p.oid is not null
      and p.prosecdef
      and coalesce('search_path=""' = any(p.proconfig), false)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and (not e.new_command or not has_function_privilege('service_role', p.oid, 'EXECUTE'))
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      and pg_get_function_result(p.oid) = e.result, false) as ok
  from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
), private_functions(signature) as (
  values
    ('zipmori_private.accept_invite(uuid,uuid,bytea,text)'),
    ('zipmori_private.guardian_consent_version()'),
    ('zipmori_private.needs_guardian_consent(uuid)'),
    ('zipmori_private.age_answer(uuid)')
), private_checks as (
  -- Helpers the commands call: nobody calls them directly.
  select f.signature,
    coalesce(p.oid is not null
      and not p.prosecdef
      and coalesce('search_path=""' = any(p.proconfig), false)
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from private_functions f left join pg_proc p on p.oid = to_regprocedure(f.signature)
), commands as (
  -- A 아이 초대 is for an answer of under 14 and records the consent; an ordinary invite and a new household are
  -- refused to an account under 14 without it; the link path names the reason; the answer is given once; only an
  -- admin of 14 or over, with the current text, makes a 아이 초대.
  select coalesce((select p.prosrc like '%''AGE_GROUP_REQUIRED''%' and p.prosrc like '%''CHILD_INVITE''%'
      and p.prosrc like '%answered = ''UNDER_14'' and consented is null%' and p.prosrc like '%''GUARDIAN_CONSENT_REQUIRED''%'
      and p.prosrc like '%from public.profiles p where p.user_id = actor for update%'
      and p.prosrc like '%insert into zipmori_private.guardian_consents%'
      and p.prosrc like '%guardian_consented_at = coalesce(p.guardian_consented_at, invite.guardian_consented_at)%'
      and p.prosrc like '%invite.consumed_at is not null and invite.consumed_by is distinct from actor%'
      and p.prosrc like '%>= policy.max_members%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.accept_invite(uuid,uuid,bytea,text)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.needs_guardian_consent(actor)%'
      and p.prosrc like '%''GUARDIAN_CONSENT_REQUIRED''%'
      from pg_proc p where p.oid = to_regprocedure('public.create_household(uuid,text)')), false)
    and coalesce((select p.prosrc like '%coalesce(response->>''reason'', ''INVITE_UNAVAILABLE'')%'
      from pg_proc p where p.oid = to_regprocedure('public.join_household(uuid,text)')), false)
    and coalesce((select p.prosrc like '%''AGE_GROUP_FIXED''%' and p.prosrc like '%for update%'
      from pg_proc p where p.oid = to_regprocedure('public.set_my_age_group(text)')), false)
    and coalesce((select p.prosrc like '%is distinct from zipmori_private.guardian_consent_version()%'
      and p.prosrc like '%is distinct from ''AT_LEAST_14''%' and p.prosrc like '%zipmori_private.issue_invite(%'
      from pg_proc p where p.oid = to_regprocedure('public.issue_household_child_invite(uuid,uuid,text,text,text)')), false)
    and zipmori_private.guardian_consent_version() = '2026-12-21' as ok
), columns_ok as (
  select coalesce((select count(*) = 3 and bool_and(not a.attnotnull)
      and bool_and(a.atttypid = case a.attname when 'age_group' then 'text'::regtype else 'timestamptz'::regtype end)
      from pg_attribute a where a.attrelid = 'public.profiles'::regclass and not a.attisdropped
        and a.attname in ('age_group', 'age_group_set_at', 'guardian_consented_at')), false)
    and coalesce((select count(*) = 3 from pg_constraint c where c.conrelid = 'public.profiles'::regclass
      and c.conname in ('profiles_age_group_check', 'profiles_age_group_set_check', 'profiles_guardian_consent_check')), false)
    and coalesce((select count(*) = 2 and bool_and(not a.attnotnull)
      from pg_attribute a where a.attrelid = 'zipmori_private.household_invites'::regclass and not a.attisdropped
        and a.attname in ('guardian_consent_version', 'guardian_consented_at')), false)
    and exists (select 1 from pg_constraint c where c.conrelid = 'zipmori_private.household_invites'::regclass
      and c.conname = 'household_invites_guardian_consent_check')
    -- Profile writes still go through the commands only.
    and not has_any_column_privilege('authenticated', 'public.profiles'::regclass, 'INSERT,UPDATE') as ok
), consent_table as (
  -- Private: RLS on, no policy, no role reads or writes it. The record goes with the child, blanks the guardian.
  select coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.guardian_consents')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.guardian_consents'))
    and not has_table_privilege('anon', 'zipmori_private.guardian_consents', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('authenticated', 'zipmori_private.guardian_consents', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('service_role', 'zipmori_private.guardian_consents', 'SELECT,INSERT,UPDATE,DELETE')
    and coalesce((select string_agg(a.attname::text || ':' || c.confdeltype::text, ',' order by a.attname)
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.conrelid = to_regclass('zipmori_private.guardian_consents') and c.contype = 'f'), '')
      = 'child_id:c,guardian_id:n,invite_id:n' as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '476e5674b67fbebc35844ccae16381fb' and octet_length(statements[1]) = 14374), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261221000100'
)
select
  coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select bool_and(ok) from private_checks), false)
    and (select ok from commands) and (select ok from columns_ok) and (select ok from consent_table)
    and (select entries = 1 and matches_local from history) as s18l_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select count(*) filter (where ok) || '/' || count(*) from private_checks) as private_functions_ok,
  (select ok from commands) as commands_ok,
  (select ok from columns_ok) as columns_ok,
  (select ok from consent_table) as consent_table_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
