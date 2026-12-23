import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';
import {
  composePush, expoPushService, judgeTickets, pushData, runNotificationWorker,
} from '../supabase/functions/notification-worker/worker.mts';

const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
// Household wall clock (Asia/Seoul) as an instant, and a column shown on that clock.
const kst = (day, time = '09:00') => `${day}T${time}:00+09:00`;
const local = (column) => `to_char(${column} at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')`;
const plus = (instant, minutes) => new Date(new Date(instant).getTime() + minutes * 60_000).toISOString();

async function service(db, sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const claim = (db, now, limit = 100) => service(db,
  `select subject_type, subject_id, subject_name, sensitive, due_on::text as due, days_before, outcome, recipients
   from public.claim_due_reminders($1, $2)`, [now, limit]);
const outcomes = (rows) => Object.fromEntries(rows.map((row) => [row.subject_id, [row.outcome, row.recipients]]));
const claimPush = (db, now, limit = 100, lease = 120) => service(db,
  `select job_id, lease_id, attempt, kind, subject_id, title, sensitive, due_on::text as due, days_before,
     due_time::text as due_time, activity_kind, actor_name, tokens
   from public.claim_push_jobs($1, $2, $3)`, [now, limit, lease]);
const finish = async (db, job, lease, outcome, now, { tickets = null, error = null, invalid = [] } = {}) =>
  (await service(db, 'select public.finish_push_job($1, $2, $3, $4::jsonb, $5, $6, $7) as result',
    [job, lease, outcome, tickets && JSON.stringify(tickets), error, invalid, now]))[0].result;
const outbox = (db, now, limit = 100) => service(db,
  'select kind, outcome, recipients from public.process_activity_outbox($1, $2)', [now, limit]);

// The queues, read past RLS as the database owner.
const reminders = async (db, subject) => (await db.query(
  `select schedule_version as v, due_on::text as due, days_before as days, status, ${local('remind_at')} as at
   from zipmori_private.reminders where subject_id = $1 order by schedule_version, days_before`, [subject])).rows;
const pending = async (db, subject) => (await reminders(db, subject)).filter((row) => row.status === 'PENDING')
  .map(({ v, due, days, at }) => ({ v, due, days, at }));
const jobs = async (db) => (await db.query(
  `select j.id, n.recipient_id as recipient, n.kind, n.subject_id as subject, j.status, j.reason, j.attempts,
     ${local('j.send_after')} as send_after
   from zipmori_private.push_jobs j join public.notifications n on n.id = j.notification_id order by j.id`)).rows;
const jobOf = async (db, recipient, subject) => (await jobs(db)).find((row) => row.recipient === recipient && row.subject === subject);
const inbox = (db, user) => asUser(db, user, async () => (await db.query(
  'select kind, subject_id as subject, due_on::text as due, days_before as days from public.notifications order by id')).rows);
const settings = (db, user, fields) => {
  const columns = Object.keys(fields);
  return db.query(
    `insert into public.notification_settings (user_id, ${columns.join(', ')})
     values ($1, ${columns.map((_, index) => `$${index + 2}`).join(', ')})
     on conflict (user_id) do update set ${columns.map((column) => `${column} = excluded.${column}`).join(', ')}`,
    [user, ...Object.values(fields)]);
};
const device = (db, user, token, platform = 'ios') =>
  db.query('insert into zipmori_private.push_tokens (token, user_id, platform) values ($1, $2, $3)', [token, user, platform]);

const task = (db, home, title, assignees, due, { time = null, notify = true } = {}) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, $6, $7, null, $8) as result',
    [randomUUID(), home, title, 'NORMAL', due, time, assignees, notify]);
const version = async (db, occurrence) =>
  (await db.query('select version from public.task_occurrences where id = $1', [occurrence])).rows[0].version;
const editTask = async (db, home, occurrence, title, { due, time = null, assignees = [], notify = true }) =>
  rpc(db, 'select public.update_task($1, $2, $3, $4, $5, null, $6, $7, $8, $9, null, $10) as result',
    [randomUUID(), home, occurrence, await version(db, occurrence), title, 'NORMAL', due, time, assignees, notify]);
const taskStatus = (db, home, occurrence, action) =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), home, occurrence, action]);
const deleteTask = async (db, home, occurrence) =>
  rpc(db, 'select public.delete_task($1, $2, $3, $4) as result', [randomUUID(), home, occurrence, await version(db, occurrence)]);
const repeatDaily = async (db, home, occurrence, notifyBefore) =>
  rpc(db, 'select public.set_task_repeat($1, $2, $3, $4, $5, 1, null, null, null, $6) as result',
    [randomUUID(), home, occurrence, await version(db, occurrence), 'DAILY', notifyBefore]);
const deadline = (db, home, title, expires, { assignee = null, reminders: offsets = [0], visibility = 'HOUSEHOLD', members = [] } = {}) =>
  rpc(db, 'select public.create_deadline($1, $2, $3, $4, $5, null, $6, null, null, $7, null, $8, $9) as result',
    [randomUUID(), home, 'CONTRACT', title, expires, assignee, offsets, visibility, members]);
const narrowDeadline = (db, home, id, title, expires, expected) =>
  rpc(db, 'select public.update_deadline($1, $2, $3, $4, $5, $6, $7, null, null, null, null, $8, null, $9, $10) as result',
    [randomUUID(), home, id, expected, 'CONTRACT', title, expires, [0], 'PRIVATE', []]);
async function consumable(db, home, name, last, next, assignee = null) {
  const place = await rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), home, `${name} 자리`, 'ROOM']);
  const item = await rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
    [randomUUID(), home, place.location_id, `${name} 본체`, 'APPLIANCE', []]);
  return rpc(db, 'select public.create_consumable($1, $2, $3, $4, $5, 1, $6, $7, $8, $9, null, null, null) as result',
    [randomUUID(), home, item.item_id, name, last, 'MONTH', next, assignee, [0]]);
}
const prepare = (db, home, id, title, assignees, due) =>
  rpc(db, 'select public.create_deadline_task($1, $2, $3, $4, null, $5, $6, null, $7, true) as result',
    [randomUUID(), home, id, title, 'NORMAL', due, assignees]);
const removeMember = (db, home, user) =>
  asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, user]));

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '알림 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  return { db, home, other, today };
}

