// S24-B-A: what food the household has and where, with a use-by date only when one is given. Something bought on the
// shopping list goes in without being written again, and something eaten up can go back on that list. Any member may.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const migration = '20261228000200_fridge.sql';
// The household's calendar day in these tests, and the days around it.
const today = '2027-01-04';
const day = (offset) => {
  const at = new Date(`${today}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + offset);
  return at.toISOString().slice(0, 10);
};
const setToday = (db, on) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${on}'; $$;`);

// How many days ago each was put in goes by the real clock: S24-J-A's own tests look at that.
const fridge = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_fridge($1) as fridge', [home])).rows[0].fridge.items.map(({ days_kept: daysKept, ...item }) => item));
const shopping = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_shopping_list($1) as list', [home])).rows[0].list);
const put = (db, user, home, title, { place = 'FRIDGE', useBy = null, from = null, request = randomUUID() } = {}) => asUser(db, user, () =>
  rpc(db, 'select public.add_fridge_item($1, $2, $3, $4, $5, $6) as result', [request, home, title, place, useBy, from]));
const change = (db, user, home, id, version, { title = '우유', place = 'FRIDGE', useBy = null, request = randomUUID() } = {}) => asUser(db, user, () =>
  rpc(db, 'select public.update_fridge_item($1, $2, $3, $4, $5, $6, $7) as result', [request, home, id, version, title, place, useBy]));
const finish = (db, user, home, id, buyAgain = false, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.finish_fridge_item($1, $2, $3, $4) as result', [request, home, id, buyAgain]));
const write = (db, user, home, title) => asUser(db, user, () =>
  rpc(db, 'select public.add_shopping_item($1, $2, $3) as result', [randomUUID(), home, title]));
const buy = (db, user, home, id) => asUser(db, user, () =>
  rpc(db, 'select public.buy_shopping_item($1, $2, $3) as result', [randomUUID(), home, id]));
const putBack = (db, user, home, id) => asUser(db, user, () =>
  rpc(db, 'select public.return_shopping_item($1, $2, $3) as result', [randomUUID(), home, id]));

// The rows as they are kept, read past RLS as the database owner.
const kept = async (db) => (await db.query(`select id, household_id, title, place, use_by::text, version
  from zipmori_private.fridge_items order by created_at, id`)).rows;
const lines = async (db) => (await db.query(`select title, created_by, bought_at is not null as bought, stored_at is not null as stored
  from zipmori_private.shopping_items order by created_at, id`)).rows;

const invalid = code('22023', 'VALIDATION_ERROR');
const missing = code('PT404', 'NOT_FOUND');

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '냉장고 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await setToday(db, today);
  return { db, home, other };
}

test('what is in the fridge: the soonest use-by date first, then what has none, the oldest first', async (t) => {
  const { db, home, other } = await family(t);
  assert.deepEqual(await fridge(db, guest, home), []);
  const request = randomUUID();
  const rice = await put(db, member, home, ' \t쌀 10kg\n ', { place: 'PANTRY', request });
  assert.deepEqual(rice, { household_id: home, id: rice.id, title: '쌀 10kg', place: 'PANTRY', use_by: null, suggested: false, bought_on: null, version: 1 });
  assert.deepEqual(await put(db, member, home, ' \t쌀 10kg\n ', { place: 'PANTRY', request }), rice, 'the same request answers the same');
  const milk = await put(db, owner, home, '우유', { useBy: day(3) });
  const tofu = await put(db, guest, home, '두부', { useBy: day(0) });
  const old = await put(db, owner, home, '요구르트', { useBy: day(-2) });
  const dumplings = await put(db, owner, home, '만두', { place: 'FREEZER', useBy: day(200) });
  const kimchi = await put(db, owner, home, '김치');
  // Two of one name are two things, and of one date the one put in first comes first.
  const milkToo = await put(db, owner, home, '우유', { useBy: day(3) });
  const theirs = await put(db, outsider, other, '남의 것', { useBy: day(1) });

  const row = (receipt, daysLeft) => ({ id: receipt.id, title: receipt.title, place: receipt.place, use_by: receipt.use_by, days_left: daysLeft, suggested: false, bought_on: null, version: 1 });
  assert.deepEqual(await fridge(db, member, home), [row(old, -2), row(tofu, 0), row(milk, 3), row(milkToo, 3), row(dumplings, 200), row(rice, null), row(kimchi, null)]);
  assert.deepEqual(await fridge(db, outsider, other), [row(theirs, 1)], 'each household its own');
  // The household's day counts the days left, across the day's end.
  await setToday(db, day(1));
  assert.deepEqual((await fridge(db, guest, home)).map((item) => item.days_left), [-3, -1, 2, 2, 199, null, null]);
  await setToday(db, today);
  // Of one moment and date the ids decide, whatever order they are stored in.
  const twins = [1, 2, 3, 4, 5].map((n) => `00000000-0000-4000-9000-00000000000${n}`);
  for (const id of [2, 0, 4, 1, 3].map((index) => twins[index])) {
    await db.query(`insert into zipmori_private.fridge_items (id, household_id, title, place, use_by, created_at)
      values ($1, $2, '쌍둥이', 'FRIDGE', $3, '2027-01-01T00:00:00Z')`, [id, home, day(-5)]);
  }
  assert.deepEqual((await fridge(db, owner, home)).slice(0, 5).map((item) => item.id), twins);
  // Nothing about it is a person's, an event of the family or a notification.
  assert.deepEqual((await db.query("select kind from public.household_activity where household_id = $1 and kind ilike '%fridge%'", [home])).rows, []);
  assert.deepEqual((await db.query('select id from public.notifications')).rows, []);
  assert.deepEqual((await db.query(`select a.attname from pg_attribute a where a.attrelid = 'zipmori_private.fridge_items'::regclass
    and a.attnum > 0 order by a.attnum`)).rows.map((entry) => entry.attname), ['id', 'household_id', 'title', 'place', 'use_by', 'version', 'created_at', 'suggested', 'bought_on']);
});

test('something bought goes in once for each time it is bought, and only while it is bought', async (t) => {
  const { db, home, other } = await family(t);
  const milk = await write(db, owner, home, '우유');
  await assert.rejects(put(db, owner, home, '우유', { from: milk.id }), code('PT409', 'NOT_BOUGHT'));
  await write(db, owner, home, '달걀').then((eggs) => buy(db, owner, home, eggs.id));
  await write(db, owner, home, '휴지');
  await buy(db, member, home, milk.id);
  let [line] = (await shopping(db, guest, home)).bought;
  assert.deepEqual([line.id, line.stored], [milk.id, false]);

  // The name, the place and the date are the ones given with it.
  const request = randomUUID();
  const wanted = { place: 'FREEZER', useBy: day(5), from: milk.id, request };
  const stored = await put(db, guest, home, '우유 두 팩', wanted);
  assert.deepEqual(stored, { household_id: home, id: stored.id, title: '우유 두 팩', place: 'FREEZER', use_by: day(5), suggested: false, bought_on: null, version: 1 });
  [line] = (await shopping(db, owner, home)).bought;
  assert.deepEqual([line.id, line.title, line.bought_by, line.stored], [milk.id, '우유', member, true]);
  // Only that line: another one bought and one still to buy are as they were.
  assert.deepEqual((await lines(db)).map((entry) => [entry.title, entry.stored]), [['우유', true], ['달걀', false], ['휴지', false]]);
  // Someone else who saw it before is told; the same request sent again answers the same.
  await assert.rejects(put(db, owner, home, '우유', { from: milk.id }), code('PT409', 'ALREADY_STORED'));
  assert.deepEqual(await put(db, guest, home, '우유 두 팩', wanted), stored);
  assert.equal((await kept(db)).length, 1);
  // It stays put away when the food itself is eaten.
  await finish(db, owner, home, stored.id);
  assert.equal((await shopping(db, owner, home)).bought[0].stored, true);

  // Put back on the list and bought again, it can go in again.
  await putBack(db, owner, home, milk.id);
  assert.deepEqual((await shopping(db, owner, home)).items.map((item) => item.title), ['우유', '휴지']);
  await assert.rejects(put(db, owner, home, '우유', { from: milk.id }), code('PT409', 'NOT_BOUGHT'));
  await buy(db, owner, home, milk.id);
  assert.equal((await shopping(db, owner, home)).bought[0].stored, false);
  await put(db, owner, home, '우유', { from: milk.id });
  assert.equal((await shopping(db, owner, home)).bought[0].stored, true);
  await assert.rejects(put(db, owner, home, '우유', { from: milk.id }), code('PT409', 'ALREADY_STORED'));

  // A consumable's part, another household's line and one that does not exist are not found; nothing is put in.
  const place = (await asUser(db, owner, () => rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result',
    [randomUUID(), home, '거실', 'ROOM']))).location_id;
  const item = (await asUser(db, owner, () => rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
    [randomUUID(), home, place, '정수기', 'APPLIANCE', []]))).item_id;
  const filter = (await asUser(db, owner, () => rpc(db,
    'select public.create_consumable($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as result',
    [randomUUID(), home, item, '정수 필터', '2026-10-01', 3, 'MONTH', day(0), null, [], null, null, null]))).consumable_id;
  const mark = await asUser(db, owner, () => rpc(db, 'select public.buy_consumable_supply($1, $2, $3, 1) as result', [randomUUID(), home, filter]));
  const theirs = await write(db, outsider, other, '남의 우유');
  await buy(db, outsider, other, theirs.id);
  const before = await kept(db);
  for (const from of [mark.id, theirs.id, randomUUID()]) await assert.rejects(put(db, owner, home, '우유', { from }), missing);
  assert.deepEqual(await kept(db), before);
  const bought = (await shopping(db, owner, home)).bought;
  assert.deepEqual(bought.map((entry) => [entry.title, entry.stored]), [['정수 필터', null], ['우유', true], ['달걀', false]], 'a part does not go in the fridge');
  assert.equal((await shopping(db, outsider, other)).bought[0].stored, false);
});

