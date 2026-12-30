// S24-N: food that is thrown away is remembered by its name and the household's day, and the family looks back on it. What
// is eaten, or was a mistake, leaves nothing. An app from before says nothing of it and works as it did.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const migration = '20261230000400_fridge_waste.sql';
const setToday = (db, today) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${today}'; $$;`);
const put = (db, user, home, title) => asUser(db, user, async () =>
  (await rpc(db, 'select public.add_fridge_item($1, $2, $3, $4, null, null) as result', [randomUUID(), home, title, 'FRIDGE'])).id);
/** As the app sends it; without `thrown` as an app from before does. */
const finish = (db, user, home, id, { buyAgain = false, thrown, request = randomUUID() } = {}) => asUser(db, user, () => (thrown === undefined
  ? rpc(db, 'select public.finish_fridge_item(p_request_id => $1, p_household_id => $2, p_item_id => $3, p_buy_again => $4) as result', [request, home, id, buyAgain])
  : rpc(db, 'select public.finish_fridge_item(p_request_id => $1, p_household_id => $2, p_item_id => $3, p_buy_again => $4, p_thrown_away => $5) as result', [request, home, id, buyAgain, thrown])));
const throwAway = async (db, user, home, title) => finish(db, user, home, await put(db, user, home, title), { thrown: true });
const waste = (db, user, home, from, to) => asUser(db, user, async () =>
  (await db.query('select public.get_fridge_waste($1, $2::date, $3::date) as waste', [home, from, to])).rows[0].waste);
const forget = (db, user, home, id, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.remove_fridge_waste($1, $2, $3) as result', [request, home, id]));
const said = ({ items }) => items.map((item) => [item.title, item.thrown_on]);
const kept = async (db) => (await db.query('select household_id, title, thrown_on::text from zipmori_private.fridge_waste order by thrown_on, title')).rows
  .map((row) => [row.household_id, row.title, row.thrown_on]);
const fridge = (db, user, home) => asUser(db, user, async () => (await db.query('select public.get_fridge($1) as f', [home])).rows[0].f.items.map((item) => item.title));
const toBuy = (db, user, home) => asUser(db, user, async () => (await db.query('select public.get_shopping_list($1) as l', [home])).rows[0].l.items.map((item) => item.title));
const invalid = code('22023', 'VALIDATION_ERROR');
const forbidden = code('42501', 'FORBIDDEN');
const conflict = code('PT409', 'CONFLICT');

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '냉장고 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await setToday(db, '2027-01-04');
  return { db, home, other };
}

test('only what was thrown away is remembered, by its name and the day of the household', async (t) => {
  const { db, home, other } = await family(t);
  const [spinach, milk, tofu, wrong] = [await put(db, owner, home, '시금치 한 단'), await put(db, owner, home, '우유'), await put(db, owner, home, '두부'), await put(db, owner, home, '잘못 적은 것')];
  const request = randomUUID();
  const answer = await finish(db, member, home, spinach, { thrown: true, request });
  assert.deepEqual(answer, { household_id: home, id: spinach, finished: true, shopping: null });
  await finish(db, owner, home, milk, { thrown: false });
  await finish(db, owner, home, wrong);
  // Thrown away and wanted again: on the shopping list and remembered.
  assert.equal((await finish(db, owner, home, tofu, { thrown: true, buyAgain: true })).shopping, 'ADDED');
  assert.deepEqual(await fridge(db, owner, home), []);
  assert.deepEqual(await toBuy(db, owner, home), ['두부']);
  await throwAway(db, outsider, other, '남의 우유');
  assert.deepEqual(await kept(db), [[home, '두부', '2027-01-04'], [home, '시금치 한 단', '2027-01-04'], [other, '남의 우유', '2027-01-04']].sort((a, b) => (a[1] < b[1] ? -1 : 1)));
  assert.deepEqual(said(await waste(db, member, home, '2027-01-01', '2027-01-31')), [['두부', '2027-01-04'], ['시금치 한 단', '2027-01-04']]);
  // Sent again it is remembered once; thrown away or not is part of the request.
  assert.deepEqual(await finish(db, member, home, spinach, { thrown: true, request }), answer);
  assert.equal((await kept(db)).length, 3);
  for (const change of [{ thrown: false }, {}, { thrown: true, buyAgain: true }]) await assert.rejects(finish(db, member, home, spinach, { ...change, request }), conflict);
  await assert.rejects(finish(db, owner, home, tofu, { thrown: null }), invalid);
  await assert.rejects(finish(db, owner, home, tofu, { thrown: true }), code('PT404', 'NOT_FOUND'));
  assert.equal((await kept(db)).length, 3);
  // Without room on the shopping list nothing happens: it stays in the fridge and is not remembered.
  await db.query(`insert into zipmori_private.shopping_items (household_id, title) select $1, '물건 ' || n from generate_series(1, 99) n`, [home]);
  const last = await put(db, owner, home, '당근');
  await assert.rejects(finish(db, owner, home, last, { thrown: true, buyAgain: true }), code('PT409', 'LIST_FULL'));
  assert.deepEqual([await fridge(db, owner, home), (await kept(db)).length], [['당근'], 3]);
});

