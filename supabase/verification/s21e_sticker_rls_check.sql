-- S21-E: read-only catalog check for 20261216000500_sticker_tables_rls.sql. No household, heart or room data is read.
-- Run through Supabase SQL Editor or execute_sql after applying S21-C, S21-D and this migration.
-- Every zipmori_private table, not only the four this migration changes: a later table made without RLS fails it too.
with private_tables as (
  select c.relname as name, c.relrowsecurity as rls,
    (select count(*) from pg_policy p where p.polrelid = c.oid) as policies
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'zipmori_private' and c.relkind in ('r', 'p')
), sticker_tables as (
  -- The four tables S21-C and S21-D made: there, RLS on, and no policy, so an app role reads them only through the
  -- commands, as their owner.
  select e.name, coalesce(t.rls and t.policies = 0, false) as ok
  from (values ('stickers'), ('heart_awards'), ('household_stickers'), ('room_stickers')) as e(name)
  left join private_tables t on t.name = e.name
), history as (
  select count(*) as entries,
    coalesce(bool_and(md5(statements[1]) = '7b30f25d12f9a04837c6de1a50f94ed3' and octet_length(statements[1]) = 679), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261216000500'
)
select
  coalesce((select bool_and(ok) from sticker_tables), false)
    and not exists (select 1 from private_tables where not rls)
    and (select entries = 1 and matches_local from history) as s21e_catalog_ok,
  (select count(*) filter (where ok) || '/' || count(*) from sticker_tables) as sticker_tables_ok,
  coalesce((select string_agg(name, ', ' order by name) from private_tables where not rls), '') as tables_without_rls,
  (select count(*) from private_tables) as private_tables,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
