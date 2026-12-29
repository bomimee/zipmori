import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

// S24-F: a chore that was passed over, and what is behind the family (docs/TASK_DB.md).
const createTask = (db, home, title, due, { assignees = [owner], item = null, time = null } = {}) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, $6, $7, $8, true) as result', [randomUUID(), home, title, 'NORMAL', due, time, assignees, item]);
const repeat = (db, home, occurrence, version, frequency, interval = 1, weekdays = null) =>
  rpc(db, 'select public.set_task_repeat($1, $2, $3, $4, $5, $6, $7, null, null, $8) as result',
    [randomUUID(), home, occurrence, version, frequency, frequency ? interval : null, weekdays, frequency ? 0 : null]);
const fill = (db, home) => rpc(db, 'select public.fill_task_occurrences($1) as result', [home]);
const change = (db, home, occurrence, action, request = randomUUID()) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [request, home, occurrence, action]);
const history = async (db, home, kind = 'ALL', after = null, limit = 50) => (await db.query(
  `select occurrence_id as id, title, status, day::text as day, ended_at::text as at, ended_by as who, next_due_date::text as next
   from public.list_task_history($1, $2, $3, $4, $5, $6)`, [home, kind, after?.day ?? null, after?.at ?? null, after?.id ?? null, limit])).rows;
const listed = async (db, home, state) => (await db.query(
  "select title, due_date::text as due, status, overdue from public.list_tasks($1, 'ALL', 'ALL', $2, null, null, null, null, null, 50)", [home, state])).rows;
const summary = async (db, home) => (await db.query('select today_task_count as today, overdue_task_count as late from public.get_home_summary($1)', [home])).rows[0];
const events = async (db, occurrence) => (await db.query('select kind, actor_id, detail from public.task_events where occurrence_id = $1 order by id', [occurrence])).rows;
const hearts = async (db, home) => Number((await db.query('select coalesce(sum(hearts), 0) as n from zipmori_private.heart_awards where household_id = $1', [home])).rows[0].n);
// Read past RLS (the test runs as the database owner).
const series = async (db, task) => (await db.query(
  `select id, due_date::text as due, status, version, skipped_by, skipped_at is not null as stamped from public.task_occurrences
   where task_id = $1 and deleted_at is null order by due_date`, [task])).rows;
const thing = async (db, home, name) => {
  const { location_id: place } = await rpc(db, "select public.create_location($1, $2, null, $3, 'ROOM', null) as result", [randomUUID(), home, `${name} 자리`]);
  return (await rpc(db, "select public.create_item($1, $2, $3, $4, 'OTHER', 1, null, null, null, null, '{}') as result", [randomUUID(), home, place, name])).item_id;
};
const setToday = (db, day) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${day}'; $$;`);
const today = '2027-01-04'; // A Monday.

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '넘어가기 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await setToday(db, today);
  return { db, home, other };
}