test('task reminders follow the occurrence: due time or 09:00, notify before, edits, completion, deletion and notify off', async (t) => {
  const { db, home, today } = await family(t);
  const due = addDays(today, 2);
  const { plain, timed, quiet, late, undated } = await asUser(db, owner, async () => ({
    plain: await task(db, home, '빨래', [member], due),
    timed: await task(db, home, '병원 예약', [member], due, { time: '18:30' }),
    quiet: await task(db, home, '조용한 일', [member], due, { notify: false }),
    late: await task(db, home, '지난 일', [member], addDays(today, -1)),
    undated: await task(db, home, '언젠가', [member], null),
  }));
  assert.deepEqual(await pending(db, plain.occurrence_id), [{ v: 1, due, days: 0, at: `${due} 09:00` }], '09:00 on the due date without a time');
  assert.deepEqual(await pending(db, timed.occurrence_id), [{ v: 1, due, days: 0, at: `${due} 18:30` }], 'at the due time');
  assert.deepEqual(await reminders(db, quiet.occurrence_id), [], 'TSK002_Notify off books nothing');
  assert.deepEqual(await reminders(db, late.occurrence_id), [], 'a time already past is never booked (D-06)');
  assert.deepEqual(await reminders(db, undated.occurrence_id), [], 'no due date, no reminder');
  await asUser(db, owner, () => editTask(db, home, timed.occurrence_id, '병원 예약', { due, time: '20:00', assignees: [member] }));
  assert.deepEqual(await pending(db, timed.occurrence_id), [{ v: 2, due, days: 0, at: `${due} 20:00` }], 'a new time alone rebooks');
  // update_task writes every field; a writer that changes the time column alone rebooks as well.
  await db.query("update public.task_occurrences set due_time = '21:00' where id = $1", [timed.occurrence_id]);
  assert.deepEqual(await pending(db, timed.occurrence_id), [{ v: 3, due, days: 0, at: `${due} 21:00` }]);

  // Starting keeps the booking as it is; editing the title alone too.
  await asUser(db, member, () => taskStatus(db, home, plain.occurrence_id, 'START'));
  await asUser(db, owner, () => editTask(db, home, plain.occurrence_id, '빨래 개기', { due, assignees: [member] }));
  assert.deepEqual(await reminders(db, plain.occurrence_id), [{ v: 1, due, days: 0, status: 'PENDING', at: `${due} 09:00` }]);
  // A new due date and time void the old booking and book the new one.
  const later = addDays(today, 3);
  await asUser(db, owner, () => editTask(db, home, plain.occurrence_id, '빨래 개기', { due: later, time: '07:15', assignees: [member] }));
  assert.deepEqual((await reminders(db, plain.occurrence_id)).map((row) => [row.v, row.status, row.at]),
    [[1, 'CANCELLED', `${due} 09:00`], [2, 'PENDING', `${later} 07:15`]]);
  // Completing voids it; reopening books it again; turning notifications off and on does the same.
  await asUser(db, member, () => taskStatus(db, home, plain.occurrence_id, 'COMPLETE'));
  assert.deepEqual(await pending(db, plain.occurrence_id), []);
  await asUser(db, member, () => taskStatus(db, home, plain.occurrence_id, 'REOPEN'));
  assert.deepEqual(await pending(db, plain.occurrence_id), [{ v: 3, due: later, days: 0, at: `${later} 07:15` }]);
  await asUser(db, owner, () => editTask(db, home, plain.occurrence_id, '빨래 개기', { due: later, time: '07:15', assignees: [member], notify: false }));
  assert.deepEqual(await pending(db, plain.occurrence_id), []);
  await asUser(db, owner, () => editTask(db, home, plain.occurrence_id, '빨래 개기', { due: later, time: '07:15', assignees: [member] }));
  assert.deepEqual(await pending(db, plain.occurrence_id), [{ v: 4, due: later, days: 0, at: `${later} 07:15` }]);
  await asUser(db, owner, () => deleteTask(db, home, plain.occurrence_id));
  assert.deepEqual(await pending(db, plain.occurrence_id), []);
  assert.deepEqual((await reminders(db, plain.occurrence_id)).map((row) => row.status), ['CANCELLED', 'CANCELLED', 'CANCELLED', 'CANCELLED']);

  // One pending reminder per source and offset is a rule of the table.
  await assert.rejects(db.query(
    `insert into zipmori_private.reminders (household_id, subject_type, subject_id, schedule_version, due_on, days_before, remind_at)
     values ($1, 'TASK', $2, 9, $3, 0, now() + interval '1 day')`, [home, timed.occurrence_id, due]), code('23505'));

  // A repeating task books every generated occurrence `notify_before` days ahead; changing it rebooks them.
  const start = addDays(today, 3);
  const laundry = await asUser(db, owner, () => task(db, home, '수건 빨기', [owner], start));
  await asUser(db, owner, () => repeatDaily(db, home, laundry.occurrence_id, 1));
  const series = async () => (await db.query(
    `select o.id, o.due_date::text as due, o.deleted_at is not null as deleted from public.task_occurrences o
     where o.task_id = $1 order by o.due_date, o.id`, [laundry.task_id])).rows;
  const live = (await series()).filter((row) => !row.deleted);
  assert.ok(live.length > 80, 'the series is generated ahead (D-06)');
  const fifth = live.find((row) => row.due === addDays(start, 2));
  assert.deepEqual(await pending(db, fifth.id), [{ v: 1, due: addDays(start, 2), days: 1, at: `${addDays(start, 1)} 09:00` }]);
  for (const row of live) assert.equal((await pending(db, row.id)).length, 1, `${row.due} is booked once`);
  await asUser(db, owner, () => repeatDaily(db, home, laundry.occurrence_id, 2));
  for (const row of await series()) {
    const booked = await pending(db, row.id);
    if (row.deleted) assert.deepEqual(booked, [], `${row.due}: a replaced occurrence keeps no booking`);
    else assert.deepEqual(booked.map((entry) => [entry.due, entry.days, entry.at]), [[row.due, 2, `${addDays(row.due, -2)} 09:00`]]);
  }
  // Deleting the series' task voids every booking; occurrences of a deleted task are not reminded.
  await db.query('update public.tasks set deleted_at = now() where id = $1', [laundry.task_id]);
  for (const row of await series()) assert.deepEqual(await pending(db, row.id), []);
});

