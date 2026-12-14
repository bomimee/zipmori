import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

// Calendar helpers independent of the SQL under test.
const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
const isoWeekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
const nextMonday = (day) => addDays(day, (8 - isoWeekday(day)) % 7 || 7);

const task = (db, household, title, assignees, due = null, request = randomUUID()) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, null, $6, null, true) as result',
    [request, household, title, 'NORMAL', due, assignees]);
const taskStatus = (db, household, occurrence, action) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, action]);
const removeTask = (db, household, occurrence, version) =>
  rpc(db, 'select public.delete_task($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, version]);
const weekly = (db, household, occurrence, version) =>
  rpc(db, 'select public.set_task_repeat($1, $2, $3, $4, $5, 1, $6, null, null, 0) as result',
    [randomUUID(), household, occurrence, version, 'WEEKLY', [1]]);
const fill = (db, household, through) => rpc(db, 'select public.fill_task_occurrences($1, $2) as result', [household, through]);
const consumable = (db, household, item, name, last, next, assignee = null) =>
  rpc(db, 'select public.create_consumable($1, $2, $3, $4, $5, 1, $6, $7, $8, null, null, null, null) as result',
    [randomUUID(), household, item, name, last, 'MONTH', next, assignee]);
const replace = (db, household, id, round, on) =>
  rpc(db, 'select public.replace_consumable($1, $2, $3, $4, $5) as result', [randomUUID(), household, id, round, on]);
const deadline = (db, household, title, expires, extra = {}) =>
  rpc(db, 'select public.create_deadline($1, $2, $3, $4, $5, null, $6, null, null, null, null, $7, $8) as result', [
    randomUUID(), household, extra.category ?? 'INSURANCE', title, expires, extra.assignee ?? null, extra.visibility ?? 'HOUSEHOLD',
    extra.members ?? [],
  ]);
const renew = (db, household, id, round, on) =>
  rpc(db, 'select public.renew_deadline($1, $2, $3, $4, $5) as result', [randomUUID(), household, id, round, on]);
const prepare = (db, household, id, title, assignees, due) =>
  rpc(db, 'select public.create_deadline_task($1, $2, $3, $4, null, $5, $6, null, $7, true) as result',
    [randomUUID(), household, id, title, 'NORMAL', due, assignees]);

const events = async (db, household, from, to, types = null, assignee = null) => (await db.query(
  `select kind, title, event_date::text as date, event_time::text as time, status, late, assignees, item_name, category, visibility, repeating
   from public.list_calendar_events($1, $2, $3, $4, $5)`, [household, from, to, types, assignee],
)).rows;
const brief = (rows) => rows.map((row) => `${row.date} ${row.kind} ${row.title}`);
const summary = async (db, household) => (await db.query('select * from public.get_home_summary($1)', [household])).rows[0];
const homeTasks = async (db, household, view, limit = 5) => (await db.query(
  `select occurrence_id, title, due_date::text as due, status, overdue, assignees, repeating, total_count
   from public.list_home_tasks($1, $2, $3)`, [household, view, limit],
)).rows;

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '집모리 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  const item = async (household, user, name) => asUser(db, user, async () => {
    const place = (await rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), household, '거실', 'ROOM'])).location_id;
    return (await rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
      [randomUUID(), household, place, name, 'APPLIANCE', []])).item_id;
  });
  return { db, home, other, today, item };
}

