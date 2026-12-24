// S23-H: the turns of a repeating task go round the family. A rule version gives each occurrence it makes to one of
// its members, in the order given. The occurrence the repeat is set from keeps whoever it has and the turns go on
// from there: after the one member of the order who has it, else from the first. A date that is not made takes no
// turn. Without an order the repeat is as it was (S11): every occurrence gets all the assignees.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const migration = '20261224000300_task_rotation.sql';
const createTask = (db, household, title, assignees, due, time = null) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, $6, $7, null, true) as result',
    [randomUUID(), household, title, 'NORMAL', due, time, assignees]);
const fields = (household, occurrence, version, rule, request) => [
  request, household, occurrence, version, rule.frequency ?? null, rule.interval ?? (rule.frequency ? 1 : null), rule.weekdays ?? null,
  rule.day ?? null, rule.end ?? null, rule.notify ?? (rule.frequency ? 0 : null),
];
// The command as it was (S11), without an order.
const repeat = (db, household, occurrence, version, rule = {}, request = randomUUID()) =>
  rpc(db, 'select public.set_task_repeat($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) as result', fields(household, occurrence, version, rule, request));
// With an order of turns (null: none).
const rotate = (db, household, occurrence, version, rule, order, request = randomUUID()) =>
  rpc(db, 'select public.set_task_repeat($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::uuid[]) as result',
    [...fields(household, occurrence, version, rule, request), order]);
const fill = (db, household, through = null) =>
  rpc(db, 'select public.fill_task_occurrences($1, $2) as result', [household, through]);
const status = (db, household, occurrence, action) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, action]);
const remove = (db, household, occurrence, version) =>
  rpc(db, 'select public.delete_task($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, version]);
const get = async (db, household, occurrence) =>
  (await db.query('select * from public.get_task($1, $2)', [household, occurrence])).rows[0];
// Read past RLS (the test runs as the database owner): what was made and for whom.
const series = async (db, task) => (await db.query(
  `select o.id, o.scheduled_date::text as slot, o.status, o.rule_id, o.version,
     (select coalesce(array_agg(a.user_id order by a.user_id), '{}') from public.task_assignees a where a.occurrence_id = o.id) as assignees
   from public.task_occurrences o where o.task_id = $1 and o.deleted_at is null order by o.scheduled_date, o.id`, [task],
)).rows;
const turns = async (db, task) => (await series(db, task)).map((row) => [row.slot, row.assignees]);
const people = async (db, task, from, to) => (await turns(db, task)).slice(from, to).map(([, taken]) => taken);
const rules = async (db, task) => (await db.query(
  `select id, starts_on::text as starts, cutoff::text as cutoff, assign_mode as mode, next_turn as next, assignees
   from public.task_rules where task_id = $1 order by created_at, starts_on`, [task],
)).rows;
// The household calendar day is the only clock the generation reads (D-04, D-06).
const setToday = (db, day) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${day}'; $$;`);
const days = (from, to, every = 1) => {
  const out = [];
  for (let at = new Date(`${from}T00:00:00Z`); at <= new Date(`${to}T00:00:00Z`); at.setUTCDate(at.getUTCDate() + every)) {
    out.push(at.toISOString().slice(0, 10));
  }
  return out;
};
// Every Monday; 2027-01-04, the day the tests start on, is one.
const weekly = { frequency: 'WEEKLY', interval: 1, weekdays: [1] };
const leave = (db, household, user) => asUser(db, owner, () =>
  rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), household, user]));

// `before` runs on the database as it is before this migration: what the migration has to deal with.
async function family(t, before = null) {
  const { db, applyRest } = await setupBefore(t, before ? migration : null);
  if (before) await before(db);
  await applyRest();
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '돌아가는 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await setToday(db, '2027-01-04');
  return { db, home, other };
}

