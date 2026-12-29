// S23-J-A: the household's week, as one family. What was done together this week so far and the week before: tasks
// finished, consumables replaced, deadlines renewed, things bought and added, thanks sent, the tasks done most often,
// the wishes that came true and the stickers that unlocked. Nobody is named, and every member reads the same numbers.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setupBefore } from './db-harness.mjs';

const migration = '20261224000500_family_news.sql';
// A Thursday on the household's calendar: this week began on Monday 2026-12-21, the week before on 2026-12-14.
const today = '2026-12-24';
const setToday = (db, on) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${on}'; $$;`);
const addDays = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
// A moment on the clock of a household in Seoul; the first moment of this week, and the last one of the week before.
const kst = (day, time = '12:00:00') => `${day}T${time}+09:00`;
const monday = kst('2026-12-21', '00:00:00');
const sundayNight = kst('2026-12-20', '23:59:59.999');

const read = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_family_news($1) as news', [home])).rows[0].news);
// A week with nothing in it.
const quiet = (from) => ({
  from, to: addDays(from, 6), tasks_done: 0, top_tasks: [], replaced: 0, renewed: 0, bought: 0, items_added: 0, thanks: 0,
  wishes: [], stickers: [],
});

const room = (db, user, home) => asUser(db, user, async () => (await rpc(db,
  'select public.create_location($1, $2, null, $3, $4, null) as result',
  [randomUUID(), home, `방 ${randomUUID().slice(0, 8)}`, 'ROOM'])).location_id);
const thing = (db, user, home, place, name) => asUser(db, user, async () => (await rpc(db,
  'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
  [randomUUID(), home, place, name, 'OTHER', []])).item_id);
const task = (db, user, home, title) => asUser(db, user, async () => (await rpc(db,
  'select public.create_task($1, $2, $3, null, $4, null, null, $5, null, true) as result',
  [randomUUID(), home, title, 'NORMAL', [user]])).occurrence_id);
const status = (db, user, home, occurrence, action) => asUser(db, user, () =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), home, occurrence, action]));
const finish = (db, user, home, occurrence) => status(db, user, home, occurrence, 'COMPLETE');
const remove = (db, user, home, occurrence) => asUser(db, user, () => rpc(db,
  'select public.delete_task($1, $2, $3, (select o.version from public.task_occurrences o where o.id = $3)) as result',
  [randomUUID(), home, occurrence]));
const thank = (db, user, home, occurrence) => asUser(db, user, () =>
  rpc(db, 'select public.send_task_thanks($1, $2, $3) as result', [randomUUID(), home, occurrence]));
const deadline = (db, user, home, fields) => asUser(db, user, async () => (await rpc(db,
  'select public.create_deadline($1, $2, $3, $4, $5, $6, null, $7, $8, $9, null, $10, $11) as result', [
    randomUUID(), home, fields.category ?? 'CONTRACT', fields.title, fields.expires ?? '2027-06-30', fields.target ?? null,
    fields.category === 'BIRTHDAY' ? 1 : null, fields.category === 'BIRTHDAY' ? 'YEAR' : null, [0],
    fields.visibility ?? 'HOUSEHOLD', fields.members ?? [],
  ])).deadline_id);
const prepare = (db, user, home, id, title) => asUser(db, user, async () => (await rpc(db,
  'select public.create_deadline_task($1, $2, $3, $4, null, $5, null, null, $6, true) as result',
  [randomUUID(), home, id, title, 'NORMAL', [user]])).occurrence_id);
const renew = (db, user, home, id, on) => asUser(db, user, () => rpc(db,
  'select public.renew_deadline($1, $2, $3, (select d.round from public.deadlines d where d.id = $3), $4) as result',
  [randomUUID(), home, id, on]));
const removeDeadline = (db, user, home, id) => asUser(db, user, () => rpc(db,
  'select public.delete_deadline($1, $2, $3, (select d.version from public.deadlines d where d.id = $3)) as result',
  [randomUUID(), home, id]));
