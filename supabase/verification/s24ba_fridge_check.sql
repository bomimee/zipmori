-- S24-B-A: read-only catalog check for 20261228000200_fridge.sql. Nothing of what a household has is read. Run through
-- Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges and
-- command bodies only: this does not prove that food can be written with a real account (docs/FRIDGE_DB.md).
with correcting as (
  -- S24-K-B (migration 50) gives the command that corrects food two more arguments. Its own check asks for them.
  select coalesce(to_regprocedure('public.update_fridge_item(uuid,uuid,uuid,integer,text,text,date,boolean,date)'),
    to_regprocedure('public.update_fridge_item(uuid,uuid,uuid,integer,text,text,date)')) as command
), finishing as (
  -- S24-N (migration 52) lets the command that takes food out say that it was thrown away. Its own check asks for that.
  select coalesce(to_regprocedure('public.finish_fridge_item(uuid,uuid,uuid,boolean,boolean)'),
    to_regprocedure('public.finish_fridge_item(uuid,uuid,uuid,boolean)')) as command
), fridge_table as (
  -- Row security on, no policy, and no role reads or writes it directly: the commands do.
  select coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.fridge_items')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.fridge_items'))
    and not has_table_privilege('anon', 'zipmori_private.fridge_items', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('authenticated', 'zipmori_private.fridge_items', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('service_role', 'zipmori_private.fridge_items', 'SELECT,INSERT,UPDATE,DELETE')
    -- What is kept: nothing says who put it in.
    and coalesce((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ':needed' else '' end, ',' order by a.attnum)
      from pg_attribute a where a.attrelid = to_regclass('zipmori_private.fridge_items') and a.attnum > 0 and not a.attisdropped
        -- S24-J-A (migration 48) adds whether the date is a recommended one, S24-K-B (50) the day it was bought. Their
        -- own checks ask for those.
        and a.attname not in ('suggested', 'bought_on')), '')
      = 'id:uuid:needed,household_id:uuid:needed,title:text:needed,place:text:needed,use_by:date,version:integer:needed,created_at:timestamp with time zone:needed'
    -- It goes with the household. A name is one trimmed line of 1 to 60 letters, a place one of three, a date a real one.
    and coalesce((select string_agg(c.conname || ':' || c.contype::text || case when c.contype = 'f' then c.confdeltype::text else '' end, ',' order by c.conname)
      from pg_constraint c where c.conrelid = to_regclass('zipmori_private.fridge_items') and c.contype <> 'n'
        and c.conname not in ('fridge_items_suggested_check', 'fridge_items_bought_on_check')), '')
      = 'fridge_items_household_id_fkey:fc,fridge_items_pkey:p,fridge_items_place_check:c,fridge_items_title_check:c,fridge_items_use_by_check:c'
    and coalesce((select pg_get_constraintdef(c.oid) like '%(title = btrim(title))%'
        and pg_get_constraintdef(c.oid) like '%(char_length(title) >= 1) AND (char_length(title) <= 60)%'
        and pg_get_constraintdef(c.oid) like '%(title !~ ''[[:cntrl:]]''%'
      from pg_constraint c where c.conname = 'fridge_items_title_check' and c.conrelid = to_regclass('zipmori_private.fridge_items')), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%ARRAY[''FRIDGE''::text, ''FREEZER''::text, ''PANTRY''::text]%'
      from pg_constraint c where c.conname = 'fridge_items_place_check' and c.conrelid = to_regclass('zipmori_private.fridge_items')), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%(use_by >= ''2000-01-01''::date) AND (use_by <= ''2100-12-31''::date)%'
      from pg_constraint c where c.conname = 'fridge_items_use_by_check' and c.conrelid = to_regclass('zipmori_private.fridge_items')), false)
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'fridge_items_household'
      and i.indexdef like '%(household_id, use_by)')
    -- The mark on a bought line that it was put away.
    and exists (select 1 from pg_attribute a where a.attrelid = to_regclass('zipmori_private.shopping_items') and a.attname = 'stored_at'
      and not a.attisdropped and format_type(a.atttypid, a.atttypmod) = 'timestamp with time zone' and not a.attnotnull) as ok
), commands(signature, security_definer, volatility, app) as (
  values ('public.add_fridge_item(uuid,uuid,text,text,date,uuid)', true, 'v', true),
    ('public.update_fridge_item', true, 'v', true),
    ('public.finish_fridge_item', true, 'v', true),
    ('public.get_fridge(uuid)', true, 's', true),
    ('public.get_shopping_list(uuid)', true, 's', true),
    ('zipmori_private.fridge_receipt(zipmori_private.fridge_items)', false, 'i', false)
), command_checks as (
  -- The commands: signed-in accounts only, as DEFINER with a pinned path. Their helper: nobody calls it directly.
  select c.signature,
    coalesce(p.oid is not null
      and p.prosecdef = c.security_definer
      and p.provolatile::text = c.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_result(p.oid) = 'jsonb'
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = c.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from commands c left join pg_proc p on p.oid = case c.signature
    when 'public.update_fridge_item' then (select command from correcting) when 'public.finish_fridge_item' then (select command from finishing)
    else to_regprocedure(c.signature) end
), bodies as (
  -- What goes in: a member's, under the household lock, once for a request; a bought line once for each buying.
  select coalesce((select strpos(p.prosrc, 'actor uuid := zipmori_private.command_actor(p_request_id);') > 0
      and strpos(p.prosrc, 'kept_title text := zipmori_private.shopping_title(p_title);') > 0
      and strpos(p.prosrc, $s$p_place is null or p_place not in ('FRIDGE', 'FREEZER', 'PANTRY')$s$) > 0
      and strpos(p.prosrc, $s$p_use_by not between date '2000-01-01' and date '2100-12-31'$s$) > 0
      and strpos(p.prosrc, $s$jsonb_build_array(p_household_id, p_title, p_place, p_use_by, p_shopping_item_id)::text, 'sha256')$s$) > 0
      and strpos(p.prosrc, 'perform zipmori_private.lock_location_household(p_household_id);') > 0
      and strpos(p.prosrc, $s$zipmori_private.replay(actor, 'add_fridge_item', p_request_id, payload)$s$) > 0
      and strpos(p.prosrc, 'where s.household_id = p_household_id and s.id = p_shopping_item_id and s.consumable_id is null;') > 0
      and strpos(p.prosrc, 'if line.bought_at is null then') > 0 and strpos(p.prosrc, 'NOT_BOUGHT') > 0
      and strpos(p.prosrc, 'if line.stored_at >= line.bought_at then') > 0 and strpos(p.prosrc, 'ALREADY_STORED') > 0
      and strpos(p.prosrc, 'where f.household_id = p_household_id) >= 200 then') > 0 and strpos(p.prosrc, 'FRIDGE_FULL') > 0
      and strpos(p.prosrc, 'values (p_household_id, kept_title, p_place, p_use_by)') > 0
      and strpos(p.prosrc, 'update zipmori_private.shopping_items s set stored_at = now() where s.id = line.id;') > 0
      from pg_proc p where p.oid = to_regprocedure('public.add_fridge_item(uuid,uuid,text,text,date,uuid)')), false)
    -- What is corrected: only from the version the person saw.
    and coalesce((select strpos(p.prosrc, 'actor uuid := zipmori_private.command_actor(p_request_id);') > 0
      and strpos(p.prosrc, $s$p_place not in ('FRIDGE', 'FREEZER', 'PANTRY') or p_use_by not between date '2000-01-01' and date '2100-12-31'$s$) > 0
      and strpos(p.prosrc, $s$jsonb_build_array(p_household_id, p_item_id, p_expected_version, p_title, p_place, p_use_by$s$) > 0
      and strpos(p.prosrc, 'perform zipmori_private.lock_location_household(p_household_id);') > 0
      and strpos(p.prosrc, $s$zipmori_private.replay(actor, 'update_fridge_item', p_request_id, payload)$s$) > 0
      and strpos(p.prosrc, 'where f.household_id = p_household_id and f.id = p_item_id;') > 0
      and strpos(p.prosrc, 'if item.version <> p_expected_version then') > 0 and strpos(p.prosrc, 'FRIDGE_ITEM_CHANGED') > 0
      and strpos(p.prosrc, 'set title = kept_title, place = p_place, use_by = p_use_by, version = f.version + 1') > 0
      and strpos(p.prosrc, 'where f.id = item.id returning * into item;') > 0
      from pg_proc p where p.oid = (select command from correcting)), false)
    -- What leaves: only that food, and on the shopping list only when asked and only once.
    and coalesce((select strpos(p.prosrc, 'actor uuid := zipmori_private.command_actor(p_request_id);') > 0
      and strpos(p.prosrc, $s$jsonb_build_array(p_household_id, p_item_id, p_buy_again)$s$) > 0
      and strpos(p.prosrc, 'perform zipmori_private.lock_location_household(p_household_id);') > 0
      and strpos(p.prosrc, $s$zipmori_private.replay(actor, 'finish_fridge_item', p_request_id, payload)$s$) > 0
      and strpos(p.prosrc, 'where f.household_id = p_household_id and f.id = p_item_id;') > 0
      and strpos(p.prosrc, 'if p_buy_again then') > 0
      and strpos(p.prosrc, 'where s.household_id = p_household_id and s.bought_at is null and lower(s.title) = lower(item.title)) then') > 0
      and strpos(p.prosrc, 'perform zipmori_private.drop_old_shopping(p_household_id);') > 0
      and strpos(p.prosrc, 'perform zipmori_private.check_shopping_room(p_household_id, item.title);') > 0
      and strpos(p.prosrc, 'values (p_household_id, item.title, actor);') > 0
      and strpos(p.prosrc, 'delete from zipmori_private.fridge_items f where f.id = item.id;') > 0
      from pg_proc p where p.oid = (select command from finishing)), false)
    -- The reads: members of the household only, by the household's day; the list says what was put away.
    and coalesce((select strpos(p.prosrc, 'if zipmori_private.household_role(p_household_id) is null then') > 0
      and strpos(p.prosrc, 'NOT_MEMBER') > 0
      and strpos(p.prosrc, 'today := zipmori_private.household_today(p_household_id);') > 0
      and strpos(p.prosrc, $s$'days_left', f.use_by - today$s$) > 0
      and strpos(p.prosrc, 'order by f.use_by nulls last, f.created_at, f.id)') > 0
      and strpos(p.prosrc, 'where f.household_id = p_household_id)') > 0
      from pg_proc p where p.oid = to_regprocedure('public.get_fridge(uuid)')), false)
    and coalesce((select strpos(p.prosrc, $s$'stored', case when b.consumable_id is null then coalesce(b.stored_at >= b.bought_at, false) end$s$) > 0
      from pg_proc p where p.oid = to_regprocedure('public.get_shopping_list(uuid)')), false)
    -- An answer names no person.
    and coalesce((select strpos(p.prosrc, $s$'place', item.place, 'use_by', item.use_by, 'version', item.version);$s$) > 0
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.fridge_receipt(zipmori_private.fridge_items)')), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = '057380f9f05f38ddac85ddfc32d2a443' and octet_length(statements[1]) = 13465), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261228000200'
)
select
  (select ok from fridge_table)
    and coalesce((select bool_and(ok) from command_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s24ba_catalog_ok,
  (select ok from fridge_table) as fridge_table_ok,
  (select count(*) filter (where ok) || '/' || count(*) from command_checks) as commands_ok,
  coalesce((select string_agg(signature, ', ') from command_checks where not ok), '') as failing_commands,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
