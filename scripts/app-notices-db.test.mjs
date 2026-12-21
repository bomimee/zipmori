// S18-N: notices the operator posts for every account, each read once (migration 33). Synthetic users only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { asUser, code, guest, member, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const mine = (db, user) => asUser(db, user, () => rpc(db, 'select public.get_my_app_notices() as result'));
const read = (db, user, notice) => asUser(db, user, () => rpc(db, 'select public.read_app_notice($1) as result', [notice]));
// What the operator runs in the SQL Editor (docs/APP_NOTICE_DB.md); the times are from now.
async function post(db, { title = '약관이 바뀌어요', body = '바뀌는 내용이에요.', link = null, startsIn = '-1 minute', endsIn = null } = {}) {
  const { rows } = await db.query(
    `insert into zipmori_private.app_notices (title, body, link_url, starts_at, ends_at)
     values ($1, $2, $3, now() + $4::interval, now() + $5::interval) returning id`, [title, body, link, startsIn, endsIn]);
  return rows[0].id;
}
const ids = (notices) => notices.map((notice) => notice.id);

test('every account sees each running notice once, oldest first, until it reads it', async (t) => {
  const db = await setup(t);
  assert.deepEqual(await mine(db, owner), []);
  const later = await post(db, { title: '처리방침이 바뀌어요', body: '첫 문단\n\n둘째 문단', link: 'https://example.github.io/zipmori/privacy/', startsIn: '-1 minute' });
  const earlier = await post(db, { startsIn: '-2 days', endsIn: '30 days' });
  await post(db, { title: '아직 아님', startsIn: '1 hour' });
  await post(db, { title: '끝남', startsIn: '-3 days', endsIn: '-1 minute' });

  const notices = await mine(db, owner);
  assert.deepEqual(ids(notices), [earlier, later]);
  assert.deepEqual(Object.keys(notices[1]).sort(), ['body', 'id', 'link_url', 'starts_at', 'title']);
  assert.equal(notices[1].body, '첫 문단\n\n둘째 문단');
  assert.equal(notices[1].link_url, 'https://example.github.io/zipmori/privacy/');
  assert.equal(notices[0].link_url, null);

  const first = await read(db, owner, earlier);
  assert.equal(first.notice_id, earlier);
  assert.deepEqual(await read(db, owner, earlier), first, 'reading again keeps the first time');
  assert.deepEqual(ids(await mine(db, owner)), [later]);
  assert.deepEqual(ids(await mine(db, member)), [earlier, later], 'another account still sees both');
  assert.deepEqual(ids(await mine(db, guest)), [earlier, later], 'an account without a household too');
});

test('only a notice that has started can be read; an ended one still can', async (t) => {
  const db = await setup(t);
  const future = await post(db, { startsIn: '1 hour' });
  const ended = await post(db, { startsIn: '-2 days', endsIn: '-1 minute' });
  await assert.rejects(read(db, owner, future), code('PT404', 'NOT_FOUND'));
  await assert.rejects(read(db, owner, randomUUID()), code('PT404', 'NOT_FOUND'));
  await assert.rejects(read(db, owner, null), code('22023', 'VALIDATION_ERROR'));
  assert.equal((await read(db, owner, ended)).notice_id, ended);
  const { rows } = await db.query('select notice_id, user_id from zipmori_private.app_notice_reads');
  assert.deepEqual(rows, [{ notice_id: ended, user_id: owner }]);
});

test('signed-out callers get nothing, and no account touches the tables directly', async (t) => {
  const db = await setup(t);
  const notice = await post(db);
  await assert.rejects(asUser(db, null, () => db.query('select public.get_my_app_notices()')), code('42501'));
  await assert.rejects(asUser(db, null, () => db.query('select public.read_app_notice($1)', [notice])), code('42501'));
  for (const sql of ['select * from zipmori_private.app_notices', 'select * from zipmori_private.app_notice_reads',
    "insert into zipmori_private.app_notices (title, body) values ('가짜', '공지')"]) {
    await assert.rejects(asUser(db, owner, () => db.query(sql)), code('42501'), sql);
  }
  // Without a JWT subject the commands refuse too (a signed-in role with no user).
  await db.exec('set role authenticated');
  try {
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
    await assert.rejects(db.query('select public.get_my_app_notices()'), code('42501', 'NOT_SIGNED_IN'));
  } finally {
    await db.exec('reset role');
  }
});

test('a notice needs a title, a body, an https link and an end after its start', async (t) => {
  const db = await setup(t);
  for (const bad of [
    { title: ' ' }, { title: '가'.repeat(81) }, { title: '줄\n바꿈' }, { body: '  ' }, { body: '가'.repeat(4001) },
    { link: 'http://example.com' }, { link: 'https://exa mple.com' }, { link: 'javascript:alert(1)' },
    { startsIn: '0 minutes', endsIn: '0 minutes' }, { startsIn: '1 day', endsIn: '-1 day' },
  ]) {
    await assert.rejects(post(db, bad), code('23514'), JSON.stringify(bad));
  }
  assert.ok(await post(db, { title: '가'.repeat(80), body: '가'.repeat(4000), link: 'https://example.com/a?b=c' }));
});

test('reads go with the account and with the notice', async (t) => {
  const db = await setup(t);
  const leaving = randomUUID();
  await db.query('insert into auth.users (id) values ($1)', [leaving]);
  const kept = await post(db);
  const removed = await post(db, { title: '지울 공지' });
  for (const user of [leaving, owner]) for (const notice of [kept, removed]) await read(db, user, notice);
  await db.query('delete from auth.users where id = $1', [leaving]);
  await db.query('delete from zipmori_private.app_notices where id = $1', [removed]);
  const { rows } = await db.query('select notice_id, user_id from zipmori_private.app_notice_reads');
  assert.deepEqual(rows, [{ notice_id: kept, user_id: owner }]);
});

test('the commands are for signed-in accounts only, under Supabase default privileges', async (t) => {
  // Supabase grants new functions in public to anon, authenticated and service_role by default; the test platform
  // does not, so set that up first to see the migration take it back.
  const { db, applyRest } = await setupBefore(t, '20261221000300_app_notices.sql');
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await db.exec('alter default privileges in schema zipmori_private grant all on tables to anon, authenticated, service_role');
  await applyRest();
  const { rows } = await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p where p.proname in ('get_my_app_notices', 'read_app_notice') order by 1`);
  const pinned = ['search_path=""'];
  assert.deepEqual(rows, [
    { fn: 'get_my_app_notices()', definer: true, config: pinned, anon: false, signed_in: true, service: false },
    { fn: 'read_app_notice(uuid)', definer: true, config: pinned, anon: false, signed_in: true, service: false },
  ]);
  for (const table of ['zipmori_private.app_notices', 'zipmori_private.app_notice_reads']) {
    const [{ secured, policies }] = (await db.query(
      'select c.relrowsecurity as secured, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies from pg_class c where c.oid = $1::regclass',
      [table])).rows;
    assert.deepEqual({ secured, policies }, { secured: true, policies: 0 }, table);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const [{ any }] = (await db.query("select has_table_privilege($1, $2, 'SELECT,INSERT,UPDATE,DELETE') as any", [role, table])).rows;
      assert.equal(any, false, `${role} on ${table}`);
    }
  }
});
