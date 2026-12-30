-- S24-K-B: read-only catalog check for 20261230000200_fridge_bought_on.sql. Nothing of what a household has is read. Run
-- through Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges
-- and command bodies only: this does not prove that a day can be kept with a real account (docs/FRIDGE_DB.md).
with bought_column as (
  -- The day food was bought: a real one, or none when nobody said.
  select coalesce((select format_type(a.atttypid, a.atttypmod) = 'date' and not a.attnotnull and not a.atthasdef
      from pg_attribute a where a.attrelid = to_regclass('zipmori_private.fridge_items') and a.attname = 'bought_on' and not a.attisdropped), false)
    and coalesce((select pg_get_constraintdef(c.oid) = 'CHECK (((bought_on >= ''2000-01-01''::date) AND (bought_on <= ''2100-12-31''::date)))' and c.convalidated
      from pg_constraint c where c.conrelid = to_regclass('zipmori_private.fridge_items') and c.conname = 'fridge_items_bought_on_check'), false) as ok
), commands(signature, arguments, security_definer, volatility, app) as (
  values ('public.add_fridge_items(uuid,uuid,jsonb)', 'p_request_id uuid, p_household_id uuid, p_items jsonb', true, 'v', true),
    ('public.update_fridge_item(uuid,uuid,uuid,integer,text,text,date,boolean,date)',
      'p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_version integer, p_title text, p_place text, '
      || 'p_use_by date DEFAULT NULL::date, p_suggested boolean DEFAULT NULL::boolean, p_bought_on date DEFAULT NULL::date', true, 'v', true),
    ('public.get_fridge(uuid)', 'p_household_id uuid', true, 's', true),
    ('zipmori_private.fridge_receipt(zipmori_private.fridge_items)', 'item zipmori_private.fridge_items', false, 'i', false)
), command_checks as (
  -- The commands: signed-in accounts only, as DEFINER with a pinned path. Their helper: nobody calls it directly. There is
  -- one of each name: with two the server cannot tell which of them an app means.
  select c.signature,
    coalesce(p.oid is not null
      and p.prosecdef = c.security_definer
      and p.provolatile::text = c.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_arguments(p.oid) = c.arguments
      and pg_get_function_result(p.oid) = 'jsonb'
      and (select count(*) from pg_proc other where other.pronamespace = p.pronamespace and other.proname = p.proname) = 1
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = c.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from commands c left join pg_proc p on p.oid = to_regprocedure(c.signature)
), needles(signature, needle) as (
  values
    -- What goes in is kept with the day it was bought, a real one.
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$(e.value ->> 'bought_on')::date as bought_on$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$or asked.bought_on not between date '2000-01-01' and date '2100-12-31'$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', 'now() + asked.at * interval ''1 microsecond'', asked.bought_on)'),
    -- What is corrected says all of it, a recommended date only as a date; an app from before says neither, and both stay.
    ('public.update_fridge_item(uuid,uuid,uuid,integer,text,text,date,boolean,date)', $s$or p_bought_on not between date '2000-01-01' and date '2100-12-31' or (p_suggested and p_use_by is null) then$s$),
    ('public.update_fridge_item(uuid,uuid,uuid,integer,text,text,date,boolean,date)', $s$p_suggested, p_bought_on)::text, 'sha256');$s$),
    ('public.update_fridge_item(uuid,uuid,uuid,integer,text,text,date,boolean,date)', 'suggested = coalesce(p_suggested, f.suggested and p_use_by is not distinct from f.use_by)'),
    ('public.update_fridge_item(uuid,uuid,uuid,integer,text,text,date,boolean,date)', 'bought_on = case when p_suggested is null then f.bought_on else p_bought_on end'),
    -- The read and the answers say the day.
    ('public.get_fridge(uuid)', $s$'bought_on', f.bought_on,$s$),
    ('zipmori_private.fridge_receipt(zipmori_private.fridge_items)', $s$'bought_on', item.bought_on,$s$)
), bodies as (
  select coalesce(bool_and(coalesce(strpos(p.prosrc, n.needle) > 0, false)), false) as ok
  from needles n left join pg_proc p on p.oid = to_regprocedure(n.signature)
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = '714a17cd99b15fb8ad1ed9537bcb38c3' and octet_length(statements[1]) = 9067), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261230000200'
)
select
  (select ok from bought_column)
    and coalesce((select bool_and(ok) from command_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s24kb_catalog_ok,
  (select ok from bought_column) as bought_column_ok,
  (select count(*) filter (where ok) || '/' || count(*) from command_checks) as commands_ok,
  coalesce((select string_agg(signature, ', ') from command_checks where not ok), '') as failing_commands,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