const supply = (db, user, home, item, name) => asUser(db, user, async () => (await rpc(db,
  'select public.create_consumable($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as result',
  [randomUUID(), home, item, name, '2026-10-01', 3, 'MONTH', '2027-01-01', null, [], null, null, null])).consumable_id);
const replace = (db, user, home, consumable) => asUser(db, user, () => rpc(db,
  'select public.replace_consumable($1, $2, $3, (select c.round from public.consumables c where c.id = $3), $4) as result',
  [randomUUID(), home, consumable, today]));
const discard = (db, user, home, consumable) => asUser(db, user, () => rpc(db,
  'select public.delete_consumable($1, $2, $3, (select c.version from public.consumables c where c.id = $3)) as result',
  [randomUUID(), home, consumable]));
const removeItem = (db, user, home, item) => asUser(db, user, () => rpc(db,
  'select public.delete_item($1, $2, $3, (select i.version from public.items i where i.id = $3)) as result',
  [randomUUID(), home, item]));
const write = (db, user, home, title) => asUser(db, user, async () => (await rpc(db,
  'select public.add_shopping_item($1, $2, $3) as result', [randomUUID(), home, title])).id);
const buy = (db, user, home, id) => asUser(db, user, () =>
  rpc(db, 'select public.buy_shopping_item($1, $2, $3) as result', [randomUUID(), home, id]));
const putBack = (db, user, home, id) => asUser(db, user, () =>
  rpc(db, 'select public.return_shopping_item($1, $2, $3) as result', [randomUUID(), home, id]));
const leave = (db, home, user, admin = owner) => asUser(db, admin, () =>
  rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, user]));

// When something happened, set past RLS as the database owner (the commands keep the moment they ran).
const finishedAt = (db, occurrence, at) => db.query('update public.task_occurrences set completed_at = $2 where id = $1', [occurrence, at]);
// Another round of a finished task, as a repeat rule would have made it, finished by the same person at `at`.
const round = async (db, occurrence, at) => (await db.query(`insert into public.task_occurrences
    (household_id, task_id, status, completed_at, completed_by)
  select household_id, task_id, 'DONE', $2, completed_by from public.task_occurrences where id = $1 returning id`,
[occurrence, at])).rows[0].id;
const thankedAt = (db, occurrence, at) => db.query('update zipmori_private.task_thanks set created_at = $2 where occurrence_id = $1',
  [occurrence, at]);
const lastReplacementAt = (db, consumable, at) => db.query(`update public.consumable_replacements set created_at = $2
  where id = (select r.id from public.consumable_replacements r where r.consumable_id = $1 order by r.round desc limit 1)`, [consumable, at]);
const lastRenewalAt = (db, id, at) => db.query(`update public.deadline_renewals set created_at = $2
  where id = (select r.id from public.deadline_renewals r where r.deadline_id = $1 order by r.round desc limit 1)`, [id, at]);
const boughtAt = (db, id, at) => db.query(`update zipmori_private.shopping_items
  set created_at = $2::timestamptz - interval '1 hour', bought_at = $2 where id = $1`, [id, at]);
// A consumable's part said to be bought for the round now due, kept directly.
const partBought = (db, consumable, at) => db.query(`insert into zipmori_private.shopping_items
    (household_id, consumable_id, consumable_round, created_by, created_at, bought_by, bought_at)
  select c.household_id, c.id, c.round, $3::uuid, $2::timestamptz - interval '1 hour', $3::uuid, $2 from public.consumables c where c.id = $1`,
[consumable, at, owner]);
const addedAt = (db, item, at) => db.query('update public.items set created_at = $2 where id = $1', [item, at]);
const granted = (db, home, title, at) => db.query(`insert into zipmori_private.family_wishes
    (household_id, title, hearts_needed, created_by, created_at, granted_at)
  values ($1, $2, 100, $3, $4::timestamptz - interval '20 days', $4)`, [home, title, owner, at]);
