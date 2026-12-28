// S23-J-B: the week's family news on the household's Sunday evening. Once that Sunday reaches 19:00 on the
// household's own clock, each member who wants it gets one inbox row of the kind NEWS, due on the week's Monday, and
// one push through the S16 queue, if anything was done together that week (S23-J-A). A week with nothing in it sends
// nothing, each week is looked at once, and a Sunday evening the worker missed is not made up on Monday.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setupBefore } from './db-harness.mjs';
import { composePush, pushData, runNotificationWorker } from '../supabase/functions/notification-worker/worker.mts';

const migration = '20261224000600_family_news_alerts.sql';
// The week from Monday 2026-12-21 to Sunday 2026-12-27, on the clock of a household in Seoul.
const kst = (day, time = '12:00:00') => `${day}T${time}+09:00`;
const monday = '2026-12-21';
const sundayEvening = kst('2026-12-27', '19:00:00');
const later = (instant, minutes) => new Date(new Date(instant).getTime() + minutes * 60_000).toISOString();
const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
// A column as it reads on the Seoul clock.
const local = (column) => `to_char(${column} at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')`;
const token = (user) => `ExponentPushToken[${user}]`;

async function service(db, sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
// The worker's step, as the worker runs it, and the push queue it feeds.
const queue = (db, at, limit = 100) => service(db, `select household_id, week_from::text as week_from, outcome, recipients
  from public.queue_family_news($1, $2)`, [at, limit]);
const claim = (db, at) => service(db, `select job_id, lease_id, attempt, household_id, kind, subject_id, title, sensitive,
    due_on::text as due_on, days_before, due_time, activity_kind, actor_name, tokens from public.claim_push_jobs($1, 100, 120)`, [at]);
// Expo took the push: its ticket is recorded as the worker records it.
const sent = (db, job, at) => service(db, "select public.finish_push_job($1, $2, 'SENT', $3::jsonb, null, '{}', $4) as result",
  [job.job_id, job.lease_id, JSON.stringify(job.tokens.map((to, index) => ({ token: to, status: 'ok', id: `ticket-${index}` }))), at]);
const device = (db, user) => db.query("insert into zipmori_private.push_tokens (token, user_id, platform) values ($1, $2, 'ios')",
  [token(user), user]);
const leave = (db, home, user) => asUser(db, owner, () =>
  rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, user]));
// Something done together: a task finished at `at` (the moment set past RLS as the database owner).
const together = async (db, user, home, at, title = '설거지') => {
  const occurrence = await asUser(db, user, async () => (await rpc(db,
    'select public.create_task($1, $2, $3, null, $4, null, null, $5, null, true) as result',
    [randomUUID(), home, title, 'NORMAL', [user]])).occurrence_id);
  await asUser(db, user, () => rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result',
    [randomUUID(), home, occurrence, 'COMPLETE']));
  await db.query('update public.task_occurrences set completed_at = $2 where id = $1', [occurrence, at]);
};

// SET-002. This app saves every value and the news switch against the version read; an app from before the switch
// saves the nine values it knows, by name, as PostgREST passes them.
const values = ['push_enabled', 'task_enabled', 'consumable_enabled', 'deadline_enabled', 'family_activity_enabled', 'quiet_enabled',
  'quiet_start', 'quiet_end'];
const settingsOf = (db, user) => asUser(db, user, async () => (await db.query('select * from public.get_notification_settings()')).rows[0]);
const save = (db, user, change) => asUser(db, user, async () => {
  const next = { ...(await db.query('select * from public.get_notification_settings()')).rows[0], ...change };
  return (await db.query('select * from public.save_notification_settings($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
    [next.version, ...values.map((key) => next[key]), next.news_enabled])).rows[0];
});
const saveNine = (db, user, change) => asUser(db, user, async () => {
  const next = { ...(await db.query('select * from public.get_notification_settings()')).rows[0], ...change };
  return (await db.query(`select * from public.save_notification_settings(p_expected_version => $1,
    ${values.map((key, index) => `p_${key} => $${index + 2}`).join(', ')})`, [next.version, ...values.map((key) => next[key])])).rows[0];
});

// The news made so far, read past RLS: each inbox row with its push job, and each week looked at.
const made = async (db) => (await db.query(`select n.household_id as home, n.recipient_id as recipient, n.due_on::text as week,
    n.subject_id, n.reminder_id, n.activity_id, n.thanks_id, n.days_before, n.read_at, ${local('n.created_at')} as at,
    j.status, j.reason, ${local('j.send_after')} as send_after, ${local('j.expires_at')} as expires
  from public.notifications n left join zipmori_private.push_jobs j on j.notification_id = n.id
  where n.kind = 'NEWS' order by n.recipient_id, n.due_on`)).rows;
const news = (home, recipient, more = {}) => ({
  home, recipient, week: monday, subject_id: null, reminder_id: null, activity_id: null, thanks_id: null, days_before: null,
  read_at: null, at: '2026-12-27 19:00', status: 'PENDING', reason: null, send_after: '2026-12-27 19:00', expires: '2026-12-28 19:00',
  ...more,
});
const weeks = async (db, names) => (await db.query(`select household_id, week_from::text as week, sent, ${local('looked_at')} as at
  from zipmori_private.family_news_weeks`)).rows.map(({ household_id: id, ...rest }) => ({ home: names[id] ?? id, ...rest }))
  .sort((a, b) => a.week.localeCompare(b.week) || a.home.localeCompare(b.home));
