// S20-A: every read-only catalog check in supabase/verification passes on a database with every migration applied,
// as the release order in docs/RELEASE.md expects. History holds each migration as its LF original, as applied.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { setupBefore } from './db-harness.mjs';

const root = new URL('../supabase/', import.meta.url);
const list = async (folder) => (await readdir(new URL(`${folder}/`, root))).filter((name) => name.endsWith('.sql')).sort();
const read = (folder, name) => readFile(new URL(`${folder}/${name}`, root), 'utf8');
const lf = (text) => text.replace(/\r\n/g, '\n');
const migrations = await list('migrations');
const checks = await list('verification');

// The versions a check covers: the filter of its history query, or for the S05 preflight (no history query) the
// migrations its RPCs come from. Header comments name prerequisites too, so only the query counts.
const versionsOf = (sql) => {
  const filter = sql.match(/version = '(\d{14})'/) ?? sql.match(/version in \(([^)]*)\)/);
  const found = filter ? filter[1].match(/\d{14}/g) : sql.match(/\b2026111900\d{4}\b/g) ?? [];
  return [...new Set(found)].filter((v) => migrations.some((m) => m.startsWith(v)));
};

async function migrated(t, options) {
  const { db } = await setupBefore(t, null, options);
  // The Auth columns the S05 preflight counts; the test platform stub only has the ones the migrations use.
  await db.exec(`alter table auth.users add column if not exists email_confirmed_at timestamptz,
    add column if not exists is_anonymous boolean not null default false`);
  await db.exec('create schema supabase_migrations; create table supabase_migrations.schema_migrations (version text primary key, statements text[])');
  for (const name of migrations) {
    await db.query('insert into supabase_migrations.schema_migrations values ($1, $2)', [name.slice(0, 14), [lf(await read('migrations', name))]]);
  }
  return db;
}
async function verdicts(db) {
  const result = {};
  for (const name of checks) {
    const [row] = (await db.exec(await read('verification', name))).at(-1).rows;
    result[name] = 's05_service_preflight' in row
      ? row.s05_service_preflight.catalog_prerequisites_met
      : row[Object.keys(row).find((key) => /^s\d+[a-z]{0,2}_catalog_ok$/.test(key))];
  }
  return result;
}

test('every migration is covered by exactly one catalog check, and every check names a migration', async () => {
  const owners = new Map(migrations.map((name) => [name.slice(0, 14), []]));
  for (const name of checks) {
    const versions = versionsOf(await read('verification', name));
    assert.ok(versions.length > 0, `${name} names no migration`);
    for (const version of versions) owners.get(version).push(name);
  }
  for (const [version, names] of owners) assert.equal(names.length, 1, `${version} is checked by ${names.join(', ') || 'nothing'}`);
});

test('S20-A: all catalog checks are true once every migration is applied in order', async (t) => {
  const db = await migrated(t);
  const result = await verdicts(db);
  assert.deepEqual(Object.keys(result), checks);
  assert.deepEqual(Object.entries(result).filter(([, ok]) => ok !== true), [], 'a later migration broke an earlier check, or a hash is stale');
});

test('the same checks are true with the rights a Supabase project gives new objects by default', async (t) => {
  // Without this a check can pass here and fail on the server, as s23f did on 2026-12-28.
  const db = await migrated(t, { hostedRights: true });
  const { rows: [{ given }] } = await db.query("select has_function_privilege('service_role', 'public.get_home_summary(uuid)', 'EXECUTE') as given");
  assert.equal(given, true, 'the default rights are in place');
  assert.deepEqual(Object.entries(await verdicts(db)).filter(([, ok]) => ok !== true), []);
});

test('a changed migration text fails only its own check', async (t) => {
  const db = await migrated(t);
  await db.query("update supabase_migrations.schema_migrations set statements = array[statements[1] || E'\\n'] where version = '20261211001000'");
  const failing = Object.entries(await verdicts(db)).filter(([, ok]) => ok !== true).map(([name]) => name);
  assert.deepEqual(failing, ['s14_home_calendar_check.sql']);
});
