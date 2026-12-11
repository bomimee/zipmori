import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const place = async (db, household, parent, name, kind = 'ROOM') => (await rpc(db,
  'select public.create_location($1, $2, $3, $4, $5, null) as result', [randomUUID(), household, parent, name, kind])).location_id;
const moveLocation = (db, household, location, version, parent, name, kind = 'BOX') => rpc(db,
  'select public.update_location($1, $2, $3, $4, $5, $6, $7, null) as result', [randomUUID(), household, location, version, parent, name, kind]);
const removeLocation = (db, household, location, version) => rpc(db,
  'select public.delete_location($1, $2, $3, $4) as result', [randomUUID(), household, location, version]);
const getLocation = async (db, household, location) =>
  (await db.query('select * from public.get_location($1, $2)', [household, location])).rows[0];
const listLocations = async (db, household, parent = null) =>
  (await db.query('select * from public.list_locations($1, $2)', [household, parent])).rows;

const blank = { category: 'OTHER', quantity: 1, description: null, brand: null, model: null, purchased: null, tags: [] };
const create = (db, request, household, location, name, fields = {}) => {
  const f = { ...blank, ...fields };
  return rpc(db, 'select public.create_item($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) as result',
    [request, household, location, name, f.category, f.quantity, f.description, f.brand, f.model, f.purchased, f.tags]);
};
const update = (db, request, household, item, version, location, name, fields = {}) => {
  const f = { ...blank, ...fields };
  return rpc(db, 'select public.update_item($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as result',
    [request, household, item, version, location, name, f.category, f.quantity, f.description, f.brand, f.model, f.purchased, f.tags]);
};
const move = (db, request, household, item, version, location) =>
  rpc(db, 'select public.move_item($1, $2, $3, $4, $5) as result', [request, household, item, version, location]);
const verify = (db, request, household, item, location) =>
  rpc(db, 'select public.verify_item_location($1, $2, $3, $4) as result', [request, household, item, location]);
const remove = (db, request, household, item, version) =>
  rpc(db, 'select public.delete_item($1, $2, $3, $4) as result', [request, household, item, version]);
const get = async (db, household, item) => (await db.query('select * from public.get_item($1, $2)', [household, item])).rows[0];
const list = async (db, household, {
  query = null, category = null, location = null, children = true, sort = 'UPDATED',
  afterUpdatedAt = null, afterName = null, afterId = null, limit = 50,
} = {}) => (await db.query('select * from public.list_items($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
  [household, query, category, location, children, sort, afterUpdatedAt, afterName, afterId, limit])).rows;
const names = (rows) => rows.map((row) => row.name);
const pathNames = (path) => path.map((entry) => entry.name);

