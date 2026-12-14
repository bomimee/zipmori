import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const place = async (db, household, name, kind = 'BOX', parent = null) => (await rpc(db,
  'select public.create_location($1, $2, $3, $4, $5, null) as result', [randomUUID(), household, parent, name, kind])).location_id;
const batch = (db, request, household, location, names, category = 'OTHER') =>
  rpc(db, 'select public.create_items_in_box($1, $2, $3, $4, $5) as result', [request, household, location, names, category]);
const itemsIn = async (db, location) =>
  (await db.query('select name, category, quantity, last_verified_by from public.items where location_id = $1 and deleted_at is null order by name', [location])).rows;
const count = async (db) => Number((await db.query('select count(*) from public.items')).rows[0].count);
const names = (n, prefix = '물건') => Array.from({ length: n }, (_, i) => `${prefix} ${String(i + 1).padStart(2, '0')}`);

test('TC-006: ten names go into one box at once with a common category; a retry stores them once', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '이사 가족'));
  await addMember(db, home, member);
  const box = await asUser(db, owner, () => place(db, home, '겨울옷 상자'));
  await asUser(db, member, async () => {
    const request = randomUUID();
    const receipt = await batch(db, request, home, box, names(10, '스웨터'), 'CLOTHING');
    assert.equal(receipt.count, 10);
    assert.equal(receipt.item_ids.length, 10);
    assert.deepEqual(await batch(db, request, home, box, names(10, '스웨터'), 'CLOTHING'), receipt, 'a retry returns the first receipt');
    await assert.rejects(batch(db, request, home, box, names(9, '스웨터'), 'CLOTHING'), code('PT409'));
    const stored = await itemsIn(db, box);
    assert.equal(stored.length, 10);
    assert.ok(stored.every((row) => row.category === 'CLOTHING' && row.quantity === 1 && row.last_verified_by === member));
    const [location] = (await db.query('select item_count, total_item_count from public.get_location($1, $2)', [home, box])).rows;
    assert.deepEqual([location.item_count, location.total_item_count], [10, 10]);
  });
});

test('0, 1, 50 and 51 names; blank lines are the app\'s to drop and one bad name refuses the whole batch', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '경계 가족'));
  await asUser(db, owner, async () => {
    const box = await place(db, home, '상자');
    await assert.rejects(batch(db, randomUUID(), home, box, []), code('22023', 'BATCH_EMPTY'));
    await assert.rejects(batch(db, randomUUID(), home, box, null), code('22023', 'VALIDATION_ERROR'));
    assert.equal((await batch(db, randomUUID(), home, box, ['  여권  '])).count, 1);
    assert.deepEqual((await itemsIn(db, box)).map((row) => row.name), ['여권']);
    assert.equal((await batch(db, randomUUID(), home, box, names(50))).count, 50);
    const before = await count(db);
    await assert.rejects(batch(db, randomUUID(), home, box, names(51)), code('22023', 'BATCH_TOO_LARGE'));
    for (const bad of [[...names(9), '   '], [...names(9), ''], [...names(9), '가'.repeat(101)], [...names(9), null]]) {
      await assert.rejects(batch(db, randomUUID(), home, box, bad), code('22023', 'VALIDATION_ERROR'));
    }
    await assert.rejects(batch(db, randomUUID(), home, box, names(2), 'FOOD'), code('22023', 'VALIDATION_ERROR'));
    assert.equal(await count(db), before, 'nothing of a refused batch is stored');
    // 100 characters is the limit, counted as characters.
    assert.equal((await batch(db, randomUUID(), home, box, ['📦'.repeat(100), '같은 이름', '같은 이름'])).count, 3);
  });
});

test('only a live BOX of the caller\'s household takes a batch; outsiders, anon and direct writes are refused', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '상자 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  const { room, box, gone } = await asUser(db, owner, async () => {
    const roomId = await place(db, home, '거실', 'ROOM');
    const boxId = await place(db, home, '공구 상자', 'BOX', roomId);
    const goneId = await place(db, home, '버린 상자');
    const [current] = (await db.query('select version from public.locations where id = $1', [goneId])).rows;
    await rpc(db, 'select public.delete_location($1, $2, $3, $4) as result', [randomUUID(), home, goneId, current.version]);
    return { room: roomId, box: boxId, gone: goneId };
  });
  await asUser(db, owner, async () => {
    await assert.rejects(batch(db, randomUUID(), home, room, names(2)), code('22023', 'BOX_REQUIRED'));
    await assert.rejects(batch(db, randomUUID(), home, gone, names(2)), code('PT404', 'LOCATION_NOT_FOUND'));
    await assert.rejects(batch(db, randomUUID(), home, null, names(2)), code('22023', 'LOCATION_REQUIRED'));
  });
  await asUser(db, outsider, async () => {
    await assert.rejects(batch(db, randomUUID(), home, box, names(2)), code('42501'));
    await assert.rejects(batch(db, randomUUID(), other, box, names(2)), code('PT404', 'LOCATION_NOT_FOUND'));
  });
  await asUser(db, null, async () => {
    await assert.rejects(batch(db, randomUUID(), home, box, names(2)), code('42501'));
  });
  assert.equal(await count(db), 0);

  // TC-007 with a batch: moving the box carries its contents' paths along.
  await asUser(db, owner, async () => {
    await batch(db, randomUUID(), home, box, ['망치', '드라이버']);
    const target = await place(db, home, '창고', 'ROOM');
    const [current] = (await db.query('select version from public.locations where id = $1', [box])).rows;
    await rpc(db, 'select public.update_location($1, $2, $3, $4, $5, $6, $7, null) as result',
      [randomUUID(), home, box, current.version, target, '공구 상자', 'BOX']);
    const { rows } = await db.query('select name, location_path from public.list_items($1, null, null, $2, true, $3, null, null, null, 50)', [home, target, 'NAME']);
    assert.deepEqual(rows.map((row) => [row.name, row.location_path.map((entry) => entry.name)]),
      [['드라이버', ['창고', '공구 상자']], ['망치', ['창고', '공구 상자']]]);
  });
});

test('a failed receipt write stores none of the batch', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '롤백 가족'));
  const box = await asUser(db, owner, () => place(db, home, '상자'));
  await db.exec(`create function public.test_fail_batch_receipt() returns trigger language plpgsql as $$
    begin if new.command = 'create_items_in_box' then raise exception 'fixture failure'; end if; return new; end;
  $$;
  create trigger test_fail_batch_receipt before insert on zipmori_private.commands
    for each row execute function public.test_fail_batch_receipt();`);
  await asUser(db, owner, async () => {
    await assert.rejects(batch(db, randomUUID(), home, box, names(10)), code('P0001'));
  });
  assert.equal(await count(db), 0);
});