test('due reminders become one inbox row and push job per recipient, once, even when the same event is processed again', async (t) => {
  const { db, home, today } = await family(t);
  const due = addDays(today, 2);
  const shared = await asUser(db, owner, () => task(db, home, '대청소', [member, guest], due));
  const mine = await asUser(db, owner, () => task(db, home, '장보기', [owner], due));
  const leaving = await asUser(db, owner, () => task(db, home, '분리수거', [guest], due));
  const secret = await asUser(db, member, () => deadline(db, home, '비밀 계약', addDays(today, 10), { visibility: 'PRIVATE' }));
  const prep = await asUser(db, member, () => prepare(db, home, secret.deadline_id, '서류 준비', [member], due));
  const muted = await asUser(db, owner, () => task(db, home, '물 주기', [member, guest], due));

  assert.deepEqual(await claim(db, kst(addDays(today, 1))), [], 'nothing is due yet');
  // Guest leaves (unassigned at once, D-08) and turns task notifications off on another account setting.
  await removeMember(db, home, guest);
  await settings(db, member, { push_enabled: false });
  const firstTwo = await claim(db, kst(due), 2);
  assert.equal(firstTwo.length, 2, 'a run takes at most its limit');
  const first = [...firstTwo, ...await claim(db, kst(due))];
  assert.deepEqual(outcomes(first), {
    [shared.occurrence_id]: ['PROCESSED', [member]],
    [mine.occurrence_id]: ['PROCESSED', [owner]],
    [leaving.occurrence_id]: ['PROCESSED', [owner]],
    [prep.occurrence_id]: ['PROCESSED', [member]],
    [muted.occurrence_id]: ['PROCESSED', [member]],
  }, 'assignees who may read it; once none is left, the creator; a removed member gets nothing');
  const prepRow = first.find((row) => row.subject_id === prep.occurrence_id);
  assert.deepEqual([prepRow.subject_name, prepRow.sensitive], [null, true], 'D-12: a sensitive preparation task has no title');
  assert.equal(first.find((row) => row.subject_id === shared.occurrence_id).subject_name, '대청소');

  assert.deepEqual(await inbox(db, member), [shared, prep, muted].map((row) => (
    { kind: 'TASK', subject: row.occurrence_id, due, days: 0 })));
  assert.deepEqual((await inbox(db, owner)).map((row) => row.subject), [mine.occurrence_id, leaving.occurrence_id]);
  const queued = await jobs(db);
  assert.equal(queued.length, 5, 'one push job per inbox row');
  assert.deepEqual(queued.filter((row) => row.recipient === member).map((row) => [row.status, row.reason]),
    [['SKIPPED', 'PUSH_OFF'], ['SKIPPED', 'PUSH_OFF'], ['SKIPPED', 'PUSH_OFF']], 'push off keeps the inbox row only');
  assert.deepEqual(queued.filter((row) => row.recipient === owner).map((row) => [row.status, row.send_after]),
    [['PENDING', `${due} 09:00`], ['PENDING', `${due} 09:00`]]);

  // Run again, or run the same reminder again (a lost status write): no second inbox row or push.
  assert.deepEqual(await claim(db, kst(due)), [], 'each reminder is taken once');
  await db.query("update zipmori_private.reminders set status = 'PENDING', processed_at = null where subject_id = $1", [shared.occurrence_id]);
  assert.deepEqual(outcomes(await claim(db, kst(due))), { [shared.occurrence_id]: ['PROCESSED', []] });
  assert.equal((await inbox(db, member)).length, 3);
  assert.equal((await jobs(db)).length, 5);
  await db.query('select zipmori_private.queue_pushes(array_agg(id), now()) from public.notifications');
  assert.equal((await jobs(db)).length, 5, 'queuing the same inbox rows again adds no second push');
  const { rows: [stamp] } = await db.query(`select ${local('created_at')} as at from public.notifications where subject_id = $1`, [shared.occurrence_id]);
  assert.equal(stamp.at, `${due} 09:00`, "an inbox row carries the run's clock");

  // Type toggles decide inbox rows; a reminder found after its household day is dropped (D-06).
  await settings(db, owner, { task_enabled: false });
  const off = await asUser(db, owner, () => task(db, home, '창문 닦기', [owner, member], addDays(today, 3)));
  const missed = await asUser(db, owner, () => task(db, home, '놓친 일', [member], addDays(today, 3)));
  await asUser(db, owner, () => editTask(db, home, off.occurrence_id, '창문 닦기', { due: addDays(today, 4), assignees: [owner, member] }));
  assert.deepEqual(outcomes(await claim(db, kst(addDays(today, 4), '23:00'))), {
    [missed.occurrence_id]: ['EXPIRED', []],
    [off.occurrence_id]: ['PROCESSED', [member]],
  });
  assert.deepEqual((await inbox(db, owner)).length, 2, 'task notifications off: no new inbox row');

  // Defence in depth: a reminder whose source moved on without voiding it is cancelled when it comes due.
  const filter = await asUser(db, owner, () => consumable(db, home, '정수기 필터', today, addDays(today, 6)));
  await db.query('update public.consumables set schedule_version = schedule_version + 1 where id = $1', [filter.consumable_id]);
  // Deleted without its schedule moving, or a task time changed while its trigger was off (a bulk fix, say).
  const lamp = await asUser(db, owner, () => consumable(db, home, '전등', today, addDays(today, 6)));
  await db.query('update public.consumables set deleted_at = now() where id = $1', [lamp.consumable_id]);
  const policy = await asUser(db, owner, () => deadline(db, home, '보험 증권', addDays(today, 6)));
  await db.query('update public.deadlines set deleted_at = now() where id = $1', [policy.deadline_id]);
  const pills = await asUser(db, owner, () => task(db, home, '약 먹기', [owner], addDays(today, 6), { time: '08:00' }));
  await db.query('alter table public.task_occurrences disable trigger reschedule_task_reminder');
  await db.query("update public.task_occurrences set due_time = '20:00' where id = $1", [pills.occurrence_id]);
  await db.query('alter table public.task_occurrences enable trigger reschedule_task_reminder');
  assert.deepEqual(outcomes(await claim(db, kst(addDays(today, 6)))), {
    [filter.consumable_id]: ['CANCELLED', []],
    [lamp.consumable_id]: ['CANCELLED', []],
    [policy.deadline_id]: ['CANCELLED', []],
    [pills.occurrence_id]: ['CANCELLED', []],
  });
  await assert.rejects(claim(db, kst(due), 0), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(claim(db, null), code('22023', 'VALIDATION_ERROR'));
});

test('SET-002 settings: type toggles, push off, and D-07 quiet hours on the household clock, across midnight or within a day', async (t) => {
  const { db, home, today } = await family(t);
  const wants = async (user, kind) => (await db.query('select zipmori_private.wants_notification($1, $2) as wanted', [user, kind])).rows[0].wanted;
  const kinds = ['TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'OTHER'];
  const allowed = async (user) => (await db.query('select zipmori_private.push_allowed($1) as allowed', [user])).rows[0].allowed;
  assert.deepEqual([await Promise.all(kinds.map((kind) => wants(guest, kind))), await allowed(guest)],
    [[true, true, true, false, false], true], 'defaults without a saved row');
  await settings(db, guest, { consumable_enabled: false, deadline_enabled: false, family_activity_enabled: true, push_enabled: false });
  assert.deepEqual([await Promise.all(kinds.map((kind) => wants(guest, kind))), await allowed(guest)],
    [[true, false, false, true, false], false]);
  await settings(db, guest, { task_enabled: false });
  assert.equal(await wants(guest, 'TASK'), false);
  const push = async (user, instant) => (await db.query(
    `select ${local('zipmori_private.push_time($1, $2, $3)')} as at`, [user, home, instant])).rows[0].at;
  const day = addDays(today, 5);
  assert.equal(await push(member, kst(day, '23:30')), `${day} 23:30`, 'off by default');
  await settings(db, member, { quiet_enabled: true });
  assert.equal(await push(member, kst(day, '21:59')), `${day} 21:59`);
  assert.equal(await push(member, kst(day, '22:00')), `${addDays(day, 1)} 08:00`, 'default 22-08 crosses midnight');
  assert.equal(await push(member, kst(day, '07:59')), `${day} 08:00`);
  assert.equal(await push(member, kst(day, '08:00')), `${day} 08:00`);
  await settings(db, member, { quiet_start: '13:00', quiet_end: '15:30' });
  assert.equal(await push(member, kst(day, '12:59')), `${day} 12:59`);
  assert.equal(await push(member, kst(day, '13:00')), `${day} 15:30`);
  assert.equal(await push(member, kst(day, '15:30')), `${day} 15:30`);
  await assert.rejects(settings(db, member, { quiet_end: '13:00' }), code('23514'), 'start and end differ');
  await assert.rejects(settings(db, member, { quiet_end: '13:00:30' }), code('23514'), 'minutes only');

  // In the flow: the inbox row comes at once, the push when quiet hours end.
  await settings(db, member, { quiet_start: '22:00', quiet_end: '08:00' });
  const night = await asUser(db, owner, () => task(db, home, '보일러 끄기', [member, owner], day, { time: '23:10' }));
  const dawn = await asUser(db, owner, () => task(db, home, '신문 걷기', [owner], day, { time: '08:30' }));
  assert.deepEqual(outcomes(await claim(db, kst(day, '23:10'))), {
    [dawn.occurrence_id]: ['PROCESSED', [owner]], [night.occurrence_id]: ['PROCESSED', [owner, member].sort()],
  }, 'the household day decides D-06: 08:30 and 23:10 are the same day in Seoul, not in UTC');
  assert.deepEqual([(await jobOf(db, member, night.occurrence_id)).send_after, (await jobOf(db, owner, night.occurrence_id)).send_after],
    [`${addDays(day, 1)} 08:00`, `${day} 23:10`]);
  assert.equal((await inbox(db, member)).length, 1);
});

test('push jobs are leased to one worker, checked again before sending, retried with backoff and recovered after a crash', async (t) => {
  const { db, home, today } = await family(t);
  const due = addDays(today, 2);
  const now = kst(due);
  await device(db, member, 'ExponentPushToken[member-1]', 'ios');
  await device(db, member, 'ExponentPushToken[member-2]', 'android');
  await device(db, owner, 'ExponentPushToken[owner-1]');
  await device(db, owner, 'ExponentPushToken[owner-old]');
  await db.query("update zipmori_private.push_tokens set disabled_at = now(), disabled_reason = 'TEST' where token = 'ExponentPushToken[owner-old]'");
  await device(db, outsider, 'ExponentPushToken[outsider-1]');
  const chores = await asUser(db, owner, () => task(db, home, '설거지', [member, guest], due, { time: '09:00' }));
  const mine = await asUser(db, owner, () => task(db, home, '장보기', [owner], due));
  const sensitive = await asUser(db, member, () => deadline(db, home, '비밀 계약', due, { visibility: 'PRIVATE' }));
  const open = await asUser(db, member, () => deadline(db, home, '자동차 보험', due));
  await claim(db, now);

  const leased = await claimPush(db, now);
  assert.deepEqual(leased.map((row) => [row.kind, row.subject_id, row.attempt, row.tokens]), [
    ['TASK', chores.occurrence_id, 1, ['ExponentPushToken[member-1]', 'ExponentPushToken[member-2]']],
    ['TASK', mine.occurrence_id, 1, ['ExponentPushToken[owner-1]']],
    ['DEADLINE', sensitive.deadline_id, 1, ['ExponentPushToken[member-1]', 'ExponentPushToken[member-2]']],
    ['DEADLINE', open.deadline_id, 1, ['ExponentPushToken[member-1]', 'ExponentPushToken[member-2]']],
  ], 'active devices only; guest has none');
  assert.deepEqual(leased.map((row) => [row.title, row.sensitive, row.due, row.days_before, row.due_time]), [
    ['설거지', false, due, 0, '09:00:00'], ['장보기', false, due, 0, null], [null, true, due, 0, null], ['자동차 보험', false, due, 0, null],
  ], 'D-12: no title for a sensitive deadline');
  assert.deepEqual([(await jobOf(db, guest, chores.occurrence_id)).status, (await jobOf(db, guest, chores.occurrence_id)).reason],
    ['SKIPPED', 'NO_DEVICE']);
  assert.deepEqual(await claimPush(db, now), [], 'a leased job is not handed to a second worker');

  const [choresJob, mineJob, secretJob, openJob] = leased;
  assert.deepEqual(await finish(db, choresJob.job_id, randomUUID(), 'SENT', now), {
    job_id: choresJob.job_id, accepted: false, status: 'SENDING', tokens_disabled: 0 }, 'only the lease holder finishes');
  const sent = await finish(db, choresJob.job_id, choresJob.lease_id, 'SENT', now, {
    tickets: [{ token: 'ExponentPushToken[member-1]', status: 'ok', id: 'ticket-1' },
      { token: 'ExponentPushToken[member-2]', status: 'error', error: 'DeviceNotRegistered' }],
    invalid: ['ExponentPushToken[member-2]', 'ExponentPushToken[outsider-1]'],
  });
  assert.deepEqual([sent.accepted, sent.status, sent.tokens_disabled], [true, 'SENT', 1], "only the recipient's own token is turned off");
  assert.deepEqual((await db.query('select token from zipmori_private.push_tokens where disabled_at is null order by token')).rows.map((row) => row.token),
    ['ExponentPushToken[member-1]', 'ExponentPushToken[outsider-1]', 'ExponentPushToken[owner-1]']);
  assert.deepEqual(await finish(db, choresJob.job_id, choresJob.lease_id, 'SENT', now),
    { job_id: choresJob.job_id, accepted: false, status: 'SENT', tokens_disabled: 0 }, 'a finished job stays finished');
  assert.equal((await finish(db, secretJob.job_id, secretJob.lease_id, 'FAILED', now, { error: 'MessageTooBig' })).status, 'FAILED');
  assert.equal((await finish(db, openJob.job_id, openJob.lease_id, 'SENT', now)).status, 'SENT');

  // Retries wait 1, 5, 15 then 60 minutes; a crashed worker's lease runs out and another takes the job.
  let job = mineJob;
  let clock = now;
  const waits = [];
  for (const [step, wait] of [[1, 1], [2, 5], [3, 15], [4, 60]]) {
    const retried = await finish(db, job.job_id, job.lease_id, 'RETRY', clock, { error: 'Expo push HTTP 503' });
    assert.deepEqual([retried.accepted, retried.status], [true, 'PENDING'], `attempt ${step}`);
    waits.push(Math.round((new Date(retried.retry_at) - new Date(clock)) / 60_000));
    assert.deepEqual(await claimPush(db, plus(clock, wait - 0.5)), [], 'not before the backoff');
    clock = plus(clock, wait);
    [job] = await claimPush(db, clock);
    assert.equal(job.attempt, step + 1);
  }
  assert.deepEqual(waits, [1, 5, 15, 60]);
  const last = await finish(db, job.job_id, job.lease_id, 'RETRY', clock, { error: 'Expo push HTTP 503' });
  assert.deepEqual([last.status, (await jobOf(db, owner, mine.occurrence_id)).reason], ['FAILED', 'Expo push HTTP 503']);

  // Crash recovery: a lease that runs out is taken again with a new lease; the old holder is refused.
  const crash = await asUser(db, owner, () => task(db, home, '택배 받기', [owner], due, { time: '12:00' }));
  const noon = kst(due, '12:00');
  await claim(db, noon);
  const [held] = await claimPush(db, noon, 100, 60);
  assert.deepEqual(await claimPush(db, plus(noon, 0.9)), [], 'still leased');
  const [taken] = await claimPush(db, plus(noon, 1));
  assert.deepEqual([taken.job_id, taken.attempt, taken.lease_id === held.lease_id], [held.job_id, 2, false]);
  assert.equal((await finish(db, held.job_id, held.lease_id, 'SENT', plus(noon, 1))).accepted, false);
  // Five expired leases end the job.
  let lease = taken;
  for (let attempt = 3; attempt <= 5; attempt += 1) {
    [lease] = await claimPush(db, plus(noon, attempt * 2));
    assert.equal(lease.attempt, attempt);
  }
  assert.deepEqual(await claimPush(db, plus(noon, 12)), []);
  assert.deepEqual([(await jobOf(db, owner, crash.occurrence_id)).status, (await jobOf(db, owner, crash.occurrence_id)).reason],
    ['FAILED', 'LEASE_EXPIRED']);
  await assert.rejects(finish(db, held.job_id, held.lease_id, 'MAYBE', noon), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(finish(db, 999999, held.lease_id, 'SENT', noon), code('PT404', 'NOT_FOUND'));
  await assert.rejects(claimPush(db, noon, 100, 10), code('22023', 'VALIDATION_ERROR'));
});

test('before a push is sent: a removed member, a narrowed ACL, a finished source, a new assignee, settings and stale jobs stop it', async (t) => {
  const { db, home, today } = await family(t);
  const due = addDays(today, 2);
  for (const user of [owner, member, guest]) await device(db, user, `ExponentPushToken[${user.slice(-1)}]`);
  const shared = await asUser(db, owner, () => deadline(db, home, '전세 계약', due, { assignee: member }));
  const leaving = await asUser(db, owner, () => task(db, home, '화분 물', [guest], due));
  const done = await asUser(db, owner, () => task(db, home, '빨래 널기', [member], due));
  const handed = await asUser(db, owner, () => task(db, home, '공과금', [member], due));
  const typed = await asUser(db, member, () => task(db, home, '운동', [owner], due));
  const renewed = await asUser(db, owner, () => deadline(db, home, '여권', due, { assignee: member }));
  const gone = await asUser(db, owner, () => consumable(db, home, '칫솔', today, due, member));
  const quiet = await asUser(db, owner, () => task(db, home, '산책', [member], due, { time: '09:10' }));
  await claim(db, kst(due, '09:30'));
  assert.equal((await jobs(db)).length, 8);
  await settings(db, member, { quiet_enabled: true, quiet_start: '09:15', quiet_end: '10:00' });

  await removeMember(db, home, guest);
  assert.deepEqual([(await jobOf(db, guest, leaving.occurrence_id)).status, (await jobOf(db, guest, leaving.occurrence_id)).reason],
    ['CANCELLED', 'NO_ACCESS'], 'D-08: stopped at once');
  await asUser(db, owner, () => narrowDeadline(db, home, shared.deadline_id, '전세 계약', due, 1));
  await asUser(db, member, () => taskStatus(db, home, done.occurrence_id, 'COMPLETE'));
  await asUser(db, owner, () => editTask(db, home, handed.occurrence_id, '공과금', { due, assignees: [owner] }));
  await settings(db, owner, { task_enabled: false });
  await asUser(db, owner, () => rpc(db, 'select public.renew_deadline($1, $2, $3, $4, $5) as result',
    [randomUUID(), home, renewed.deadline_id, 1, addDays(due, 365)]));
  await asUser(db, owner, () => rpc(db, 'select public.delete_consumable($1, $2, $3, $4) as result', [randomUUID(), home, gone.consumable_id, 1]));
  const before = await asUser(db, member, () => db.query('select subject_id from public.notifications order by id'));
  assert.deepEqual(before.rows.map((row) => row.subject_id),
    [done.occurrence_id, handed.occurrence_id, renewed.deadline_id, gone.consumable_id, quiet.occurrence_id],
    'the narrowed deadline leaves the inbox; a finished task stays with its latest state (COM-004)');

  assert.deepEqual(await claimPush(db, kst(due, '09:30')), [], 'nothing left to send now');
  const reasons = Object.fromEntries((await jobs(db)).map((row) => [`${row.recipient.slice(-1)}:${row.subject}`, [row.status, row.reason]]));
  assert.deepEqual(reasons, {
    [`3:${shared.deadline_id}`]: ['CANCELLED', 'NO_ACCESS'],
    [`4:${leaving.occurrence_id}`]: ['CANCELLED', 'NO_ACCESS'],
    [`3:${done.occurrence_id}`]: ['CANCELLED', 'SOURCE_CHANGED'],
    [`3:${handed.occurrence_id}`]: ['CANCELLED', 'RECIPIENT_CHANGED'],
    [`1:${typed.occurrence_id}`]: ['SKIPPED', 'TYPE_OFF'],
    [`3:${renewed.deadline_id}`]: ['CANCELLED', 'SOURCE_CHANGED'],
    [`3:${gone.consumable_id}`]: ['CANCELLED', 'SOURCE_CHANGED'],
    [`3:${quiet.occurrence_id}`]: ['PENDING', null],
  });
  assert.equal((await jobOf(db, member, quiet.occurrence_id)).send_after, `${due} 10:00`, 'deferred when quiet hours started after it was queued');
  const [late] = await claimPush(db, kst(due, '10:00'));
  assert.deepEqual([late.subject_id, late.title], [quiet.occurrence_id, '산책']);

  assert.equal((await finish(db, late.job_id, late.lease_id, 'SENT', kst(due, '10:00'))).status, 'SENT');

  // Push turned off after it was queued; a job not sent within its day is dropped (D-06).
  await settings(db, owner, { task_enabled: true });
  const tomorrow = addDays(due, 1);
  const off = await asUser(db, member, () => task(db, home, '우유', [owner], tomorrow));
  const stale = await asUser(db, owner, () => task(db, home, '우편', [member], tomorrow));
  await claim(db, kst(tomorrow));
  await settings(db, owner, { push_enabled: false });
  assert.deepEqual(await claimPush(db, kst(tomorrow), 1), []);
  assert.deepEqual(await claimPush(db, kst(addDays(tomorrow, 1))), []);
  assert.deepEqual([(await jobOf(db, owner, off.occurrence_id)).reason, (await jobOf(db, member, stale.occurrence_id)).reason],
    ['PUSH_OFF', 'STALE']);
});

test('Expo receipts are read in their window, once, and unregistered devices are turned off', async (t) => {
  const { db, home, today } = await family(t);
  const due = addDays(today, 2);
  const now = kst(due);
  await device(db, member, 'ExponentPushToken[a]');
  await device(db, member, 'ExponentPushToken[b]');
  await device(db, outsider, 'ExponentPushToken[x]');
  const chores = await asUser(db, owner, () => task(db, home, '설거지', [member], due));
  await claim(db, now);
  const [job] = await claimPush(db, now);
  const tickets = [{ token: 'ExponentPushToken[a]', status: 'ok', id: 'ticket-a' }, { token: 'ExponentPushToken[b]', status: 'ok', id: 'ticket-b' }];
  await finish(db, job.job_id, job.lease_id, 'SENT', now, { tickets });
  const unread = (at) => service(db, 'select job_id, tickets from public.claim_push_receipts($1, 100)', [at]);
  assert.deepEqual(await unread(plus(now, 14)), [], 'receipts are ready about 15 minutes later');
  assert.deepEqual(await unread(plus(now, 15)), [{ job_id: job.job_id, tickets }]);
  assert.deepEqual(await unread(plus(now, 1441)), [], 'Expo keeps receipts for a day');
  const record = async (receipts, invalid) => (await service(db, 'select public.record_push_receipts($1, $2::jsonb, $3, $4) as result',
    [job.job_id, JSON.stringify(receipts), invalid, plus(now, 20)]))[0].result;
  const receipts = { 'ticket-a': { status: 'ok' }, 'ticket-b': { status: 'error', details: { error: 'DeviceNotRegistered' } } };
  assert.deepEqual(await record(receipts, ['ExponentPushToken[b]', 'ExponentPushToken[x]']), { job_id: job.job_id, accepted: true, tokens_disabled: 1 },
    "only the recipient's own token");
  assert.deepEqual(await record(receipts, ['ExponentPushToken[b]']), { job_id: job.job_id, accepted: false, tokens_disabled: 0 });
  assert.deepEqual(await unread(plus(now, 30)), []);
  assert.deepEqual((await db.query("select disabled_reason from zipmori_private.push_tokens where token = 'ExponentPushToken[b]'")).rows,
    [{ disabled_reason: 'DEVICE_NOT_REGISTERED' }]);
  const other = await asUser(db, owner, () => task(db, home, '빨래', [member], due, { time: '09:05' }));
  await claim(db, kst(due, '09:05'));
  const notSent = (await jobOf(db, member, other.occurrence_id)).id;
  await assert.rejects(service(db, 'select public.record_push_receipts($1, $2::jsonb, $3, $4) as result', [notSent, '{}', [], now]),
    code('PT404', 'NOT_FOUND'));
  await assert.rejects(service(db, 'select public.record_push_receipts($1, $2::jsonb, $3, $4) as result', [job.job_id, '[]', [], now]),
    code('22023', 'VALIDATION_ERROR'));
  assert.equal(chores.occurrence_id, job.subject_id);
});

test('family activity: joins and administrator changes reach the members who turned it on, once', async (t) => {
  const db = await setup(t);
  const now = new Date().toISOString();
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '활동 가족'));
  await addMember(db, home, member);
  await settings(db, member, { family_activity_enabled: true });
  await db.query("update public.profiles set display_name = '게스트' where user_id = $1", [guest]);
  await addMember(db, home, guest);
  assert.deepEqual(await outbox(db, now, 1), [{ kind: 'HOUSEHOLD_CREATED', outcome: 'IGNORED', recipients: [] }], 'a run takes at most its limit');
  assert.deepEqual(await outbox(db, now), [
    { kind: 'MEMBER_JOINED', outcome: 'PROCESSED', recipients: [] },
    { kind: 'MEMBER_JOINED', outcome: 'PROCESSED', recipients: [member] },
  ], 'off by default (SET-002); never the one who acted');
  assert.deepEqual(await outbox(db, now), [], 'each activity is taken once');
  // A lost processed mark: the same activity again reaches nobody a second time.
  await db.query('update zipmori_private.outbox set processed_at = null');
  assert.deepEqual((await outbox(db, now)).map((row) => row.recipients), [[], [], []]);
  const { rows: [{ version: householdVersion }] } = await db.query('select version from public.households where id = $1', [home]);
  await asUser(db, owner, () => rpc(db, 'select public.transfer_household_admin($1, $2, $3, $4) as result', [randomUUID(), home, member, householdVersion]));
  await settings(db, guest, { family_activity_enabled: true });
  assert.deepEqual(await outbox(db, now), [{ kind: 'ADMIN_TRANSFERRED', outcome: 'PROCESSED', recipients: [guest, member].sort() }]);
  assert.deepEqual((await inbox(db, member)).map((row) => [row.kind, row.subject]), [['FAMILY', null], ['FAMILY', null]]);

  await device(db, member, 'ExponentPushToken[m]');
  const pushes = await claimPush(db, now);
  assert.deepEqual(pushes.map((row) => [row.kind, row.activity_kind, row.actor_name, row.title, row.subject_id]), [
    ['FAMILY', 'MEMBER_JOINED', '게스트', null, null], ['FAMILY', 'ADMIN_TRANSFERRED', null, null, null],
  ]);
  assert.deepEqual(pushes.map((row) => composePush(row).body), ['게스트님이 가족에 참여했어요.', '가족 관리자가 바뀌었어요.']);

  // Activity older than a day is dropped (D-06); a removed member is not told.
  await addMember(db, home, outsider, member);
  await db.query("update public.household_activity set created_at = now() - interval '2 days' where kind = 'MEMBER_JOINED' and actor_id = $1", [outsider]);
  assert.deepEqual(await outbox(db, now), [{ kind: 'MEMBER_JOINED', outcome: 'EXPIRED', recipients: [] }]);
  await asUser(db, member, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  assert.deepEqual(await inbox(db, guest), [], 'a removed member no longer reads their inbox rows of that household');
  await assert.rejects(outbox(db, null), code('22023', 'VALIDATION_ERROR'));
});

test('reads and privileges: own rows while readable, own settings, service-only queues and functions', async (t) => {
  const { db, home, today } = await family(t);
  const due = addDays(today, 2);
  const chores = await asUser(db, owner, () => task(db, home, '설거지', [member], due));
  const card = await asUser(db, member, () => deadline(db, home, '건강 검진', addDays(today, 20), { visibility: 'SELECTED', members: [guest] }));
  const checkup = await asUser(db, member, () => prepare(db, home, card.deadline_id, '검진 예약', [guest], due));
  await claim(db, kst(due));
  await settings(db, member, { quiet_enabled: true });
  await settings(db, guest, { push_enabled: false });
  assert.equal((await inbox(db, member)).length, 1);
  assert.deepEqual((await inbox(db, guest)).map((row) => row.subject), [checkup.occurrence_id]);
  for (const user of [owner, outsider]) assert.deepEqual(await inbox(db, user), [], 'nobody else reads it');
  // The deadline's ACL narrows: its preparation task's notification leaves the former reader's inbox.
  await asUser(db, member, () => narrowDeadline(db, home, card.deadline_id, '건강 검진', addDays(today, 20), 1));
  assert.deepEqual(await inbox(db, guest), []);
  assert.deepEqual(await asUser(db, member, async () => (await db.query('select user_id, quiet_enabled from public.notification_settings')).rows),
    [{ user_id: member, quiet_enabled: true }]);
  await asUser(db, null, () => assert.rejects(db.query('select * from public.notifications'), code('42501')));
  await asUser(db, member, async () => {
    await assert.rejects(db.query('update public.notifications set read_at = now()'), code('42501'));
    await assert.rejects(db.query('insert into public.notification_settings (user_id) values ($1) on conflict do nothing', [member]), code('42501'));
    for (const table of ['push_jobs', 'push_tokens', 'notification_runs', 'reminders']) {
      await assert.rejects(db.query(`select * from zipmori_private.${table}`), code('42501'));
    }
    assert.equal((await db.query('select zipmori_private.notification_visible($1, $2, $3) as visible', [home, 'TASK', chores.occurrence_id])).rows[0].visible, true);
    await assert.rejects(db.query('select zipmori_private.notification_readable($1, $2, $3, $4)', [home, 'TASK', chores.occurrence_id, owner]), code('42501'),
      'whether someone else may read is never asked by the app');
  });
  await db.exec('set role service_role');
  try {
    for (const table of ['push_jobs', 'push_tokens', 'notification_runs']) {
      await assert.rejects(db.query(`select * from zipmori_private.${table}`), code('42501'), 'the queue is reached through functions only');
    }
  } finally {
    await db.exec('reset role');
  }
  const serviceFunctions = [
    'public.claim_due_reminders(timestamptz, integer)', 'public.process_activity_outbox(timestamptz, integer)',
    'public.fill_all_task_occurrences(integer)', 'public.claim_push_jobs(timestamptz, integer, integer)',
    'public.finish_push_job(bigint, uuid, text, jsonb, text, text[], timestamptz)', 'public.claim_push_receipts(timestamptz, integer)',
    'public.record_push_receipts(bigint, jsonb, text[], timestamptz)', 'public.start_notification_run(timestamptz)',
    'public.finish_notification_run(bigint, jsonb, text, timestamptz)', 'public.notification_queue_status(timestamptz)',
  ];
  for (const fn of serviceFunctions) {
    const { rows: [grants] } = await db.query(
      `select has_function_privilege('service_role', $1::regprocedure, 'EXECUTE') as service,
         has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') as member,
         has_function_privilege('anon', $1::regprocedure, 'EXECUTE') as anon`, [fn]);
    assert.deepEqual(grants, { service: true, member: false, anon: false }, fn);
  }
  for (const [table, privilege] of [['public.notifications', 'INSERT'], ['public.notifications', 'UPDATE'], ['public.notification_settings', 'UPDATE']]) {
    assert.equal((await db.query('select has_table_privilege($1, $2, $3) as granted', ['authenticated', table, privilege])).rows[0].granted, false);
  }
  assert.equal((await db.query("select has_table_privilege('anon', 'public.notifications', 'SELECT') as granted")).rows[0].granted, false);

  // A closed household shows nothing and reminds nobody.
  const last = await asUser(db, owner, () => task(db, home, '마지막 일', [member], addDays(today, 3)));
  await db.query('update public.households set deleted_at = now() where id = $1', [home]);
  assert.deepEqual(await inbox(db, member), []);
  assert.deepEqual(outcomes(await claim(db, kst(addDays(today, 3)))), { [last.occurrence_id]: ['CANCELLED', []] });
});

test('the migration books open task occurrences that already exist and voids duplicate pending reminders first', async (t) => {
  const { db, applyRest } = await setupBefore(t, '20261211001300_notifications.sql');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '이전 가족'));
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  const due = addDays(today, 5);
  const { open, done, past } = await asUser(db, owner, async () => ({
    open: await task(db, home, '이전 할 일', [owner], due, { time: '19:00' }),
    done: await task(db, home, '끝난 일', [owner], due),
    past: await task(db, home, '지난 일', [owner], addDays(today, -1)),
  }));
  await asUser(db, owner, () => taskStatus(db, home, done.occurrence_id, 'COMPLETE'));
  const ghost = randomUUID();
  for (const schedule of [1, 2]) {
    await db.query(`insert into zipmori_private.reminders (household_id, subject_type, subject_id, schedule_version, due_on, days_before, remind_at)
      values ($1, 'CONSUMABLE', $2, $3, $4, 0, now() + interval '5 days')`, [home, ghost, schedule, due]);
  }
  await applyRest();
  assert.deepEqual(await pending(db, open.occurrence_id), [{ v: 1, due, days: 0, at: `${due} 19:00` }]);
  assert.deepEqual([await reminders(db, done.occurrence_id), await reminders(db, past.occurrence_id)], [[], []]);
  assert.deepEqual((await reminders(db, ghost)).map((row) => [row.v, row.status]), [[1, 'CANCELLED'], [2, 'PENDING']]);
});

