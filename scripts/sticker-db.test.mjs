// S21-C: hearts the household earns together by finishing work, at most a day's limit, given back when a task is
// reopened, and the stickers they unlock. Read by the household's active members only, as totals.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { stickerCatalog } from '../src/features/stickers/stickerCatalog.ts';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const thresholds = { plant: 0, frame: 5, lamp: 10, sofa: 20, bookshelf: 30, cat: 40, drawer: 50, rug: 60, clock: 80, table: 100,
  fireplace: 120, tree: 150 };

const book = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_sticker_book($1) as book', [home])).rows[0].book);
const hearts = async (db, home) => {
  const { hearts: total, today } = await book(db, owner, home);
  return [total, today];
};
const unlocked = (value) => value.stickers.filter((sticker) => sticker.unlocked).map((sticker) => sticker.id);
const task = async (db, home, title, user = owner, due = null) => (await asUser(db, user, () => rpc(db,
  'select public.create_task($1, $2, $3, null, $4, $6, null, $5, null, true) as result',
  [randomUUID(), home, title, 'NORMAL', [user], due]))).occurrence_id;
const status = (db, user, home, occurrence, action, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [request, home, occurrence, action]));
// The household calendar day is the clock for the day's limit, as for repeat rounds.
const setToday = (db, day) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${day}'; $$;`);

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '스티커 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await setToday(db, '2027-01-04');
  return { db, home, other };
}