const unlocked = (db, home, sticker, at) => db.query(
  'insert into zipmori_private.household_stickers (household_id, sticker_id, unlocked_at) values ($1, $2, $3)', [home, sticker, at]);
// The hearts of the work above unlock stickers at the moment the test runs, which is no week of the test's own.
const forgetStickers = (db) => db.query('delete from zipmori_private.household_stickers');

// `before` runs on the database as it is before this migration.
async function family(t, before = null) {
  const { db, applyRest } = await setupBefore(t, before ? migration : null);
  if (before) await before(db);
  await applyRest();
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '우리 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await setToday(db, today);
  const place = await room(db, owner, home);
  return { db, home, other, place };
}

test('a week is told as one family: the work of each kind and the tasks done most often, from Monday to Sunday', async (t) => {
  const { db, home, other, place } = await family(t);
  // Tasks: one round of each finished in the app, the others kept as a repeat rule would have made them.
  const dishes = await task(db, owner, home, '설거지');
  const laundry = await task(db, owner, home, '빨래');
  const recycling = await task(db, owner, home, '분리수거');
  const plants = await task(db, owner, home, '화분 물주기');
  for (const occurrence of [dishes, laundry, recycling, plants]) await finish(db, owner, home, occurrence);
  await finishedAt(db, dishes, monday);
  const tuesdayDishes = await round(db, dishes, kst('2026-12-22'));
  await round(db, dishes, kst('2026-12-23'));
  const sundayDishes = await round(db, dishes, sundayNight);
  const earlyDishes = await round(db, dishes, kst('2026-12-14', '00:00:00'));
  const longAgoDishes = await round(db, dishes, kst('2026-12-13', '23:59:59.999'));
  await finishedAt(db, laundry, kst('2026-12-24', '09:00:00'));
  await round(db, laundry, kst('2026-12-22'));
  await finishedAt(db, recycling, kst('2026-12-21', '08:00:00'));
  await round(db, recycling, kst('2026-12-23', '20:00:00'));
  await finishedAt(db, plants, kst('2026-12-27', '23:59:59.999'));
  await round(db, plants, kst('2026-12-28', '00:00:00'));
  // Thanks go by when they were sent: two this week, one of them for the dishes done on Sunday night and sent the
  // moment Monday began; one the week before; one before that.
  await thank(db, member, home, tuesdayDishes);
  await thankedAt(db, tuesdayDishes, kst('2026-12-22', '21:00:00'));
  await thank(db, guest, home, sundayDishes);
  await thankedAt(db, sundayDishes, monday);
  await thank(db, guest, home, earlyDishes);
  await thankedAt(db, earlyDishes, kst('2026-12-15'));
  await thank(db, member, home, longAgoDishes);
  await thankedAt(db, longAgoDishes, kst('2026-12-13', '23:59:59.999'));
  // Consumables: the filter replaced the week before and again this week; the other one before that.
  const purifier = await thing(db, owner, home, place, '정수기');
  const airCleaner = await thing(db, owner, home, place, '공기청정기');
  const filter = await supply(db, owner, home, purifier, '정수기 필터');
  const airFilter = await supply(db, owner, home, airCleaner, '공기청정기 필터');
  await replace(db, owner, home, filter);
  await lastReplacementAt(db, filter, sundayNight);
  await replace(db, owner, home, filter);
  await lastReplacementAt(db, filter, monday);
  await replace(db, owner, home, airFilter);
  await lastReplacementAt(db, airFilter, kst('2026-12-13', '23:59:59.999'));
  // A deadline the household reads, renewed the week before and again the moment this week began.
  const insurance = await deadline(db, owner, home, { title: '자동차 보험' });
  await renew(db, owner, home, insurance, '2028-06-30');
  await lastRenewalAt(db, insurance, kst('2026-12-15'));
  await renew(db, member, home, insurance, '2029-06-30');
  await lastRenewalAt(db, insurance, monday);
  // Shopping: written lines bought the moment this week began, on the Sunday before and the moment the next week
  // begins; one not bought, and a part bought this week.
  const milk = await write(db, member, home, '우유');
  const tissues = await write(db, member, home, '휴지');
  const soap = await write(db, member, home, '세제');
  await write(db, member, home, '계란');
  for (const id of [milk, tissues, soap]) await buy(db, guest, home, id);
  await boughtAt(db, milk, monday);
  await boughtAt(db, tissues, kst('2026-12-20', '10:00:00'));
  await boughtAt(db, soap, kst('2026-12-28', '00:00:00'));
  await partBought(db, filter, kst('2026-12-23'));
  // Things: the two above came long ago; one this week, one the week before, one before that.
  for (const item of [purifier, airCleaner]) await addedAt(db, item, kst('2026-11-30'));
  for (const [name, at] of [['공구함', kst('2026-12-26')], ['보조배터리', kst('2026-12-19')], ['우산', kst('2026-12-13', '23:59:59.999')]]) {
    await addedAt(db, await thing(db, member, home, place, name), at);
  }
  // Wishes that came true, in the order they did, the first of this week the moment it began; one still open.
  await granted(db, home, '치킨 파티', kst('2026-12-23'));
  await granted(db, home, '피자', monday);
  await granted(db, home, '놀이공원', kst('2026-12-15'));
  await granted(db, home, '영화', kst('2026-12-10'));
  await db.query(`insert into zipmori_private.family_wishes (household_id, title, hearts_needed, created_by)
    values ($1, '캠핑', 200, $2)`, [home, owner]);
  // Stickers, as the hearts above would not have unlocked them: two the moment this week began, kept in the other order.
  await forgetStickers(db);
  await unlocked(db, home, 'lamp', monday);
  await unlocked(db, home, 'frame', monday);
  await unlocked(db, home, 'sofa', kst('2026-12-24'));
  await unlocked(db, home, 'bookshelf', kst('2026-12-18'));
  await unlocked(db, home, 'cat', kst('2026-12-13', '23:59:59.999'));
  // The other household's week is its own.
  const shed = await room(db, outsider, other);
  const ladder = await thing(db, outsider, other, shed, '사다리');
  await addedAt(db, ladder, kst('2026-12-22'));
  const sweep = await task(db, outsider, other, '마당 쓸기');
  await finish(db, outsider, other, sweep);
  await finishedAt(db, sweep, kst('2026-12-22'));

  const news = await read(db, member, home);
  assert.deepEqual(news, {
    today,
    weeks: [{
      from: '2026-12-21', to: '2026-12-27', tasks_done: 8,
      top_tasks: [{ title: '설거지', count: 3 }, { title: '빨래', count: 2 }, { title: '분리수거', count: 2 }],
      replaced: 1, renewed: 1, bought: 2, items_added: 1, thanks: 2, wishes: ['피자', '치킨 파티'], stickers: ['frame', 'lamp', 'sofa'],
    }, {
      from: '2026-12-14', to: '2026-12-20', tasks_done: 2, top_tasks: [{ title: '설거지', count: 2 }],
      replaced: 1, renewed: 1, bought: 1, items_added: 1, thanks: 1, wishes: ['놀이공원'], stickers: ['bookshelf'],
    }],
  });
  for (const user of [owner, guest]) assert.deepEqual(await read(db, user, home), news, 'the same for everyone in it');
  const [theirs] = (await read(db, outsider, other)).weeks;
  assert.deepEqual(theirs, { ...quiet('2026-12-21'), tasks_done: 1, top_tasks: [{ title: '마당 쓸기', count: 1 }], items_added: 1 });
});

