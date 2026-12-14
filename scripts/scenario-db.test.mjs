// S19: the spec's linked scenarios (section 6) run end to end through the same commands the screens call.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, createHousehold, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
// Like PostgreSQL's `+ interval 'N months'`: the day is clamped to the end of a shorter month.
const addMonths = (day, months) => {
  const [year, month, date] = day.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(date, last));
  return target.toISOString().slice(0, 10);
};
const kst = (day, time = '09:00') => `${day}T${time}:00+09:00`;
const names = (path) => path.map((entry) => entry.name);
const one = async (db, sql, params) => (await db.query(sql, params)).rows[0];
async function service(db, sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const claim = (db, now) => service(db, 'select subject_id, outcome, recipients from public.claim_due_reminders($1, 100)', [now]);
const pending = async (db, subject) => (await db.query(
  "select due_on::text as due, days_before as days from zipmori_private.reminders where subject_id = $1 and status = 'PENDING' order by due_on, days_before",
  [subject])).rows;
const place = (db, home, parent, name, kind) =>
  rpc(db, 'select public.create_location($1, $2, $3, $4, $5, null) as result', [randomUUID(), home, parent, name, kind]);

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '시나리오 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '이웃 가족'));
  await addMember(db, home, member);
  const { today } = await one(db, 'select zipmori_private.household_today($1)::text as today', [home]);
  return { db, home, other, today };
}

test('scenario 1, air purifier filter: due soon (CNS-001) → details (CNS-003) → item and place → assignee task → replaced, history, next reminder', async (t) => {
  const { db, home, today } = await family(t);
  const { consumable, task, next } = await asUser(db, owner, async () => {
    const room = await place(db, home, null, '거실', 'ROOM');
    const purifier = await rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, null) as result',
      [randomUUID(), home, room.location_id, '공기청정기', 'APPLIANCE']);
    // TC-008: a three-month cycle from the last replacement brings it due within the week (two to five days, as month ends clamp).
    const last = addMonths(addDays(today, 5), -3);
    const next = addMonths(last, 3);
    const consumable = await rpc(db, 'select public.create_consumable($1, $2, $3, $4, $5, $6, $7, null, $8, $9, null, null, null) as result',
      [randomUUID(), home, purifier.item_id, '헤파 필터', last, 3, 'MONTH', member, [1, 0]]);
    assert.equal((await one(db, 'select replace_count from public.get_home_summary($1)', [home])).replace_count, 1, 'HOM-001 counts it');
    const due = (await db.query("select name, status, days_left, item_name from public.list_consumables($1, 'DUE_SOON')", [home])).rows;
    const daysLeft = (Date.parse(next) - Date.parse(today)) / 86_400_000;
    assert.deepEqual(due, [{ name: '헤파 필터', status: 'DUE_SOON', days_left: daysLeft, item_name: '공기청정기' }]);
    const detail = await one(db, 'select next_replace_on::text as next, location_path, assignee_id, reminder_to from public.get_consumable($1, $2)', [home, consumable.consumable_id]);
    assert.deepEqual([detail.next, names(detail.location_path), detail.assignee_id, detail.reminder_to], [next, ['거실'], member, member]);
    const task = await rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, null, $6, $7, true) as result',
      [randomUUID(), home, '공기청정기 필터 교체', 'NORMAL', detail.next, [member], purifier.item_id]);
    return { consumable, task, next };
  });
  assert.deepEqual(await pending(db, consumable.consumable_id), [{ due: next, days: 0 }, { due: next, days: 1 }]);

  // The assignee replaces it today and finishes the task.
  await asUser(db, member, async () => {
    await rpc(db, 'select public.replace_consumable($1, $2, $3, 1, $4) as result', [randomUUID(), home, consumable.consumable_id, today]);
    await rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), home, task.occurrence_id, 'COMPLETE']);
    const history = (await db.query('select round, replaced_on::text as replaced, next_replace_on::text as next, replaced_by from public.list_consumable_replacements($1, $2)',
      [home, consumable.consumable_id])).rows;
    assert.deepEqual(history, [{ round: 1, replaced: today, next: addMonths(today, 3), replaced_by: member }], 'TC-009: one history row and the next date');
    const after = await one(db, 'select next_replace_on::text as next, status from public.get_consumable($1, $2)', [home, consumable.consumable_id]);
    assert.deepEqual(after, { next: addMonths(today, 3), status: 'NORMAL' });
    assert.equal((await one(db, 'select replace_count from public.get_home_summary($1)', [home])).replace_count, 0);
    const done = await one(db, 'select status from public.list_tasks($1) where occurrence_id = $2', [home, task.occurrence_id]);
    assert.equal(done.status, 'DONE');
  });
  assert.deepEqual(await pending(db, consumable.consumable_id), [{ due: addMonths(today, 3), days: 0 }, { due: addMonths(today, 3), days: 1 }],
    'the reminders move to the next replacement');
});

