import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { asUser, code, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const createHousehold = (db, name) => rpc(db, 'select public.create_household($1, $2) as result', [randomUUID(), name]);
const create = (db, request, household, parent, name, kind = 'ROOM', description = null) =>
  rpc(db, 'select public.create_location($1, $2, $3, $4, $5, $6) as result', [request, household, parent, name, kind, description]);
const update = (db, request, household, location, version, parent, name, kind = 'ROOM', description = null) =>
  rpc(db, 'select public.update_location($1, $2, $3, $4, $5, $6, $7, $8) as result',
    [request, household, location, version, parent, name, kind, description]);
const remove = (db, request, household, location, version) =>
  rpc(db, 'select public.delete_location($1, $2, $3, $4) as result', [request, household, location, version]);
const list = async (db, household, { parent = null, query = null, afterName = null, afterId = null, limit = 50 } = {}) =>
  (await db.query('select * from public.list_locations($1, $2, $3, $4, $5, $6)',
    [household, parent, query, afterName, afterId, limit])).rows;
const get = async (db, household, location) =>
  (await db.query('select * from public.get_location($1, $2)', [household, location])).rows[0];
const names = (rows) => rows.map((row) => row.name);

// Adds `user` to `household` as a MEMBER through the real invite commands.
async function addMember(db, household, user) {
  const token = randomBytes(32).toString('hex');
  await asUser(db, owner, () => rpc(db, 'select public.issue_household_invite($1, $2, $3) as result', [randomUUID(), household, token]));
  await asUser(db, user, () => rpc(db, 'select public.join_household($1, $2) as result', [randomUUID(), token]));
}

// Creates a chain of locations, each under the previous one, and returns their ids.
async function chain(db, household, parent, labels) {
  const ids = [];
  for (const label of labels) {
    ids.push((await create(db, randomUUID(), household, ids.at(-1) ?? parent, label)).location_id);
  }
  return ids;
}

test('household members share one hierarchy; other households, anon and removed members are refused', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '우리 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);

  const living = await asUser(db, owner, () => create(db, randomUUID(), home, null, '거실'));
  // P-02: active non-admin members edit shared locations too.
  const shelf = await asUser(db, member, async () => {
    const created = await create(db, randomUUID(), home, living.location_id, '책장', 'FURNITURE', '  위 칸은 책  ');
    const [top] = await list(db, home);
    assert.deepEqual({ name: top.name, child_count: top.child_count, path: top.path }, { name: '거실', child_count: 1, path: [] });
    const [child] = await list(db, home, { parent: living.location_id });
    assert.deepEqual(child.path, [{ id: living.location_id, name: '거실' }]);
    assert.equal(child.description, '위 칸은 책');
    assert.equal(child.kind, 'FURNITURE');
    return created;
  });

  await asUser(db, outsider, async () => {
    assert.deepEqual((await db.query('select id from public.locations')).rows, []);
    await assert.rejects(list(db, home), code('42501'));
    await assert.rejects(get(db, home, living.location_id), code('42501'));
    await assert.rejects(create(db, randomUUID(), home, null, '침입'), code('42501'));
    await assert.rejects(update(db, randomUUID(), home, living.location_id, 1, null, '변경'), code('42501'));
    await assert.rejects(remove(db, randomUUID(), home, shelf.location_id, 1), code('42501'));
    // Another household's location never becomes visible or usable through one's own household.
    await assert.rejects(create(db, randomUUID(), other, living.location_id, '참조'), code('PT404', 'PARENT_NOT_FOUND'));
    await assert.rejects(get(db, other, living.location_id), code('PT404'));
    await assert.rejects(update(db, randomUUID(), other, living.location_id, 1, null, '변경'), code('PT404'));
    await assert.rejects(remove(db, randomUUID(), other, living.location_id, 1), code('PT404'));
    const own = await create(db, randomUUID(), other, null, '창고');
    await assert.rejects(update(db, randomUUID(), other, own.location_id, 1, living.location_id, '창고'), code('PT404', 'PARENT_NOT_FOUND'));
    assert.deepEqual(names(await list(db, other)), ['창고']);
  });
  // The composite foreign key holds even for writes that bypass the RPCs.
  await assert.rejects(db.query("insert into public.locations (household_id, parent_id, name, kind) values ($1, $2, 'x', 'ROOM')",
    [other, living.location_id]), code('23503'));

  await asUser(db, null, async () => {
    await assert.rejects(create(db, randomUUID(), home, null, '익명'), code('42501'));
    await assert.rejects(list(db, home), code('42501'));
    await assert.rejects(db.query('select * from public.locations'), code('42501'));
  });
  await asUser(db, member, async () => {
    await assert.rejects(db.query("insert into public.locations (household_id, name, kind) values ($1, '직접', 'ROOM')", [home]), code('42501'));
    await assert.rejects(db.query("update public.locations set name = '직접'"), code('42501'));
    await assert.rejects(db.query('delete from public.locations'), code('42501'));
    await assert.rejects(db.query('select public.create_location($1, $2, null, $3, $4, null)', [null, home, '요청 없음', 'ROOM']), code('22023'));
  });

  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, member]));
  await asUser(db, member, async () => {
    assert.deepEqual((await db.query('select id from public.locations')).rows, []);
    await assert.rejects(list(db, home), code('42501'));
    await assert.rejects(create(db, randomUUID(), home, null, '제거 후'), code('42501'));
    await assert.rejects(update(db, randomUUID(), home, shelf.location_id, 1, living.location_id, '책장'), code('42501'));
  });
  assert.equal((await db.query('select count(*)::int as count from public.locations where household_id = $1', [home])).rows[0].count, 2);
});