test('the occurrences made go to one member at a time, in the order given and round again; a later fill goes on where the last one stopped', async (t) => {
  const { db, home } = await family(t);
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '분리수거', [owner, member], '2027-01-04', '09:00'));
  const order = [guest, owner, member];
  const saved = await asUser(db, member, () => rotate(db, home, first, 1, weekly, order));
  assert.deepEqual([saved.generated, saved.removed, saved.version], [12, 0, 2]);

  const made = await turns(db, task);
  assert.deepEqual(made.map(([slot]) => slot), days('2027-01-04', '2027-03-29', 7));
  assert.deepEqual(made[0][1], [owner, member], 'the one it is set from is as it was');
  // Two have that one, so the turns start with the first of the order.
  assert.deepEqual(made.slice(1).map(([, taken]) => taken), Array.from({ length: 12 }, (_, index) => [order[index % 3]]),
    'one each, in the order given, and round again');
  assert.deepEqual((await rules(db, task)).map((rule) => [rule.mode, rule.next, rule.assignees]), [['ROTATE', 0, order]],
    'the order is kept as it was given, with whose turn is next');
  assert.ok((await series(db, task)).every((row) => row.rule_id === saved.rule_id && row.status === 'READY'));

  // Filling again makes nothing and moves no turn; a later fill goes on where the last one stopped.
  assert.equal((await asUser(db, guest, () => fill(db, home))).generated, 0);
  assert.equal((await rules(db, task))[0].next, 0);
  await setToday(db, '2027-02-01');
  assert.equal((await asUser(db, guest, () => fill(db, home))).generated, 4);
  const later = (await turns(db, task)).slice(13);
  assert.deepEqual(later.map(([slot]) => slot), days('2027-04-05', '2027-04-26', 7));
  assert.deepEqual(later.map(([, taken]) => taken), [[guest], [owner], [member], [guest]]);
  assert.equal((await rules(db, task))[0].next, 1);

  // What the detail and the history say: the order for the screen, a count for the record.
  const detail = await asUser(db, guest, () => get(db, home, first));
  assert.deepEqual(detail.repeat, {
    rule_id: saved.rule_id, frequency: 'WEEKLY', interval: 1, weekdays: [1], day_of_month: null, starts_on: '2027-01-04',
    end_date: null, notify_before: 0, active: true, scheduled_date: '2027-01-04', rotation: order,
  });
  const events = (await asUser(db, guest, () => db.query('select kind, detail from public.list_task_events($1, $2)', [home, first]))).rows;
  assert.deepEqual(events.map((row) => [row.kind, row.detail.rotation]), [['REPEAT_SET', 3], ['CREATED', undefined]]);
  for (const person of order) assert.ok(!JSON.stringify(events[0].detail).includes(person), 'the record names nobody');
});

test('the reminder of each occurrence goes to the one member whose turn it is, once', async (t) => {
  // The real household day here: a reminder is booked only for a time still to come (D-06).
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '알림 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '설거지', [owner], tomorrow, '09:00'));
  await asUser(db, owner, () => rotate(db, home, first, 1, { frequency: 'DAILY' }, [owner, member, guest]));
  const made = (await series(db, task)).slice(0, 4);
  assert.deepEqual(made.map((row) => [row.slot, row.assignees]), days(tomorrow, made[3].slot).map((day, index) => [day, [[owner], [member], [guest], [owner]][index]]));

  const claim = async (now) => {
    await db.exec('set role service_role');
    try {
      return (await db.query('select subject_id, outcome, recipients from public.claim_due_reminders($1, 100)', [now])).rows;
    } finally {
      await db.exec('reset role');
    }
  };
  // Each day at its time: one reminder, to whoever has that day.
  const told = [];
  for (const row of made) told.push(...await claim(`${row.slot}T09:00:00+09:00`));
  assert.deepEqual(told.map((row) => [row.subject_id, row.outcome, row.recipients]), made.map((row) => [row.id, 'PROCESSED', row.assignees]));
  const inbox = (user) => asUser(db, user, async () => (await db.query(
    "select subject_id from public.notifications where kind = 'TASK' order by due_on, id")).rows.map((row) => row.subject_id));
  assert.deepEqual(await inbox(owner), [made[0].id, made[3].id]);
  assert.deepEqual(await inbox(member), [made[1].id]);
  assert.deepEqual(await inbox(guest), [made[2].id]);
  assert.deepEqual(await claim(`${made[3].slot}T09:00:00+09:00`), [], 'a turn is told once');
});

