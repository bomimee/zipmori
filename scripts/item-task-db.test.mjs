// S19-D (QA-02): ITM003_LinkedTasks through public.list_item_tasks. Synthetic users only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const place = async (db, household, name) => (await rpc(db,
  'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), household, name, 'ROOM'])).location_id;
const createItem = async (db, household, location, name) => (await rpc(db,
  "select public.create_item($1, $2, $3, $4, 'OTHER', 1, null, null, null, null, '{}') as result",
  [randomUUID(), household, location, name])).item_id;
const deleteItem = (db, household, item, version) =>
  rpc(db, 'select public.delete_item($1, $2, $3, $4) as result', [randomUUID(), household, item, version]);
const createTask = (db, household, title, assignees, item, due = null, time = null) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, $6, $7, $8, true) as result',
    [randomUUID(), household, title, 'NORMAL', due, time, assignees, item]);
const updateTask = (db, household, occurrence, version, title, assignees, item, due = null) =>
  rpc(db, 'select public.update_task($1, $2, $3, $4, $5, null, $6, $7, null, $8, $9, true) as result',
    [randomUUID(), household, occurrence, version, title, 'NORMAL', due, assignees, item]);
const status = (db, household, occurrence, action) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, action]);
const removeTask = (db, household, occurrence, version) =>
  rpc(db, 'select public.delete_task($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, version]);
const repeatWeekly = (db, household, occurrence, version, weekday) =>
  rpc(db, "select public.set_task_repeat($1, $2, $3, $4, 'WEEKLY', 1, $5, null, null, 0) as result",
    [randomUUID(), household, occurrence, version, [weekday]]);
const fill = (db, household) => rpc(db, 'select public.fill_task_occurrences($1, null) as result', [household]);
const createDeadline = (db, household, title, visibility, members, expires) => rpc(db,
  "select public.create_deadline($1, $2, 'DOCUMENT', $3, $4, null, null, null, null, null, null, $5, $6) as result",
  [randomUUID(), household, title, expires, visibility, members]);
const prepare = (db, household, deadline, title, assignees) => rpc(db,
  "select public.create_deadline_task($1, $2, $3, $4, null, 'NORMAL', null, null, $5, true) as result",
  [randomUUID(), household, deadline, title, assignees]);
const linked = async (db, household, item, limit = 20) => (await db.query(
  `select occurrence_id, task_id, title, status, due_date::text as due, due_time::text as time, overdue, assignees, repeating,
     completed_at, total_count from public.list_item_tasks($1, $2, $3)`, [household, item, limit],
)).rows;
const titles = (rows) => rows.map((row) => row.title);
const dayFrom = async (db, offset) =>
  (await db.query("select to_char((now() at time zone 'Asia/Seoul')::date + $1::integer, 'YYYY-MM-DD') as day", [offset])).rows[0].day;
const isoWeekday = async (db, offset) =>
  (await db.query("select extract(isodow from (now() at time zone 'Asia/Seoul')::date + $1::integer)::int as d", [offset])).rows[0].d;

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '물건 할 일 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { purifier, remote, otherItem } = await asUser(db, owner, async () => {
    const room = await place(db, home, '거실');
    return { purifier: await createItem(db, home, room, '공기청정기'), remote: await createItem(db, home, room, '리모컨') };
  }).then(async (items) => ({
    ...items,
    otherItem: await asUser(db, outsider, async () => createItem(db, other, await place(db, other, '방'), '남의 물건')),
  }));
  return { db, home, other, purifier, remote, otherItem };
}

