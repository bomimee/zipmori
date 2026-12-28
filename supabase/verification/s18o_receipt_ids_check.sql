-- S18-O: read-only catalog check for 20261228000100_receipt_account_ids.sql. Run through Supabase SQL Editor or
-- execute_sql after applying the migrations before it and this one. The verdict looks at the function and its rights;
-- of the receipts only a count is shown. It does not prove a purge (docs/ACCOUNT_DELETION.md).
with forget as (
  -- The purge's own helper: nobody calls it directly, and its path is pinned.
  select coalesce((select not p.prosecdef and p.provolatile = 'v' and p.prorettype = 'void'::regtype
      and coalesce('search_path=""' = any(p.proconfig), false)
      and not has_function_privilege('anon', p.oid, 'EXECUTE') and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
    from pg_proc p where p.oid = to_regprocedure('zipmori_private.forget_account_ids(uuid)')), false) as rights_ok,
  -- What S18-D blanks, unchanged, and then the receipts that name the account.
  coalesce((select p.prosrc like '%update public.task_events set detail = jsonb_set(detail, ''{user_id}'', ''null''::jsonb)%where detail -> ''user_id'' = id_text;%'
      and p.prosrc like '%update public.task_events e set detail = jsonb_set(e.detail, ''{assignees}''%where a.value <> id_text))%'
      and p.prosrc like '%update public.task_rules r set assignees = array_remove(r.assignees, account)%where account = any(r.assignees);%'
      and p.prosrc like '%update public.task_rules r set steps = (%jsonb_set(s.value, ''{assignee_id}'', ''null''::jsonb)%'
      and p.prosrc like '%update zipmori_private.commands c set result = (%case when field.value = id_text then ''null''::jsonb else field.value end%from jsonb_each(c.result) field)%'
      and p.prosrc like '%and jsonb_path_exists(c.result, ''$.* ? (@ == $id)'', jsonb_build_object(''id'', id_text));%'
    from pg_proc p where p.oid = to_regprocedure('zipmori_private.forget_account_ids(uuid)')), false) as body_ok,
  -- And the purge still calls it.
  coalesce((select p.prosrc like '%perform zipmori_private.forget_account_ids(p_user_id);%'
    from pg_proc p where p.oid = to_regprocedure('public.purge_account_data(uuid)')), false) as called_ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'f59590a253d40c7e76bf8503d791c826' and octet_length(statements[1]) = 3024 and cardinality(statements) = 1), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261228000100'
)
select
  (select rights_ok and body_ok and called_ok from forget) and (select entries = 1 and matches_local from history) as s18o_catalog_ok,
  (select rights_ok from forget) as rights_ok,
  (select body_ok from forget) as body_ok,
  (select called_ok from forget) as called_ok,
  -- For the reader, not for the verdict: an account deleted from the dashboard, without the purge, would count here.
  (select count(*) from zipmori_private.commands c
    where exists (select 1 from jsonb_each_text(c.result) field
      where field.key in ('user_id', 'previous_admin_id', 'admin_id', 'recipient_id') and field.value is not null
        and not exists (select 1 from auth.users u where u.id::text = field.value))) as receipts_naming_missing_accounts,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
