// S23-D: thanks for a task someone else finished. One per sender for whoever finished it; that person gets one
// inbox row of the kind THANKS and one push through the S16 queue. Nothing about the task changes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { composePush, pushData } from '../supabase/functions/notification-worker/worker.mts';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const migration = '20261223000100_task_thanks.sql';

async function service(db, sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const task = (db, home, title, assignees, due = null) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, null, $6, null, true) as result',
    [randomUUID(), home, title, 'NORMAL', due, assignees]);
const deadline = (db, home, title, expires, visibility, members = []) =>
  rpc(db, 'select public.create_deadline($1, $2, $3, $4, $5, null, null, null, null, $6, null, $7, $8) as result',
    [randomUUID(), home, 'CONTRACT', title, expires, [0], visibility, members]);
const prepare = (db, home, id, title, assignees) =>
  rpc(db, 'select public.create_deadline_task($1, $2, $3, $4, null, $5, null, null, $6, true) as result',
    [randomUUID(), home, id, title, 'NORMAL', assignees]);
const status = (db, user, home, occurrence, action) => asUser(db, user, () =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), home, occurrence, action]));
const finish = (db, user, home, occurrence) => status(db, user, home, occurrence, 'COMPLETE');
const remove = (db, user, home, occurrence) => asUser(db, user, () => rpc(db,
  'select public.delete_task($1, $2, $3, (select o.version from public.task_occurrences o where o.id = $3)) as result',
  [randomUUID(), home, occurrence]));
const thank = (db, user, home, occurrence, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.send_task_thanks($1, $2, $3) as result', [request, home, occurrence]));
const thankable = (db, user, home, limit = 5) => asUser(db, user, async () => (await db.query(
  'select occurrence_id, title, completed_by from public.list_thankable_tasks($1, $2)', [home, limit])).rows);
const thanksOf = (db, user, home, occurrence) => asUser(db, user, async () => (await db.query(
  'select sender_id from public.list_task_thanks($1, $2)', [home, occurrence])).rows.map((row) => row.sender_id));
const inbox = (db, user, home, kind = 'ALL') => asUser(db, user, async () => (await db.query(
  `select kind, subject_id, title, source_state, activity_kind, actor_id, read_at is not null as read
   from public.list_notifications($1, $2)`, [home, kind])).rows);
const unread = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.count_unread_notifications($1) as count', [home])).rows[0].count);
const stored = async (db) => (await db.query(
  'select household_id, occurrence_id, sender_id, recipient_id from zipmori_private.task_thanks order by id')).rows;
const jobs = async (db) => (await db.query(
  `select n.recipient_id as recipient, n.kind, n.subject_id as subject, j.status, j.reason
   from zipmori_private.push_jobs j join public.notifications n on n.id = j.notification_id order by j.id`)).rows;
const claimPush = (db, now) => service(db,
  `select job_id, lease_id, kind, subject_id, title, sensitive, due_on, days_before, due_time, activity_kind, actor_name, tokens
   from public.claim_push_jobs($1, 100, 120)`, [now]);
// The worker reports what it sent, so a push is not handed out again when its lease ends.
const sent = async (db, pushes, now) => {
  for (const push of pushes) {
    await service(db, 'select public.finish_push_job($1, $2, $3, null, null, $4, $5)', [push.job_id, push.lease_id, 'SENT', [], now]);
  }
};
const device = (db, user, token) =>
  db.query("insert into zipmori_private.push_tokens (token, user_id, platform) values ($1, $2, 'android')", [token, user]);
const settings = (db, user, fields) => {
  const columns = Object.keys(fields);
  return db.query(
    `insert into public.notification_settings (user_id, ${columns.join(', ')})
     values ($1, ${columns.map((_, index) => `$${index + 2}`).join(', ')})
     on conflict (user_id) do update set ${columns.map((column) => `${column} = excluded.${column}`).join(', ')}`,
    [user, ...Object.values(fields)]);
};
const removeMember = (db, home, user, admin = owner) =>
  asUser(db, admin, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, user]));
// An account goes as account-purge does it (S18-D): the withdrawal, then after the 30 days the purge and the Auth user.
async function withdraw(db, user) {
  const claims = JSON.stringify({ amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - 30 }] });
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
  await asUser(db, user, () => rpc(db, 'select public.request_account_deletion($1) as result', [randomUUID()]));
}
async function purge(db, user) {
  await db.query(`update zipmori_private.account_deletions set requested_at = requested_at - interval '31 days',
    purge_after = purge_after - interval '31 days' where user_id = $1`, [user]);
  await service(db, 'select public.purge_account_data($1)', [user]);
  await db.query('delete from auth.users where id = $1', [user]);
  await service(db, 'select public.finish_account_deletion($1)', [user]);
}
const later = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '고마운 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await db.query("update public.profiles set display_name = '엄마' where user_id = $1", [owner]);
  return { db, home, other };
}
// A task `doer` has finished.
async function done(db, home, title, doer) {
  const { occurrence_id: id } = await asUser(db, doer, () => task(db, home, title, [doer]));
  await finish(db, doer, home, id);
  return id;
}

