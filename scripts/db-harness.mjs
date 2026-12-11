// Shared in-memory PostgreSQL setup for the DB test suites. Synthetic users only.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const fixtures = new URL('../supabase/fixtures/', import.meta.url);
const migrations = new URL('../supabase/migrations/', import.meta.url);

export const [owner, outsider, member, guest] = [1, 2, 3, 4].map(
  (i) => `00000000-0000-4000-8000-00000000000${i}`
);

// Applies every migration in order to an empty database, then the synthetic users.
export async function setup(t) {
  const db = new PGlite({ extensions: { pgcrypto } });
  t.after(() => db.close());
  await db.exec(await readFile(new URL('platform.sql', fixtures), 'utf8'));
  for (const file of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  await db.exec(await readFile(new URL('households.sql', fixtures), 'utf8'));
  return db;
}

// Runs as the authenticated user (or anon for null) with that user's JWT subject.
export async function asUser(db, user, run) {
  await db.exec(user ? 'set role authenticated' : 'set role anon');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user ?? '']);
  try {
    return await run();
  } finally {
    await db.exec('reset role');
  }
}

export const code = (expected, message) => (message ? { code: expected, message } : { code: expected });

export async function rpc(db, sql, params) {
  const { rows } = await db.query(sql, params);
  return rows[0].result;
}

export const createHousehold = (db, name) =>
  rpc(db, 'select public.create_household($1, $2) as result', [randomUUID(), name]);

// Adds `user` to `household` as a MEMBER through the real invite commands (`admin` issues it).
export async function addMember(db, household, user, admin = owner) {
  const token = randomBytes(32).toString('hex');
  await asUser(db, admin, () => rpc(db, 'select public.issue_household_invite($1, $2, $3) as result', [randomUUID(), household, token]));
  await asUser(db, user, () => rpc(db, 'select public.join_household($1, $2) as result', [randomUUID(), token]));
}
