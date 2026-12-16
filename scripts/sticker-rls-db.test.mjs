// S21-E: the hearts, sticker and room tables have row level security on and no policy, like every other
// zipmori_private table. A table privilege granted by mistake then shows an app role no row, while the commands,
// which read and write the tables as their owner, work as before.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, createHousehold, member, outsider, owner, rpc, setupBefore } from './db-harness.mjs';

const migration = '20261216000500_sticker_tables_rls.sql';
const tables = ['stickers', 'heart_awards', 'household_stickers', 'room_stickers'];

// Rows each table shows the user straight, past the commands.
const visible = (db, user) => asUser(db, user, async () => {
  const counts = {};
  for (const table of tables) {
    counts[table] = Number((await db.query(`select count(*) as n from zipmori_private.${table}`)).rows[0].n);
  }
  return counts;
});
const book = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_sticker_book($1) as book', [home])).rows[0].book);
const room = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select sticker_id as id, version from public.list_room_stickers($1)', [home])).rows);
const finishTask = async (db, user, home) => {
  const { occurrence_id: occurrence } = await asUser(db, user, () => rpc(db,
    'select public.create_task($1, $2, $3, null, $4, null, null, $5, null, true) as result',
    [randomUUID(), home, '빨래 개기', 'NORMAL', [user]]));
  await asUser(db, user, () => rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result',
    [randomUUID(), home, occurrence, 'COMPLETE']));
};

test('a mistaken table grant shows no row once RLS is on, and the commands still read and write the tables', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '스티커 가족'));
  await addMember(db, home, member);
  await finishTask(db, owner, home);
  await asUser(db, owner, () => rpc(db, 'select public.place_sticker($1, $2, $3, $4, $5) as result',
    [randomUUID(), home, 'plant', 20, 70]));

  // The grant a later migration might add by mistake.
  await db.exec(`grant select on ${tables.map((name) => `zipmori_private.${name}`).join(', ')} to authenticated`);
  const before = await visible(db, outsider);
  assert.deepEqual(before, { stickers: 12, heart_awards: 1, household_stickers: 0, room_stickers: 1 },
    'before this migration the grant alone shows another family\'s hearts and room');

  await applyRest();
  for (const user of [outsider, member, owner]) {
    assert.deepEqual(await visible(db, user), { stickers: 0, heart_awards: 0, household_stickers: 0, room_stickers: 0 });
  }

  // The commands read and write as the tables' owner, so members see the same book and room as before.
  await finishTask(db, member, home);
  const value = await book(db, member, home);
  assert.equal(value.hearts, 2);
  assert.equal(value.stickers.length, 12);
  const [{ version }] = await room(db, member, home);
  await asUser(db, member, () => rpc(db, 'select public.move_sticker($1, $2, $3, $4, $5, $6, $7) as result',
    [randomUUID(), home, 'plant', version, 30, 70, true]));
  assert.deepEqual(await room(db, owner, home), [{ id: 'plant', version: 2 }]);
});

test('every zipmori_private table has RLS on, the four sticker tables with no policy', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  await applyRest();
  const { rows } = await db.query(`select c.relname as name, c.relrowsecurity as rls,
      (select count(*) from pg_policy p where p.polrelid = c.oid)::int as policies
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'zipmori_private' and c.relkind in ('r', 'p') order by 1`);
  assert.deepEqual(rows.filter((row) => !row.rls).map((row) => row.name), []);
  assert.deepEqual(rows.filter((row) => tables.includes(row.name)).map((row) => [row.name, row.policies]),
    [['heart_awards', 0], ['household_stickers', 0], ['room_stickers', 0], ['stickers', 0]]);
});
