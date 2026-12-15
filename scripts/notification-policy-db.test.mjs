// S17-D: the notification read policies read the caller's id once per statement, and nobody reads different rows.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const migration = '20261216000100_notification_policy_initplan.sql';
const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
const kst = (day, time = '09:00') => `${day}T${time}:00+09:00`;

async function service(db, sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const task = (db, home, title, assignees, due) =>
  rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, null, $6, null, true) as result',
    [randomUUID(), home, title, 'NORMAL', due, assignees]);
const deadline = (db, home, title, expires, members) =>
  rpc(db, 'select public.create_deadline($1, $2, $3, $4, $5, null, null, null, null, $6, null, $7, $8) as result',
    [randomUUID(), home, 'CONTRACT', title, expires, [0], 'SELECTED', members]);
const narrow = (db, home, id, title, expires) =>
  rpc(db, 'select public.update_deadline($1, $2, $3, $4, $5, $6, $7, null, null, null, null, $8, null, $9, $10) as result',
    [randomUUID(), home, id, 1, 'CONTRACT', title, expires, [0], 'PRIVATE', []]);
const prepare = (db, home, id, title, assignees, due) =>
  rpc(db, 'select public.create_deadline_task($1, $2, $3, $4, null, $5, $6, null, $7, true) as result',
    [randomUUID(), home, id, title, 'NORMAL', due, assignees]);

// What each person reads through the two policies, with nothing but the table and their JWT.
const people = { owner, member, guest, outsider };
const reads = async (db) => {
  const result = {};
  for (const [name, user] of Object.entries(people)) {
    result[name] = await asUser(db, user, async () => ({
      notifications: (await db.query('select id from public.notifications order by id')).rows.map((row) => Number(row.id)),
      settings: (await db.query('select user_id from public.notification_settings')).rows.map((row) => row.user_id),
    }));
  }
  return result;
};
const plan = (db, user, sql) => asUser(db, user, async () =>
  (await db.query(`explain (costs off) ${sql}`)).rows.map((row) => row['QUERY PLAN']).join('\n'));

// Each auth.*() or current_setting() call in a policy that is not wrapped in its own SELECT, as the lint counts them.
const bareCalls = (expression) => (expression ?? '').match(/(?<!SELECT )(auth\.(uid|jwt|role|email)|current_setting)\(/g)?.length ?? 0;

test('S17-D: every policy in public and storage reads the caller once per statement, as the Advisor asks', async (t) => {
  const db = await setup(t);
  const { rows } = await db.query(`select schemaname || '.' || tablename || '.' || policyname as policy, qual, with_check,
      cmd, permissive, roles::text[] as roles
    from pg_policies where schemaname in ('public', 'storage') order by 1`);
  assert.ok(rows.length >= 30, 'the policies are all there to look at');
  assert.deepEqual(rows.filter((row) => bareCalls(row.qual) + bareCalls(row.with_check) > 0).map((row) => row.policy), []);
  // Each table keeps its one policy: SELECT for signed-in people, the same conditions.
  const read = (table) => rows.filter((row) => row.policy.startsWith(`public.${table}.`))
    .map(({ policy, qual, with_check, cmd, permissive, roles }) => ({ policy, qual, with_check, cmd, permissive, roles }));
  const select = { with_check: null, cmd: 'SELECT', permissive: 'PERMISSIVE', roles: ['authenticated'] };
  assert.deepEqual(read('notification_settings'), [{ ...select,
    policy: 'public.notification_settings.read_own_notification_settings', qual: '(user_id = ( SELECT auth.uid() AS uid))' }]);
  assert.deepEqual(read('notifications'), [{ ...select, policy: 'public.notifications.read_own_notifications',
    qual: '((recipient_id = ( SELECT auth.uid() AS uid)) AND ((snoozed_until IS NULL) OR (snoozed_until <= now())) '
      + 'AND zipmori_private.notification_visible(household_id, kind, subject_id))' }]);
  // The lint's own unit: one bare call is found, a wrapped one is not.
  assert.equal(bareCalls('(user_id = auth.uid())'), 1);
  assert.equal(bareCalls("(current_setting('x'::text) = ( SELECT auth.uid() AS uid))"), 1);
  assert.equal(bareCalls('(user_id = ( SELECT auth.uid() AS uid))'), 0);
});

test('S17-D: the same rows for everyone before and after, with the caller read in an init plan', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '정책 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query('select zipmori_private.household_today($1)::text as today', [home]);
  const due = addDays(today, 2);
  // Reminders: member alone, member with guest, guest through a selected deadline, outsider at their own home.
  await asUser(db, owner, async () => {
    await task(db, home, '설거지', [member], due);
    await task(db, home, '빨래', [member, guest], due);
  });
  const card = await asUser(db, member, () => deadline(db, home, '건강 검진', addDays(today, 20), [guest]));
  await asUser(db, member, () => prepare(db, home, card.deadline_id, '검진 예약', [guest], due));
  await asUser(db, outsider, () => task(db, other, '화분', [outsider], due));
  await service(db, 'select 1 from public.claim_due_reminders($1, 100)', [kst(due)]);
  for (const [user, quiet] of [[member, true], [guest, false]]) {
    await db.query('insert into public.notification_settings (user_id, quiet_enabled) values ($1, $2)', [user, quiet]);
  }

  const before = await reads(db);
  assert.equal(before.member.notifications.length, 2);
  assert.equal(before.guest.notifications.length, 2);
  assert.equal(before.outsider.notifications.length, 1);
  assert.deepEqual(before.owner, { notifications: [], settings: [] });
  assert.deepEqual([before.member.settings, before.guest.settings], [[member], [guest]]);
  // A snoozed row and a narrowed deadline hide rows from their own reader; the other conditions still hold.
  const [first] = before.member.notifications;
  await asUser(db, member, () => db.query('select public.snooze_notification($1, null)', [first]));
  await asUser(db, member, () => narrow(db, home, card.deadline_id, '건강 검진', addDays(today, 20)));
  const hidden = await reads(db);
  assert.deepEqual(hidden.member.notifications, before.member.notifications.slice(1));
  assert.equal(hidden.guest.notifications.length, 1);
  assert.doesNotMatch(await plan(db, member, 'select * from public.notifications'), /InitPlan/, 'before: no init plan');

  await applyRest();
  assert.deepEqual(await reads(db), hidden, 'nobody reads a different row');
  await asUser(db, null, () => assert.rejects(db.query('select 1 from public.notifications'), { code: '42501' }));
  for (const sql of ['select * from public.notifications', 'select * from public.notification_settings']) {
    const text = await plan(db, member, sql);
    assert.match(text, /InitPlan 1/, sql);
    // The caller's id comes from the init plan only; no scan or filter line reads the JWT setting itself.
    assert.deepEqual(text.split('\n').filter((line) => /Cond|Filter/.test(line) && /current_setting/.test(line)), [], sql);
  }
});