test('items stay inside their household; anon, outsiders and removed members are refused', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '우리 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  const room = await asUser(db, owner, () => place(db, home, null, '거실'));
  const otherRoom = await asUser(db, outsider, () => place(db, other, null, '창고'));

  // P-02: a non-admin member stores and edits shared items.
  const item = await asUser(db, member, () => create(db, randomUUID(), home, room, '리모컨'));
  await asUser(db, owner, async () => {
    assert.deepEqual(names(await list(db, home)), ['리모컨']);
    assert.equal((await update(db, randomUUID(), home, item.item_id, 1, room, 'TV 리모컨')).version, 2);
  });

  await asUser(db, outsider, async () => {
    assert.deepEqual((await db.query('select id from public.items')).rows, []);
    await assert.rejects(list(db, home), code('42501'));
    await assert.rejects(get(db, home, item.item_id), code('42501'));
    await assert.rejects(create(db, randomUUID(), home, room, '침입'), code('42501'));
    await assert.rejects(move(db, randomUUID(), home, item.item_id, 2, room), code('42501'));
    await assert.rejects(verify(db, randomUUID(), home, item.item_id, room), code('42501'));
    await assert.rejects(remove(db, randomUUID(), home, item.item_id, 2), code('42501'));
    // Another household's location or item is never usable through one's own household.
    await assert.rejects(create(db, randomUUID(), other, room, '참조'), code('PT404', 'LOCATION_NOT_FOUND'));
    await assert.rejects(get(db, other, item.item_id), code('PT404'));
    await assert.rejects(move(db, randomUUID(), other, item.item_id, 2, otherRoom), code('PT404'));
    await assert.rejects(list(db, other, { location: room }), code('PT404', 'LOCATION_NOT_FOUND'));
    const own = await create(db, randomUUID(), other, otherRoom, '공구함');
    await assert.rejects(move(db, randomUUID(), other, own.item_id, 1, room), code('PT404', 'LOCATION_NOT_FOUND'));
    await assert.rejects(update(db, randomUUID(), other, own.item_id, 1, room, '공구함'), code('PT404', 'LOCATION_NOT_FOUND'));
    assert.deepEqual(names(await list(db, other)), ['공구함']);
  });
  // The composite foreign key holds even for writes that bypass the RPCs.
  await assert.rejects(db.query("insert into public.items (household_id, location_id, name) values ($1, $2, 'x')", [other, room]), code('23503'));

  await asUser(db, null, async () => {
    await assert.rejects(create(db, randomUUID(), home, room, '익명'), code('42501'));
    await assert.rejects(list(db, home), code('42501'));
    await assert.rejects(db.query('select * from public.items'), code('42501'));
  });
  await asUser(db, member, async () => {
    await assert.rejects(db.query("insert into public.items (household_id, location_id, name) values ($1, $2, '직접')", [home, room]), code('42501'));
    await assert.rejects(db.query("update public.items set name = '직접'"), code('42501'));
    await assert.rejects(db.query('delete from public.items'), code('42501'));
  });

  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, member]));
  await asUser(db, member, async () => {
    assert.deepEqual((await db.query('select id from public.items')).rows, []);
    await assert.rejects(list(db, home), code('42501'));
    await assert.rejects(get(db, home, item.item_id), code('42501'));
    await assert.rejects(create(db, randomUUID(), home, room, '제거 후'), code('42501'));
    await assert.rejects(move(db, randomUUID(), home, item.item_id, 2, room), code('42501'));
  });
});

test('TC-003/TC-004: a name and a location are enough; a missing location or bad field is refused', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '정리 가족'));
  await asUser(db, owner, async () => {
    const room = await place(db, home, null, '작은 방');
    const request = randomUUID();
    const saved = await create(db, request, home, room, '  여권  ');
    assert.deepEqual(await create(db, request, home, room, '여권'), saved, 'a retry returns the first receipt');
    await assert.rejects(create(db, request, home, room, '다른 물건'), code('PT409'));
    const item = await get(db, home, saved.item_id);
    assert.deepEqual({
      name: item.name, category: item.category, quantity: item.quantity, description: item.description, brand: item.brand,
      model_name: item.model_name, purchase_date: item.purchase_date, tags: item.tags, version: item.version,
      last_verified_by: item.last_verified_by, path: pathNames(item.location_path),
    }, {
      name: '여권', category: 'OTHER', quantity: 1, description: null, brand: null, model_name: null, purchase_date: null,
      tags: [], version: 1, last_verified_by: owner, path: ['작은 방'],
    });
    assert.ok(item.last_verified_at instanceof Date);

    await assert.rejects(create(db, randomUUID(), home, null, '장소 없음'), code('22023', 'LOCATION_REQUIRED'));
    for (const [name, fields] of [['', {}], ['   ', {}], ['가'.repeat(101), {}], ['물건', { category: 'FOOD' }],
      ['물건', { category: null }], ['물건', { quantity: -1 }], ['물건', { quantity: 1000000 }], ['물건', { quantity: null }],
      ['물건', { description: '가'.repeat(1001) }], ['물건', { brand: '가'.repeat(101) }], ['물건', { model: '가'.repeat(101) }],
      ['물건', { tags: Array.from({ length: 11 }, (_, i) => `태그${i}`) }], ['물건', { tags: ['가'.repeat(31)] }]]) {
      await assert.rejects(create(db, randomUUID(), home, room, name, fields), code('22023', 'VALIDATION_ERROR'), JSON.stringify([name, fields]));
    }

    const full = await create(db, randomUUID(), home, room, '가'.repeat(100), {
      category: 'APPLIANCE', quantity: 999999, description: ' 설명 ', brand: ' 브랜드 ', model: ' M-1 ', purchased: '2026-03-01',
      tags: [' 겨울 ', '', '겨울', 'Kitchen', 'kitchen', '가'.repeat(30)],
    });
    const stored = await get(db, home, full.item_id);
    assert.deepEqual([stored.description, stored.brand, stored.model_name, stored.quantity, stored.tags],
      ['설명', '브랜드', 'M-1', 999999, ['겨울', 'Kitchen', '가'.repeat(30)]]);
    assert.equal(stored.purchase_date.toISOString().slice(0, 10), '2026-03-01');
  });
});

