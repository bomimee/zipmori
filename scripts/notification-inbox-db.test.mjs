import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
const kst = (day, time = '09:00') => `${day}T${time}:00+09:00`;
const later = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();

async function service(db, sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const claim = (db, now) => service(db, 'select subject_id, outcome from public.claim_due_reminders($1, 100)', [now]);
const outbox = (db) => service(db, 'select kind, outcome from public.process_activity_outbox($1, 100)', [new Date().toISOString()]);

const task = (db, home, title, assignees, due, time = null) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, $6, $7, null, true) as result',
    [randomUUID(), home, title, 'NORMAL', due, time, assignees]);
const occurrenceVersion = async (db, occurrence) =>
  (await db.query('select version from public.task_occurrences where id = $1', [occurrence])).rows[0].version;
async function consumable(db, home, name, next, assignee) {
  const place = await rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), home, `${name} 자리`, 'ROOM']);
  const item = await rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
    [randomUUID(), home, place.location_id, `${name} 본체`, 'APPLIANCE', []]);
  return rpc(db, 'select public.create_consumable($1, $2, $3, $4, $5, 1, $6, $7, $8, $9, null, null, null) as result',
    [randomUUID(), home, item.item_id, name, addDays(next, -30), 'MONTH', next, assignee, [0]]);
}
const deadline = (db, home, title, expires, { visibility = 'HOUSEHOLD', members = [], assignee = null } = {}) =>
  rpc(db, 'select public.create_deadline($1, $2, $3, $4, $5, null, $6, null, null, $7, null, $8, $9) as result',
    [randomUUID(), home, 'CONTRACT', title, expires, assignee, [0], visibility, members]);

const list = (db, user, home, { kind = 'ALL', unread = false, before = null, limit = 20 } = {}) => asUser(db, user, async () => (await db.query(
  `select id, kind, subject_id as subject, due_on::text as due, days_before as days, shown_at::text as shown, read_at is not null as read,
     snoozed, title, source_state as state, due_time::text as due_time, activity_kind, actor_id as actor
   from public.list_notifications($1, $2, $3, $4, $5, $6)`,
  [home, kind, unread, before?.shown ?? null, before?.id ?? null, limit])).rows);
const unread = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.count_unread_notifications($1) as n', [home])).rows[0].n);
const read = (db, user, home, ids = null) => asUser(db, user, async () =>
  (await db.query('select public.mark_notifications_read($1, $2) as n', [home, ids])).rows[0].n);
const snooze = (db, user, id, until = null) => asUser(db, user, async () =>
  (await db.query('select notification_id, snoozed_until::text as until from public.snooze_notification($1, $2)', [id, until])).rows[0]);
const getSettings = (db, user) => asUser(db, user, async () => (await db.query(
  'select push_enabled as push, task_enabled as task, family_activity_enabled as family, quiet_enabled as quiet, quiet_start::text as start, quiet_end::text as end, version from public.get_notification_settings()')).rows[0]);
