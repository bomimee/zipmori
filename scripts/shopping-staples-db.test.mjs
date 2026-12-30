// S24-M: what the household often buys is kept apart from what it has to buy now, and the chosen names are written on the
// shopping list in one step. A name that already waits there is passed over without stopping the rest.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const migration = '20261230000300_shopping_staples.sql';
const staples = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_shopping_staples($1) as staples', [home])).rows[0].staples);
const keep = (db, user, home, title, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.add_shopping_staple($1, $2, $3) as result', [request, home, title]));
const forget = (db, user, home, id, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.remove_shopping_staple($1, $2, $3) as result', [request, home, id]));
const write = (db, user, home, titles, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.add_shopping_items($1, $2, $3::text[]) as result', [request, home, titles]));
const list = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_shopping_list($1) as list', [home])).rows[0].list);
const line = (command) => (db, user, home, value) => asUser(db, user, () =>
  rpc(db, `select public.${command}($1, $2, $3) as result`, [randomUUID(), home, value]));
const [add, buy] = [line('add_shopping_item'), line('buy_shopping_item')];

// The rows as they are kept, read past RLS as the database owner.
const kept = async (db) => (await db.query('select household_id, title from zipmori_private.shopping_staples order by created_at, id')).rows;
const waiting = async (db, home) => (await list(db, owner, home)).items.map((item) => [item.title, item.created_by]);
const invalid = code('22023', 'VALIDATION_ERROR');
const forbidden = code('42501', 'FORBIDDEN');

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '장 보는 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  return { db, home, other };
}

test('any member keeps a name once, and takes it off; a household has its own', async (t) => {
  const { db, home, other } = await family(t);
  assert.deepEqual(await staples(db, guest, home), { items: [] });
  const milk = await keep(db, owner, home, ' \t우유\n ');
  assert.deepEqual(milk, { household_id: home, id: milk.id, title: '우유' });
  const tissue = await keep(db, member, home, '휴지 30롤');
  const cheese = await keep(db, guest, home, 'Cheese');
  assert.deepEqual(await staples(db, member, home), { items: [{ id: milk.id, title: '우유' }, { id: tissue.id, title: '휴지 30롤' }, { id: cheese.id, title: 'Cheese' }] });
  for (const title of ['우유', ' 우유 ', 'cheese', 'CHEESE']) await assert.rejects(keep(db, member, home, title), code('PT409', 'ALREADY_SAVED'), title);
  for (const title of [null, '', ' \n ', '가'.repeat(61), '우유\n두부', '우\u0007유']) await assert.rejects(keep(db, owner, home, title), invalid, JSON.stringify(title));
  assert.equal((await keep(db, owner, home, '🧀'.repeat(60))).title, '🧀'.repeat(60));
  // The same name is another family's own.
  const theirs = await keep(db, outsider, other, '우유');
  await assert.rejects(forget(db, owner, home, theirs.id), code('PT404', 'NOT_FOUND'));
  assert.deepEqual(await forget(db, guest, home, milk.id), { household_id: home, id: milk.id, removed: true });
  await assert.rejects(forget(db, owner, home, milk.id), code('PT404', 'NOT_FOUND'));
  assert.deepEqual((await staples(db, owner, home)).items.map((item) => item.title), ['휴지 30롤', 'Cheese', '🧀'.repeat(60)]);
  assert.deepEqual(await staples(db, outsider, other), { items: [{ id: theirs.id, title: '우유' }] });
  // Kept at the same moment, the ids tell the order.
  await db.query("update zipmori_private.shopping_staples set created_at = '2027-01-01'");
  const ordered = (await staples(db, owner, home)).items.map((item) => item.id);
  assert.deepEqual(ordered, [...ordered].sort());
  // Past the commands too a row is a name, one of each.
  const insert = (household, title) => db.query('insert into zipmori_private.shopping_staples (household_id, title) values ($1, $2)', [household, title]);
  for (const title of ['', ' 우유', '우유 ', '가'.repeat(61), '우유\n두부']) await assert.rejects(insert(home, title), code('23514'), JSON.stringify(title));
  await assert.rejects(insert(home, 'CHEESE'), code('23505'));
  // Kept apart from what is to buy: nothing of it is on the list, and what is written there stays when a name is taken off.
  assert.deepEqual(await waiting(db, home), []);
  await write(db, owner, home, ['Cheese']);
  await forget(db, owner, home, cheese.id);
  assert.deepEqual(await waiting(db, home), [['Cheese', owner]]);
});

test('the household keeps a hundred names', async (t) => {
  const { db, home, other } = await family(t);
  await db.query(`insert into zipmori_private.shopping_staples (household_id, title) select $1, '물건 ' || n from generate_series(1, 99) n`, [home]);
  const last = await keep(db, owner, home, '백 번째');
  await assert.rejects(keep(db, owner, home, '백한 번째'), code('PT409', 'STAPLES_FULL'));
  // What is there already is said to be, also when there is no room.
  await assert.rejects(keep(db, owner, home, '물건 7'), code('PT409', 'ALREADY_SAVED'));
  await keep(db, outsider, other, '백한 번째');
  await forget(db, owner, home, last.id);
  await keep(db, owner, home, '백한 번째');
});

test('the chosen names are written on the list at once, in the order sent; what already waits is passed over', async (t) => {
  const { db, home, other } = await family(t);
  const milk = await add(db, member, home, '우유');
  const eggs = await add(db, member, home, '달걀');
  await buy(db, member, home, eggs.id);
  await write(db, outsider, other, ['두부']);
  const request = randomUUID();
  // Eggs were bought, so they are needed again; the same name twice is one line.
  const answer = await write(db, guest, home, ['두부', ' 우유 ', '달걀', 'Cheese', 'cheese'], request);
  const [tofu, , again, cheese] = answer.items.map((item) => item.id);
  assert.deepEqual(answer, { household_id: home, items: [{ id: tofu, title: '두부', outcome: 'ADDED' }, { id: milk.id, title: '우유', outcome: 'LISTED' },
    { id: again, title: '달걀', outcome: 'ADDED' }, { id: cheese, title: 'Cheese', outcome: 'ADDED' }, { id: cheese, title: 'cheese', outcome: 'LISTED' }] });
  assert.equal(new Set([tofu, milk.id, again, cheese, eggs.id]).size, 5);
  const now = await list(db, owner, home);
  assert.deepEqual(now.items.map((item) => [item.id, item.title, item.created_by]), [[milk.id, '우유', member], [tofu, '두부', guest], [again, '달걀', guest], [cheese, 'Cheese', guest]]);
  assert.deepEqual(now.bought.map((item) => item.id), [eggs.id]);
  assert.deepEqual((await list(db, outsider, other)).items.map((item) => item.title), ['두부']);
  // It can be bought as any other line, right away.
  await buy(db, owner, home, tofu);

  // Sent again it answers the same and writes nothing more, also for one who is in both families; with anything changed it is refused.
  assert.deepEqual(await write(db, guest, home, ['두부', ' 우유 ', '달걀', 'Cheese', 'cheese'], request), answer);
  await addMember(db, other, guest, outsider);
  for (const [household, titles] of [[other, ['두부', ' 우유 ', '달걀', 'Cheese', 'cheese']], [home, ['두부']], [home, ['우유', '두부', '달걀', 'Cheese', 'cheese']]]) {
    await assert.rejects(write(db, guest, household, titles, request), code('PT409', 'CONFLICT'));
  }
  assert.equal((await list(db, owner, home)).items.length, 3);
  // More than a few stay in the order they were chosen in.
  const many = Array.from({ length: 40 }, (_, index) => `물건 ${(index * 7) % 40}`);
  await write(db, owner, home, many);
  assert.deepEqual((await waiting(db, home)).slice(3).map(([title]) => title), many);
});

test('one wrong name, or no room for all of them, and nothing is written', async (t) => {
  const { db, home } = await family(t);
  for (const titles of [null, [], ['우유', ''], ['우유', null], ['우유', '가'.repeat(61)], ['우유\n두부'], Array.from({ length: 101 }, (_, index) => `물건 ${index}`)]) {
    await assert.rejects(write(db, owner, home, titles), invalid, JSON.stringify(titles)?.slice(0, 60));
  }
  assert.deepEqual(await waiting(db, home), []);
  await write(db, owner, home, Array.from({ length: 98 }, (_, index) => `물건 ${index}`));
  await assert.rejects(write(db, owner, home, ['우유', '두부', '달걀']), code('PT409', 'LIST_FULL'));
  assert.equal((await waiting(db, home)).length, 98);
  // What already waits takes no room.
  await write(db, owner, home, ['물건 3', '우유', '물건 4', '두부', '물건 5']);
  assert.equal((await waiting(db, home)).length, 100);
  assert.equal((await write(db, owner, home, Array.from({ length: 98 }, (_, index) => `물건 ${index}`).concat('우유', '두부'))).items.every((item) => item.outcome === 'LISTED'), true);
  // What was bought long ago is dropped as the list is used.
  const old = randomUUID();
  await db.query(`insert into zipmori_private.shopping_items (id, household_id, title, created_at, bought_at) values ($1, $2, '옛것', now() - interval '40 days', now() - interval '31 days')`, [old, home]);
  await write(db, owner, home, ['우유']);
  assert.equal((await db.query('select count(*)::int as n from zipmori_private.shopping_items where id = $1', [old])).rows[0].n, 0);
});

test('only the active members of the household read and change it, and a request is one request', async (t) => {
  const { db, home, other } = await family(t);
  const milk = await keep(db, owner, home, '우유');
  await assert.rejects(staples(db, outsider, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(staples(db, owner, null), invalid);
  await assert.rejects(keep(db, outsider, home, '두부'), forbidden);
  await assert.rejects(forget(db, outsider, home, milk.id), forbidden);
  await assert.rejects(write(db, outsider, home, ['우유']), forbidden);
  for (const work of [() => keep(db, owner, null, '두부'), () => forget(db, owner, null, milk.id), () => forget(db, owner, home, null), () => write(db, owner, null, ['우유'])]) await assert.rejects(work(), invalid);
  await db.query('update public.household_memberships set removed_at = now() where household_id = $1 and user_id = $2', [home, guest]);
  await assert.rejects(staples(db, guest, home), code('42501', 'NOT_MEMBER'));
  for (const work of [() => keep(db, guest, home, '두부'), () => forget(db, guest, home, milk.id), () => write(db, guest, home, ['우유'])]) await assert.rejects(work(), forbidden);

  await addMember(db, other, owner, outsider);
  const [keeping, forgetting] = [randomUUID(), randomUUID()];
  const conflict = code('PT409', 'CONFLICT');
  const tofu = await keep(db, owner, home, '두부', keeping);
  for (const [household, title] of [[other, '두부'], [home, '두부 '], [home, '두유']]) await assert.rejects(keep(db, owner, household, title, keeping), conflict);
  const gone = await forget(db, owner, home, tofu.id, forgetting);
  for (const [household, id] of [[other, tofu.id], [home, milk.id]]) await assert.rejects(forget(db, owner, household, id, forgetting), conflict);
  // The answer given then, and nothing is done twice.
  assert.deepEqual([await keep(db, owner, home, '두부', keeping), await forget(db, owner, home, tofu.id, forgetting)], [tofu, gone]);
  assert.deepEqual(await kept(db), [{ household_id: home, title: '우유' }]);
  // One request id is kept apart for each command.
  const shared = randomUUID();
  const soap = await keep(db, owner, home, '비누', shared);
  await write(db, owner, home, ['비누'], shared);
  await forget(db, owner, home, soap.id, shared);
  assert.deepEqual([await waiting(db, home), (await kept(db)).length], [[['비누', owner]], 1]);
  // The names go with a household that nobody can open any more, and the other family keeps its own.
  await keep(db, outsider, other, '휴지');
  await db.query('select zipmori_private.purge_household($1)', [home]);
  assert.deepEqual(await kept(db), [{ household_id: other, title: '휴지' }]);
  // That one looks for the tables itself; a household row that is deleted takes them too.
  assert.deepEqual((await db.query(`select c.confdeltype as rule from pg_constraint c where c.conrelid = 'zipmori_private.shopping_staples'::regclass and c.contype = 'f'`)).rows, [{ rule: 'c' }]);
});

test('the commands are for signed-in members only, and the list already kept is left as it was', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await db.exec('alter default privileges in schema zipmori_private grant all on tables to anon, authenticated, service_role');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '장 보는 가족'));
  const milk = await add(db, owner, home, '우유');
  const eggs = await add(db, owner, home, '달걀');
  await buy(db, owner, home, eggs.id);
  const rows = async () => (await db.query('select * from zipmori_private.shopping_items order by id')).rows;
  const before = await rows();
  await applyRest();
  assert.deepEqual(await rows(), before);
  assert.deepEqual((await write(db, owner, home, ['우유'])).items, [{ id: milk.id, title: '우유', outcome: 'LISTED' }]);

  const flags = (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config, p.provolatile as volatility,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p where p.proname in ('add_shopping_staple', 'remove_shopping_staple', 'add_shopping_items', 'get_shopping_staples') order by 1`)).rows;
  const command = { definer: true, config: ['search_path=""'], volatility: 'v', anon: false, signed_in: true, service: false };
  assert.deepEqual(flags, [{ fn: 'add_shopping_items(uuid,uuid,text[])', ...command }, { fn: 'add_shopping_staple(uuid,uuid,text)', ...command },
    { fn: 'get_shopping_staples(uuid)', ...command, volatility: 's' }, { fn: 'remove_shopping_staple(uuid,uuid,uuid)', ...command }]);
  const [{ secured, policies }] = (await db.query(`select c.relrowsecurity as secured, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c where c.oid = 'zipmori_private.shopping_staples'::regclass`)).rows;
  assert.deepEqual({ secured, policies }, { secured: true, policies: 0 });
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const [{ any }] = (await db.query("select has_table_privilege($1, 'zipmori_private.shopping_staples', 'SELECT,INSERT,UPDATE,DELETE') as any", [role])).rows;
    assert.equal(any, false, role);
  }
});
