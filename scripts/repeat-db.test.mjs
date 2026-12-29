import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const createTask = (db, household, title, assignees, due, time = null) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, $6, $7, null, true) as result',
    [randomUUID(), household, title, 'NORMAL', due, time, assignees]);
const repeat = (db, household, occurrence, version, rule = {}, request = randomUUID()) =>
  rpc(db, 'select public.set_task_repeat($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) as result', [
    request, household, occurrence, version, rule.frequency ?? null, rule.interval ?? (rule.frequency ? 1 : null), rule.weekdays ?? null,
    rule.day ?? null, rule.end ?? null, rule.notify ?? (rule.frequency ? 0 : null),
  ]);
const preview = async (db, household, rule, start, count = 5) => (await db.query(
  'select d::text as d from public.preview_task_repeat($1, $2, $3, $4, $5, $6, $7, $8) d',
  [household, rule.frequency, rule.interval ?? 1, rule.weekdays ?? null, rule.day ?? null, start, rule.end ?? null, count],
)).rows.map((row) => row.d);
const fill = (db, household, through = null) =>
  rpc(db, 'select public.fill_task_occurrences($1, $2) as result', [household, through]);
const status = (db, household, occurrence, action) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, action]);
const remove = (db, household, occurrence, version) =>
  rpc(db, 'select public.delete_task($1, $2, $3, $4) as result', [randomUUID(), household, occurrence, version]);
const get = async (db, household, occurrence) =>
  (await db.query('select * from public.get_task($1, $2)', [household, occurrence])).rows[0];
const list = async (db, household, period = 'ALL', state = 'ALL') => (await db.query(
  "select title, due_date::text as due, status, repeating, total_count from public.list_tasks($1, 'ALL', $2, $3, null, null, null, null, null, 50)",
  [household, period, state],
)).rows;
// Read past RLS (the test runs as the database owner) to see exactly what was generated.
const series = async (db, task) => (await db.query(
  `select o.id, o.scheduled_date::text as slot, o.due_date::text as due, o.due_time::text as due_time, o.status, o.rule_id, o.version,
     (select coalesce(array_agg(a.user_id order by a.user_id), '{}') from public.task_assignees a where a.occurrence_id = o.id) as assignees
   from public.task_occurrences o where o.task_id = $1 and o.deleted_at is null order by o.scheduled_date, o.id`, [task],
)).rows;
const rules = async (db, task) => (await db.query(
  'select id, starts_on::text as starts, cutoff::text as cutoff, generated_through::text as through, assignees from public.task_rules where task_id = $1 order by created_at, starts_on',
  [task],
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

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '반복 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await setToday(db, '2027-01-04');
  return { db, home, other };
}

test('TC-013: a weekly Monday rule shows its next dates and generates exactly them for 90 days, once per request, and fills a missed gap', async (t) => {
  const { db, home } = await family(t);
  const weekly = { frequency: 'WEEKLY', interval: 1, weekdays: [1] };
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '분리수거', [owner, member], '2027-01-04', '09:00'));
  const shown = await asUser(db, member, () => preview(db, home, weekly, '2027-01-04'));
  assert.deepEqual(shown, ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25', '2027-02-01']);

  const request = randomUUID();
  const saved = await asUser(db, member, () => repeat(db, home, first, 1, weekly, request));
  assert.deepEqual([saved.generated, saved.removed, saved.version], [12, 0, 2], 'today and the next 90 days: 13 Mondays, this one included');
  assert.deepEqual(await asUser(db, member, () => repeat(db, home, first, 1, weekly, request)), saved, 'a retry returns the first receipt');
  await asUser(db, member, () => assert.rejects(repeat(db, home, first, 1, { ...weekly, weekdays: [2] }, request), code('PT409', 'CONFLICT')));
  let rows = await series(db, task);
  assert.deepEqual(rows.map((row) => row.slot), days('2027-01-04', '2027-03-29', 7));
  assert.deepEqual(rows.slice(0, 5).map((row) => row.due), shown, 'the preview is what was generated');
  assert.ok(rows.every((row) => row.due_time === '09:00:00' && row.status === 'READY' && row.rule_id === saved.rule_id));
  assert.ok(rows.every((row) => row.assignees.join() === [owner, member].sort().join()), 'FIXED: every occurrence gets the assignees');

  await asUser(db, owner, async () => {
    assert.deepEqual((await fill(db, home)).generated, 0, 'filling again is a no-op');
    const detail = await get(db, home, first);
    assert.deepEqual(detail.repeat, {
      rule_id: saved.rule_id, frequency: 'WEEKLY', interval: 1, weekdays: [1], day_of_month: null, starts_on: '2027-01-04',
      end_date: null, notify_before: 0, active: true, scheduled_date: '2027-01-04', rotation: null,
    });
    assert.equal((await get(db, home, rows[3].id)).repeat.scheduled_date, '2027-01-25');
  });
  await setToday(db, '2027-01-11');
  assert.deepEqual((await asUser(db, member, () => fill(db, home))).generated, 1, 'a day later the window reaches one more Monday');
  // The worker missed months: the next fill catches up without gaps or duplicates.
  await setToday(db, '2027-06-01');
  const caught = await asUser(db, guest, () => fill(db, home));
  assert.deepEqual([caught.through, caught.generated], ['2027-08-30', 21]);
  rows = await series(db, task);
  assert.deepEqual(rows.map((row) => row.slot), days('2027-01-04', '2027-08-30', 7));
  assert.equal((await rules(db, task))[0].through, '2027-08-30');
  await assert.rejects(db.query('insert into public.task_occurrences (household_id, task_id, rule_id, scheduled_date, due_date) values ($1, $2, $3, $4, $4)',
    [home, task, saved.rule_id, '2027-02-01']), code('23505'), 'one occurrence per rule and slot, whoever fills');
  await asUser(db, owner, async () => {
    await assert.rejects(fill(db, home, '2028-06-02'), code('22023', 'VALIDATION_ERROR'), 'at most a year ahead');
    assert.deepEqual((await fill(db, home, '2027-09-30')).generated, 4, 'a view may ask for further ahead');
  });
});