test('scenario 2, lease: reminder (EXP-001) → details (EXP-003) → preparation task (TSK-002) → renewed (EXP-003) → next expiry', async (t) => {
  const { db, home, today } = await family(t);
  const expires = addDays(today, 20);
  const lease = await asUser(db, owner, () => rpc(db,
    'select public.create_deadline($1, $2, $3, $4, $5, null, $6, $7, $8, $9, null, $10, null) as result',
    [randomUUID(), home, 'CONTRACT', '전월세 계약', expires, member, 2, 'YEAR', [30, 7, 0], 'HOUSEHOLD']));
  // The 30-day reminder is already past; the 7-day one reaches the assignee.
  assert.deepEqual(await pending(db, lease.deadline_id), [{ due: expires, days: 0 }, { due: expires, days: 7 }]);
  await claim(db, kst(addDays(expires, -7), '09:30'));
  const read = (user) => asUser(db, user, async () => (await db.query(
    "select kind, title, source_state, days_before from public.list_notifications($1, 'DEADLINE')", [home])).rows);
  assert.deepEqual(await read(member), [{ kind: 'DEADLINE', title: '전월세 계약', source_state: 'OPEN', days_before: 7 }]);
  assert.deepEqual(await read(owner), [], 'only the assignee is reminded');

  await asUser(db, member, async () => {
    const detail = await one(db, 'select status, days_left, round from public.get_deadline($1, $2)', [home, lease.deadline_id]);
    assert.deepEqual(detail, { status: 'DUE_SOON', days_left: 20, round: 1 });
    const prep = await rpc(db, 'select public.create_deadline_task($1, $2, $3, $4, null, $5, $6, null, $7, true) as result',
      [randomUUID(), home, lease.deadline_id, '재계약 서류 준비', 'HIGH', addDays(expires, -10), [member]]);
    const tasks = (await db.query('select occurrence_id, title, status from public.list_deadline_tasks($1, $2)', [home, lease.deadline_id])).rows;
    assert.deepEqual(tasks, [{ occurrence_id: prep.occurrence_id, title: '재계약 서류 준비', status: 'READY' }]);

    // TC-016: renewing stores the history and the new expiry, and the old reminder shows the latest state.
    const next = addMonths(expires, 24);
    await rpc(db, 'select public.renew_deadline($1, $2, $3, 1, $4) as result', [randomUUID(), home, lease.deadline_id, next]);
    const renewals = (await db.query('select round, previous_expires_on::text as previous, expires_on::text as expires, renewed_by from public.list_deadline_renewals($1, $2)',
      [home, lease.deadline_id])).rows;
    assert.deepEqual(renewals, [{ round: 1, previous: expires, expires: next, renewed_by: member }]);
    const after = await one(db, 'select expires_on::text as expires, status, round from public.get_deadline($1, $2)', [home, lease.deadline_id]);
    assert.deepEqual(after, { expires: next, status: 'NORMAL', round: 2 });
  });
  assert.deepEqual((await read(member)).map((row) => row.source_state), ['DONE'], 'TC-019: the reminder shows it was renewed');
  assert.deepEqual(await pending(db, lease.deadline_id), [0, 7, 30].map((days) => ({ due: addMonths(expires, 24), days })));
});

test('scenario 3, moving: a new box (LOC-002) → ten items at once (ITM-004) → its contents (LOC-003) → the box moves → family search finds the new place', async (t) => {
  const { db, home, other } = await family(t);
  const things = ['전기포트', '머그컵', '수건', '충전기', '멀티탭', '책', '액자', '이불', '우산', '공구'];
  const { box, next } = await asUser(db, owner, async () => {
    const small = await place(db, home, null, '작은방', 'ROOM');
    const next = await place(db, home, null, '새 집 거실', 'ROOM');
    const box = await place(db, home, small.location_id, '이사 상자 1', 'BOX');
    await rpc(db, 'select public.create_items_in_box($1, $2, $3, $4, $5) as result', [randomUUID(), home, box.location_id, things, 'LIVING']);
    return { box, next };
  });
  const contents = () => asUser(db, member, async () => (await db.query(
    "select name, location_path from public.list_items($1, null, null, $2, true, 'NAME', null, null, null, 50)", [home, box.location_id])).rows);
  const before = await contents();
  assert.equal(before.length, 10, 'TC-006: ten items in the same box');
  assert.deepEqual([...new Set(before.map((row) => names(row.location_path).join(' > ')))], ['작은방 > 이사 상자 1']);

  await asUser(db, owner, async () => {
    const { version } = await one(db, 'select version from public.locations where id = $1', [box.location_id]);
    await rpc(db, 'select public.update_location($1, $2, $3, $4, $5, $6, $7, null) as result',
      [randomUUID(), home, box.location_id, version, next.location_id, '이사 상자 1', 'BOX']);
  });
  const after = await contents();
  assert.deepEqual([...new Set(after.map((row) => names(row.location_path).join(' > ')))], ['새 집 거실 > 이사 상자 1'], 'TC-007: paths follow the box');

  // Another member finds it in its new place; another household finds nothing (TC-018).
  const found = await asUser(db, member, async () => (await db.query("select kind, title, place_path from public.search_household($1, '전기포트', 'ITEM')", [home])).rows);
  assert.deepEqual(found.map((row) => [row.kind, row.title, names(row.place_path)]), [['ITEM', '전기포트', ['새 집 거실', '이사 상자 1']]]);
  const elsewhere = await asUser(db, outsider, async () => (await db.query("select title from public.search_household($1, '전기')", [other])).rows);
  assert.deepEqual(elsewhere, []);
});