test('S24-F a repeating chore is passed over once its next turn has come, never done by itself; one for once and one that was started wait', async (t) => {
  const { db, home, other } = await family(t);
  const daily = await asUser(db, owner, () => createTask(db, home, '설거지', today));
  await asUser(db, owner, () => repeat(db, home, daily.occurrence_id, 1, 'DAILY'));
  const weekly = await asUser(db, owner, () => createTask(db, home, '분리수거', today));
  await asUser(db, owner, () => repeat(db, home, weekly.occurrence_id, 1, 'WEEKLY', 1, [1]));
  const once = await asUser(db, owner, () => createTask(db, home, '관리비 내기', today));
  const theirs = await asUser(db, outsider, () => createTask(db, other, '남의 설거지', today, { assignees: [outsider] }));
  await asUser(db, outsider, () => repeat(db, other, theirs.occurrence_id, 1, 'DAILY'));
  let turns = await series(db, daily.task_id);
  await asUser(db, member, () => change(db, home, turns[1].id, 'START'));

  // On the day itself nothing has come after it yet.
  await asUser(db, member, () => fill(db, home));
  assert.equal((await series(db, daily.task_id))[0].status, 'READY');

  await setToday(db, '2027-01-07');
  const waiting = await series(db, daily.task_id);
  // Before anybody lists them, the home already leaves out what is about to be passed over: the 4th and the 6th.
  assert.deepEqual(await asUser(db, member, () => summary(db, home)), { today: 1, late: 3 }, 'late: the started one, the weekly one and the one for once');
  const filled = await asUser(db, member, () => fill(db, home));
  assert.deepEqual(Object.keys(filled).sort(), ['generated', 'household_id', 'through'], 'the reply is as it was');
  turns = await series(db, daily.task_id);
  assert.deepEqual(turns.slice(0, 5).map((row) => [row.due, row.status, row.skipped_by, row.stamped]), [
    ['2027-01-04', 'SKIPPED', null, true], ['2027-01-05', 'IN_PROGRESS', null, false], ['2027-01-06', 'SKIPPED', null, true],
    ['2027-01-07', 'READY', null, false], ['2027-01-08', 'READY', null, false],
  ]);
  assert.deepEqual(turns.slice(0, 4).map((row, index) => row.version - waiting[index].version), [1, 0, 1, 0], 'a copy read before is no longer the latest');
  assert.equal(Number((await db.query("select count(*) as n from public.task_occurrences where status = 'DONE' or completed_at is not null")).rows[0].n), 0, 'nothing is done by itself');
  assert.equal((await series(db, weekly.task_id))[0].status, 'READY', 'its next turn is on the 11th');
  assert.equal((await series(db, once.task_id))[0].status, 'READY', 'one for once waits for an answer');
  assert.equal((await series(db, theirs.task_id))[0].status, 'READY', 'another household is not touched');
  assert.deepEqual(await asUser(db, member, () => summary(db, home)), { today: 1, late: 3 });
  // Nobody did anything, so the family's activity says nothing.
  assert.deepEqual((await events(db, turns[0].id)).map((row) => row.kind), ['CREATED', 'REPEAT_SET']);
  // Doing it again changes nothing.
  await asUser(db, member, () => fill(db, home));
  assert.deepEqual(await series(db, daily.task_id), turns);

  // The next turn counts even if it was done or its chore no longer repeats; a deleted one does not.
  await setToday(db, '2027-01-11');
  const [first, second] = await series(db, weekly.task_id);
  await db.query('update public.task_occurrences set deleted_at = now() where id = $1', [second.id]);
  await asUser(db, member, () => fill(db, home));
  assert.equal((await series(db, weekly.task_id))[0].status, 'READY', 'the turn after it was deleted');
  await db.query('update public.task_occurrences set deleted_at = null where id = $1', [second.id]);
  await asUser(db, member, () => repeat(db, home, second.id, second.version, null));
  await asUser(db, member, () => change(db, home, second.id, 'COMPLETE'));
  await asUser(db, member, () => fill(db, home));
  assert.deepEqual((await series(db, weekly.task_id)).map((row) => [row.id, row.status]), [[first.id, 'SKIPPED'], [second.id, 'DONE']]);
  // With nothing left to do, what was done stands for the chore, not what was passed over.
  assert.deepEqual((await asUser(db, member, () => db.query("select id, status from public.search_household($1, '분리수거', 'TASK')", [home]))).rows, [{ id: second.id, status: 'DONE' }]);
  const item = await asUser(db, owner, () => thing(db, home, '분리수거함'));
  await db.query('update public.tasks set item_id = $2 where id = $1', [weekly.task_id, item]);
  assert.deepEqual((await asUser(db, member, () => db.query('select occurrence_id as id, status from public.list_item_tasks($1, $2)', [home, item]))).rows, [{ id: second.id, status: 'DONE' }]);
});