test('the turns go on from the occurrence the repeat is set from: after the one member of the order who has it, else from the first', async (t) => {
  const { db, home } = await family(t);
  const order = [owner, member, guest];
  const cases = [
    // The first of the order has it: the second is next.
    ['엄마부터', [owner], order, [[member], [guest], [owner], [member]], 1],
    ['가운데부터', [member], order, [[guest], [owner], [member], [guest]], 2],
    // The last of the order has it: round to the first.
    ['마지막부터', [guest], order, [[owner], [member], [guest], [owner]], 0],
    // Someone outside the order has it: from the first.
    ['밖에서', [owner], [member, guest], [[member], [guest], [member], [guest]], 0],
    // Two of the order have it: nobody's turn is told by it, so from the first.
    ['둘이서', [member, guest], order, [[owner], [member], [guest], [owner]], 0],
    // One of the order has it together with someone outside the order: after the one of the order.
    ['밖의 사람과 함께', [owner, member], [guest, member], [[guest], [member], [guest], [member]], 0],
    ['밖의 사람과 함께 2', [owner, guest], [guest, member], [[member], [guest], [member], [guest]], 1],
  ];
  for (const [title, holders, given, expected, next] of cases) {
    const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, title, holders, '2027-01-04'));
    await asUser(db, owner, () => rotate(db, home, first, 1, weekly, given));
    assert.deepEqual(await people(db, task, 0, 5), [[...holders].sort(), ...expected], title);
    // Twelve were made.
    assert.equal((await rules(db, task))[0].next, (next + 12) % given.length, title);
  }
});

test('a date that is not made takes no turn: past dates, and one that was taken off', async (t) => {
  const { db, home } = await family(t);
  // Due three weeks ago: the Mondays before today are not made.
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '화분 물 주기', [owner], '2026-12-14'));
  const saved = await asUser(db, owner, () => rotate(db, home, first, 1, weekly, [member, guest]));
  assert.equal(saved.generated, 13);
  let made = await turns(db, task);
  assert.deepEqual(made.slice(0, 4), [['2026-12-14', [owner]], ['2027-01-04', [member]], ['2027-01-11', [guest]], ['2027-01-18', [member]]]);
  assert.equal((await rules(db, task))[0].next, 1);

  // Taking one off does not move the others, and a later fill neither makes it again nor gives its turn again.
  const gone = (await series(db, task))[2];
  await asUser(db, guest, () => remove(db, home, gone.id, gone.version));
  await setToday(db, '2027-01-11');
  assert.equal((await asUser(db, owner, () => fill(db, home))).generated, 1);
  made = await turns(db, task);
  assert.deepEqual(made.slice(0, 4), [['2026-12-14', [owner]], ['2027-01-04', [member]], ['2027-01-18', [member]], ['2027-01-25', [guest]]]);
  assert.deepEqual(made.at(-1), ['2027-04-05', [guest]], 'the new date has the turn after the last one made');

  // A repeat that ended before today makes nothing. The last of the order has it, so the place kept is the first.
  const past = await asUser(db, owner, () => createTask(db, home, '지난 일', [guest], '2026-12-14'));
  const ended = await asUser(db, owner, () => rotate(db, home, past.occurrence_id, 1, { ...weekly, end: '2026-12-21' }, [member, guest]));
  assert.equal(ended.generated, 0);
  assert.deepEqual((await rules(db, past.task_id)).map((rule) => [rule.next, rule.assignees]), [[0, [member, guest]]]);
});