// What one call of the step said, by household.
const looked = (rows, names) => {
  assert.equal(new Set(rows.map((row) => row.household_id)).size, rows.length, 'each household once');
  return Object.fromEntries(rows.map(({ household_id: id, ...rest }) => [names[id] ?? id, rest]));
};
const listed = (db, user, home, kind = 'ALL', unreadOnly = false) => asUser(db, user, async () => (await db.query(`select id, kind,
    subject_id, due_on::text as due_on, days_before, read_at is not null as read, snoozed, title, source_state, due_time, activity_kind,
    actor_id, category, ${local('shown_at')} as shown from public.list_notifications($1, $2, $3)`, [home, kind, unreadOnly])).rows);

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

// `before` runs on the database as it is before this migration.
async function family(t, before = null) {
  const { db, applyRest } = await setupBefore(t, before ? migration : null);
  if (before) await before(db);
  await applyRest();
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '우리 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  for (const user of [owner, outsider, member, guest]) await device(db, user);
  return { db, home, other, names: { [home]: 'home', [other]: 'other' } };
}

test('on its Sunday at 19:00 the family hears of its week once: an inbox row and a push for each member who wants it', async (t) => {
  const { db, home, names } = await family(t);
  await together(db, owner, home, kst('2026-12-23'));
  // The guest turned the news off and the member turned pushes off; one more member left on Saturday.
  await save(db, guest, { news_enabled: false });
  await save(db, member, { push_enabled: false });
  const leaving = randomUUID();
  await db.query('insert into auth.users (id) values ($1)', [leaving]);
  await addMember(db, home, leaving);
  await leave(db, home, leaving);

  // Not before 19:00 on the household's clock.
  assert.deepEqual(await queue(db, kst('2026-12-27', '18:59:59.999')), []);
  assert.deepEqual([await made(db), await weeks(db, names)], [[], []]);
  assert.deepEqual(looked(await queue(db, sundayEvening), names), {
    home: { week_from: monday, outcome: 'SENT', recipients: [owner, member] },
    other: { week_from: monday, outcome: 'EMPTY', recipients: [] },
  });
  // The row is about the week, no one thing in it. The member's push is not sent, but the row is theirs.
  assert.deepEqual(await made(db), [news(home, owner), news(home, member, { status: 'SKIPPED', reason: 'PUSH_OFF' })]);
  assert.deepEqual(await weeks(db, names), [
    { home: 'home', week: monday, sent: true, at: '2026-12-27 19:00' },
    { home: 'other', week: monday, sent: false, at: '2026-12-27 19:00' },
  ]);
  // Looked at once: later that evening and at midnight, nothing more.
  for (const at of [later(sundayEvening, 1), kst('2026-12-27', '23:59:59.999'), kst('2026-12-28', '00:00:00')]) {
    assert.deepEqual(await queue(db, at), [], at);
  }
  assert.equal((await made(db)).length, 2);
  assert.equal((await db.query('select count(*)::int as count from zipmori_private.push_jobs')).rows[0].count, 2);
});

test('the evening lasts until midnight and is not made up on Monday; a week with nothing done together sends nothing', async (t) => {
  const { db, home, other, names } = await family(t);
  // Done the Sunday before and at the next Monday's midnight: neither is this week's, so this week is empty.
  await together(db, owner, home, kst('2026-12-20', '23:59:59.999'));
  await together(db, owner, home, kst('2026-12-28', '00:00:00'), '빨래');
  // A household that was closed is not looked at.
  await db.query('update public.households set deleted_at = now() where id = $1', [other]);
  assert.deepEqual(looked(await queue(db, kst('2026-12-27', '23:59:59.999')), names), {
    home: { week_from: monday, outcome: 'EMPTY', recipients: [] },
  });
  assert.deepEqual(await made(db), []);
  assert.equal((await db.query('select count(*)::int as count from zipmori_private.push_jobs')).rows[0].count, 0);
  // The next week had work in it, but no worker ran on its Sunday evening: Monday does not make it up.
  await together(db, owner, home, kst('2026-12-30'), '분리수거');
  for (const time of ['00:00:00', '08:00:00', '19:00:00']) assert.deepEqual(await queue(db, kst('2027-01-04', time)), [], time);
  // The Sunday after tells the week that ends then, and only that one.
  await together(db, owner, home, kst('2027-01-06'), '화분 물주기');
  assert.deepEqual(looked(await queue(db, kst('2027-01-10', '19:00:00')), names), {
    home: { week_from: '2027-01-04', outcome: 'SENT', recipients: [owner, member, guest] },
  });
  assert.deepEqual((await made(db)).map((row) => [row.recipient, row.week, row.at, row.expires]),
    [owner, member, guest].map((user) => [user, '2027-01-04', '2027-01-10 19:00', '2027-01-11 19:00']));
  assert.deepEqual(await weeks(db, names), [
    { home: 'home', week: monday, sent: false, at: '2026-12-27 23:59' },
    { home: 'home', week: '2027-01-04', sent: true, at: '2027-01-10 19:00' },
  ]);
});

