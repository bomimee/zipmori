// S24-B-B: a notice about the fridge three days before a use-by date and on the day itself. Once a household's day
// reaches 09:00 on its own clock, each member who wants it gets one inbox row of the kind FRIDGE and one push for
// what is due that day, and one for what is due in three days. What shares a date shares a notice; each day is
// looked at once, and a day the worker missed is not made up.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setupBefore } from './db-harness.mjs';
import { composePush, pushData, runNotificationWorker } from '../supabase/functions/notification-worker/worker.mts';

const migration = '20261228000300_fridge_alerts.sql';
const today = '2027-01-04';
const day = (offset) => {
  const at = new Date(`${today}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + offset);
  return at.toISOString().slice(0, 10);
};
const kst = (offset, time = '09:00:00') => `${day(offset)}T${time}+09:00`;
const local = (column) => `to_char(${column} at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')`;
const token = (user) => `ExponentPushToken[${user}]`;

// As the worker's key: no one is signed in (the harness leaves the last person's id behind).
async function service(db, sql, params = []) {
  await db.exec('set role service_role');
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
// The worker's step, as the worker runs it, and the push queue it feeds.
const queue = (db, at, limit = 100) => service(db, `select household_id, looked_on::text as looked_on, outcome, recipients
  from public.queue_fridge_alerts($1, $2)`, [at, limit]);
const claim = async (db, at) => (await service(db, 'select * from public.claim_push_jobs($1, 100, 120) order by job_id', [at]));
const device = (db, user) => db.query("insert into zipmori_private.push_tokens (token, user_id, platform) values ($1, $2, 'ios')",
  [token(user), user]);
const leave = (db, home, user) => asUser(db, owner, () =>
  rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, user]));
// Food past RLS as the database owner, the later one put in later.
let minutes = 0;
const put = async (db, home, title, useBy, place = 'FRIDGE') => (await db.query(`insert into zipmori_private.fridge_items
    (household_id, title, place, use_by, created_at) values ($1, $2, $3, $4, timestamptz '2027-01-01T00:00:00Z' + make_interval(mins => $5)) returning id`,
[home, title, place, useBy, (minutes += 1)])).rows[0].id;
const eat = (db, id) => db.query('delete from zipmori_private.fridge_items where id = $1', [id]);
const redate = (db, id, useBy) => db.query('update zipmori_private.fridge_items set use_by = $2 where id = $1', [id, useBy]);
const settings = ['push_enabled', 'task_enabled', 'consumable_enabled', 'deadline_enabled', 'family_activity_enabled', 'quiet_enabled',
  'quiet_start', 'quiet_end', 'news_enabled'];
const save = (db, user, change) => asUser(db, user, async () => {
  const next = { ...(await db.query('select * from public.get_notification_settings()')).rows[0], ...change };
  await db.query('select * from public.save_notification_settings($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [next.version, ...settings.map((key) => next[key])]);
});

// The notices made so far, read past RLS, each with its push job.
const made = async (db) => (await db.query(`select n.household_id as home, n.recipient_id as recipient, n.due_on::text as due, n.days_before as days,
    n.subject_id, n.reminder_id, n.activity_id, n.thanks_id, ${local('n.created_at')} as at, j.status, j.reason, ${local('j.send_after')} as send_after
  from public.notifications n left join zipmori_private.push_jobs j on j.notification_id = n.id
  where n.kind = 'FRIDGE' order by n.id`)).rows;
const brief = async (db) => (await made(db)).map((row) => [row.recipient, row.due, row.days]);
const days = async (db, names) => Object.fromEntries((await db.query(`select household_id, looked_on::text as on, ${local('looked_at')} as at
  from zipmori_private.fridge_days`)).rows.map((row) => [names[row.household_id], [row.on, row.at]]));
const looked = (rows, names) => {
  assert.equal(new Set(rows.map((row) => row.household_id)).size, rows.length, 'each household once');
  return Object.fromEntries(rows.map((row) => [names[row.household_id], [row.looked_on, row.outcome, row.recipients]]));
};
const listed = (db, user, home, kind = 'FRIDGE') => asUser(db, user, async () => (await db.query(`select id, kind, subject_id, due_on::text as due_on,
    days_before, read_at is not null as read, snoozed, title, source_state, due_time, activity_kind, actor_id, category
  from public.list_notifications($1, $2)`, [home, kind])).rows);

// The worker's database client over PGlite. A function the database does not have is answered as PostgREST does.
function serviceClient(db, { fail } = {}) {
  const scalar = new Set(['start_notification_run', 'finish_notification_run', 'fill_all_task_occurrences', 'finish_push_job', 'record_push_receipts']);
  const json = new Set(['p_tickets', 'p_stats', 'p_receipts']);
  return {
    async rpc(name, args = {}) {
      if (fail === name) return { data: null, error: { message: 'database unavailable' } };
      const keys = Object.keys(args);
      const list = keys.map((key, index) => `${key} => $${index + 1}${json.has(key) ? '::jsonb' : ''}`).join(', ');
      const params = keys.map((key) => (json.has(key) && args[key] !== null ? JSON.stringify(args[key]) : args[key]));
      try {
        const rows = await service(db, scalar.has(name) ? `select public.${name}(${list}) as result` : `select * from public.${name}(${list})`, params);
        return { data: scalar.has(name) ? rows[0].result : rows, error: null };
      } catch (error) {
        return { data: null, error: error.code === '42883'
          ? { code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache` }
          : { message: error.message } };
      }
    },
  };
}
function fakeExpo() {
  const sent = [];
  let next = 0;
  return {
    sent,
    async send(messages) {
      sent.push(...messages);
      return messages.map(() => ({ status: 'ok', id: `ticket-${(next += 1)}` }));
    },
    async receipts(ids) {
      return Object.fromEntries(ids.map((id) => [id, { status: 'ok' }]));
    },
  };
}
const run = (db, at, { expo = fakeExpo(), fail, ...options } = {}) => runNotificationWorker(serviceClient(db, { fail }), expo, { now: () => new Date(at), ...options });

async function family(t, options) {
  const { db, applyRest } = await setupBefore(t, null, options);
  await applyRest();
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '우리 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  for (const user of [owner, outsider, member, guest]) await device(db, user);
  return { db, home, other, names: { [home]: 'home', [other]: 'other' } };
}

test('at 09:00 the family hears once of what is due that day and of what is due in three days', async (t) => {
  const { db, home, names } = await family(t);
  for (const [title, useBy] of [['우유', day(0)], ['두부', day(0)], ['김치', day(3)], ['지난 것', day(-1)], ['내일', day(1)], ['모레', day(2)],
    ['나흘 뒤', day(4)], ['날짜 없음', null]]) await put(db, home, title, useBy);
  // The guest turned expiry notices off and the member turned pushes off; one more member left before.
  await save(db, guest, { deadline_enabled: false });
  await save(db, member, { push_enabled: false });
  const leaving = randomUUID();
  await db.query('insert into auth.users (id) values ($1)', [leaving]);
  await addMember(db, home, leaving);
  await leave(db, home, leaving);

  assert.deepEqual(await queue(db, kst(0, '08:59:59.999')), []);
  assert.deepEqual([await made(db), await days(db, names)], [[], {}]);
  assert.deepEqual(looked(await queue(db, kst(0)), names), {
    home: [today, 'SENT', [owner, member, owner, member]], other: [today, 'EMPTY', []],
  });
  const row = (recipient, due, left, more = {}) => ({ home, recipient, due, days: left, subject_id: null, reminder_id: null, activity_id: null,
    thanks_id: null, at: `${today} 09:00`, status: 'PENDING', reason: null, send_after: `${today} 09:00`, ...more });
  const off = { status: 'SKIPPED', reason: 'PUSH_OFF' };
  // What is due today first; the two that share a date share a notice.
  assert.deepEqual(await made(db), [row(owner, day(0), 0), row(member, day(0), 0, off), row(owner, day(3), 3), row(member, day(3), 3, off)]);
  assert.deepEqual(await days(db, names), { home: [today, `${today} 09:00`], other: [today, `${today} 09:00`] });
  // Looked at once: nothing more that day, also of what is put in or given another date after 09:00.
  await put(db, home, '늦게 넣은 것', day(0));
  await redate(db, await put(db, home, '날짜를 바꾼 것', null), day(3));
  for (const time of ['09:01:00', '15:00:00', '23:59:59.999']) assert.deepEqual(await queue(db, kst(0, time)), [], time);
  assert.equal((await made(db)).length, 4);
});

test('one thing is told about twice at most, three days before and on its day; a day the worker missed is not made up', async (t) => {
  const { db, home, names } = await family(t);
  for (const user of [member, guest]) await leave(db, home, user);
  await put(db, home, '우유', day(3));
  for (let offset = 0; offset <= 5; offset += 1) await queue(db, kst(offset, '10:30:00'));
  assert.deepEqual(await brief(db), [[owner, day(3), 3], [owner, day(3), 0]]);
  assert.deepEqual((await days(db, names)).home, [day(5), `${day(5)} 10:30`], 'one row for a household, its last day');
  // No worker ran on the day itself, nor three days before the other one.
  await put(db, home, '두부', day(6));
  await put(db, home, '김치', day(10));
  assert.deepEqual(looked(await queue(db, kst(8, '09:00:00')), names).home, [day(8), 'EMPTY', []]);
  assert.equal((await made(db)).length, 2);
  // A clock that went back does not look at a day again.
  assert.deepEqual(await queue(db, kst(7)), []);
  assert.deepEqual((await days(db, names)).home, [day(8), `${day(8)} 09:00`]);
});

test('the morning is each household\'s own, and a closed household is not looked at', async (t) => {
  const { db, home, other, names } = await family(t);
  await db.query("update public.households set timezone = 'America/Los_Angeles' where id = $1", [other]);
  await put(db, home, '우유', day(0));
  await put(db, other, 'milk', day(0));
  // Monday 09:00 in Seoul is Sunday 16:00 in Los Angeles, where nothing is due that day nor on Wednesday.
  assert.deepEqual(looked(await queue(db, kst(0)), names), { home: [today, 'SENT', [owner, member, guest]], other: [day(-1), 'EMPTY', []] });
  assert.deepEqual(looked(await queue(db, `${today}T08:59:00-08:00`), names), {});
  assert.deepEqual(looked(await queue(db, `${today}T09:00:00-08:00`), names).other, [today, 'SENT', [outsider]]);
  await db.query('update public.households set deleted_at = now() where id = $1', [other]);
  assert.deepEqual(Object.keys(looked(await queue(db, kst(2, '03:00:00')), names)), [], 'Tuesday 10:00 in Los Angeles');
});

test('a call takes at most as many households as asked, in the order of their ids', async (t) => {
  const { db, home, other, names } = await family(t);
  const lower = home < other ? home : other;
  await db.query('update public.households set name = name where id = $1', [lower]);
  const asStored = ['enable_seqscan = on', 'enable_indexscan = off', 'enable_indexonlyscan = off', 'enable_bitmapscan = off',
    'enable_hashjoin = off', 'enable_mergejoin = off', 'plan_cache_mode = force_custom_plan'];
  await db.exec(asStored.map((setting) => `set ${setting}`).join('; '));
  const first = await queue(db, kst(0), 1);
  await db.exec(asStored.map((setting) => `reset ${setting.split(' ')[0]}`).join('; '));
  assert.deepEqual(first.map((row) => row.household_id), [lower]);
  assert.deepEqual((await queue(db, kst(0, '09:01:00'), 1)).map((row) => names[row.household_id]), [names[lower] === 'home' ? 'other' : 'home']);
  assert.deepEqual(await queue(db, kst(0, '09:02:00'), 500), []);
  for (const [at, limit] of [[null, 1], [kst(0), null], [kst(0), 0], [kst(0), 501]]) {
    await assert.rejects(queue(db, at, limit), code('22023', 'VALIDATION_ERROR'), `${at} ${limit}`);
  }
});

test('the push says what is there when it goes; what was eaten, given another date or held back past its day is not sent', async (t) => {
  const { db, home } = await family(t);
  await leave(db, home, guest);
  const milk = await put(db, home, '우유', day(0));
  await put(db, home, '두부', day(0));
  await put(db, home, '어묵', day(0));
  const kimchi = await put(db, home, '김치', day(3));
  await save(db, member, { quiet_enabled: true, quiet_start: '08:00', quiet_end: '07:00' });
  await queue(db, kst(0));
  assert.deepEqual((await made(db)).map((row) => [row.recipient, row.days, row.send_after]), [
    [owner, 0, `${today} 09:00`], [member, 0, `${day(1)} 07:00`], [owner, 3, `${today} 09:00`], [member, 3, `${day(1)} 07:00`]]);
  // Between the notice and the push the milk was drunk and the kimchi given another date.
  await eat(db, milk);
  await redate(db, kimchi, day(9));
  const [job, ...rest] = await claim(db, kst(0));
  assert.deepEqual(rest, []);
  assert.deepEqual([job.kind, job.subject_id, job.title, job.sensitive, job.days_before, job.due_time, job.activity_kind, job.actor_name, job.tokens],
    ['FRIDGE', null, '두부 외 1개', false, 0, null, null, null, [token(owner)]]);
  assert.deepEqual(composePush(job), { title: '소비기한 알림', body: '오늘이 소비기한이에요: 두부 외 1개' });
  assert.deepEqual(composePush({ ...job, title: '김치', days_before: 3 }), { title: '소비기한 알림', body: '소비기한이 3일 남았어요: 김치' });
  assert.deepEqual(composePush({ ...job, title: null }), { title: '소비기한 알림', body: '소비기한을 확인할 음식이 있어요.' });
  assert.deepEqual(pushData(job), { notificationId: String(job.notification_id), householdId: home, kind: 'FRIDGE' });
  await service(db, "select public.finish_push_job($1, $2, 'SENT', $3::jsonb, null, '{}', $4)", [job.job_id, job.lease_id, '[]', kst(0)]);
  // The member's quiet hours end the next morning: "today" would no longer be true, and the kimchi is gone.
  assert.deepEqual(await claim(db, kst(1, '07:00:00')), []);
  assert.deepEqual((await made(db)).map((row) => [row.recipient, row.days, row.status, row.reason]), [
    [owner, 0, 'SENT', null], [member, 0, 'SKIPPED', 'STALE'], [owner, 3, 'CANCELLED', 'SOURCE_CHANGED'], [member, 3, 'CANCELLED', 'SOURCE_CHANGED']]);
  // Held within the day it still goes; a switch turned off since stops it.
  await save(db, member, { quiet_start: '08:00', quiet_end: '12:00' });
  await queue(db, kst(6));
  await save(db, owner, { deadline_enabled: false });
  assert.deepEqual((await claim(db, kst(6))).length, 0);
  assert.deepEqual((await claim(db, kst(6, '12:00:00'))).map((each) => [each.title, each.days_before, each.tokens]), [['김치', 3, [token(member)]]]);
  assert.deepEqual((await made(db)).slice(4).map((row) => [row.recipient, row.status, row.reason]), [[owner, 'SKIPPED', 'TYPE_OFF'], [member, 'SENDING', null]]);
});

test('in the inbox a notice names what is there with its date now, is filtered by its kind, and has nothing to snooze', async (t) => {
  const { db, home, other } = await family(t);
  const milk = await put(db, home, '우유', day(3));
  const tofu = await put(db, home, '두부', day(3));
  await put(db, other, '남의 것', day(3));
  await queue(db, kst(0));
  const [{ id, ...fields }, ...rest] = await listed(db, owner, home);
  assert.deepEqual(rest, []);
  assert.deepEqual(fields, { kind: 'FRIDGE', subject_id: null, due_on: day(3), days_before: 3, read: false, snoozed: false, title: '우유 외 1개',
    source_state: 'OPEN', due_time: null, activity_kind: null, actor_id: null, category: null });
  assert.deepEqual(await listed(db, owner, home, 'ALL'), [{ id, ...fields }]);
  for (const kind of ['TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS', 'NEWS']) assert.deepEqual(await listed(db, owner, home, kind), [], kind);
  await asUser(db, owner, () => assert.rejects(db.query("select * from public.list_notifications($1, 'FOOD')", [home]), code('22023', 'VALIDATION_ERROR')));
  const now = async () => { const [row] = await listed(db, owner, home); return [row.title, row.source_state]; };
  await eat(db, milk);
  assert.deepEqual(await now(), ['두부', 'OPEN']);
  await redate(db, tofu, day(4));
  assert.deepEqual(await now(), [null, 'DONE']);
  await redate(db, tofu, day(3));
  await asUser(db, owner, () => assert.rejects(db.query('select * from public.snooze_notification($1)', [id]), code('22023', 'NOT_SNOOZABLE')));
  await asUser(db, member, () => assert.rejects(db.query('select * from public.snooze_notification($1)', [id]), code('PT404', 'NOT_FOUND')));
  assert.equal((await made(db)).find((row) => row.recipient === owner).status, 'PENDING', 'its push is as it was');
  // Read like any other row, each member their own.
  assert.equal(await asUser(db, owner, async () => (await db.query('select public.mark_notifications_read($1, $2) as changed', [home, [id]])).rows[0].changed), 1);
  assert.deepEqual([(await listed(db, owner, home))[0].read, (await listed(db, member, home))[0].read], [true, false]);
  await asUser(db, outsider, () => assert.rejects(db.query("select * from public.list_notifications($1, 'FRIDGE')", [home]), code('42501', 'NOT_MEMBER')));
  // What is behind the title answers a signed-in person for their own household only.
  const title = (user, of) => asUser(db, user, async () => (await db.query('select zipmori_private.fridge_due_title($1, $2) as title', [of, day(3)])).rows[0].title);
  assert.deepEqual([await title(owner, home), await title(outsider, home), await title(outsider, other)], ['두부', null, '남의 것']);
  // A member who leaves: the push still waiting stops, and the row is no longer theirs to read.
  await leave(db, home, member);
  assert.deepEqual((await made(db)).filter((row) => row.home === home).map((row) => [row.recipient, row.status, row.reason]),
    [[owner, 'PENDING', null], [member, 'CANCELLED', 'NO_ACCESS'], [guest, 'PENDING', null]]);
  assert.deepEqual(await asUser(db, member, async () => (await db.query("select id from public.notifications where kind = 'FRIDGE'")).rows), []);
});

test('a notice is about a date and no one thing, comes once for each member, and goes with its household', async (t) => {
  const { db, home, other, names } = await family(t);
  const [{ activity }] = (await db.query('select id as activity from public.household_activity where household_id = $1 limit 1', [home])).rows;
  const insert = ({ to = guest, due = day(0), left = 0, subject = null, from = null } = {}) => db.query(`insert into public.notifications
    (household_id, recipient_id, kind, due_on, days_before, subject_id, activity_id) values ($1, $2, 'FRIDGE', $3, $4, $5, $6)`, [home, to, due, left, subject, from]);
  for (const [why, fields] of [['no date', { due: null }], ['no number of days', { left: null }], ['a day before', { left: 1 }],
    ['about a thing', { subject: randomUUID() }], ['from an activity', { from: activity }]]) await assert.rejects(insert(fields), code('23514'), why);
  await insert();
  await assert.rejects(insert(), code('23505'));
  await insert({ left: 3 });
  await insert({ due: day(3), left: 3 });
  // As a second worker that began before the first finished would find it: the guest is not told again, the others still are.
  await put(db, home, '우유', day(0));
  await put(db, other, '두부', day(0));
  assert.deepEqual(looked(await queue(db, kst(0)), names), { home: [today, 'SENT', [owner, member]], other: [today, 'SENT', [outsider]] });
  // Nobody wants it: the day is looked at all the same.
  await save(db, outsider, { deadline_enabled: false });
  await put(db, other, '김치', day(1));
  assert.deepEqual(looked(await queue(db, kst(1)), names).other, [day(1), 'EMPTY', []]);
  await db.query('select zipmori_private.purge_household($1)', [other]);
  assert.deepEqual([Object.keys(await days(db, names)), (await made(db)).filter((row) => row.home === other)], [['home'], []]);
});

test('only the worker queues the notices and nobody reads the days looked at; what is remade keeps who may run it', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration, { hostedRights: true });
  const flags = async (names) => (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      p.provolatile as volatility, pg_get_function_result(p.oid) as result, has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in, has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'zipmori_private') and p.proname = any($1) order by 1`, [names])).rows;
  const remade = ['notification_readable', 'wants_notification', 'notification_source_state', 'list_notifications', 'snooze_notification', 'claim_push_jobs'];
  const before = await flags(remade);
  assert.equal(before.length, remade.length);
  const rows = async () => (await db.query(`select (select jsonb_agg(to_jsonb(n) order by n.id) from public.notifications n) as notes,
    (select jsonb_agg(to_jsonb(j) order by j.id) from zipmori_private.push_jobs j) as jobs`)).rows[0];
  // A family that was there before: what its inbox holds stays as it is.
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '먼저 있던 가족'));
  await asUser(db, owner, () => db.query("select * from public.save_notification_settings(0, true, true, true, true, true, false, '22:00', '08:00')"));
  await addMember(db, home, member);
  await service(db, 'select * from public.process_activity_outbox($1, 100)', [new Date().toISOString()]);
  const kept = await rows();
  assert.equal(kept.notes.length, 1);
  await applyRest();
  assert.deepEqual(await rows(), kept);
  assert.deepEqual(await flags(remade), before);
  assert.deepEqual((await flags(['queue_fridge_alerts', 'fridge_due_title'])).map((row) => [row.fn.split('(')[0], row.definer, row.config, row.volatility, row.anon, row.signed_in, row.service]), [
    ['queue_fridge_alerts', true, ['search_path=""'], 'v', false, false, true], ['zipmori_private.fridge_due_title', true, ['search_path=""'], 's', false, true, false]]);
  for (const user of [owner, null]) {
    await asUser(db, user, () => assert.rejects(db.query('select * from public.queue_fridge_alerts($1, 1)', [kst(0)]), code('42501')));
  }
  assert.deepEqual((await db.query(`select c.relrowsecurity as secured, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c where c.oid = 'zipmori_private.fridge_days'::regclass`)).rows, [{ secured: true, policies: 0 }]);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    assert.equal((await db.query("select has_table_privilege($1, 'zipmori_private.fridge_days', 'SELECT,INSERT,UPDATE,DELETE') as any", [role])).rows[0].any, false, role);
  }
});

test('the worker looks at the fridges after its other work and sends the notices with the next run, counting only', async (t) => {
  const { db, home } = await family(t);
  await put(db, home, '우유', day(0));
  await put(db, home, '김치', day(3));
  const expo = fakeExpo();
  const none = { households: 0, sent: 0, empty: 0, notified: 0, unavailable: false };
  assert.deepEqual((await run(db, kst(0, '08:59:00'), { expo })).fridge, none);
  const morning = await run(db, kst(0), { expo });
  assert.deepEqual([morning.fridge, morning.pushes.claimed], [{ households: 2, sent: 1, empty: 1, notified: 6, unavailable: false }, 0]);
  const next = await run(db, kst(0, '09:01:00'), { expo });
  assert.deepEqual([next.fridge, next.pushes.sent], [none, 6]);
  assert.deepEqual(expo.sent.map((message) => [message.to, message.title, message.body]), [
    ...[owner, member, guest].map((user) => [token(user), '소비기한 알림', '오늘이 소비기한이에요: 우유']),
    ...[owner, member, guest].map((user) => [token(user), '소비기한 알림', '소비기한이 3일 남았어요: 김치'])]);
  // A failing step is logged and rethrown after the run's other work.
  await assert.rejects(run(db, kst(1), { fail: 'queue_fridge_alerts' }), /queue_fridge_alerts: database unavailable/);
  const runs = (await db.query('select stats, error, finished_at is not null as closed from zipmori_private.notification_runs order by id')).rows;
  assert.deepEqual(runs.map((each) => [each.closed, each.error, each.stats.fridge.notified]), [
    [true, null, 0], [true, null, 6], [true, null, 0], [true, 'queue_fridge_alerts: database unavailable', 0]]);
  const logged = JSON.stringify(runs);
  for (const word of ['ExponentPushToken', '우유', owner, home]) assert.ok(!logged.includes(word), `no ${word} in the log`);
  // A batch at a time, as many batches as a run may; the rest are for the next run.
  const counts = [];
  for (const time of ['09:01:00', '09:02:00', '09:03:00']) counts.push((await run(db, kst(1, time), { batchSize: 1, maxBatches: 1 })).fridge.households);
  assert.deepEqual(counts, [1, 1, 0]);
});

test('a worker deployed before migration 45 passes the fridge by on the older database and does the rest of its work', async (t) => {
  const { db } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '먼저 있던 가족'));
  await put(db, home, '우유', new Date().toISOString().slice(0, 10));
  const summary = await run(db, new Date().toISOString());
  assert.deepEqual(summary.fridge, { households: 0, sent: 0, empty: 0, notified: 0, unavailable: true });
  assert.deepEqual((await db.query("select error, finished_at is not null as closed, stats -> 'fridge' as fridge from zipmori_private.notification_runs")).rows,
    [{ error: null, closed: true, fridge: summary.fridge }]);
});
