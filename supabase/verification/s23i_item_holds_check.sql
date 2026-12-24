-- S23-I: read-only catalog check for 20261224000400_item_holds.sql. No mark, item or member is read. Run through
-- Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges and
-- function bodies only: this does not prove that a thing is marked with a real account, or what two sessions taking
-- the same thing at once do (docs/ITEM_DB.md).
with hold_table as (
  select
    -- Row security on, no policy, and no role reads or writes it directly: the commands do.
    coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('zipmori_private.item_holds')), false)
    and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('zipmori_private.item_holds'))
    and coalesce((select bool_and(not has_table_privilege(r.name, 'zipmori_private.item_holds', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        and not has_any_column_privilege(r.name, 'zipmori_private.item_holds', 'SELECT,INSERT,UPDATE,REFERENCES'))
      from (values ('anon'), ('authenticated'), ('service_role')) r(name)), false)
    and not exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
      where c.oid = to_regclass('zipmori_private.item_holds') and a.grantee = 0)
    -- What a mark says: the household, the thing, who has it and since when. Each is always there, and the commands
    -- write the moment (no default).
    and coalesce((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || a.atthasdef::text, ',' order by a.attnum)
      from pg_attribute a where a.attrelid = to_regclass('zipmori_private.item_holds') and a.attnum > 0 and not a.attisdropped), '')
      = 'household_id:uuid:true:false,item_id:uuid:true:false,holder_id:uuid:true:false,held_at:timestamp with time zone:true:false'
    -- One holder for a thing. A mark goes with its household and with its thing, and its holder is a member of that
    -- household (leaving takes the marks away first: the trigger below).
    and coalesce((select string_agg(c.conname || ':' || c.contype::text || case when c.contype = 'f' then c.confdeltype::text else '' end, ',' order by c.conname) from pg_constraint c
      where c.conrelid = to_regclass('zipmori_private.item_holds')), '')
      = 'item_holds_holder_member:fa,item_holds_household_id_fkey:fc,item_holds_item:fc,item_holds_pkey:p'
    and coalesce((select pg_get_constraintdef(c.oid) = 'PRIMARY KEY (item_id)'
      from pg_constraint c where c.conname = 'item_holds_pkey' and c.conrelid = to_regclass('zipmori_private.item_holds')), false)
    and coalesce((select c.confrelid = to_regclass('public.households')
        and replace(pg_get_constraintdef(c.oid), 'public.', '') = 'FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE'
      from pg_constraint c where c.conname = 'item_holds_household_id_fkey' and c.conrelid = to_regclass('zipmori_private.item_holds')), false)
    and coalesce((select c.confrelid = to_regclass('public.items')
        and replace(pg_get_constraintdef(c.oid), 'public.', '') = 'FOREIGN KEY (household_id, item_id) REFERENCES items(household_id, id) ON DELETE CASCADE'
      from pg_constraint c where c.conname = 'item_holds_item' and c.conrelid = to_regclass('zipmori_private.item_holds')), false)
    and coalesce((select c.confrelid = to_regclass('public.household_memberships')
        and replace(pg_get_constraintdef(c.oid), 'public.', '') = 'FOREIGN KEY (household_id, holder_id) REFERENCES household_memberships(household_id, user_id)'
      from pg_constraint c where c.conname = 'item_holds_holder_member' and c.conrelid = to_regclass('zipmori_private.item_holds')), false)
    -- Found by household in the order shown, and by holder when a member leaves.
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.tablename = 'item_holds' and i.indexname = 'item_holds_by_household'
      and i.indexdef like 'CREATE INDEX %' and i.indexdef like '% USING btree (household_id, held_at DESC)')
    and exists (select 1 from pg_indexes i where i.schemaname = 'zipmori_private' and i.tablename = 'item_holds' and i.indexname = 'item_holds_by_holder'
      and i.indexdef like 'CREATE INDEX %' and i.indexdef like '% USING btree (household_id, holder_id)')
    -- A deleted thing and a member who left have no mark: both go when that is written, for every row and with no
    -- condition.
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.items')
      and t.tgname = 'drop_deleted_item_hold' and not t.tgisinternal and t.tgenabled = 'O'
      and t.tgfoid = to_regprocedure('zipmori_private.drop_deleted_item_hold()')
      and pg_get_triggerdef(t.oid) like '% AFTER UPDATE OF deleted_at ON public.items FOR EACH ROW EXECUTE FUNCTION %drop_deleted_item_hold()')
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.household_memberships')
      and t.tgname = 'drop_removed_member_holds' and not t.tgisinternal and t.tgenabled = 'O'
      and t.tgfoid = to_regprocedure('zipmori_private.drop_removed_member_holds()')
      and pg_get_triggerdef(t.oid) like '% AFTER UPDATE OF removed_at ON public.household_memberships FOR EACH ROW EXECUTE FUNCTION %drop_removed_member_holds()') as ok
), functions(signature, arguments, result, volatility, app) as (
  values ('public.hold_item(uuid,uuid,uuid,uuid)', 'p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_holder_id uuid', 'jsonb', 'v', true),
    ('public.release_item(uuid,uuid,uuid,uuid)', 'p_request_id uuid, p_household_id uuid, p_item_id uuid, p_expected_holder_id uuid', 'jsonb', 'v', true),
    ('public.list_item_holds(uuid,uuid)', 'p_household_id uuid, p_item_id uuid',
      'TABLE(item_id uuid, item_name text, holder_id uuid, held_at timestamp with time zone)', 's', true),
    ('zipmori_private.drop_deleted_item_hold()', '', 'trigger', 'v', false),
    ('zipmori_private.drop_removed_member_holds()', '', 'trigger', 'v', false)
), function_checks as (
  -- The commands and the read: signed-in accounts only, as DEFINER with a pinned path, called by these names. The
  -- trigger functions: nobody calls them.
  select f.signature,
    coalesce(p.oid is not null
      and p.prosecdef
      and p.provolatile = f.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_arguments(p.oid) = f.arguments
      and pg_get_function_result(p.oid) = f.result
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = f.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from functions f left join pg_proc p on p.oid = to_regprocedure(f.signature)
), bodies as (
  select
    -- Taking: a live thing of the caller's household, from the holder the caller saw (nobody: null), never from
    -- oneself; a hundred marks in a household at most; a thing taken over is theirs since now.
    coalesce((select strpos(p.prosrc, 'actor uuid := zipmori_private.command_actor(p_request_id);') > 0
      and strpos(p.prosrc, 'taken_at timestamptz := now();') > 0
      and strpos(p.prosrc, 'if p_household_id is null or p_item_id is null or p_expected_holder_id = actor then') > 0
      and strpos(p.prosrc, $s$payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_holder_id)::text, 'sha256');$s$) > 0
      and strpos(p.prosrc, 'perform zipmori_private.lock_location_household(p_household_id);') > 0
      and strpos(p.prosrc, $s$response := zipmori_private.replay(actor, 'hold_item', p_request_id, payload);$s$) > 0
      and strpos(p.prosrc, 'if response is not null then return response; end if;') > 0
      and strpos(p.prosrc, 'perform 1 from public.items i where i.household_id = p_household_id and i.id = p_item_id and i.deleted_at is null;') > 0
      and strpos(p.prosrc, 'NOT_FOUND') > 0
      and strpos(p.prosrc, 'select h.holder_id into current_holder from zipmori_private.item_holds h where h.item_id = p_item_id;') > 0
      and strpos(p.prosrc, 'if current_holder is distinct from p_expected_holder_id then') > 0
      and strpos(p.prosrc, 'HOLDER_CHANGED') > 0
      and strpos(p.prosrc, 'if current_holder is null then') > 0
      and strpos(p.prosrc, 'if (select count(*) from zipmori_private.item_holds h where h.household_id = p_household_id) >= 100 then') > 0
      and strpos(p.prosrc, 'HOLDS_FULL') > 0
      and strpos(p.prosrc, 'insert into zipmori_private.item_holds (household_id, item_id, holder_id, held_at)') > 0
      and strpos(p.prosrc, 'values (p_household_id, p_item_id, actor, taken_at);') > 0
      and strpos(p.prosrc, 'update zipmori_private.item_holds h set holder_id = actor, held_at = taken_at where h.item_id = p_item_id;') > 0
      and strpos(p.prosrc, $s$response := jsonb_build_object('household_id', p_household_id, 'item_id', p_item_id, 'holder_id', actor,$s$) > 0
      and strpos(p.prosrc, $s$'held_at', taken_at);$s$) > 0
      and strpos(p.prosrc, $s$insert into zipmori_private.commands values (actor, 'hold_item', p_request_id, payload, response);$s$) > 0
      from pg_proc p where p.oid = to_regprocedure('public.hold_item(uuid,uuid,uuid,uuid)')), false)
    -- Putting back: the mark of the holder the caller saw, and no other.
    and coalesce((select strpos(p.prosrc, 'actor uuid := zipmori_private.command_actor(p_request_id);') > 0
      and strpos(p.prosrc, 'if p_household_id is null or p_item_id is null or p_expected_holder_id is null then') > 0
      and strpos(p.prosrc, $s$payload := extensions.digest(jsonb_build_array(p_household_id, p_item_id, p_expected_holder_id)::text, 'sha256');$s$) > 0
      and strpos(p.prosrc, 'perform zipmori_private.lock_location_household(p_household_id);') > 0
      and strpos(p.prosrc, $s$response := zipmori_private.replay(actor, 'release_item', p_request_id, payload);$s$) > 0
      and strpos(p.prosrc, 'if response is not null then return response; end if;') > 0
      and strpos(p.prosrc, 'perform 1 from public.items i where i.household_id = p_household_id and i.id = p_item_id and i.deleted_at is null;') > 0
      and strpos(p.prosrc, 'NOT_FOUND') > 0
      and strpos(p.prosrc, 'delete from zipmori_private.item_holds h where h.item_id = p_item_id and h.holder_id = p_expected_holder_id;') > 0
      and strpos(p.prosrc, 'HOLDER_CHANGED') > 0
      and strpos(p.prosrc, $s$response := jsonb_build_object('household_id', p_household_id, 'item_id', p_item_id, 'holder_id', null);$s$) > 0
      and strpos(p.prosrc, $s$insert into zipmori_private.commands values (actor, 'release_item', p_request_id, payload, response);$s$) > 0
      from pg_proc p where p.oid = to_regprocedure('public.release_item(uuid,uuid,uuid,uuid)')), false)
    -- The read: members of the household only, its marks only, the latest first.
    and coalesce((select strpos(p.prosrc, 'if p_household_id is null then') > 0
      and strpos(p.prosrc, 'if zipmori_private.household_role(p_household_id) is null then') > 0
      and strpos(p.prosrc, 'NOT_MEMBER') > 0
      and strpos(p.prosrc, 'select h.item_id, i.name, h.holder_id, h.held_at') > 0
      and strpos(p.prosrc, 'from zipmori_private.item_holds h') > 0
      and strpos(p.prosrc, 'join public.items i on i.id = h.item_id') > 0
      and strpos(p.prosrc, 'where h.household_id = p_household_id and (p_item_id is null or h.item_id = p_item_id)') > 0
      and strpos(p.prosrc, 'order by h.held_at desc;') > 0
      from pg_proc p where p.oid = to_regprocedure('public.list_item_holds(uuid,uuid)')), false)
    -- The triggers: only when the thing is deleted, or the member leaves, and only that thing's or that member's marks.
    and coalesce((select strpos(p.prosrc, 'if new.deleted_at is not null then') > 0
      and strpos(p.prosrc, 'delete from zipmori_private.item_holds h where h.item_id = new.id;') > 0
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.drop_deleted_item_hold()')), false)
    and coalesce((select strpos(p.prosrc, 'if new.removed_at is not null then') > 0
      and strpos(p.prosrc, 'delete from zipmori_private.item_holds h where h.household_id = new.household_id and h.holder_id = new.user_id;') > 0
      from pg_proc p where p.oid = to_regprocedure('zipmori_private.drop_removed_member_holds()')), false) as ok
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = 'b762c8d37943f52e86d2619832c306a3' and octet_length(statements[1]) = 7840), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261224000400'
)
select
  (select ok from hold_table)
    and coalesce((select bool_and(ok) from function_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s23i_catalog_ok,
  (select ok from hold_table) as hold_table_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
