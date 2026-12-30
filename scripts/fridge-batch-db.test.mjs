// S24-J-A: what was bought goes in the fridge in one step, each thing with its own place and date. What the family dealt
// with meanwhile is passed over without stopping the rest. A recommended date is kept apart from a printed one, and
// what has no date says how many days ago it was put in.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const migration = '20261229000300_fridge_batch.sql';
// The household's calendar day in these tests, and the days around it.
const today = '2027-01-04';
const day = (offset) => {
  const at = new Date(`${today}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + offset);
  return at.toISOString().slice(0, 10);
};
const setToday = (db, on) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${on}'; $$;`);

const fridge = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_fridge($1) as fridge', [home])).rows[0].fridge.items);
const shopping = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_shopping_list($1) as list', [home])).rows[0].list);
const send = (db, user, home, items, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.add_fridge_items($1, $2, $3::jsonb) as result', [request, home, items === null ? null : JSON.stringify(items)]));
const change = (db, user, home, item, part) => asUser(db, user, () =>
  rpc(db, 'select public.update_fridge_item($1, $2, $3, $4, $5, $6, $7) as result',
    [randomUUID(), home, item.id, item.version, part.title ?? item.title, part.place ?? item.place, part.use_by === undefined ? item.use_by : part.use_by]));
const write = (db, user, home, title) => asUser(db, user, () =>
  rpc(db, 'select public.add_shopping_item($1, $2, $3) as result', [randomUUID(), home, title]));
const mark = (command) => (db, user, home, id) => asUser(db, user, () =>
  rpc(db, `select public.${command}($1, $2, $3) as result`, [randomUUID(), home, id]));
const [buy, putBack, remove] = ['buy_shopping_item', 'return_shopping_item', 'remove_shopping_item'].map(mark);
/** Written on the list and bought there. */
const bought = async (db, user, home, title) => {
  const { id } = await write(db, user, home, title);
  await buy(db, user, home, id);
  return id;
};
/** As the app sends a thing: every part of it. */
const food = (title, place = 'FRIDGE', { line = null, useBy = null, suggested = false } = {}) =>
  ({ shopping_item_id: line, title, place, use_by: useBy, suggested });

// The rows as they are kept, read past RLS as the database owner.
const kept = async (db) => (await db.query(`select title, place, use_by::text, suggested, version from zipmori_private.fridge_items order by created_at, id`)).rows;
const stored = async (db, user, home) => Object.fromEntries((await shopping(db, user, home)).bought.map((line) => [line.title, line.stored]));

const invalid = code('22023', 'VALIDATION_ERROR');

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '장 본 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await setToday(db, today);
  return { db, home, other };
}

test('everything bought goes in at once, each with its own place and date, in the order sent', async (t) => {
  const { db, home, other } = await family(t);
  const [spinach, dumplings, rice] = [await bought(db, owner, home, '시금치'), await bought(db, owner, home, '만두'), await bought(db, member, home, '쌀')];
  await bought(db, owner, home, '비누');
  const request = randomUUID();
  const items = [food(' \t시금치\n ', 'FRIDGE', { line: spinach, useBy: day(3), suggested: true }), food('만두', 'FREEZER', { line: dumplings, useBy: day(90) }),
    food('쌀', 'PANTRY', { line: rice }), food('얻은 김치')];
  const answer = await send(db, guest, home, items, request);
  const row = (index, title, place, use_by, suggested, line) =>
    ({ household_id: home, id: answer.items[index].id, title, place, use_by, suggested, bought_on: null, version: 1, shopping_item_id: line, outcome: 'PUT' });
  assert.deepEqual(answer, { household_id: home, items: [row(0, '시금치', 'FRIDGE', day(3), true, spinach), row(1, '만두', 'FREEZER', day(90), false, dumplings),
    row(2, '쌀', 'PANTRY', null, false, rice), row(3, '얻은 김치', 'FRIDGE', null, false, null)] });
  assert.equal(new Set(answer.items.map((item) => item.id)).size, 4);
  // The same request answers the same and puts nothing in twice.
  assert.deepEqual(await send(db, guest, home, items, request), answer);
  assert.equal((await kept(db)).length, 4);
  // Only what was sent is marked as put away: soap stays as it was.
  assert.deepEqual(await stored(db, owner, home), { 시금치: true, 만두: true, 쌀: true, 비누: false });
  // The soonest date first, then what has none in the order sent. A recommended date says so.
  assert.deepEqual((await fridge(db, member, home)).map((item) => [item.title, item.days_left, item.suggested]),
    [['시금치', 3, true], ['만두', 90, false], ['쌀', null, false], ['얻은 김치', null, false]]);
  // Twenty without a date keep their order too, after what was there.
  const many = Array.from({ length: 20 }, (_, index) => food(`것 ${index}`));
  await send(db, owner, home, many);
  assert.deepEqual((await fridge(db, owner, home)).slice(2).map((item) => item.title), ['쌀', '얻은 김치', ...many.map((item) => item.title)]);
  // Left out, a date is none, a line none, and a date not said to be recommended is a printed one. Two of a name are two things.
  const plain = await send(db, outsider, other, [{ title: '우유', place: 'FRIDGE' }, { title: '우유', place: 'FRIDGE', use_by: day(3) }]);
  assert.deepEqual(plain.items.map((item) => [item.title, item.use_by, item.suggested, item.shopping_item_id, item.outcome]),
    [['우유', null, false, null, 'PUT'], ['우유', day(3), false, null, 'PUT']]);
  assert.equal((await fridge(db, outsider, other)).length, 2, 'each household its own');
  // Nothing about it is an event of the family or a notification.
  assert.deepEqual((await db.query("select kind from public.household_activity where household_id = $1 and kind ilike '%fridge%'", [home])).rows, []);
  assert.deepEqual((await db.query('select id from public.notifications')).rows, []);
});

test('what the family dealt with meanwhile is passed over, and the rest goes in', async (t) => {
  const { db, home, other } = await family(t);
  const milk = await bought(db, owner, home, '우유');
  const eggs = await bought(db, owner, home, '달걀');
  const tofu = await bought(db, owner, home, '두부');
  const bread = await bought(db, owner, home, '식빵');
  const theirs = await bought(db, outsider, other, '남의 것');
  // A consumable's part is not food.
  const place = (await asUser(db, owner, () => rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result', [randomUUID(), home, '거실', 'ROOM']))).location_id;
  const item = (await asUser(db, owner, () => rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
    [randomUUID(), home, place, '정수기', 'APPLIANCE', []]))).item_id;
  const filter = (await asUser(db, owner, () => rpc(db, 'select public.create_consumable($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as result',
    [randomUUID(), home, item, '정수 필터', '2026-10-01', 3, 'MONTH', day(0), null, [], null, null, null]))).consumable_id;
  const part = await asUser(db, owner, () => rpc(db, 'select public.buy_consumable_supply($1, $2, $3, 1) as result', [randomUUID(), home, filter]));

  await send(db, member, home, [food('우유', 'FRIDGE', { line: milk })]);
  await putBack(db, member, home, eggs);
  await putBack(db, member, home, tofu);
  await remove(db, member, home, tofu);
  const nowhere = randomUUID();
  const sent = [[milk, '우유'], [eggs, '달걀'], [tofu, '두부'], [theirs, '남의 것'], [part.id, '정수 필터'], [nowhere, '없는 것'], [bread, '식빵'], [bread, '식빵']]
    .map(([line, title]) => food(title, 'FRIDGE', { line, useBy: day(5) }));
  const answer = await send(db, owner, home, sent);
  assert.deepEqual(answer.items.map((entry) => [entry.shopping_item_id, entry.outcome]),
    [[milk, 'ALREADY'], [eggs, 'GONE'], [tofu, 'GONE'], [theirs, 'GONE'], [part.id, 'GONE'], [nowhere, 'GONE'], [bread, 'PUT'], [bread, 'ALREADY']]);
  assert.deepEqual(Object.keys(answer.items[0]).sort(), ['outcome', 'shopping_item_id'], 'what was passed over has no food');
  assert.deepEqual((await kept(db)).map((entry) => entry.title), ['우유', '식빵']);
  assert.deepEqual(await stored(db, owner, home), { 우유: true, 식빵: true, '정수 필터': null });
  assert.deepEqual(await stored(db, outsider, other), { '남의 것': false });
  assert.deepEqual((await shopping(db, owner, home)).items.map((line) => line.title), ['달걀']);
  // Nothing left to put in is an answer, not an error.
  assert.deepEqual((await send(db, owner, home, [food('우유', 'FRIDGE', { line: milk })])).items, [{ shopping_item_id: milk, outcome: 'ALREADY' }]);
  // Bought again, it goes in again.
  await putBack(db, owner, home, milk);
  await buy(db, owner, home, milk);
  assert.equal((await send(db, owner, home, [food('우유', 'FRIDGE', { line: milk })])).items[0].outcome, 'PUT');
  assert.equal((await kept(db)).length, 3);
});

test('one wrong thing, or no room for all of them, and nothing goes in', async (t) => {
  const { db, home } = await family(t);
  const line = await bought(db, owner, home, '우유');
  const good = food('우유', 'FRIDGE', { line, useBy: day(3) });
  const wrong = [{ title: null }, { title: '' }, { title: ' \n ' }, { title: '가'.repeat(61) }, { title: '우유\n두 팩' }, { place: null }, { place: '' }, { place: 'fridge' }, { place: 'NONE' },
    { use_by: '1999-12-31' }, { use_by: '2101-01-01' }, { use_by: 'infinity' }, { use_by: '2027-02-30' }, { use_by: '내일' }, { suggested: true }, { suggested: '글쎄' }, { shopping_item_id: '우유' }];
  for (const part of wrong) {
    await assert.rejects(send(db, owner, home, [good, { ...food('두부'), ...part }]), invalid, JSON.stringify(part));
  }
  for (const items of [null, [], {}, '우유', 7, ['우유'], [null], [[good]], [good, 1]]) await assert.rejects(send(db, owner, home, items), invalid, JSON.stringify(items));
  await assert.rejects(send(db, owner, home, Array.from({ length: 101 }, () => food('우유'))), invalid);
  await assert.rejects(send(db, owner, null, [good]), invalid);
  await assert.rejects(send(db, owner, home, [good], null), invalid);
  assert.deepEqual([await kept(db), await stored(db, owner, home)], [[], { 우유: false }]);

  // A hundred fit in one request; the fridge holds two hundred, and one too many keeps all of them out.
  await send(db, owner, home, Array.from({ length: 100 }, (_, index) => food(`것 ${index}`)));
  await send(db, owner, home, Array.from({ length: 98 }, (_, index) => food(`또 ${index}`)));
  await assert.rejects(send(db, owner, home, [good, food('두부'), food('김치')]), code('PT409', 'FRIDGE_FULL'));
  assert.deepEqual([(await kept(db)).length, await stored(db, owner, home)], [198, { 우유: false }], 'and the line is not marked as put away');
  // What is passed over needs no room.
  const answer = await send(db, owner, home, [good, food('두부'), food('없는 것', 'FRIDGE', { line: randomUUID() })]);
  assert.deepEqual(answer.items.map((item) => item.outcome), ['PUT', 'PUT', 'GONE']);
  assert.equal((await kept(db)).length, 200);
  // The table keeps a recommended date only as a date.
  await assert.rejects(db.query("insert into zipmori_private.fridge_items (household_id, title, place, suggested) values ($1, '우유', 'FRIDGE', true)", [home]), code('23514'));
  await assert.rejects(db.query("update zipmori_private.fridge_items set suggested = null where title = '우유'"), code('23502'));
});

test('only the active members of the household put things in, and a request is one request', async (t) => {
  const { db, home, other } = await family(t);
  const line = await bought(db, owner, home, '우유');
  const items = [food('우유', 'FRIDGE', { line }), food('두부')];
  await assert.rejects(send(db, outsider, home, items), code('42501', 'FORBIDDEN'));
  await assert.rejects(send(db, null, home, items), code('42501'));
  await assert.rejects(send(db, owner, randomUUID(), items), code('42501', 'FORBIDDEN'));
  assert.deepEqual([await kept(db), await stored(db, owner, home)], [[], { 우유: false }]);
  for (const [role, may] of [['anon', false], ['service_role', false], ['authenticated', true]]) {
    const [{ any }] = (await db.query("select has_function_privilege($1, 'public.add_fridge_items(uuid, uuid, jsonb)', 'EXECUTE') as any", [role])).rows;
    assert.equal(any, may, role);
  }

  // Sent again with anything changed it is refused, also in another order or for another household.
  await addMember(db, other, guest, outsider);
  const request = randomUUID();
  const answer = await send(db, guest, home, items, request);
  const conflict = code('PT409', 'CONFLICT');
  for (const [household, changed] of [[other, items], [home, [items[1], items[0]]], [home, [items[0]]], [home, [items[0], { ...items[1], place: 'FREEZER' }]]]) {
    await assert.rejects(send(db, guest, household, changed, request), conflict);
  }
  assert.deepEqual(await send(db, guest, home, items, request), answer);
  // Another person's request of the same id is another request.
  assert.deepEqual((await send(db, owner, home, items, request)).items.map((item) => item.outcome), ['ALREADY', 'PUT']);
  // Someone who left puts nothing in, and their old answer is not read again.
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  await assert.rejects(send(db, guest, home, items, request), code('42501', 'FORBIDDEN'));
  await assert.rejects(send(db, guest, home, [food('김치')]), code('42501', 'FORBIDDEN'));
  assert.equal((await kept(db)).length, 3);
});

test('a recommended date stays one until the date is changed', async (t) => {
  const { db, home } = await family(t);
  const [spinach, milk, apple] = (await send(db, owner, home, [food('시금치', 'FRIDGE', { useBy: day(3), suggested: true }), food('우유', 'FRIDGE', { useBy: day(3) }),
    food('사과', 'FRIDGE', { useBy: day(14), suggested: true })])).items;
  const seen = async () => Object.fromEntries((await fridge(db, member, home)).map((item) => [item.id, [item.title, item.use_by, item.suggested]]));
  const renamed = await change(db, member, home, spinach, { title: '포항초' });
  assert.deepEqual(renamed, { household_id: home, id: spinach.id, title: '포항초', place: 'FRIDGE', use_by: day(3), suggested: true, bought_on: null, version: 2 });
  // The date the person gives is their own, whatever it was before; giving the old one back does not make it recommended.
  assert.equal((await change(db, member, home, renamed, { use_by: day(4) })).suggested, false);
  assert.equal((await change(db, member, home, { ...renamed, version: 3 }, { use_by: day(3) })).suggested, false);
  // Without a date there is nothing to recommend.
  assert.deepEqual([await change(db, owner, home, apple, { use_by: null })].map((item) => [item.use_by, item.suggested]), [[null, false]]);
  // A printed date does not become a recommended one.
  assert.equal((await change(db, owner, home, milk, { place: 'FREEZER' })).suggested, false);
  assert.deepEqual(await seen(), { [spinach.id]: ['포항초', day(3), false], [milk.id]: ['우유', day(3), false], [apple.id]: ['사과', null, false] });
});

test('how many days ago something was put in goes by the household\'s own days', async (t) => {
  const { db, home } = await family(t);
  await send(db, owner, home, [food('방금'), food('자정 앞'), food('자정 뒤'), food('열흘 전', 'FRIDGE', { useBy: day(1) })]);
  // Midnight in Seoul is 15:00 of the day before in UTC.
  for (const [title, at] of [['방금', `${day(0)}T09:00:00+09:00`], ['자정 앞', `${day(-1)}T14:59:59Z`], ['자정 뒤', `${day(-1)}T15:00:00Z`], ['열흘 전', `${day(-10)}T12:00:00+09:00`]]) {
    await db.query('update zipmori_private.fridge_items set created_at = $2 where title = $1', [title, at]);
  }
  const days = async () => Object.fromEntries((await fridge(db, guest, home)).map((item) => [item.title, item.days_kept]));
  assert.deepEqual(await days(), { 방금: 0, '자정 앞': 1, '자정 뒤': 0, '열흘 전': 10 });
  await setToday(db, day(1));
  assert.deepEqual(await days(), { 방금: 1, '자정 앞': 2, '자정 뒤': 1, '열흘 전': 11 });
  await setToday(db, today);
  // In a household that lives by another clock the same moments are other days.
  await db.query("update public.households set timezone = 'America/New_York' where id = $1", [home]);
  assert.deepEqual(await days(), { 방금: 1, '자정 앞': 1, '자정 뒤': 1, '열흘 전': 11 });
});

test('what a family already has is kept, with its dates as printed ones', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '이어지는 가족'));
  const put = (title, useBy) => asUser(db, owner, () =>
    rpc(db, 'select public.add_fridge_item($1, $2, $3, $4, $5, null) as result', [randomUUID(), home, title, 'FRIDGE', useBy]));
  await put('우유', day(3));
  await put('김치', null);
  const line = await bought(db, owner, home, '두부');
  const before = await fridge(db, owner, home);
  await applyRest();
  const after = await fridge(db, owner, home);
  assert.deepEqual(after.map(({ suggested, days_kept: daysKept, bought_on: boughtOn, ...item }) => item), before);
  assert.deepEqual(after.map((item) => [item.title, item.suggested, item.days_kept]), [['우유', false, 0], ['김치', false, 0]]);
  // The command of before still puts in one thing, with a printed date.
  assert.equal((await put('달걀', day(5))).suggested, false);
  assert.equal((await send(db, owner, home, [food('두부', 'FRIDGE', { line })])).items[0].outcome, 'PUT');
});