const defaults = { push: true, task: true, consumable: true, deadline: true, family: false, quiet: false, start: '22:00', end: '08:00' };
const save = (db, user, version, fields = {}) => {
  const value = { ...defaults, ...fields };
  return asUser(db, user, async () => (await db.query(
    `select push_enabled as push, task_enabled as task, family_activity_enabled as family, quiet_enabled as quiet,
       quiet_start::text as start, quiet_end::text as end, version
     from public.save_notification_settings($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [version, value.push, value.task, value.consumable, value.deadline, value.family, value.quiet, value.start, value.end])).rows[0]);
};
const tokens = async (db) => (await db.query(
  'select token, user_id as user, platform, disabled_reason as reason from zipmori_private.push_tokens order by token')).rows;
const register = (db, user, token, platform = 'ios') => asUser(db, user, async () =>
  (await db.query('select public.register_push_token($1, $2) as ok', [token, platform])).rows[0].ok);
const unregister = (db, user, token) => asUser(db, user, async () =>
  (await db.query('select public.unregister_push_token($1) as ok', [token])).rows[0].ok);

// owner and member at home, guest joins after member turned family activity on; outsider has another home.
async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '알림함 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await db.query('insert into public.notification_settings (user_id, family_activity_enabled) values ($1, true)', [member]);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  return { db, home, other, today };
}

// Reminders for member (and guest on one task) due today + 2, plus guest's join, all processed.
async function inboxFixture(t) {
  const { db, home, other, today } = await family(t);
  const due = addDays(today, 2);
  const sources = await asUser(db, owner, async () => ({
    laundry: await task(db, home, '빨래', [member, guest], due, '18:30'),
    dishes: await task(db, home, '설거지', [member], due),
    recycling: await task(db, home, '분리수거', [member], due),
    filter: await consumable(db, home, '정수기 필터', due, member),
  }));
  sources.passport = await asUser(db, member, () => deadline(db, home, '여권', due));
  await outbox(db);
  const claimed = await claim(db, kst(due, '19:00'));
  assert.equal(claimed.filter((row) => row.outcome === 'PROCESSED').length, 5);
  return { db, home, other, today, due, ...sources };
}

test('COM-004 list: own rows in the household, newest first, with the source as it is now (TC-019)', async (t) => {
  const { db, home, other, today, due, laundry, dishes, recycling, filter, passport } = await inboxFixture(t);
  // member also has a home of their own: its rows stay in that household's inbox and count.
  const { household_id: own } = await asUser(db, member, () => createHousehold(db, '멤버의 집'));
  const elsewhere = await asUser(db, member, () => task(db, own, '우리 집 청소', [member], due));
  await claim(db, kst(due, '19:00'));
  assert.deepEqual((await list(db, member, own)).map((row) => [row.subject, row.title]), [[elsewhere.occurrence_id, '우리 집 청소']]);
  assert.equal(await unread(db, member, own), 1);
  const before = await list(db, member, home);
  assert.equal(before.length, 6);
  assert.ok(before.every((row) => row.state === (row.kind === 'FAMILY' ? null : 'OPEN') && !row.read && !row.snoozed));
  assert.deepEqual(before.at(-1), { ...before.at(-1), kind: 'FAMILY', subject: null, title: null, activity_kind: 'MEMBER_JOINED', actor: guest },
    'family activity: the app names the actor from the member list');
  assert.ok(before.slice(0, 5).every((row, index, rows) => index === 0 || rows[index - 1].id > row.id), 'same time: newest id first');

  // The sources move on after the notifications: completed, deleted, replaced, renewed.
  await asUser(db, member, () => rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), home, dishes.occurrence_id, 'COMPLETE']));
  await asUser(db, owner, async () => rpc(db, 'select public.delete_task($1, $2, $3, $4) as result',
    [randomUUID(), home, recycling.occurrence_id, await occurrenceVersion(db, recycling.occurrence_id)]));
  await asUser(db, member, () => rpc(db, 'select public.replace_consumable($1, $2, $3, $4, $5) as result', [randomUUID(), home, filter.consumable_id, 1, today]));
  await asUser(db, member, () => rpc(db, 'select public.renew_deadline($1, $2, $3, $4, $5) as result', [randomUUID(), home, passport.deadline_id, 1, addDays(due, 3650)]));
  const now = Object.fromEntries((await list(db, member, home)).filter((row) => row.subject).map((row) => [row.subject, [row.kind, row.title, row.state, row.due, row.days, row.due_time]]));
  assert.deepEqual(now, {
    [laundry.occurrence_id]: ['TASK', '빨래', 'OPEN', due, 0, '18:30:00'],
    [dishes.occurrence_id]: ['TASK', '설거지', 'DONE', due, 0, null],
    [recycling.occurrence_id]: ['TASK', null, 'DELETED', due, 0, null],
    [filter.consumable_id]: ['CONSUMABLE', '정수기 필터', 'DONE', due, 0, null],
    [passport.deadline_id]: ['DEADLINE', '여권', 'DONE', due, 0, null],
  }, 'TC-019: the latest state, and no title for a source the member can no longer read');

  // Filters, unread only, and paging by (shown_at, id).
  assert.deepEqual((await list(db, member, home, { kind: 'TASK' })).map((row) => row.subject).sort(),
    [laundry.occurrence_id, dishes.occurrence_id, recycling.occurrence_id].sort());
  assert.deepEqual((await list(db, member, home, { kind: 'FAMILY' })).length, 1);
  const first = await list(db, member, home, { limit: 4 });
  const rest = await list(db, member, home, { limit: 4, before: first.at(-1) });
  assert.deepEqual([...first, ...rest].map((row) => row.id), before.map((row) => row.id));
  assert.deepEqual(await list(db, guest, home), [(await list(db, guest, home))[0]]);
  assert.equal((await list(db, guest, home))[0].subject, laundry.occurrence_id, 'each person sees only their own rows');
  assert.deepEqual(await list(db, owner, home), []);
  assert.equal(await unread(db, member, home), 6);

  await assert.rejects(list(db, member, other), code('42501'));
  await assert.rejects(unread(db, outsider, home), code('42501'));
  for (const bad of [{ kind: 'ITEM' }, { limit: 0 }, { limit: 51 }, { before: { shown: '2026-12-11', id: null } }]) {
    await assert.rejects(list(db, member, home, bad), code('22023', 'VALIDATION_ERROR'));
  }
});

test('reading: one row on open, or all unread at once; reading never completes the source', async (t) => {
  const { db, home, other, laundry } = await inboxFixture(t);
  const rows = await list(db, member, home);
  const opened = rows.find((row) => row.subject === laundry.occurrence_id);
  assert.equal(await read(db, member, home, [opened.id]), 1);
  assert.equal(await read(db, member, home, [opened.id]), 0, 'already read keeps its time');
  assert.equal(await unread(db, member, home), 5);
  assert.deepEqual((await list(db, member, home, { unread: true })).map((row) => row.id), rows.filter((row) => row.id !== opened.id).map((row) => row.id));
  const { rows: [task] } = await db.query('select status from public.task_occurrences where id = $1', [laundry.occurrence_id]);
  assert.equal(task.status, 'READY', 'reading is its own event');

  const guestRow = (await list(db, guest, home))[0];
  assert.equal(await read(db, member, home, [guestRow.id]), 0, "someone else's row is never touched");
  assert.equal(await unread(db, guest, home), 1);
  assert.equal(await read(db, member, home), 5, 'COM004_BTN_ReadAll');
  assert.equal(await unread(db, member, home), 0);
  assert.equal(await unread(db, guest, home), 1);
  await assert.rejects(read(db, outsider, home), code('42501'));
  await assert.rejects(read(db, member, other), code('42501'));
  for (const ids of [[], [null], Array.from({ length: 101 }, (_, index) => index + 1)]) {
    await assert.rejects(read(db, member, home, ids), code('22023', 'VALIDATION_ERROR'));
  }
});

test('snooze (D-12): this recipient only, back unread a day later with its push, the due date kept', async (t) => {
  const { db, home, due, laundry, dishes, recycling, filter, passport } = await inboxFixture(t);
  await db.query("insert into zipmori_private.push_tokens (token, user_id, platform) values ('ExponentPushToken[m]', $1, 'ios')", [member]);
  const rows = await list(db, member, home);
  const mine = rows.find((row) => row.subject === laundry.occurrence_id);
  await read(db, member, home, [mine.id]);
  // Its push already went out once, with tickets and receipts.
  await db.query(`update zipmori_private.push_jobs set status = 'SENT', attempts = 1, tickets = '[{"status":"ok","id":"t-1"}]',
      receipts = '{}', receipts_checked_at = now(), reason = 'retried once', finished_at = now() where notification_id = $1`, [mine.id]);
  const done = await snooze(db, member, mine.id);
  assert.equal(done.notification_id, mine.id);
  const wake = new Date(done.until).getTime();
  assert.ok(Math.abs(wake - (Date.now() + 86_400_000)) < 60_000, 'one day by default');
  assert.ok(!(await list(db, member, home)).some((row) => row.id === mine.id), 'gone from the inbox until then');
  assert.equal(await asUser(db, member, async () => (await db.query('select count(*)::integer as n from public.notifications where id = $1', [mine.id])).rows[0].n), 0);
  assert.equal((await list(db, guest, home))[0].subject, laundry.occurrence_id, "guest's row of the same task stays");
  const { rows: [kept] } = await db.query('select due_date::text as due, due_time::text as time from public.task_occurrences where id = $1', [laundry.occurrence_id]);
  assert.deepEqual(kept, { due, time: '18:30:00' }, 'the task keeps its due date');
  await assert.rejects(snooze(db, member, mine.id), code('PT404', 'NOT_FOUND'), 'a snoozed row is out of reach until it is back');
  assert.equal(await read(db, member, home), 5, 'reading everything leaves the snoozed row for later');

  // Its push starts over for the new time, then goes through the usual checks.
  const { rows: [job] } = await db.query(`select status, attempts, tickets, receipts, reason,
      receipts_checked_at is null and finished_at is null and lease_id is null as fresh from zipmori_private.push_jobs where notification_id = $1`, [mine.id]);
  assert.deepEqual(job, { status: 'PENDING', attempts: 0, tickets: null, receipts: null, reason: null, fresh: true });
  const claimPush = (at) => service(db, 'select notification_id from public.claim_push_jobs($1, 100, 120)', [at]);
  const leased = async (at) => (await claimPush(at)).some((row) => row.notification_id === mine.id);
  assert.equal(await leased(later(60)), false);
  assert.equal(await leased(later(24 * 60 + 1)), true);

  // Time passes: the row is back, unread and marked as snoozed, ordered by when it came back (the reminder rows of
  // this fixture carry the worker's later test clock, so they stay above it).
  await db.query('update public.notifications set snoozed_until = now() where id = $1', [mine.id]);
  const back = await list(db, member, home);
  const again = back.find((row) => row.id === mine.id);
  assert.deepEqual([again.read, again.snoozed], [false, true]);
  assert.ok(back.indexOf(again) < back.findIndex((row) => row.kind === 'FAMILY'), 'it comes back newer than the family row from before');

  const familyRow = rows.find((row) => row.kind === 'FAMILY');
  await assert.rejects(snooze(db, member, familyRow.id), code('22023', 'NOT_SNOOZABLE'));
  await asUser(db, member, () => rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), home, dishes.occurrence_id, 'COMPLETE']));
  await assert.rejects(snooze(db, member, rows.find((row) => row.subject === dishes.occurrence_id).id), code('PT409', 'SOURCE_CHANGED'));
  await asUser(db, owner, async () => rpc(db, 'select public.delete_task($1, $2, $3, $4) as result',
    [randomUUID(), home, recycling.occurrence_id, await occurrenceVersion(db, recycling.occurrence_id)]));
  await assert.rejects(snooze(db, member, rows.find((row) => row.subject === recycling.occurrence_id).id), code('PT409', 'SOURCE_CHANGED'), 'a deleted task');
  const { rows: [{ version }] } = await db.query('select version from public.consumables where id = $1', [filter.consumable_id]);
  await asUser(db, owner, () => rpc(db, 'select public.delete_consumable($1, $2, $3, $4) as result', [randomUUID(), home, filter.consumable_id, version]));
  await assert.rejects(snooze(db, member, rows.find((row) => row.subject === filter.consumable_id).id), code('PT409', 'SOURCE_CHANGED'), 'a deleted consumable');
  const guestRow = (await list(db, guest, home))[0];
  await assert.rejects(snooze(db, member, guestRow.id), code('PT404', 'NOT_FOUND'));
  const open = rows.find((row) => row.kind === 'DEADLINE');
  for (const until of [later(-1), later(31 * 24 * 60)]) await assert.rejects(snooze(db, member, open.id, until), code('22023', 'VALIDATION_ERROR'));
  assert.equal((await snooze(db, guest, guestRow.id, later(120))).notification_id, guestRow.id, 'a chosen time within 30 days');
  const { rows: [{ version: deadlineVersion }] } = await db.query('select version from public.deadlines where id = $1', [passport.deadline_id]);
  await asUser(db, member, () => rpc(db, 'select public.delete_deadline($1, $2, $3, $4) as result', [randomUUID(), home, passport.deadline_id, deadlineVersion]));
  assert.deepEqual((await list(db, member, home)).filter((row) => row.id === open.id).map((row) => [row.title, row.state]), [[null, 'DELETED']]);
  await assert.rejects(snooze(db, member, open.id), code('PT409', 'SOURCE_CHANGED'), 'a deleted deadline');
});

test('SET-002: own settings with defaults, saved whole against the version read, quiet window checked', async (t) => {
  const { db } = await family(t);
  assert.deepEqual(await getSettings(db, owner), { push: true, task: true, family: false, quiet: false, start: '22:00:00', end: '08:00:00', version: 0 });
  assert.deepEqual(await getSettings(db, member), { push: true, task: true, family: true, quiet: false, start: '22:00:00', end: '08:00:00', version: 1 });
  const saved = await save(db, owner, 0, { task: false, quiet: true, start: '23:30', end: '07:00' });
  assert.deepEqual(saved, { push: true, task: false, family: false, quiet: true, start: '23:30:00', end: '07:00:00', version: 1 });
  const { rows: [wants] } = await db.query("select zipmori_private.wants_notification($1, 'TASK') as task, zipmori_private.wants_notification($1, 'DEADLINE') as deadline", [owner]);
  assert.deepEqual(wants, { task: false, deadline: true }, 'the worker reads the same settings');
  await assert.rejects(save(db, owner, 0, { push: false }), code('PT409', 'SETTINGS_CHANGED'), 'another device saved first');
  assert.equal((await save(db, owner, 1, { push: false })).version, 2);
  assert.deepEqual(await save(db, owner, 2), { ...await getSettings(db, owner), version: 3 }, 'SET002_BTN_Reset saves the defaults');
  assert.deepEqual(await getSettings(db, owner), { push: true, task: true, family: false, quiet: false, start: '22:00:00', end: '08:00:00', version: 3 });
  for (const window of [{ start: '22:00', end: '22:00' }, { start: '22:00:30', end: '08:00' }, { start: '22:00', end: '08:00:01' }]) {
    await assert.rejects(save(db, owner, 3, { quiet: true, ...window }), code('22023', 'QUIET_WINDOW'));
  }
  await assert.rejects(save(db, owner, 3, { push: null }), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(save(db, owner, -1), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(getSettings(db, null), code('42501'));
  await assert.rejects(save(db, null, 0), code('42501'));
  assert.equal((await getSettings(db, member)).version, 1, 'each person only their own');
});

test('device tokens: register, move to the account now signed in, sign out only your own', async (t) => {
  const { db } = await family(t);
  assert.equal(await register(db, member, 'ExponentPushToken[phone-1]'), true);
  assert.equal(await register(db, member, 'ExpoPushToken[tablet_2]', 'android'), true);
  assert.equal(await register(db, member, 'ExponentPushToken[phone-1]'), true, 'registering again is harmless');
  assert.deepEqual(await tokens(db), [
    { token: 'ExpoPushToken[tablet_2]', user: member, platform: 'android', reason: null },
    { token: 'ExponentPushToken[phone-1]', user: member, platform: 'ios', reason: null },
  ]);
  // The phone signs in as owner: it stops receiving member's notifications.
  assert.equal(await register(db, owner, 'ExponentPushToken[phone-1]'), true);
  assert.equal((await tokens(db)).find((row) => row.token === 'ExponentPushToken[phone-1]').user, owner);
  assert.equal(await unregister(db, member, 'ExponentPushToken[phone-1]'), false, "member cannot turn off owner's device");
  assert.equal(await unregister(db, owner, 'ExponentPushToken[phone-1]'), true);
  assert.equal(await unregister(db, owner, 'ExponentPushToken[phone-1]'), false);
  assert.equal((await tokens(db)).find((row) => row.token === 'ExponentPushToken[phone-1]').reason, 'SIGNED_OUT');
  // A token Expo reported unregistered comes back when the app registers it again.
  await db.query("update zipmori_private.push_tokens set disabled_at = now(), disabled_reason = 'DeviceNotRegistered' where token = 'ExpoPushToken[tablet_2]'");
  await register(db, member, 'ExpoPushToken[tablet_2]', 'android');
  assert.equal((await tokens(db)).find((row) => row.token === 'ExpoPushToken[tablet_2]').reason, null);

  for (const [token, platform] of [['token', 'ios'], ['ExponentPushToken[]', 'ios'], ['ExponentPushToken[a b]', 'ios'],
    [`ExponentPushToken[${'a'.repeat(510)}]`, 'ios'], ['ExponentPushToken[ok]', 'web'], [null, 'ios'], ['ExponentPushToken[ok]', null]]) {
    await assert.rejects(register(db, member, token, platform), code('22023', 'VALIDATION_ERROR'));
  }
  await assert.rejects(register(db, null, 'ExponentPushToken[anon]'), code('42501'));
  await assert.rejects(unregister(db, null, 'ExponentPushToken[anon]'), code('42501'));
  await assert.rejects(unregister(db, member, null), code('22023', 'VALIDATION_ERROR'));
});

test('privileges: signed-in callers only, rows still read-only, a narrowed source leaves the inbox', async (t) => {
  const { db, home, today } = await family(t);
  const due = addDays(today, 2);
  const card = await asUser(db, owner, () => deadline(db, home, '건강 검진', due, { visibility: 'SELECTED', members: [member], assignee: member }));
  await claim(db, kst(due));
  const [row] = await list(db, member, home);
  assert.deepEqual([row.title, row.state], ['건강 검진', 'OPEN']);
  await asUser(db, owner, () => rpc(db, 'select public.update_deadline($1, $2, $3, $4, $5, $6, $7, null, null, null, null, $8, null, $9, $10) as result',
    [randomUUID(), home, card.deadline_id, 1, 'CONTRACT', '건강 검진', due, [0], 'PRIVATE', []]));
  assert.deepEqual(await list(db, member, home), [], 'no longer readable: gone, not shown without a title');
  assert.equal(await unread(db, member, home), 0);
  await assert.rejects(snooze(db, member, row.id), code('PT404', 'NOT_FOUND'));
  assert.equal(await read(db, member, home, [row.id]), 0);

  const functions = ['public.list_notifications(uuid, text, boolean, timestamptz, bigint, integer)', 'public.count_unread_notifications(uuid)',
    'public.mark_notifications_read(uuid, bigint[])', 'public.snooze_notification(bigint, timestamptz)', 'public.get_notification_settings()',
    'public.save_notification_settings(integer, boolean, boolean, boolean, boolean, boolean, boolean, time, time)',
    'public.register_push_token(text, text)', 'public.unregister_push_token(text)'];
  const { rows: grants } = await db.query(`select f as fn, has_function_privilege('authenticated', f, 'EXECUTE') as signed_in,
      has_function_privilege('anon', f, 'EXECUTE') as anon, has_function_privilege('service_role', f, 'EXECUTE') as service
    from unnest($1::text[]) f`, [functions]);
  assert.deepEqual(grants.map((grant) => [grant.signed_in, grant.anon, grant.service]), functions.map(() => [true, false, false]));
  await asUser(db, member, async () => {
    await assert.rejects(db.query('update public.notifications set snoozed_until = null'), code('42501'));
    await assert.rejects(db.query('update public.notification_settings set push_enabled = false'), code('42501'));
    await assert.rejects(db.query('select * from zipmori_private.push_tokens'), code('42501'));
  });
});