test('S24-F a person passes a chore over, takes that back, or says it was done after all; each once, with its history and hearts', async (t) => {
  const { db, home, other } = await family(t);
  const { occurrence_id: id } = await asUser(db, owner, () => createTask(db, home, '감기약 먹기', '2027-01-03'));
  const request = randomUUID();
  const passed = await asUser(db, member, () => change(db, home, id, 'SKIP', request));
  assert.deepEqual(passed, { household_id: home, occurrence_id: id, status: 'SKIPPED', version: 2 });
  assert.deepEqual(await asUser(db, member, () => change(db, home, id, 'SKIP', request)), passed, 'the same request, the same receipt');
  const row = async () => (await db.query('select status, skipped_by, skipped_at is not null as stamped, completed_by, started_by, version from public.task_occurrences where id = $1', [id])).rows[0];
  assert.deepEqual(await row(), { status: 'SKIPPED', skipped_by: member, stamped: true, completed_by: null, started_by: null, version: 2 });
  await asUser(db, owner, () => assert.rejects(change(db, home, id, 'SKIP'), code('PT409', 'ALREADY_SKIPPED')));
  await asUser(db, owner, () => assert.rejects(change(db, home, id, 'START'), code('PT409', 'ALREADY_SKIPPED')));
  assert.equal(await hearts(db, home), 0, 'passing over earns nothing');

  // Taken back: as it was.
  await asUser(db, owner, () => change(db, home, id, 'REOPEN'));
  assert.deepEqual(await row(), { status: 'READY', skipped_by: null, stamped: false, completed_by: null, started_by: null, version: 3 });
  await asUser(db, owner, () => assert.rejects(change(db, home, id, 'REOPEN'), code('PT409', 'NOT_DONE')));
  // A started one goes back to being started.
  await asUser(db, owner, () => change(db, home, id, 'START'));
  await asUser(db, owner, () => change(db, home, id, 'SKIP'));
  assert.equal((await asUser(db, owner, () => change(db, home, id, 'REOPEN'))).status, 'IN_PROGRESS');

  // Done after all.
  await asUser(db, owner, () => change(db, home, id, 'SKIP'));
  await asUser(db, guest, () => change(db, home, id, 'COMPLETE'));
  assert.deepEqual(await row(), { status: 'DONE', skipped_by: null, stamped: false, completed_by: guest, started_by: owner, version: 8 });
  assert.equal(await hearts(db, home), 1);
  await asUser(db, owner, () => assert.rejects(change(db, home, id, 'SKIP'), code('PT409', 'ALREADY_DONE')));
  assert.deepEqual((await events(db, id)).map(({ kind, actor_id: actor, detail }) => [kind, actor, detail.from, detail.to]).slice(1), [
    ['SKIPPED', member, 'READY', 'SKIPPED'], ['REOPENED', owner, 'SKIPPED', 'READY'], ['STARTED', owner, 'READY', 'IN_PROGRESS'],
    ['SKIPPED', owner, 'IN_PROGRESS', 'SKIPPED'], ['REOPENED', owner, 'SKIPPED', 'IN_PROGRESS'], ['SKIPPED', owner, 'IN_PROGRESS', 'SKIPPED'],
    ['COMPLETED', guest, 'SKIPPED', 'DONE'],
  ]);

  // The steps come first, as for any chore; they can still be done while it is passed over.
  const { occurrence_id: big } = await asUser(db, owner, () => createTask(db, home, '대청소', '2027-01-03'));
  const { step_id: step } = await asUser(db, owner, () => rpc(db, 'select public.add_task_step($1, $2, $3, $4, null, null) as result', [randomUUID(), home, big, '창문 닦기']));
  await asUser(db, owner, () => change(db, home, big, 'SKIP'));
  await asUser(db, owner, () => assert.rejects(change(db, home, big, 'COMPLETE'), code('PT409', 'STEPS_REMAINING')));
  await asUser(db, owner, () => rpc(db, "select public.change_task_step($1, $2, $3, 'COMPLETE') as result", [randomUUID(), home, step]));
  assert.equal((await asUser(db, owner, () => change(db, home, big, 'COMPLETE'))).status, 'DONE');

  // Only the family, and only what there is.
  await asUser(db, outsider, () => assert.rejects(change(db, home, big, 'SKIP'), code('42501')));
  await asUser(db, outsider, () => assert.rejects(change(db, other, big, 'SKIP'), code('PT404', 'NOT_FOUND')));
  await asUser(db, owner, () => assert.rejects(change(db, home, big, 'PASS'), code('22023', 'VALIDATION_ERROR')));
});

test('S24-F a turn whose next one came is not taken back, since it would be passed over again at once; before that it is', async (t) => {
  const { db, home } = await family(t);
  const daily = await asUser(db, owner, () => createTask(db, home, '설거지', today));
  await asUser(db, owner, () => repeat(db, home, daily.occurrence_id, 1, 'DAILY'));
  await asUser(db, owner, () => change(db, home, daily.occurrence_id, 'SKIP'));
  assert.equal((await asUser(db, owner, () => change(db, home, daily.occurrence_id, 'REOPEN'))).status, 'READY');
  await setToday(db, '2027-01-05');
  await asUser(db, owner, () => fill(db, home));
  await asUser(db, owner, () => assert.rejects(change(db, home, daily.occurrence_id, 'REOPEN'), code('PT409', 'NEXT_TURN_CAME')));
  assert.equal((await series(db, daily.task_id))[0].status, 'SKIPPED', 'refused whole');
  assert.equal((await asUser(db, owner, () => change(db, home, daily.occurrence_id, 'COMPLETE'))).status, 'DONE');
  // Undone, it is once more a turn nobody did.
  await asUser(db, owner, () => change(db, home, daily.occurrence_id, 'REOPEN'));
  await asUser(db, owner, () => fill(db, home));
  assert.equal((await series(db, daily.task_id))[0].status, 'SKIPPED');
});