test('when a member leaves, the turn stays with whoever was next; when it was theirs, it goes to the member after them', async (t) => {
  const { db, home, other } = await family(t);
  // [the order, whose turn is next (a place from 0)] and, once the guest has left, [whose turn it is, who takes the next one made].
  const cases = [
    [[owner, member, guest], 0, 0, owner], [[owner, member, guest], 1, 1, member],
    // It was the guest's, the last of the order: round to the first.
    [[owner, member, guest], 2, 0, owner],
    // It was the guest's, the first of the order: to the second, who is now the first.
    [[guest, owner, member], 0, 0, owner],
    // Someone after the guest: the same person, one place earlier.
    [[guest, owner, member], 1, 0, owner], [[guest, owner, member], 2, 1, member],
    [[owner, guest, member], 0, 0, owner],
    // It was the guest's, in the middle: to the one after.
    [[owner, guest, member], 1, 1, member], [[owner, guest, member], 2, 1, member],
    // A place past the end of the order is read round it: 5 is the guest's, 4 the owner's.
    [[owner, member, guest], 5, 0, owner], [[guest, owner, member], 4, 0, owner],
  ];
  const tasks = [];
  for (const [order, next] of cases) {
    const made = await asUser(db, owner, () => createTask(db, home, `차례 ${tasks.length}`, [owner, member], '2027-01-04'));
    await asUser(db, owner, () => rotate(db, home, made.occurrence_id, 1, weekly, order));
    await db.query('update public.task_rules set next_turn = $2 where task_id = $1', [made.task_id, next]);
    tasks.push(made.task_id);
  }
  // A rule for everyone at once has no turns: it only loses the member.
  const fixed = await asUser(db, owner, () => createTask(db, home, '다 같이', [owner, guest], '2027-01-04'));
  await asUser(db, owner, () => repeat(db, home, fixed.occurrence_id, 1, weekly));
  // An order the guest is not in, and one of another household the guest is in.
  const apart = await asUser(db, owner, () => createTask(db, home, '둘만', [owner], '2027-01-04'));
  await asUser(db, owner, () => rotate(db, home, apart.occurrence_id, 1, weekly, [owner, member]));
  await addMember(db, other, guest, outsider);
  const theirs = await asUser(db, outsider, () => createTask(db, other, '옆집 일', [outsider], '2027-01-04'));
  await asUser(db, outsider, () => rotate(db, other, theirs.occurrence_id, 1, weekly, [guest, outsider]));
  const neighbours = async () => [
    (await rules(db, apart.task_id)).map((rule) => [rule.assignees, rule.next]),
    (await rules(db, theirs.task_id)).map((rule) => [rule.assignees, rule.next]),
    await people(db, theirs.task_id, 1, 3),
  ];
  const untouched = [[[[owner, member], 1]], [[[guest, outsider], 0]], [[guest], [outsider]]];
  assert.deepEqual(await neighbours(), untouched);
  const before = await people(db, tasks[0], 1, 5);
  assert.deepEqual(before, [[owner], [member], [guest], [owner]]);

  await leave(db, home, guest);
  assert.deepEqual(await neighbours(), untouched, 'an order without them, and their order elsewhere, are as they were');
  assert.deepEqual(await people(db, tasks[0], 1, 5), [[owner], [member], [], [owner]], 'made already: theirs are left open');
  for (const [index, [, , next]] of cases.entries()) {
    assert.deepEqual((await rules(db, tasks[index])).map((rule) => [rule.assignees, rule.next]), [[[owner, member], next]], `case ${index}`);
  }
  assert.deepEqual((await rules(db, fixed.task_id)).map((rule) => [rule.mode, rule.assignees, rule.next]), [['FIXED', [owner], 0]]);
  // A week later one more date is made for each: it goes to whoever was next.
  await setToday(db, '2027-01-11');
  await asUser(db, owner, () => fill(db, home));
  for (const [index, [, , next, taker]] of cases.entries()) {
    assert.deepEqual((await turns(db, tasks[index])).at(-1), ['2027-04-05', [taker]], `case ${index}`);
    assert.equal((await rules(db, tasks[index]))[0].next, (next + 1) % 2, `case ${index}`);
  }
  assert.deepEqual((await turns(db, fixed.task_id)).at(-1), ['2027-04-05', [owner]]);

  // One left: every turn is theirs. Nobody left: the dates are still made, for nobody.
  await leave(db, home, member);
  for (const task of [...tasks, apart.task_id]) {
    assert.deepEqual((await rules(db, task)).map((rule) => [rule.assignees, rule.next]), [[[owner], 0]]);
  }
  await setToday(db, '2027-01-25');
  await asUser(db, owner, () => fill(db, home));
  assert.deepEqual((await turns(db, tasks[5])).slice(-2), [['2027-04-12', [owner]], ['2027-04-19', [owner]]]);
  assert.equal((await rules(db, tasks[5]))[0].next, 0);
  await db.query("update public.task_rules set assignees = '{}' where task_id = $1", [tasks[5]]);
  await setToday(db, '2027-02-01');
  // One date each: the orders above, the rule for everyone and the order of two.
  assert.equal((await asUser(db, owner, () => fill(db, home))).generated, tasks.length + 2);
  assert.deepEqual((await turns(db, tasks[5])).at(-1), ['2027-04-26', []]);
  // Someone the rule still names who is no member here is passed over, whatever place they have and whatever
  // household they are in now: the turn is counted among the members only.
  await db.query('update public.task_rules set assignees = $2, next_turn = 2 where task_id = $1', [tasks[5], [guest, owner, member]]);
  await setToday(db, '2027-02-08');
  await asUser(db, owner, () => fill(db, home));
  assert.deepEqual((await turns(db, tasks[5])).at(-1), ['2027-05-03', [owner]]);
  assert.equal((await rules(db, tasks[5]))[0].next, 0);
});