test('the tasks done most often go by title: the most first, then the latest, then the title; every other tie goes one way', async (t) => {
  const { db, home } = await family(t);
  // The same chore kept as a task for each child is one for the family; done twice in one day is done twice.
  const mine = await task(db, member, home, '방 청소');
  const theirs = await task(db, guest, home, '방 청소');
  const dishes = await task(db, owner, home, '설거지');
  const plants = await task(db, owner, home, '화분 물주기');
  const shoes = await task(db, owner, home, '신발 정리');
  const trash = await task(db, owner, home, '쓰레기 버리기');
  for (const [occurrence, by] of [[mine, member], [theirs, guest], [dishes, owner], [plants, owner], [shoes, owner], [trash, owner]]) {
    await finish(db, by, home, occurrence);
  }
  // 방 청소 was begun before 설거지 but done again after it: the latest time decides, not the first.
  await finishedAt(db, mine, kst('2026-12-21', '10:00:00'));
  await finishedAt(db, theirs, kst('2026-12-23', '10:00:00'));
  await finishedAt(db, dishes, kst('2026-12-22', '12:00:00'));
  await round(db, dishes, kst('2026-12-22', '19:00:00'));
  // Once each: two at one moment, which go by title, and one earlier.
  for (const occurrence of [plants, shoes]) await finishedAt(db, occurrence, kst('2026-12-24', '08:00:00'));
  await finishedAt(db, trash, kst('2026-12-21', '09:00:00'));
  // Two wishes come true at one moment. Stickers go by when they unlocked, then by the hearts they take, then by id:
  // the sofa came first though it takes more hearts; four came at one moment, two of them taking as many hearts.
  await granted(db, home, '캠핑', kst('2026-12-22'));
  await granted(db, home, '수영장', kst('2026-12-22'));
  await forgetStickers(db);
  await db.query("insert into zipmori_private.stickers (id, hearts_needed) values ('kite', 10)");
  await unlocked(db, home, 'sofa', kst('2026-12-21', '10:00:00'));
  for (const sticker of ['bookshelf', 'lamp', 'kite', 'frame']) await unlocked(db, home, sticker, kst('2026-12-23'));

  const [week] = (await read(db, owner, home)).weeks;
  assert.deepEqual(week, {
    ...quiet('2026-12-21'), tasks_done: 7,
    top_tasks: [{ title: '방 청소', count: 2 }, { title: '설거지', count: 2 }, { title: '신발 정리', count: 1 }],
    wishes: ['수영장', '캠핑'], stickers: ['sofa', 'frame', 'kite', 'lamp', 'bookshelf'],
  });
});

