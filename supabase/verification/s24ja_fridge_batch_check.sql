-- S24-J-A: read-only catalog check for 20261229000300_fridge_batch.sql. Nothing of what a household has is read. Run
-- through Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges
-- and command bodies only: this does not prove that food can be put in with a real account (docs/FRIDGE_DB.md).
with correcting as (
  -- S24-K-B (migration 50) gives the command that corrects food two more arguments. Its own check asks for them.
  select coalesce(to_regprocedure('public.update_fridge_item(uuid,uuid,uuid,integer,text,text,date,boolean,date)'),
    to_regprocedure('public.update_fridge_item(uuid,uuid,uuid,integer,text,text,date)')) as command
), suggested_column as (
  -- Whether a date is a recommended one: always said, no unless told otherwise, and never without a date.
  select coalesce((select format_type(a.atttypid, a.atttypmod) = 'boolean' and a.attnotnull and pg_get_expr(d.adbin, d.adrelid) = 'false'
      from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where a.attrelid = to_regclass('zipmori_private.fridge_items') and a.attname = 'suggested' and not a.attisdropped), false)
    and coalesce((select pg_get_constraintdef(c.oid) = 'CHECK (((NOT suggested) OR (use_by IS NOT NULL)))' and c.convalidated
      from pg_constraint c where c.conrelid = to_regclass('zipmori_private.fridge_items') and c.conname = 'fridge_items_suggested_check'), false) as ok
), commands(signature, arguments, security_definer, volatility, app) as (
  values ('public.add_fridge_items(uuid,uuid,jsonb)', 'p_request_id uuid, p_household_id uuid, p_items jsonb', true, 'v', true),
    ('public.update_fridge_item',
      'p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_version integer, p_title text, p_place text, p_use_by date DEFAULT NULL::date', true, 'v', true),
    ('public.get_fridge(uuid)', 'p_household_id uuid', true, 's', true),
    ('zipmori_private.fridge_receipt(zipmori_private.fridge_items)', 'item zipmori_private.fridge_items', false, 'i', false)
), command_checks as (
  -- The commands: signed-in accounts only, as DEFINER with a pinned path. Their helper: nobody calls it directly.
  select c.signature,
    coalesce(p.oid is not null
      and p.prosecdef = c.security_definer
      and p.provolatile::text = c.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and (pg_get_function_arguments(p.oid) = c.arguments or c.signature = 'public.update_fridge_item'
        and pg_get_function_arguments(p.oid) = c.arguments || ', p_suggested boolean DEFAULT NULL::boolean, p_bought_on date DEFAULT NULL::date')
      and pg_get_function_result(p.oid) = 'jsonb'
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = c.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from commands c left join pg_proc p on p.oid = case c.signature
    when 'public.update_fridge_item' then (select command from correcting) else to_regprocedure(c.signature) end
), needles(signature, needle) as (
  values
    -- Everything asked for or nothing: a member's, under the household lock, once for a request.
    ('public.add_fridge_items(uuid,uuid,jsonb)', 'actor uuid := zipmori_private.command_actor(p_request_id);'),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$if p_household_id is null or p_items is null or jsonb_typeof(p_items) <> 'array'$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', 'or jsonb_array_length(p_items) not between 1 and 100 then'),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$payload := extensions.digest(jsonb_build_array(p_household_id, p_items)::text, 'sha256');$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', 'perform zipmori_private.lock_location_household(p_household_id);'),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$response := zipmori_private.replay(actor, 'add_fridge_items', p_request_id, payload);$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$insert into zipmori_private.commands values (actor, 'add_fridge_items', p_request_id, payload, response);$s$),
    -- A thing has a kept name, one of three places, a real date or none, and a recommended date only as a date.
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$zipmori_private.shopping_title(e.value ->> 'title') as title$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$coalesce((e.value ->> 'suggested')::boolean, false) as suggested$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$if asked.title is null or asked.place is null or asked.place not in ('FRIDGE', 'FREEZER', 'PANTRY')$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$or asked.use_by not between date '2000-01-01' and date '2100-12-31' or (asked.suggested and asked.use_by is null) then$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', 'when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then'),
    -- A bought line of the household goes in once for each buying; what was dealt with meanwhile is passed over.
    ('public.add_fridge_items(uuid,uuid,jsonb)', 'where s.household_id = p_household_id and s.id = asked.line_id and s.consumable_id is null;'),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$outcome := case when not found or line.bought_at is null then 'GONE'$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$when line.stored_at >= line.bought_at then 'ALREADY' else 'PUT' end;$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$if outcome <> 'PUT' then$s$),
    ('public.add_fridge_items(uuid,uuid,jsonb)', 'values (p_household_id, asked.title, asked.place, asked.use_by, asked.suggested, now() + asked.at * interval ''1 microsecond'''),
    ('public.add_fridge_items(uuid,uuid,jsonb)', 'update zipmori_private.shopping_items s set stored_at = now() where s.id = asked.line_id;'),
    ('public.add_fridge_items(uuid,uuid,jsonb)', 'where f.household_id = p_household_id) > 200 then'),
    ('public.add_fridge_items(uuid,uuid,jsonb)', $s$raise exception using errcode = 'PT409', message = 'FRIDGE_FULL';$s$),
    -- A recommended date stays one only while it is left as it is.
    ('public.update_fridge_item', 'f.suggested and p_use_by is not distinct from f.use_by'),
    ('public.update_fridge_item', 'if item.version <> p_expected_version then'),
    -- The read and the answers say it, and how many of the household's days ago a thing was put in.
    ('public.get_fridge(uuid)', 'if zipmori_private.household_role(p_household_id) is null then'),
    ('public.get_fridge(uuid)', $s$'suggested', f.suggested,$s$),
    ('public.get_fridge(uuid)', $s$zone := coalesce((select h.timezone from public.households h where h.id = p_household_id), 'Asia/Seoul');$s$),
    ('public.get_fridge(uuid)', $s$'days_kept', today - (f.created_at at time zone zone)::date)$s$),
    ('zipmori_private.fridge_receipt(zipmori_private.fridge_items)', $s$'title', item.title, 'suggested', item.suggested,$s$)
), bodies as (
  select coalesce(bool_and(coalesce(strpos(p.prosrc, n.needle) > 0, false)), false) as ok
  from needles n left join pg_proc p on p.oid = case n.signature
    when 'public.update_fridge_item' then (select command from correcting) else to_regprocedure(n.signature) end
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = 'b08c4b1156b727f5cade2f2a8c678721' and octet_length(statements[1]) = 8905), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261229000300'
)
select
  (select ok from suggested_column)
    and coalesce((select bool_and(ok) from command_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s24ja_catalog_ok,
  (select ok from suggested_column) as suggested_column_ok,
  (select count(*) filter (where ok) || '/' || count(*) from command_checks) as commands_ok,
  coalesce((select string_agg(signature, ', ') from command_checks where not ok), '') as failing_commands,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
