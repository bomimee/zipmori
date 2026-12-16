// S21-D: the household's room decorated with its unlocked stickers. Any active member places, moves, flips and puts
// back any sticker, as they last saw it; who placed and who changed it last are kept, and go with a deleted account.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const place = (db, user, home, sticker, x, y, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.place_sticker($1, $2, $3, $4, $5) as result', [request, home, sticker, x, y]));
const move = (db, user, home, sticker, version, x, y, flipped = false, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.move_sticker($1, $2, $3, $4, $5, $6, $7) as result', [request, home, sticker, version, x, y, flipped]));
const remove = (db, user, home, sticker, version, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.remove_sticker($1, $2, $3, $4) as result', [request, home, sticker, version]));
const room = (db, user, home) => asUser(db, user, async () => (await db.query(
  'select sticker_id as id, x, y, flipped, placed_by, updated_by, version from public.list_room_stickers($1)', [home])).rows);
// Hearts straight into the ledger (the owner role), as S21-C's commands would have earned them.
const earn = (db, home, hearts) => db.query(`insert into zipmori_private.heart_awards (household_id, source_type, source_id, hearts, earned_on)
  select $1, 'TASK', gen_random_uuid(), 1, current_date from generate_series(1, $2)`, [home, hearts]);

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '꾸미기 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  return { db, home, other };
}

test('members place unlocked stickers once each, move and flip them as they saw them, and put them back', async (t) => {
  const { db, home, other } = await family(t);
  assert.deepEqual(await room(db, member, home), [], 'an empty room to start');

  // The first sticker is there from the start; the next ones need hearts.
  const request = randomUUID();
  const placed = await place(db, owner, home, 'plant', 20, 70, request);
  assert.deepEqual(placed, { household_id: home, sticker_id: 'plant', x: 20, y: 70, flipped: false, version: 1 });
  assert.deepEqual(await place(db, owner, home, 'plant', 20, 70, request), placed, 'a retry returns the first receipt');
  await assert.rejects(place(db, owner, home, 'plant', 30, 70, request), code('PT409', 'CONFLICT'));
  await assert.rejects(place(db, member, home, 'plant', 50, 50), code('PT409', 'ALREADY_PLACED'), 'each sticker is in the room once');
  await assert.rejects(place(db, member, home, 'frame', 50, 30), code('PT409', 'STICKER_LOCKED'));
  await earn(db, home, 5);
  await place(db, member, home, 'frame', 50, 30);
  await assert.rejects(place(db, member, home, 'lamp', 50, 30), code('PT409', 'STICKER_LOCKED'));
  for (const [sticker, x, y] of [['spaceship', 1, 1], ['plant', -1, 50], ['plant', 50, 101], [null, 1, 1], ['plant', null, 1]]) {
    await assert.rejects(place(db, member, home, sticker, x, y), code('22023', 'VALIDATION_ERROR'), JSON.stringify([sticker, x, y]));
  }

  // Anyone in the household moves anyone's sticker; the one who placed it stays, the last mover is recorded.
  const moved = await move(db, guest, home, 'plant', 1, 80, 75, true);
  assert.deepEqual(moved, { household_id: home, sticker_id: 'plant', x: 80, y: 75, flipped: true, version: 2 });
  await assert.rejects(move(db, member, home, 'plant', 1, 10, 10), code('PT409', 'STICKER_CHANGED'), 'a move from an older view is refused');
  await assert.rejects(move(db, member, home, 'lamp', 1, 10, 10), code('PT404', 'NOT_FOUND'));
  await assert.rejects(move(db, member, home, 'plant', 2, 10, 101), code('22023', 'VALIDATION_ERROR'));
  assert.deepEqual(await room(db, member, home), [
    { id: 'plant', x: 80, y: 75, flipped: true, placed_by: owner, updated_by: guest, version: 2 },
    { id: 'frame', x: 50, y: 30, flipped: false, placed_by: member, updated_by: member, version: 1 },
  ], 'earliest placed first, so later ones are drawn on top');

  // Putting back: as last seen, once; the sticker can be placed again.
  await assert.rejects(remove(db, member, home, 'plant', 1), code('PT409', 'STICKER_CHANGED'));
  const back = randomUUID();
  assert.deepEqual(await remove(db, member, home, 'plant', 2, back), { household_id: home, sticker_id: 'plant', removed: true });
  assert.deepEqual(await remove(db, member, home, 'plant', 2, back), { household_id: home, sticker_id: 'plant', removed: true });
  await assert.rejects(remove(db, owner, home, 'plant', 2), code('PT404', 'NOT_FOUND'));
  assert.deepEqual((await room(db, owner, home)).map((row) => row.id), ['frame']);
  assert.equal((await place(db, owner, home, 'plant', 10, 90)).version, 1);

  // A sticker stays in the room when the hearts that unlocked it are given back.
  await db.query("delete from zipmori_private.heart_awards where household_id = $1", [home]);
  assert.deepEqual((await room(db, owner, home)).map((row) => row.id), ['frame', 'plant']);
  assert.equal((await move(db, owner, home, 'frame', 1, 55, 35)).version, 2);
  assert.deepEqual(await room(db, outsider, other), [], 'the other household has its own room');
});

test('only active members see or change the room; leavers keep their mark, a deleted account goes', async (t) => {
  const { db, home, other } = await family(t);
  await place(db, guest, home, 'plant', 40, 60);
  for (const attempt of [() => room(db, outsider, home), () => place(db, outsider, home, 'plant', 1, 1),
    () => move(db, outsider, home, 'plant', 1, 1, 1), () => remove(db, outsider, home, 'plant', 1)]) {
    await assert.rejects(attempt(), (error) => error.code === '42501');
  }
  await assert.rejects(room(db, owner, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(room(db, null, home), code('42501'), 'anon cannot call it');
  await assert.rejects(place(db, null, home, 'plant', 1, 1), (error) => ['42501', '28000'].includes(error.code));
  await asUser(db, member, async () => {
    await assert.rejects(db.query('select * from zipmori_private.room_stickers'), code('42501'));
    await assert.rejects(db.query("update zipmori_private.room_stickers set x = 1"), code('42501'));
  });

  // The guest leaves: the sticker they placed stays with their id; they no longer read or change the room.
  await asUser(db, guest, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), home]));
  assert.deepEqual((await room(db, owner, home)).map((row) => [row.id, row.placed_by]), [['plant', guest]]);
  await assert.rejects(room(db, guest, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(move(db, guest, home, 'plant', 1, 1, 1), (error) => error.code === '42501');
  // Their Auth account deleted (as account-purge does last): the room keeps the sticker without naming them.
  await db.query('delete from auth.users where id = $1', [guest]);
  assert.deepEqual((await room(db, owner, home)).map((row) => [row.id, row.placed_by, row.updated_by]), [['plant', null, null]]);
  // A closed household's room is gone for its last member too.
  await asUser(db, outsider, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), other]));
  await assert.rejects(room(db, outsider, other), code('42501', 'NOT_MEMBER'));
});