test('the worker steps: repeating tasks are filled for every household, and every run is logged with counts', async (t) => {
  const { db, home, today } = await family(t);
  const daily = await asUser(db, owner, () => task(db, home, '물 주기', [owner], addDays(today, 1)));
  await asUser(db, owner, () => repeatDaily(db, home, daily.occurrence_id, 0));
  const fill = (limit = 50) => service(db, 'select public.fill_all_task_occurrences($1) as result', [limit]).then((rows) => rows[0].result);
  assert.deepEqual(await fill(), { households: 0, generated: 0 }, 'already filled to today + 90 days');
  const dropped = 'select o.id from public.task_occurrences o where o.task_id = $1 and o.due_date > $2';
  await db.query(`delete from public.task_assignees where occurrence_id in (${dropped})`, [daily.task_id, addDays(today, 30)]);
  await db.query(`delete from public.task_occurrences where id in (${dropped})`, [daily.task_id, addDays(today, 30)]);
  await db.query('update public.task_rules set generated_through = $2 where task_id = $1', [daily.task_id, addDays(today, 30)]);
  const filled = await fill();
  assert.deepEqual([filled.households, filled.generated], [1, 60]);
  const latest = (await db.query('select max(due_date)::text as last from public.task_occurrences where task_id = $1', [daily.task_id])).rows[0].last;
  assert.equal(latest, addDays(today, 90));
  assert.equal((await pending(db, (await db.query('select id from public.task_occurrences where task_id = $1 and due_date = $2', [daily.task_id, latest])).rows[0].id)).length, 1,
    'filled occurrences are booked too');
  assert.deepEqual(await fill(), { households: 0, generated: 0 });
  await assert.rejects(fill(0), code('22023', 'VALIDATION_ERROR'));

  const now = kst(addDays(today, 1));
  const old = (await service(db, 'select public.start_notification_run($1) as result', [plus(now, -31 * 1440)]))[0].result;
  const run = (await service(db, 'select public.start_notification_run($1) as result', [now]))[0].result;
  assert.equal((await db.query('select count(*)::integer as n from zipmori_private.notification_runs where id = $1', [old])).rows[0].n, 0,
    'runs older than 30 days are removed');
  const finishRun = (id, stats, error = null) => service(db, 'select public.finish_notification_run($1, $2::jsonb, $3, $4) as result',
    [id, JSON.stringify(stats), error, plus(now, 1)]).then((rows) => rows[0].result);
  assert.equal(await finishRun(run, { reminders: { processed: 1 } }), true);
  assert.equal(await finishRun(run, { reminders: { processed: 2 } }), false, 'a run is closed once');
  await assert.rejects(finishRun(run, []), code('22023', 'VALIDATION_ERROR'));
  const crashed = (await service(db, 'select public.start_notification_run($1) as result', [plus(now, 2)]))[0].result;
  await claim(db, now);
  const status = (await service(db, 'select public.notification_queue_status($1) as result', [plus(now, 3)]))[0].result;
  assert.deepEqual([status.reminders_due, status.pushes_due, status.pushes_leased, status.leases_expired, status.failed_last_day, status.last_run_finished_at],
    [0, 1, 0, 0, 0, null], 'the open (crashed) run is the last one');
  const early = (await service(db, 'select public.notification_queue_status($1) as result', [plus(now, -60)]))[0].result;
  assert.deepEqual([early.pushes_due, early.pushes_waiting], [0, 1], 'a push whose time has not come is waiting, not due');
  assert.ok(crashed > run);
});