test('month ends, leap years, intervals, weekdays and end dates: the preview and the generated dates agree', async (t) => {
  const { db, home } = await family(t);
  const cases = [
    [{ frequency: 'MONTHLY', day: 31 }, '2028-01-31', 6, ['2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30', '2028-05-31', '2028-06-30']],
    [{ frequency: 'MONTHLY', day: 31 }, '2027-01-31', 3, ['2027-01-31', '2027-02-28', '2027-03-31']],
    [{ frequency: 'MONTHLY', day: 29 }, '2027-01-29', 3, ['2027-01-29', '2027-02-28', '2027-03-29']],
    [{ frequency: 'MONTHLY', day: 31 }, '2027-01-15', 2, ['2027-01-31', '2027-02-28']],
    [{ frequency: 'MONTHLY', interval: 2, day: 30 }, '2027-12-30', 3, ['2027-12-30', '2028-02-29', '2028-04-30']],
    [{ frequency: 'MONTHLY', interval: 12, day: 29 }, '2024-02-29', 5, ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']],
    [{ frequency: 'DAILY', interval: 3 }, '2027-12-30', 5, ['2027-12-30', '2028-01-02', '2028-01-05', '2028-01-08', '2028-01-11']],
    [{ frequency: 'WEEKLY', interval: 2, weekdays: [4, 1, 4] }, '2027-01-06', 5, ['2027-01-07', '2027-01-18', '2027-01-21', '2027-02-01', '2027-02-04']],
    [{ frequency: 'WEEKLY', weekdays: [7] }, '2027-12-27', 2, ['2028-01-02', '2028-01-09']],
    [{ frequency: 'WEEKLY', interval: 2, weekdays: [1] }, '2027-12-27', 3, ['2027-12-27', '2028-01-10', '2028-01-24']],
    [{ frequency: 'WEEKLY', weekdays: [1], end: '2027-01-20' }, '2027-01-04', 5, ['2027-01-04', '2027-01-11', '2027-01-18']],
    [{ frequency: 'DAILY', end: '2027-01-04' }, '2027-01-04', 5, ['2027-01-04']],
  ];
  await asUser(db, member, async () => {
    for (const [rule, start, count, expected] of cases) {
      assert.deepEqual(await preview(db, home, rule, start, count), expected, `${JSON.stringify(rule)} from ${start}`);
    }
    const refused = [
      [{ frequency: 'DAILY', interval: 0 }, 'VALIDATION_ERROR'], [{ frequency: 'DAILY', interval: 366 }, 'VALIDATION_ERROR'],
      [{ frequency: 'WEEKLY', weekdays: [] }, 'WEEKDAYS_REQUIRED'], [{ frequency: 'WEEKLY' }, 'WEEKDAYS_REQUIRED'],
      [{ frequency: 'WEEKLY', weekdays: [0] }, 'VALIDATION_ERROR'], [{ frequency: 'WEEKLY', weekdays: [8] }, 'VALIDATION_ERROR'],
      [{ frequency: 'WEEKLY', weekdays: [1, null] }, 'VALIDATION_ERROR'], [{ frequency: 'MONTHLY' }, 'VALIDATION_ERROR'],
      [{ frequency: 'MONTHLY', day: 0 }, 'VALIDATION_ERROR'], [{ frequency: 'MONTHLY', day: 32 }, 'VALIDATION_ERROR'],
      [{ frequency: 'DAILY', day: 3 }, 'VALIDATION_ERROR'], [{ frequency: 'DAILY', weekdays: [1] }, 'VALIDATION_ERROR'],
      [{ frequency: 'YEARLY' }, 'VALIDATION_ERROR'], [{ frequency: 'DAILY', end: '2027-01-03' }, 'END_BEFORE_START'],
    ];
    for (const [rule, message] of refused) {
      await assert.rejects(preview(db, home, rule, '2027-01-04'), code('22023', message), JSON.stringify(rule));
    }
    await assert.rejects(preview(db, home, { frequency: 'DAILY' }, '2027-01-04', 11), code('22023', 'VALIDATION_ERROR'));
  });

  // Generation from today (2027-01-04) for 90 days equals the preview for the same rule.
  const generated = [
    [{ frequency: 'DAILY', interval: 3 }, '2027-01-04'],
    [{ frequency: 'WEEKLY', interval: 2, weekdays: [1, 4] }, '2027-01-07'],
    [{ frequency: 'MONTHLY', day: 31 }, '2027-01-31'],
    [{ frequency: 'WEEKLY', weekdays: [5], end: '2027-02-12' }, '2027-01-08'],
  ];
  for (const [rule, start] of generated) {
    const { occurrence_id: occurrence, task_id: task } = await asUser(db, owner, () => createTask(db, home, JSON.stringify(rule), [owner], start));
    await asUser(db, owner, () => repeat(db, home, occurrence, 1, rule));
    const slots = (await series(db, task)).map((row) => row.slot);
    const expected = await asUser(db, owner, () => preview(db, home, rule, start, 10));
    assert.deepEqual(slots.slice(0, 10), expected.filter((day) => day <= '2027-04-04'), JSON.stringify(rule));
  }
  // A later fill continues each rule on its own phase, not from where the last fill stopped.
  const [dailyTask] = (await db.query("select id from public.tasks where title = $1", [JSON.stringify(generated[0][0])])).rows;
  await setToday(db, '2027-01-06');
  await asUser(db, owner, () => fill(db, home));
  assert.deepEqual((await series(db, dailyTask.id)).slice(-2).map((row) => row.slot), ['2027-04-01', '2027-04-04']);
  await setToday(db, '2027-01-08');
  await asUser(db, owner, () => fill(db, home));
  assert.deepEqual((await series(db, dailyTask.id)).slice(-2).map((row) => row.slot), ['2027-04-04', '2027-04-07']);
  await setToday(db, '2027-01-04');
  // A start that is not a rule day stays as it is; the rule's own dates follow it.
  const { occurrence_id: wednesday, task_id: task } = await asUser(db, owner, () => createTask(db, home, '수요일 시작', [owner], '2027-01-06'));
  await asUser(db, owner, () => repeat(db, home, wednesday, 1, { frequency: 'WEEKLY', weekdays: [1] }));
  const slots = (await series(db, task)).map((row) => row.slot);
  assert.deepEqual(slots.slice(0, 3), ['2027-01-06', '2027-01-11', '2027-01-18']);
  assert.deepEqual(slots.slice(1, 6), await asUser(db, owner, () => preview(db, home, { frequency: 'WEEKLY', weekdays: [1] }, '2027-01-06')));
  // Starting in the past: the past is not back-filled; the rule runs from the household's today.
  const { occurrence_id: late, task_id: lateTask } = await asUser(db, owner, () => createTask(db, home, '밀린 일', [owner], '2027-01-01'));
  await asUser(db, owner, () => repeat(db, home, late, 1, { frequency: 'DAILY' }));
  assert.deepEqual((await series(db, lateTask)).slice(0, 3).map((row) => row.slot), ['2027-01-01', '2027-01-04', '2027-01-05']);
});

test('a change from one occurrence on keeps done and touched occurrences, replaces untouched ones, and a stop ends the series there', async (t) => {
  const { db, home } = await family(t);
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '화분 물 주기', [owner], '2027-01-04', '08:00'));
  const old = await asUser(db, owner, () => repeat(db, home, first, 1, { frequency: 'WEEKLY', weekdays: [1] }));
  const slot = async (day) => (await series(db, task)).find((row) => row.slot === day);
  const [jan18, feb1, feb8, mar1] = [await slot('2027-01-18'), await slot('2027-02-01'), await slot('2027-02-08'), await slot('2027-03-01')];
  await asUser(db, member, async () => {
    await status(db, home, jan18.id, 'COMPLETE');
    await status(db, home, mar1.id, 'COMPLETE');
    await rpc(db, 'select public.add_task_step($1, $2, $3, $4, null, null) as result', [randomUUID(), home, feb8.id, '흙 확인']);
  });

  const changed = await asUser(db, owner, () => repeat(db, home, feb1.id, feb1.version, { frequency: 'WEEKLY', weekdays: [3] }));
  assert.deepEqual([changed.removed, changed.generated], [6, 9], 'Feb 15, 22 and Mar 8-29 replaced by the Wednesdays from Feb 3 to Mar 31');
  const [before, after] = await rules(db, task);
  assert.deepEqual([before.id, before.cutoff, after.id, after.starts, after.cutoff], [old.rule_id, '2027-02-01', changed.rule_id, '2027-02-01', null]);
  let rows = await series(db, task);
  assert.deepEqual(rows.map((row) => [row.slot, row.status, row.rule_id === changed.rule_id]), [
    ['2027-01-04', 'READY', false], ['2027-01-11', 'READY', false], ['2027-01-18', 'DONE', false], ['2027-01-25', 'READY', false],
    ['2027-02-01', 'READY', true], ['2027-02-03', 'READY', true], ['2027-02-08', 'READY', true], ['2027-02-10', 'READY', true],
    ['2027-02-17', 'READY', true], ['2027-02-24', 'READY', true], ['2027-03-01', 'DONE', true],
    ...days('2027-03-03', '2027-03-31', 7).map((day) => [day, 'READY', true]),
  ]);
  await asUser(db, member, async () => {
    const done = await db.query('select kind from public.list_task_events($1, $2)', [home, jan18.id]);
    assert.deepEqual(done.rows.map((row) => row.kind), ['COMPLETED'], 'completion history stays');
    assert.deepEqual((await get(db, home, mar1.id)).completed_by, member);
    assert.equal((await get(db, home, feb8.id)).step_count, 1, 'a stepped occurrence is kept with its step');
    assert.deepEqual((await get(db, home, feb1.id)).repeat.weekdays, [3]);
    assert.deepEqual((await get(db, home, jan18.id)).repeat.rule_id, changed.rule_id, 'an old occurrence shows the active rule');
  });

  const feb10 = rows.find((row) => row.slot === '2027-02-10');
  const stopped = await asUser(db, member, () => repeat(db, home, feb10.id, feb10.version, {}));
  assert.deepEqual([stopped.removed, stopped.rule_id], [7, null], 'Feb 17, 24 and the March Wednesdays');
  rows = await series(db, task);
  assert.deepEqual(rows.map((row) => row.slot).slice(-3), ['2027-02-08', '2027-02-10', '2027-03-01']);
  assert.deepEqual((await rules(db, task)).map((rule) => rule.cutoff), ['2027-02-01', '2027-02-11']);
  await asUser(db, owner, async () => {
    const detail = await get(db, home, feb10.id);
    assert.deepEqual([detail.repeat.active, detail.repeat.rule_id], [false, changed.rule_id]);
    assert.ok((await list(db, home)).every((row) => !row.repeating));
    const kinds = await db.query('select kind, detail from public.list_task_events($1, $2)', [home, feb10.id]);
    assert.deepEqual(kinds.rows.map((row) => [row.kind, row.detail.after]), [['REPEAT_STOPPED', '2027-02-10']]);
    await assert.rejects(repeat(db, home, feb10.id, feb10.version + 1, {}), code('PT409', 'NOT_REPEATING'));
  });
  await setToday(db, '2027-03-01');
  assert.deepEqual((await asUser(db, owner, () => fill(db, home))).generated, 0, 'nothing is generated after a stop');
  const direct = await db.query("select zipmori_private.fill_task_rule($1, '2027-12-31') as made", [changed.rule_id]);
  assert.equal(direct.rows[0].made, 0, 'a version never generates past its cutoff, however it is filled');

  // Deleting one occurrence of a series keeps the series.
  const { occurrence_id: daily, task_id: dailyTask } = await asUser(db, owner, () => createTask(db, home, '환기', [owner], '2027-03-01'));
  await asUser(db, owner, () => repeat(db, home, daily, 1, { frequency: 'DAILY' }));
  const target = (await series(db, dailyTask))[2];
  await asUser(db, owner, () => remove(db, home, target.id, target.version));
  const remaining = await series(db, dailyTask);
  assert.equal(remaining.length, 91 - 1);
  assert.ok(!remaining.some((row) => row.slot === target.slot));
  await asUser(db, owner, async () => {
    assert.equal((await get(db, home, daily)).title, '환기', 'the task itself is not deleted');
    const deleted = await db.query('select kind, detail from public.list_task_events($1, $2)', [home, daily]);
    assert.deepEqual(deleted.rows.map((row) => row.kind), ['REPEAT_SET', 'CREATED'], 'deleting another occurrence leaves this one alone');
  });
});