test('TC-014: one day holds a task, a replacement and a deadline, each shown; range, type, person and input are checked', async (t) => {
  const { db, home, other, today, item } = await family(t);
  const day = addDays(today, 3);
  const purifier = await item(home, owner, '공기청정기');
  await asUser(db, owner, async () => {
    await task(db, home, '분리수거', [owner, member], day);
    await rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, $6, $7, null, true) as result',
      [randomUUID(), home, '세탁소', 'HIGH', day, '08:30', [guest]]);
    await consumable(db, home, purifier, '공기청정기 필터', addDays(day, -30), day, member);
    await deadline(db, home, '자동차 보험', day, { category: 'CAR', assignee: guest });
    await task(db, home, '기한 없는 정리', [owner]);
    await task(db, home, '범위 밖', [owner], addDays(today, 1 + 42));
    await consumable(db, home, purifier, '프리필터', addDays(today, -40), addDays(today, -2));
    await task(db, home, '지난 설거지', [owner], addDays(today, -2));
    await deadline(db, home, '여권', addDays(today, -1), { category: 'DOCUMENT' });
    await consumable(db, home, purifier, '오늘 필터', addDays(today, -30), today);
    await deadline(db, home, '오늘 만료', today, { category: 'OTHER' });
  });
  const otherItem = await item(other, outsider, '다른 집 정수기');
  await asUser(db, outsider, async () => {
    await task(db, other, '다른 가족 할 일', [outsider], day);
    await consumable(db, other, otherItem, '다른 가족 필터', addDays(day, -30), day);
  });

  await asUser(db, guest, async () => {
    const from = addDays(today, 1);
    const rows = await events(db, home, from, addDays(from, 41));
    assert.deepEqual(brief(rows), [
      `${day} TASK 세탁소`, `${day} DEADLINE 자동차 보험`, `${day} CONSUMABLE 공기청정기 필터`, `${day} TASK 분리수거`,
    ], 'same day: timed first, then deadline, replacement and task; undated, out of range and other households stay out');
    const [laundry, insurance, filter, recycling] = rows;
    assert.deepEqual([laundry.time, laundry.status, laundry.late, laundry.assignees, laundry.repeating], ['08:30:00', 'READY', false, [guest], false]);
    assert.deepEqual([insurance.status, insurance.late, insurance.assignees, insurance.category, insurance.visibility], ['DUE_SOON', false, [guest], 'CAR', 'HOUSEHOLD']);
    assert.deepEqual([filter.status, filter.late, filter.assignees, filter.item_name], ['DUE_SOON', false, [member], '공기청정기']);
    assert.deepEqual([recycling.assignees.length, recycling.time], [2, null]);

    const past = await events(db, home, addDays(today, -7), today);
    assert.deepEqual(past.map((row) => [row.title, row.status, row.late]), [
      ['프리필터', 'OVERDUE', true], ['지난 설거지', 'READY', true], ['여권', 'EXPIRED', true],
      ['오늘 만료', 'DUE_SOON', false], ['오늘 필터', 'DUE_SOON', false],
    ], 'an open task past its day is late; due today is not late yet');
    assert.deepEqual(brief(await events(db, home, day, day)), brief(rows), 'one day is a range of one');
    assert.deepEqual(await events(db, home, addDays(day, 1), addDays(from, 41)), [], 'nothing else up to the last day of the range');
    assert.deepEqual(await events(db, home, from, addDays(day, -1)), [], 'a range ending the day before leaves that day out');
    assert.deepEqual(brief(await events(db, home, from, addDays(from, 41), ['TASK', 'CONSUMABLE'])),
      [`${day} TASK 세탁소`, `${day} CONSUMABLE 공기청정기 필터`, `${day} TASK 분리수거`]);
    assert.deepEqual(brief(await events(db, home, from, addDays(from, 41), ['CONSUMABLE', 'DEADLINE'])),
      [`${day} DEADLINE 자동차 보험`, `${day} CONSUMABLE 공기청정기 필터`]);
    assert.deepEqual(brief(await events(db, home, from, addDays(from, 41), ['TASK'], member)), [`${day} TASK 분리수거`]);
    assert.deepEqual(brief(await events(db, home, from, addDays(from, 41), null, guest)), [`${day} TASK 세탁소`, `${day} DEADLINE 자동차 보험`],
      'a person filter covers task assignees, the replacement assignee and the renewal assignee');
    assert.deepEqual(await events(db, home, from, addDays(from, 41), null, outsider), []);

    for (const [from, to, types] of [
      [null, today, null], [today, null, null], [today, addDays(today, -1), null], [today, addDays(today, 42), null],
      [today, today, []], [today, today, ['TASK', null]], [today, today, ['EVENT']], [today, today, ['task']],
    ]) {
      await assert.rejects(events(db, home, from, to, types), code('22023', 'VALIDATION_ERROR'), JSON.stringify([from, to, types]));
    }
    await assert.rejects(events(db, null, today, today), code('22023', 'VALIDATION_ERROR'));
    await assert.rejects(events(db, other, today, addDays(today, 41)), code('42501', 'FORBIDDEN'));
  });
  await asUser(db, outsider, () => assert.rejects(events(db, home, today, today), code('42501', 'FORBIDDEN')));
  await asUser(db, null, () => assert.rejects(events(db, home, today, today), code('42501')));
  const { rows: [grants] } = await db.query(`select
    has_function_privilege('anon', 'public.list_calendar_events(uuid,date,date,text[],uuid)', 'EXECUTE') as calendar,
    has_function_privilege('anon', 'public.get_home_summary(uuid)', 'EXECUTE') as summary,
    has_function_privilege('anon', 'public.list_home_tasks(uuid,text,integer)', 'EXECUTE') as tasks`);
  assert.deepEqual(grants, { calendar: false, summary: false, tasks: false }, 'signed-out callers cannot run the reads at all');
});

