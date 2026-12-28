// S23-G: the household's shopping list. A consumable whose replacement is due within a week or late stands on it by
// itself until its part is said to be bought for that round; anything else is written by hand. Any member writes a
// line, ticks it off, puts it back and takes it off.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const migration = '20261224000200_shopping_list.sql';
// The household's calendar day in these tests, and the days around it.
const today = '2027-01-04';
const day = (offset) => {
  const at = new Date(`${today}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + offset);
  return at.toISOString().slice(0, 10);
};
const setToday = (db, on) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${on}'; $$;`);

const list = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_shopping_list($1) as list', [home])).rows[0].list);
const add = (db, user, home, title, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.add_shopping_item($1, $2, $3) as result', [request, home, title]));
const buy = (db, user, home, id, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.buy_shopping_item($1, $2, $3) as result', [request, home, id]));
const buySupply = (db, user, home, consumable, round, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.buy_consumable_supply($1, $2, $3, $4) as result', [request, home, consumable, round]));
const putBack = (db, user, home, id, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.return_shopping_item($1, $2, $3) as result', [request, home, id]));
const takeOff = (db, user, home, id, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.remove_shopping_item($1, $2, $3) as result', [request, home, id]));

// A thing of the household for consumables to belong to, in a place of its own.
const thing = (db, user, home, name = '공기청정기') => asUser(db, user, async () => {
  const place = (await rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result',
    [randomUUID(), home, `거실 ${randomUUID().slice(0, 8)}`, 'ROOM'])).location_id;
  return (await rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
    [randomUUID(), home, place, name, 'APPLIANCE', []])).item_id;
});
// A consumable last replaced on 2026-10-01 whose next replacement is on `next`; no reminders.
const supply = async (db, user, home, item, name, next, { model = null, url = null } = {}) => (await asUser(db, user, () => rpc(db,
  'select public.create_consumable($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as result',
  [randomUUID(), home, item, name, '2026-10-01', 3, 'MONTH', next, null, [], model, url, null]))).consumable_id;
const replace = (db, user, home, consumable, round) => asUser(db, user, () =>
  rpc(db, 'select public.replace_consumable($1, $2, $3, $4, $5) as result', [randomUUID(), home, consumable, round, today]));
const discard = (db, user, home, consumable, version = 1) => asUser(db, user, () =>
  rpc(db, 'select public.delete_consumable($1, $2, $3, $4) as result', [randomUUID(), home, consumable, version]));

// The rows as they are kept, read past RLS as the database owner.
const stored = async (db) => (await db.query(`select id, household_id, title, consumable_id, consumable_round as round, created_by, bought_by,
  bought_at is not null as bought from zipmori_private.shopping_items order by created_at, id`)).rows;
const ids = async (db) => new Set((await stored(db)).map((row) => row.id));
// Moves a row back in time: written a day before it was bought `ago`, or before `ago` while it still waits.
const age = (db, id, ago) => db.query(`update zipmori_private.shopping_items set created_at = now() - $2::interval - interval '1 day',
  bought_at = case when bought_at is null then null else now() - $2::interval end where id = $1`, [id, ago]);
// A line bought `ago`, kept directly.
const boughtLine = async (db, home, title, ago, by = owner, id = randomUUID()) => (await db.query(`insert into zipmori_private.shopping_items
    (id, household_id, title, created_by, created_at, bought_by, bought_at)
  values ($5, $1, $2, $4, now() - $3::interval - interval '1 day', $4, now() - $3::interval) returning id`, [home, title, ago, by, id])).rows[0].id;
// Ids in a known order, for rows that are alike in everything else. Stored the later one first, so that only a rule
// puts the earlier one first.
const [earlier, latter] = ['00000000-0000-4000-9000-000000000001', '00000000-0000-4000-9000-000000000002'];

const empty = { supplies: [], items: [], bought: [] };

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '장보기 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await setToday(db, today);
  return { db, home, other };
}

test('the list: consumables due within a week or late, the soonest first; then the written lines, the oldest first; what was bought stays a week', async (t) => {
  const { db, home, other } = await family(t);
  assert.deepEqual(await list(db, guest, home), empty);

  const purifier = await thing(db, owner, home, '공기청정기');
  const washer = await thing(db, owner, home, '세탁기');
  const scent = await supply(db, owner, home, purifier, '탈취 필터', day(7));
  const late = await supply(db, owner, home, purifier, '헤파 필터', day(-1), { model: 'H13', url: 'https://example.com/filter' });
  const later = await supply(db, owner, home, purifier, '프리 필터', day(8));
  const onTheDay = await supply(db, member, home, washer, '세탁조 클리너', day(0));
  // Two of one name on one day, in an order only their ids tell; the other one of that day would come first by id.
  const made = [await supply(db, owner, home, purifier, '가습 필터', day(7)), await supply(db, owner, home, washer, '가습 필터', day(7))];
  const first = '00000000-0000-4000-9000-000000000000';
  await db.query('update public.consumables set id = $2 where id = $1', [scent, first]);
  await db.query('update public.consumables set id = $2 where id = $1', [made[0], latter]);
  await db.query('update public.consumables set id = $2 where id = $1', [made[1], earlier]);
  const twins = [earlier, latter];
  const row = (consumable, title, item, offset, status, extra = {}) => ({ consumable_id: consumable, round: 1, title, item_name: item,
    next_replace_on: day(offset), days_left: offset, status, model_number: null, purchase_url: null, ...extra });

  let now = await list(db, member, home);
  assert.deepEqual(now.supplies.map((entry) => Object.keys(entry).sort()), Array(5).fill(
    ['consumable_id', 'days_left', 'item_name', 'model_number', 'next_replace_on', 'purchase_url', 'round', 'status', 'title']));
  // Late, then the day itself, then a week away: among those of one day by name, and of one name by id. Eight days away is not listed.
  assert.deepEqual(now.supplies.map((entry) => entry.consumable_id), [late, onTheDay, ...twins, first]);
  assert.deepEqual(now.supplies[0], row(late, '헤파 필터', '공기청정기', -1, 'OVERDUE', { model_number: 'H13', purchase_url: 'https://example.com/filter' }));
  assert.deepEqual(now.supplies[1], row(onTheDay, '세탁조 클리너', '세탁기', 0, 'DUE_SOON'));
  assert.deepEqual(now.supplies[2], row(earlier, '가습 필터', '세탁기', 7, 'DUE_SOON'));
  assert.deepEqual(now.supplies[3], row(latter, '가습 필터', '공기청정기', 7, 'DUE_SOON'));
  assert.deepEqual(now.supplies[4], row(first, '탈취 필터', '공기청정기', 7, 'DUE_SOON'));
  assert.deepEqual([now.items, now.bought], [[], []]);
  // The order is the rule's, however the rows are found: the index they are usually read by gives those of one day
  // and name by id already. Read as they are stored, the later one comes first unless the rule puts them.
  const asStored = ['enable_seqscan = on', 'enable_indexscan = off', 'enable_indexonlyscan = off', 'enable_bitmapscan = off',
    'enable_hashjoin = off', 'plan_cache_mode = force_custom_plan'];
  await db.exec(asStored.map((setting) => `set ${setting}`).join('; '));
  assert.deepEqual((await db.query('select id from public.consumables where household_id = $1 and name = $2', [home, '가습 필터']))
    .rows.map((entry) => entry.id), [latter, earlier], 'read as stored, the two come the later one first');
  assert.deepEqual((await list(db, member, home)).supplies.map((entry) => entry.consumable_id), [late, onTheDay, ...twins, first]);
  await db.exec(asStored.map((setting) => `reset ${setting.split(' ')[0]}`).join('; '));
  // The household's day decides it: a day later the one eight days away has come within the week.
  await setToday(db, day(1));
  now = await list(db, member, home);
  assert.deepEqual(now.supplies.map((entry) => [entry.consumable_id, entry.days_left, entry.status]), [[late, -2, 'OVERDUE'], [onTheDay, -1, 'OVERDUE'],
    [twins[0], 6, 'DUE_SOON'], [twins[1], 6, 'DUE_SOON'], [first, 6, 'DUE_SOON'], [later, 7, 'DUE_SOON']]);
  await setToday(db, today);

  // Written lines: the oldest first, and of one moment by id.
  const milk = await add(db, member, home, '우유');
  const eggs = await add(db, guest, home, '달걀 한 판');
  const soap = await add(db, owner, home, '주방 세제');
  // Three of one moment, written and stored in the order of their names. Their ids are in another order than that,
  // which is also the order of the index they are found by, and than its reverse: only the rule puts them by id.
  const trio = [];
  for (const title of ['휴지', '휴지통 봉투', '흑설탕']) trio.push((await add(db, owner, home, title)).id);
  const [fifth, sixth, seventh] = [5, 6, 7].map((place) => `00000000-0000-4000-9000-00000000000${place}`);
  await db.exec('begin');
  await age(db, soap.id, '3 hours');
  await age(db, milk.id, '2 hours');
  for (const [index, id] of [[0, sixth], [1, fifth], [2, seventh]]) {
    await db.query('update zipmori_private.shopping_items set id = $2 where id = $1', [trio[index], id]);
    await age(db, id, '1 hour');
  }
  await db.exec('commit');
  now = await list(db, owner, home);
  assert.deepEqual(now.items.map((entry) => Object.keys(entry).sort()), Array(6).fill(['created_at', 'created_by', 'id', 'title']));
  assert.deepEqual(now.items.map((entry) => entry.id), [soap.id, milk.id, fifth, sixth, seventh, eggs.id]);
  assert.deepEqual(now.items.slice(2, 5).map((entry) => entry.title), ['휴지통 봉투', '휴지', '흑설탕']);
  assert.deepEqual(now.items.map((entry) => [entry.title, entry.created_by]).slice(0, 2), [['주방 세제', owner], ['우유', member]]);
  assert.deepEqual([now.items[5].title, now.items[5].created_by], ['달걀 한 판', guest]);
  assert.ok(now.items.every((entry, index) => index === 0 || now.items[index - 1].created_at <= entry.created_at));
  assert.equal(now.supplies.length, 5, 'the consumables stand beside them');

  // Bought: the last seven days to the moment, the latest first, and of one moment by id.
  await db.exec('begin');
  const edge = await boughtLine(db, home, '딱 일주일 전', '7 days', member);
  const past = await boughtLine(db, home, '일주일 넘음', '7 days 00:00:00.000001');
  const yesterday = [await boughtLine(db, home, '어제 산 것', '1 day', owner, latter), await boughtLine(db, home, '어제 산 것 둘', '1 day', owner, earlier)].reverse();
  assert.deepEqual(yesterday, [earlier, latter]);
  const theirs = await boughtLine(db, other, '남의 것', '1 hour', outsider);
  now = await list(db, owner, home);
  await db.exec('commit');
  assert.deepEqual(now.bought.map((entry) => Object.keys(entry).sort()), Array(3).fill(['bought_at', 'bought_by', 'consumable_id', 'id', 'stored', 'title']));
  assert.deepEqual(now.bought.map((entry) => entry.id), [...yesterday, edge]);
  assert.deepEqual({ ...now.bought[2], bought_at: null }, { id: edge, title: '딱 일주일 전', consumable_id: null, bought_by: member, stored: false, bought_at: null });
  assert.ok(now.bought[2].bought_at < now.bought[0].bought_at);
  assert.equal(now.items.length, 6, 'what waits is not among the bought');
  assert.deepEqual((await list(db, outsider, other)).bought.map((entry) => entry.id), [theirs], 'each household its own');
  assert.ok((await ids(db)).has(past), 'kept, but no longer shown');

  // Thirty at most: the latest ones, and of two bought at one moment the one that comes first.
  const [third, fourth] = ['00000000-0000-4000-9000-000000000003', '00000000-0000-4000-9000-000000000004'];
  await db.exec('begin');
  for (let minutes = 1; minutes <= 29; minutes += 1) await boughtLine(db, home, `산 것 ${minutes}`, `${minutes} minutes`);
  await boughtLine(db, home, '서른한 번째', '30 minutes', owner, fourth);
  await boughtLine(db, home, '산 것 30', '30 minutes', owner, third);
  await db.exec('commit');
  now = await list(db, owner, home);
  assert.deepEqual(now.bought.map((entry) => entry.title), Array.from({ length: 30 }, (_, index) => `산 것 ${index + 1}`));
  assert.ok(now.bought.every((entry, index) => index === 0 || now.bought[index - 1].bought_at > entry.bought_at));
  assert.equal(now.bought[29].id, third);
});

test('a consumable leaves the list once its part is bought for the round now due, and asks again for the next round', async (t) => {
  const { db, home, other } = await family(t);
  const purifier = await thing(db, owner, home, '공기청정기');
  const filter = await supply(db, owner, home, purifier, '헤파 필터', day(-3));
  const spare = await supply(db, owner, home, purifier, '프리 필터', day(30));
  assert.deepEqual((await list(db, owner, home)).supplies.map((row) => [row.consumable_id, row.round]), [[filter, 1]]);

  // A round the consumable is not in is refused.
  await assert.rejects(buySupply(db, member, home, filter, 2), code('PT409', 'ROUND_CHANGED'));
  const request = randomUUID();
  const mark = await buySupply(db, member, home, filter, 1, request);
  assert.deepEqual(Object.keys(mark).sort(), ['bought', 'consumable_id', 'household_id', 'id', 'title']);
  assert.deepEqual({ ...mark, id: null }, { household_id: home, id: null, title: null, consumable_id: filter, bought: true });
  assert.deepEqual(await buySupply(db, member, home, filter, 1, request), mark, 'the same request answers the same');
  await assert.rejects(buySupply(db, guest, home, filter, 1), code('PT409', 'ALREADY_BOUGHT'));
  assert.deepEqual(await stored(db), [{ id: mark.id, household_id: home, title: null, consumable_id: filter, round: 1, created_by: member,
    bought_by: member, bought: true }]);

  let now = await list(db, guest, home);
  assert.deepEqual([now.supplies, now.items], [[], []]);
  assert.deepEqual(now.bought.map((row) => Object.keys(row).sort()), [['bought_at', 'bought_by', 'consumable_id', 'id', 'stored', 'title']]);
  assert.deepEqual(now.bought.map((row) => ({ ...row, bought_at: null })), [{ id: mark.id, title: '헤파 필터', consumable_id: filter, bought_by: member, stored: null, bought_at: null }]);
  assert.ok(now.bought[0].bought_at);
  // It is called by the consumable's name as it is now.
  await db.query('update public.consumables set name = $2 where id = $1', [filter, '헤파 필터 H13']);
  assert.deepEqual((await list(db, guest, home)).bought.map((row) => row.title), ['헤파 필터 H13']);

  // A mark is something bought: it is not bought again as a line nor taken off, only put back. Then the consumable asks again.
  await assert.rejects(buy(db, owner, home, mark.id), code('PT409', 'ALREADY_BOUGHT'));
  await assert.rejects(takeOff(db, owner, home, mark.id), code('PT409', 'ALREADY_BOUGHT'));
  const returning = randomUUID();
  const back = await putBack(db, guest, home, mark.id, returning);
  assert.deepEqual(back, { household_id: home, id: mark.id, title: null, consumable_id: filter, bought: false });
  assert.deepEqual(await putBack(db, guest, home, mark.id, returning), back);
  await assert.rejects(putBack(db, guest, home, mark.id), code('PT404', 'NOT_FOUND'));
  assert.deepEqual(await stored(db), []);
  now = await list(db, owner, home);
  assert.deepEqual([now.supplies.map((row) => row.consumable_id), now.bought], [[filter], []]);

  // Bought again, then replaced: the next round is not due yet, and what was bought stays among the bought.
  const again = await buySupply(db, owner, home, filter, 1);
  assert.notEqual(again.id, mark.id);
  await replace(db, guest, home, filter, 1);
  now = await list(db, owner, home);
  assert.deepEqual([now.supplies, now.bought.map((row) => row.id)], [[], [again.id]]);
  // When the next round comes due it asks again: the mark of the round before does not answer for it.
  await db.query('update public.consumables set next_replace_on = $2 where id = $1', [filter, day(7)]);
  assert.deepEqual((await list(db, owner, home)).supplies.map((row) => [row.consumable_id, row.round, row.status]), [[filter, 2, 'DUE_SOON']]);
  await assert.rejects(buySupply(db, owner, home, filter, 1), code('PT409', 'ROUND_CHANGED'));
  await assert.rejects(buySupply(db, owner, home, filter, 3), code('PT409', 'ROUND_CHANGED'));
  const second = await buySupply(db, guest, home, filter, 2);
  now = await list(db, owner, home);
  assert.deepEqual([now.supplies, now.bought.map((row) => [row.id, row.bought_by])], [[], [[second.id, guest], [again.id, owner]]]);
  assert.deepEqual((await stored(db)).map((row) => [row.id, row.round]), [[again.id, 1], [second.id, 2]]);

  // A part can be said to be bought before its replacement is due: it then does not ask for this round.
  const early = await buySupply(db, owner, home, spare, 1);
  await db.query('update public.consumables set next_replace_on = $2 where id = $1', [spare, day(-1)]);
  assert.deepEqual((await list(db, owner, home)).supplies, []);
  await putBack(db, owner, home, early.id);
  assert.deepEqual((await list(db, owner, home)).supplies.map((row) => row.consumable_id), [spare]);

  // A deleted consumable is not on the list, nor is its mark; nothing is bought for it any more.
  const last = await buySupply(db, owner, home, spare, 1);
  await discard(db, owner, home, spare);
  now = await list(db, owner, home);
  assert.deepEqual([now.supplies, now.bought.map((row) => row.id)], [[], [second.id, again.id]]);
  await assert.rejects(buySupply(db, owner, home, spare, 1), code('PT404', 'NOT_FOUND'));
  assert.ok((await ids(db)).has(last.id), 'its mark is kept until it is old');

  // Another household's consumable is not found from here, nor is its mark, nor one that does not exist.
  const theirThing = await thing(db, outsider, other, '정수기');
  const theirs = await supply(db, outsider, other, theirThing, '정수 필터', day(-1));
  await assert.rejects(buySupply(db, owner, home, theirs, 1), code('PT404', 'NOT_FOUND'));
  await assert.rejects(buySupply(db, owner, home, randomUUID(), 1), code('PT404', 'NOT_FOUND'));
  assert.deepEqual((await list(db, outsider, other)).supplies.map((row) => row.consumable_id), [theirs]);
  assert.deepEqual((await list(db, owner, home)).supplies, [], 'each household its own');
  const theirMark = await buySupply(db, outsider, other, theirs, 1);
  await assert.rejects(putBack(db, owner, home, theirMark.id), code('PT404', 'NOT_FOUND'));
  now = await list(db, outsider, other);
  assert.deepEqual([now.supplies, now.bought.map((row) => [row.id, row.title])], [[], [[theirMark.id, '정수 필터']]]);
  assert.deepEqual((await list(db, owner, home)).bought.map((row) => row.id), [second.id, again.id]);
});

test('a written line is bought, put back and taken off, each only from the state it needs', async (t) => {
  const { db, home, other } = await family(t);
  const request = randomUUID();
  const milk = await add(db, member, home, ' \t우유 두 팩\n ', request);
  assert.deepEqual(Object.keys(milk).sort(), ['bought', 'consumable_id', 'household_id', 'id', 'title']);
  assert.deepEqual({ ...milk, id: null }, { household_id: home, id: null, title: '우유 두 팩', consumable_id: null, bought: false });
  assert.deepEqual(await add(db, member, home, ' \t우유 두 팩\n ', request), milk, 'the same request answers the same');
  const line = (changes = {}) => ({ id: milk.id, household_id: home, title: '우유 두 팩', consumable_id: null, round: null, created_by: member,
    bought_by: null, bought: false, ...changes });
  assert.deepEqual(await stored(db), [line()]);
  let now = await list(db, owner, home);
  assert.deepEqual(now.items.map((row) => Object.keys(row).sort()), [['created_at', 'created_by', 'id', 'title']]);
  assert.deepEqual(now.items.map((row) => ({ ...row, created_at: null })), [{ id: milk.id, title: '우유 두 팩', created_by: member, created_at: null }]);
  assert.deepEqual([now.supplies, now.bought], [[], []]);
  const written = now.items[0].created_at;
  assert.ok(written);

  // Still to buy: there is nothing to put back.
  await assert.rejects(putBack(db, owner, home, milk.id), code('PT409', 'NOT_BOUGHT'));
  const buying = randomUUID();
  const boughtMilk = await buy(db, guest, home, milk.id, buying);
  assert.deepEqual(boughtMilk, { ...milk, bought: true });
  assert.deepEqual(await buy(db, guest, home, milk.id, buying), boughtMilk);
  assert.deepEqual(await stored(db), [line({ bought_by: guest, bought: true })]);
  now = await list(db, member, home);
  assert.deepEqual(now.items, []);
  assert.deepEqual(now.bought.map((row) => ({ ...row, bought_at: null })), [{ id: milk.id, title: '우유 두 팩', consumable_id: null, bought_by: guest, stored: false, bought_at: null }]);
  assert.ok(now.bought[0].bought_at >= written);
  // Bought: it is neither bought again nor taken off.
  await assert.rejects(buy(db, owner, home, milk.id), code('PT409', 'ALREADY_BOUGHT'));
  await assert.rejects(takeOff(db, owner, home, milk.id), code('PT409', 'ALREADY_BOUGHT'));
  assert.deepEqual(await stored(db), [line({ bought_by: guest, bought: true })]);

  // Put back: it waits where it was, with its writer and no buyer.
  const returning = randomUUID();
  const back = await putBack(db, owner, home, milk.id, returning);
  assert.deepEqual(back, milk);
  assert.deepEqual(await putBack(db, owner, home, milk.id, returning), back);
  assert.deepEqual(await stored(db), [line()]);
  now = await list(db, member, home);
  assert.deepEqual([now.items, now.bought], [[{ id: milk.id, title: '우유 두 팩', created_by: member, created_at: written }], []]);

  // Bought, and the same name written again meanwhile: the one already waiting stands for it, whatever its capitals.
  await buy(db, owner, home, milk.id);
  const milkAgain = await add(db, owner, home, '우유 두 팩');
  await assert.rejects(putBack(db, guest, home, milk.id), code('PT409', 'ALREADY_LISTED'));
  const tea = await add(db, owner, home, 'Green Tea');
  await buy(db, owner, home, tea.id);
  const teaAgain = await add(db, owner, home, 'GREEN tea');
  await assert.rejects(putBack(db, guest, home, tea.id), code('PT409', 'ALREADY_LISTED'));
  assert.deepEqual((await stored(db)).map((row) => [row.title, row.bought]), [['우유 두 팩', true], ['우유 두 팩', false], ['Green Tea', true], ['GREEN tea', false]]);

  // Taken off: nothing is left of it.
  const removing = randomUUID();
  assert.deepEqual(await takeOff(db, guest, home, milkAgain.id, removing), { household_id: home, id: milkAgain.id, removed: true });
  assert.deepEqual(await takeOff(db, guest, home, milkAgain.id, removing), { household_id: home, id: milkAgain.id, removed: true });
  assert.ok(!(await ids(db)).has(milkAgain.id));
  for (const run of [buy, putBack, takeOff]) await assert.rejects(run(db, guest, home, milkAgain.id), code('PT404', 'NOT_FOUND'));
  // Now the bought one can wait again; the other name still cannot.
  assert.deepEqual(await putBack(db, guest, home, milk.id), milk);
  await assert.rejects(putBack(db, guest, home, tea.id), code('PT409', 'ALREADY_LISTED'));

  // Another household's line is not found from here, bought or not; nor is one that does not exist.
  const theirs = await add(db, outsider, other, '휴지');
  for (const id of [theirs.id, randomUUID()]) {
    for (const run of [buy, putBack, takeOff]) await assert.rejects(run(db, owner, home, id), code('PT404', 'NOT_FOUND'));
  }
  await buy(db, outsider, other, theirs.id);
  for (const run of [buy, putBack, takeOff]) await assert.rejects(run(db, owner, home, theirs.id), code('PT404', 'NOT_FOUND'));
  assert.deepEqual((await list(db, outsider, other)).bought.map((row) => row.id), [theirs.id]);
  assert.deepEqual((await stored(db)).map((row) => [row.title, row.bought]), [['우유 두 팩', false], ['Green Tea', true], ['GREEN tea', false], ['휴지', true]]);
  assert.equal(teaAgain.title, 'GREEN tea');
});

test('a line is one line of 1 to 60 letters, written once among those still to buy; the list holds a hundred of them', async (t) => {
  const { db, home, other } = await family(t);
  const invalid = code('22023', 'VALIDATION_ERROR');
  for (const title of [null, '', '  \n ', '가'.repeat(61), '우유\n두 팩', '우유\t두 팩', '우유\u0007']) {
    await assert.rejects(add(db, owner, home, title), invalid, JSON.stringify(title));
  }
  await assert.rejects(add(db, owner, null, '우유'), invalid);
  await assert.rejects(add(db, owner, home, '우유', null), invalid);
  assert.deepEqual(await stored(db), []);
  assert.equal((await add(db, owner, home, `  ${'가'.repeat(60)}  `)).title, '가'.repeat(60));
  assert.equal((await add(db, owner, home, '가')).title, '가');

  // Once among those still to buy, whatever its capitals and the blanks around it; each household its own.
  const milk = await add(db, owner, home, 'Milk');
  for (const title of ['Milk', '  Milk ', 'MILK', 'milk']) {
    await assert.rejects(add(db, member, home, title), code('PT409', 'ALREADY_LISTED'), title);
  }
  assert.equal((await add(db, outsider, other, 'Milk')).household_id, other);
  // Once it is bought the name can be written again.
  await buy(db, owner, home, milk.id);
  const next = await add(db, member, home, 'milk');
  assert.equal(next.title, 'milk');

  for (const run of [buy, putBack, takeOff]) {
    await assert.rejects(run(db, owner, null, next.id), invalid);
    await assert.rejects(run(db, owner, home, null), invalid);
    await assert.rejects(run(db, owner, home, next.id, null), invalid);
  }
  const item = await thing(db, owner, home);
  const filter = await supply(db, owner, home, item, '필터', day(0));
  const spare = await supply(db, owner, home, item, '예비 필터', day(0));
  for (const [household, consumable, round] of [[null, filter, 1], [home, null, 1], [home, filter, null], [home, filter, 0], [home, filter, -1]]) {
    await assert.rejects(buySupply(db, owner, household, consumable, round), invalid, JSON.stringify([!!household, !!consumable, round]));
  }
  await assert.rejects(buySupply(db, owner, home, filter, 1, null), invalid);
  assert.equal((await stored(db)).length, 5);

  // The table refuses what the commands refuse. Each row here is wrong in one way only.
  const row = (values) => {
    const input = { household: home, title: '우유', consumable: null, round: null, created: 'now()', bought: 'null', ...values };
    return db.query(`insert into zipmori_private.shopping_items (household_id, title, consumable_id, consumable_round, created_at, bought_at)
      values ($1, $2, $3, $4, ${input.created}, ${input.bought})`, [input.household, input.title, input.consumable, input.round]);
  };
  const mark = { title: null, consumable: filter, round: 1, bought: 'now()' };
  const refused = code('23514');
  await assert.rejects(row({ title: ' 우유' }), refused);
  await assert.rejects(row({ title: '우유 ' }), refused);
  await assert.rejects(row({ title: '' }), refused);
  await assert.rejects(row({ title: '가'.repeat(61) }), refused);
  await assert.rejects(row({ title: '우유\n두 팩' }), refused);
  await assert.rejects(row({ title: null }), refused, 'a written line has a name');
  await assert.rejects(row({ round: 1 }), refused, 'and no round');
  await assert.rejects(row({ ...mark, title: '필터' }), refused, 'a mark has no name of its own');
  await assert.rejects(row({ ...mark, round: null }), refused, 'it says its round');
  await assert.rejects(row({ ...mark, round: 0 }), refused);
  await assert.rejects(row({ ...mark, bought: 'null' }), refused, 'and is always something bought');
  await assert.rejects(row({ bought: "now() - interval '1 microsecond'" }), refused, 'nothing is bought before it is written');
  await assert.rejects(row({ title: 'MILK' }), code('23505'), 'one line still to buy per name');
  const theirThing = await thing(db, outsider, other, '정수기');
  const theirs = await supply(db, outsider, other, theirThing, '정수 필터', day(0));
  await assert.rejects(row({ ...mark, consumable: theirs }), code('23503'), 'a consumable of this household');
  await assert.rejects(row({ ...mark, consumable: randomUUID() }), code('23503'));
  assert.equal((await stored(db)).length, 5);
  // And it takes what they take: the longest and the shortest name, something bought the moment it is written, a mark.
  await row({ title: '나'.repeat(60) });
  await row({ title: '나' });
  await row({ title: '다', bought: 'now()' });
  await row(mark);
  await assert.rejects(row(mark), code('23505'), 'a part is bought once for a round');
  await row({ ...mark, round: 2 });
  assert.equal((await stored(db)).length, 10);

  // A hundred lines still to buy, and no more: neither written nor put back.
  const waiting = async () => (await stored(db)).filter((line) => line.household_id === home && !line.bought).length;
  await db.query(`insert into zipmori_private.shopping_items (household_id, title) select $1, '줄 ' || n from generate_series(1, $2::int) n`,
    [home, 99 - await waiting()]);
  const hundredth = await add(db, owner, home, '백 번째');
  assert.equal(await waiting(), 100);
  assert.equal((await list(db, owner, home)).items.length, 100);
  await assert.rejects(add(db, owner, home, '백한 번째'), code('PT409', 'LIST_FULL'));
  const [{ id: boughtOne }] = (await stored(db)).filter((line) => line.title === '다');
  await assert.rejects(putBack(db, owner, home, boughtOne), code('PT409', 'LIST_FULL'));
  // A name that already waits is said first.
  await assert.rejects(add(db, owner, home, '백 번째'), code('PT409', 'ALREADY_LISTED'));
  await assert.rejects(putBack(db, owner, home, milk.id), code('PT409', 'ALREADY_LISTED'));
  // A part of a consumable is not a line: it is bought and put back all the same.
  const part = await buySupply(db, owner, home, spare, 1);
  assert.equal((await putBack(db, owner, home, part.id)).bought, false);
  assert.equal(await waiting(), 100);
  // What is bought or taken off makes room; another household's lines do not count.
  await buy(db, owner, home, hundredth.id);
  assert.equal((await add(db, owner, home, '백한 번째')).title, '백한 번째');
  await assert.rejects(putBack(db, owner, home, hundredth.id), code('PT409', 'LIST_FULL'));
  await takeOff(db, owner, home, next.id);
  assert.equal((await putBack(db, owner, home, hundredth.id)).bought, false);
  assert.equal(await waiting(), 100);
  assert.equal((await add(db, outsider, other, '우유')).title, '우유');
});

test('only the active members of the household read and change its list', async (t) => {
  const { db, home, other } = await family(t);
  const item = await thing(db, owner, home);
  const filter = await supply(db, owner, home, item, '필터', day(0));
  const spare = await supply(db, owner, home, item, '예비 필터', day(0));
  const milk = await add(db, guest, home, '우유');
  const eggs = await add(db, guest, home, '달걀');
  await buy(db, guest, home, eggs.id);
  const mark = await buySupply(db, guest, home, filter, 1);
  const before = await stored(db);
  const forbidden = code('42501');
  for (const user of [outsider, null]) {
    const refused = user ? code('42501', 'FORBIDDEN') : forbidden;
    await assert.rejects(list(db, user, home), forbidden);
    await assert.rejects(add(db, user, home, '휴지'), refused);
    await assert.rejects(buy(db, user, home, milk.id), refused);
    await assert.rejects(buySupply(db, user, home, spare, 1), refused);
    await assert.rejects(putBack(db, user, home, eggs.id), refused);
    await assert.rejects(putBack(db, user, home, mark.id), refused);
    await assert.rejects(takeOff(db, user, home, milk.id), refused);
  }
  assert.deepEqual(await stored(db), before);
  await assert.rejects(list(db, outsider, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(list(db, owner, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(list(db, owner, randomUUID()), code('42501', 'NOT_MEMBER'));
  assert.deepEqual(await list(db, outsider, other), empty, 'their own household has its own list');

  // Someone who left reads and changes nothing more, and the lines they wrote and bought no longer name them.
  const people = async () => {
    const now = await list(db, owner, home);
    return [now.items.map((row) => [row.title, row.created_by]), now.bought.map((row) => [row.title, row.bought_by])];
  };
  const request = randomUUID();
  await add(db, guest, home, '휴지', request);
  assert.deepEqual(await people(), [[['우유', guest], ['휴지', guest]], [['필터', guest], ['달걀', guest]]]);
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  await assert.rejects(list(db, guest, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(add(db, guest, home, '세제'), code('42501', 'FORBIDDEN'));
  await assert.rejects(add(db, guest, home, '휴지', request), code('42501', 'FORBIDDEN'), 'nor is an old answer read again');
  await assert.rejects(buy(db, guest, home, milk.id), code('42501', 'FORBIDDEN'));
  await assert.rejects(buySupply(db, guest, home, spare, 1), code('42501', 'FORBIDDEN'));
  await assert.rejects(putBack(db, guest, home, eggs.id), code('42501', 'FORBIDDEN'));
  await assert.rejects(takeOff(db, guest, home, milk.id), code('42501', 'FORBIDDEN'));
  await addMember(db, other, guest, outsider);
  assert.deepEqual(await people(), [[['우유', null], ['휴지', null]], [['필터', null], ['달걀', null]]]);
  assert.deepEqual(await list(db, guest, other), empty, 'belonging to another household shows them nothing of this one');
  assert.deepEqual((await stored(db)).map((row) => [row.created_by, row.bought_by]), [[guest, null], [guest, guest], [guest, guest], [guest, null]],
    'kept in the rows: they are named again if they come back');
  await addMember(db, home, guest);
  assert.deepEqual(await people(), [[['우유', guest], ['휴지', guest]], [['필터', guest], ['달걀', guest]]]);

  // The app's roles reach the list only through the commands.
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const [{ any }] = (await db.query("select has_table_privilege($1, 'zipmori_private.shopping_items', 'SELECT,INSERT,UPDATE,DELETE') as any", [role])).rows;
    assert.equal(any, false, role);
  }
  await asUser(db, owner, () => assert.rejects(db.query('select * from zipmori_private.shopping_items'), forbidden));
  await asUser(db, owner, () => assert.rejects(db.query('select zipmori_private.drop_old_shopping($1)', [home]), forbidden));
  await asUser(db, owner, () => assert.rejects(db.query("select zipmori_private.check_shopping_room($1, '우유')", [home]), forbidden));
  await asUser(db, owner, () => assert.rejects(db.query("select zipmori_private.shopping_title('우유')"), forbidden));
});

test('a request sent again with anything changed is refused; sent again as it was, it answers the same', async (t) => {
  const { db, home, other } = await family(t);
  await addMember(db, other, owner, outsider);
  const conflict = code('PT409', 'CONFLICT');
  const item = await thing(db, owner, home);
  const filter = await supply(db, owner, home, item, '필터', day(0));
  const spare = await supply(db, owner, home, item, '예비 필터', day(0));
  const stranger = randomUUID();

  const adding = randomUUID();
  const milk = await add(db, owner, home, '우유', adding);
  for (const [household, title] of [[other, '우유'], [home, '우유 '], [home, '두유']]) {
    await assert.rejects(add(db, owner, household, title, adding), conflict, JSON.stringify([household === other, title]));
  }
  assert.deepEqual(await add(db, owner, home, '우유', adding), milk);
  await assert.rejects(add(db, member, home, '우유', adding), code('PT409', 'ALREADY_LISTED'), "another person's request is another request");
  const eggs = await add(db, owner, home, '달걀');

  const buying = randomUUID();
  const bought = await buy(db, owner, home, milk.id, buying);
  for (const [household, id] of [[other, milk.id], [home, eggs.id], [home, stranger]]) {
    await assert.rejects(buy(db, owner, household, id, buying), conflict, JSON.stringify([household === other, id === milk.id, id === stranger]));
  }
  assert.deepEqual(await buy(db, owner, home, milk.id, buying), bought);

  const marking = randomUUID();
  const mark = await buySupply(db, owner, home, filter, 1, marking);
  for (const [household, consumable, round] of [[other, filter, 1], [home, spare, 1], [home, filter, 2]]) {
    await assert.rejects(buySupply(db, owner, household, consumable, round, marking), conflict, JSON.stringify([household === other, consumable === filter, round]));
  }
  assert.deepEqual(await buySupply(db, owner, home, filter, 1, marking), mark);

  const returning = randomUUID();
  const back = await putBack(db, owner, home, milk.id, returning);
  for (const [household, id] of [[other, milk.id], [home, mark.id], [home, stranger]]) {
    await assert.rejects(putBack(db, owner, household, id, returning), conflict, JSON.stringify([household === other, id === milk.id, id === stranger]));
  }
  assert.deepEqual(await putBack(db, owner, home, milk.id, returning), back);

  const removing = randomUUID();
  const removed = await takeOff(db, owner, home, eggs.id, removing);
  for (const [household, id] of [[other, eggs.id], [home, milk.id], [home, stranger]]) {
    await assert.rejects(takeOff(db, owner, household, id, removing), conflict, JSON.stringify([household === other, id === eggs.id, id === stranger]));
  }
  assert.deepEqual(await takeOff(db, owner, home, eggs.id, removing), removed);
  assert.deepEqual((await stored(db)).map((row) => [row.id, row.bought]), [[milk.id, false], [mark.id, true]]);

  // An answer is the one given then, whatever became of the line since.
  await takeOff(db, owner, home, milk.id);
  await putBack(db, owner, home, mark.id);
  assert.deepEqual(await stored(db), []);
  assert.deepEqual(await add(db, owner, home, '우유', adding), milk);
  assert.deepEqual(await buy(db, owner, home, milk.id, buying), bought);
  assert.deepEqual(await putBack(db, owner, home, milk.id, returning), back);
  assert.deepEqual(await buySupply(db, owner, home, filter, 1, marking), mark);
  assert.deepEqual(await stored(db), [], 'and nothing is done twice');

  // One request id is kept apart for each command: each does its own work with it.
  const shared = randomUUID();
  const line = await add(db, owner, home, '휴지', shared);
  assert.deepEqual(await buy(db, owner, home, line.id, shared), { ...line, bought: true });
  assert.deepEqual(await putBack(db, owner, home, line.id, shared), line);
  assert.deepEqual(await takeOff(db, owner, home, line.id, shared), { household_id: home, id: line.id, removed: true });
  assert.equal((await buySupply(db, owner, home, spare, 1, shared)).consumable_id, spare);
  assert.deepEqual((await stored(db)).map((row) => row.consumable_id), [spare]);
});

test('what was bought over thirty days ago is dropped as the list is used; a part bought for a round still open is kept', async (t) => {
  const { db, home, other } = await family(t);
  const item = await thing(db, owner, home);
  // Five consumables whose replacement is late: one for each thing that can become of a mark, and one left unbought.
  const parts = {};
  for (const name of ['waiting', 'replaced', 'gone', 'recent', 'another']) parts[name] = await supply(db, owner, home, item, `필터 ${name}`, day(-40));

  const old = await add(db, owner, home, '오래전에 산 것');
  await buy(db, owner, home, old.id);
  const open = await add(db, owner, home, '오래 기다리는 것');
  const spare = await add(db, owner, home, '잠깐 적은 것');
  const marks = {};
  for (const name of ['waiting', 'replaced', 'gone', 'recent']) marks[name] = (await buySupply(db, owner, home, parts[name], 1)).id;
  await replace(db, owner, home, parts.replaced, 1);
  await replace(db, owner, home, parts.recent, 1);
  await discard(db, owner, home, parts.gone);
  const theirs = await add(db, outsider, other, '남의 것');
  await buy(db, outsider, other, theirs.id);
  for (const [id, days] of [[old.id, 31], [open.id, 100], [marks.waiting, 60], [marks.replaced, 60], [marks.gone, 60], [marks.recent, 29], [theirs.id, 60]]) {
    await age(db, id, `${days} days`);
  }
  const all = [old.id, open.id, marks.waiting, marks.replaced, marks.gone, marks.recent, theirs.id];
  assert.deepEqual(await ids(db), new Set([...all, spare.id]));

  // Nothing bought over a week ago is shown, and the part bought for the round still open does not ask again.
  let now = await list(db, owner, home);
  assert.deepEqual([now.supplies.map((row) => row.consumable_id), now.items.map((row) => row.id), now.bought],
    [[parts.another], [open.id, spare.id], []]);
  // Reading drops nothing; nor do buying, putting back and taking off a line, nor an add that is refused.
  await buy(db, member, home, spare.id);
  await putBack(db, member, home, spare.id);
  await takeOff(db, member, home, spare.id);
  await assert.rejects(add(db, owner, home, '오래 기다리는 것'), code('PT409', 'ALREADY_LISTED'));
  assert.deepEqual(await ids(db), new Set(all));

  // Writing a line tidies up this household's list: the old written line, the marks of a round that is over and of a
  // deleted consumable. What still waits, a mark under thirty days old and the mark of the open round stay.
  const fresh = await add(db, member, home, '새 줄');
  assert.deepEqual(await ids(db), new Set([open.id, marks.waiting, marks.recent, theirs.id, fresh.id]));
  now = await list(db, owner, home);
  assert.deepEqual([now.supplies.map((row) => row.consumable_id), now.items.map((row) => row.id)], [[parts.another], [open.id, fresh.id]]);
  // The other household's list is tidied by its own use.
  const theirFresh = await add(db, outsider, other, '새 줄');
  assert.deepEqual(await ids(db), new Set([open.id, marks.waiting, marks.recent, fresh.id, theirFresh.id]));

  // To the moment: thirty days are kept, a moment more is not. Saying a part was bought tidies up as well.
  const edge = await add(db, owner, home, '딱 삼십 일');
  const past = await add(db, owner, home, '삼십 일 넘음');
  await buy(db, owner, home, edge.id);
  await buy(db, owner, home, past.id);
  await db.exec('begin');
  await age(db, edge.id, '30 days');
  await age(db, past.id, '30 days 00:00:00.000001');
  const mark = await buySupply(db, guest, home, parts.another, 1);
  await db.exec('commit');
  assert.deepEqual(await ids(db), new Set([open.id, marks.waiting, marks.recent, fresh.id, theirFresh.id, edge.id, mark.id]));
  // A refusal there drops nothing either.
  await age(db, edge.id, '31 days');
  await assert.rejects(buySupply(db, owner, home, parts.another, 1), code('PT409', 'ALREADY_BOUGHT'));
  await assert.rejects(buySupply(db, owner, home, parts.another, 2), code('PT409', 'ROUND_CHANGED'));
  assert.ok((await ids(db)).has(edge.id));

  // Once the open round is over its old mark goes too, with the line that has grown old meanwhile.
  await replace(db, owner, home, parts.waiting, 1);
  const last = await add(db, owner, home, '또 새 줄');
  assert.deepEqual(await ids(db), new Set([open.id, marks.recent, fresh.id, theirFresh.id, mark.id, last.id]));
});

// An account goes as account-purge does it (S18-D): the withdrawal, then after the 30 days the purge and the Auth user.
async function service(db, sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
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

test('the lines stay when the people who wrote and bought them leave or delete their accounts; a closed household keeps its list to itself', async (t) => {
  const { db, home, other } = await family(t);
  const item = await thing(db, owner, home);
  const filter = await supply(db, owner, home, item, '필터', day(0));
  const milk = await add(db, member, home, '우유');
  const eggs = await add(db, member, home, '달걀');
  await buy(db, member, home, eggs.id);
  const mark = await buySupply(db, member, home, filter, 1);
  const people = async () => {
    const now = await list(db, owner, home);
    return [now.items.map((row) => [row.title, row.created_by]), now.bought.map((row) => [row.title, row.bought_by])];
  };
  const kept = async (household = home) => (await stored(db)).filter((row) => row.household_id === household)
    .map((row) => [row.title, row.created_by, row.bought_by, row.bought]);
  assert.deepEqual(await people(), [[['우유', member]], [['필터', member], ['달걀', member]]]);

  await withdraw(db, member);
  assert.deepEqual(await people(), [[['우유', null]], [['필터', null], ['달걀', null]]], 'the lines stay; the person is no longer named');
  assert.deepEqual(await kept(), [['우유', member, null, false], ['달걀', member, member, true], [null, member, member, true]], 'kept until the account is deleted');
  await purge(db, member);
  assert.deepEqual(await kept(), [['우유', null, null, false], ['달걀', null, null, true], [null, null, null, true]]);
  assert.deepEqual(await people(), [[['우유', null]], [['필터', null], ['달걀', null]]]);
  // The others go on with them.
  await buy(db, guest, home, milk.id);
  await putBack(db, guest, home, eggs.id);
  await putBack(db, guest, home, mark.id);
  const now = await list(db, owner, home);
  assert.deepEqual([now.supplies.map((row) => row.consumable_id), now.items.map((row) => [row.title, row.created_by]), now.bought.map((row) => [row.title, row.bought_by])],
    [[filter], [['달걀', null]], [['우유', guest]]]);

  // The other household closes: nobody reads or changes its list any more.
  const theirThing = await thing(db, outsider, other, '정수기');
  const theirFilter = await supply(db, outsider, other, theirThing, '정수 필터', day(0));
  const tissue = await add(db, outsider, other, '휴지');
  const theirMark = await buySupply(db, outsider, other, theirFilter, 1);
  await withdraw(db, outsider);
  await assert.rejects(list(db, outsider, other), code('42501', 'NOT_MEMBER'));
  await assert.rejects(add(db, outsider, other, '세제'), code('42501', 'FORBIDDEN'));
  await assert.rejects(buy(db, outsider, other, tissue.id), code('42501', 'FORBIDDEN'));
  await assert.rejects(takeOff(db, outsider, other, tissue.id), code('42501', 'FORBIDDEN'));
  await assert.rejects(putBack(db, outsider, other, theirMark.id), code('42501', 'FORBIDDEN'));
  await assert.rejects(buySupply(db, outsider, other, theirFilter, 1), code('42501', 'FORBIDDEN'));
  assert.deepEqual(await kept(other), [['휴지', outsider, null, false], [null, outsider, outsider, true]]);
  // When that account is deleted its closed household goes, with its list.
  await purge(db, outsider);
  assert.deepEqual(await kept(other), []);
  assert.deepEqual(await kept(), [['우유', null, guest, true], ['달걀', null, null, false]]);
});

test('the commands are for signed-in members only, and the consumables already kept are left as they were', async (t) => {
  // Supabase grants new functions in public to anon, authenticated and service_role by default; the test platform
  // does not, so set that up first to see the migration take it back.
  const { db, applyRest } = await setupBefore(t, migration);
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await db.exec('alter default privileges in schema zipmori_private grant all on tables to anon, authenticated, service_role');
  await db.exec('alter default privileges in schema zipmori_private grant execute on functions to anon, authenticated, service_role');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '장보기 가족'));
  await setToday(db, today);
  const item = await thing(db, owner, home);
  const filter = await supply(db, owner, home, item, '헤파 필터', day(-2), { model: 'H13', url: 'https://example.com/filter' });
  const later = await supply(db, owner, home, item, '프리 필터', day(40));
  const consumables = async () => (await db.query('select * from public.consumables order by id')).rows;
  const before = await consumables();
  assert.equal(before.length, 2);
  await applyRest();
  assert.deepEqual(await consumables(), before);
  assert.deepEqual(await list(db, owner, home), { supplies: [{ consumable_id: filter, round: 1, title: '헤파 필터', item_name: '공기청정기',
    next_replace_on: day(-2), days_left: -2, status: 'OVERDUE', model_number: 'H13', purchase_url: 'https://example.com/filter' }], items: [], bought: [] });

  const flags = async (names) => (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      p.provolatile as volatility, pg_get_function_result(p.oid) as result,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'zipmori_private') and p.proname = any($1) order by 1`, [names])).rows;
  const command = { definer: true, config: ['search_path=""'], anon: false, signed_in: true, service: false, result: 'jsonb' };
  const helper = { definer: false, config: ['search_path=""'], anon: false, signed_in: false, service: false };
  assert.deepEqual(await flags(['add_shopping_item', 'buy_shopping_item', 'buy_consumable_supply', 'return_shopping_item', 'remove_shopping_item',
    'get_shopping_list', 'shopping_title', 'shopping_receipt', 'drop_old_shopping', 'check_shopping_room']), [
    { fn: 'add_shopping_item(uuid,uuid,text)', ...command, volatility: 'v' },
    { fn: 'buy_consumable_supply(uuid,uuid,uuid,integer)', ...command, volatility: 'v' },
    { fn: 'buy_shopping_item(uuid,uuid,uuid)', ...command, volatility: 'v' },
    { fn: 'get_shopping_list(uuid)', ...command, volatility: 's' },
    { fn: 'remove_shopping_item(uuid,uuid,uuid)', ...command, volatility: 'v' },
    { fn: 'return_shopping_item(uuid,uuid,uuid)', ...command, volatility: 'v' },
    { fn: 'zipmori_private.check_shopping_room(uuid,text)', ...helper, volatility: 's', result: 'void' },
    { fn: 'zipmori_private.drop_old_shopping(uuid)', ...helper, volatility: 'v', result: 'void' },
    { fn: 'zipmori_private.shopping_receipt(zipmori_private.shopping_items)', ...helper, volatility: 'i', result: 'jsonb' },
    { fn: 'zipmori_private.shopping_title(text)', ...helper, volatility: 'i', result: 'text' },
  ]);
  const [{ secured, policies }] = (await db.query(`select c.relrowsecurity as secured,
    (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c where c.oid = 'zipmori_private.shopping_items'::regclass`)).rows;
  assert.deepEqual({ secured, policies }, { secured: true, policies: 0 });
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const [{ any }] = (await db.query("select has_table_privilege($1, 'zipmori_private.shopping_items', 'SELECT,INSERT,UPDATE,DELETE') as any", [role])).rows;
    assert.equal(any, false, role);
  }
  // A household that is deleted takes its list with it, and so does a consumable its marks; a person who is deleted
  // leaves the lines, unnamed.
  assert.deepEqual((await db.query(`select c.conname as name, c.confdeltype as rule from pg_constraint c
    where c.conrelid = 'zipmori_private.shopping_items'::regclass and c.contype = 'f' order by 1`)).rows, [
    { name: 'shopping_items_bought_by_fkey', rule: 'n' }, { name: 'shopping_items_consumable', rule: 'c' },
    { name: 'shopping_items_created_by_fkey', rule: 'n' }, { name: 'shopping_items_household_id_fkey', rule: 'c' }]);
  const mark = await buySupply(db, owner, home, later, 1);
  const line = await add(db, owner, home, '우유');
  assert.deepEqual(await ids(db), new Set([mark.id, line.id]));
  await db.query('delete from public.consumables where id = $1', [later]);
  assert.deepEqual(await ids(db), new Set([line.id]));
});