test('S24-F what was passed over is off every list of what is still to do, reminds nobody, and is called neither open nor done', async (t) => {
  const { db, home } = await family(t);
  const item = await asUser(db, owner, () => thing(db, home, '세탁기'));
  const passed = await asUser(db, owner, () => createTask(db, home, '세탁기 청소', '2027-01-03', { assignees: [owner, member], item }));
  const open = await asUser(db, owner, () => createTask(db, home, '세탁기 필터 씻기', '2027-01-20', { assignees: [owner, member], item }));
  const done = await asUser(db, owner, () => createTask(db, home, '세탁기 고무 닦기', '2027-01-02', { item }));
  await asUser(db, owner, () => change(db, home, done.occurrence_id, 'COMPLETE'));
  await asUser(db, owner, () => change(db, home, passed.occurrence_id, 'SKIP'));

  assert.deepEqual((await asUser(db, owner, () => listed(db, home, 'READY'))).map((row) => row.title), ['세탁기 필터 씻기']);
  assert.deepEqual(await asUser(db, owner, () => listed(db, home, 'OVERDUE')), []);
  assert.deepEqual((await asUser(db, owner, () => listed(db, home, 'ALL'))).find((row) => row.title === '세탁기 청소'), { title: '세탁기 청소', due: '2027-01-03', status: 'SKIPPED', overdue: false });
  assert.deepEqual(await asUser(db, owner, () => summary(db, home)), { today: 0, late: 0 });
  assert.deepEqual((await asUser(db, owner, () => db.query("select title from public.list_home_tasks($1, 'SHARED', 5)", [home]))).rows, [{ title: '세탁기 필터 씻기' }]);
  assert.deepEqual((await asUser(db, owner, () => db.query('select title, status, overdue from public.list_item_tasks($1, $2)', [home, item]))).rows, [
    { title: '세탁기 필터 씻기', status: 'READY', overdue: false }, { title: '세탁기 고무 닦기', status: 'DONE', overdue: false }, { title: '세탁기 청소', status: 'SKIPPED', overdue: false },
  ]);
  const calendar = (await asUser(db, owner, () => db.query("select title, status, late from public.list_calendar_events($1, '2027-01-01', '2027-01-04')", [home]))).rows;
  assert.deepEqual(calendar, [{ title: '세탁기 고무 닦기', status: 'DONE', late: false }, { title: '세탁기 청소', status: 'SKIPPED', late: false }]);

  // A repeating chore stands for its next turn, not for the ones behind it, when it is searched for or listed with an item.
  const daily = await asUser(db, owner, () => createTask(db, home, '물통 비우기', today, { item }));
  await asUser(db, owner, () => repeat(db, home, daily.occurrence_id, 1, 'DAILY'));
  await setToday(db, '2027-01-06');
  await asUser(db, owner, () => fill(db, home));
  const found = (await asUser(db, owner, () => db.query("select event_date::text as due, status from public.search_household($1, '물통', 'TASK')", [home]))).rows;
  assert.deepEqual(found, [{ due: '2027-01-06', status: 'READY' }]);
  assert.deepEqual((await asUser(db, owner, () => db.query('select title, due_date::text as due from public.list_item_tasks($1, $2)', [home, item]))).rows[0], { title: '물통 비우기', due: '2027-01-06' });

  // Reminders: gone with the pass, back with the undo (the due day is far ahead of the clock).
  const later = await asUser(db, owner, () => createTask(db, home, '먼 일', '2031-01-04'));
  const waiting = async () => Number((await db.query("select count(*) as n from zipmori_private.reminders where subject_id = $1 and status = 'PENDING'", [later.occurrence_id])).rows[0].n);
  assert.equal(await waiting(), 1);
  await asUser(db, owner, () => change(db, home, later.occurrence_id, 'SKIP'));
  assert.equal(await waiting(), 0);
  await asUser(db, owner, () => change(db, home, later.occurrence_id, 'REOPEN'));
  assert.equal(await waiting(), 1);
  const state = async (occurrence) => (await db.query(
    "select zipmori_private.notification_source_state(n) as state from (select (jsonb_populate_record(null::public.notifications, jsonb_build_object('household_id', $1::uuid, 'kind', 'TASK', 'subject_id', $2::uuid))).*) n", [home, occurrence])).rows[0].state;
  assert.deepEqual([await state(open.occurrence_id), await state(done.occurrence_id), await state(passed.occurrence_id)], ['OPEN', 'DONE', 'SKIPPED']);

  // Who it was for stays with it when they leave the family, as with a done one; an open one is let go.
  const turnsBefore = await events(db, passed.occurrence_id);
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, member]));
  const assignees = async (occurrence) => (await db.query('select user_id from public.task_assignees where occurrence_id = $1 order by user_id', [occurrence])).rows.map((row) => row.user_id);
  assert.deepEqual([await assignees(passed.occurrence_id), await assignees(open.occurrence_id)], [[owner, member].sort(), [owner]]);
  assert.deepEqual(await events(db, passed.occurrence_id), turnsBefore);
});