test('P-05/D-10: what the caller cannot read is neither listed nor counted, admins included; deleted items leave', async (t) => {
  const { db, home, today, item } = await family(t);
  const soon = addDays(today, 5);
  const purifier = await item(home, owner, '공기청정기');
  const { secret, shared, open } = await asUser(db, member, async () => ({
    secret: (await deadline(db, home, '비밀 계약', soon, { category: 'CONTRACT', visibility: 'PRIVATE' })).deadline_id,
    shared: (await deadline(db, home, '건강 보험', soon, { visibility: 'SELECTED', members: [guest], assignee: guest })).deadline_id,
    open: (await deadline(db, home, '자동차 보험', soon)).deadline_id,
  }));
  await asUser(db, member, async () => {
    await prepare(db, home, secret, '해지 서류', [member], today);
    await prepare(db, home, shared, '진단서 발급', [member, guest], today);
    await prepare(db, home, open, '보험사 비교', [owner, member], today);
  });
  const filterId = (await asUser(db, owner, () => consumable(db, home, purifier, '필터', addDays(today, -20), soon))).consumable_id;

  await asUser(db, owner, async () => {
    assert.deepEqual(brief(await events(db, home, today, addDays(today, 30))), [
      `${today} TASK 보험사 비교`, `${soon} DEADLINE 자동차 보험`, `${soon} CONSUMABLE 필터`,
    ], 'the household admin gets no exception');
    assert.deepEqual(await summary(db, home), { today_task_count: 1, overdue_task_count: 0, replace_count: 1, expiry_count: 1 });
    assert.deepEqual((await homeTasks(db, home, 'MY')).map((row) => row.title), ['보험사 비교']);
    assert.deepEqual((await homeTasks(db, home, 'SHARED')).map((row) => [row.title, row.total_count]), [['보험사 비교', 1]]);
  });
  await asUser(db, guest, async () => {
    assert.deepEqual(brief(await events(db, home, today, addDays(today, 30))), [
      `${today} TASK 보험사 비교`, `${today} TASK 진단서 발급`, `${soon} DEADLINE 건강 보험`, `${soon} DEADLINE 자동차 보험`,
      `${soon} CONSUMABLE 필터`,
    ]);
    assert.deepEqual(await summary(db, home), { today_task_count: 2, overdue_task_count: 0, replace_count: 1, expiry_count: 2 });
    assert.deepEqual((await homeTasks(db, home, 'SHARED')).map((row) => row.title).sort(), ['보험사 비교', '진단서 발급']);
  });
  await asUser(db, member, async () => {
    assert.equal((await events(db, home, today, addDays(today, 30))).length, 7);
    assert.deepEqual(await summary(db, home), { today_task_count: 3, overdue_task_count: 0, replace_count: 1, expiry_count: 3 });
    assert.deepEqual((await homeTasks(db, home, 'MY')).map((row) => row.title).sort(), ['보험사 비교', '진단서 발급', '해지 서류'].sort());
  });

  // Deleted rows leave every read at once.
  await asUser(db, owner, async () => {
    const consumableVersion = (await db.query('select version from public.consumables where id = $1', [filterId])).rows[0].version;
    await rpc(db, 'select public.delete_consumable($1, $2, $3, $4) as result', [randomUUID(), home, filterId, consumableVersion]);
    const [prepRow] = await homeTasks(db, home, 'MY');
    const version = (await db.query('select version from public.task_occurrences where id = $1', [prepRow.occurrence_id])).rows[0].version;
    await removeTask(db, home, prepRow.occurrence_id, version);
    assert.deepEqual(brief(await events(db, home, today, addDays(today, 30))), [`${soon} DEADLINE 자동차 보험`]);
    assert.deepEqual(await summary(db, home), { today_task_count: 0, overdue_task_count: 0, replace_count: 0, expiry_count: 1 });
    assert.deepEqual(await homeTasks(db, home, 'MY'), []);
  });
  await asUser(db, member, () => rpc(db, 'select public.delete_deadline($1, $2, $3, $4) as result', [randomUUID(), home, open, 1]));
  await asUser(db, guest, async () => {
    assert.deepEqual(brief(await events(db, home, today, addDays(today, 30))), [`${today} TASK 진단서 발급`, `${soon} DEADLINE 건강 보험`]);
    assert.equal((await summary(db, home)).expiry_count, 1);
  });
  // Plain table reads stay behind the same policies.
  await asUser(db, owner, async () => {
    assert.deepEqual((await db.query('select title from public.deadlines order by title')).rows, []);
  });
});