test('every member reads the same numbers: what only some of the family may read is not counted', async (t) => {
  const { db, home } = await family(t);
  const rental = await deadline(db, owner, home, { title: '전세 계약' });
  const secret = await deadline(db, owner, home, { title: '비밀 계약', visibility: 'PRIVATE' });
  const few = await deadline(db, owner, home, { title: '둘만 아는 계약', visibility: 'SELECTED', members: [member] });
  // The guest's birthday, prepared by the others; and the birthday of a grandmother who is not in the app.
  const party = await deadline(db, owner, home, {
    category: 'BIRTHDAY', title: '하준 생일', expires: '2027-03-01', target: guest, visibility: 'SELECTED', members: [member],
  });
  const grandma = await deadline(db, owner, home, { category: 'BIRTHDAY', title: '할머니 생일', expires: '2027-02-10' });
  const papers = await prepare(db, member, home, rental, '서류 준비');
  const stamp = await prepare(db, owner, home, secret, '도장 챙기기');
  const note = await prepare(db, member, home, few, '메모 정리');
  const cake = await prepare(db, member, home, party, '케이크 주문');
  const gift = await prepare(db, owner, home, grandma, '선물 준비');
  for (const [occurrence, by, at] of [[papers, member, kst('2026-12-22', '10:00:00')], [stamp, owner, kst('2026-12-22', '11:00:00')],
    [note, member, kst('2026-12-22', '12:00:00')], [cake, member, kst('2026-12-22', '13:00:00')], [gift, owner, kst('2026-12-22', '14:00:00')]]) {
    await finish(db, by, home, occurrence);
    await finishedAt(db, occurrence, at);
  }
  // Thanks from someone who may read each one.
  for (const [occurrence, by] of [[papers, owner], [note, owner], [cake, owner], [gift, member]]) await thank(db, by, home, occurrence);
  await db.query('update zipmori_private.task_thanks set created_at = $1', [kst('2026-12-23')]);
  // Each renewed by the one who keeps it; a birthday given its next date is not work done.
  for (const [id, on] of [[rental, '2028-06-30'], [secret, '2028-06-30'], [few, '2028-06-30'], [party, '2028-02-18'],
    [grandma, '2028-01-30']]) {
    await renew(db, owner, home, id, on);
  }
  await db.query('update public.deadline_renewals set created_at = $1', [kst('2026-12-23')]);
  await forgetStickers(db);

  const news = await read(db, guest, home);
  assert.deepEqual(news.weeks[0], {
    ...quiet('2026-12-21'), tasks_done: 2, top_tasks: [{ title: '선물 준비', count: 1 }, { title: '서류 준비', count: 1 }],
    renewed: 1, thanks: 2,
  });
  // The owner of the private one and the one who prepares the party read exactly what the birthday person reads.
  for (const user of [owner, member]) assert.deepEqual(await read(db, user, home), news);
  // Shared with the household later, the prep task and its thanks are counted; the renewal of a birthday never is.
  await db.query("update public.deadlines set visibility = 'HOUSEHOLD' where id = any($1)", [[secret, party]]);
  assert.deepEqual((await read(db, guest, home)).weeks[0], {
    ...quiet('2026-12-21'), tasks_done: 4,
    top_tasks: [{ title: '선물 준비', count: 1 }, { title: '케이크 주문', count: 1 }, { title: '도장 챙기기', count: 1 }],
    renewed: 2, thanks: 3,
  });
});