test('hearts come once per finished task, repeat round, replacement and renewal; a reopened task gives its heart back', async (t) => {
  const { db, home, other } = await family(t);
  // The catalog is the app's: same stickers in the same order, with the hearts each needs.
  assert.deepEqual((await db.query('select id, hearts_needed from zipmori_private.stickers order by hearts_needed, id')).rows,
    Object.entries(thresholds).map(([id, needed]) => ({ id, hearts_needed: needed })));
  assert.deepEqual(stickerCatalog.map((sticker) => sticker.id), Object.keys(thresholds));

  const start = await book(db, member, home);
  assert.deepEqual(Object.keys(start).sort(), ['daily_limit', 'hearts', 'stickers', 'today'], 'totals only, never where they came from');
  assert.deepEqual([start.hearts, start.today, start.daily_limit], [0, 0, 10]);
  assert.deepEqual(start.stickers[0], { id: 'plant', hearts_needed: 0, unlocked: true, unlocked_at: null }, 'the first one is there from the start');
  assert.deepEqual(unlocked(start), ['plant']);
  assert.deepEqual(Object.keys(start.stickers[1]).sort(), ['hearts_needed', 'id', 'unlocked', 'unlocked_at']);

  // A task: done once (a retry replays, a second completion by someone else is refused), reopened, done again.
  const chore = await task(db, home, '분리수거');
  const request = randomUUID();
  await status(db, owner, home, chore, 'COMPLETE', request);
  assert.deepEqual(await hearts(db, home), [1, 1]);
  await status(db, owner, home, chore, 'COMPLETE', request);
  await assert.rejects(status(db, member, home, chore, 'COMPLETE'), code('PT409', 'ALREADY_DONE'));
  assert.deepEqual(await hearts(db, home), [1, 1], 'a replayed or refused completion earns nothing');
  await status(db, member, home, chore, 'REOPEN');
  assert.deepEqual(await hearts(db, home), [0, 0], 'reopening gives the heart back');
  await status(db, member, home, chore, 'START');
  assert.deepEqual(await hearts(db, home), [0, 0], 'starting earns nothing');
  await status(db, guest, home, chore, 'COMPLETE');
  assert.deepEqual(await hearts(db, home), [1, 1]);

  // Every repeat round is its own occurrence and earns its own heart.
  const first = await task(db, home, '화분 물 주기', member, '2027-01-04');
  await asUser(db, member, () => rpc(db, 'select public.set_task_repeat($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) as result',
    [randomUUID(), home, first, 1, 'WEEKLY', 1, [1], null, null, 0]));
  const rounds = (await db.query("select id from public.task_occurrences where task_id = (select task_id from public.task_occurrences where id = $1) order by scheduled_date",
    [first])).rows.map((row) => row.id);
  assert.ok(rounds.length > 2);
  await status(db, member, home, rounds[0], 'COMPLETE');
  await status(db, member, home, rounds[1], 'COMPLETE');
  assert.deepEqual(await hearts(db, home), [3, 3]);

  // A consumable replaced: 2 hearts, once per round.
  const place = await asUser(db, owner, () => rpc(db, 'select public.create_location($1, $2, null, $3, $4, null) as result',
    [randomUUID(), home, '거실', 'ROOM']));
  const item = await asUser(db, owner, () => rpc(db, 'select public.create_item($1, $2, $3, $4, $5, 1, null, null, null, null, $6) as result',
    [randomUUID(), home, place.location_id, '공기청정기', 'APPLIANCE', []]));
  const { consumable_id: filter } = await asUser(db, owner, () => rpc(db,
    'select public.create_consumable($1, $2, $3, $4, $5, 1, $6, null, null, null, null, null, null) as result',
    [randomUUID(), home, item.item_id, '필터', '2027-01-01', 'MONTH']));
  const replace = (user, request = randomUUID()) => asUser(db, user, () => rpc(db,
    'select public.replace_consumable($1, $2, $3, $4, $5) as result', [request, home, filter, 1, '2027-01-04']));
  const replaced = randomUUID();
  await replace(guest, replaced);
  await replace(guest, replaced);
  await assert.rejects(replace(member), code('PT409', 'ALREADY_REPLACED'));
  assert.deepEqual(await hearts(db, home), [5, 5]);
  const five = await book(db, guest, home);
  assert.deepEqual(unlocked(five), ['plant', 'frame'], '5 hearts reach the second sticker');
  assert.ok(five.stickers[1].unlocked_at, 'and remember when');

  // A private deadline renewed: 2 hearts the whole household sees, with nothing about the deadline.
  const deadline = (user, request, sql, params) => asUser(db, user, () => rpc(db, sql, [request, home, ...params]));
  const { deadline_id: secret } = await deadline(member, randomUUID(),
    'select public.create_deadline($1, $2, $3, $4, $5, null, null, null, null, null, null, $6, $7) as result',
    ['INSURANCE', '비밀 보험', '2027-03-01', 'PRIVATE', []]);
  const renewed = randomUUID();
  const renew = (user, request) => deadline(user, request, 'select public.renew_deadline($1, $2, $3, $4, $5) as result',
    [secret, 1, '2028-03-01']);
  await renew(member, renewed);
  await renew(member, renewed);
  await assert.rejects(renew(member, randomUUID()), code('PT409', 'ALREADY_RENEWED'));
  assert.deepEqual(await hearts(db, home), [7, 7], 'the owner, who cannot read the deadline, sees only the total');
  assert.equal(JSON.stringify(await book(db, guest, home)).includes(secret), false);

  // A finished task deleted later keeps its heart; nothing records who earned it; the other household has none.
  const { version } = (await db.query('select version from public.task_occurrences where id = $1', [chore])).rows[0];
  await asUser(db, owner, () => rpc(db, 'select public.delete_task($1, $2, $3, $4) as result', [randomUUID(), home, chore, version]));
  assert.deepEqual(await hearts(db, home), [7, 7]);
  assert.deepEqual((await db.query(`select column_name from information_schema.columns
    where table_schema = 'zipmori_private' and table_name = 'heart_awards' order by ordinal_position`)).rows.map((row) => row.column_name),
  ['household_id', 'source_type', 'source_id', 'hearts', 'earned_on', 'created_at']);
  assert.deepEqual([(await book(db, outsider, other)).hearts, unlocked(await book(db, outsider, other))], [0, ['plant']]);
});

