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

const fields = (extra = {}) => ({
  category: 'INSURANCE', title: '자동차 보험', expires: null, target: null, assignee: null, repeatValue: null, repeatUnit: null,
  reminders: null, memo: null, visibility: 'HOUSEHOLD', members: [], ...extra,
});
const create = (db, household, input, request = randomUUID()) =>
  rpc(db, 'select public.create_deadline($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as result', [
    request, household, input.category, input.title, input.expires, input.target, input.assignee, input.repeatValue, input.repeatUnit,
    input.reminders, input.memo, input.visibility, input.members,
  ]);
const update = (db, household, deadline, version, input, request = randomUUID()) =>
  rpc(db, 'select public.update_deadline($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) as result', [
    request, household, deadline, version, input.category, input.title, input.expires, input.target, input.assignee, input.repeatValue,
    input.repeatUnit, input.reminders, input.memo, input.visibility, input.members,
  ]);
const renew = (db, household, deadline, round, on, request = randomUUID()) =>
  rpc(db, 'select public.renew_deadline($1, $2, $3, $4, $5) as result', [request, household, deadline, round, on]);
const remove = (db, household, deadline, version, request = randomUUID()) =>
  rpc(db, 'select public.delete_deadline($1, $2, $3, $4) as result', [request, household, deadline, version]);
const prepare = (db, household, deadline, title, assignees, request = randomUUID(), due = null) =>
  rpc(db, 'select public.create_deadline_task($1, $2, $3, $4, null, $5, $7, null, $6, true) as result',
    [request, household, deadline, title, 'NORMAL', assignees, due]);