// The worker module over the real functions, with a fake Expo.
function serviceClient(db, { fail } = {}) {
  const scalar = new Set(['start_notification_run', 'finish_notification_run', 'fill_all_task_occurrences', 'finish_push_job', 'record_push_receipts']);
  const json = new Set(['p_tickets', 'p_stats', 'p_receipts']);
  return {
    async rpc(name, args = {}) {
      if (fail === name) return { data: null, error: { message: 'database unavailable' } };
      const keys = Object.keys(args);
      const list = keys.map((key, index) => `${key} => $${index + 1}${json.has(key) ? '::jsonb' : ''}`).join(', ');
      const values = keys.map((key) => (json.has(key) && args[key] !== null ? JSON.stringify(args[key]) : args[key]));
      try {
        const rows = await service(db, scalar.has(name) ? `select public.${name}(${list}) as result` : `select * from public.${name}(${list})`, values);
        return { data: scalar.has(name) ? rows[0].result : rows, error: null };
      } catch (error) {
        return { data: null, error: { message: error.message } };
      }
    },
  };
}

function fakeExpo({ failSends = 0, shortSends = 0, unregistered = [], receiptErrors = {}, omit = [], failReceipts = false } = {}) {
  const sent = [];
  const asked = [];
  let failures = failSends;
  let shorts = shortSends;
  let next = 0;
  return {
    sent,
    asked,
    async send(messages) {
      if (failures > 0) {
        failures -= 1;
        throw new Error('Expo push HTTP 503');
      }
      const tickets = messages.map((message) => (unregistered.includes(message.to)
        ? { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } }
        : { status: 'ok', id: `ticket-${(next += 1)}` }));
      if (shorts > 0) {
        shorts -= 1;
        return tickets.slice(1);
      }
      sent.push(...messages);
      return tickets;
    },
    async receipts(ids) {
      if (failReceipts) throw new Error('Expo push HTTP 502');
      asked.push(...ids);
      return Object.fromEntries(ids.filter((id) => !omit.includes(id)).map((id) => [id, receiptErrors[id] ?? { status: 'ok' }]));
    },
  };
}

