-- S24-N: read-only catalog check for 20261230000400_fridge_waste.sql. No name of any household is read. Run through
-- Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges and command
-- bodies only: this does not prove that food can be thrown away with a real account (docs/FRIDGE_DB.md).
with columns as (
  -- The name, the household and the day: nobody's id and no hour.
  select coalesce((select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end, ', ' order by a.attnum)
      = 'id uuid not null, household_id uuid not null, title text not null, thrown_on date not null'
    from pg_attribute a where a.attrelid = to_regclass('zipmori_private.fridge_waste') and a.attnum > 0 and not a.attisdropped), false)
    and coalesce((select string_agg(c.conname || ':' || c.contype::text || case when c.contype = 'f' then c.confdeltype::text else '' end, ',' order by c.conname)
      = 'fridge_waste_household_id_fkey:fc,fridge_waste_pkey:p,fridge_waste_title_check:c'
      from pg_constraint c where c.conrelid = to_regclass('zipmori_private.fridge_waste') and c.convalidated and c.contype <> 'n'), false)
    and coalesce((select pg_get_constraintdef(c.oid) in ('FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE',
        'FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE')
      from pg_constraint c where c.conname = 'fridge_waste_household_id_fkey' and c.conrelid = to_regclass('zipmori_private.fridge_waste')), false)
    -- What a name may be: one trimmed line of 1 to 60 letters.
    and coalesce((select pg_get_constraintdef(c.oid) like '%(title = btrim(title))%'
        and pg_get_constraintdef(c.oid) like '%(char_length(title) >= 1) AND (char_length(title) <= 60)%'
        and pg_get_constraintdef(c.oid) like '%(title !~ ''[[:cntrl:]]''%'
      from pg_constraint c where c.conname = 'fridge_waste_title_check' and c.conrelid = to_regclass('zipmori_private.fridge_waste')), false)
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'fridge_waste_household'
      and i.indexdef like '%(household_id, thrown_on)') as ok
), closed as (
  -- Only the commands below touch it.
  select coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.fridge_waste')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.fridge_waste'))
    and not exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
      where c.oid = to_regclass('zipmori_private.fridge_waste') and a.grantee <> c.relowner) as ok
), commands(signature, arguments, volatility) as (
  values ('public.finish_fridge_item(uuid,uuid,uuid,boolean,boolean)',
      'p_request_id uuid, p_household_id uuid, p_item_id uuid, p_buy_again boolean, p_thrown_away boolean DEFAULT false', 'v'),
    ('public.remove_fridge_waste(uuid,uuid,uuid)', 'p_request_id uuid, p_household_id uuid, p_waste_id uuid', 'v'),
    ('public.get_fridge_waste(uuid,date,date)', 'p_household_id uuid, p_from date, p_to date', 's')
), command_checks as (
  -- Signed-in accounts only, as DEFINER with a pinned path, and one command of each name.
  select c.signature,
    coalesce(p.oid is not null
      and p.prosecdef
      and p.provolatile::text = c.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_arguments(p.oid) = c.arguments
      and pg_get_function_result(p.oid) = 'jsonb'
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE')
      and (select count(*) = 1 from pg_proc o where o.pronamespace = p.pronamespace and o.proname = p.proname), false) as ok
  from commands c left join pg_proc p on p.oid = to_regprocedure(c.signature)
), needles(signature, needle) as (
  -- An active member, one command at a time in the household, a request once.
  select c.signature, n.needle from commands c cross join (values ('zipmori_private.command_actor(p_request_id)'),
    ('perform zipmori_private.lock_location_household(p_household_id);'), ('if response is not null then return response; end if;')) n(needle)
    where c.volatility = 'v'
  -- What leaves is remembered only when it was thrown away, by its name and the household's day, for a year and this month.
  union all select 'public.finish_fridge_item(uuid,uuid,uuid,boolean,boolean)', n.needle from (values
    ($s$zipmori_private.replay(actor, 'finish_fridge_item', p_request_id, payload)$s$),
    ('or p_thrown_away is null then'),
    ('jsonb_build_array(p_household_id, p_item_id, p_buy_again)'),
    ('where f.household_id = p_household_id and f.id = p_item_id;'),
    ('if p_buy_again then'),
    ($s$|| case when p_thrown_away then '[true]'::jsonb else '[]'::jsonb end)::text, 'sha256');$s$),
    ('if p_thrown_away then'),
    ('today := zipmori_private.household_today(p_household_id);'),
    ($s$where w.household_id = p_household_id and w.thrown_on < date_trunc('month', today::timestamp) - interval '12 months';$s$),
    ('insert into zipmori_private.fridge_waste (household_id, title, thrown_on) values (p_household_id, item.title, today);'),
    ('delete from zipmori_private.fridge_items f where f.id = item.id;'),
    ($s$insert into zipmori_private.commands values (actor, 'finish_fridge_item', p_request_id, payload, response);$s$)) n(needle)
  union all select 'public.remove_fridge_waste(uuid,uuid,uuid)', n.needle from (values
    ($s$zipmori_private.replay(actor, 'remove_fridge_waste', p_request_id, payload)$s$),
    ('delete from zipmori_private.fridge_waste w where w.household_id = p_household_id and w.id = p_waste_id;'),
    ($s$if not found then raise exception using errcode = 'PT404', message = 'NOT_FOUND'; end if;$s$),
    ($s$insert into zipmori_private.commands values (actor, 'remove_fridge_waste', p_request_id, payload, response);$s$)) n(needle)
  union all select 'public.get_fridge_waste(uuid,date,date)', n.needle from (values
    ('p_to < p_from or p_to - p_from > 61 then'),
    ('if zipmori_private.household_role(p_household_id) is null then'),
    ('order by w.thrown_on desc, w.title, w.id)'),
    ('where w.household_id = p_household_id and w.thrown_on between p_from and p_to)')) n(needle)
), bodies as (
  select coalesce(bool_and(coalesce(strpos(p.prosrc, n.needle) > 0, false)), false) as ok
  from needles n left join pg_proc p on p.oid = to_regprocedure(n.signature)
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = '3be7099145e4e9824f029fe1d8e55042' and octet_length(statements[1]) = 6484), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261230000400'
)
select
  (select ok from columns) and (select ok from closed)
    and coalesce((select bool_and(ok) from command_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s24n_catalog_ok,
  (select ok from columns) as columns_ok,
  (select ok from closed) as closed_ok,
  (select count(*) filter (where ok) || '/' || count(*) from command_checks) as commands_ok,
  coalesce((select string_agg(signature, ', ') from command_checks where not ok), '') as failing_commands,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