test('QA-02: one row a linked task, open ones first by due date, then done ones by completion', async (t) => {
  const { db, home, purifier, remote } = await family(t);
  const [yesterday, today, nextWeek] = [await dayFrom(db, -1), await dayFrom(db, 0), await dayFrom(db, 7)];
  await asUser(db, owner, async () => {
    assert.deepEqual(await linked(db, home, purifier), [], 'an item without tasks lists nothing');

    const later = await createTask(db, home, '필터 주문', [member], purifier, nextWeek);
    const overdue = await createTask(db, home, '필터 청소', [owner, member], purifier, yesterday);
    await createTask(db, home, '언젠가 점검', [owner], purifier);
    const timed = await createTask(db, home, '전원 확인', [guest], purifier, today, '09:30');
    const doneFirst = await createTask(db, home, '설명서 정리', [owner], purifier, yesterday);
    const doneLast = await createTask(db, home, '포장 버리기', [owner], purifier);
    await createTask(db, home, '건전지 교체', [owner], remote, today);
    const gone = await createTask(db, home, '지운 할 일', [owner], purifier, today);
    await removeTask(db, home, gone.occurrence_id, gone.version);
    await status(db, home, doneFirst.occurrence_id, 'COMPLETE');
    await status(db, home, doneLast.occurrence_id, 'COMPLETE');

    const rows = await linked(db, home, purifier);
    assert.deepEqual(titles(rows), ['필터 청소', '전원 확인', '필터 주문', '언젠가 점검', '포장 버리기', '설명서 정리'],
      'open by due date (none last), then done by completion, newest first; other items and deleted tasks stay out');
    assert.ok(rows.every((row) => row.total_count === 6 && row.repeating === false));
    const byTitle = Object.fromEntries(rows.map((row) => [row.title, row]));
    assert.deepEqual([byTitle['필터 청소'].status, byTitle['필터 청소'].due, byTitle['필터 청소'].overdue, byTitle['필터 청소'].assignees],
      ['READY', yesterday, true, [owner, member].sort()]);
    assert.equal(byTitle['필터 청소'].occurrence_id, overdue.occurrence_id);
    assert.deepEqual([byTitle['전원 확인'].time, byTitle['전원 확인'].occurrence_id], ['09:30:00', timed.occurrence_id]);
    assert.deepEqual([byTitle['필터 주문'].overdue, byTitle['필터 주문'].task_id], [false, later.task_id]);
    assert.equal(byTitle['언젠가 점검'].due, null);
    assert.deepEqual([byTitle['설명서 정리'].status, byTitle['설명서 정리'].overdue], ['DONE', false], 'a done task is never overdue');
    assert.ok(byTitle['포장 버리기'].completed_at instanceof Date && byTitle['설명서 정리'].completed_at instanceof Date);
    assert.equal(byTitle['필터 청소'].completed_at, null);

    const page = await linked(db, home, purifier, 2);
    assert.deepEqual(titles(page), ['필터 청소', '전원 확인'], 'the limit keeps the first rows');
    assert.ok(page.every((row) => row.total_count === 6), 'the count tells the screen how many there are');
    assert.deepEqual(titles(await linked(db, home, remote)), ['건전지 교체']);

    // Moving the link to another item moves the row; removing it takes the row out.
    const moved = await updateTask(db, home, later.occurrence_id, later.version, '필터 주문', [member], remote, nextWeek);
    assert.deepEqual(titles(await linked(db, home, remote)), ['건전지 교체', '필터 주문']);
    await updateTask(db, home, later.occurrence_id, moved.version, '필터 주문', [member], null, nextWeek);
    assert.deepEqual(titles(await linked(db, home, remote)), ['건전지 교체']);
    assert.equal((await linked(db, home, purifier))[0].total_count, 5);
  });
  // Every member of the household reads the same list.
  for (const reader of [member, guest]) {
    assert.deepEqual(titles(await asUser(db, reader, () => linked(db, home, purifier))),
      ['필터 청소', '전원 확인', '언젠가 점검', '포장 버리기', '설명서 정리']);
  }
});