test('a member of an order of two who leaves, and then the other: the rule keeps no place that is not there', async (t) => {
  const { db, home } = await family(t);
  const mine = await asUser(db, owner, () => createTask(db, home, '둘이 번갈아', [member], '2027-01-04'));
  await asUser(db, owner, () => rotate(db, home, mine.occurrence_id, 1, weekly, [member, guest]));
  const theirs = await asUser(db, owner, () => createTask(db, home, '둘이 번갈아 2', [guest], '2027-01-04'));
  await asUser(db, owner, () => rotate(db, home, theirs.occurrence_id, 1, weekly, [member, guest]));
  // After the member comes the guest, after the guest the member; twelve made leave the turn where it began.
  assert.deepEqual([(await rules(db, mine.task_id))[0].next, (await rules(db, theirs.task_id))[0].next], [1, 0]);
  await leave(db, home, guest);
  for (const task of [mine.task_id, theirs.task_id]) {
    assert.deepEqual((await rules(db, task)).map((rule) => [rule.assignees, rule.next]), [[[member], 0]]);
  }
  await leave(db, home, member);
  for (const task of [mine.task_id, theirs.task_id]) {
    assert.deepEqual((await rules(db, task)).map((rule) => [rule.mode, rule.assignees, rule.next]), [['ROTATE', [], 0]]);
  }
  await setToday(db, '2027-01-11');
  assert.equal((await asUser(db, owner, () => fill(db, home))).generated, 2);
  assert.deepEqual((await turns(db, mine.task_id)).at(-1), ['2027-04-05', []]);
});

test('saving the repeat again goes on from whoever has that occurrence; done and started occurrences keep their people; without an order all take every one', async (t) => {
  const { db, home } = await family(t);
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '쓰레기 버리기', [owner], '2027-01-04'));
  await asUser(db, owner, () => rotate(db, home, first, 1, weekly, [member, guest]));
  const rows = await series(db, task);
  assert.deepEqual(rows.slice(0, 5).map((row) => row.assignees), [[owner], [member], [guest], [member], [guest]]);
  // 01-11 is done and 01-25 is started. The repeat is set again from 01-18, which the guest has, with another order.
  await asUser(db, member, () => status(db, home, rows[1].id, 'COMPLETE'));
  await asUser(db, member, () => status(db, home, rows[3].id, 'START'));
  const again = await asUser(db, owner, () => rotate(db, home, rows[2].id, rows[2].version, weekly, [owner, guest, member]));
  assert.deepEqual([again.removed, again.generated], [9, 9], 'the untouched ones after it are made anew');
  assert.deepEqual((await turns(db, task)).slice(0, 8), [
    ['2027-01-04', [owner]], ['2027-01-11', [member]], ['2027-01-18', [guest]], ['2027-01-25', [member]],
    ['2027-02-01', [member]], ['2027-02-08', [owner]], ['2027-02-15', [guest]], ['2027-02-22', [member]],
  ], 'the started one keeps its person and takes no turn; the next one made goes to the member after the guest');
  assert.deepEqual((await rules(db, task)).map((rule) => [rule.starts, rule.cutoff, rule.mode, rule.next, rule.assignees]), [
    ['2027-01-04', '2027-01-18', 'ROTATE', 0, [member, guest]],
    ['2027-01-18', null, 'ROTATE', 2, [owner, guest, member]],
  ]);

  // Back to everyone: the people of the occurrence it is set from take every one made, and the detail shows no order.
  const from = (await series(db, task))[4];
  await asUser(db, owner, () => repeat(db, home, from.id, from.version, weekly));
  assert.deepEqual(await people(db, task, 4, 8), [[member], [member], [member], [member]]);
  assert.deepEqual((await rules(db, task)).map((rule) => [rule.mode, rule.next]), [['ROTATE', 0], ['ROTATE', 2], ['FIXED', 0]]);
  assert.equal((await asUser(db, owner, () => get(db, home, from.id))).repeat.rotation, null);
  const [record] = (await asUser(db, owner, () => db.query('select kind, detail from public.list_task_events($1, $2)', [home, from.id]))).rows;
  assert.deepEqual([record.kind, 'rotation' in record.detail], ['REPEAT_SET', false], 'and the record says nothing of turns');
  // An occurrence of a version that was ended shows that version's order; stopping keeps it too.
  await asUser(db, owner, () => rotate(db, home, from.id, from.version + 1, weekly, [guest, owner]));
  const last = (await series(db, task)).at(-1);
  await asUser(db, owner, () => repeat(db, home, from.id, from.version + 2, {}));
  const stopped = (await asUser(db, owner, () => get(db, home, from.id))).repeat;
  assert.deepEqual([stopped.active, stopped.rotation], [false, [guest, owner]]);
  assert.equal((await series(db, task)).some((row) => row.id === last.id), false, 'the ones after it are gone');
});