test('what was deleted, reopened, put back or is still open is not counted', async (t) => {
  const { db, home, place } = await family(t);
  const reopened = await task(db, owner, home, '다시 연 일');
  await finish(db, owner, home, reopened);
  await status(db, owner, home, reopened, 'REOPEN');
  const started = await task(db, owner, home, '하는 중인 일');
  await status(db, owner, home, started, 'START');
  // Deleted after it was thanked; and a round left behind by a task deleted under it.
  const removed = await task(db, owner, home, '지운 일');
  await finish(db, owner, home, removed);
  await thank(db, member, home, removed);
  await remove(db, owner, home, removed);
  const left = await task(db, owner, home, '남은 회차');
  await finish(db, owner, home, left);
  await thank(db, guest, home, left);
  await db.query('update public.tasks set deleted_at = now() where id = (select o.task_id from public.task_occurrences o where o.id = $1)', [left]);
  const kept = await task(db, owner, home, '끝낸 일');
  await finish(db, owner, home, kept);
  await thank(db, member, home, kept);
  // Another round of it, thanked and then deleted on its own, as one round of a repeating task is deleted.
  const dropped = await round(db, kept, kst('2026-12-22'));
  await thank(db, guest, home, dropped);
  await db.query('update public.task_occurrences set deleted_at = now() where id = $1', [dropped]);
  // A consumable replaced and its part bought, then deleted; a deadline renewed, then deleted; a thing added, then deleted.
  const purifier = await thing(db, owner, home, place, '정수기');
  const filter = await supply(db, owner, home, purifier, '정수기 필터');
  await replace(db, owner, home, filter);
  await partBought(db, filter, kst('2026-12-22'));
  await discard(db, owner, home, filter);
  const contract = await deadline(db, owner, home, { title: '보험' });
  await renew(db, owner, home, contract, '2028-06-30');
  await removeDeadline(db, owner, home, contract);
  await removeItem(db, owner, home, await thing(db, owner, home, place, '우산'));
  // A line bought and put back, one never bought, one bought.
  const milk = await write(db, member, home, '우유');
  await buy(db, member, home, milk);
  await putBack(db, member, home, milk);
  await write(db, member, home, '계란');
  const bread = await write(db, member, home, '빵');
  await buy(db, guest, home, bread);
  // All of it this week.
  const at = kst('2026-12-22');
  await db.query('update public.task_occurrences set completed_at = $1 where completed_at is not null', [at]);
  await db.query('update zipmori_private.task_thanks set created_at = $1', [at]);
  await db.query('update public.consumable_replacements set created_at = $1', [at]);
  await db.query('update public.deadline_renewals set created_at = $1', [at]);
  await db.query('update public.items set created_at = $1', [at]);
  await boughtAt(db, bread, at);
  await forgetStickers(db);

  assert.deepEqual((await read(db, owner, home)).weeks[0], {
    ...quiet('2026-12-21'), tasks_done: 1, top_tasks: [{ title: '끝낸 일', count: 1 }], bought: 1, items_added: 1, thanks: 1,
  });
});