test('the worker sends each due notification once in Korean, keeps sensitive titles out, retries, and reads receipts', async (t) => {
  const { db, home, today } = await family(t);
  const due = addDays(today, 2);
  await device(db, member, 'ExponentPushToken[m1]');
  await device(db, member, 'ExponentPushToken[m2]');
  await device(db, owner, 'ExponentPushToken[o1]');
  const laundry = await asUser(db, owner, () => task(db, home, '빨래', [member], due, { time: '10:00' }));
  const secret = await asUser(db, owner, () => deadline(db, home, '비밀 계약', due, { visibility: 'PRIVATE' }));
  await asUser(db, owner, () => deadline(db, home, '자동차 보험', addDays(due, 7), { reminders: [7] }));
  // A repeating series two days behind (no reminders, so the counts below stay as they are).
  const watering = await asUser(db, owner, () => task(db, home, '화분 물 주기', [owner], addDays(today, 1), { notify: false }));
  await asUser(db, owner, () => repeatDaily(db, home, watering.occurrence_id, 0));
  const tail = 'select o.id from public.task_occurrences o where o.task_id = $1 and o.due_date > $2';
  await db.query(`delete from public.task_assignees where occurrence_id in (${tail})`, [watering.task_id, addDays(today, 88)]);
  await db.query(`delete from public.task_occurrences where id in (${tail})`, [watering.task_id, addDays(today, 88)]);
  await db.query('update public.task_rules set generated_through = $2 where task_id = $1', [watering.task_id, addDays(today, 88)]);
  const expo = fakeExpo({ unregistered: ['ExponentPushToken[m2]'] });
  const at = (instant) => ({ now: () => new Date(instant) });

  const first = await runNotificationWorker(serviceClient(db), expo, at(kst(due, '10:00')));
  assert.deepEqual(first.filled, { households: 1, generated: 2 }, 'each run first fills repeating tasks');
  assert.deepEqual(first.reminders, { processed: 3, expired: 0, cancelled: 0, notified: 3 });
  assert.deepEqual(first.pushes, { claimed: 3, sent: 3, retried: 0, failed: 0, lease_lost: 0, tokens_disabled: 1 });
  assert.deepEqual(expo.sent.map((message) => [message.to, message.title, message.body]), [
    ['ExponentPushToken[o1]', '일정 알림', '확인할 일정이 있어요.'],
    ['ExponentPushToken[o1]', '만료 알림', '자동차 보험 만료일이 7일 남았어요.'],
    ['ExponentPushToken[m1]', '할 일 알림', '오늘 10:00까지 할 일: 빨래'],
    ['ExponentPushToken[m2]', '할 일 알림', '오늘 10:00까지 할 일: 빨래'],
  ]);
  assert.deepEqual(expo.sent[0].data, { notificationId: expo.sent[0].data.notificationId, householdId: home, kind: 'DEADLINE', subjectId: secret.deadline_id });
  assert.ok(!JSON.stringify(expo.sent[0]).includes('비밀'), 'D-12: the sensitive title is nowhere in the push');
  assert.equal(expo.sent[2].data.subjectId, laundry.occurrence_id);

  // A later run sends nothing again and, 15 minutes on, reads the receipts: an unregistered device is turned off.
  // A receipt Expo has not made yet, or Expo being down, leaves the job for a later run.
  const receiptExpo = fakeExpo({ receiptErrors: { 'ticket-3': { status: 'error', details: { error: 'DeviceNotRegistered' } } }, omit: ['ticket-2'] });
  const receipts = await runNotificationWorker(serviceClient(db), receiptExpo, at(kst(due, '10:20')));
  assert.deepEqual([receipts.reminders.processed, receipts.pushes.claimed, receiptExpo.sent.length], [0, 0, 0], 'no duplicate');
  assert.deepEqual(receiptExpo.asked, ['ticket-1', 'ticket-2', 'ticket-3']);
  assert.deepEqual(receipts.receipts, { checked: 2, errors: 1, tokens_disabled: 1, unavailable: false });
  assert.deepEqual((await db.query('select token from zipmori_private.push_tokens where disabled_at is null order by token')).rows.map((row) => row.token),
    ['ExponentPushToken[o1]'], 'm2 by its ticket, m1 by its receipt');
  const down = await runNotificationWorker(serviceClient(db), fakeExpo({ failReceipts: true }), at(kst(due, '10:25')));
  assert.deepEqual(down.receipts, { checked: 0, errors: 0, tokens_disabled: 0, unavailable: true });
  const back = fakeExpo();
  assert.deepEqual((await runNotificationWorker(serviceClient(db), back, at(kst(due, '10:30')))).receipts,
    { checked: 1, errors: 0, tokens_disabled: 0, unavailable: false });
  assert.deepEqual(back.asked, ['ticket-2']);

  // A transport failure retries a minute later.
  await asUser(db, owner, () => task(db, home, '장보기', [owner], due, { time: '11:00' }));
  const flaky = fakeExpo({ failSends: 1 });
  const failed = await runNotificationWorker(serviceClient(db), flaky, at(kst(due, '11:00')));
  assert.deepEqual([failed.pushes.claimed, failed.pushes.retried, flaky.sent.length], [1, 1, 0]);
  const retried = await runNotificationWorker(serviceClient(db), flaky, at(kst(due, '11:01')));
  assert.deepEqual([retried.pushes.sent, flaky.sent.map((message) => message.body)], [1, ['오늘 11:00까지 할 일: 장보기']]);
  // A reply with the wrong number of tickets is retried as well.
  await asUser(db, owner, () => task(db, home, '분리수거', [owner], due, { time: '12:00' }));
  const short = fakeExpo({ shortSends: 1 });
  const shorted = await runNotificationWorker(serviceClient(db), short, at(kst(due, '12:00')));
  assert.deepEqual([shorted.pushes.retried, shorted.pushes.sent, short.sent.length], [1, 0, 0]);
  assert.deepEqual((await runNotificationWorker(serviceClient(db), short, at(kst(due, '12:01')))).pushes.sent, 1);

  // Every run is logged with counts only; a failing step is logged with its error and rethrown.
  await assert.rejects(runNotificationWorker(serviceClient(db, { fail: 'claim_due_reminders' }), expo, at(kst(due, '12:30'))),
    /claim_due_reminders: database unavailable/);
  const runs = (await db.query('select stats, error, finished_at is not null as closed from zipmori_private.notification_runs order by id')).rows;
  assert.equal(runs.length, 9);
  assert.ok(runs.every((run) => run.closed));
  assert.deepEqual(runs.map((run) => run.error), [...Array(8).fill(null), 'claim_due_reminders: database unavailable']);
  const logged = JSON.stringify(runs);
  for (const secretWord of ['ExponentPushToken', '빨래', '비밀', member, owner]) assert.ok(!logged.includes(secretWord), `no ${secretWord} in the log`);
});