test('an order is two or more members of the household, each once; stopping takes none', async (t) => {
  const { db, home } = await family(t);
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '설거지', [owner], '2027-01-04'));
  const refused = (order, error) => asUser(db, owner, () => assert.rejects(rotate(db, home, first, 1, weekly, order), error));
  await refused([], code('22023', 'VALIDATION_ERROR'));
  await refused([member], code('22023', 'VALIDATION_ERROR'));
  await refused([member, member], code('22023', 'VALIDATION_ERROR'));
  await refused([member, guest, member], code('22023', 'VALIDATION_ERROR'));
  await refused([member, null], code('22023', 'VALIDATION_ERROR'));
  await refused([null, null], code('22023', 'VALIDATION_ERROR'));
  await refused([member, outsider], code('22023', 'ASSIGNEE_NOT_MEMBER'));
  await refused([member, randomUUID()], code('22023', 'ASSIGNEE_NOT_MEMBER'));
  // The rule itself is still checked, with or without an order.
  await asUser(db, owner, () => assert.rejects(rotate(db, home, first, 1, { ...weekly, weekdays: [] }, [member, guest]), code('22023', 'WEEKDAYS_REQUIRED')));
  await asUser(db, owner, () => assert.rejects(rotate(db, home, first, 1, {}, [member, guest]), code('22023', 'VALIDATION_ERROR')), 'a stop takes no order');
  await asUser(db, owner, () => assert.rejects(rotate(db, home, first, 2, weekly, [member, guest]), code('PT409', 'TASK_CHANGED')));
  assert.deepEqual(await rules(db, task), [], 'nothing of a refused save remains');
  assert.equal((await series(db, task)).length, 1);

  // Someone who has left is no member.
  await leave(db, home, guest);
  await refused([member, guest], code('22023', 'ASSIGNEE_NOT_MEMBER'));

  // An order in rows is kept as one list: a member can still leave it.
  await asUser(db, owner, () => rpc(db,
    'select public.set_task_repeat($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::uuid[]) as result',
    [...fields(home, first, 1, weekly, randomUUID()), `{{${member}},{${owner}}}`]));
  assert.deepEqual((await rules(db, task))[0].assignees, [member, owner]);
  assert.deepEqual(await people(db, task, 0, 4), [[owner], [member], [owner], [member]]);
  await leave(db, home, member);
  assert.deepEqual((await rules(db, task))[0].assignees, [owner]);
});

test('an order does not need the occurrence to have anyone; the repeat without an order still does', async (t) => {
  const { db, home } = await family(t);
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '재활용', [guest], '2027-01-04'));
  await leave(db, home, guest);
  const version = (await series(db, task))[0].version;
  await asUser(db, owner, () => assert.rejects(repeat(db, home, first, version, weekly), code('22023', 'ASSIGNEE_REQUIRED')));
  await asUser(db, owner, () => assert.rejects(rotate(db, home, first, version, weekly, null), code('22023', 'ASSIGNEE_REQUIRED')));
  await asUser(db, owner, () => rotate(db, home, first, version, weekly, [owner, member]));
  assert.deepEqual(await people(db, task, 0, 3), [[], [owner], [member]]);
});