test('HOM-001 counts: open tasks due today and earlier, D-07 windows at their edges, and changes show at once', async (t) => {
  const { db, home, today, item } = await family(t);
  const purifier = await item(home, owner, '공기청정기');
  const ids = await asUser(db, owner, async () => {
    const dueToday = await task(db, home, '오늘 청소', [owner], today);
    const late = await task(db, home, '어제 빨래', [owner], addDays(today, -1));
    await task(db, home, '내일 장보기', [owner], addDays(today, 1));
    await task(db, home, '언젠가 정리', [owner]);
    const done = await task(db, home, '끝낸 일', [owner], today);
    await taskStatus(db, home, done.occurrence_id, 'COMPLETE');
    const started = await task(db, home, '진행 중인 일', [owner], today);
    await taskStatus(db, home, started.occurrence_id, 'START');
    const edge = await consumable(db, home, purifier, '7일 뒤 필터', addDays(today, -20), addDays(today, 7));
    await consumable(db, home, purifier, '8일 뒤 필터', addDays(today, -20), addDays(today, 8));
    await consumable(db, home, purifier, '지난 필터', addDays(today, -40), addDays(today, -1));
    const thirty = await deadline(db, home, '30일 뒤', addDays(today, 30));
    await deadline(db, home, '31일 뒤', addDays(today, 31));
    await deadline(db, home, '어제 만료', addDays(today, -1));
    return { dueToday, late, edge, thirty };
  });
  await asUser(db, member, async () => {
    assert.deepEqual(await summary(db, home), { today_task_count: 2, overdue_task_count: 1, replace_count: 2, expiry_count: 2 },
      'a member sees the household counts; done work and windows past 7/30 days are left out');
  });
  await asUser(db, owner, async () => {
    await taskStatus(db, home, ids.dueToday.occurrence_id, 'COMPLETE');
    await taskStatus(db, home, ids.late.occurrence_id, 'COMPLETE');
  });
  await asUser(db, member, async () => {
    await replace(db, home, ids.edge.consumable_id, 1, today);
    await renew(db, home, ids.thirty.deadline_id, 1, addDays(today, 400));
    assert.deepEqual(await summary(db, home), { today_task_count: 1, overdue_task_count: 0, replace_count: 1, expiry_count: 1 },
      'completing, replacing and renewing change the counts right away');
  });
  await asUser(db, outsider, () => assert.rejects(summary(db, home), code('42501', 'FORBIDDEN')));
  await asUser(db, null, () => assert.rejects(summary(db, home), code('42501')));
  await asUser(db, owner, () => assert.rejects(summary(db, null), code('22023', 'VALIDATION_ERROR')));
});

