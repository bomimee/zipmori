import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { asUser, code, createHousehold, guest, member, outsider, owner, setup } from './db-harness.mjs';

// S19-C: the QA seed (supabase/seed) builds the same synthetic family each time, through the app's public commands.
const file = (name) => readFile(new URL(`../supabase/seed/${name}`, import.meta.url), 'utf8');
const [seedSql, checkSql, cleanupSql] = await Promise.all(['qa_seed.sql', 'qa_seed_check.sql', 'qa_seed_cleanup.sql'].map(file));

async function accounts(db, ids = { owner, member, guest }) {
  await db.query(
    "select set_config('zipmori_seed.owner', $1, false), set_config('zipmori_seed.member', $2, false), set_config('zipmori_seed.guest', $3, false)",
    [ids.owner ?? '', ids.member ?? '', ids.guest ?? ''],
  );
}
const seed = (db) => db.exec(seedSql);
const cleanup = (db) => db.exec(cleanupSql);
async function check(db) {
  const results = await db.exec(checkSql);
  return results.at(-1).rows;
}
const qaHouseholds = async (db) => (await db.query(
  "select id, deleted_at is not null as closed from public.households where name = 'QA 테스트 가족' order by created_at",
)).rows;

test('the QA seed builds the family through the public commands and every check passes', async (t) => {
  const db = await setup(t);
  await accounts(db);
  await seed(db);
  const rows = await check(db);
  assert.equal(rows.length, 16);
  assert.deepEqual(rows.filter((row) => !row.ok), []);
  // The seed and the check leave the session as they found it.
  assert.deepEqual((await db.query("select current_user as role, coalesce(current_setting('request.jwt.claim.sub', true), '') as sub")).rows,
    [{ role: 'postgres', sub: '' }]);
  // Made by the accounts themselves: activity names them, and the box batch came from the member.
  const [home] = await qaHouseholds(db);
  const batch = (await db.query("select created_by from public.items where household_id = $1 and name = '전기포트'", [home.id])).rows;
  assert.deepEqual(batch, [{ created_by: member }]);
  // Someone outside the family sees none of it.
  await asUser(db, outsider, () => assert.rejects(db.query('select * from public.list_items($1)', [home.id]), code('42501')));
});

test('the seed refuses missing, repeated, unknown or busy accounts, and a failure leaves nothing behind', async (t) => {
  const db = await setup(t);
  await assert.rejects(seed(db), { message: 'SEED_ACCOUNTS_REQUIRED' });
  await accounts(db, { owner, member: owner, guest });
  await assert.rejects(seed(db), { message: 'SEED_ACCOUNTS_NOT_DISTINCT' });
  await accounts(db, { owner, member, guest: randomUUID() });
  await assert.rejects(seed(db), { message: 'SEED_ACCOUNTS_NOT_FOUND' });
  await asUser(db, outsider, () => createHousehold(db, '바깥 가족'));
  await accounts(db, { owner, member: outsider, guest });
  await assert.rejects(seed(db), { message: 'SEED_ACCOUNTS_NOT_FRESH' });

  // A command failing late (the last deadline) rolls back the whole seed: no family, items or nicknames.
  await db.exec(`create function pg_temp.refuse() returns trigger language plpgsql as $$
    begin if new.title = '여권' then raise exception 'fixture failure'; end if; return new; end; $$;
    create trigger refuse_passport before insert on public.deadlines for each row execute function pg_temp.refuse();`);
  await accounts(db);
  await assert.rejects(seed(db), { message: 'fixture failure' });
  assert.deepEqual(await qaHouseholds(db), []);
  assert.equal((await db.query("select count(*)::int as n from public.items")).rows[0].n, 0);
  assert.deepEqual((await db.query('select display_name from public.profiles where user_id = any($1)', [[owner, member, guest]])).rows
    .filter((row) => row.display_name !== null), []);
  await db.exec('drop trigger refuse_passport on public.deadlines');
  await seed(db);
  assert.equal((await qaHouseholds(db)).length, 1);
});

test('the check notices a broken visibility rule', async (t) => {
  const db = await setup(t);
  await accounts(db);
  await seed(db);
  // A private deadline that everyone could read (as if P-05 broke).
  await db.query("update public.deadlines set visibility = 'HOUSEHOLD' where title = '여권'");
  const failed = (await check(db)).filter((row) => !row.ok).map((row) => row.name);
  assert.deepEqual(failed, [
    'deadlines seen by owner (P-05)', 'deadlines seen by guest (P-05)', 'private deadline not searchable by others (COM-003)',
  ]);
  // A task that lost its item link (as if QA-02 came back).
  await db.query("update public.deadlines set visibility = 'PRIVATE' where title = '여권'");
  await db.query("update public.tasks set item_id = null where title = '공기청정기 필터 청소'");
  assert.deepEqual((await check(db)).filter((row) => !row.ok).map((row) => [row.name, row.detail]),
    [['tasks linked to an item (ITM-003, QA-02)', '-']]);
});

test('cleanup closes only the QA family, and the same accounts can be seeded again', async (t) => {
  const db = await setup(t);
  await accounts(db);
  await assert.rejects(cleanup(db), { message: 'SEED_HOUSEHOLD_NOT_FOUND' });
  const other = await asUser(db, outsider, () => createHousehold(db, '바깥 가족'));
  await seed(db);
  await cleanup(db);
  const [first] = await qaHouseholds(db);
  assert.equal(first.closed, true);
  assert.equal((await db.query('select count(*)::int as n from public.household_memberships where household_id = $1 and removed_at is null',
    [first.id])).rows[0].n, 0);
  assert.equal((await db.query('select deleted_at from public.households where id = $1', [other.household_id])).rows[0].deleted_at, null);
  await assert.rejects(check(db), { message: 'SEED_HOUSEHOLD_NOT_FOUND' });

  await seed(db);
  const households = await qaHouseholds(db);
  assert.deepEqual(households.map((row) => row.closed), [true, false]);
  assert.deepEqual((await check(db)).filter((row) => !row.ok), []);
});