test("weeks run Monday to Sunday on the household's own calendar and clock", async (t) => {
  const { db, home, other, place } = await family(t);
  // The other household keeps the time of Los Angeles, eight hours behind UTC in December; Seoul is nine ahead.
  await db.query("update public.households set timezone = 'America/Los_Angeles' where id = $1", [other]);
  const shed = await room(db, outsider, other);
  const moments = [
    '2026-12-20T14:59:59.999Z', // Seoul: the last moment of Sunday. Los Angeles: Saturday.
    '2026-12-20T15:00:00Z', // Seoul: Monday begins. Los Angeles: Sunday.
    '2026-12-21T07:59:59.999Z', // Seoul: Monday. Los Angeles: the last moment of Sunday.
    '2026-12-21T08:00:00Z', // Monday in both.
  ];
  for (const at of moments) {
    await addedAt(db, await thing(db, owner, home, place, `물건 ${at}`), at);
    await addedAt(db, await thing(db, outsider, other, shed, `물건 ${at}`), at);
  }
  const counts = async (user, household) => (await read(db, user, household)).weeks.map((week) => [week.from, week.items_added]);
  assert.deepEqual(await counts(owner, home), [['2026-12-21', 3], ['2026-12-14', 1]]);
  assert.deepEqual(await counts(outsider, other), [['2026-12-21', 1], ['2026-12-14', 3]]);

  // This week is the one holding the household's today, Monday or Sunday; the week before is the seven days before it.
  for (const [day, from] of [['2026-12-21', '2026-12-21'], ['2026-12-27', '2026-12-21'], ['2026-12-28', '2026-12-28'],
    ['2027-01-01', '2026-12-28'], ['2027-01-04', '2027-01-04']]) {
    await setToday(db, day);
    const news = await read(db, owner, home);
    assert.deepEqual([news.today, news.weeks.map((week) => [week.from, week.to])],
      [day, [[from, addDays(from, 6)], [addDays(from, -7), addDays(from, -1)]]], day);
  }
  await setToday(db, '2026-12-28');
  assert.deepEqual(await counts(owner, home), [['2026-12-28', 0], ['2026-12-21', 3]]);
});

