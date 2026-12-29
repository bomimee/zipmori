-- S24-J-B: read-only catalog check for 20261230000100_receipt_reads.sql. No account's row is read. Run through Supabase
-- SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges and command bodies
-- only: this does not prove that the `receipt-reader` function is deployed or that a receipt can be read (docs/FRIDGE_DB.md).
with columns as (
  -- Who, and on which day: nothing of what was on the photo has a place here.
  select coalesce((select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end, ', ' order by a.attnum)
      = 'id uuid not null, user_id uuid not null, read_on date not null'
    from pg_attribute a where a.attrelid = to_regclass('zipmori_private.receipt_reads') and a.attnum > 0 and not a.attisdropped), false)
    and exists (select 1 from pg_constraint c where c.conrelid = to_regclass('zipmori_private.receipt_reads') and c.contype = 'f'
      and c.convalidated and pg_get_constraintdef(c.oid) = 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE')
    and to_regclass('zipmori_private.receipt_reads_user') is not null as ok
), closed as (
  -- Only the commands below touch it.
  select coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.receipt_reads')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.receipt_reads'))
    and not exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
      where c.oid = to_regclass('zipmori_private.receipt_reads') and a.grantee <> c.relowner) as ok
), commands(signature, arguments, result, app, service) as (
  values ('public.begin_receipt_read(uuid)', 'p_household_id uuid', 'jsonb', true, false),
    ('public.release_receipt_read(uuid)', 'p_read_id uuid', 'boolean', false, true)
), command_checks as (
  -- Counting is the signed-in person's, giving back the function's. Both as DEFINER with a pinned path.
  select c.signature,
    coalesce(p.oid is not null
      and p.prosecdef
      and p.provolatile = 'v'
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_arguments(p.oid) = c.arguments
      and pg_get_function_result(p.oid) = c.result
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = c.app
      and has_function_privilege('service_role', p.oid, 'EXECUTE') = c.service
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from commands c left join pg_proc p on p.oid = to_regprocedure(c.signature)
), needles(signature, needle) as (
  values
    -- A member of 14 or over, on Korea's day, one at a time, within the person's limit and everyone's.
    ('public.begin_receipt_read(uuid)', 'me uuid := auth.uid();'),
    ('public.begin_receipt_read(uuid)', $s$today date := (now() at time zone 'Asia/Seoul')::date;$s$),
    ('public.begin_receipt_read(uuid)', 'if zipmori_private.household_role(p_household_id) is null then'),
    ('public.begin_receipt_read(uuid)', $s$if (select p.age_group from public.profiles p where p.user_id = me) is distinct from 'AT_LEAST_14' then$s$),
    ('public.begin_receipt_read(uuid)', $s$perform pg_advisory_xact_lock(hashtextextended('receipt_reads', 0));$s$),
    ('public.begin_receipt_read(uuid)', 'delete from zipmori_private.receipt_reads r where r.read_on < today;'),
    ('public.begin_receipt_read(uuid)', 'if (select count(*) from zipmori_private.receipt_reads r where r.user_id = me) >= 10 then'),
    ('public.begin_receipt_read(uuid)', $s$raise exception using errcode = 'PT429', message = 'RECEIPT_LIMIT';$s$),
    ('public.begin_receipt_read(uuid)', 'if (select count(*) from zipmori_private.receipt_reads) >= 100 then'),
    ('public.begin_receipt_read(uuid)', $s$raise exception using errcode = 'PT429', message = 'RECEIPT_BUSY';$s$),
    ('public.begin_receipt_read(uuid)', 'insert into zipmori_private.receipt_reads (user_id, read_on) values (me, today) returning id into kept;'),
    ('public.release_receipt_read(uuid)', 'delete from zipmori_private.receipt_reads r where r.id = p_read_id;')
), bodies as (
  select coalesce(bool_and(coalesce(strpos(p.prosrc, n.needle) > 0, false)), false) as ok
  from needles n left join pg_proc p on p.oid = to_regprocedure(n.signature)
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = '06d31b14ccb9da656886c2073d5e8c84' and octet_length(statements[1]) = 3343), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261230000100'
)
select
  (select ok from columns) and (select ok from closed)
    and coalesce((select bool_and(ok) from command_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s24jb_catalog_ok,
  (select ok from columns) as columns_ok,
  (select ok from closed) as closed_ok,
  (select count(*) filter (where ok) || '/' || count(*) from command_checks) as commands_ok,
  coalesce((select string_agg(signature, ', ') from command_checks where not ok), '') as failing_commands,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