test('push words, ticket judgement and the Expo client', async () => {
  const base = { job_id: 1, lease_id: 'l', attempt: 1, notification_id: 7, household_id: 'h', subject_id: 's', title: '필터', sensitive: false,
    due_on: '2026-12-20', days_before: 3, due_time: null, activity_kind: null, actor_name: null, tokens: [] };
  const words = (fields) => composePush({ ...base, ...fields });
  assert.deepEqual(words({ kind: 'CONSUMABLE' }), { title: '교체 알림', body: '필터 교체일이 3일 남았어요.' });
  assert.deepEqual(words({ kind: 'CONSUMABLE', days_before: 0 }), { title: '교체 알림', body: '오늘 필터 교체일이에요.' });
  assert.deepEqual(words({ kind: 'DEADLINE', title: '보험' }), { title: '만료 알림', body: '보험 만료일이 3일 남았어요.' });
  assert.deepEqual(words({ kind: 'DEADLINE', title: '보험', days_before: 0 }), { title: '만료 알림', body: '오늘 보험 만료일이에요.' });
  assert.deepEqual(words({ kind: 'DEADLINE', title: null, sensitive: true }), { title: '일정 알림', body: '확인할 일정이 있어요.' });
  assert.deepEqual(words({ kind: 'DEADLINE', title: '엄마 생일', sensitive: true, days_before: 0 }), { title: '일정 알림', body: '확인할 일정이 있어요.' },
    'what is withheld may be a birthday, so it is not called an expiry');
  assert.deepEqual(words({ kind: 'DEADLINE', title: '보험', sensitive: true }), { title: '일정 알림', body: '확인할 일정이 있어요.' },
    'a title that reaches the worker by mistake still stays out');
  assert.deepEqual(words({ kind: 'TASK', title: '청소' }), { title: '할 일 알림', body: '3일 뒤 할 일: 청소' });
  assert.deepEqual(words({ kind: 'TASK', title: '청소', days_before: 0 }), { title: '할 일 알림', body: '오늘 할 일: 청소' });
  assert.deepEqual(words({ kind: 'TASK', title: '청소', days_before: 0, due_time: '07:30:00' }), { title: '할 일 알림', body: '오늘 07:30까지 할 일: 청소' });
  assert.deepEqual(words({ kind: 'TASK', title: '서류', sensitive: true }), { title: '할 일 알림', body: '확인할 할 일이 있어요.' });
  assert.deepEqual(words({ kind: 'FAMILY', title: null, activity_kind: 'MEMBER_JOINED', actor_name: ' ' }), { title: '가족 활동', body: '새 구성원이 가족에 참여했어요.' });
  assert.deepEqual(pushData({ ...base, kind: 'FAMILY', subject_id: null }), { notificationId: '7', householdId: 'h', kind: 'FAMILY' });

  assert.deepEqual(judgeTickets(['a', 'b'], [{ status: 'ok', id: '1' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }]), {
    outcome: 'SENT', error: null, invalid: ['b'],
    tickets: [{ token: 'a', status: 'ok', id: '1' }, { token: 'b', status: 'error', error: 'DeviceNotRegistered' }] });
  assert.deepEqual(judgeTickets(['a'], [{ status: 'error', details: { error: 'MessageRateExceeded' } }]).outcome, 'RETRY');
  const refused = judgeTickets(['a', 'b'], [{ status: 'error', details: { error: 'DeviceNotRegistered' } }, { status: 'error' }]);
  assert.deepEqual([refused.outcome, refused.error, refused.invalid], ['FAILED', 'DeviceNotRegistered,Unknown', ['a']]);

  const calls = [];
  const fetcher = (reply) => async (url, init) => {
    calls.push({ url, init });
    return reply;
  };
  const ok = (data) => ({ ok: true, status: 200, json: async () => ({ data }) });
  const service = expoPushService(fetcher(ok([{ status: 'ok', id: 'x' }])), 'expo-access');
  assert.deepEqual(await service.send([{ to: 't', title: 'a', body: 'b', data: {}, sound: 'default', priority: 'high' }]), [{ status: 'ok', id: 'x' }]);
  assert.equal(calls[0].url, 'https://exp.host/--/api/v2/push/send');
  assert.equal(calls[0].init.headers.authorization, 'Bearer expo-access');
  assert.equal(JSON.parse(calls[0].init.body)[0].to, 't');
  const anonymous = expoPushService(fetcher(ok({ x: { status: 'ok' } })));
  assert.deepEqual(await anonymous.receipts(['x']), { x: { status: 'ok' } });
  assert.equal(calls[1].url, 'https://exp.host/--/api/v2/push/getReceipts');
  assert.equal(calls[1].init.headers.authorization, undefined);
  await assert.rejects(expoPushService(fetcher({ ok: false, status: 503, json: async () => ({}) })).send([]), /Expo push HTTP 503/);
  await assert.rejects(expoPushService(fetcher({ ok: true, status: 200, json: async () => ({ errors: [{ code: 'PUSH_TOO_MANY' }] }) })).send([]),
    /Expo push error PUSH_TOO_MANY/);
});