test('edits, moves and deletes check versions; verification checks the location just read', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '이사 가족'));
  await addMember(db, home, member);
  const [kitchen, garage] = await asUser(db, owner, async () => [await place(db, home, null, '주방'), await place(db, home, null, '차고')]);
  const item = await asUser(db, owner, () => create(db, randomUUID(), home, kitchen, '전기 포트'));

  await asUser(db, member, async () => {
    const edit = randomUUID();
    const edited = await update(db, edit, home, item.item_id, 1, kitchen, '전기 포트', { quantity: 2 });
    assert.equal(edited.version, 2);
    assert.deepEqual(await update(db, edit, home, item.item_id, 1, kitchen, '전기 포트', { quantity: 2 }), edited);
    assert.equal((await get(db, home, item.item_id)).last_verified_by, owner, 'an edit in place keeps the last check');

    // Two people moving the same item: the second, stale move is refused.
    const moved = await move(db, randomUUID(), home, item.item_id, 2, garage);
    assert.equal(moved.version, 3);
    const after = await get(db, home, item.item_id);
    assert.deepEqual([pathNames(after.location_path), after.last_verified_by], [['차고'], member]);
  });
  await asUser(db, owner, async () => {
    await assert.rejects(move(db, randomUUID(), home, item.item_id, 2, kitchen), code('PT409', 'ITEM_CHANGED'));
    await assert.rejects(update(db, randomUUID(), home, item.item_id, 2, kitchen, '늦은 수정'), code('PT409', 'ITEM_CHANGED'));
    // Verifying the location shown before someone moved it is refused.
    await assert.rejects(verify(db, randomUUID(), home, item.item_id, kitchen), code('PT409', 'ITEM_MOVED'));
    const check = randomUUID();
    const verified = await verify(db, check, home, item.item_id, garage);
    assert.equal(verified.version, 3, 'verification does not change the content version');
    assert.deepEqual(await verify(db, check, home, item.item_id, garage), verified);
    const current = await get(db, home, item.item_id);
    assert.deepEqual([current.version, current.last_verified_by], [3, owner]);
    assert.equal((await update(db, randomUUID(), home, item.item_id, 3, garage, '전기 포트')).version, 4, 'an open edit survives a verification');

    // An edit that changes the location records the editor as the last one who checked it.
    await update(db, randomUUID(), home, item.item_id, 4, kitchen, '전기 포트');
    assert.deepEqual(pathNames((await get(db, home, item.item_id)).location_path), ['주방']);

    await assert.rejects(remove(db, randomUUID(), home, item.item_id, 4), code('PT409', 'ITEM_CHANGED'));
    const deletion = randomUUID();
    const deleted = await remove(db, deletion, home, item.item_id, 5);
    assert.deepEqual(deleted, { household_id: home, item_id: item.item_id, version: 6, deleted: true });
    assert.deepEqual(await remove(db, deletion, home, item.item_id, 5), deleted);
    await assert.rejects(get(db, home, item.item_id), code('PT404'));
    assert.deepEqual(await list(db, home), []);
    await assert.rejects(move(db, randomUUID(), home, item.item_id, 6, garage), code('PT404'));
    await assert.rejects(verify(db, randomUUID(), home, item.item_id, kitchen), code('PT404'));
    await assert.rejects(remove(db, randomUUID(), home, item.item_id, 6), code('PT404'));
  });
});