test('the list keeps a series to today and its next turn (S24-I), assignees and steps follow the rule, and members leave it', async (t) => {
  const { db, home } = await family(t);
  const daily = await asUser(db, owner, () => createTask(db, home, '설거지', [owner, guest], '2027-01-04'));
  await asUser(db, owner, () => rpc(db, 'select public.add_task_step($1, $2, $3, $4, null, $5) as result', [randomUUID(), home, daily.occurrence_id, '헹구기', guest]));
  await asUser(db, owner, () => rpc(db, 'select public.add_task_step($1, $2, $3, $4, $5, null) as result', [randomUUID(), home, daily.occurrence_id, '말리기', '건조대']));
  await asUser(db, owner, () => repeat(db, home, daily.occurrence_id, 1, { frequency: 'DAILY' }));
  const monthly = await asUser(db, owner, () => createTask(db, home, '관리비', [member], '2027-01-20'));
  await asUser(db, member, () => repeat(db, home, monthly.occurrence_id, 1, { frequency: 'MONTHLY', day: 20, notify: 3 }));
  await asUser(db, owner, () => createTask(db, home, '한 번만', [owner], '2027-02-01'));

  await asUser(db, member, async () => {
    const all = await list(db, home);
    assert.deepEqual(all.map((row) => [row.title, row.due, row.repeating]), [
      ['설거지', '2027-01-04', true], ['설거지', '2027-01-05', true],
      ['관리비', '2027-01-20', true], ['한 번만', '2027-02-01', false],
    ], 'a daily series shows today and its next turn, a monthly one its next date, not all 94 generated dates');
    assert.equal(all[0].total_count, 4);
    assert.deepEqual((await list(db, home, 'WEEK')).map((row) => [row.title, row.due, row.total_count]),
      [['설거지', '2027-01-04', 2], ['설거지', '2027-01-05', 2]]);
    assert.equal((await db.query('select count(*)::integer as n from public.task_occurrences')).rows[0].n, 91 + 3 + 1);
    const generated = (await series(db, daily.task_id))[5];
    const steps = await db.query('select title, description, assignee_id, step_position, completed_at from public.list_task_steps($1, $2)', [home, generated.id]);
    assert.deepEqual(steps.rows, [
      { title: '헹구기', description: null, assignee_id: guest, step_position: 1, completed_at: null },
      { title: '말리기', description: '건조대', assignee_id: null, step_position: 2, completed_at: null },
    ], 'each occurrence starts with the steps the rule was saved with');
    assert.equal((await db.query('select notify_before from public.task_rules where task_id = $1', [monthly.task_id])).rows[0].notify_before, 3);
  });

  const laundry = await asUser(db, owner, () => createTask(db, home, '빨래', [member, guest], '2027-01-04'));
  await asUser(db, owner, () => status(db, home, laundry.occurrence_id, 'COMPLETE'));
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  assert.deepEqual((await rules(db, daily.task_id))[0].assignees, [owner], 'the rule no longer assigns a removed member');
  await asUser(db, member, async () => {
    assert.deepEqual((await get(db, home, laundry.occurrence_id)).assignees, [member, guest].sort(), 'a completed occurrence keeps its history');
    await repeat(db, home, laundry.occurrence_id, 2, { frequency: 'WEEKLY', weekdays: [1] });
  });
  assert.deepEqual((await rules(db, laundry.task_id))[0].assignees, [member], 'a rule saved from it takes active members only');
  assert.ok((await series(db, laundry.task_id)).slice(1).every((row) => row.assignees.join() === member));
  await setToday(db, '2027-01-20');
  await asUser(db, owner, () => fill(db, home));
  const later = (await series(db, daily.task_id)).at(-1);
  assert.deepEqual([later.slot, later.assignees], ['2027-04-20', [owner]]);
  const laterSteps = await asUser(db, owner, () => db.query('select assignee_id from public.list_task_steps($1, $2)', [home, later.id]));
  assert.deepEqual(laterSteps.rows.map((row) => row.assignee_id), [null, null], "a removed member's step falls back to the task assignees");
});