test('a request sent again answers the same; with another order, or with and without one, it is refused; one recorded before this command still answers', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '돌아가는 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await setToday(db, '2027-01-04');
  const { occurrence_id: old, task_id: oldTask } = await asUser(db, owner, () => createTask(db, home, '예전 반복', [owner, member], '2027-01-04'));
  const before = randomUUID();
  const recorded = await asUser(db, owner, () => repeat(db, home, old, 1, weekly, before));
  const kept = await turns(db, oldTask);
  const detail = (await asUser(db, owner, () => get(db, home, old))).repeat;
  await applyRest();

  // The rule made before is one for everyone, and goes on so.
  assert.deepEqual((await rules(db, oldTask)).map((rule) => [rule.mode, rule.next]), [['FIXED', 0]]);
  assert.deepEqual((await asUser(db, owner, () => get(db, home, old))).repeat, { ...detail, rotation: null });
  assert.deepEqual(await asUser(db, owner, () => repeat(db, home, old, 1, weekly, before)), recorded, 'as it was called then');
  assert.deepEqual(await asUser(db, owner, () => rotate(db, home, old, 1, weekly, null, before)), recorded, 'and with no order');
  assert.deepEqual(await turns(db, oldTask), kept);
  await asUser(db, owner, () => assert.rejects(rotate(db, home, old, 1, weekly, [owner, member], before), code('PT409', 'CONFLICT')));
  await setToday(db, '2027-01-11');
  assert.equal((await asUser(db, owner, () => fill(db, home))).generated, 1);
  assert.deepEqual((await turns(db, oldTask)).at(-1), ['2027-04-05', [owner, member]]);
  assert.equal((await rules(db, oldTask))[0].next, 0);

  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '분리수거', [owner], '2027-01-11'));
  const request = randomUUID();
  const saved = await asUser(db, owner, () => rotate(db, home, first, 1, weekly, [member, guest], request));
  assert.deepEqual(await asUser(db, owner, () => rotate(db, home, first, 1, weekly, [member, guest], request)), saved);
  assert.equal((await rules(db, task)).length, 1, 'nothing is made twice');
  assert.equal((await series(db, task)).length, 13);
  await asUser(db, owner, () => assert.rejects(rotate(db, home, first, 1, weekly, [guest, member], request), code('PT409', 'CONFLICT')));
  await asUser(db, owner, () => assert.rejects(rotate(db, home, first, 1, weekly, [member, guest, owner], request), code('PT409', 'CONFLICT')));
  await asUser(db, owner, () => assert.rejects(rotate(db, home, first, 1, weekly, null, request), code('PT409', 'CONFLICT')));
  await asUser(db, owner, () => assert.rejects(repeat(db, home, first, 1, weekly, request), code('PT409', 'CONFLICT')));
  await asUser(db, owner, () => assert.rejects(rotate(db, home, first, 1, { ...weekly, weekdays: [2] }, [member, guest], request), code('PT409', 'CONFLICT')));
  // It is the owner's request: another member's with the same id is another request, and the occurrence has changed since.
  await asUser(db, member, () => assert.rejects(rotate(db, home, first, 1, weekly, [member, guest], request), code('PT409', 'TASK_CHANGED')));
});

test('a member of the order who deletes their account leaves it as one who left; nothing kept names them', async (t) => {
  const { db, home } = await family(t);
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '욕실 청소', [owner], '2027-01-04'));
  await asUser(db, owner, () => rotate(db, home, first, 1, weekly, [member, guest, owner]));
  assert.deepEqual(await people(db, task, 1, 4), [[member], [guest], [owner]]);

  const claims = JSON.stringify({ amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - 30 }] });
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
  await asUser(db, guest, () => rpc(db, 'select public.request_account_deletion($1) as result', [randomUUID()]));
  assert.deepEqual((await rules(db, task)).map((rule) => [rule.assignees, rule.next]), [[[member, owner], 0]]);
  assert.deepEqual(await people(db, task, 1, 4), [[member], [], [owner]]);
  await db.query(`update zipmori_private.account_deletions set requested_at = requested_at - interval '31 days',
    purge_after = purge_after - interval '31 days' where user_id = $1`, [guest]);
  await db.exec('set role service_role');
  try {
    await db.query('select public.purge_account_data($1)', [guest]);
  } finally {
    await db.exec('reset role');
  }
  assert.deepEqual((await rules(db, task)).map((rule) => [rule.assignees, rule.next]), [[[member, owner], 0]]);
  const kept = await db.query(`select (select count(*) from public.task_rules r where $1 = any(r.assignees))::integer as rules,
    (select count(*) from public.task_events e where e.detail::text like '%' || $1::text || '%')::integer as events`, [guest]);
  assert.deepEqual(kept.rows[0], { rules: 0, events: 0 });
  await setToday(db, '2027-01-11');
  await asUser(db, owner, () => fill(db, home));
  assert.deepEqual((await turns(db, task)).at(-1), ['2027-04-05', [member]]);
});