test('the evening is each household\'s own: a family in Los Angeles hears at 19:00 on its Sunday, its week read on its clock', async (t) => {
  const { db, home, other, names } = await family(t);
  await db.query("update public.households set timezone = 'America/Los_Angeles' where id = $1", [other]);
  await together(db, owner, home, kst('2026-12-23'));
  // Sunday 18:00 in Los Angeles is Monday 11:00 in Seoul: in the Los Angeles week only.
  await together(db, outsider, other, '2026-12-27T18:00:00-08:00');
  // Seoul's Sunday evening is Sunday 02:00 in Los Angeles.
  assert.deepEqual(looked(await queue(db, sundayEvening), names), {
    home: { week_from: monday, outcome: 'SENT', recipients: [owner, member, guest] },
  });
  // 18:59 on Sunday in Los Angeles is 11:59 on Monday in Seoul: neither household's evening.
  assert.deepEqual(await queue(db, '2026-12-27T18:59:59.999-08:00'), []);
  assert.deepEqual(looked(await queue(db, '2026-12-27T19:00:00-08:00'), names), {
    other: { week_from: monday, outcome: 'SENT', recipients: [outsider] },
  });
  // On the Seoul clock 19:00 on Sunday in Los Angeles is 12:00 on Monday.
  assert.deepEqual((await made(db)).map((row) => [row.recipient, row.week, row.at, row.send_after, row.expires]), [
    [owner, monday, '2026-12-27 19:00', '2026-12-27 19:00', '2026-12-28 19:00'],
    [outsider, monday, '2026-12-28 12:00', '2026-12-28 12:00', '2026-12-29 12:00'],
    [member, monday, '2026-12-27 19:00', '2026-12-27 19:00', '2026-12-28 19:00'],
    [guest, monday, '2026-12-27 19:00', '2026-12-27 19:00', '2026-12-28 19:00'],
  ]);
});

test('a call takes at most as many households as asked; the rest are taken by the next call that evening', async (t) => {
  const { db, home, other, names } = await family(t);
  await together(db, owner, home, kst('2026-12-23'));
  await together(db, outsider, other, kst('2026-12-24'));
  // In the order of their ids, however the households are found: the index they are usually read by gives them by id
  // already. Read as they are stored, with the row of the lower id written again so that it lies last, the other
  // comes first unless the step puts them in order.
  const lower = home < other ? home : other;
  await db.query('update public.households set name = name where id = $1', [lower]);
  const asStored = ['enable_seqscan = on', 'enable_indexscan = off', 'enable_indexonlyscan = off', 'enable_bitmapscan = off',
    'enable_hashjoin = off', 'enable_mergejoin = off', 'plan_cache_mode = force_custom_plan'];
  await db.exec(asStored.map((setting) => `set ${setting}`).join('; '));
  assert.deepEqual((await db.query('select id from public.households')).rows.map((row) => row.id), [lower === home ? other : home, lower],
    'read as stored, the lower id comes last');
  const first = looked(await queue(db, sundayEvening, 1), names);
  await db.exec(asStored.map((setting) => `reset ${setting.split(' ')[0]}`).join('; '));
  assert.deepEqual(Object.keys(first), [names[lower]]);
  const second = looked(await queue(db, later(sundayEvening, 1), 1), names);
  assert.deepEqual(Object.keys({ ...first, ...second }).sort(), ['home', 'other']);
  assert.deepEqual(await queue(db, later(sundayEvening, 2), 1), []);
  assert.deepEqual((await made(db)).map((row) => row.recipient), [owner, outsider, member, guest]);
  // The step asks for a clock and a number it can keep to.
  for (const [at, limit] of [[null, 1], [sundayEvening, null], [sundayEvening, 0], [sundayEvening, 501]]) {
    await assert.rejects(queue(db, at, limit), code('22023', 'VALIDATION_ERROR'), `${at} ${limit}`);
  }
  assert.deepEqual(await queue(db, later(sundayEvening, 3), 500), []);
});