test('what is eaten up leaves the fridge, and its name goes back on the shopping list when asked', async (t) => {
  const { db, home, other } = await family(t);
  const [milk, eggs, tofu] = [await put(db, owner, home, 'Milk'), await put(db, owner, home, '달걀'), await put(db, owner, home, '두부')];
  const milkToo = await put(db, owner, home, 'MILK', { place: 'FREEZER' });
  const request = randomUUID();
  const done = await finish(db, member, home, milk.id, true, request);
  assert.deepEqual(done, { household_id: home, id: milk.id, finished: true, shopping: 'ADDED' });
  assert.deepEqual(await finish(db, member, home, milk.id, true, request), done, 'the same request answers the same');
  assert.deepEqual(await lines(db), [{ title: 'Milk', created_by: member, bought: false, stored: false }], 'written once, by who finished it');
  await assert.rejects(finish(db, owner, home, milk.id, true), missing, 'someone else finished it first');
  // A name that already waits is not written twice, whatever its capitals; without asking nothing is written.
  assert.deepEqual(await finish(db, owner, home, milkToo.id, true), { household_id: home, id: milkToo.id, finished: true, shopping: 'ALREADY' });
  assert.deepEqual(await finish(db, owner, home, eggs.id, false), { household_id: home, id: eggs.id, finished: true, shopping: null });
  assert.deepEqual((await lines(db)).map((line) => line.title), ['Milk']);
  assert.deepEqual((await kept(db)).map((item) => item.id), [tofu.id]);
  // Bought meanwhile, the name can be written again.
  await buy(db, owner, home, (await shopping(db, owner, home)).items[0].id);
  const again = await put(db, owner, home, 'milk');
  assert.equal((await finish(db, owner, home, again.id, true)).shopping, 'ADDED');

  // A full list refuses the whole step: the food is still there, and can be finished without the list.
  await db.query("insert into zipmori_private.shopping_items (household_id, title) select $1, '줄 ' || n from generate_series(1, 98) n", [home]);
  await finish(db, owner, home, (await put(db, owner, home, '백 번째')).id, true);
  await assert.rejects(finish(db, owner, home, tofu.id, true), code('PT409', 'LIST_FULL'));
  assert.deepEqual((await kept(db)).map((item) => item.id), [tofu.id]);
  const waiting = await put(db, owner, home, '줄 7');
  assert.equal((await finish(db, owner, home, waiting.id, true)).shopping, 'ALREADY', 'a name that waits already needs no room');
  assert.equal((await finish(db, owner, home, tofu.id, false)).shopping, null);
  assert.deepEqual(await kept(db), []);

  // Writing on the list tidies it up as writing a line does: what was bought over thirty days ago goes.
  const theirs = await put(db, outsider, other, '남의 것');
  await db.query(`insert into zipmori_private.shopping_items (household_id, title, created_at, bought_at)
    values ($1, '오래전', now() - interval '40 days', now() - interval '31 days')`, [other]);
  await assert.rejects(finish(db, owner, home, theirs.id, true), missing);
  await finish(db, outsider, other, theirs.id, true);
  assert.deepEqual((await shopping(db, outsider, other)).items.map((line) => line.title), ['남의 것']);
  assert.equal((await db.query("select count(*)::int as n from zipmori_private.shopping_items where title = '오래전'")).rows[0].n, 0);
});