test('S24-F the history: the latest day first, a done chore on the day it was done and a passed one on the day it was for, page by page', async (t) => {
  const { db, home, other } = await family(t);
  const add = async (title, due) => (await asUser(db, owner, () => createTask(db, home, title, due))).occurrence_id;
  const [ahead, a, b, c, d, gone, open, undated] = [await add('미리 넘긴 일', '2027-01-20'), await add('빨래', '2026-12-28'), await add('화장실 청소', '2026-12-28'), await add('설거지', '2026-12-27'),
    await add('밤 설거지', '2026-12-27'), await add('지운 일', '2026-12-28'), await add('남은 일', '2027-01-04'), await add('언젠가 할 일', null)];
  for (const id of [a, c, d, gone]) await asUser(db, member, () => change(db, home, id, 'COMPLETE'));
  await asUser(db, member, () => change(db, home, b, 'SKIP'));
  await asUser(db, member, () => change(db, home, undated, 'SKIP'));
  await asUser(db, member, () => change(db, home, ahead, 'SKIP'));
  const at = (id, column, moment) => db.query(`update public.task_occurrences set ${column} = $2 where id = $1`, [id, moment]);
  await at(a, 'completed_at', '2026-12-28T05:40:00.123456Z'); // 14:40 in Seoul.
  await at(b, 'skipped_at', '2026-12-31T00:00:00Z'); // Three days after the day it was for.
  await at(c, 'completed_at', '2026-12-27T11:00:00Z');
  await at(d, 'completed_at', '2026-12-27T15:30:00Z'); // Already the 28th in Seoul.
  await at(undated, 'skipped_at', '2026-12-29T00:00:00Z');
  await at(ahead, 'skipped_at', '2026-12-30T00:00:00Z'); // Long before the day it was for.
  await db.query('update public.task_occurrences set deleted_at = now() where id = $1', [gone]);

  const rows = await asUser(db, guest, () => history(db, home));
  assert.deepEqual(rows.map((row) => [row.day, row.title, row.status, row.who]), [
    ['2026-12-30', '미리 넘긴 일', 'SKIPPED', member], ['2026-12-29', '언젠가 할 일', 'SKIPPED', member], ['2026-12-28', '화장실 청소', 'SKIPPED', member], ['2026-12-28', '빨래', 'DONE', member],
    ['2026-12-28', '밤 설거지', 'DONE', member], ['2026-12-27', '설거지', 'DONE', member],
  ]);
  assert.ok(!rows.some((row) => [open, gone].includes(row.id)));
  assert.deepEqual((await asUser(db, guest, () => history(db, home, 'DONE'))).map((row) => row.title), ['빨래', '밤 설거지', '설거지']);
  assert.deepEqual((await asUser(db, guest, () => history(db, home, 'SKIPPED'))).map((row) => row.title), ['미리 넘긴 일', '언젠가 할 일', '화장실 청소']);
  const paged = [];
  for (let page = await asUser(db, guest, () => history(db, home, 'ALL', null, 2)); page.length; page = await asUser(db, guest, () => history(db, home, 'ALL', paged.at(-1), 2))) paged.push(...page);
  assert.deepEqual(paged, rows, 'no row twice and none left out');

  // A passed turn says when the next one is.
  const weekly = await asUser(db, owner, () => createTask(db, home, '분리수거', today));
  await asUser(db, owner, () => repeat(db, home, weekly.occurrence_id, 1, 'WEEKLY', 1, [1]));
  await setToday(db, '2027-01-12');
  await asUser(db, owner, () => fill(db, home));
  const [turn] = (await asUser(db, guest, () => history(db, home, 'SKIPPED'))).filter((row) => row.title === '분리수거');
  assert.deepEqual([turn.who, turn.next], [null, '2027-01-11'], 'by itself; the 11th is still open');
  assert.ok(rows.every((row) => row.next === null));
  // A turn that was done says no next one, though there is one.
  await asUser(db, owner, () => change(db, home, turn.id, 'COMPLETE'));
  const [done] = (await asUser(db, guest, () => history(db, home, 'DONE'))).filter((row) => row.title === '분리수거');
  assert.deepEqual([done.id, done.next], [turn.id, null]);

  for (const [args, expected] of [
    [[home, 'OPEN'], '22023'], [[home, null], '22023'], [[home, 'ALL', null, 0], '22023'], [[home, 'ALL', null, 51], '22023'],
    [[home, 'ALL', { day: '2027-01-01' }], '22023'], [[home, 'ALL', { day: '2027-01-01', id: a }], '22023'], [[home, 'ALL', { at: '2027-01-01T00:00:00Z', id: a }], '22023'],
    [[null], '22023'], [[other], '42501'],
  ]) await asUser(db, guest, () => assert.rejects(history(db, ...args), code(expected), JSON.stringify(args)));
  await asUser(db, null, () => assert.rejects(history(db, home), code('42501', 'permission denied for function list_task_history')));
});

