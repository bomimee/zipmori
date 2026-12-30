-- S24-M: read-only catalog check for 20261230000300_shopping_staples.sql. No name of any household is read. Run through
-- Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges and command
-- bodies only: this does not prove that a name can be kept with a real account (docs/SHOPPING_DB.md).
with columns as (
  -- The name and the household, and nobody's id.
  select coalesce((select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end, ', ' order by a.attnum)
      = 'id uuid not null, household_id uuid not null, title text not null, created_at timestamp with time zone not null'
    from pg_attribute a where a.attrelid = to_regclass('zipmori_private.shopping_staples') and a.attnum > 0 and not a.attisdropped), false)
    and coalesce((select string_agg(c.conname || ':' || c.contype::text || case when c.contype = 'f' then c.confdeltype::text else '' end, ',' order by c.conname)
      = 'shopping_staples_household_id_fkey:fc,shopping_staples_pkey:p,shopping_staples_title_check:c'
      from pg_constraint c where c.conrelid = to_regclass('zipmori_private.shopping_staples') and c.convalidated and c.contype <> 'n'), false)
    and coalesce((select pg_get_constraintdef(c.oid) = 'FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE'
        or pg_get_constraintdef(c.oid) = 'FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE'
      from pg_constraint c where c.conname = 'shopping_staples_household_id_fkey' and c.conrelid = to_regclass('zipmori_private.shopping_staples')), false)
    -- What a name may be: one trimmed line of 1 to 60 letters.
    and coalesce((select pg_get_constraintdef(c.oid) like '%(title = btrim(title))%'
        and pg_get_constraintdef(c.oid) like '%(char_length(title) >= 1) AND (char_length(title) <= 60)%'
        and pg_get_constraintdef(c.oid) like '%(title !~ ''[[:cntrl:]]''%'
      from pg_constraint c where c.conname = 'shopping_staples_title_check' and c.conrelid = to_regclass('zipmori_private.shopping_staples')), false)
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'shopping_staples_title'
      and i.indexdef like 'CREATE UNIQUE INDEX%' and i.indexdef like '%(household_id, lower(title))') as ok
), closed as (
  -- Only the commands below touch it.
  select coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.shopping_staples')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.shopping_staples'))
    and not exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
      where c.oid = to_regclass('zipmori_private.shopping_staples') and a.grantee <> c.relowner) as ok
), commands(signature, arguments, volatility) as (
  values ('public.add_shopping_staple(uuid,uuid,text)', 'p_request_id uuid, p_household_id uuid, p_title text', 'v'),
    ('public.remove_shopping_staple(uuid,uuid,uuid)', 'p_request_id uuid, p_household_id uuid, p_staple_id uuid', 'v'),
    ('public.add_shopping_items(uuid,uuid,text[])', 'p_request_id uuid, p_household_id uuid, p_titles text[]', 'v'),
    ('public.get_shopping_staples(uuid)', 'p_household_id uuid', 's')
), command_checks as (
  -- Signed-in accounts only, as DEFINER with a pinned path.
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
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from commands c left join pg_proc p on p.oid = to_regprocedure(c.signature)
), needles(signature, needle) as (
  -- An active member, one command at a time in the household, a request once.
  select c.signature, n.needle from commands c cross join (values ('zipmori_private.command_actor(p_request_id)'),
    ('perform zipmori_private.lock_location_household(p_household_id);'), ('if response is not null then return response; end if;')) n(needle)
    where c.volatility = 'v'
  union all values
    ('public.add_shopping_staple(uuid,uuid,text)', $s$zipmori_private.replay(actor, 'add_shopping_staple', p_request_id, payload)$s$),
    ('public.add_shopping_staple(uuid,uuid,text)', 'kept_title text := zipmori_private.shopping_title(p_title);'),
    ('public.add_shopping_staple(uuid,uuid,text)', 'where s.household_id = p_household_id and lower(s.title) = lower(kept_title)) then'),
    ('public.add_shopping_staple(uuid,uuid,text)', $s$raise exception using errcode = 'PT409', message = 'ALREADY_SAVED';$s$),
    ('public.add_shopping_staple(uuid,uuid,text)', 'if (select count(*) from zipmori_private.shopping_staples s where s.household_id = p_household_id) >= 100 then'),
    ('public.add_shopping_staple(uuid,uuid,text)', $s$raise exception using errcode = 'PT409', message = 'STAPLES_FULL';$s$),
    ('public.add_shopping_staple(uuid,uuid,text)', $s$insert into zipmori_private.commands values (actor, 'add_shopping_staple', p_request_id, payload, response);$s$),
    ('public.remove_shopping_staple(uuid,uuid,uuid)', $s$zipmori_private.replay(actor, 'remove_shopping_staple', p_request_id, payload)$s$),
    ('public.remove_shopping_staple(uuid,uuid,uuid)', 'delete from zipmori_private.shopping_staples s where s.household_id = p_household_id and s.id = p_staple_id;'),
    ('public.remove_shopping_staple(uuid,uuid,uuid)', $s$insert into zipmori_private.commands values (actor, 'remove_shopping_staple', p_request_id, payload, response);$s$),
    -- All of the names or none, each on the list once.
    ('public.add_shopping_items(uuid,uuid,text[])', $s$zipmori_private.replay(actor, 'add_shopping_items', p_request_id, payload)$s$),
    ('public.add_shopping_items(uuid,uuid,text[])', 'cardinality(p_titles) not between 1 and 100'),
    ('public.add_shopping_items(uuid,uuid,text[])', 'or exists (select 1 from unnest(p_titles) t(title) where zipmori_private.shopping_title(t.title) is null) then'),
    ('public.add_shopping_items(uuid,uuid,text[])', 'perform zipmori_private.drop_old_shopping(p_household_id);'),
    ('public.add_shopping_items(uuid,uuid,text[])', 'where s.household_id = p_household_id and s.bought_at is null and lower(s.title) = lower(asked.title);'),
    ('public.add_shopping_items(uuid,uuid,text[])', 'perform zipmori_private.check_shopping_room(p_household_id, asked.title);'),
    ('public.add_shopping_items(uuid,uuid,text[])', $s$insert into zipmori_private.commands values (actor, 'add_shopping_items', p_request_id, payload, response);$s$),
    ('public.get_shopping_staples(uuid)', 'if zipmori_private.household_role(p_household_id) is null then'),
    ('public.get_shopping_staples(uuid)', 'from zipmori_private.shopping_staples s where s.household_id = p_household_id)')
), bodies as (
  select coalesce(bool_and(coalesce(strpos(p.prosrc, n.needle) > 0, false)), false) as ok
  from needles n left join pg_proc p on p.oid = to_regprocedure(n.signature)
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = '348d84bd529007b7caeb5288d9b793db' and octet_length(statements[1]) = 7670), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261230000300'
)
select
  (select ok from columns) and (select ok from closed)
    and coalesce((select bool_and(ok) from command_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s24m_catalog_ok,
  (select ok from columns) as columns_ok,
  (select ok from closed) as closed_ok,
  (select count(*) filter (where ok) || '/' || count(*) from command_checks) as commands_ok,
  coalesce((select string_agg(signature, ', ') from command_checks where not ok), '') as failing_commands,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