test('the name, the place and the date are corrected only from what the person saw', async (t) => {
  const { db, home, other } = await family(t);
  const milk = await put(db, owner, home, '우유', { useBy: day(3) });
  const tofu = await put(db, owner, home, '두부', { useBy: day(4) });
  const request = randomUUID();
  const frozen = await change(db, guest, home, milk.id, 1, { title: ' 우유 한 팩 ', place: 'FREEZER', useBy: day(30), request });
  assert.deepEqual(frozen, { ...milk, title: '우유 한 팩', place: 'FREEZER', use_by: day(30), version: 2 });
  assert.deepEqual(await change(db, guest, home, milk.id, 1, { title: ' 우유 한 팩 ', place: 'FREEZER', useBy: day(30), request }), frozen);
  // Someone who still sees the first version does not undo it.
  await assert.rejects(change(db, owner, home, milk.id, 1, { useBy: day(1) }), code('PT409', 'FRIDGE_ITEM_CHANGED'));
  await assert.rejects(change(db, owner, home, milk.id, 3), code('PT409', 'FRIDGE_ITEM_CHANGED'));
  assert.deepEqual((await change(db, owner, home, milk.id, 2, { title: '우유 한 팩', place: 'PANTRY' })), { ...frozen, place: 'PANTRY', use_by: null, version: 3 });
  assert.deepEqual((await fridge(db, member, home)).map((item) => [item.title, item.place, item.use_by, item.version]),
    [['두부', 'FRIDGE', day(4), 1], ['우유 한 팩', 'PANTRY', null, 3]], 'the other one is as it was');
  // Finishing needs no version: it is eaten wherever it was moved to.
  await finish(db, guest, home, milk.id);
  await assert.rejects(change(db, owner, home, milk.id, 3), missing);
  const theirs = await put(db, outsider, other, '남의 것');
  await assert.rejects(change(db, owner, home, theirs.id, 1), missing);
  await assert.rejects(change(db, owner, home, randomUUID(), 1), missing);
  assert.deepEqual((await kept(db)).map((item) => [item.id, item.version]), [[tofu.id, 1], [theirs.id, 1]]);
});