test('repeat commands check input, version, membership, visibility and their receipt', async (t) => {
  const { db, home, other } = await family(t);
  const { occurrence_id: occurrence } = await asUser(db, owner, () => createTask(db, home, '청소기 비우기', [owner], '2027-01-04'));
  const { occurrence_id: undated } = await asUser(db, owner, () => createTask(db, home, '언젠가', [owner], null));
  const weekly = { frequency: 'WEEKLY', weekdays: [1] };
  await asUser(db, owner, async () => {
    await assert.rejects(repeat(db, home, occurrence, 1, { frequency: 'DAILY', interval: 0 }), code('22023', 'VALIDATION_ERROR'));
    await assert.rejects(repeat(db, home, occurrence, 1, { frequency: 'WEEKLY', weekdays: [] }), code('22023', 'WEEKDAYS_REQUIRED'));
    await assert.rejects(repeat(db, home, occurrence, 1, { ...weekly, end: '2027-01-03' }), code('22023', 'END_BEFORE_START'));
    await assert.rejects(repeat(db, home, occurrence, 1, { ...weekly, notify: 31 }), code('22023', 'VALIDATION_ERROR'));
    await assert.rejects(repeat(db, home, occurrence, 1, { interval: 2 }), code('22023', 'VALIDATION_ERROR'), 'a stop takes no rule fields');
    await assert.rejects(repeat(db, home, undated, 1, weekly), code('22023', 'DUE_DATE_REQUIRED'));
    await assert.rejects(repeat(db, home, occurrence, 1, {}), code('PT409', 'NOT_REPEATING'));
    await assert.rejects(repeat(db, home, occurrence, 2, weekly), code('PT409', 'TASK_CHANGED'));
  });
  await asUser(db, outsider, async () => {
    await assert.rejects(repeat(db, home, occurrence, 1, weekly), code('42501'));
    await assert.rejects(preview(db, home, weekly, '2027-01-04'), code('42501', 'FORBIDDEN'));
    await assert.rejects(fill(db, home), code('42501', 'FORBIDDEN'));
    await assert.rejects(repeat(db, other, occurrence, 1, weekly), code('PT404', 'NOT_FOUND'));
  });
  await asUser(db, null, async () => {
    await assert.rejects(fill(db, home), code('42501'), 'anon cannot run the fill');
    await assert.rejects(repeat(db, home, occurrence, 1, weekly), code('42501'));
    await assert.rejects(preview(db, home, weekly, '2027-01-04'), code('42501'));
  });
  await asUser(db, owner, () => assert.rejects(db.query("insert into public.task_rules (household_id, task_id, frequency, interval_count, starts_on) values ($1, $2, 'DAILY', 1, '2027-01-04')", [home, randomUUID()]), code('42501')));

  await db.exec(`create function public.test_fail_repeat_receipt() returns trigger language plpgsql as $$
    begin if new.command = 'set_task_repeat' then raise exception 'fixture failure'; end if; return new; end;
  $$;
  create trigger test_fail_repeat_receipt before insert on zipmori_private.commands
    for each row execute function public.test_fail_repeat_receipt();`);
  await asUser(db, owner, async () => {
    await assert.rejects(repeat(db, home, occurrence, 1, weekly), code('P0001'));
    const detail = await get(db, home, occurrence);
    assert.deepEqual([detail.version, detail.repeat], [1, null], 'nothing of a failed save remains');
    assert.equal((await db.query('select count(*)::integer as n from public.task_occurrences')).rows[0].n, 2);
  });
  await db.exec('drop trigger test_fail_repeat_receipt on zipmori_private.commands;');
  const saved = await asUser(db, owner, () => repeat(db, home, occurrence, 1, weekly));
  await db.exec(`create or replace function zipmori_private.task_visible(household uuid, task uuid) returns boolean
    language sql stable security definer set search_path = '' as $$ select false; $$;`);
  await asUser(db, member, async () => {
    assert.deepEqual((await db.query('select * from public.task_rules')).rows, []);
    await assert.rejects(repeat(db, home, occurrence, saved.version, {}), code('PT404', 'NOT_FOUND'));
    assert.deepEqual(await list(db, home), []);
  });
});