test('only members of the household read its news; what a member did stays after they leave', async (t) => {
  const { db, home, other } = await family(t);
  const chore = await task(db, guest, home, '현관 정리');
  await finish(db, guest, home, chore);
  await finishedAt(db, chore, kst('2026-12-22'));
  const theirs = await task(db, outsider, other, '마당 쓸기');
  await finish(db, outsider, other, theirs);
  await finishedAt(db, theirs, kst('2026-12-22'));
  const counted = async (user, household) => (await read(db, user, household)).weeks[0].top_tasks;

  await assert.rejects(read(db, outsider, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(read(db, null, home), code('42501'));
  await assert.rejects(read(db, owner, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(read(db, owner, randomUUID()), code('42501', 'NOT_MEMBER'));
  assert.deepEqual(await counted(owner, home), [{ title: '현관 정리', count: 1 }]);
  assert.deepEqual(await counted(outsider, other), [{ title: '마당 쓸기', count: 1 }]);

  // Someone who left reads no more, and what they did is still the family's.
  await leave(db, home, guest);
  await assert.rejects(read(db, guest, home), code('42501', 'NOT_MEMBER'));
  assert.deepEqual(await counted(member, home), [{ title: '현관 정리', count: 1 }]);
  // A closed household is read by nobody.
  await db.query('update public.households set deleted_at = now() where id = $1', [home]);
  for (const user of [owner, member]) await assert.rejects(read(db, user, home), code('42501', 'NOT_MEMBER'));
});

test('the news is read through one function by signed-in members only; the week itself is for no one', async (t) => {
  // Supabase gives new functions to anon, authenticated and service_role by default. The test platform does not, so
  // that is set up first to see the migration take it back.
  const { db, home } = await family(t, (before) => before.exec([
    'alter default privileges in schema public grant execute on functions to anon, authenticated, service_role',
    'alter default privileges in schema zipmori_private grant execute on functions to anon, authenticated, service_role',
  ].join('; ')));
  const flags = (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      p.provolatile as volatility, pg_get_function_result(p.oid) as result,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'zipmori_private') and p.proname = any($1) order by 1`, [['get_family_news', 'family_week']])).rows;
  const shape = { config: ['search_path=""'], volatility: 's', result: 'jsonb', anon: false, service: false };
  assert.deepEqual(flags, [
    { fn: 'get_family_news(uuid)', ...shape, definer: true, signed_in: true },
    { fn: 'zipmori_private.family_week(uuid,date,text)', ...shape, definer: false, signed_in: false },
  ]);
  await asUser(db, owner, () => assert.rejects(
    db.query("select zipmori_private.family_week($1, date '2026-12-21', 'Asia/Seoul')", [home]), code('42501')));
  // Thanks are found by household and time.
  assert.deepEqual((await db.query(`select indexdef from pg_indexes
    where schemaname = 'zipmori_private' and tablename = 'task_thanks' and indexname = 'task_thanks_by_household'`)).rows,
  [{ indexdef: 'CREATE INDEX task_thanks_by_household ON zipmori_private.task_thanks USING btree (household_id, created_at DESC)' }]);
  // The answer is the day and the two weeks, and nothing that names anyone.
  const news = await read(db, member, home);
  assert.deepEqual(news, { today, weeks: [quiet('2026-12-21'), quiet('2026-12-14')] });
});

test('what was kept before is left as it was, and the thanks sent before are counted', async (t) => {
  const { db, applyRest } = await setupBefore(t, migration);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '우리 가족'));
  await addMember(db, home, member);
  const chore = await task(db, owner, home, '설거지');
  await finish(db, owner, home, chore);
  await thank(db, member, home, chore);
  // Without the columns that a later migration (46, passed-over chores) adds, empty, to every round.
  const kept = async () => (await db.query(`select
    (select jsonb_agg(to_jsonb(k) order by k.id) from zipmori_private.task_thanks k) as thanks,
    (select jsonb_agg(to_jsonb(o) - 'skipped_at' - 'skipped_by' order by o.id) from public.task_occurrences o) as rounds`)).rows[0];
  const before = await kept();
  await applyRest();
  assert.deepEqual(await kept(), before);
  await setToday(db, today);
  await finishedAt(db, chore, kst('2026-12-22'));
  await thankedAt(db, chore, kst('2026-12-22'));
  assert.deepEqual((await read(db, owner, home)).weeks[0],
    { ...quiet('2026-12-21'), tasks_done: 1, top_tasks: [{ title: '설거지', count: 1 }], thanks: 1 });
});