test('a name of 1 to 60 letters on one line, one of three places, a real date or none; two hundred things at most', async (t) => {
  const { db, home, other } = await family(t);
  const milk = await put(db, owner, home, '우유');
  const wrong = [{ title: null }, { title: '' }, { title: ' \n ' }, { title: '가'.repeat(61) }, { title: '우유\n두 팩' }, { title: '우유\u0007' },
    { place: null }, { place: '' }, { place: 'fridge' }, { place: 'ROOM' }, { useBy: '1999-12-31' }, { useBy: '2101-01-01' }, { useBy: 'infinity' }];
  for (const { title = '우유', ...rest } of wrong) {
    await assert.rejects(put(db, owner, home, title, rest), invalid, JSON.stringify({ title, ...rest }));
    await assert.rejects(change(db, owner, home, milk.id, 1, { title, ...rest }), invalid, JSON.stringify({ title, ...rest }));
  }
  for (const [household, id, version] of [[null, milk.id, 1], [home, null, 1], [home, milk.id, null]]) {
    await assert.rejects(change(db, owner, household, id, version), invalid);
  }
  await assert.rejects(change(db, owner, home, milk.id, 1, { request: null }), invalid);
  await assert.rejects(put(db, owner, null, '우유'), invalid);
  await assert.rejects(put(db, owner, home, '우유', { request: null }), invalid);
  for (const [household, id, buyAgain, request] of [[null, milk.id, false], [home, null, false], [home, milk.id, null], [home, milk.id, false, null]]) {
    await assert.rejects(finish(db, owner, household, id, buyAgain, request === undefined ? randomUUID() : request), invalid);
  }
  assert.deepEqual((await kept(db)).map((item) => item.id), [milk.id]);
  for (const useBy of ['2000-01-01', '2100-12-31']) assert.equal((await put(db, owner, home, '가'.repeat(60), { useBy })).use_by, useBy);

  // The table refuses what the commands refuse. Each row here is wrong in one way only.
  const row = (values) => {
    const input = { household: home, title: '우유', place: 'FRIDGE', useBy: null, ...values };
    return db.query('insert into zipmori_private.fridge_items (household_id, title, place, use_by) values ($1, $2, $3, $4)',
      [input.household, input.title, input.place, input.useBy]);
  };
  for (const values of [{ title: ' 우유' }, { title: '' }, { title: '가'.repeat(61) }, { title: '우유\n두 팩' }, { place: 'ROOM' }, { useBy: '1999-12-31' }, { useBy: '2101-01-01' }]) {
    await assert.rejects(row(values), code('23514'), JSON.stringify(values));
  }
  await assert.rejects(row({ title: null }), code('23502'));
  await assert.rejects(row({ place: null }), code('23502'));
  await assert.rejects(row({ household: randomUUID() }), code('23503'));

  // Two hundred things, and no more, until one is finished; another household's do not count.
  await db.query("insert into zipmori_private.fridge_items (household_id, title, place) select $1, '것 ' || n, 'FRIDGE' from generate_series(1, 197) n", [home]);
  const line = await write(db, owner, home, '달걀');
  await buy(db, owner, home, line.id);
  await assert.rejects(put(db, owner, home, '이백한 번째'), code('PT409', 'FRIDGE_FULL'));
  await assert.rejects(put(db, owner, home, '달걀', { from: line.id }), code('PT409', 'FRIDGE_FULL'));
  assert.equal((await shopping(db, owner, home)).bought[0].stored, false, 'and the line is not marked as put away');
  assert.equal((await fridge(db, owner, home)).length, 200);
  assert.equal((await put(db, outsider, other, '우유')).title, '우유');
  await finish(db, owner, home, milk.id);
  await put(db, owner, home, '달걀', { from: line.id });
  assert.equal((await fridge(db, owner, home)).length, 200);
});