test('HOM-001 task cards: mine and shared open work, one row per task (a repeat shows its next open occurrence), soonest first', async (t) => {
  const { db, home, today } = await family(t);
  const monday = nextMonday(today);
  await asUser(db, owner, async () => {
    const chore = await task(db, home, '화분 물주기', [owner], monday);
    await weekly(db, home, chore.occurrence_id, 1);
    await task(db, home, '어제 빨래', [owner, member], addDays(today, -1));
    await task(db, home, '언젠가 정리', [owner]);
    await task(db, home, '오늘 장보기', [member, guest], today);
    const done = await task(db, home, '끝낸 일', [owner], today);
    await taskStatus(db, home, done.occurrence_id, 'COMPLETE');
  });
  await asUser(db, owner, async () => {
    const mine = await homeTasks(db, home, 'MY');
    assert.deepEqual(mine.map((row) => [row.title, row.due, row.overdue, row.repeating]), [
      ['어제 빨래', addDays(today, -1), true, false], ['화분 물주기', monday, false, true], ['언젠가 정리', null, false, false],
    ], 'a weekly task is one row (its next Monday), undated work comes last, done work is gone');
    assert.deepEqual(mine.map((row) => row.total_count), [3, 3, 3]);
    assert.deepEqual((await homeTasks(db, home, 'MY', 1)).map((row) => [row.title, row.total_count]), [['어제 빨래', 3]]);
    assert.deepEqual((await homeTasks(db, home, 'SHARED')).map((row) => row.title), ['어제 빨래', '오늘 장보기'],
      'shared means two or more assignees, whoever is asking');
    await taskStatus(db, home, mine[1].occurrence_id, 'COMPLETE');
    assert.deepEqual((await homeTasks(db, home, 'MY')).find((row) => row.title === '화분 물주기').due, addDays(monday, 7),
      'once this week is done, next week is the open one');
    for (const [view, limit] of [[null, 5], ['ALL', 5], ['my', 5], ['MY', 0], ['MY', 21], ['MY', null]]) {
      await assert.rejects(homeTasks(db, home, view, limit), code('22023', 'VALIDATION_ERROR'), JSON.stringify([view, limit]));
    }
  });
  await asUser(db, outsider, () => assert.rejects(homeTasks(db, home, 'MY'), code('42501', 'FORBIDDEN')));
});

test('CAL-001: a weekly repeat shows on each Monday of a later range once occurrences are filled through it', async (t) => {
  const { db, home, today } = await family(t);
  const monday = nextMonday(today);
  await asUser(db, owner, async () => {
    const chore = await task(db, home, '분리수거', [owner], monday);
    await weekly(db, home, chore.occurrence_id, 1);
  });
  const from = addDays(monday, 7 * 20);
  const to = addDays(from, 34);
  await asUser(db, member, async () => {
    const before = await events(db, home, from, to, ['TASK']);
    assert.deepEqual(before, [], 'beyond the 90-day fill nothing exists yet');
    await fill(db, home, to);
    const after = await events(db, home, from, to, ['TASK']);
    assert.deepEqual(after.map((row) => row.date), [0, 7, 14, 21, 28].map((days) => addDays(from, days)));
    assert.ok(after.every((row) => row.repeating && row.status === 'READY' && isoWeekday(row.date) === 1));
    assert.deepEqual((await events(db, home, monday, addDays(monday, 13), ['TASK'])).map((row) => row.date), [monday, addDays(monday, 7)]);
  });
});