test('TC-005: moves under itself or a descendant, and depth beyond 6 levels, are refused without changes', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '이사 준비'));
  await asUser(db, owner, async () => {
    const levels = await chain(db, home, null, ['집', '안방', '옷장', '서랍장', '서랍', '상자']);
    await assert.rejects(create(db, randomUUID(), home, levels[5], '7단계'), code('22023', 'LOCATION_TOO_DEEP'));

    await assert.rejects(update(db, randomUUID(), home, levels[0], 1, levels[2], '집'), code('22023', 'LOCATION_CYCLE'));
    await assert.rejects(update(db, randomUUID(), home, levels[1], 1, levels[5], '안방'), code('22023', 'LOCATION_CYCLE'));
    await assert.rejects(update(db, randomUUID(), home, levels[2], 1, levels[2], '옷장'), code('22023', 'LOCATION_CYCLE'));

    // A two-level subtree fits under level 4 (4 + 2 = 6) but not under level 5.
    const [box, pouch] = await chain(db, home, null, ['보관함', '파우치']);
    await assert.rejects(update(db, randomUUID(), home, box, 1, levels[4], '보관함'), code('22023', 'LOCATION_TOO_DEEP'));
    assert.equal((await update(db, randomUUID(), home, box, 1, levels[3], '보관함')).version, 2);
    const moved = await get(db, home, pouch);
    assert.deepEqual(moved.path.map((entry) => entry.name), ['집', '안방', '옷장', '서랍장', '보관함']);
    assert.equal(moved.version, 1, 'descendants keep their own version when an ancestor moves');
    await assert.rejects(create(db, randomUUID(), home, pouch, '7단계'), code('22023', 'LOCATION_TOO_DEEP'));

    for (const id of levels.slice(0, 3)) assert.equal((await get(db, home, id)).version, 1);
    assert.equal((await get(db, home, levels[1])).parent_id, levels[0]);
    assert.equal((await update(db, randomUUID(), home, box, 2, null, '보관함')).version, 3);
    assert.deepEqual((await get(db, home, pouch)).path.map((entry) => entry.name), ['보관함']);
  });
  await assert.rejects(db.query('update public.locations set parent_id = id'), code('23514'));
});

