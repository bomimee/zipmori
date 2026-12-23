import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

// S23-F: 20261224000100_family_birthday.sql. A birthday is a deadline of its own category; who reads it is the
// deadline rule that was there. What is checked here is what the migration adds or re-creates.
const migration = '20261224000100_family_birthday.sql';
const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
const at9 = (day) => `${day}T09:00:00+09:00`;
const midnight = (day) => `${day}T00:00:00+09:00`;
// What Postgres does with `date + n * interval '1 month'`: the same day of the month, or the month's last day.
const addMonths = (day, months) => {
  const [year, month, date] = day.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(date, last))).toISOString().slice(0, 10);
};
// Where a birthday stored on `day` stands once it has passed: the first turn of its period that is not before `today`.
const comesRound = (day, today, months = 12) => {
  for (let turns = 1; ; turns += 1) {
    const next = addMonths(day, turns * months);
    if (next >= today) return next;
  }
};

const fields = (extra = {}) => ({
  category: 'BIRTHDAY', title: '엄마 생일', expires: null, target: null, assignee: null, repeatValue: 1, repeatUnit: 'YEAR',
  reminders: [0], memo: null, visibility: 'HOUSEHOLD', members: [], ...extra,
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
const renew = (db, household, deadline, round, on) =>
  rpc(db, 'select public.renew_deadline($1, $2, $3, $4, $5) as result', [randomUUID(), household, deadline, round, on]);
const prepare = (db, household, deadline, title, assignees, due = null) =>
  rpc(db, 'select public.create_deadline_task($1, $2, $3, $4, null, $5, $6, null, $7, true) as result',
    [randomUUID(), household, deadline, title, 'NORMAL', due, assignees]);
const get = async (db, household, deadline) => (await db.query(
  `select title, category, expires_on::text as expires, status, target_member_id, repeat_value, repeat_unit, reminders, visibility, members,
     owner_id, can_edit, can_share, reminder_to, allowed_assignees, round, version
   from public.get_deadline($1, $2)`, [household, deadline],
)).rows[0];
const list = async (db, household, filters = {}) => (await db.query(
  `select deadline_id, category, title, target_member_id, visibility, can_edit, total_count, due_count
   from public.list_deadlines($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
  [household, filters.category ?? 'ALL', filters.status ?? 'ALL', filters.target ?? null, filters.query ?? null, filters.sort ?? 'DUE',
    null, null, 50],
)).rows;
const titles = (rows) => rows.map((row) => row.title);
const calendar = async (db, household, from, to) => (await db.query(
  `select kind, title, category, visibility from public.list_calendar_events($1, $2, $3, $4, null) order by title`,
  [household, from, to, ['DEADLINE']])).rows;
const search = async (db, household, keyword) => (await db.query(
  `select kind, title, category, visibility from public.search_household($1, $2, 'DEADLINE', 50) order by title`, [household, keyword])).rows;
const expiryCount = async (db, household) =>
  (await db.query('select expiry_count from public.get_home_summary($1)', [household])).rows[0].expiry_count;
const taskTitles = async (db, household) => (await db.query(
  "select title from public.list_tasks($1, 'ALL', 'ALL', 'ALL', null, null, null, null, null, 50)", [household],
)).rows.map((row) => row.title);
const removeMember = (db, household, user) =>
  asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), household, user]));

async function service(db, sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const claim = async (db, now, limit = 100) => Object.fromEntries((await service(db,
  `select subject_id, subject_name, sensitive, days_before, outcome, recipients from public.claim_due_reminders($1, $2)`, [now, limit]))
  .map(({ subject_id: id, ...row }) => [id, row]));
// The stored row and its booked reminders, read past RLS as the database owner.
const stored = async (db, deadline) => (await db.query(
  `select expires_on::text as expires, round, version, schedule_version as schedule, updated_by,
     (select coalesce(json_agg(json_build_object('on', r.due_on::text, 'before', r.days_before, 'status', r.status) order by r.id), '[]')
       from zipmori_private.reminders r where r.subject_id = d.id) as reminders
   from public.deadlines d where d.id = $1`, [deadline])).rows[0];
// Whether the row says it changed after it was made.
const touched = async (db, deadline) => (await db.query(
  'select updated_at > created_at as later from public.deadlines where id = $1', [deadline])).rows[0].later;
// The move itself, as the database owner (nobody else may call it), with how many it says it moved.
const roll = async (db, now, limit = 100) => (await db.query(
  'select zipmori_private.roll_birthdays($1, $2) as moved', [now, limit])).rows[0].moved;
// An account asks to be deleted (its household closes when nobody else is in it), and comes back.
async function withdraw(db, user) {
  const claims = JSON.stringify({ amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - 30 }] });
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
  await asUser(db, user, () => rpc(db, 'select public.request_account_deletion($1) as result', [randomUUID()]));
}
const comeBack = (db, user) => asUser(db, user, () => rpc(db, 'select public.cancel_account_deletion($1) as result', [randomUUID()]));
const given = async (db) => (await db.query(
  `select (select count(*)::int from zipmori_private.heart_awards) as hearts, (select count(*)::int from public.deadline_renewals) as renewals`)).rows[0];
const claimPush = (db, now) => service(db,
  'select kind, subject_id, title, sensitive, days_before, tokens from public.claim_push_jobs($1, 100, 120)', [now]);
// The queues, read past RLS as the database owner.
const jobs = async (db, subject) => (await db.query(
  `select n.recipient_id as recipient, j.status, j.reason from zipmori_private.push_jobs j
   join public.notifications n on n.id = j.notification_id where n.subject_id = $1 order by n.recipient_id`, [subject])).rows;
const inbox = (db, user) => asUser(db, user, async () => (await db.query(
  'select subject_id from public.notifications order by id')).rows.map((row) => row.subject_id));
// COM-004 as its reader gets it.
const inboxList = (db, user, household, kind = 'DEADLINE') => asUser(db, user, async () => (await db.query(
  'select kind, subject_id, title, category from public.list_notifications($1, $2) order by id', [household, kind])).rows);
const settings = (db, user, column, value) => db.query(
  `insert into public.notification_settings (user_id, ${column}) values ($1, $2)
   on conflict (user_id) do update set ${column} = excluded.${column}`, [user, value]);
const device = (db, user) =>
  db.query('insert into zipmori_private.push_tokens (token, user_id, platform) values ($1, $2, $3)', [`ExponentPushToken[${user.slice(-1)}]`, user, 'ios']);
const recipientsOf = async (db, household, deadline) => (await db.query(
  "select zipmori_private.reminder_recipients($1, 'DEADLINE', $2) as people", [household, deadline])).rows[0].people;

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '생일 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  return { db, home, other, today };
}

test('a birthday is a deadline of its own category: saved, read back, filtered, shown on the calendar and found by search', async (t) => {
  const { db, home, today } = await family(t);
  const day = addDays(today, 10);
  const made = await asUser(db, owner, () => create(db, home, fields({ expires: day, target: member, visibility: 'SELECTED', members: [guest],
    reminders: [7, 0] })));
  assert.deepEqual([made.version, made.round, made.status, made.reminders_scheduled], [1, 1, 'DUE_SOON', 2]);
  const insurance = await asUser(db, owner, () => create(db, home, fields({ category: 'INSURANCE', title: '자동차 보험', expires: addDays(today, 5),
    repeatValue: null, repeatUnit: null })));

  await asUser(db, owner, async () => {
    assert.deepEqual(await get(db, home, made.deadline_id), {
      title: '엄마 생일', category: 'BIRTHDAY', expires: day, status: 'DUE_SOON', target_member_id: member, repeat_value: 1, repeat_unit: 'YEAR',
      reminders: [0, 7], visibility: 'SELECTED', members: [guest], owner_id: owner, can_edit: true, can_share: true, reminder_to: owner,
      allowed_assignees: [owner, guest], round: 1, version: 1,
    });
    assert.deepEqual((await list(db, home)).map((row) => [row.title, row.category]), [['자동차 보험', 'INSURANCE'], ['엄마 생일', 'BIRTHDAY']]);
    assert.deepEqual((await list(db, home, { category: 'BIRTHDAY' })).map((row) => [row.title, row.total_count, row.due_count]), [['엄마 생일', 1, 1]],
      'the filter takes the new category; the due count ignores the filter and counts the insurance alone: a birthday does not expire');
    assert.deepEqual((await list(db, home)).map((row) => row.due_count), [1, 1]);
    assert.equal(await expiryCount(db, home), 1, 'nor is it an expiry on the home');
    for (const category of ['INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER']) {
      assert.deepEqual(titles(await list(db, home, { category })), category === 'INSURANCE' ? ['자동차 보험'] : [], category);
    }
    assert.deepEqual(titles(await list(db, home, { target: member })), ['엄마 생일']);
    for (const category of ['BIRTHDAYS', 'birthday', '', 'ANNIVERSARY']) {
      await assert.rejects(list(db, home, { category }), code('22023', 'VALIDATION_ERROR'), `filter ${category}`);
      await assert.rejects(create(db, home, fields({ category, expires: day })), code('22023', 'VALIDATION_ERROR'), `create ${category}`);
    }
    await assert.rejects(db.query('select * from public.list_deadlines($1, null)', [home]), code('22023', 'VALIDATION_ERROR'), 'no filter');
    await assert.rejects(create(db, home, fields({ category: null, expires: day })), code('22023', 'VALIDATION_ERROR'), 'no category');
    // The rules of any deadline still hold for a birthday.
    for (const wrong of [{ title: 'x'.repeat(101) }, { expires: null }, { repeatValue: 0 }, { repeatValue: 1000 }, { repeatUnit: 'DAY' },
      { repeatValue: null }, { repeatUnit: null }, { reminders: [31] }, { reminders: [-1] }, { reminders: [0, 1, 2, 3, 4, 5] },
      { memo: 'x'.repeat(1001) }, { visibility: 'FRIENDS' }, { visibility: 'SELECTED', members: [] }, { visibility: 'PRIVATE', members: [guest] },
      { visibility: 'SELECTED', members: Array.from({ length: 21 }, () => randomUUID()) }]) {
      await assert.rejects(create(db, home, fields({ expires: day, ...wrong })), code('22023', 'VALIDATION_ERROR'), JSON.stringify(wrong));
    }
    assert.deepEqual(await calendar(db, home, today, addDays(today, 30)), [
      { kind: 'DEADLINE', title: '엄마 생일', category: 'BIRTHDAY', visibility: 'SELECTED' },
      { kind: 'DEADLINE', title: '자동차 보험', category: 'INSURANCE', visibility: 'HOUSEHOLD' },
    ]);
    assert.deepEqual(await search(db, home, '생일'), [{ kind: 'DEADLINE', title: '엄마 생일', category: 'BIRTHDAY', visibility: 'SELECTED' }]);

    // A deadline becomes a birthday and back through the ordinary edit.
    const turned = await update(db, home, insurance.deadline_id, 1, fields({ title: '할머니 생신', expires: addDays(today, 5) }));
    assert.equal(turned.version, 2);
    assert.deepEqual(titles(await list(db, home, { category: 'BIRTHDAY' })), ['할머니 생신', '엄마 생일']);
    await update(db, home, insurance.deadline_id, 2, fields({ category: 'OTHER', title: '할머니 생신', expires: addDays(today, 5) }));
    assert.deepEqual(titles(await list(db, home, { category: 'BIRTHDAY' })), ['엄마 생일']);
    await assert.rejects(update(db, home, insurance.deadline_id, 3, fields({ category: 'PARTY', title: '할머니 생신', expires: addDays(today, 5) })),
      code('22023', 'VALIDATION_ERROR'));
    // The categories that were there are still taken, by the command and by the table.
    for (const [turn, category] of ['INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER'].entries()) {
      const kept = await update(db, home, insurance.deadline_id, 3 + turn, fields({ category, title: '할머니 생신', expires: addDays(today, 5) }));
      assert.deepEqual([kept.version, (await get(db, home, insurance.deadline_id)).category], [4 + turn, category]);
    }
  });
  // The table itself takes the category and nothing unknown.
  await assert.rejects(db.query("update public.deadlines set category = 'PARTY' where id = $1", [made.deadline_id]), code('23514'));
  await db.query("update public.deadlines set category = 'BIRTHDAY' where id = $1", [insurance.deadline_id]);
});

test('a birthday is kept from its person: the chosen members read it and prepare for it, the person finds nothing', async (t) => {
  const { db, home, other, today } = await family(t);
  const day = addDays(today, 10);
  const { deadline_id: birthday } = await asUser(db, owner, () => create(db, home, fields({ expires: day, target: member, visibility: 'SELECTED',
    members: [guest] })));

  await asUser(db, guest, async () => {
    const seen = await get(db, home, birthday);
    assert.deepEqual([seen.title, seen.category, seen.can_edit, seen.can_share, seen.allowed_assignees], ['엄마 생일', 'BIRTHDAY', false, false, [owner, guest]]);
    assert.deepEqual((await list(db, home)).map((row) => [row.title, row.can_edit]), [['엄마 생일', false]], 'listed for a chosen member, not theirs to change');
    assert.equal(await expiryCount(db, home), 0);
    const cake = await prepare(db, home, birthday, '케이크 예약', [owner, guest], addDays(today, 8));
    assert.equal(cake.deadline_id, birthday);
    await assert.rejects(prepare(db, home, birthday, '꽃 사기', [member]), code('22023', 'ASSIGNEE_NOT_ALLOWED'));
    await assert.rejects(renew(db, home, birthday, 1, addDays(day, 365)), code('42501', 'NOT_OWNER'), 'a reader does not move it');
    assert.deepEqual(await taskTitles(db, home), ['케이크 예약']);
  });
  await asUser(db, member, async () => {
    assert.deepEqual(await list(db, home), []);
    assert.deepEqual(await list(db, home, { category: 'BIRTHDAY' }), []);
    assert.deepEqual(await list(db, home, { target: member }), [], 'not even asked for by its person');
    assert.deepEqual(await calendar(db, home, today, addDays(today, 30)), []);
    assert.deepEqual(await search(db, home, '생일'), []);
    assert.equal(await expiryCount(db, home), 0);
    assert.deepEqual(await taskTitles(db, home), [], 'what is prepared for it is kept too');
    await assert.rejects(get(db, home, birthday), code('PT404', 'NOT_FOUND'));
    await assert.rejects(renew(db, home, birthday, 1, addDays(day, 365)), code('PT404', 'NOT_FOUND'));
    await assert.rejects(prepare(db, home, birthday, '내 선물', [member]), code('PT404', 'NOT_FOUND'));
    assert.deepEqual((await db.query('select id from public.deadlines')).rows, [], 'the row policy says the same');
  });
  await asUser(db, outsider, async () => {
    await assert.rejects(list(db, home, { category: 'BIRTHDAY' }), code('42501', 'FORBIDDEN'));
    await assert.rejects(get(db, home, birthday), code('42501', 'FORBIDDEN'));
    assert.deepEqual(await list(db, other, { category: 'BIRTHDAY' }), []);
  });

  // What is prepared for it reminds the ones who prepare, without its name (the task rule that was there).
  assert.deepEqual(Object.values(await claim(db, at9(addDays(today, 8)))), [
    { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED', recipients: [owner, guest] }]);
  assert.deepEqual(await inbox(db, member), []);
  assert.deepEqual((await inboxList(db, guest, home, 'ALL')).map((row) => [row.kind, row.title, row.category]), [['TASK', '케이크 예약', null]],
    'a category is a deadline\'s');

  // Moved to next year by the one who registered it: the reminders follow the new day.
  const next = addDays(day, 365);
  const moved = await asUser(db, owner, () => renew(db, home, birthday, 1, next));
  assert.deepEqual([moved.round, moved.expires_on, moved.status, moved.reminders_scheduled], [2, next, 'NORMAL', 1]);
  assert.deepEqual(await claim(db, at9(day)), {}, 'nothing is due on the old day any more');
  assert.deepEqual((await claim(db, at9(next)))[birthday], { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED',
    recipients: [owner, guest] });
  assert.deepEqual(await inbox(db, member), [], 'still nothing for its person');
});

test('a birthday reminds everyone who reads it but its person; any other deadline still reminds one', async (t) => {
  const { db, home, today } = await family(t);
  const day = addDays(today, 2);
  for (const user of [owner, member, guest]) await device(db, user);
  const add = async (user, extra) => (await asUser(db, user, () => create(db, home, fields({ expires: day, ...extra })))).deadline_id;
  const kept = await add(owner, { target: member, visibility: 'SELECTED', members: [guest] });
  const alone = await add(guest, { title: '아빠 생일', target: owner, visibility: 'PRIVATE' });
  const grandma = await add(member, { title: '할머니 생신' });
  const open = await add(member, { title: '막내 생일', target: guest });
  const insurance = await add(owner, { category: 'INSURANCE', title: '자동차 보험', visibility: 'SELECTED', members: [member, guest], assignee: guest,
    repeatValue: null, repeatUnit: null });
  const contract = await add(member, { category: 'CONTRACT', title: '전세 계약', repeatValue: null, repeatUnit: null });

  assert.deepEqual(await recipientsOf(db, home, kept), [owner, guest]);
  assert.deepEqual(await recipientsOf(db, home, alone), [guest]);
  assert.deepEqual(await recipientsOf(db, home, grandma), [owner, member, guest], 'nobody of the household is its person');
  assert.deepEqual(await recipientsOf(db, home, open), [owner, member], 'its person reads it and is still not reminded');
  assert.deepEqual(await recipientsOf(db, home, insurance), [guest], 'the assignee alone, as before');
  assert.deepEqual(await recipientsOf(db, home, contract), [member], 'the owner alone, as before');
  assert.deepEqual(await recipientsOf(db, home, randomUUID()), []);
  assert.deepEqual((await db.query("select zipmori_private.reminder_recipients($1, 'PARTY', $2) as people", [home, kept])).rows[0].people, []);

  // Someone who turned expiry reminders off gets no birthday either (the same switch).
  await settings(db, guest, 'deadline_enabled', false);
  assert.deepEqual(await claim(db, `${day}T08:59:59+09:00`), {}, 'not before nine in the morning of the household');
  const first = await claim(db, at9(day));
  assert.deepEqual(first, {
    [kept]: { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED', recipients: [owner] },
    [alone]: { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED', recipients: [] },
    [grandma]: { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED', recipients: [owner, member] },
    [open]: { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED', recipients: [owner, member] },
    [insurance]: { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED', recipients: [] },
    [contract]: { subject_name: '전세 계약', sensitive: false, days_before: 0, outcome: 'PROCESSED', recipients: [member] },
  });
  assert.deepEqual(await inbox(db, owner), [kept, grandma, open]);
  assert.deepEqual(await inbox(db, member), [grandma, open, contract], 'nothing about her own birthday');
  assert.deepEqual(await inbox(db, guest), []);
  assert.deepEqual(await claim(db, at9(day)), {}, 'each reminder is taken once');
  assert.deepEqual(await inbox(db, owner), [kept, grandma, open], 'and nobody is told twice');
  const row = (subject, title, category) => ({ kind: 'DEADLINE', subject_id: subject, title, category });
  assert.deepEqual(await inboxList(db, owner, home), [row(kept, '엄마 생일', 'BIRTHDAY'), row(grandma, '할머니 생신', 'BIRTHDAY'),
    row(open, '막내 생일', 'BIRTHDAY')], 'the inbox knows a birthday from an expiry');
  assert.deepEqual(await inboxList(db, member, home), [row(grandma, '할머니 생신', 'BIRTHDAY'), row(open, '막내 생일', 'BIRTHDAY'),
    row(contract, '전세 계약', 'CONTRACT')]);
  assert.deepEqual(await inboxList(db, member, home, 'TASK'), []);
  assert.deepEqual(await jobs(db, grandma), [{ recipient: owner, status: 'PENDING', reason: null }, { recipient: member, status: 'PENDING', reason: null }]);

  // Before the push goes: the one who became its person, and the one who no longer reads it, get none.
  await asUser(db, member, () => update(db, home, grandma, 1, fields({ title: '할머니 생신', expires: day, target: owner })));
  await asUser(db, member, () => update(db, home, open, 1, fields({ title: '막내 생일', expires: day, target: guest, visibility: 'PRIVATE' })));
  const pushes = await claimPush(db, at9(day));
  assert.deepEqual(pushes.map((row) => [row.subject_id, row.kind, row.title, row.sensitive, row.tokens]).sort(), [
    [kept, 'DEADLINE', null, true, ['ExponentPushToken[1]']],
    [grandma, 'DEADLINE', null, true, ['ExponentPushToken[3]']],
    [open, 'DEADLINE', null, true, ['ExponentPushToken[3]']],
    [contract, 'DEADLINE', '전세 계약', false, ['ExponentPushToken[3]']],
  ].sort(), 'a birthday goes without its name, shared with the household or not');
  assert.deepEqual(await jobs(db, grandma), [{ recipient: owner, status: 'CANCELLED', reason: 'RECIPIENT_CHANGED' },
    { recipient: member, status: 'SENDING', reason: null }]);
  assert.deepEqual(await jobs(db, open), [{ recipient: owner, status: 'CANCELLED', reason: 'NO_ACCESS' }, { recipient: member, status: 'SENDING', reason: null }]);
  assert.deepEqual(await inboxList(db, owner, home), [row(kept, '엄마 생일', 'BIRTHDAY'), row(grandma, '할머니 생신', 'BIRTHDAY')],
    'what is no longer read leaves the inbox, and a birthday that became one\'s own stays as it was read');
});

test('people come and go: a member who left is not reminded, a person who left stays its person, an emptied person leaves it to its readers', async (t) => {
  const { db, home, today } = await family(t);
  const day = addDays(today, 3);
  const { deadline_id: birthday } = await asUser(db, owner, () => create(db, home, fields({ expires: day, target: member, visibility: 'SELECTED',
    members: [guest] })));
  const { deadline_id: shared } = await asUser(db, owner, () => create(db, home, fields({ title: '막내 생일', expires: day, target: guest })));
  assert.deepEqual([await recipientsOf(db, home, birthday), await recipientsOf(db, home, shared)], [[owner, guest], [owner, member]]);
  // Registered by its own person for nobody else (the app does not offer this): there is nobody to remind.
  const { deadline_id: own } = await asUser(db, owner, () => create(db, home, fields({ title: '내 생일', expires: day, target: owner,
    visibility: 'PRIVATE' })));
  assert.deepEqual(await recipientsOf(db, home, own), []);

  await removeMember(db, home, guest);
  assert.deepEqual(await recipientsOf(db, home, birthday), [owner], 'a reader who left');
  assert.deepEqual(await recipientsOf(db, home, shared), [owner, member], 'its person left: still its person, still nobody new');
  assert.equal((await asUser(db, owner, () => get(db, home, shared))).target_member_id, guest);

  // What deleting the account does to a deadline's person (S18-D): it is emptied, and the row version moves.
  await db.query('select zipmori_private.release_member_references($1)', [guest]);
  const emptied = await asUser(db, member, () => get(db, home, shared));
  assert.deepEqual([emptied.target_member_id, emptied.category, emptied.version], [null, 'BIRTHDAY', 2]);
  assert.deepEqual(await recipientsOf(db, home, shared), [owner, member]);

  await removeMember(db, home, member);
  assert.deepEqual(await recipientsOf(db, home, birthday), [owner], 'the person left the household: the birthday is still kept from them');
  const due = await claim(db, at9(day));
  assert.deepEqual([due[birthday].recipients, due[own].recipients], [[owner], []]);
  await asUser(db, member, async () => {
    await assert.rejects(get(db, home, birthday), code('42501', 'FORBIDDEN'));
  });
});

test('a birthday that repeats moves to its next year by itself once its day has passed; nobody renewed it, so no history and no heart', async (t) => {
  const { db, home, other, today } = await family(t);
  const day = addDays(today, 3);
  const next = addMonths(day, 12);
  const add = async (user, household, extra) => (await asUser(db, user, () => create(db, household, fields({ expires: day, ...extra })))).deadline_id;
  const yearly = await add(owner, home, { target: member, visibility: 'SELECTED', members: [guest], reminders: [0, 7] });
  const lunar = await add(member, home, { title: '할머니 생신(음력)', repeatValue: null, repeatUnit: null });
  const insurance = await add(owner, home, { category: 'INSURANCE', title: '자동차 보험' });
  const removed = await add(owner, home, { title: '지운 생일' });
  await asUser(db, owner, () => rpc(db, 'select public.delete_deadline($1, $2, $3, 1) as result', [randomUUID(), home, removed]));
  assert.deepEqual(titles(await asUser(db, owner, () => list(db, home, { category: 'BIRTHDAY' }))).sort(), ['엄마 생일', '할머니 생신(음력)'],
    'a deleted birthday is not listed');
  const far = await add(outsider, other, { title: '먼 가족 생일' });
  const abroad = await add(outsider, other, { title: '해외 가족 생일' });
  const before = await given(db);
  assert.deepEqual(await stored(db, yearly), { expires: day, round: 1, version: 1, schedule: 1, updated_by: owner,
    reminders: [{ on: day, before: 0, status: 'PENDING' }] });
  assert.equal(await touched(db, yearly), false);

  // On the day itself, to its last second in the household, it is today's birthday.
  assert.deepEqual((await claim(db, `${day}T23:59:59+09:00`))[yearly], { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED',
    recipients: [owner, guest] });
  assert.deepEqual((await stored(db, yearly)).expires, day);
  assert.equal((await asUser(db, owner, () => get(db, home, yearly))).status, 'DUE_SOON');

  // The day after, where the household is: another household still in the day before keeps its own.
  await db.query("update public.households set timezone = 'America/Los_Angeles' where id = $1", [other]);
  const earlier = await add(owner, home, { title: '둘째 생일', target: guest, expires: addDays(day, -1) });
  assert.deepEqual(await claim(db, midnight(addDays(day, 1)), 1), {}, 'nothing is due, and a reminder of the day that moved is not sent late');
  assert.deepEqual([(await stored(db, earlier)).expires, (await stored(db, yearly)).expires], [addMonths(addDays(day, -1), 12), day],
    'as many as the worker asked for, the longest past first');
  assert.deepEqual(await claim(db, midnight(addDays(day, 1))), {});
  assert.deepEqual(await stored(db, yearly), { expires: next, round: 1, version: 2, schedule: 2, updated_by: owner, reminders: [
    { on: day, before: 0, status: 'PROCESSED' }, { on: next, before: 0, status: 'PENDING' }, { on: next, before: 7, status: 'PENDING' }] },
  'the same day next year with its reminders, the 7 days before that had already passed this year included');
  assert.equal(await touched(db, yearly), true, 'the row says when it moved');
  assert.deepEqual((await stored(db, earlier)).reminders.map((row) => row.status), ['CANCELLED', 'PENDING']);
  assert.deepEqual([(await stored(db, far)).expires, (await stored(db, abroad)).expires], [day, day], 'still the birthday where that household is');
  assert.deepEqual(await given(db), before, 'no renewal is recorded and no heart is given');
  const seen = await asUser(db, owner, () => get(db, home, yearly));
  assert.deepEqual([seen.expires, seen.status, seen.round, seen.version, seen.members, seen.target_member_id], [next, 'NORMAL', 1, 2, [guest], member]);
  await assert.rejects(asUser(db, member, () => get(db, home, yearly)), code('PT404', 'NOT_FOUND'), 'still kept from its person');
  // A form opened before the move cannot put the old day back.
  await assert.rejects(asUser(db, owner, () => update(db, home, yearly, 1, fields({ expires: day, target: member, visibility: 'SELECTED',
    members: [guest] }))), code('PT409', 'DEADLINE_CHANGED'));

  // What does not move by itself: a birthday set by hand each year, any other deadline with a period, a deleted one.
  for (const [id, label] of [[lunar, 'no period'], [insurance, 'not a birthday'], [removed, 'deleted']]) {
    assert.deepEqual([(await stored(db, id)).expires, (await stored(db, id)).version], [day, id === removed ? 2 : 1], label);
  }
  // Moved once: asking again changes nothing.
  assert.deepEqual(await claim(db, midnight(addDays(day, 1))), {});
  assert.equal((await stored(db, yearly)).version, 2);

  // The other household's day comes too.
  await claim(db, `${addDays(day, 1)}T00:00:00-08:00`);
  assert.deepEqual([(await stored(db, far)).expires, (await stored(db, abroad)).expires], [next, next]);

  // Next year it reminds the same people, and moves on again.
  assert.deepEqual((await claim(db, at9(addDays(next, -7))))[yearly], { subject_name: null, sensitive: true, days_before: 7, outcome: 'PROCESSED',
    recipients: [owner, guest] });
  assert.deepEqual((await claim(db, at9(next)))[yearly], { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED',
    recipients: [owner, guest] });
  await claim(db, midnight(addDays(next, 1)));
  assert.deepEqual([(await stored(db, yearly)).expires, (await stored(db, yearly)).version], [addMonths(day, 24), 3]);
  assert.deepEqual(await given(db), before);
});

test('a birthday found long past comes round to its next day in one move; 29 February and a period in months are counted from the stored day', async (t) => {
  const { db, home, other, today } = await family(t);
  const add = async (extra, user = owner, household = home) =>
    (await asUser(db, user, () => create(db, household, fields(extra)))).deadline_id;
  const old = await add({ expires: '2020-03-10' });
  const leap = await add({ title: '윤일 생일', expires: '2024-02-29' });
  const monthly = await add({ title: '달마다', expires: '2025-01-31', repeatValue: 5, repeatUnit: 'MONTH' });
  // Days set from today, so that what they tell apart does not depend on the year the test runs in.
  const days = {
    // Its second year is the first that is not past: one turn is not enough, three are too many.
    twoYears: addDays(addMonths(today, -24), 10),
    // A year of its two-year period would land 10 days ahead; its own period lands a year later.
    biennial: addDays(addMonths(today, -12), 10),
    // Five months on is 10 days ahead; five years would be something else.
    fiveMonths: addDays(addMonths(today, -5), 10),
    // A year on is today itself (the 28th, for a 29 February): it stops there.
    lastYear: addMonths(today, -12),
  };
  const twoYears = await add({ title: '재작년 생일', expires: days.twoYears });
  const biennial = await add({ title: '두 해마다', expires: days.biennial, repeatValue: 2 });
  const fiveMonths = await add({ title: '다섯 달마다', expires: days.fiveMonths, repeatValue: 5, repeatUnit: 'MONTH' });
  const lastYear = await add({ title: '작년 오늘', expires: days.lastYear });
  const todays = await add({ title: '오늘 생일', expires: today });
  const yesterday = await add({ title: '어제 생일', expires: addDays(today, -1), reminders: [0, 1, 30] });
  // A household that closed keeps its birthdays where they were, until it opens again.
  const closed = await add({ title: '닫힌 가족 생일', expires: '2020-03-10' }, outsider, other);
  await withdraw(db, outsider);

  assert.equal(await roll(db, at9(today)), 8, 'every one that had passed where people still are, and it says how many');
  assert.equal(await roll(db, at9(today)), 0, 'moved once');
  assert.deepEqual((await stored(db, old)).expires, comesRound('2020-03-10', today));
  assert.deepEqual((await stored(db, leap)).expires, comesRound('2024-02-29', today));
  assert.match((await stored(db, leap)).expires, /-02-2[89]$/);
  assert.deepEqual((await stored(db, monthly)).expires, comesRound('2025-01-31', today, 5));
  assert.deepEqual((await stored(db, twoYears)).expires, comesRound(days.twoYears, today));
  assert.deepEqual((await stored(db, biennial)).expires, comesRound(days.biennial, today, 24));
  assert.deepEqual((await stored(db, fiveMonths)).expires, comesRound(days.fiveMonths, today, 5));
  assert.deepEqual((await stored(db, lastYear)).expires, comesRound(days.lastYear, today));
  assert.deepEqual([(await stored(db, closed)).expires, (await stored(db, closed)).version], ['2020-03-10', 1]);
  await comeBack(db, outsider);
  assert.equal(await roll(db, at9(today)), 1);
  assert.deepEqual([(await stored(db, closed)).expires, (await stored(db, closed)).version], [comesRound('2020-03-10', today), 2]);
  assert.deepEqual(await stored(db, todays), { expires: today, round: 1, version: 1, schedule: 1, updated_by: owner,
    reminders: (await stored(db, todays)).reminders }, 'today is not past');
  const moved = await stored(db, yesterday);
  const next = addMonths(addDays(today, -1), 12);
  assert.deepEqual([moved.expires, moved.version, moved.reminders], [next, 2, [{ on: next, before: 0, status: 'PENDING' },
    { on: next, before: 1, status: 'PENDING' }, { on: next, before: 30, status: 'PENDING' }]]);
  for (const id of [old, leap, monthly, twoYears, biennial, fiveMonths, lastYear, closed]) {
    assert.ok((await stored(db, id)).expires >= today, 'never left in the past');
  }
});

test('deadlines made before the category existed are as they were: who reads, who is reminded and what the push may say', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '예전 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  const day = addDays(today, 2);
  const old = (user, extra) => asUser(db, user, async () => (await create(db, home, fields({ category: 'CONTRACT', title: '전세 계약', expires: day,
    repeatValue: null, repeatUnit: null, ...extra }))).deadline_id);
  await assert.rejects(asUser(db, owner, () => create(db, home, fields({ expires: day }))), code('22023', 'VALIDATION_ERROR'),
    'before the migration the category is not known');
  const open = await old(owner, { assignee: member });
  const secret = await old(member, { title: '비밀 계약', visibility: 'PRIVATE' });
  const some = await old(owner, { title: '건강 보험', category: 'INSURANCE', visibility: 'SELECTED', members: [guest], target: member });
  await old(owner, { title: '먼 계약', expires: addDays(today, 100) });
  const listed = await asUser(db, owner, () => list(db, home));
  assert.deepEqual(listed.map((row) => [row.total_count, row.due_count]), [[3, 2], [3, 2], [3, 2]], 'what is far off is listed and not counted as due');

  await applyRest();
  assert.deepEqual(await asUser(db, owner, () => list(db, home)), listed, 'the same rows, categories and counts');
  assert.deepEqual(await asUser(db, member, async () => titles(await list(db, home)).sort()), ['먼 계약', '비밀 계약', '전세 계약']);
  assert.deepEqual(await claim(db, at9(day)), {
    [open]: { subject_name: '전세 계약', sensitive: false, days_before: 0, outcome: 'PROCESSED', recipients: [member] },
    [secret]: { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED', recipients: [member] },
    [some]: { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED', recipients: [owner] },
  });
  // The old row becomes a birthday by an edit: from then on it reminds as one.
  await asUser(db, owner, () => update(db, home, some, 1, fields({ title: '엄마 생일', expires: addDays(day, 1), visibility: 'SELECTED', members: [guest],
    target: member })));
  assert.deepEqual((await claim(db, at9(addDays(day, 1))))[some], { subject_name: null, sensitive: true, days_before: 0, outcome: 'PROCESSED',
    recipients: [owner, guest] });
});

test('moving the birthdays on does not hold up what is due: when it fails nothing of it is kept, the reminders are still taken, and the next run moves them', async (t) => {
  const { db, home, today } = await family(t);
  const day = addDays(today, 3);
  const add = async (extra) => (await asUser(db, owner, () => create(db, home, fields({ expires: day, ...extra })))).deadline_id;
  const insurance = await add({ category: 'INSURANCE', title: '자동차 보험' });
  const passed = await add({ title: '지난 생일', expires: addDays(day, -1) });

  // The move breaks after it has moved something: a stand-in for anything that can go wrong inside it.
  await db.exec('alter function zipmori_private.roll_birthdays(timestamptz, integer) rename to roll_birthdays_that_works');
  await db.exec(`create function zipmori_private.roll_birthdays(p_now timestamptz, p_limit integer) returns integer
    language plpgsql security definer set search_path = '' as $$
    begin
      raise exception 'broke after moving %', zipmori_private.roll_birthdays_that_works(p_now, p_limit);
    end $$`);
  await assert.rejects(roll(db, at9(day)), /broke after moving 1/, 'the stand-in moves one and then fails');
  const due = await claim(db, at9(day));
  assert.deepEqual(due[insurance], { subject_name: '자동차 보험', sensitive: false, days_before: 0, outcome: 'PROCESSED', recipients: [owner] },
    'what is due is still taken');
  assert.equal(due[passed].outcome, 'EXPIRED', 'the reminder of the day that passed is closed, not sent late');
  assert.deepEqual([(await stored(db, passed)).expires, (await stored(db, passed)).version, (await stored(db, passed)).schedule],
    [addDays(day, -1), 1, 1], 'nothing of the failed move is kept');

  // Once it works again the next run moves the birthday on.
  await db.exec('drop function zipmori_private.roll_birthdays(timestamptz, integer)');
  await db.exec('alter function zipmori_private.roll_birthdays_that_works(timestamptz, integer) rename to roll_birthdays');
  assert.deepEqual(await claim(db, at9(day)), {});
  assert.deepEqual([(await stored(db, passed)).expires, (await stored(db, passed)).version, (await stored(db, passed)).schedule],
    [addMonths(addDays(day, -1), 12), 2, 2]);
});

test('who may call what: the new rule is the database\'s own, and the re-created functions keep their callers', async (t) => {
  // Supabase grants new functions to anon, authenticated and service_role by default; the test platform does not,
  // so set that up first to see the migration take it back.
  const { db, applyRest } = await setupBefore(t, migration);
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await db.exec('alter default privileges in schema zipmori_private grant execute on functions to anon, authenticated, service_role');
  await applyRest();
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '생일 가족'));
  await addMember(db, home, member);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  const { deadline_id: birthday } = await asUser(db, owner, () => create(db, home, fields({ expires: addDays(today, 3), target: member,
    visibility: 'PRIVATE' })));
  const privileges = async (signature) => (await db.query(
    `select has_function_privilege('anon', $1, 'EXECUTE') as anon, has_function_privilege('authenticated', $1, 'EXECUTE') as app,
       has_function_privilege('service_role', $1, 'EXECUTE') as service, p.prosecdef as definer, p.proconfig as config,
       exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0) as everyone
     from pg_proc p where p.oid = $1::regprocedure`, [signature])).rows[0];
  const hidden = { anon: false, app: false, service: false, definer: true, config: ['search_path=""'], everyone: false };
  assert.deepEqual(await privileges('zipmori_private.birthday_reminder_to(uuid,uuid)'), hidden);
  assert.deepEqual(await privileges('zipmori_private.roll_birthdays(timestamp with time zone,integer)'), hidden);
  // The worker's step, made again in place: still the worker's alone.
  assert.deepEqual(await privileges('public.claim_due_reminders(timestamp with time zone,integer)'), { ...hidden, service: true });
  assert.deepEqual(await privileges('zipmori_private.reminder_recipients(uuid,text,uuid)'), hidden);
  assert.deepEqual(await privileges('zipmori_private.notification_subject(uuid,text,uuid)'), hidden);
  assert.deepEqual(await privileges('zipmori_private.check_deadline_fields(uuid,text,text,date,integer,text,integer[],text,text,uuid[])'),
    { ...hidden, definer: false });
  assert.deepEqual(await privileges('public.list_deadlines(uuid,text,text,uuid,text,text,text,uuid,integer)'), { ...hidden, app: true });
  assert.deepEqual(await privileges('public.get_home_summary(uuid)'), { ...hidden, app: true, definer: false });
  // Made again, so its callers were given again: signed-in people, through row security.
  assert.deepEqual(await privileges('public.list_notifications(uuid,text,boolean,timestamp with time zone,bigint,integer)'),
    { ...hidden, app: true, definer: false });
  for (const user of [member, null]) {
    await asUser(db, user, async () => {
      await assert.rejects(db.query('select zipmori_private.birthday_reminder_to($1, $2)', [home, birthday]), code('42501'));
      await assert.rejects(db.query("select zipmori_private.reminder_recipients($1, 'DEADLINE', $2)", [home, birthday]), code('42501'));
      await assert.rejects(db.query('select zipmori_private.roll_birthdays(now(), 100)'), code('42501'));
      await assert.rejects(db.query('select * from public.claim_due_reminders(now(), 100)'), code('42501'));
    });
  }
  await assert.rejects(service(db, 'select zipmori_private.roll_birthdays(now(), 100)'), code('42501'), 'the worker moves birthdays only through its step');
  await assert.rejects(service(db, 'select * from public.claim_due_reminders(null, 100)'), code('22023', 'VALIDATION_ERROR'));
  for (const limit of ['501', '0', 'null']) {
    await assert.rejects(service(db, `select * from public.claim_due_reminders(now(), ${limit})`), code('22023', 'VALIDATION_ERROR'), limit);
  }
  await asUser(db, null, async () => {
    await assert.rejects(db.query('select * from public.list_deadlines($1)', [home]), code('42501'));
    await assert.rejects(db.query('select * from public.list_notifications($1)', [home]), code('42501'));
  });
  await assert.rejects(service(db, 'select * from public.list_notifications($1)', [home]), code('42501'));
  await assert.rejects(asUser(db, outsider, () => db.query('select * from public.list_notifications($1)', [home])), code('42501', 'NOT_MEMBER'));
});