const get = async (db, household, deadline) => (await db.query(
  `select title, category, expires_on::text as expires, status, days_left, target_member_id, assignee_id, repeat_value, repeat_unit,
     reminders, description, visibility, members, owner_id, can_edit, can_share, reminder_to, allowed_assignees, round, version
   from public.get_deadline($1, $2)`, [household, deadline],
)).rows[0];
const list = async (db, household, filters = {}) => (await db.query(
  `select deadline_id, title, expires_on::text as expires, status, days_left, can_edit, reminder_to, sort_key, total_count, due_count
   from public.list_deadlines($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
  [household, filters.category ?? 'ALL', filters.status ?? 'ALL', filters.target ?? null, filters.query ?? null, filters.sort ?? 'DUE',
    filters.afterKey ?? null, filters.afterId ?? null, filters.limit ?? 50],
)).rows;
const titles = (rows) => rows.map((row) => row.title);
const history = async (db, household, deadline) => (await db.query(
  `select round, previous_expires_on::text as previous, expires_on::text as expires, renewed_by
   from public.list_deadline_renewals($1, $2)`, [household, deadline],
)).rows;
const prepTasks = async (db, household, deadline) => (await db.query(
  'select occurrence_id, title, status, assignees from public.list_deadline_tasks($1, $2)', [household, deadline],
)).rows;
const taskTitles = async (db, household) => (await db.query(
  "select title from public.list_tasks($1, 'ALL', 'ALL', 'ALL', null, null, null, null, null, 50)", [household],
)).rows.map((row) => row.title);
const getTask = async (db, household, occurrence) =>
  (await db.query('select title, assignees, version from public.get_task($1, $2)', [household, occurrence])).rows[0];
const taskEvents = async (db, household, occurrence) =>
  (await db.query('select kind, detail from public.list_task_events($1, $2)', [household, occurrence])).rows;
const taskStatus = (db, household, occurrence, action) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, action]);
const removeMember = (db, household, user) =>
  asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), household, user]));
// The reminder queue, read past RLS as the database owner.
const queue = async (db, deadline) => (await db.query(
  `select schedule_version, days_before, status, to_char(remind_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') as local_time
   from zipmori_private.reminders where subject_id = $1 order by schedule_version, days_before`, [deadline],
)).rows;
async function claim(db, now) {
  await db.exec('set role service_role');
  try {
    return (await db.query(
      `select subject_type, subject_id, subject_name, sensitive, days_before, recipients from public.claim_due_reminders($1, 100)`, [now],
    )).rows;
  } finally {
    await db.exec('reset role');
  }
}
const at9 = (day) => `${day}T09:00:00+09:00`;

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '만료일 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  return { db, home, other, today };
}

test('TC-015: a past date is saved as expired without late reminders; D-07 statuses, defaults and inputs are checked', async (t) => {
  const { db, home, today } = await family(t);
  const request = randomUUID();
  const passport = fields({ category: 'DOCUMENT', title: ' 여권 ', expires: addDays(today, -3), target: guest });
  const expired = await asUser(db, member, () => create(db, home, passport, request));
  assert.deepEqual([expired.status, expired.round, expired.version, expired.reminders_scheduled], ['EXPIRED', 1, 1, 0]);
  assert.deepEqual(await queue(db, expired.deadline_id), [], 'no reminder is booked for a time already past');
  assert.deepEqual(await asUser(db, member, () => create(db, home, { ...passport, title: '여권' }, request)), expired,
    'a retry with the same (normalized) input returns the first receipt');
  await asUser(db, member, () => assert.rejects(create(db, home, { ...passport, expires: today }, request), code('PT409', 'CONFLICT')));
  const stored = await asUser(db, owner, () => get(db, home, expired.deadline_id));
  assert.deepEqual(
    [stored.title, stored.expires, stored.status, stored.days_left, stored.reminders, stored.visibility, stored.members, stored.owner_id,
      stored.target_member_id, stored.can_edit, stored.can_share, stored.reminder_to],
    ['여권', addDays(today, -3), 'EXPIRED', -3, [0, 7, 30], 'HOUSEHOLD', [], member, guest, true, false, member],
    'household deadlines are edited by every member (P-02); only the owner shares; the owner is reminded without an assignee',
  );

  for (const [offset, status] of [[-1, 'EXPIRED'], [0, 'DUE_SOON'], [30, 'DUE_SOON'], [31, 'NORMAL']]) {
    const receipt = await asUser(db, owner, () => create(db, home, fields({ title: `D${offset}`, expires: addDays(today, offset) })));
    assert.equal(receipt.status, status, `D-07: ${offset} days left`);
  }
  const car = await asUser(db, owner, () => create(db, home, fields({ category: 'CAR', title: '자동차 검사', expires: addDays(today, 40),
    repeatValue: 2, repeatUnit: 'YEAR', reminders: [7, 30, 7, 1] })));
  assert.equal(car.reminders_scheduled, 3);
  assert.deepEqual((await queue(db, car.deadline_id)).map((row) => [row.days_before, row.local_time]), [
    [1, `${addDays(today, 39)} 09:00`], [7, `${addDays(today, 33)} 09:00`], [30, `${addDays(today, 10)} 09:00`],
  ], 'sorted, distinct offsets at 09:00 household time');
  const quiet = await asUser(db, owner, () => create(db, home, fields({ title: '알림 없음', expires: addDays(today, 40), reminders: [] })));
  assert.equal(quiet.reminders_scheduled, 0);
  const own = await asUser(db, owner, () => create(db, home, fields({ title: '내 보험', expires: addDays(today, 40), visibility: 'PRIVATE', assignee: owner })));
  assert.equal((await asUser(db, owner, () => get(db, home, own.deadline_id))).assignee_id, owner, 'the owner may be the assignee of a PRIVATE deadline');

  await asUser(db, owner, async () => {
    const valid = fields({ expires: addDays(today, 40) });
    for (const [extra, expected] of [
      [{ category: 'CARD' }, 'VALIDATION_ERROR'], [{ category: null }, 'VALIDATION_ERROR'], [{ title: '  ' }, 'VALIDATION_ERROR'],
      [{ title: 'ㄱ'.repeat(101) }, 'VALIDATION_ERROR'], [{ expires: null }, 'VALIDATION_ERROR'],
      [{ repeatValue: 1 }, 'VALIDATION_ERROR'], [{ repeatUnit: 'YEAR' }, 'VALIDATION_ERROR'], [{ repeatValue: 0, repeatUnit: 'YEAR' }, 'VALIDATION_ERROR'],
      [{ repeatValue: 1000, repeatUnit: 'MONTH' }, 'VALIDATION_ERROR'], [{ repeatValue: 1, repeatUnit: 'DAY' }, 'VALIDATION_ERROR'],
      [{ reminders: [31] }, 'VALIDATION_ERROR'], [{ reminders: [-1] }, 'VALIDATION_ERROR'], [{ reminders: [0, null] }, 'VALIDATION_ERROR'],
      [{ reminders: [0, 1, 2, 3, 4, 5] }, 'VALIDATION_ERROR'], [{ memo: 'x'.repeat(1001) }, 'VALIDATION_ERROR'],
      [{ visibility: 'FAMILY' }, 'VALIDATION_ERROR'], [{ visibility: null }, 'VALIDATION_ERROR'],
      [{ visibility: 'SELECTED' }, 'VALIDATION_ERROR'], [{ visibility: 'SELECTED', members: [owner] }, 'VALIDATION_ERROR'],
      [{ members: [member] }, 'VALIDATION_ERROR'], [{ visibility: 'PRIVATE', members: [member] }, 'VALIDATION_ERROR'],
      [{ visibility: 'SELECTED', members: [member, null] }, 'VALIDATION_ERROR'],
      [{ target: outsider }, 'TARGET_NOT_MEMBER'], [{ assignee: outsider }, 'ASSIGNEE_NOT_MEMBER'],
      [{ visibility: 'SELECTED', members: [outsider] }, 'SELECTED_NOT_MEMBER'],
      [{ visibility: 'PRIVATE', assignee: member }, 'ASSIGNEE_NOT_ALLOWED'],
      [{ visibility: 'SELECTED', members: [member], assignee: guest }, 'ASSIGNEE_NOT_ALLOWED'],
    ]) {
      await assert.rejects(create(db, home, { ...valid, ...extra }), code('22023', expected), JSON.stringify(extra));
    }
    await assert.rejects(create(db, null, valid), code('22023', 'VALIDATION_ERROR'));
  });
});

test('TC-016: a renewal keeps the old date in history and sets the entered date and new reminders together; a repeat is told apart', async (t) => {
  const { db, home, today } = await family(t);
  const first = addDays(today, 5);
  const next = addDays(today, 370);
  const { deadline_id: insurance } = await asUser(db, owner, () => create(db, home, fields({ expires: first, repeatValue: 1, repeatUnit: 'YEAR', assignee: member })));
  assert.deepEqual((await queue(db, insurance)).map((row) => [row.schedule_version, row.days_before, row.status]), [[1, 0, 'PENDING']],
    '7 and 30 days before are already past');

  const request = randomUUID();
  const renewed = await asUser(db, member, () => renew(db, home, insurance, 1, next, request));
  assert.deepEqual([renewed.round, renewed.version, renewed.expires_on, renewed.status, renewed.reminders_scheduled], [2, 2, next, 'NORMAL', 3]);
  assert.deepEqual(await asUser(db, member, () => renew(db, home, insurance, 1, next, request)), renewed, 'a retry returns the first receipt');
  await asUser(db, owner, async () => {
    await assert.rejects(renew(db, home, insurance, 1, addDays(next, 1)), code('PT409', 'ALREADY_RENEWED'), 'the shown round was renewed meanwhile');
    await assert.rejects(renew(db, home, insurance, 3, addDays(next, 1)), code('PT409', 'DEADLINE_CHANGED'));
    await assert.rejects(renew(db, home, insurance, 2, next), code('22023', 'NOT_AFTER_CURRENT'));
    await assert.rejects(renew(db, home, insurance, 2, addDays(next, -1)), code('22023', 'NOT_AFTER_CURRENT'));
    await assert.rejects(renew(db, home, insurance, 0, addDays(next, 1)), code('22023', 'VALIDATION_ERROR'));
    await assert.rejects(renew(db, home, insurance, 2, null), code('22023', 'VALIDATION_ERROR'));
  });
  assert.deepEqual((await queue(db, insurance)).map((row) => [row.schedule_version, row.days_before, row.status]), [
    [1, 0, 'CANCELLED'], [2, 0, 'PENDING'], [2, 7, 'PENDING'], [2, 30, 'PENDING'],
  ], 'the old round is voided and the new one booked in the same transaction');
  const stored = await asUser(db, owner, () => get(db, home, insurance));
  assert.deepEqual([stored.expires, stored.round, stored.version, stored.status, stored.assignee_id], [next, 2, 2, 'NORMAL', member]);

  const later = addDays(next, 365);
  await asUser(db, owner, () => renew(db, home, insurance, 2, later));
  assert.deepEqual(await asUser(db, member, () => history(db, home, insurance)), [
    { round: 2, previous: next, expires: later, renewed_by: owner },
    { round: 1, previous: first, expires: next, renewed_by: member },
  ], 'every past round is kept, newest first');

  // TC-015 continued: an expired deadline comes back by renewal.
  const { deadline_id: passport } = await asUser(db, owner, () => create(db, home, fields({ category: 'DOCUMENT', title: '여권', expires: addDays(today, -10) })));
  const back = await asUser(db, owner, () => renew(db, home, passport, 1, addDays(today, 20)));
  assert.deepEqual([back.status, back.round], ['DUE_SOON', 2]);

  // EXP-002 edit: the version read guards it; only a date or reminder change books new reminders.
  const edited = await asUser(db, member, () => update(db, home, insurance, 3, fields({ title: '자동차 보험(갱신)', expires: later, assignee: member, repeatValue: 1, repeatUnit: 'YEAR' })));
  assert.deepEqual([edited.version, edited.rescheduled, edited.tasks_unassigned], [4, false, 0]);
  await asUser(db, member, () => assert.rejects(update(db, home, insurance, 3, fields({ expires: later })), code('PT409', 'DEADLINE_CHANGED')));
  const moved = await asUser(db, member, () => update(db, home, insurance, 4, fields({ expires: addDays(later, 1), reminders: [1] })));
  assert.equal(moved.rescheduled, true);
  assert.deepEqual((await queue(db, insurance)).filter((row) => row.status === 'PENDING').map((row) => row.days_before), [1]);
  assert.equal((await asUser(db, owner, () => get(db, home, insurance))).round, 3, 'an edit is not a renewal');
  const retimed = await asUser(db, member, () => update(db, home, insurance, 5, fields({ expires: addDays(later, 1), reminders: [3] })));
  assert.equal(retimed.rescheduled, true, 'a reminder change alone books again');
  assert.deepEqual((await queue(db, insurance)).filter((row) => row.status === 'PENDING').map((row) => row.days_before), [3]);

  await asUser(db, member, () => assert.rejects(remove(db, home, insurance, 5), code('PT409', 'DEADLINE_CHANGED')));
  const gone = await asUser(db, member, () => remove(db, home, insurance, 6));
  assert.deepEqual([gone.deleted, gone.reminders_cancelled], [true, 1]);
  await asUser(db, member, async () => {
    await assert.rejects(get(db, home, insurance), code('PT404', 'NOT_FOUND'));
    await assert.rejects(history(db, home, insurance), code('PT404', 'NOT_FOUND'));
    await assert.rejects(renew(db, home, insurance, 3, addDays(later, 400)), code('PT404', 'NOT_FOUND'));
  });
});

test('P-05/D-11: PRIVATE and SELECTED deadlines are hidden from everyone else, admins included; only the owner edits or shares them', async (t) => {
  const { db, home, today } = await family(t);
  const secret = await asUser(db, member, () => create(db, home, fields({ category: 'CONTRACT', title: '비밀 계약', expires: addDays(today, 60),
    visibility: 'PRIVATE', memo: '해지 위약금' })));
  const shared = await asUser(db, member, () => create(db, home, fields({ title: '건강 보험', expires: addDays(today, 90), visibility: 'SELECTED',
    members: [guest, member], assignee: guest })));
  const open = await asUser(db, owner, () => create(db, home, fields({ title: '자동차 보험', expires: addDays(today, 20) })));
  await asUser(db, member, () => renew(db, home, secret.deadline_id, 1, addDays(today, 400)));

  await asUser(db, owner, async () => {
    assert.deepEqual(titles(await list(db, home)), ['자동차 보험'], 'the household admin gets no exception');
    assert.equal((await list(db, home))[0].due_count, 1);
    for (const id of [secret.deadline_id, shared.deadline_id, randomUUID()]) {
      await assert.rejects(get(db, home, id), code('PT404', 'NOT_FOUND'));
      await assert.rejects(history(db, home, id), code('PT404', 'NOT_FOUND'));
      await assert.rejects(prepTasks(db, home, id), code('PT404', 'NOT_FOUND'));
      await assert.rejects(update(db, home, id, 1, fields({ expires: addDays(today, 60) })), code('PT404', 'NOT_FOUND'));
      await assert.rejects(renew(db, home, id, 1, addDays(today, 500)), code('PT404', 'NOT_FOUND'));
      await assert.rejects(remove(db, home, id, 1), code('PT404', 'NOT_FOUND'));
      await assert.rejects(prepare(db, home, id, '몰래 준비', []), code('PT404', 'NOT_FOUND'));
    }
    assert.deepEqual((await db.query('select title from public.deadlines')).rows, [{ title: '자동차 보험' }]);
    assert.deepEqual((await db.query('select user_id from public.deadline_members')).rows, []);
    assert.deepEqual((await db.query('select round from public.deadline_renewals')).rows, []);
  });

  await asUser(db, guest, async () => {
    const rows = await list(db, home);
    assert.deepEqual(rows.map((row) => [row.title, row.can_edit]), [['자동차 보험', true], ['건강 보험', false]],
      'a selected reader sees the row but cannot edit it');
    const seen = await get(db, home, shared.deadline_id);
    assert.deepEqual([seen.members, seen.owner_id, seen.can_edit, seen.can_share, seen.reminder_to, seen.allowed_assignees],
      [[guest], member, false, false, guest, [member, guest]], 'the owner is not listed as a selected member; readers in join order');
    assert.equal((await db.query('select user_id from public.deadline_members')).rows.length, 1);
    const sharedFields = fields({ title: '건강 보험 수정', expires: addDays(today, 90), visibility: 'SELECTED', members: [guest], assignee: guest });
    await assert.rejects(update(db, home, shared.deadline_id, 1, sharedFields), code('42501', 'NOT_OWNER'), 'selected members only read');
    await assert.rejects(renew(db, home, shared.deadline_id, 1, addDays(today, 500)), code('42501', 'NOT_OWNER'));
    await assert.rejects(remove(db, home, shared.deadline_id, 1), code('42501', 'NOT_OWNER'));
    await assert.rejects(get(db, home, secret.deadline_id), code('PT404', 'NOT_FOUND'));

    const openSeen = await get(db, home, open.deadline_id);
    assert.deepEqual([openSeen.can_edit, openSeen.can_share], [true, false]);
    await assert.rejects(update(db, home, open.deadline_id, 1, fields({ expires: addDays(today, 20), visibility: 'PRIVATE' })), code('42501', 'NOT_OWNER'),
      'only the owner changes who can see it');
    assert.equal((await update(db, home, open.deadline_id, 1, fields({ title: '자동차 보험 (다이렉트)', expires: addDays(today, 20) }))).version, 2);
  });

  await asUser(db, member, async () => {
    const mine = await get(db, home, secret.deadline_id);
    assert.deepEqual([mine.description, mine.can_edit, mine.can_share, mine.reminder_to, mine.allowed_assignees, mine.round],
      ['해지 위약금', true, true, member, [member], 2]);
    assert.equal((await history(db, home, secret.deadline_id)).length, 1);
    const narrow = fields({ title: '건강 보험', expires: addDays(today, 90), visibility: 'PRIVATE', assignee: guest });
    await assert.rejects(update(db, home, shared.deadline_id, 1, narrow), code('22023', 'ASSIGNEE_NOT_ALLOWED'), 'the assignee must stay a reader');
    assert.equal((await update(db, home, shared.deadline_id, 1, { ...narrow, assignee: null })).version, 2);
  });
  // A change of the selected members alone is an ACL change too; listing the owner changes nothing.
  const { deadline_id: club } = await asUser(db, member, () => create(db, home, fields({ title: '헬스장 회원권', expires: addDays(today, 70),
    visibility: 'SELECTED', members: [guest] })));
  const clubFields = (members) => fields({ title: '헬스장 회원권', expires: addDays(today, 70), visibility: 'SELECTED', members });
  await asUser(db, member, async () => {
    assert.equal((await update(db, home, club, 1, clubFields([member, guest]))).version, 2);
    assert.deepEqual((await get(db, home, club)).members, [guest]);
    await update(db, home, club, 2, clubFields([owner]));
  });
  await asUser(db, guest, () => assert.rejects(get(db, home, club), code('PT404', 'NOT_FOUND')));
  await asUser(db, owner, async () => {
    assert.deepEqual([(await get(db, home, club)).members, (await get(db, home, club)).can_share], [[owner], false]);
    await assert.rejects(update(db, home, club, 3, clubFields([owner, guest])), code('42501', 'NOT_OWNER'), 'a reader cannot add readers');
  });

  await asUser(db, guest, async () => {
    await assert.rejects(get(db, home, shared.deadline_id), code('PT404', 'NOT_FOUND'), 'access ends with the ACL change');
    assert.deepEqual(titles(await list(db, home)), ['자동차 보험 (다이렉트)']);
  });

  await asUser(db, outsider, async () => {
    await assert.rejects(list(db, home), code('42501', 'FORBIDDEN'));
    await assert.rejects(get(db, home, open.deadline_id), code('42501', 'FORBIDDEN'));
    await assert.rejects(create(db, home, fields({ expires: today })), code('42501', 'FORBIDDEN'));
    await assert.rejects(renew(db, home, open.deadline_id, 1, addDays(today, 500)), code('42501', 'FORBIDDEN'));
    assert.deepEqual((await db.query('select id from public.deadlines')).rows, []);
  });
  await asUser(db, null, async () => {
    await assert.rejects(list(db, home), code('42501'));
    await assert.rejects(create(db, home, fields({ expires: today })), code('42501'));
  });
  await asUser(db, member, async () => {
    await assert.rejects(db.query(`insert into public.deadlines (household_id, category, title, expires_on, visibility, owner_id)
      values ($1, 'OTHER', '직접', $2, 'HOUSEHOLD', $3)`, [home, today, member]), code('42501'));
    await assert.rejects(db.query("update public.deadlines set visibility = 'HOUSEHOLD'"), code('42501'));
    await assert.rejects(db.query('insert into public.deadline_members (household_id, deadline_id, user_id) values ($1, $2, $3)',
      [home, secret.deadline_id, owner]), code('42501'));
    await assert.rejects(db.query('delete from public.deadline_renewals'), code('42501'));
    await assert.rejects(db.query('select zipmori_private.deadline_readable($1, $2, $3)', [home, secret.deadline_id, member]), code('42501'),
      'no oracle for what another member can read');
  });
});

test('D-10/D-11: prep tasks inherit the deadline ACL, assignees stay readers, narrowing unassigns and deletion publishes nothing', async (t) => {
  const { db, home, today } = await family(t);
  const { deadline_id: lease } = await asUser(db, member, () => create(db, home, fields({ category: 'CONTRACT', title: '전세 계약',
    expires: addDays(today, 50), visibility: 'SELECTED', members: [guest] })));
  const request = randomUUID();
  const callBy = addDays(today, 30);
  const prep = await asUser(db, guest, () => prepare(db, home, lease, '집주인 연락', [member, guest], request, callBy));
  assert.equal(prep.deadline_id, lease, 'a selected reader may prepare; the task is linked');
  assert.deepEqual(await asUser(db, guest, () => prepare(db, home, lease, '집주인 연락', [member, guest], request, callBy)), prep, 'retry');
  const done = await asUser(db, member, () => prepare(db, home, lease, '서류 준비', [guest]));
  await asUser(db, guest, async () => {
    await assert.rejects(prepare(db, home, lease, '관리자 배정', [owner]), code('22023', 'ASSIGNEE_NOT_ALLOWED'));
    await assert.rejects(prepare(db, home, lease, '외부인 배정', [outsider]), code('22023', 'ASSIGNEE_NOT_MEMBER'));
    // D-11: an assignee inside the ACL starts and completes the work without edit rights on the deadline.
    await taskStatus(db, home, done.occurrence_id, 'START');
    await taskStatus(db, home, done.occurrence_id, 'COMPLETE');
  });

  await asUser(db, owner, async () => {
    assert.deepEqual(await taskTitles(db, home), [], 'the admin sees no prep task of a deadline it cannot read');
    await assert.rejects(getTask(db, home, prep.occurrence_id), code('PT404', 'NOT_FOUND'));
    await assert.rejects(taskStatus(db, home, prep.occurrence_id, 'START'), code('PT404', 'NOT_FOUND'));
    for (const table of ['tasks', 'task_occurrences', 'task_assignees', 'task_events']) {
      assert.deepEqual((await db.query(`select 1 from public.${table}`)).rows, [], table);
    }
  });

  await asUser(db, member, async () => {
    const { version } = await getTask(db, home, prep.occurrence_id);
    await assert.rejects(rpc(db, 'select public.update_task($1, $2, $3, $4, $5, null, $6, null, null, $7, null, true) as result',
      [randomUUID(), home, prep.occurrence_id, version, '집주인 연락', 'NORMAL', [member, owner]]), code('22023', 'ASSIGNEE_NOT_ALLOWED'));
    await assert.rejects(rpc(db, 'select public.add_task_step($1, $2, $3, $4, null, $5) as result',
      [randomUUID(), home, prep.occurrence_id, '관리자 확인', owner]), code('22023', 'ASSIGNEE_NOT_ALLOWED'));
    await rpc(db, 'select public.add_task_step($1, $2, $3, $4, null, $5) as result', [randomUUID(), home, prep.occurrence_id, '계약서 사본', guest]);
    await assert.rejects(rpc(db, 'select public.set_task_repeat($1, $2, $3, $4, $5, 1, null, null, null, 0) as result',
      [randomUUID(), home, prep.occurrence_id, (await getTask(db, home, prep.occurrence_id)).version, 'DAILY']),
      code('22023', 'DEADLINE_TASK_NO_REPEAT'), 'the deadline repeats by renewal');
    assert.deepEqual((await prepTasks(db, home, lease)).map((row) => [row.title, row.status]), [['집주인 연락', 'READY'], ['서류 준비', 'DONE']],
      'open prep tasks first');
  });

  const before = await asUser(db, member, () => getTask(db, home, prep.occurrence_id));
  const narrowed = await asUser(db, member, () => update(db, home, lease, 1, fields({ category: 'CONTRACT', title: '전세 계약',
    expires: addDays(today, 50), visibility: 'PRIVATE' })));
  assert.equal(narrowed.tasks_unassigned, 2, 'one open occurrence and one open step');
  await asUser(db, member, async () => {
    const after = await getTask(db, home, prep.occurrence_id);
    assert.deepEqual([after.assignees, after.version], [[member], before.version + 1], 'open screens see the change');
    assert.deepEqual((await prepTasks(db, home, lease)).find((row) => row.title === '서류 준비').assignees, [guest], 'finished work keeps its record');
    const steps = (await db.query('select assignee_id, version from public.list_task_steps($1, $2)', [home, prep.occurrence_id])).rows;
    assert.deepEqual(steps, [{ assignee_id: null, version: 2 }], 'the step falls back to the parent assignees');
    const revoked = (await taskEvents(db, home, prep.occurrence_id)).filter((row) => row.kind === 'UNASSIGNED').map((row) => row.detail);
    assert.equal(revoked.length, 2);
    assert.ok(revoked.every((detail) => detail.user_id === guest && detail.reason === 'ACCESS_REVOKED'));
    assert.equal(revoked.filter((detail) => detail.step_id).length, 1);
  });
  await asUser(db, guest, async () => {
    assert.deepEqual(await taskTitles(db, home), []);
    await assert.rejects(getTask(db, home, done.occurrence_id), code('PT404', 'NOT_FOUND'));
  });

  await asUser(db, member, () => remove(db, home, lease, 2));
  await asUser(db, member, async () => {
    assert.deepEqual((await taskTitles(db, home)).sort(), ['서류 준비', '집주인 연락'], 'prep tasks outlive their deadline');
    await assert.rejects(prepTasks(db, home, lease), code('PT404', 'NOT_FOUND'));
  });
  for (const user of [owner, guest]) {
    await asUser(db, user, async () => assert.deepEqual(await taskTitles(db, home), [], 'deleting the deadline does not publish its tasks'));
  }
  // Ordinary tasks are unchanged by the hook.
  await asUser(db, owner, () => rpc(db, 'select public.create_task($1, $2, $3, null, $4, null, null, $5, null, true) as result',
    [randomUUID(), home, '분리수거', 'NORMAL', [guest]]));
  await asUser(db, guest, async () => assert.deepEqual(await taskTitles(db, home), ['분리수거']));
});

test('S16 deadline reminders: claimed once by readers only, sensitive titles withheld, recipients follow the ACL and membership', async (t) => {
  const { db, home, today } = await family(t);
  const due = addDays(today, 40);
  const open = await asUser(db, owner, () => create(db, home, fields({ title: '자동차 보험', expires: due, assignee: guest })));
  const secret = await asUser(db, member, () => create(db, home, fields({ title: '비밀 계약', expires: due, visibility: 'PRIVATE' })));
  const shared = await asUser(db, member, () => create(db, home, fields({ title: '건강 보험', expires: due, visibility: 'SELECTED', members: [guest], assignee: guest })));
  const orphan = await asUser(db, guest, () => create(db, home, fields({ title: '게스트 비밀', expires: due, visibility: 'PRIVATE' })));
  const { deadline_id: club } = await asUser(db, member, () => create(db, home, fields({ title: '헬스장 회원권', expires: due, visibility: 'SELECTED',
    members: [guest, member], assignee: guest })));
  const place = await asUser(db, owner, () => rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), home, '거실', 'ROOM']));
  const item = await asUser(db, owner, () => rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
    [randomUUID(), home, place.location_id, '공기청정기', 'APPLIANCE', []]));
  const filter = await asUser(db, owner, () => rpc(db,
    'select public.create_consumable($1, $2, $3, $4, $5, 1, $6, $7, null, $8, null, null, null) as result',
    [randomUUID(), home, item.item_id, '필터', today, 'MONTH', addDays(today, 10), [0]]));

  const byId = (rows) => Object.fromEntries(rows.map((row) => [row.subject_id, row]));
  const first = byId(await claim(db, at9(addDays(today, 10))));
  assert.deepEqual(Object.keys(first).sort(), [open, secret, shared, orphan].map((row) => row.deadline_id).concat(club, filter.consumable_id).sort());
  assert.deepEqual(first[club].recipients, [guest]);
  assert.deepEqual(first[open.deadline_id], { subject_type: 'DEADLINE', subject_id: open.deadline_id, subject_name: '자동차 보험', sensitive: false,
    days_before: 30, recipients: [guest] });
  assert.deepEqual([first[secret.deadline_id].subject_name, first[secret.deadline_id].sensitive, first[secret.deadline_id].recipients], [null, true, [member]],
    'D-12: a sensitive deadline reaches the worker without its title');
  assert.deepEqual([first[shared.deadline_id].subject_name, first[shared.deadline_id].sensitive, first[shared.deadline_id].recipients], [null, true, [guest]]);
  assert.deepEqual([first[orphan.deadline_id].recipients], [[guest]]);
  assert.deepEqual([first[filter.consumable_id].subject_type, first[filter.consumable_id].subject_name, first[filter.consumable_id].sensitive,
    first[filter.consumable_id].recipients], ['CONSUMABLE', '필터', false, [owner]], 'consumable reminders are unchanged');
  assert.deepEqual(await claim(db, at9(addDays(today, 10))), [], 'each reminder is claimed once');

  // The ACL narrows: the assignee is replaced by the owner. The member leaves: they are no longer reminded.
  await asUser(db, member, () => update(db, home, shared.deadline_id, 1, fields({ title: '건강 보험', expires: due, visibility: 'PRIVATE' })));
  await asUser(db, member, () => remove(db, home, secret.deadline_id, 1));
  await removeMember(db, home, guest);
  const clubNow = await asUser(db, member, () => get(db, home, club));
  assert.deepEqual([clubNow.assignee_id, clubNow.members, clubNow.version, clubNow.reminder_to], [null, [], 2, member],
    'D-08: a removed member loses the assignment and the selected access at once');
  assert.equal((await asUser(db, owner, () => get(db, home, open.deadline_id))).assignee_id, null);
  await asUser(db, member, async () => {
    const later = fields({ title: '새 보험', expires: due });
    await assert.rejects(create(db, home, { ...later, target: guest }), code('22023', 'TARGET_NOT_MEMBER'));
    await assert.rejects(create(db, home, { ...later, assignee: guest }), code('22023', 'ASSIGNEE_NOT_MEMBER'));
    await assert.rejects(create(db, home, { ...later, visibility: 'SELECTED', members: [guest] }), code('22023', 'SELECTED_NOT_MEMBER'));
  });
  // Defence in depth: a stale assignee who can no longer read is never reminded.
  await db.query('update public.deadlines set assignee_id = $1 where id = $2', [guest, open.deadline_id]);
  assert.equal((await asUser(db, owner, () => list(db, home))).find((row) => row.deadline_id === open.deadline_id).reminder_to, owner);

  const week = byId(await claim(db, at9(addDays(today, 33))));
  assert.deepEqual(Object.keys(week).sort(), [open.deadline_id, shared.deadline_id, orphan.deadline_id, club].sort(), 'a deleted deadline is not reminded');
  assert.deepEqual(week[open.deadline_id].recipients, [owner]);
  assert.deepEqual(week[shared.deadline_id].recipients, [member]);
  assert.deepEqual(week[club].recipients, [member]);
  assert.deepEqual(week[orphan.deadline_id].recipients, [], 'nobody reads it any more: nobody is reminded, nobody else is told');

  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from public.claim_due_reminders(now(), 10)'), code('42501'));
  await db.exec('reset role');
});

test('EXP-001 reads: status by the household date, category/status/target filters, search, both sorts with a cursor, due count', async (t) => {
  const { db, home, today } = await family(t);
  const add = (user, extra) => asUser(db, user, () => create(db, home, fields(extra)));
  await add(owner, { category: 'INSURANCE', title: '자동차 보험', expires: addDays(today, 20), target: member });
  await add(owner, { category: 'DOCUMENT', title: '여권', expires: addDays(today, -2), target: guest, memo: '갱신 서류 준비' });
  await add(owner, { category: 'CONTRACT', title: '전세 계약', expires: addDays(today, 200) });
  await add(owner, { category: 'CAR', title: '자동차 검사', expires: addDays(today, 30) });
  await add(owner, { category: 'INSURANCE', title: '실손 보험', expires: addDays(today, 20) });
  await add(member, { category: 'OTHER', title: '비밀', expires: addDays(today, 1), visibility: 'PRIVATE' });
  await add(owner, { category: 'OTHER', title: 'apple 케어', expires: addDays(today, 100) });
  await add(owner, { category: 'OTHER', title: 'Zoom 구독', expires: addDays(today, 150) });

  await asUser(db, owner, async () => {
    const all = await list(db, home);
    assert.deepEqual(all.map((row) => [row.expires, row.status, row.days_left]).slice(0, 2), [[addDays(today, -2), 'EXPIRED', -2], [addDays(today, 20), 'DUE_SOON', 20]]);
    assert.deepEqual([all.length, all[0].total_count, all[0].due_count], [7, 7, 4], 'due soon or expired among what the caller can read');
    assert.ok(all.every((row) => row.can_edit && row.reminder_to === owner));
    assert.deepEqual(titles(await list(db, home, { category: 'CAR' })), ['자동차 검사']);
    assert.deepEqual(titles(await list(db, home, { status: 'EXPIRED' })), ['여권']);
    assert.deepEqual(titles(await list(db, home, { status: 'NORMAL' })), ['apple 케어', 'Zoom 구독', '전세 계약']);
    assert.deepEqual((await list(db, home, { status: 'DUE_SOON' })).length, 3);
    assert.deepEqual(titles(await list(db, home, { target: guest })), ['여권']);
    assert.deepEqual(titles(await list(db, home, { query: '서류' })), ['여권'], 'the memo is searched too');
    assert.deepEqual(titles(await list(db, home, { query: '자동차' })).sort(), ['자동차 검사', '자동차 보험']);
    assert.deepEqual(titles(await list(db, home, { query: '비밀' })), []);
    const filtered = await list(db, home, { category: 'INSURANCE' });
    assert.deepEqual([filtered[0].total_count, filtered[0].due_count], [2, 4], 'the due count ignores the filters');
    assert.deepEqual(titles(await list(db, home, { sort: 'NAME' })), ['apple 케어', 'Zoom 구독', '실손 보험', '여권', '자동차 검사', '자동차 보험', '전세 계약'],
      'names ignore letter case');

    for (const sort of ['DUE', 'NAME']) {
      const full = await list(db, home, { sort });
      const paged = [];
      let after = null;
      for (let pages = 0; ; pages += 1) {
        assert.ok(pages <= full.length, `${sort} paging moves past the cursor`);
        const page = await list(db, home, { sort, limit: 2, afterKey: after?.sort_key, afterId: after?.deadline_id });
        if (page.length === 0) break;
        paged.push(...page);
        after = page.at(-1);
      }
      assert.deepEqual(paged.map((row) => row.deadline_id), full.map((row) => row.deadline_id), `${sort} pages match the full list`);
    }
    for (const filters of [{ limit: 0 }, { limit: 51 }, { status: 'SOON' }, { category: 'CARD' }, { sort: 'DATE' }, { afterKey: '2026-01-01' },
      { query: 'x'.repeat(101) }]) {
      await assert.rejects(list(db, home, filters), code('22023', 'VALIDATION_ERROR'), JSON.stringify(filters));
    }
  });
  await asUser(db, member, async () => {
    const mine = await list(db, home);
    assert.deepEqual([mine.length, mine[0].due_count], [8, 5]);
    assert.deepEqual(mine.find((row) => row.title === '비밀').can_edit, true);
  });
});