test('TC-007: moving a box moves its contents; locations count items and refuse deletion while holding any', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '상자 가족'));
  await asUser(db, owner, async () => {
    const attic = await place(db, home, null, '다락');
    const storage = await place(db, home, null, '창고');
    const box = await place(db, home, attic, '겨울 상자', 'BOX');
    const pouch = await place(db, home, box, '파우치', 'BOX');
    const scarf = await create(db, randomUUID(), home, box, '목도리');
    await create(db, randomUUID(), home, box, '장갑');
    await create(db, randomUUID(), home, pouch, '핫팩');
    const loose = await create(db, randomUUID(), home, attic, '선풍기');

    const counts = (row) => [row.name, row.child_count, row.item_count, row.total_item_count];
    assert.deepEqual((await listLocations(db, home)).map(counts), [['다락', 1, 1, 4], ['창고', 0, 0, 0]]);
    assert.deepEqual(counts(await getLocation(db, home, box)), ['겨울 상자', 1, 2, 3]);

    const before = await get(db, home, scarf.item_id);
    await moveLocation(db, home, box, 1, storage, '겨울 상자');
    const after = await get(db, home, scarf.item_id);
    assert.deepEqual(pathNames(after.location_path), ['창고', '겨울 상자']);
    assert.equal(after.version, before.version, 'the item itself did not change');
    const pouchItems = await list(db, home, { location: storage });
    assert.deepEqual(names(pouchItems).sort(), ['목도리', '장갑', '핫팩']);
    assert.deepEqual(pathNames(pouchItems.find((row) => row.name === '핫팩').location_path), ['창고', '겨울 상자', '파우치']);
    assert.deepEqual((await listLocations(db, home)).map(counts), [['다락', 0, 1, 1], ['창고', 1, 0, 3]]);

    // P-06: an item keeps its location from being deleted; deleted locations take no items.
    await assert.rejects(removeLocation(db, home, attic, 1), code('22023', 'LOCATION_NOT_EMPTY'));
    await move(db, randomUUID(), home, loose.item_id, 1, storage);
    await removeLocation(db, home, attic, 1);
    await assert.rejects(create(db, randomUUID(), home, attic, '되살리기'), code('PT404', 'LOCATION_NOT_FOUND'));
    await assert.rejects(move(db, randomUUID(), home, loose.item_id, 2, attic), code('PT404', 'LOCATION_NOT_FOUND'));
    await assert.rejects(list(db, home, { location: attic }), code('PT404', 'LOCATION_NOT_FOUND'));
    // Deleted items no longer count or block.
    const [single] = await list(db, home, { location: pouch });
    await remove(db, randomUUID(), home, single.id, single.version);
    assert.deepEqual(counts(await getLocation(db, home, pouch)), ['파우치', 0, 0, 0]);
    await removeLocation(db, home, pouch, 1);
  });
});