test('S24-F a chore for a private deadline is in the history of those who can read the deadline only', async (t) => {
  const { db, home } = await family(t);
  const deadline = await asUser(db, owner, () => rpc(db,
    "select public.create_deadline($1, $2, 'DOCUMENT', '여권', '2027-03-01', null, null, null, null, null, null, 'PRIVATE', null) as result", [randomUUID(), home]));
  const prep = await asUser(db, owner, () => rpc(db,
    "select public.create_deadline_task($1, $2, $3, '여권 사진 찍기', null, 'NORMAL', '2027-01-02', null, $4, true) as result", [randomUUID(), home, deadline.deadline_id, [owner]]));
  await asUser(db, owner, () => change(db, home, prep.occurrence_id, 'SKIP'));
  assert.deepEqual((await asUser(db, owner, () => history(db, home))).map((row) => row.title), ['여권 사진 찍기']);
  assert.deepEqual(await asUser(db, member, () => history(db, home)), []);
  await asUser(db, member, () => assert.rejects(change(db, home, prep.occurrence_id, 'COMPLETE'), code('PT404', 'NOT_FOUND')));
  // Among the deadline's chores it comes after the open ones, as a done one does.
  await asUser(db, owner, () => rpc(db,
    "select public.create_deadline_task($1, $2, $3, '구청 가기', null, 'NORMAL', '2027-02-02', null, $4, true) as result", [randomUUID(), home, deadline.deadline_id, [owner]]));
  assert.deepEqual((await asUser(db, owner, () => db.query('select title, status from public.list_deadline_tasks($1, $2)', [home, deadline.deadline_id]))).rows,
    [{ title: '구청 가기', status: 'READY' }, { title: '여권 사진 찍기', status: 'SKIPPED' }]);
});

test('S24-F on a server with chores already: every one keeps its state, and the first listing passes over the turns behind', async (t) => {
  const { db, applyRest } = await setupBefore(t, '20261229000100_task_skips.sql');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '전부터 쓰던 가족'));
  await setToday(db, today);
  const daily = await asUser(db, owner, () => createTask(db, home, '설거지', today));
  await asUser(db, owner, () => repeat(db, home, daily.occurrence_id, 1, 'DAILY'));
  const once = await asUser(db, owner, () => createTask(db, home, '관리비', today));
  await asUser(db, owner, () => change(db, home, daily.occurrence_id, 'COMPLETE'));
  const rows = async () => (await db.query('select id, status, version, completed_by from public.task_occurrences order by id')).rows;
  const before = await rows();
  await applyRest();
  await setToday(db, '2027-01-07');
  assert.deepEqual(await rows(), before);
  await asUser(db, owner, () => fill(db, home));
  assert.deepEqual((await series(db, daily.task_id)).slice(0, 4).map((row) => row.status), ['DONE', 'SKIPPED', 'SKIPPED', 'READY']);
  assert.equal((await series(db, once.task_id))[0].status, 'READY');
});