test('the push goes through the queue as any other: quiet hours hold it, a switch turned off since stops it, and it names nobody', async (t) => {
  const { db, home } = await family(t);
  await together(db, owner, home, kst('2026-12-23'), '엄마 생일 준비');
  // The owner keeps quiet hours from 18:00 to 08:00; the guest has no device.
  await save(db, owner, { quiet_enabled: true, quiet_start: '18:00', quiet_end: '08:00' });
  await db.query('delete from zipmori_private.push_tokens where user_id = $1', [guest]);
  await queue(db, sundayEvening);
  assert.deepEqual((await made(db)).map((row) => [row.recipient, row.status, row.send_after, row.expires]), [
    [owner, 'PENDING', '2026-12-28 08:00', '2026-12-28 19:00'],
    [member, 'PENDING', '2026-12-27 19:00', '2026-12-28 19:00'],
    [guest, 'PENDING', '2026-12-27 19:00', '2026-12-28 19:00'],
  ]);
  // At 19:00 the member's push goes: about the household's week, with no title, person or date of its own.
  const claimed = await claim(db, sundayEvening);
  assert.deepEqual(claimed.map(({ job_id: _job, lease_id: _lease, ...rest }) => rest), [{ attempt: 1, household_id: home, kind: 'NEWS', subject_id: null, title: null, sensitive: false,
    due_on: monday, days_before: null, due_time: null, activity_kind: null, actor_name: null, tokens: [token(member)] }]);
  const words = { title: '주간 가족 소식', body: '한 주 동안 가족이 함께 한 일을 모아 봤어요.' };
  assert.deepEqual(composePush(claimed[0]), words);
  assert.deepEqual(composePush({ ...claimed[0], title: '엄마 생일 준비', actor_name: '엄마', sensitive: true, days_before: 3 }), words,
    'whatever reaches the worker, the news names nothing');
  assert.deepEqual(pushData({ ...claimed[0], notification_id: 9 }), { notificationId: '9', householdId: home, kind: 'NEWS' });
  assert.equal((await sent(db, claimed[0], sundayEvening))[0].result.status, 'SENT');
  // The guest's has no device to go to; the owner turned the news off overnight, so at 08:00 it is not sent either.
  // Both rows stay in the inbox.
  await save(db, owner, { news_enabled: false });
  assert.deepEqual(await claim(db, kst('2026-12-28', '08:00:00')), []);
  assert.deepEqual((await made(db)).map((row) => [row.recipient, row.status, row.reason]), [
    [owner, 'SKIPPED', 'TYPE_OFF'], [member, 'SENT', null], [guest, 'SKIPPED', 'NO_DEVICE'],
  ]);
});

test('anything done together is news: each kind of work, a thanks, a wish come true or a sticker alone; a week of none is not', async (t) => {
  const { db, home, names } = await family(t);
  // The week itself is S23-J-A's (scripts/news-db.test.mjs checks it). Here the step is given each part of it alone.
  await db.exec(`create table public.weeks_told (household_id uuid, week_from date, week jsonb, primary key (household_id, week_from));
    create or replace function zipmori_private.family_week(household uuid, week_from date, zone text) returns jsonb
    language sql stable set search_path = '' as $$
      select w.week from public.weeks_told w where w.household_id = household and w.week_from = family_week.week_from;
    $$;`);
  const none = { tasks_done: 0, top_tasks: [], replaced: 0, renewed: 0, bought: 0, items_added: 0, thanks: 0, wishes: [], stickers: [] };
  const parts = [['tasks_done', 1], ['replaced', 1], ['renewed', 1], ['bought', 1], ['items_added', 1], ['thanks', 1], ['wishes', ['피자']],
    ['stickers', ['frame']], [null, null]];
  for (const [index, [part, value]] of parts.entries()) {
    const from = addDays('2027-01-04', 7 * index);
    const week = { ...none, from, to: addDays(from, 6), ...(part ? { [part]: value } : {}) };
    await db.query('insert into public.weeks_told values ($1, $2, $3)', [home, from, week]);
    assert.deepEqual(looked(await queue(db, kst(addDays(from, 6), '19:00:00')), names).home,
      { week_from: from, outcome: part ? 'SENT' : 'EMPTY', recipients: part ? [owner, member, guest] : [] }, part ?? 'nothing');
  }
});

test('nobody is told a week twice, a week nobody wants told is still looked at once, and a household takes it all when it goes', async (t) => {
  const { db, home, other, names } = await family(t);
  await together(db, owner, home, kst('2026-12-23'));
  await together(db, outsider, other, kst('2026-12-24'));
  // One more member, who joined last but whose id comes first: those told are listed by id.
  const first = '00000000-0000-4000-8000-000000000000';
  await db.query('insert into auth.users (id) values ($1)', [first]);
  await addMember(db, home, first);
  // The guest already has this week's row, as a second worker that read the weeks before the first finished would
  // find it: the guest is not told again, and the others still are.
  await db.query("insert into public.notifications (household_id, recipient_id, kind, due_on) values ($1, $2, 'NEWS', $3)", [home, guest, monday]);
  // In the other household nobody wants the news: the week had some, so it is sent, to no one.
  await save(db, outsider, { news_enabled: false });
  assert.deepEqual(looked(await queue(db, sundayEvening), names), {
    home: { week_from: monday, outcome: 'SENT', recipients: [first, owner, member] },
    other: { week_from: monday, outcome: 'SENT', recipients: [] },
  });
  assert.deepEqual((await made(db)).map((row) => [row.recipient, row.status]),
    [[first, 'PENDING'], [owner, 'PENDING'], [member, 'PENDING'], [guest, null]]);
  assert.deepEqual((await weeks(db, names)).map((row) => [row.home, row.sent]), [['home', true], ['other', true]]);
  assert.deepEqual(await queue(db, later(sundayEvening, 1)), []);
  // A household that is deleted takes its weeks, its news and their pushes with it.
  await db.query('select zipmori_private.purge_household($1)', [other]);
  assert.deepEqual((await weeks(db, names)).map((row) => row.home), ['home']);
  await db.query('select zipmori_private.purge_household($1)', [home]);
  assert.deepEqual([await weeks(db, names), await made(db),
    (await db.query('select count(*)::int as count from zipmori_private.push_jobs')).rows[0].count], [[], [], 0]);
});