test('ITM-001 searches name, brand, model and tags; filters; pages in both sort orders with a total', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '검색 가족'));
  await asUser(db, owner, async () => {
    const living = await place(db, home, null, '거실');
    const cabinet = await place(db, home, living, '수납장', 'FURNITURE');
    const bath = await place(db, home, null, '욕실');
    await create(db, randomUUID(), home, living, '공기청정기', { category: 'APPLIANCE', brand: '맑음전자', model: 'AC-100' });
    await create(db, randomUUID(), home, cabinet, '필터', { category: 'APPLIANCE', tags: ['공기청정기 소모품'] });
    await create(db, randomUUID(), home, cabinet, '건전지', { category: 'LIVING' });
    await create(db, randomUUID(), home, bath, '칫솔', { category: 'HEALTH' });

    assert.deepEqual(names(await list(db, home, { query: ' 공기청정기 ', sort: 'NAME' })), ['공기청정기', '필터']);
    assert.deepEqual(names(await list(db, home, { query: '맑음' })), ['공기청정기']);
    assert.deepEqual(names(await list(db, home, { query: 'ac-1' })), ['공기청정기']);
    assert.deepEqual(names(await list(db, home, { category: 'APPLIANCE', sort: 'NAME' })), ['공기청정기', '필터']);
    assert.deepEqual(names(await list(db, home, { location: living, sort: 'NAME' })), ['건전지', '공기청정기', '필터']);
    assert.deepEqual(names(await list(db, home, { location: living, children: false })), ['공기청정기']);
    assert.deepEqual(names(await list(db, home, { query: '없는 물건' })), []);

    // Newest change first; an edit moves an item to the top.
    const recent = await list(db, home);
    assert.deepEqual(names(recent), ['칫솔', '건전지', '필터', '공기청정기']);
    assert.ok(recent.every((row) => row.total_count === 4));
    const purifier = recent[3];
    await update(db, randomUUID(), home, purifier.id, 1, living, '공기청정기', { category: 'APPLIANCE', brand: '맑음전자', model: 'AC-100' });
    const first = await list(db, home, { limit: 2 });
    assert.deepEqual(names(first), ['공기청정기', '칫솔']);
    const second = await list(db, home, { limit: 2, afterUpdatedAt: first[1].updated_at, afterId: first[1].id });
    assert.deepEqual(names(second), ['건전지', '필터']);
    assert.equal(second[0].total_count, 4, 'the total ignores the page cursor');

    const byName = await list(db, home, { sort: 'NAME', limit: 3 });
    assert.deepEqual(names(byName), ['건전지', '공기청정기', '칫솔']);
    const rest = await list(db, home, { sort: 'NAME', limit: 3, afterName: byName[2].name, afterId: byName[2].id });
    assert.deepEqual(names(rest), ['필터']);
    assert.deepEqual(pathNames(rest[0].location_path), ['거실', '수납장']);

    for (const options of [{ limit: 0 }, { limit: 51 }, { sort: 'OLDEST' }, { category: 'FOOD' }, { query: '가'.repeat(101) },
      { afterId: purifier.id }, { afterName: '가', afterId: purifier.id }, { sort: 'NAME', afterUpdatedAt: new Date(), afterId: purifier.id },
      { children: null }]) {
      await assert.rejects(list(db, home, options), code('22023'), JSON.stringify(options));
    }
    await assert.rejects(list(db, home, { location: randomUUID() }), code('PT404', 'LOCATION_NOT_FOUND'));
    await assert.rejects(get(db, home, randomUUID()), code('PT404'));
  });
});

test('a failed receipt write rolls back item writes', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '롤백 가족'));
  const [room, other, item] = await asUser(db, owner, async () => {
    const first = await place(db, home, null, '방');
    const second = await place(db, home, null, '창고');
    return [first, second, (await create(db, randomUUID(), home, first, '가방')).item_id];
  });
  await db.exec(`create function public.test_fail_item_receipt() returns trigger language plpgsql as $$
    begin if new.command like '%item%' then raise exception 'fixture failure'; end if; return new; end;
  $$;
  create trigger test_fail_item_receipt before insert on zipmori_private.commands
    for each row execute function public.test_fail_item_receipt();`);

  const request = randomUUID();
  await asUser(db, owner, async () => {
    await assert.rejects(create(db, request, home, room, '새 물건'), code('P0001'));
    await assert.rejects(update(db, randomUUID(), home, item, 1, other, '바뀐 가방'), code('P0001'));
    await assert.rejects(move(db, randomUUID(), home, item, 1, other), code('P0001'));
    await assert.rejects(verify(db, randomUUID(), home, item, room), code('P0001'));
    await assert.rejects(remove(db, randomUUID(), home, item, 1), code('P0001'));
  });
  const rows = (await db.query('select name, location_id, version, deleted_at from public.items')).rows;
  assert.deepEqual(rows, [{ name: '가방', location_id: room, version: 1, deleted_at: null }]);

  await db.exec('drop trigger test_fail_item_receipt on zipmori_private.commands');
  await asUser(db, owner, async () => {
    const created = await create(db, request, home, room, '새 물건');
    assert.equal((await get(db, home, created.item_id)).name, '새 물건');
  });
});