test('a thanks goes once per sender to whoever finished the task, as one inbox row and one push', async (t) => {
  const { db, home, other } = await family(t);
  const dishes = await done(db, home, '설거지', member);
  const request = randomUUID();
  const sent = await thank(db, owner, home, dishes, request);
  assert.deepEqual(sent, { household_id: home, occurrence_id: dishes, recipient_id: member, sent: true });
  assert.deepEqual(await thank(db, owner, home, dishes, request), sent, 'a retry of the same request replays its answer');
  assert.deepEqual(await thank(db, owner, home, dishes), { ...sent, sent: false }, 'again is the same thanks: nothing more is sent');
  assert.deepEqual(await stored(db), [{ household_id: home, occurrence_id: dishes, sender_id: owner, recipient_id: member }]);
  assert.deepEqual(await inbox(db, member, home), [
    { kind: 'THANKS', subject_id: dishes, title: '설거지', source_state: null, activity_kind: null, actor_id: owner, read: false },
  ]);
  assert.equal(await unread(db, member, home), 1);
  for (const user of [owner, guest]) assert.deepEqual(await inbox(db, user, home), [], 'only the one thanked is told');
  assert.deepEqual(await jobs(db), [{ recipient: member, kind: 'THANKS', subject: dishes, status: 'PENDING', reason: null }]);
  // The task itself is as it was: no event, no new version.
  assert.deepEqual((await db.query('select status, version from public.task_occurrences where id = $1', [dishes])).rows, [{ status: 'DONE', version: 2 }]);
  assert.deepEqual((await db.query('select kind from public.task_events where occurrence_id = $1 order by id', [dishes])).rows.map((row) => row.kind),
    ['CREATED', 'COMPLETED']);

  // Everyone else in the family can thank too, each once.
  assert.equal((await thank(db, guest, home, dishes)).sent, true);
  assert.deepEqual((await stored(db)).map((row) => row.sender_id), [owner, guest]);
  assert.deepEqual((await inbox(db, member, home)).map((row) => row.actor_id), [guest, owner], 'newest first');
  assert.equal((await jobs(db)).length, 2);

  // Not for one's own work, an unfinished task, a task of another household or one that is gone.
  await assert.rejects(thank(db, member, home, dishes), code('PT409', 'OWN_TASK'));
  const { occurrence_id: laundry } = await asUser(db, owner, () => task(db, home, '빨래', [member]));
  await assert.rejects(thank(db, owner, home, laundry), code('PT409', 'NOT_DONE'));
  await status(db, member, home, laundry, 'START');
  await assert.rejects(thank(db, owner, home, laundry), code('PT409', 'NOT_DONE'));
  await assert.rejects(thank(db, owner, home, laundry, request), code('PT409', 'CONFLICT'), 'a request id is one thanks');
  await assert.rejects(thank(db, outsider, home, dishes), code('42501', 'FORBIDDEN'));
  const theirs = await done(db, other, '남의 집 일', outsider);
  await assert.rejects(thank(db, owner, home, theirs), code('PT404', 'NOT_FOUND'));
  await assert.rejects(thank(db, owner, other, theirs), code('42501', 'FORBIDDEN'));
  await assert.rejects(thank(db, owner, home, randomUUID()), code('PT404', 'NOT_FOUND'));
  const gone = await done(db, home, '지운 일', member);
  await remove(db, member, home, gone);
  await assert.rejects(thank(db, owner, home, gone), code('PT404', 'NOT_FOUND'));
  await assert.rejects(thank(db, owner, null, dishes), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(thank(db, owner, home, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(thank(db, owner, home, dishes, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(thank(db, null, home, dishes), code('42501'));
  assert.equal((await stored(db)).length, 2, 'a refused thanks leaves nothing');
  assert.equal((await jobs(db)).length, 2);
});

test('a thanks is for the person who finished it: it survives a reopen for the same doer and starts anew for another', async (t) => {
  const { db, home, other } = await family(t);
  const dishes = await done(db, home, '설거지', member);
  await thank(db, owner, home, dishes);
  assert.deepEqual(await thanksOf(db, guest, home, dishes), [owner], 'everyone who reads the task sees who thanked');
  await status(db, owner, home, dishes, 'REOPEN');
  assert.deepEqual(await thanksOf(db, guest, home, dishes), [], 'not finished: nobody is being thanked');
  await assert.rejects(thank(db, guest, home, dishes), code('PT409', 'NOT_DONE'));
  await finish(db, member, home, dishes);
  assert.deepEqual(await thanksOf(db, guest, home, dishes), [owner], 'finished again by the same person: the thanks still counts');
  assert.equal((await thank(db, owner, home, dishes)).sent, false);
  await thank(db, guest, home, dishes);
  assert.deepEqual(await thanksOf(db, member, home, dishes), [owner, guest], 'oldest first');

  await status(db, owner, home, dishes, 'REOPEN');
  await finish(db, guest, home, dishes);
  assert.deepEqual(await thanksOf(db, member, home, dishes), [], 'finished by someone else: theirs to be thanked anew');
  assert.deepEqual(await thank(db, owner, home, dishes), { household_id: home, occurrence_id: dishes, recipient_id: guest, sent: true });
  assert.deepEqual(await thanksOf(db, member, home, dishes), [owner]);
  await assert.rejects(thank(db, guest, home, dishes), code('PT409', 'OWN_TASK'));
  assert.deepEqual((await inbox(db, member, home)).map((row) => row.actor_id), [guest, owner], 'what was said to the first doer stays said');
  assert.deepEqual((await inbox(db, guest, home)).map((row) => row.actor_id), [owner]);

  // Someone who left: no thanks to them, and theirs to others are not listed.
  const trash = await done(db, home, '분리수거', guest);
  const plants = await done(db, home, '화분 물주기', member);
  await thank(db, guest, home, plants);
  assert.deepEqual(await thanksOf(db, owner, home, plants), [guest]);
  // Being in another household does not count here.
  await addMember(db, other, guest, outsider);
  await removeMember(db, home, guest);
  await assert.rejects(thank(db, owner, home, trash), code('PT409', 'DOER_GONE'));
  assert.deepEqual(await thanksOf(db, owner, home, plants), []);
  await withdraw(db, guest);
  await purge(db, guest);
  assert.deepEqual((await db.query('select status, completed_by from public.task_occurrences where id = $1', [trash])).rows,
    [{ status: 'DONE', completed_by: null }]);
  await assert.rejects(thank(db, owner, home, trash), code('PT409', 'DOER_GONE'), 'an account that is gone finished it');
  assert.deepEqual(await thanksOf(db, owner, home, trash), []);

  await assert.rejects(thanksOf(db, outsider, home, dishes), code('42501', 'NOT_MEMBER'));
  await assert.rejects(thanksOf(db, owner, null, dishes), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(thanksOf(db, owner, home, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(thanksOf(db, null, home, dishes), code('42501'));
  assert.deepEqual(await thanksOf(db, owner, home, randomUUID()), []);
});

test('the home lists what others finished in the last seven days that the caller can read and has not thanked', async (t) => {
  const { db, home, other } = await family(t);
  const at = (id, ago) => db.query('update public.task_occurrences set completed_at = now() - $2::interval where id = $1', [id, ago]);
  const dishes = await done(db, home, '설거지', member);
  const trash = await done(db, home, '분리수거', guest);
  await done(db, home, '내가 한 일', owner);
  const old = await done(db, home, '지난주 일', member);
  const edge = await done(db, home, '엿새 전 일', member);
  const gone = await done(db, home, '지운 일', member);
  await asUser(db, owner, () => task(db, home, '아직 안 한 일', [member]));
  await done(db, other, '남의 집 일', outsider);
  // A preparation task of a deadline only its owner reads.
  const secret = await asUser(db, member, () => deadline(db, home, '비밀 계약', '2027-06-01', 'PRIVATE'));
  const { occurrence_id: paper } = await asUser(db, member, () => prepare(db, home, secret.deadline_id, '서류 준비', [member]));
  await finish(db, member, home, paper);
  await at(dishes, '3 hours');
  await at(trash, '1 hour');
  await at(old, '7 days 1 minute');
  await at(edge, '6 days 23 hours');
  await remove(db, member, home, gone);

  const row = (id, title, by) => ({ occurrence_id: id, title, completed_by: by });
  assert.deepEqual(await thankable(db, owner, home), [row(trash, '분리수거', guest), row(dishes, '설거지', member), row(edge, '엿새 전 일', member)]);
  assert.deepEqual(await thankable(db, owner, home, 1), [row(trash, '분리수거', guest)]);
  assert.deepEqual((await thankable(db, member, home)).map((entry) => entry.title), ['내가 한 일', '분리수거'], 'never one\'s own');
  assert.deepEqual(await thankable(db, outsider, other), []);

  await thank(db, owner, home, trash);
  assert.deepEqual((await thankable(db, owner, home)).map((entry) => entry.title), ['설거지', '엿새 전 일'], 'thanked: off the list');
  assert.deepEqual((await thankable(db, member, home)).map((entry) => entry.title), ['내가 한 일', '분리수거'], 'still there for the others');
  // Reopened and finished by someone else: that person has not been thanked, so it is back.
  await status(db, owner, home, trash, 'REOPEN');
  assert.deepEqual((await thankable(db, owner, home)).map((entry) => entry.title), ['설거지', '엿새 전 일']);
  assert.deepEqual((await thankable(db, member, home)).map((entry) => entry.title), ['내가 한 일'], 'not finished: not offered');
  await finish(db, member, home, trash);
  assert.deepEqual((await thankable(db, owner, home)).map((entry) => [entry.title, entry.completed_by])[0], ['분리수거', member]);
  // A doer who left is not listed, also when they still live in another household.
  await addMember(db, other, member, outsider);
  await removeMember(db, home, member);
  assert.deepEqual(await thankable(db, owner, home), []);
  assert.deepEqual((await thankable(db, guest, home)).map((entry) => entry.title), ['내가 한 일']);

  for (const limit of [0, 21, null]) await assert.rejects(thankable(db, owner, home, limit), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(thankable(db, owner, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(thankable(db, outsider, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(thankable(db, member, home), code('42501', 'NOT_MEMBER'), 'a member who left reads nothing');
  await assert.rejects(thankable(db, null, home), code('42501'));
});

test('the inbox shows a thanks with its sender and the task as it is now; it is read like any row and never snoozed', async (t) => {
  const { db, home } = await family(t);
  const dishes = await done(db, home, '설거지', member);
  const trash = await done(db, home, '분리수거', member);
  await thank(db, owner, home, dishes);
  await thank(db, guest, home, trash);
  const row = (subject, title, actor, more = {}) =>
    ({ kind: 'THANKS', subject_id: subject, title, source_state: null, activity_kind: null, actor_id: actor, read: false, ...more });
  assert.deepEqual(await inbox(db, member, home), [row(trash, '분리수거', guest), row(dishes, '설거지', owner)]);
  assert.deepEqual(await inbox(db, member, home, 'THANKS'), await inbox(db, member, home));
  for (const kind of ['TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY']) assert.deepEqual(await inbox(db, member, home, kind), [], kind);
  await assert.rejects(inbox(db, member, home, 'THANK'), code('22023', 'VALIDATION_ERROR'));

  const ids = await asUser(db, member, async () => (await db.query('select id, thanks_id from public.notifications order by id')).rows);
  assert.equal(ids.length, 2);
  await assert.rejects(asUser(db, member, () => db.query('select * from public.snooze_notification($1)', [ids[0].id])), code('22023', 'NOT_SNOOZABLE'));
  // Only the one thanked is told who sent it.
  const sender = (user, thanks) => asUser(db, user, async () =>
    (await db.query('select zipmori_private.thanks_sender($1) as sender', [thanks])).rows[0].sender);
  assert.equal(await sender(member, ids[0].thanks_id), owner);
  for (const user of [owner, guest, outsider]) assert.equal(await sender(user, ids[0].thanks_id), null);
  await assert.rejects(sender(null, ids[0].thanks_id), code('42501'));
  for (const user of [owner, guest, outsider]) {
    assert.deepEqual(await asUser(db, user, async () => (await db.query('select id from public.notifications')).rows), [], 'row security: the recipient only');
  }

  assert.equal(await asUser(db, member, () => rpc(db, 'select public.mark_notifications_read($1, $2) as result', [home, [ids[0].id]])), 1);
  assert.equal(await unread(db, member, home), 1);
  assert.deepEqual((await inbox(db, member, home)).map((entry) => entry.read), [false, true]);

  // The task changes after the thanks: renamed, reopened, deleted.
  await asUser(db, owner, () => rpc(db,
    `select public.update_task($1, $2, $3, (select o.version from public.task_occurrences o where o.id = $3), $4, null, $5, null, null, $6, null, true) as result`,
    [randomUUID(), home, trash, '재활용 내놓기', 'NORMAL', [member]]));
  await status(db, owner, home, dishes, 'REOPEN');
  assert.deepEqual(await inbox(db, member, home), [row(trash, '재활용 내놓기', guest), row(dishes, '설거지', owner, { read: true })],
    'the title as it is now; reopening takes nothing back');
  await remove(db, owner, home, trash);
  assert.deepEqual((await inbox(db, member, home))[0], row(trash, null, guest, { source_state: 'DELETED' }), 'a deleted task cannot be opened; the thanks stays');
  assert.equal(await unread(db, member, home), 1);

  // A task the doer can no longer read takes its thanks out of their inbox.
  const card = await asUser(db, owner, () => deadline(db, home, '가족 보험', '2027-06-01', 'SELECTED', [member]));
  const { occurrence_id: paper } = await asUser(db, owner, () => prepare(db, home, card.deadline_id, '서류 준비', [member]));
  const { occurrence_id: stamp } = await asUser(db, owner, () => prepare(db, home, card.deadline_id, '도장 챙기기', [member]));
  await finish(db, member, home, paper);
  await finish(db, member, home, stamp);
  await thank(db, owner, home, paper);
  assert.equal((await inbox(db, member, home)).length, 3);
  assert.deepEqual(await thanksOf(db, member, home, paper), [owner]);
  assert.deepEqual(await thanksOf(db, guest, home, paper), [], 'who cannot read the task is not told who thanked');
  await asUser(db, owner, () => rpc(db,
    'select public.update_deadline($1, $2, $3, 1, $4, $5, $6, null, null, null, null, $7, null, $8, $9) as result',
    [randomUUID(), home, card.deadline_id, 'CONTRACT', '가족 보험', '2027-06-01', [0], 'PRIVATE', []]));
  assert.equal((await inbox(db, member, home)).length, 2);
  assert.equal(await unread(db, member, home), 1);
  assert.deepEqual(await thanksOf(db, member, home, paper), []);
  // A thanks for a task its doer cannot read any more is kept, and they are sent nothing about it.
  const made = async () => (await db.query(`select (select count(*)::int from public.notifications where kind = 'THANKS') as rows,
    (select count(*)::int from zipmori_private.push_jobs) as pushes`)).rows[0];
  const before = await made();
  assert.deepEqual(await thank(db, owner, home, stamp), { household_id: home, occurrence_id: stamp, recipient_id: member, sent: true });
  assert.deepEqual(await made(), before);
  assert.deepEqual(await thanksOf(db, owner, home, stamp), [owner]);
});

test('each round of a repeating task is thanked on its own; a deleted round takes its thanks out of sight', async (t) => {
  const { db, home } = await family(t);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  const { occurrence_id: first } = await asUser(db, owner, () => task(db, home, '화분 물주기', [member], today));
  await asUser(db, owner, () => rpc(db, 'select public.set_task_repeat($1, $2, $3, 1, $4, 1, null, null, null, 0) as result',
    [randomUUID(), home, first, 'DAILY']));
  const rounds = (await db.query(`select o.id from public.task_occurrences o
    where o.task_id = (select task_id from public.task_occurrences where id = $1) and o.deleted_at is null
    order by o.due_date, o.id limit 3`, [first])).rows.map((row) => row.id);
  assert.equal(rounds.length, 3);
  assert.equal(rounds[0], first);
  const [, second, third] = rounds;
  await finish(db, member, home, first);
  await finish(db, member, home, second);
  const offered = async (user) => (await thankable(db, user, home)).map((entry) => entry.occurrence_id);
  assert.deepEqual(await offered(owner), [second, first]);
  await thank(db, owner, home, first);
  assert.deepEqual(await offered(owner), [second], 'the other round is still to be thanked');
  assert.deepEqual([await thanksOf(db, guest, home, first), await thanksOf(db, guest, home, second)], [[owner], []]);
  await assert.rejects(thank(db, owner, home, third), code('PT409', 'NOT_DONE'));

  // One round deleted while the series goes on: its thanks is out of sight and its inbox row cannot be opened.
  await remove(db, owner, home, first);
  assert.deepEqual(await thanksOf(db, guest, home, first), []);
  await assert.rejects(thank(db, guest, home, first), code('PT404', 'NOT_FOUND'));
  assert.deepEqual((await inbox(db, member, home)).map((row) => [row.subject_id, row.title, row.source_state, row.actor_id]),
    [[first, null, 'DELETED', owner]]);
  assert.deepEqual(await offered(guest), [second]);
  await remove(db, owner, home, second);
  assert.deepEqual(await offered(guest), [], 'a deleted round is not offered');
  assert.deepEqual((await db.query(`select t.deleted_at is null as live from public.tasks t
    join public.task_occurrences o on o.task_id = t.id where o.id = $1`, [first])).rows, [{ live: true }], 'the series itself goes on');
});

test('the push of a thanks names its sender and the task, keeps a sensitive title out, and follows push settings', async (t) => {
  const { db, home } = await family(t);
  await device(db, member, 'ExponentPushToken[m]');
  await device(db, guest, 'ExponentPushToken[g]');
  const dishes = await done(db, home, '설거지', member);
  await thank(db, owner, home, dishes);
  const [{ job_id: first, lease_id: lease, ...push }] = await claimPush(db, later(1));
  assert.deepEqual(push, { kind: 'THANKS', subject_id: dishes, title: '설거지', sensitive: false, due_on: null, days_before: null, due_time: null,
    activity_kind: null, actor_name: '엄마', tokens: ['ExponentPushToken[m]'] });
  const job = { job_id: first, lease_id: lease, attempt: 1, notification_id: 7, household_id: home, ...push };
  assert.deepEqual(composePush(job), { title: '고마워요', body: '엄마님이 고마워요를 보냈어요: 설거지' });
  assert.deepEqual(pushData(job), { notificationId: '7', householdId: home, kind: 'THANKS', subjectId: dishes });
  assert.deepEqual(composePush({ ...job, actor_name: ' ' }), { title: '고마워요', body: '가족이 고마워요를 보냈어요: 설거지' });
  assert.deepEqual(composePush({ ...job, title: null }), { title: '고마워요', body: '엄마님이 고마워요를 보냈어요.' });
  assert.deepEqual(composePush({ ...job, sensitive: true }), { title: '고마워요', body: '엄마님이 고마워요를 보냈어요.' },
    'a title that reaches the worker by mistake still stays out');
  assert.deepEqual(await claimPush(db, later(1)), [], 'leased: not handed out twice');
  await sent(db, [job], later(1));

  // D-12: the preparation task of a deadline not everyone reads.
  const card = await asUser(db, owner, () => deadline(db, home, '가족 보험', '2027-06-01', 'SELECTED', [member]));
  const { occurrence_id: paper } = await asUser(db, owner, () => prepare(db, home, card.deadline_id, '서류 준비', [member]));
  await finish(db, member, home, paper);
  await assert.rejects(thank(db, guest, home, paper), code('PT404', 'NOT_FOUND'), 'who cannot read the task cannot thank for it');
  await thank(db, owner, home, paper);
  const [hidden] = await claimPush(db, later(1));
  assert.deepEqual([hidden.kind, hidden.subject_id, hidden.title, hidden.sensitive, hidden.actor_name], ['THANKS', paper, null, true, '엄마']);
  await sent(db, [hidden], later(1));

  // Push off: the inbox row is there, the push is skipped. Quiet hours: the push waits for their end.
  await settings(db, guest, { push_enabled: false });
  const trash = await done(db, home, '분리수거', guest);
  await thank(db, owner, home, trash);
  assert.equal((await inbox(db, guest, home)).length, 1);
  assert.deepEqual((await jobs(db)).at(-1), { recipient: guest, kind: 'THANKS', subject: trash, status: 'SKIPPED', reason: 'PUSH_OFF' });
  await db.query(`insert into public.notification_settings (user_id, quiet_enabled, quiet_start, quiet_end)
    select $1, true, (date_trunc('minute', clock.local) - interval '2 hours')::time, (date_trunc('minute', clock.local) + interval '2 hours')::time
    from (select (now() at time zone 'Asia/Seoul')::time::interval as local) clock`, [member]);
  const plants = await done(db, home, '화분 물주기', member);
  await thank(db, owner, home, plants);
  assert.equal((await inbox(db, member, home)).length, 3, 'the row is there at once');
  assert.deepEqual(await claimPush(db, later(1)), [], 'the push waits');
  const waited = await claimPush(db, later(180));
  assert.deepEqual(waited.map((entry) => entry.subject_id), [plants]);
  await sent(db, waited, later(180));

  // The kind has no switch: with every type turned off, a thanks still comes.
  await settings(db, member, { quiet_enabled: false, task_enabled: false, consumable_enabled: false, deadline_enabled: false, family_activity_enabled: false });
  const beds = await done(db, home, '이불 개기', member);
  await thank(db, owner, home, beds);
  assert.deepEqual((await claimPush(db, later(1))).map((entry) => entry.subject_id), [beds]);

  // A doer removed before the push is sent gets none, and reads none.
  await settings(db, guest, { push_enabled: true });
  const windows = await done(db, home, '창문 닦기', guest);
  await thank(db, owner, home, windows);
  await removeMember(db, home, guest);
  assert.deepEqual((await jobs(db)).at(-1), { recipient: guest, kind: 'THANKS', subject: windows, status: 'CANCELLED', reason: 'NO_ACCESS' });
  await assert.rejects(inbox(db, guest, home), code('42501', 'NOT_MEMBER'));
});

test('thanks go with the accounts: a deleted sender or doer takes the thanks, its inbox row and its push; a closed household takes its own', async (t) => {
  const { db, home, other } = await family(t);
  const dishes = await done(db, home, '설거지', member);
  const trash = await done(db, home, '분리수거', guest);
  await thank(db, owner, home, dishes);
  await thank(db, guest, home, dishes);
  await thank(db, member, home, trash);
  const counts = async (household) => (await db.query(`select
      (select count(*)::int from zipmori_private.task_thanks where household_id = $1) as thanks,
      (select count(*)::int from public.notifications where household_id = $1 and kind = 'THANKS') as rows,
      (select count(*)::int from zipmori_private.push_jobs j join public.notifications n on n.id = j.notification_id
        where n.household_id = $1) as pushes`, [household])).rows[0];
  assert.deepEqual(await counts(home), { thanks: 3, rows: 3, pushes: 3 });

  // Withdrawn (S18-D): for the 30 days it may come back everything is kept, and its thanks are not shown.
  await withdraw(db, guest);
  assert.deepEqual(await counts(home), { thanks: 3, rows: 3, pushes: 3 });
  assert.deepEqual(await thanksOf(db, member, home, dishes), [owner]);
  await assert.rejects(thank(db, owner, home, trash), code('PT409', 'DOER_GONE'));
  await asUser(db, guest, () => rpc(db, 'select public.cancel_account_deletion($1) as result', [randomUUID()]));
  assert.deepEqual(await thanksOf(db, member, home, dishes), [owner, guest], 'back: so are its thanks');
  assert.deepEqual((await inbox(db, guest, home)).map((row) => [row.kind, row.subject_id, row.actor_id]), [['THANKS', trash, member]]);

  await withdraw(db, guest);
  await purge(db, guest);
  assert.deepEqual(await counts(home), { thanks: 1, rows: 1, pushes: 1 }, 'what the account sent and what it was sent');
  assert.deepEqual(await stored(db), [{ household_id: home, occurrence_id: dishes, sender_id: owner, recipient_id: member }]);
  assert.deepEqual(await thanksOf(db, member, home, dishes), [owner]);
  assert.deepEqual((await inbox(db, member, home)).map((row) => row.actor_id), [owner]);

  // A household nobody can open again loses every thanks in it, also those of an account that stays.
  await addMember(db, other, member, outsider);
  const theirs = await done(db, other, '남의 집 설거지', outsider);
  const mine = await done(db, other, '남의 집 빨래', member);
  await thank(db, member, other, theirs);
  await thank(db, outsider, other, mine);
  assert.deepEqual(await counts(other), { thanks: 2, rows: 2, pushes: 2 });
  await removeMember(db, other, member, outsider);
  await withdraw(db, outsider);
  await purge(db, outsider);
  assert.deepEqual(await counts(other), { thanks: 0, rows: 0, pushes: 0 });
  assert.deepEqual((await db.query('select count(*)::int as count from public.households where id = $1', [other])).rows, [{ count: 0 }]);
  assert.deepEqual(await counts(home), { thanks: 1, rows: 1, pushes: 1 }, 'the family that stays keeps its own');
});

test('the commands are for signed-in members only; the replaced functions keep who may run them', async (t) => {
  // Supabase grants new functions in public to anon, authenticated and service_role by default; the test platform
  // does not, so set that up first to see the migration take it back.
  const { db, applyRest } = await setupBefore(t, migration);
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await db.exec('alter default privileges in schema zipmori_private grant all on tables to anon, authenticated, service_role');
  const flags = async (names) => (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      p.provolatile as volatility, pg_get_function_result(p.oid) as result,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'zipmori_private') and p.proname = any($1) order by 1`, [names])).rows;
  const replaced = ['notification_readable', 'wants_notification', 'notification_subject', 'notification_source_state', 'list_notifications',
    'snooze_notification', 'claim_push_jobs'];
  const before = await flags(replaced);
  assert.equal(before.length, replaced.length);
  await applyRest();
  // S23-F made list_notifications again with one more column at the end (the category of a deadline); the rest of it,
  // and its callers under the same default grants, are as they were.
  const withoutCategory = (rows) => rows.map((row) => (row.fn.startsWith('list_notifications(')
    ? { ...row, result: row.result.replace(', category text)', ')') } : row));
  const after = await flags(replaced);
  assert.match(after.find((row) => row.fn.startsWith('list_notifications(')).result, /, actor_id uuid, category text\)$/);
  assert.deepEqual(withoutCategory(after), before, 'same settings, results and grants as before');

  const own = { definer: true, config: ['search_path=""'], anon: false, signed_in: true, service: false };
  assert.deepEqual(await flags(['send_task_thanks', 'list_thankable_tasks', 'list_task_thanks', 'thanks_sender']), [
    { fn: 'list_task_thanks(uuid,uuid)', ...own, volatility: 's', result: 'TABLE(sender_id uuid, created_at timestamp with time zone)' },
    { fn: 'list_thankable_tasks(uuid,integer)', ...own, volatility: 's',
      result: 'TABLE(occurrence_id uuid, title text, completed_by uuid, completed_at timestamp with time zone)' },
    { fn: 'send_task_thanks(uuid,uuid,uuid)', ...own, volatility: 'v', result: 'jsonb' },
    { fn: 'zipmori_private.thanks_sender(bigint)', ...own, volatility: 's', result: 'uuid' },
  ]);
  const [{ secured, policies }] = (await db.query(`select c.relrowsecurity as secured,
    (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c where c.oid = 'zipmori_private.task_thanks'::regclass`)).rows;
  assert.deepEqual({ secured, policies }, { secured: true, policies: 0 });
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const [{ any }] = (await db.query("select has_table_privilege($1, 'zipmori_private.task_thanks', 'SELECT,INSERT,UPDATE,DELETE') as any", [role])).rows;
    assert.equal(any, false, role);
  }
  await asUser(db, owner, () => assert.rejects(db.query('select * from zipmori_private.task_thanks'), code('42501')));
});

test('inbox rows made before the migration are kept as they are, and a row has one source by its kind', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '먼저 있던 가족'));
  await db.query('insert into public.notification_settings (user_id, family_activity_enabled) values ($1, true)', [owner]);
  await addMember(db, home, member);
  const { rows: [{ due }] } = await db.query('select (zipmori_private.household_today($1) + 2)::text as due', [home]);
  const { occurrence_id: chore } = await asUser(db, owner, () => task(db, home, '모레 할 일', [member], due));
  await service(db, 'select * from public.process_activity_outbox($1, 100)', [new Date().toISOString()]);
  // A task with a date and no time is reminded on its day (household time, Asia/Seoul).
  await service(db, 'select * from public.claim_due_reminders($1, 100)', [`${due}T19:00:00+09:00`]);
  const rows = async () => (await db.query(`select id, kind, recipient_id, subject_id, reminder_id is not null as reminded,
    activity_id is not null as active from public.notifications order by id`)).rows;
  const before = await rows();
  assert.deepEqual(before.map((row) => row.kind).sort(), ['FAMILY', 'TASK']);
  await applyRest();
  assert.deepEqual(await rows(), before);
  assert.deepEqual((await db.query('select count(*)::int as count from public.notifications where thanks_id is not null')).rows, [{ count: 0 }]);
  assert.deepEqual((await inbox(db, member, home)).map((row) => [row.kind, row.subject_id, row.title, row.source_state, row.actor_id]),
    [['TASK', chore, '모레 할 일', 'OPEN', null]]);
  assert.deepEqual((await inbox(db, owner, home)).map((row) => [row.kind, row.activity_kind, row.actor_id]), [['FAMILY', 'MEMBER_JOINED', member]]);

  // The source of a row is one thing: a reminder, an activity or a thanks, by its kind.
  await finish(db, member, home, chore);
  await thank(db, owner, home, chore);
  const [{ id: thanks }] = (await db.query('select id from zipmori_private.task_thanks')).rows;
  const [{ reminder_id: reminder }] = (await db.query("select reminder_id from public.notifications where kind = 'TASK'")).rows;
  const insert = (kind, fields, recipient = owner) => db.query(
    `insert into public.notifications (household_id, recipient_id, kind, ${Object.keys(fields).join(', ')})
     values ($1, $2, $3, ${Object.keys(fields).map((_, index) => `$${index + 4}`).join(', ')})`, [home, recipient, kind, ...Object.values(fields)]);
  await assert.rejects(insert('THANKS', { subject_id: chore }), code('23514'), 'a thanks row without its thanks');
  await assert.rejects(insert('THANKS', { thanks_id: thanks }), code('23514'), 'a thanks row without its task');
  await assert.rejects(insert('THANKS', { subject_id: chore, thanks_id: thanks, reminder_id: reminder }), code('23514'));
  await assert.rejects(insert('TASK', { subject_id: chore, thanks_id: thanks, reminder_id: reminder }), code('23514'), 'a reminder is not a thanks');
  await assert.rejects(insert('TASK', { subject_id: chore, thanks_id: thanks }), code('23514'));
  await assert.rejects(insert('THANK', { subject_id: chore, thanks_id: thanks }), code('23514'), 'an unknown kind');
  await assert.rejects(insert('THANKS', { subject_id: chore, thanks_id: thanks }, member), code('23505'), 'one row per thanks and recipient');
  await assert.rejects(db.query('insert into zipmori_private.task_thanks (household_id, occurrence_id, sender_id, recipient_id) values ($1, $2, $3, $3)',
    [home, chore, owner]), code('23514'), 'nobody thanks themselves');
  await assert.rejects(db.query('insert into zipmori_private.task_thanks (household_id, occurrence_id, sender_id, recipient_id) values ($1, $2, $3, $4)',
    [home, chore, owner, member]), code('23505'));
});