// S24-I: a repeating chore is one line of what is ahead.
const lines = async (db, household, { view = 'ALL', period = 'ALL', state = 'READY', who = null, words = null, after = null, limit = 50 } = {}) => (await db.query(
  `select occurrence_id as id, title, due_date::text as due, due_time::text as time, status, rhythm, total_count as total
   from public.list_tasks($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
  [household, view, period, state, who, words, after?.due ?? null, after ? after.time ?? '24:00' : null, after?.id ?? null, limit],
)).rows;
const seen = (rows) => rows.map((row) => `${row.title} ${row.due}`);

test('S24-I of the turns ahead the next one alone is listed, with how often it comes back; what is behind, today or started is as it was', async (t) => {
  const { db, home } = await family(t);
  await asUser(db, owner, async () => {
    const dishes = await createTask(db, home, '설거지', [owner], '2027-01-04');
    await repeat(db, home, dishes.occurrence_id, 1, { frequency: 'DAILY' });
    const trash = await createTask(db, home, '분리수거', [owner], '2027-01-06');
    await repeat(db, home, trash.occurrence_id, 1, { frequency: 'WEEKLY', interval: 2, weekdays: [3, 6], end: '2027-03-31' });
    const bills = await createTask(db, home, '관리비', [owner], '2027-01-31');
    await repeat(db, home, bills.occurrence_id, 1, { frequency: 'MONTHLY', day: 31 });
    await createTask(db, home, '장보기', [owner], '2027-01-07');
    await createTask(db, home, '사진 정리', [owner], null);
    const rows = await lines(db, home);
    assert.deepEqual(rows.map(({ title, due, rhythm, total }) => [title, due, rhythm, total]), [
      ['설거지', '2027-01-04', { frequency: 'DAILY', interval: 1, weekdays: null, day_of_month: null, end_date: null }, 6],
      ['설거지', '2027-01-05', { frequency: 'DAILY', interval: 1, weekdays: null, day_of_month: null, end_date: null }, 6],
      ['분리수거', '2027-01-06', { frequency: 'WEEKLY', interval: 2, weekdays: [3, 6], day_of_month: null, end_date: '2027-03-31' }, 6],
      ['장보기', '2027-01-07', null, 6],
      ['관리비', '2027-01-31', { frequency: 'MONTHLY', interval: 1, weekdays: null, day_of_month: 31, end_date: null }, 6],
      ['사진 정리', null, null, 6],
    ]);
    // Page by page the same lines come, each once, and every page knows how many there are.
    const pages = [];
    for (let after = null; ;) {
      const page = await lines(db, home, { after, limit: 2 });
      if (!page.length) break;
      assert.ok(page.every((row) => row.total === 6));
      pages.push(...page);
      after = page.at(-1).due ? page.at(-1) : { ...page.at(-1), due: 'infinity' };
    }
    assert.deepEqual(seen(pages), seen(rows));

    // Done ahead of its day, the turn after it is next; one started ahead is a line of its own.
    const made = await series(db, dishes.task_id);
    await status(db, home, made[1].id, 'COMPLETE');
    assert.deepEqual(seen(await lines(db, home, { words: '설거지' })), ['설거지 2027-01-04', '설거지 2027-01-06']);
    await status(db, home, made[4].id, 'START');
    assert.deepEqual(seen(await lines(db, home, { state: 'IN_PROGRESS' })), ['설거지 2027-01-08']);
    assert.deepEqual(seen(await lines(db, home, { state: 'ALL', words: '설거지' })), ['설거지 2027-01-04', '설거지 2027-01-05', '설거지 2027-01-06', '설거지 2027-01-08']);
  });

  // Two days on nobody has read the list yet: both days behind are still there, then today, then the next.
  await setToday(db, '2027-01-07');
  await asUser(db, owner, async () => {
    assert.deepEqual(seen(await lines(db, home, { words: '설거지' })), ['설거지 2027-01-04', '설거지 2027-01-06', '설거지 2027-01-07', '설거지 2027-01-09']);
    assert.deepEqual(seen(await lines(db, home, { state: 'OVERDUE', words: '설거지' })), ['설거지 2027-01-04', '설거지 2027-01-06']);
    assert.deepEqual(seen(await lines(db, home, { period: 'TODAY', words: '설거지' })), ['설거지 2027-01-04', '설거지 2027-01-06', '설거지 2027-01-07']);
    // Chores of one day have no order of their own.
    assert.deepEqual(seen(await lines(db, home, { period: 'WEEK' })).sort(),
      ['분리수거 2027-01-06', '분리수거 2027-01-09', '설거지 2027-01-04', '설거지 2027-01-06', '설거지 2027-01-07', '설거지 2027-01-09', '장보기 2027-01-07']);
  });
});

test('S24-I whose next turn it is: mine and the asked member\'s are the next of their own when the family takes turns; a stopped repeat is listed turn by turn', async (t) => {
  const { db, home } = await family(t);
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '설거지', [owner], '2027-01-04'));
  await asUser(db, owner, () => rpc(db, 'select public.set_task_repeat($1, $2, $3, 1, $4, 1, null, null, null, 0, $5::uuid[]) as result',
    [randomUUID(), home, first, 'DAILY', [owner, member, guest]]));
  await asUser(db, guest, async () => {
    assert.deepEqual(seen(await lines(db, home)), ['설거지 2027-01-04', '설거지 2027-01-05']);
    assert.deepEqual(seen(await lines(db, home, { view: 'MY' })), ['설거지 2027-01-06']);
    assert.deepEqual(seen(await lines(db, home, { who: member })), ['설거지 2027-01-05']);
    assert.deepEqual(seen(await lines(db, home, { who: owner })), ['설거지 2027-01-04', '설거지 2027-01-07']);
    assert.deepEqual(seen(await lines(db, home, { view: 'SHARED' })), []);
  });
  // Three later turns were changed by hand; once the repeat stops they are all there is, and all of them are listed.
  const made = await series(db, task);
  for (const turn of [made[3], made[10], made[40]]) await asUser(db, owner, () => status(db, home, turn.id, 'COMPLETE'));
  for (const turn of [made[3], made[10], made[40]]) await asUser(db, owner, () => status(db, home, turn.id, 'REOPEN'));
  assert.deepEqual(seen(await asUser(db, owner, () => lines(db, home))), ['설거지 2027-01-04', '설거지 2027-01-05']);
  await asUser(db, owner, () => repeat(db, home, first, 2, {}));
  const left = await asUser(db, owner, () => lines(db, home));
  assert.deepEqual(seen(left), ['설거지 2027-01-04', '설거지 2027-01-07', '설거지 2027-01-14', '설거지 2027-02-13']);
  assert.deepEqual(left.map((row) => row.rhythm), [null, null, null, null]);
  // Only for the family.
  await assert.rejects(asUser(db, outsider, () => lines(db, home)), code('42501', 'FORBIDDEN'));
});

// S24-E: `cancelChore` in the app (src/features/starter/starter.ts) sends these same commands in this order.
test('S24-E taking a registered chore out: stopping at the earliest one still to do and deleting the rest leaves only the record, and no fill brings it back', async (t) => {
  const { db, home } = await family(t);
  const open = async () => (await db.query(
    `select occurrence_id as id, task_id, version, repeating, due_date::text as due from (
       select * from public.list_tasks($1, 'ALL', 'ALL', 'READY', null, $2, null, null, null, 50)
       union all select * from public.list_tasks($1, 'ALL', 'ALL', 'IN_PROGRESS', null, $2, null, null, null, 50)) o
     order by due_date, due_time nulls last`, [home, '빨래 돌리기'])).rows;
  const { occurrence_id: first, task_id: task } = await asUser(db, owner, () => createTask(db, home, '빨래 돌리기', [owner], '2027-01-04'));
  await asUser(db, owner, () => repeat(db, home, first, 1, { frequency: 'DAILY', interval: 1 }));
  const { occurrence_id: keep } = await asUser(db, owner, () => createTask(db, home, '빨래 돌리기 전에 분류', [owner], '2027-01-05'));
  let rows = await series(db, task);
  await asUser(db, owner, () => status(db, home, rows[0].id, 'COMPLETE'));
  await asUser(db, member, () => status(db, home, rows[2].id, 'START'));
  await asUser(db, member, () => status(db, home, rows[40].id, 'START'));
  // Three days later the days not touched are passed over, the started one waits; the family asks for it to go.
  await setToday(db, '2027-01-08');
  await asUser(db, member, () => fill(db, home));
  const before = (await asUser(db, member, open)).filter((row) => row.task_id === task);
  assert.deepEqual([before[0].due, before[0].repeating], ['2027-01-06', true]);
  const stopped = await asUser(db, member, () => repeat(db, home, before[0].id, before[0].version));
  assert.ok(stopped.removed > 80, 'the untouched ones after it go with the repeat');
  for (let round = 0; round < 5; round += 1) {
    const left = (await asUser(db, member, open)).filter((row) => row.task_id === task);
    if (!left.length) break;
    assert.ok(left.every((row) => !row.repeating));
    for (const row of left) await asUser(db, member, () => remove(db, home, row.id, row.version));
  }
  rows = await series(db, task);
  const record = [['2027-01-04', 'DONE'], ['2027-01-05', 'SKIPPED'], ['2027-01-07', 'SKIPPED']];
  assert.deepEqual(rows.map((row) => [row.slot, row.status]), record, 'what was finished and what was passed over stay');
  await setToday(db, '2027-03-01');
  assert.equal((await asUser(db, owner, () => fill(db, home))).generated, 0, 'nothing comes back');
  assert.deepEqual((await series(db, task)).map((row) => [row.slot, row.status]), record);
  assert.equal((await asUser(db, owner, () => get(db, home, keep))).status, 'READY', 'a chore whose name only starts the same is left alone');
});