test('QA-02: a repeating task shows its next open occurrence and moves on when it is completed', async (t) => {
  const { db, home, purifier } = await family(t);
  const [tomorrow, weekday] = [await dayFrom(db, 1), await isoWeekday(db, 1)];
  await asUser(db, owner, async () => {
    const first = await createTask(db, home, '필터 먼지 털기', [member], purifier, tomorrow);
    await repeatWeekly(db, home, first.occurrence_id, first.version, weekday);
    await fill(db, home);
    const generated = (await db.query('select count(*)::int as n from public.task_occurrences where task_id = $1', [first.task_id])).rows[0].n;
    assert.ok(generated > 5, 'the fill made the weeks ahead');

    let [row] = await linked(db, home, purifier);
    assert.deepEqual([row.title, row.due, row.repeating, row.total_count, row.occurrence_id],
      ['필터 먼지 털기', tomorrow, true, 1, first.occurrence_id], 'one row for the series: its nearest open occurrence');
    await status(db, home, first.occurrence_id, 'COMPLETE');
    [row] = await linked(db, home, purifier);
    assert.deepEqual([row.due, row.status, row.total_count], [await dayFrom(db, 8), 'READY', 1], 'completing it shows the next week');
  });
});

test('QA-02: only members read it, only for a live item of the household, and deadline privacy still holds', async (t) => {
  const { db, home, other, purifier, otherItem } = await family(t);
  const expires = await dayFrom(db, 30);
  await asUser(db, owner, () => createTask(db, home, '필터 청소', [owner], purifier));

  await asUser(db, outsider, async () => {
    await assert.rejects(linked(db, home, purifier), code('42501', 'FORBIDDEN'), 'not a member');
    assert.deepEqual(await linked(db, other, otherItem), [], 'their own item');
  });
  await asUser(db, null, () => assert.rejects(linked(db, home, purifier), code('42501')), 'anon cannot call it');
  const { rows: [grants] } = await db.query(`select
    has_function_privilege('authenticated', 'public.list_item_tasks(uuid,uuid,integer)', 'EXECUTE') as signed_in,
    has_function_privilege('anon', 'public.list_item_tasks(uuid,uuid,integer)', 'EXECUTE') as anon,
    has_function_privilege('service_role', 'public.list_item_tasks(uuid,uuid,integer)', 'EXECUTE') as worker`);
  assert.deepEqual(grants, { signed_in: true, anon: false, worker: false }, 'signed-in people only');
  await asUser(db, owner, async () => {
    for (const [household, item, limit] of [[null, purifier, 20], [home, null, 20], [home, purifier, null], [home, purifier, 0], [home, purifier, 51]]) {
      await assert.rejects(linked(db, household, item, limit), code('22023', 'VALIDATION_ERROR'));
    }
    await assert.rejects(linked(db, home, otherItem), code('PT404', 'NOT_FOUND'), "another household's item is not found here");
    await assert.rejects(linked(db, home, randomUUID()), code('PT404', 'NOT_FOUND'));
  });

  // P-05/D-11: a task prepared for a PRIVATE deadline and linked to the item shows to the deadline's readers only.
  const { deadline_id: passport } = await asUser(db, member, () => createDeadline(db, home, '여권', 'PRIVATE', [], expires));
  await asUser(db, member, async () => {
    const prep = await prepare(db, home, passport, '여권 사진 찍기', [member]);
    await updateTask(db, home, prep.occurrence_id, prep.version, '여권 사진 찍기', [member], purifier);
    assert.deepEqual(titles(await linked(db, home, purifier)), ['필터 청소', '여권 사진 찍기']);
  });
  for (const reader of [owner, guest]) {
    const rows = await asUser(db, reader, () => linked(db, home, purifier));
    assert.deepEqual([titles(rows), rows[0].total_count], [['필터 청소'], 1], 'the admin too: the count does not leak it either');
  }

  // A deleted item is not found; a member who left can no longer read.
  const { version } = (await db.query('select version from public.items where id = $1', [purifier])).rows[0];
  await asUser(db, guest, () => deleteItem(db, home, purifier, version));
  await asUser(db, owner, () => assert.rejects(linked(db, home, purifier), code('PT404', 'NOT_FOUND')));
  await asUser(db, member, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), home]));
  await asUser(db, member, () => assert.rejects(linked(db, home, purifier), code('42501', 'FORBIDDEN')));
});