test('in the inbox the news is a row of its own kind: filtered by it, read like any other, never snoozed, gone with a member who leaves', async (t) => {
  const { db, home } = await family(t);
  await together(db, owner, home, kst('2026-12-23'));
  await queue(db, sundayEvening);
  const [row, ...rest] = await listed(db, owner, home, 'NEWS');
  assert.deepEqual(rest, []);
  const { id, ...fields } = row;
  assert.deepEqual(fields, { kind: 'NEWS', subject_id: null, due_on: monday, days_before: null, read: false, snoozed: false, title: null,
    source_state: null, due_time: null, activity_kind: null, actor_id: null, category: null, shown: '2026-12-27 19:00' });
  assert.deepEqual(await listed(db, owner, home), [row]);
  for (const kind of ['TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS']) assert.deepEqual(await listed(db, owner, home, kind), [], kind);
  await asUser(db, owner, () => assert.rejects(db.query("select * from public.list_notifications($1, 'WEEKLY')", [home]),
    code('22023', 'VALIDATION_ERROR')));
  // Nothing to come back to.
  await asUser(db, owner, () => assert.rejects(db.query('select * from public.snooze_notification($1)', [id]), code('22023', 'NOT_SNOOZABLE')));
  // Read like any other row.
  const unread = (user) => asUser(db, user, async () => (await db.query('select public.count_unread_notifications($1) as count', [home])).rows[0].count);
  assert.equal(await unread(owner), 1);
  assert.equal(await asUser(db, owner, async () => (await db.query('select public.mark_notifications_read($1, $2) as changed',
    [home, [id]])).rows[0].changed), 1);
  assert.deepEqual([await unread(owner), (await listed(db, owner, home, 'NEWS', true)).length, (await listed(db, owner, home, 'NEWS'))[0].read],
    [0, 0, true]);
  // Each member reads only their own; another household cannot ask, and nobody snoozes someone else's.
  const own = (user) => asUser(db, user, async () => (await db.query("select recipient_id from public.notifications where kind = 'NEWS'"))
    .rows.map((each) => each.recipient_id));
  assert.deepEqual([await own(owner), await own(member), await own(outsider)], [[owner], [member], []]);
  await asUser(db, outsider, () => assert.rejects(db.query("select * from public.list_notifications($1, 'NEWS')", [home]),
    code('42501', 'NOT_MEMBER')));
  await asUser(db, member, () => assert.rejects(db.query('select * from public.snooze_notification($1)', [id]), code('PT404', 'NOT_FOUND')));
  // A member who leaves: the push still waiting stops, and the row is no longer theirs to read.
  await leave(db, home, member);
  assert.deepEqual((await made(db)).map((each) => [each.recipient, each.status, each.reason]),
    [[owner, 'PENDING', null], [member, 'CANCELLED', 'NO_ACCESS'], [guest, 'PENDING', null]]);
  assert.deepEqual(await own(member), []);
});

