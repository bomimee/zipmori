-- S23-G: read-only catalog check for 20261224000200_shopping_list.sql. No line of any list is read. Run through
-- Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges and
-- command bodies only: this does not prove that a line can be written with a real account (docs/SHOPPING_DB.md).
with shopping_table as (
  -- Row security on, no policy, and no role reads or writes it directly: the commands do.
  select coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.shopping_items')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.shopping_items'))
    and not has_table_privilege('anon', 'zipmori_private.shopping_items', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('authenticated', 'zipmori_private.shopping_items', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('service_role', 'zipmori_private.shopping_items', 'SELECT,INSERT,UPDATE,DELETE')
    -- It goes with the household, and a mark with its consumable; a person's account going only empties who wrote
    -- and who bought.
    and coalesce((select string_agg(c.conname || ':' || c.contype::text || case when c.contype = 'f' then c.confdeltype::text else '' end, ',' order by c.conname) from pg_constraint c
      where c.conrelid = to_regclass('zipmori_private.shopping_items')), '')
      = 'shopping_items_bought_by_fkey:fn,shopping_items_bought_check:c,shopping_items_consumable:fc,shopping_items_created_by_fkey:fn,shopping_items_household_id_fkey:fc,shopping_items_kind_check:c,shopping_items_pkey:p,shopping_items_round_check:c,shopping_items_supply_bought:c,shopping_items_title_check:c'
    and coalesce((select pg_get_constraintdef(c.oid) like 'FOREIGN KEY (household_id, consumable_id) REFERENCES%consumables(household_id, id) ON DELETE CASCADE'
      from pg_constraint c where c.conname = 'shopping_items_consumable' and c.conrelid = to_regclass('zipmori_private.shopping_items')), false)
    -- What a line may say: one trimmed line of 1 to 60 letters.
    and coalesce((select pg_get_constraintdef(c.oid) like '%(title = btrim(title))%'
        and pg_get_constraintdef(c.oid) like '%(char_length(title) >= 1) AND (char_length(title) <= 60)%'
        and pg_get_constraintdef(c.oid) like '%(title !~ ''[[:cntrl:]]''%'
      from pg_constraint c where c.conname = 'shopping_items_title_check' and c.conrelid = to_regclass('zipmori_private.shopping_items')), false)
    -- A written line has a name and no consumable; a mark has a consumable with its round and no name, and is bought.
    and coalesce((select pg_get_constraintdef(c.oid) like '%((consumable_id IS NULL) = (consumable_round IS NULL)) AND ((consumable_id IS NULL) = (title IS NOT NULL))%'
      from pg_constraint c where c.conname = 'shopping_items_kind_check' and c.conrelid = to_regclass('zipmori_private.shopping_items')), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%(consumable_round > 0)%'
      from pg_constraint c where c.conname = 'shopping_items_round_check' and c.conrelid = to_regclass('zipmori_private.shopping_items')), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%(consumable_id IS NULL) OR (bought_at IS NOT NULL)%'
      from pg_constraint c where c.conname = 'shopping_items_supply_bought' and c.conrelid = to_regclass('zipmori_private.shopping_items')), false)
    and coalesce((select pg_get_constraintdef(c.oid) like '%(bought_at IS NULL) OR (bought_at >= created_at)%'
      from pg_constraint c where c.conname = 'shopping_items_bought_check' and c.conrelid = to_regclass('zipmori_private.shopping_items')), false)
    -- One line still to buy per name, and a part bought once for a round.
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'shopping_items_open_title'
      and i.indexdef like 'CREATE UNIQUE INDEX%' and i.indexdef like '%(household_id, lower(title)) WHERE (bought_at IS NULL)')
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'shopping_items_supply'
      and i.indexdef like 'CREATE UNIQUE INDEX%' and i.indexdef like '%(consumable_id, consumable_round) WHERE (consumable_id IS NOT NULL)')
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'shopping_items_bought'
      and i.indexdef like '%(household_id, bought_at DESC) WHERE (bought_at IS NOT NULL)')
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'shopping_items_by_writer'
      and i.indexdef like '%(created_by) WHERE (created_by IS NOT NULL)')
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.indexname = 'shopping_items_by_buyer'
      and i.indexdef like '%(bought_by) WHERE (bought_by IS NOT NULL)') as ok
), commands(signature, result, security_definer, app) as (
  values ('public.add_shopping_item(uuid,uuid,text)', 'jsonb', true, true),
    ('public.buy_shopping_item(uuid,uuid,uuid)', 'jsonb', true, true),
    ('public.buy_consumable_supply(uuid,uuid,uuid,integer)', 'jsonb', true, true),
    ('public.return_shopping_item(uuid,uuid,uuid)', 'jsonb', true, true),
    ('public.remove_shopping_item(uuid,uuid,uuid)', 'jsonb', true, true),
    ('public.get_shopping_list(uuid)', 'jsonb', true, true),
    ('zipmori_private.shopping_title(text)', 'text', false, false),
    ('zipmori_private.shopping_receipt(zipmori_private.shopping_items)', 'jsonb', false, false),
    ('zipmori_private.drop_old_shopping(uuid)', 'void', false, false),
    ('zipmori_private.check_shopping_room(uuid,text)', 'void', false, false)
), command_checks as (
  -- The commands: signed-in accounts only, as DEFINER with a pinned path. Their helpers: nobody calls them directly.
  select c.signature,
    coalesce(p.oid is not null
      and p.prosecdef = c.security_definer
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_result(p.oid) = c.result
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = c.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from commands c left join pg_proc p on p.oid = to_regprocedure(c.signature)
), bodies as (
  -- The rules of the list: a member of the household, a line from the state it needs, a part for the round now due.
  select coalesce((select p.prosrc like '%zipmori_private.command_actor(p_request_id)%'
      and p.prosrc like '%zipmori_private.lock_location_household(p_household_id)%'
      and p.prosrc like '%zipmori_private.replay(actor, ''add_shopping_item'', p_request_id, payload)%'
      and p.prosrc like '%zipmori_private.shopping_title(p_title)%'
      and p.prosrc like '%zipmori_private.drop_old_shopping(p_household_id)%'
      and p.prosrc like '%zipmori_private.check_shopping_room(p_household_id, kept_title)%'
      and p.prosrc like '%values (p_household_id, kept_title, actor)%'
      from pg_proc p where p.oid = to_regprocedure('public.add_shopping_item(uuid,uuid,text)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.command_actor(p_request_id)%'
      and p.prosrc like '%zipmori_private.lock_location_household(p_household_id)%'
      and p.prosrc like '%zipmori_private.replay(actor, ''buy_shopping_item'', p_request_id, payload)%'
      and p.prosrc like '%where s.household_id = p_household_id and s.id = p_item_id;%'
      and p.prosrc like '%if item.bought_at is not null then%' and p.prosrc like '%ALREADY_BOUGHT%'
      and p.prosrc like '%set bought_at = now(), bought_by = actor where s.id = item.id%'
      from pg_proc p where p.oid = to_regprocedure('public.buy_shopping_item(uuid,uuid,uuid)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.command_actor(p_request_id)%'
      and p.prosrc like '%zipmori_private.lock_location_household(p_household_id)%'
      and p.prosrc like '%zipmori_private.replay(actor, ''buy_consumable_supply'', p_request_id, payload)%'
      and p.prosrc like '%p_round is null or p_round < 1 then%'
      and p.prosrc like '%where c.household_id = p_household_id and c.id = p_consumable_id and c.deleted_at is null;%'
      and p.prosrc like '%if current_round <> p_round then%' and p.prosrc like '%ROUND_CHANGED%'
      and p.prosrc like '%zipmori_private.drop_old_shopping(p_household_id)%'
      and p.prosrc like '%values (p_household_id, p_consumable_id, p_round, actor, actor, now())%'
      and p.prosrc like '%on conflict do nothing%' and p.prosrc like '%ALREADY_BOUGHT%'
      from pg_proc p where p.oid = to_regprocedure('public.buy_consumable_supply(uuid,uuid,uuid,integer)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.command_actor(p_request_id)%'
      and p.prosrc like '%zipmori_private.lock_location_household(p_household_id)%'
      and p.prosrc like '%zipmori_private.replay(actor, ''return_shopping_item'', p_request_id, payload)%'
      and p.prosrc like '%where s.household_id = p_household_id and s.id = p_item_id;%'
      and p.prosrc like '%if item.bought_at is null then%' and p.prosrc like '%NOT_BOUGHT%'
      and p.prosrc like '%if item.consumable_id is not null then%'
      and p.prosrc like '%delete from zipmori_private.shopping_items s where s.id = item.id;%'
      and p.prosrc like '%zipmori_private.check_shopping_room(p_household_id, item.title)%'
      and p.prosrc like '%set bought_at = null, bought_by = null where s.id = item.id%'
      from pg_proc p where p.oid = to_regprocedure('public.return_shopping_item(uuid,uuid,uuid)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.command_actor(p_request_id)%'
      and p.prosrc like '%zipmori_private.lock_location_household(p_household_id)%'
      and p.prosrc like '%zipmori_private.replay(actor, ''remove_shopping_item'', p_request_id, payload)%'
      and p.prosrc like '%where s.household_id = p_household_id and s.id = p_item_id;%'
      and p.prosrc like '%if bought then%' and p.prosrc like '%ALREADY_BOUGHT%'
      and p.prosrc like '%delete from zipmori_private.shopping_items s where s.id = p_item_id;%'
      from pg_proc p where p.oid = to_regprocedure('public.remove_shopping_item(uuid,uuid,uuid)')), false)
    and coalesce((select p.prosrc like '%s.household_id = household and s.bought_at is null and lower(s.title) = lower(name)%'
      and p.prosrc like '%ALREADY_LISTED%'
      and p.prosrc like '%where s.household_id = household and s.bought_at is null) >= 100 then%' and p.prosrc like '%LIST_FULL%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.check_shopping_room(uuid,text)')), false)
    and coalesce((select p.prosrc like '%s.household_id = household and s.bought_at < now() - interval ''30 days''%'
      and p.prosrc like '%and not exists (select 1 from public.consumables c%'
      and p.prosrc like '%where c.id = s.consumable_id and c.round = s.consumable_round and c.deleted_at is null%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.drop_old_shopping(uuid)')), false)
    and coalesce((select p.prosrc like '%cleaned ~ ''[[:cntrl:]]'' or char_length(cleaned) not between 1 and 60 then null else cleaned end%'
      and p.prosrc like '%''^[[:space:]]+|[[:space:]]+$''%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.shopping_title(text)')), false)
    and coalesce((select p.prosrc like '%''title'', item.title%' and p.prosrc like '%''bought'', item.bought_at is not null%'
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.shopping_receipt(zipmori_private.shopping_items)')), false)
    and coalesce((select p.prosrc like '%zipmori_private.household_role(p_household_id) is null%'
      and p.prosrc like '%today := zipmori_private.household_today(p_household_id);%'
      and p.prosrc like '%where c.household_id = p_household_id and c.deleted_at is null%'
      and p.prosrc like '%and zipmori_private.consumable_status(c.next_replace_on, today) <> ''NORMAL''%'
      and p.prosrc like '%where s.consumable_id = c.id and s.consumable_round = c.round%'
      and p.prosrc like '%order by c.next_replace_on, c.name, c.id%'
      and p.prosrc like '%m.household_id = s.household_id and m.user_id = s.created_by and m.removed_at is null%'
      and p.prosrc like '%where s.household_id = p_household_id and s.bought_at is null), ''[]''::jsonb)%'
      and p.prosrc like '%order by s.created_at, s.id%'
      and p.prosrc like '%m.household_id = p_household_id and m.user_id = b.bought_by and m.removed_at is null%'
      and p.prosrc like '%where s.household_id = p_household_id and s.bought_at >= now() - interval ''7 days''%'
      and p.prosrc like '%left join public.consumables c on c.id = s.consumable_id%'
      and p.prosrc like '%interval ''7 days''%and c.deleted_at is null%order by s.bought_at desc, s.id limit 30) b%'
      and p.prosrc like '%order by b.bought_at desc, b.id)%'
      from pg_proc p where p.oid = to_regprocedure('public.get_shopping_list(uuid)')), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = 'e150d7d3321593fd1b53e2ab2fd9918f' and octet_length(statements[1]) = 17645), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261224000200'
)
select
  (select ok from shopping_table)
    and coalesce((select bool_and(ok) from command_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s23g_catalog_ok,
  (select ok from shopping_table) as shopping_table_ok,
  (select count(*) filter (where ok) || '/' || count(*) from command_checks) as commands_ok,
  coalesce((select string_agg(signature, ', ') from command_checks where not ok), '') as failing_commands,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