test('the command is for signed-in members of the household; a task kept for a deadline does not repeat; only the fill gives the turns', async (t) => {
  // Supabase gives new functions in public to anon, authenticated and service_role by default. The test platform
  // does not, so that is set up first to see the migration take it back.
  const { db, home, other } = await family(t, (before) => before.exec(
    'alter default privileges in schema public grant execute on functions to anon, authenticated, service_role'));
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '빨래 개기', [owner], '2027-01-04'));
  await asUser(db, outsider, () => assert.rejects(rotate(db, home, first, 1, weekly, [owner, member]), code('42501')));
  await asUser(db, null, () => assert.rejects(rotate(db, home, first, 1, weekly, [owner, member]), code('42501')));
  await asUser(db, owner, () => assert.rejects(rotate(db, other, first, 1, weekly, [owner, member]), code('42501')));
  await asUser(db, outsider, () => assert.rejects(rotate(db, other, first, 1, weekly, [owner, member]), code('PT404', 'NOT_FOUND')));
  assert.deepEqual(await rules(db, task), []);

  // S13: what is prepared for a deadline repeats by its renewal, with or without an order.
  const deadline = await asUser(db, owner, () => rpc(db,
    'select public.create_deadline($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as result',
    [randomUUID(), home, 'INSURANCE', '자동차 보험', '2027-03-01', null, null, null, null, null, null, 'HOUSEHOLD', []]));
  const prep = await asUser(db, owner, () => rpc(db,
    'select public.create_deadline_task($1, $2, $3, $4, null, $5, $7, null, $6, true) as result',
    [randomUUID(), home, deadline.deadline_id, '보험 비교', 'NORMAL', [owner], '2027-02-01']));
  await asUser(db, owner, () => assert.rejects(rotate(db, home, prep.occurrence_id, 1, weekly, [owner, member]), code('22023', 'DEADLINE_TASK_NO_REPEAT')));

  const saved = await asUser(db, owner, () => rotate(db, home, first, 1, weekly, [owner, member]));
  await asUser(db, member, async () => {
    await assert.rejects(db.query('select zipmori_private.fill_task_rule($1, $2)', [saved.rule_id, '2027-12-31']), code('42501'));
    await assert.rejects(db.query('update public.task_rules set next_turn = 1 where id = $1', [saved.rule_id]), code('42501'));
    await assert.rejects(db.query("update public.task_rules set assign_mode = 'FIXED' where id = $1", [saved.rule_id]), code('42501'));
    // A member reads the rule of their household, with its order.
    assert.deepEqual((await db.query('select assign_mode, next_turn, assignees from public.task_rules where id = $1', [saved.rule_id])).rows,
      [{ assign_mode: 'ROTATE', next_turn: 1, assignees: [owner, member] }]);
  });
  assert.deepEqual((await asUser(db, outsider, () => db.query('select id from public.task_rules'))).rows, []);

  const rights = (await db.query(`select r.rolname, has_function_privilege(r.rolname,
      'public.set_task_repeat(uuid,uuid,uuid,integer,text,integer,integer[],integer,date,integer,uuid[])', 'execute') as may,
      has_function_privilege(r.rolname, 'public.set_task_repeat(uuid,uuid,uuid,integer,text,integer,integer[],integer,date,integer)', 'execute') as may_before,
      has_function_privilege(r.rolname, 'public.get_task(uuid,uuid)', 'execute') as may_read,
      has_function_privilege(r.rolname, 'zipmori_private.fill_task_rule(uuid,date)', 'execute') as may_fill,
      has_function_privilege(r.rolname, 'zipmori_private.unassign_removed_rule_member()', 'execute') as may_unassign
    from pg_roles r where r.rolname in ('anon', 'authenticated') order by 1`)).rows;
  assert.deepEqual(rights, [
    { rolname: 'anon', may: false, may_before: false, may_read: false, may_fill: false, may_unassign: false },
    { rolname: 'authenticated', may: true, may_before: true, may_read: true, may_fill: false, may_unassign: false },
  ]);
  assert.equal((await db.query(`select has_function_privilege('service_role',
    'public.set_task_repeat(uuid,uuid,uuid,integer,text,integer,integer[],integer,date,integer,uuid[])', 'execute') as may`)).rows[0].may, false);
  await assert.rejects(db.query("update public.task_rules set assign_mode = 'RANDOM'"), code('23514'));
  await assert.rejects(db.query('update public.task_rules set next_turn = -1'), code('23514'));
  await assert.rejects(db.query('update public.task_rules set assign_mode = null'), code('23502'));
  await assert.rejects(db.query('update public.task_rules set next_turn = null'), code('23502'));
});