test('the switch is on unless turned off; an app that does not know it leaves it as it is; it is checked as every value is', async (t) => {
  const { db } = await family(t);
  const first = await settingsOf(db, member);
  assert.deepEqual(Object.keys(first), [...values, 'version', 'news_enabled']);
  assert.deepEqual(first, { push_enabled: true, task_enabled: true, consumable_enabled: true, deadline_enabled: true,
    family_activity_enabled: false, quiet_enabled: false, quiet_start: '22:00:00', quiet_end: '08:00:00', version: 0, news_enabled: true });
  const off = await save(db, member, { news_enabled: false });
  assert.deepEqual([off.version, off.news_enabled, off.task_enabled], [1, false, true]);
  // The nine values of an older app change what they change and keep the switch off.
  const older = await saveNine(db, member, { task_enabled: false });
  assert.deepEqual([older.version, older.task_enabled, older.news_enabled], [2, false, false]);
  assert.deepEqual(await settingsOf(db, member), { ...first, task_enabled: false, version: 2, news_enabled: false });
  const on = await save(db, member, { news_enabled: true });
  assert.deepEqual([on.version, on.news_enabled, on.task_enabled], [3, true, false]);
  // Someone who never saved, saving through the nine values, has it on.
  const fresh = await saveNine(db, guest, { quiet_enabled: true });
  assert.deepEqual([fresh.version, fresh.quiet_enabled, fresh.news_enabled], [1, true, true]);
  assert.deepEqual((await db.query('select user_id, news_enabled, version from public.notification_settings order by user_id')).rows, [
    { user_id: member, news_enabled: true, version: 3 }, { user_id: guest, news_enabled: true, version: 1 },
  ]);
  // Checked as every other value, against the version read.
  await assert.rejects(save(db, member, { news_enabled: null }), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(save(db, member, { version: 2 }), code('PT409', 'SETTINGS_CHANGED'));
  await assert.rejects(save(db, member, { version: 4 }), code('PT409', 'SETTINGS_CHANGED'), 'a version not saved yet');
  await assert.rejects(saveNine(db, member, { version: 2 }), code('PT409', 'SETTINGS_CHANGED'));
  await assert.rejects(save(db, member, { quiet_start: '09:00', quiet_end: '09:00' }), code('22023', 'QUIET_WINDOW'));
  assert.equal((await settingsOf(db, member)).version, 3, 'nothing refused was kept');
  await asUser(db, null, async () => {
    await assert.rejects(db.query('select * from public.get_notification_settings()'), code('42501'));
    await assert.rejects(db.query('select * from public.save_notification_settings(0, true, true, true, true, false, false, $1, $2, true)',
      ['22:00', '08:00']), code('42501'));
  });
  // Signed in, but with no account named: turned away as not signed in, through each of the three.
  await db.exec('set role authenticated');
  try {
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
    await assert.rejects(db.query('select * from public.get_notification_settings()'), code('42501', 'NOT_SIGNED_IN'));
    for (const sql of ['select * from public.save_notification_settings(0, true, true, true, true, false, false, $1, $2, true)',
      'select * from public.save_notification_settings(0, true, true, true, true, false, false, $1, $2)']) {
      await assert.rejects(db.query(sql, ['22:00', '08:00']), code('42501', 'NOT_SIGNED_IN'), sql);
    }
  } finally {
    await db.exec('reset role');
  }
});

test('a news row is about no one thing, falls on a Monday and comes once a week; each week of a household is looked at once', async (t) => {
  const { db, home } = await family(t);
  const [{ activity }] = (await db.query('select id as activity from public.household_activity where household_id = $1 limit 1', [home])).rows;
  const put = ({ to = owner, week = monday, subject = null, days = null, from = null } = {}) => db.query(`insert into public.notifications
    (household_id, recipient_id, kind, due_on, subject_id, days_before, activity_id) values ($1, $2, 'NEWS', $3, $4, $5, $6)`,
  [home, to, week, subject, days, from]);
  await put();
  await assert.rejects(put(), code('23505'), 'once a week for each member');
  await put({ to: member });
  await put({ week: '2026-12-28' });
  for (const [why, fields] of [['a Tuesday', { week: '2026-12-29' }], ['no week', { week: null }], ['about a thing', { subject: randomUUID() }],
    ['a day before', { days: 0 }], ['from an activity', { from: activity }]]) {
    await assert.rejects(put(fields), code('23514'), why);
  }
  // The rules as written, the earlier kinds' with them.
  assert.deepEqual((await db.query(`select conname as name, pg_get_constraintdef(oid) as definition from pg_constraint
    where conrelid = 'public.notifications'::regclass and conname in ('notifications_kind_check', 'notifications_source') order by conname`)).rows, [
    { name: 'notifications_kind_check',
      definition: "CHECK ((kind = ANY (ARRAY['TASK'::text, 'CONSUMABLE'::text, 'DEADLINE'::text, 'FAMILY'::text, 'THANKS'::text, 'NEWS'::text, 'FRIDGE'::text])))" },
    { name: 'notifications_source', definition: "CHECK ((((kind = 'FAMILY'::text) = (activity_id IS NOT NULL)) AND ((kind = 'THANKS'::text) = "
      + "(thanks_id IS NOT NULL)) AND ((kind = ANY (ARRAY['FAMILY'::text, 'THANKS'::text, 'FRIDGE'::text, 'NEWS'::text])) = (reminder_id IS NULL)) "
      + "AND ((kind = ANY (ARRAY['FAMILY'::text, 'FRIDGE'::text, 'NEWS'::text])) = (subject_id IS NULL)) AND ((kind <> 'NEWS'::text) OR ((due_on IS "
      + "NOT NULL) AND (EXTRACT(isodow FROM due_on) = (1)::numeric) AND (days_before IS NULL))) AND ((kind <> 'FRIDGE'::text) OR ((due_on IS NOT NULL) "
      + "AND (days_before IS NOT NULL) AND (days_before = ANY (ARRAY[0, 3]))))))" },
  ]);
  assert.deepEqual((await db.query(`select indexdef from pg_indexes
    where schemaname = 'public' and tablename = 'notifications' and indexname = 'notifications_one_news_a_week'`)).rows,
  [{ indexdef: "CREATE UNIQUE INDEX notifications_one_news_a_week ON public.notifications USING btree (household_id, recipient_id, due_on) WHERE (kind = 'NEWS'::text)" }]);
  // The weeks looked at say nothing about anyone.
  const mark = (week) => db.query('insert into zipmori_private.family_news_weeks (household_id, week_from, sent, looked_at) values ($1, $2, false, now())',
    [home, week]);
  await mark(monday);
  await assert.rejects(mark(monday), code('23505'));
  await assert.rejects(mark('2026-12-27'), code('23514'), 'a week is named by its Monday');
  assert.deepEqual((await db.query(`select attname as name, format_type(atttypid, atttypmod) as type, attnotnull as required
    from pg_attribute where attrelid = 'zipmori_private.family_news_weeks'::regclass and attnum > 0 and not attisdropped order by attnum`)).rows, [
    { name: 'household_id', type: 'uuid', required: true }, { name: 'week_from', type: 'date', required: true },
    { name: 'sent', type: 'boolean', required: true }, { name: 'looked_at', type: 'timestamp with time zone', required: true },
  ]);
  assert.deepEqual((await db.query(`select conname as name, replace(pg_get_constraintdef(oid), 'public.', '') as definition from pg_constraint
    where conrelid = 'zipmori_private.family_news_weeks'::regclass order by conname`)).rows, [
    { name: 'family_news_weeks_household_id_fkey', definition: 'FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE' },
    { name: 'family_news_weeks_pkey', definition: 'PRIMARY KEY (household_id, week_from)' },
    { name: 'family_news_weeks_week_from_check', definition: 'CHECK ((EXTRACT(isodow FROM week_from) = (1)::numeric))' },
  ]);
  // The switch is on or off, and on unless turned off.
  assert.deepEqual((await db.query(`select data_type as type, is_nullable as nullable, column_default as standard from information_schema.columns
    where table_schema = 'public' and table_name = 'notification_settings' and column_name = 'news_enabled'`)).rows,
  [{ type: 'boolean', nullable: 'NO', standard: 'true' }]);
});

test('only the worker queues the news, nobody reads the weeks looked at, and the commands remade keep who may run them', async (t) => {
  // Supabase grants new functions and tables to anon, authenticated and service_role by default; the test platform
  // does not, so that is set up first to see the migration take it back.
  const { db, applyRest } = await setupBefore(t, migration);
  await db.exec([
    'alter default privileges in schema public grant execute on functions to anon, authenticated, service_role',
    'alter default privileges in schema zipmori_private grant all on tables to anon, authenticated, service_role',
    'alter default privileges in schema zipmori_private grant execute on functions to anon, authenticated, service_role',
  ].join('; '));
  const flags = async (names) => (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      p.provolatile as volatility, pg_get_function_result(p.oid) as result,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'zipmori_private') and p.proname = any($1) order by 1`, [names])).rows;
  const replaced = ['notification_readable', 'wants_notification', 'list_notifications', 'snooze_notification'];
  const settings = ['get_notification_settings', 'save_notification_settings'];
  const before = await flags([...replaced, ...settings]);
  assert.equal(before.length, replaced.length + settings.length);
  await applyRest();
  // The settings answer with the switch last; the save of nine values stays beside the save of ten.
  const nine = 'save_notification_settings(integer,boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone)';
  const tenArgs = nine.replace(/\)$/, ',boolean)');
  const withSwitch = (row) => (settings.some((name) => row.fn.startsWith(`${name}(`))
    ? { ...row, result: row.result.replace(', version integer)', ', version integer, news_enabled boolean)') } : row);
  const after = await flags([...replaced, ...settings]);
  assert.deepEqual(after.filter((row) => row.fn !== tenArgs), before.map(withSwitch), 'same settings, results and grants as before');
  assert.deepEqual(after.find((row) => row.fn === tenArgs), { ...withSwitch(before.find((row) => row.fn === nine)), fn: tenArgs },
    'the save of ten values is made and granted as the save of nine was');
  assert.deepEqual(await flags(['queue_family_news']), [{ fn: 'queue_family_news(timestamp with time zone,integer)', definer: true,
    config: ['search_path=""'], volatility: 'v', result: 'TABLE(household_id uuid, week_from date, outcome text, recipients uuid[])',
    anon: false, signed_in: false, service: true }]);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '우리 가족'));
  for (const user of [owner, null]) {
    await asUser(db, user, () => assert.rejects(db.query('select * from public.queue_family_news($1, 1)', [sundayEvening]), code('42501')));
  }
  const [{ secured, policies }] = (await db.query(`select c.relrowsecurity as secured,
    (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c where c.oid = 'zipmori_private.family_news_weeks'::regclass`)).rows;
  assert.deepEqual({ secured, policies }, { secured: true, policies: 0 });
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const [{ any }] = (await db.query("select has_table_privilege($1, 'zipmori_private.family_news_weeks', 'SELECT,INSERT,UPDATE,DELETE') as any",
      [role])).rows;
    assert.equal(any, false, role);
  }
  await service(db, 'select * from public.queue_family_news($1, 1)', [sundayEvening]);
  await asUser(db, owner, () => assert.rejects(db.query('select * from zipmori_private.family_news_weeks where household_id = $1', [home]),
    code('42501')));
});

test('what was kept before stays as it was: saved settings have the switch on and inbox rows are untouched', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '먼저 있던 가족'));
  // Saved through the nine values the app knew before, family activity on; then the member joins.
  await asUser(db, owner, () => db.query("select * from public.save_notification_settings(0, true, false, true, true, true, true, '23:00', '07:00')"));
  await addMember(db, home, member);
  await service(db, 'select * from public.process_activity_outbox($1, 100)', [new Date().toISOString()]);
  const kept = async () => (await db.query(`select
    (select jsonb_agg(to_jsonb(s) - 'news_enabled' order by s.user_id) from public.notification_settings s) as settings,
    (select jsonb_agg(to_jsonb(n) order by n.id) from public.notifications n) as rows,
    (select jsonb_agg(to_jsonb(j) order by j.id) from zipmori_private.push_jobs j) as jobs`)).rows[0];
  const before = await kept();
  assert.deepEqual(before.rows.map((row) => [row.kind, row.recipient_id]), [['FAMILY', owner]]);
  await applyRest();
  assert.deepEqual(await kept(), before);
  assert.deepEqual(await settingsOf(db, owner), { push_enabled: true, task_enabled: false, consumable_enabled: true, deadline_enabled: true,
    family_activity_enabled: true, quiet_enabled: true, quiet_start: '23:00:00', quiet_end: '07:00:00', version: 1, news_enabled: true });
  assert.deepEqual((await listed(db, owner, home)).map((row) => [row.kind, row.activity_kind, row.actor_id]), [['FAMILY', 'MEMBER_JOINED', member]]);
});

test('the worker queues the news on Sunday evening after its other work and sends it with the next run, counting only', async (t) => {
  const { db, home } = await family(t);
  await together(db, owner, home, kst('2026-12-23'), '엄마 생일 준비');
  const expo = fakeExpo();
  const run = (client, instant, push = expo) => runNotificationWorker(client, push, { now: () => new Date(instant) });
  const none = { households: 0, sent: 0, empty: 0, notified: 0, unavailable: false };
  assert.deepEqual((await run(serviceClient(db), kst('2026-12-26', '19:00:00'))).news, none, 'not on Saturday');
  const sunday = await run(serviceClient(db), sundayEvening);
  assert.deepEqual(sunday.news, { households: 2, sent: 1, empty: 1, notified: 3, unavailable: false });
  assert.deepEqual([sunday.pushes.claimed, expo.sent.length], [0, 0], 'the news is queued after the run has sent its pushes');
  const next = await run(serviceClient(db), later(sundayEvening, 1));
  assert.deepEqual(next.news, none);
  assert.deepEqual(next.pushes, { claimed: 3, sent: 3, retried: 0, failed: 0, lease_lost: 0, tokens_disabled: 0 });
  assert.deepEqual(expo.sent.map((message) => [message.to, message.title, message.body, message.data]), [owner, member, guest].map((user) => [
    token(user), '주간 가족 소식', '한 주 동안 가족이 함께 한 일을 모아 봤어요.',
    { notificationId: expo.sent.find((message) => message.to === token(user)).data.notificationId, householdId: home, kind: 'NEWS' },
  ]));
  // A failing step is logged and rethrown as the others are, after the run's other work is done.
  await together(db, owner, home, kst('2027-01-01'), '빨래');
  await run(serviceClient(db), kst('2027-01-03', '19:00:00'));
  const failing = fakeExpo();
  await assert.rejects(run(serviceClient(db, { fail: 'queue_family_news' }), kst('2027-01-03', '19:01:00'), failing),
    /queue_family_news: database unavailable/);
  assert.equal(failing.sent.length, 3, 'the pushes of the run went out before the step failed');
  const runs = (await db.query('select stats, error, finished_at is not null as closed from zipmori_private.notification_runs order by id')).rows;
  assert.deepEqual(runs.map((each) => [each.closed, each.error, each.stats.news.households, each.stats.news.notified]), [
    [true, null, 0, 0], [true, null, 2, 3], [true, null, 0, 0], [true, null, 2, 3],
    [true, 'queue_family_news: database unavailable', 0, 0],
  ]);
  const logged = JSON.stringify(runs);
  for (const word of ['ExponentPushToken', '엄마', owner, member, home]) assert.ok(!logged.includes(word), `no ${word} in the log`);
});

test('the worker looks at the households a batch at a time, as many batches as a run may, and leaves the rest to the next run', async (t) => {
  const { db, home } = await family(t);
  const third = randomUUID();
  await db.query('insert into auth.users (id) values ($1)', [third]);
  const { household_id: far } = await asUser(db, third, () => createHousehold(db, '먼 가족'));
  await together(db, owner, home, kst('2026-12-23'));
  await together(db, third, far, kst('2026-12-24'));
  // One household a call and two calls a run: two of the three on the first run, the last on the next, then none.
  const runs = [];
  for (const minutes of [0, 1, 2]) {
    runs.push((await runNotificationWorker(serviceClient(db), fakeExpo(),
      { now: () => new Date(later(sundayEvening, minutes)), batchSize: 1, maxBatches: 2 })).news);
  }
  assert.deepEqual(runs.map((news) => news.households), [2, 1, 0]);
  // Two weeks with news (three members at home, one far away) and one without, whichever run took them.
  const total = (key) => runs.reduce((sum, news) => sum + news[key], 0);
  assert.deepEqual([total('sent'), total('empty'), total('notified')], [2, 1, 4]);
});

test('a worker deployed before migration 41 passes the news by on the older database and does the rest of its work', async (t) => {
  const { db } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '먼저 있던 가족'));
  await db.query('insert into public.notification_settings (user_id, family_activity_enabled) values ($1, true)', [owner]);
  await device(db, owner);
  await addMember(db, home, member);
  const expo = fakeExpo();
  const summary = await runNotificationWorker(serviceClient(db), expo, { now: () => new Date() });
  assert.deepEqual(summary.news, { households: 0, sent: 0, empty: 0, notified: 0, unavailable: true });
  assert.deepEqual([summary.activity.notified, summary.pushes.sent, expo.sent.map((message) => message.title)], [1, 1, ['가족 활동']]);
  assert.deepEqual((await db.query('select error, finished_at is not null as closed, stats -> \'news\' as news from zipmori_private.notification_runs')).rows,
    [{ error: null, closed: true, news: summary.news }]);
});