test('a family looks back on up to two months at a time, the latest first', async (t) => {
  const { db, home } = await family(t);
  for (const [day, titles] of [['2026-11-30', ['무']], ['2026-12-01', ['우유', '두부']], ['2026-12-31', ['시금치']], ['2027-01-01', ['우유']]]) {
    await setToday(db, day);
    for (const title of titles) await throwAway(db, owner, home, title);
  }
  assert.deepEqual(said(await waste(db, member, home, '2026-12-01', '2026-12-31')), [['시금치', '2026-12-31'], ['두부', '2026-12-01'], ['우유', '2026-12-01']]);
  assert.deepEqual(said(await waste(db, member, home, '2027-01-01', '2027-01-01')), [['우유', '2027-01-01']]);
  assert.deepEqual(await waste(db, member, home, '2026-10-01', '2026-10-31'), { items: [] });
  // December and January are the longest two months: 62 days.
  assert.equal((await waste(db, member, home, '2026-12-01', '2027-01-31')).items.length, 4);
  for (const [from, to] of [['2026-12-01', '2027-02-01'], ['2026-12-02', '2026-12-01'], [null, '2026-12-01'], ['2026-12-01', null]]) await assert.rejects(waste(db, owner, home, from, to), invalid, `${from} ${to}`);
  // Two of one name and day: the ids tell the order.
  await setToday(db, '2027-01-02');
  for (let index = 0; index < 6; index += 1) await throwAway(db, owner, home, '달걀');
  const ids = (await waste(db, owner, home, '2027-01-02', '2027-01-02')).items.map((item) => item.id);
  assert.deepEqual([ids.length, ids], [6, [...ids].sort()]);
  assert.deepEqual(Object.keys((await waste(db, owner, home, '2027-01-01', '2027-01-01')).items[0]).sort(), ['id', 'thrown_on', 'title']);
});

test('names are kept for this month and the twelve before it', async (t) => {
  const { db, home, other } = await family(t);
  for (const [day, title, household, user] of [['2026-01-31', '너무 옛것', home, owner], ['2026-02-01', '일 년 전 것', home, owner], ['2026-01-31', '남의 옛것', other, outsider]]) {
    await setToday(db, day);
    await throwAway(db, user, household, title);
  }
  await setToday(db, '2027-02-28');
  // What is only eaten leaves them as they are.
  await finish(db, owner, home, await put(db, owner, home, '우유'));
  assert.equal((await kept(db)).length, 3);
  await throwAway(db, owner, home, '오늘 것');
  assert.deepEqual((await kept(db)).map(([, title]) => title).sort(), ['남의 옛것', '오늘 것', '일 년 전 것']);
});