test('only the active members of the household read and change what it has', async (t) => {
  const { db, home, other } = await family(t);
  const milk = await put(db, guest, home, '우유');
  const before = await kept(db);
  const forbidden = code('42501');
  for (const user of [outsider, null]) {
    const refused = user ? code('42501', 'FORBIDDEN') : forbidden;
    await assert.rejects(fridge(db, user, home), forbidden);
    await assert.rejects(put(db, user, home, '두부'), refused);
    await assert.rejects(change(db, user, home, milk.id, 1), refused);
    await assert.rejects(finish(db, user, home, milk.id, true), refused);
  }
  assert.deepEqual([await kept(db), await lines(db)], [before, []]);
  await assert.rejects(fridge(db, outsider, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(fridge(db, owner, null), invalid);
  await assert.rejects(fridge(db, owner, randomUUID()), code('42501', 'NOT_MEMBER'));

  // Someone who left reads and changes nothing more, and an old answer is not read again; what they put in stays.
  const request = randomUUID();
  await put(db, guest, home, '두부', { request });
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  await assert.rejects(fridge(db, guest, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(put(db, guest, home, '두부', { request }), code('42501', 'FORBIDDEN'));
  await assert.rejects(finish(db, guest, home, milk.id), code('42501', 'FORBIDDEN'));
  await addMember(db, other, guest, outsider);
  assert.deepEqual(await fridge(db, guest, other), []);
  assert.deepEqual((await fridge(db, owner, home)).map((item) => item.title), ['우유', '두부']);

  // The app's roles reach it only through the commands.
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const [{ any }] = (await db.query("select has_table_privilege($1, 'zipmori_private.fridge_items', 'SELECT,INSERT,UPDATE,DELETE') as any", [role])).rows;
    assert.equal(any, false, role);
  }
  for (const command of ['add_fridge_item(uuid, uuid, text, text, date, uuid)', 'update_fridge_item(uuid, uuid, uuid, integer, text, text, date, boolean, date)',
    'finish_fridge_item(uuid, uuid, uuid, boolean, boolean)', 'get_fridge(uuid)']) {
    for (const [role, may] of [['anon', false], ['service_role', false], ['authenticated', true]]) {
      const [{ any }] = (await db.query("select has_function_privilege($1, $2, 'EXECUTE') as any", [role, `public.${command}`])).rows;
      assert.equal(any, may, `${role} ${command}`);
    }
  }
  await asUser(db, owner, () => assert.rejects(db.query('select * from zipmori_private.fridge_items'), forbidden));
  await asUser(db, owner, () => assert.rejects(db.query('select zipmori_private.fridge_receipt(null)'), forbidden));
  // They go with the household.
  const theirs = await put(db, outsider, other, '남의 것');
  await db.query('select zipmori_private.purge_household($1)', [home]);
  assert.deepEqual((await kept(db)).map((item) => item.id), [theirs.id]);
});

test('a request sent again with anything changed is refused; sent again as it was, it answers the same', async (t) => {
  const { db, home, other } = await family(t);
  await addMember(db, other, owner, outsider);
  const conflict = code('PT409', 'CONFLICT');
  const line = await write(db, owner, home, '달걀');
  await buy(db, owner, home, line.id);
  const adding = randomUUID();
  const milk = await put(db, owner, home, '우유', { useBy: day(3), request: adding });
  for (const [household, title, rest] of [[other, '우유', {}], [home, '우유 ', {}], [home, '우유', { place: 'FREEZER' }], [home, '우유', { useBy: day(4) }],
    [home, '우유', { useBy: null }], [home, '우유', { from: line.id }]]) {
    await assert.rejects(put(db, owner, household, title, { useBy: day(3), request: adding, ...rest }), conflict, JSON.stringify([household === other, title, rest]));
  }
  const tofu = await put(db, owner, home, '두부', { request: randomUUID() });

  const changing = randomUUID();
  const changed = await change(db, owner, home, milk.id, 1, { useBy: day(5), request: changing });
  for (const [household, id, version, rest] of [[other, milk.id, 1, {}], [home, tofu.id, 1, {}], [home, milk.id, 2, {}], [home, milk.id, 1, { title: '두유' }],
    [home, milk.id, 1, { place: 'PANTRY' }], [home, milk.id, 1, { useBy: null }]]) {
    await assert.rejects(change(db, owner, household, id, version, { useBy: day(5), request: changing, ...rest }), conflict, JSON.stringify([version, rest]));
  }

  const finishing = randomUUID();
  const finished = await finish(db, owner, home, milk.id, false, finishing);
  for (const [household, id, buyAgain] of [[other, milk.id, false], [home, tofu.id, false], [home, milk.id, true]]) {
    await assert.rejects(finish(db, owner, household, id, buyAgain, finishing), conflict);
  }
  // An answer is the one given then, whatever became of the food since, and nothing is done twice.
  assert.deepEqual(await put(db, owner, home, '우유', { useBy: day(3), request: adding }), milk);
  assert.deepEqual(await change(db, owner, home, milk.id, 1, { useBy: day(5), request: changing }), changed);
  assert.deepEqual(await finish(db, owner, home, milk.id, false, finishing), finished);
  assert.deepEqual((await kept(db)).map((item) => item.id), [tofu.id]);
  // Another person's request of the same id is another request, and each command keeps its own.
  const theirs = await put(db, member, home, '우유', { request: adding });
  assert.notEqual(theirs.id, milk.id);
  const shared = randomUUID();
  const rice = await put(db, owner, home, '쌀', { request: shared });
  assert.equal((await change(db, owner, home, rice.id, 1, { title: '쌀', place: 'PANTRY', request: shared })).version, 2);
  assert.equal((await finish(db, owner, home, rice.id, false, shared)).finished, true);
});

test('the shopping list a family already has is kept, and what was bought before can be put in the fridge', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '이어지는 가족'));
  const [milk, eggs] = [await write(db, owner, home, '우유'), await write(db, owner, home, '달걀')];
  await buy(db, owner, home, milk.id);
  const before = await shopping(db, owner, home);
  await applyRest();
  const after = await shopping(db, owner, home);
  assert.deepEqual({ ...after, bought: after.bought.map(({ stored, ...line }) => line) }, before);
  assert.deepEqual([after.bought.map((line) => line.stored), after.items.map((line) => line.id)], [[false], [eggs.id]]);
  assert.deepEqual(await fridge(db, owner, home), []);
  await put(db, owner, home, '우유', { from: milk.id });
  assert.equal((await shopping(db, owner, home)).bought[0].stored, true);
});