test('edits check versions, retries return receipts and non-empty locations cannot be deleted', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '정리 가족'));
  await asUser(db, owner, async () => {
    const request = randomUUID();
    const room = await create(db, request, home, null, '  작은 방  ', 'ROOM', '   ');
    assert.deepEqual(await create(db, request, home, null, '작은 방', 'ROOM', null), room);
    await assert.rejects(create(db, request, home, null, '다른 방'), code('PT409'));
    assert.deepEqual({ ...(await get(db, home, room.location_id)) }, {
      id: room.location_id, parent_id: null, name: '작은 방', kind: 'ROOM', description: null, version: 1, child_count: 0, path: [],
    });

    for (const [name, kind, description] of [['', 'ROOM', null], ['   ', 'ROOM', null], ['가'.repeat(101), 'ROOM', null],
      ['차고', 'GARAGE', null], ['차고', null, null], ['차고', 'ROOM', '가'.repeat(1001)]]) {
      await assert.rejects(create(db, randomUUID(), home, null, name, kind, description), code('22023'));
    }
    const longest = await create(db, randomUUID(), home, null, '가'.repeat(100), 'OTHER', '나'.repeat(1000));
    assert.equal(longest.version, 1);

    const box = await create(db, randomUUID(), home, room.location_id, '계절 옷 상자', 'BOX');
    const edit = randomUUID();
    const edited = await update(db, edit, home, room.location_id, 1, null, '옷 방', 'ROOM', '여름옷');
    assert.equal(edited.version, 2);
    assert.deepEqual(await update(db, edit, home, room.location_id, 1, null, '옷 방', 'ROOM', '여름옷'), edited);
    await assert.rejects(update(db, randomUUID(), home, room.location_id, 1, null, '늦은 수정'), code('PT409', 'LOCATION_CHANGED'));
    assert.equal((await get(db, home, room.location_id)).name, '옷 방');

    await assert.rejects(remove(db, randomUUID(), home, room.location_id, 2), code('22023', 'LOCATION_NOT_EMPTY'));
    await assert.rejects(remove(db, randomUUID(), home, room.location_id, 1), code('PT409', 'LOCATION_CHANGED'));
    await update(db, randomUUID(), home, box.location_id, 1, null, '계절 옷 상자', 'BOX');
    assert.equal((await get(db, home, room.location_id)).child_count, 0);
    const deletion = randomUUID();
    const deleted = await remove(db, deletion, home, room.location_id, 2);
    assert.deepEqual(deleted, { household_id: home, location_id: room.location_id, version: 3, deleted: true });
    assert.deepEqual(await remove(db, deletion, home, room.location_id, 2), deleted);

    await assert.rejects(get(db, home, room.location_id), code('PT404'));
    assert.deepEqual(names(await list(db, home)), ['가'.repeat(100), '계절 옷 상자']);
    await assert.rejects(list(db, home, { parent: room.location_id }), code('PT404'));
    await assert.rejects(create(db, randomUUID(), home, room.location_id, '삭제된 곳 아래'), code('PT404', 'PARENT_NOT_FOUND'));
    await assert.rejects(update(db, randomUUID(), home, room.location_id, 3, null, '되살리기'), code('PT404'));
    await assert.rejects(update(db, randomUUID(), home, box.location_id, 2, room.location_id, '계절 옷 상자', 'BOX'), code('PT404', 'PARENT_NOT_FOUND'));
    await assert.rejects(remove(db, randomUUID(), home, room.location_id, 3), code('PT404'));
  });
});

test('search spans levels with paths, pages by name and validates read input', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '검색 가족'));
  await asUser(db, owner, async () => {
    const [attic] = await chain(db, home, null, ['다락', '상자 A']);
    await create(db, randomUUID(), home, null, '나무 상자', 'BOX');
    await create(db, randomUUID(), home, null, '가방', 'OTHER');

    const found = await list(db, home, { query: ' 상자 ' });
    assert.deepEqual(found.map((row) => [row.name, row.path.map((entry) => entry.name)]), [['나무 상자', []], ['상자 A', ['다락']]]);
    assert.deepEqual(names(await list(db, home, { query: '없는 이름' })), []);

    const first = await list(db, home, { limit: 2 });
    assert.deepEqual(names(first), ['가방', '나무 상자']);
    const next = await list(db, home, { afterName: first[1].name, afterId: first[1].id, limit: 2 });
    assert.deepEqual(names(next), ['다락']);
    assert.equal(next[0].id, attic);

    for (const options of [{ limit: 0 }, { limit: 51 }, { afterName: '가방' }, { query: '가'.repeat(101) }]) {
      await assert.rejects(list(db, home, options), code('22023'));
    }
    await assert.rejects(list(db, home, { parent: randomUUID() }), code('PT404'));
    await assert.rejects(get(db, home, randomUUID()), code('PT404'));
  });
});

test('a failed receipt write rolls back location creation and moves', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '롤백 가족'));
  const [top, child] = await asUser(db, owner, () => chain(db, home, null, ['창고', '선반']));
  await db.exec(`create function public.test_fail_location_receipt() returns trigger language plpgsql as $$
    begin if new.command in ('create_location', 'update_location', 'delete_location') then raise exception 'fixture failure'; end if; return new; end;
  $$;
  create trigger test_fail_location_receipt before insert on zipmori_private.commands
    for each row execute function public.test_fail_location_receipt();`);

  const request = randomUUID();
  await asUser(db, owner, async () => {
    await assert.rejects(create(db, request, home, top, '새 상자', 'BOX'), code('P0001'));
    await assert.rejects(update(db, randomUUID(), home, child, 1, null, '선반'), code('P0001'));
    await assert.rejects(remove(db, randomUUID(), home, child, 1), code('P0001'));
  });
  const rows = (await db.query('select name, parent_id, version, deleted_at from public.locations order by name')).rows;
  assert.deepEqual(rows, [
    { name: '선반', parent_id: top, version: 1, deleted_at: null },
    { name: '창고', parent_id: null, version: 1, deleted_at: null },
  ]);

  await db.exec('drop trigger test_fail_location_receipt on zipmori_private.commands');
  await asUser(db, owner, async () => {
    const created = await create(db, request, home, top, '새 상자', 'BOX');
    assert.equal((await get(db, home, created.location_id)).name, '새 상자');
    assert.equal((await get(db, home, top)).child_count, 2);
  });
});