test('at most 10 hearts a household day; a reopened task frees room; stickers stay once reached', async (t) => {
  const { db, home } = await family(t);
  const chores = [];
  for (let i = 0; i < 12; i += 1) chores.push(await task(db, home, `청소 ${i + 1}`));
  for (const chore of chores) await status(db, owner, home, chore, 'COMPLETE');
  assert.deepEqual(await hearts(db, home), [10, 10], 'the 11th and 12th tasks earn nothing that day');
  await status(db, owner, home, chores[11], 'REOPEN');
  assert.deepEqual(await hearts(db, home), [10, 10], 'giving back a task that earned nothing changes nothing');
  await status(db, owner, home, chores[0], 'REOPEN');
  assert.deepEqual(await hearts(db, home), [9, 9]);
  await status(db, owner, home, chores[11], 'COMPLETE');
  assert.deepEqual(await hearts(db, home), [10, 10], 'the freed room is earned again');
  assert.deepEqual(unlocked(await book(db, member, home)), ['plant', 'frame', 'lamp']);

  // The next household day starts over; hearts given back from an earlier day leave today alone.
  await setToday(db, '2027-01-05');
  assert.deepEqual(await hearts(db, home), [10, 0]);
  await status(db, owner, home, chores[0], 'COMPLETE');
  assert.deepEqual(await hearts(db, home), [11, 1]);
  await status(db, owner, home, chores[1], 'REOPEN');
  await status(db, owner, home, chores[2], 'REOPEN');
  assert.deepEqual(await hearts(db, home), [9, 1]);
  const after = await book(db, member, home);
  assert.deepEqual(unlocked(after), ['plant', 'frame', 'lamp'], 'a sticker stays unlocked when hearts drop below it');
  assert.ok(after.stickers.find((sticker) => sticker.id === 'lamp').unlocked_at);

  // Hearts already reached open the stickers even before the next award records them; the award records the time.
  await db.query(`insert into zipmori_private.heart_awards (household_id, source_type, source_id, hearts, earned_on)
    select $1, 'TASK', gen_random_uuid(), 2, date '2026-12-01' from generate_series(1, 25)`, [home]);
  const reached = await book(db, member, home);
  assert.deepEqual([reached.hearts, unlocked(reached)], [59, ['plant', 'frame', 'lamp', 'sofa', 'bookshelf', 'cat', 'drawer']]);
  assert.equal(reached.stickers.find((sticker) => sticker.id === 'drawer').unlocked_at, null);
  await status(db, owner, home, chores[1], 'COMPLETE');
  const recorded = await book(db, member, home);
  assert.deepEqual([recorded.hearts, recorded.today], [60, 2]);
  assert.deepEqual(unlocked(recorded), ['plant', 'frame', 'lamp', 'sofa', 'bookshelf', 'cat', 'drawer', 'rug']);
  assert.ok(recorded.stickers.filter((sticker) => sticker.unlocked && sticker.id !== 'plant').every((sticker) => sticker.unlocked_at));
});

test('only the household active members read its sticker book; nobody reaches the hearts around the commands', async (t) => {
  const { db, home, other } = await family(t);
  await assert.rejects(book(db, outsider, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(book(db, owner, other), code('42501', 'NOT_MEMBER'));
  await assert.rejects(book(db, owner, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(book(db, null, home), code('42501'), 'anon cannot call it');
  await asUser(db, member, async () => {
    await assert.rejects(db.query('select * from zipmori_private.heart_awards'), code('42501'));
    await assert.rejects(db.query('select * from zipmori_private.household_stickers'), code('42501'));
    await assert.rejects(db.query('select * from zipmori_private.stickers'), code('42501'));
    await assert.rejects(db.query("select zipmori_private.award_hearts($1, 'TASK', gen_random_uuid(), 2)", [home]), code('42501'));
    await assert.rejects(db.query("insert into zipmori_private.heart_awards values ($1, 'TASK', gen_random_uuid(), 2, current_date)", [home]),
      code('42501'));
  });
  // Even the owner role cannot store more than a task's or a replacement's worth in one award.
  await assert.rejects(db.query("insert into zipmori_private.heart_awards values ($1, 'TASK', gen_random_uuid(), 3, current_date)", [home]),
    code('23514'));

  // Leaving ends it; a closed household is gone for its last member too.
  await asUser(db, guest, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), home]));
  await assert.rejects(book(db, guest, home), code('42501', 'NOT_MEMBER'));
  assert.equal((await book(db, member, home)).hearts, 0);
  await asUser(db, outsider, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), other]));
  await assert.rejects(book(db, outsider, other), code('42501', 'NOT_MEMBER'));
});