test('one remembered by mistake is taken off; only the active members of the household read and change it', async (t) => {
  const { db, home, other } = await family(t);
  await throwAway(db, owner, home, '우유');
  await throwAway(db, owner, home, '두부');
  await throwAway(db, outsider, other, '남의 것');
  const month = ['2027-01-01', '2027-01-31'];
  const [tofu, milk] = (await waste(db, owner, home, ...month)).items;
  const [theirs] = (await waste(db, outsider, other, ...month)).items;
  const request = randomUUID();
  const gone = await forget(db, member, home, milk.id, request);
  assert.deepEqual(gone, { household_id: home, id: milk.id, removed: true });
  assert.deepEqual(await forget(db, member, home, milk.id, request), gone);
  await assert.rejects(forget(db, member, home, tofu.id, request), conflict);
  await assert.rejects(forget(db, member, home, milk.id), code('PT404', 'NOT_FOUND'));
  await assert.rejects(forget(db, owner, home, theirs.id), code('PT404', 'NOT_FOUND'));
  for (const [household, id] of [[null, tofu.id], [home, null]]) await assert.rejects(forget(db, owner, household, id), invalid);
  await assert.rejects(waste(db, owner, null, ...month), invalid);
  assert.deepEqual(said(await waste(db, owner, home, ...month)), [['두부', '2027-01-04']]);
  // The same id sent for another household is another request.
  await addMember(db, other, member, outsider);
  await assert.rejects(forget(db, member, other, milk.id, request), conflict);

  await assert.rejects(waste(db, outsider, home, ...month), code('42501', 'NOT_MEMBER'));
  await assert.rejects(forget(db, outsider, home, tofu.id), forbidden);
  await assert.rejects(finish(db, outsider, home, randomUUID(), { thrown: true }), forbidden);
  await db.query('update public.household_memberships set removed_at = now() where household_id = $1 and user_id = $2', [home, member]);
  await assert.rejects(waste(db, member, home, ...month), code('42501', 'NOT_MEMBER'));
  await assert.rejects(forget(db, member, home, tofu.id), forbidden);
  // They go with the household, also with its row.
  await db.query('select zipmori_private.purge_household($1)', [home]);
  assert.deepEqual(await kept(db), [[other, '남의 것', '2027-01-04']]);
  assert.deepEqual((await db.query(`select c.confdeltype as rule from pg_constraint c where c.conrelid = 'zipmori_private.fridge_waste'::regclass and c.contype = 'f'`)).rows, [{ rule: 'c' }]);
  const insert = (title) => db.query(`insert into zipmori_private.fridge_waste (household_id, title, thrown_on) values ($1, $2, '2027-01-04')`, [other, title]);
  for (const title of ['', ' 우유', '가'.repeat(61), '우유\n두부']) await assert.rejects(insert(title), code('23514'), JSON.stringify(title));
});

test('an app from before works as it did, also for a request sent before; the commands are for signed-in members only', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await db.exec('alter default privileges in schema zipmori_private grant all on tables to anon, authenticated, service_role');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '냉장고 가족'));
  await addMember(db, home, guest);
  const [milk, tofu] = [await put(db, owner, home, '우유'), await put(db, owner, home, '두부')];
  const request = randomUUID();
  const before = await finish(db, owner, home, milk, { buyAgain: true, request });
  await applyRest();
  assert.deepEqual(await fridge(db, owner, home), ['두부']);
  assert.deepEqual(await finish(db, owner, home, milk, { buyAgain: true, request }), before);
  await finish(db, guest, home, tofu);
  assert.deepEqual([await fridge(db, owner, home), await kept(db), await toBuy(db, owner, home)], [[], [], ['우유']]);

  const flags = (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config, p.provolatile as volatility,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p where p.proname in ('finish_fridge_item', 'remove_fridge_waste', 'get_fridge_waste') order by 1`)).rows;
  const command = { definer: true, config: ['search_path=""'], volatility: 'v', anon: false, signed_in: true, service: false };
  assert.deepEqual(flags, [{ fn: 'finish_fridge_item(uuid,uuid,uuid,boolean,boolean)', ...command }, { fn: 'get_fridge_waste(uuid,date,date)', ...command, volatility: 's' },
    { fn: 'remove_fridge_waste(uuid,uuid,uuid)', ...command }]);
  const [{ secured, policies }] = (await db.query(`select c.relrowsecurity as secured, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c where c.oid = 'zipmori_private.fridge_waste'::regclass`)).rows;
  assert.deepEqual({ secured, policies }, { secured: true, policies: 0 });
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const [{ any }] = (await db.query("select has_table_privilege($1, 'zipmori_private.fridge_waste', 'SELECT,INSERT,UPDATE,DELETE') as any", [role])).rows;
    assert.equal(any, false, role);
  }
});
