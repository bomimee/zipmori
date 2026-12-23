// S23-E: the household's wish. One open wish; the hearts earned since it was made count towards it; once they are
// gathered any member says it came true and it joins the wishes that came true. Hearts are not spent.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const migration = '20261223000200_family_wish.sql';

const board = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_family_wish($1) as board', [home])).rows[0].board);
const make = (db, user, home, title, hearts, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.make_family_wish($1, $2, $3, $4) as result', [request, home, title, hearts]));
const change = (db, user, home, id, version, title, hearts, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.change_family_wish($1, $2, $3, $4, $5, $6) as result', [request, home, id, version, title, hearts]));
const remove = (db, user, home, id, version, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.remove_family_wish($1, $2, $3, $4) as result', [request, home, id, version]));
const grant = (db, user, home, id, version, request = randomUUID()) => asUser(db, user, () =>
  rpc(db, 'select public.grant_family_wish($1, $2, $3, $4) as result', [request, home, id, version]));
const book = (db, user, home) => asUser(db, user, async () =>
  (await db.query('select public.get_sticker_book($1) as book', [home])).rows[0].book);
const task = async (db, home, title, user = owner) => (await asUser(db, user, () => rpc(db,
  'select public.create_task($1, $2, $3, null, $4, null, null, $5, null, true) as result',
  [randomUUID(), home, title, 'NORMAL', [user]]))).occurrence_id;
const status = (db, user, home, occurrence, action) => asUser(db, user, () =>
  rpc(db, 'select public.change_task_status($1, $2, $3, $4) as result', [randomUUID(), home, occurrence, action]));
// Finishes `count` new tasks: one heart each while the day has room.
async function earn(db, home, count, user = owner) {
  const done = [];
  for (let index = 0; index < count; index += 1) {
    const id = await task(db, home, `일 ${randomUUID().slice(0, 8)}`, user);
    await status(db, user, home, id, 'COMPLETE');
    done.push(id);
  }
  return done;
}
// The household calendar day is the clock for the day's limit of ten hearts.
const setToday = (db, day) => db.exec(`create or replace function zipmori_private.household_today(household uuid) returns date
  language sql stable set search_path = '' as $$ select date '${day}'; $$;`);
const stored = async (db) => (await db.query(
  'select household_id, title, hearts_needed, created_by, version, granted_at is not null as granted from zipmori_private.family_wishes order by created_at, id')).rows;

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '소원 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await setToday(db, '2027-01-04');
  return { db, home, other };
}

test('a wish counts the hearts earned since it was made and comes true only once they are gathered; nothing is spent', async (t) => {
  const { db, home } = await family(t);
  assert.deepEqual(await board(db, guest, home), { daily_limit: 10, wish: null, granted: [] });
  const [early] = await earn(db, home, 3);

  const request = randomUUID();
  const made = await make(db, member, home, ' \t치킨 파티\n ', 10, request);
  assert.deepEqual(Object.keys(made).sort(), ['granted_at', 'hearts_needed', 'household_id', 'id', 'title', 'version']);
  assert.deepEqual({ ...made, id: null }, { household_id: home, id: null, title: '치킨 파티', hearts_needed: 10, version: 1, granted_at: null });
  assert.deepEqual(await make(db, member, home, ' \t치킨 파티\n ', 10, request), made, 'the same request answers the same');
  await assert.rejects(make(db, member, home, '치킨 파티', 10, request), code('PT409', 'CONFLICT'));
  await assert.rejects(make(db, owner, home, '놀이공원', 30), code('PT409', 'WISH_EXISTS'));
  assert.deepEqual(await stored(db), [{ household_id: home, title: '치킨 파티', hearts_needed: 10, created_by: member, version: 1, granted: false }]);

  let now = await board(db, owner, home);
  assert.deepEqual(Object.keys(now.wish).sort(), ['created_at', 'created_by', 'hearts', 'hearts_needed', 'id', 'title', 'version']);
  assert.deepEqual({ ...now.wish, created_at: null }, { id: made.id, title: '치킨 파티', hearts_needed: 10, hearts: 0, created_by: member,
    created_at: null, version: 1 }, 'hearts earned before the wish do not count');
  assert.deepEqual(now.granted, []);

  // From the moment it was made: an award of that very moment counts, one a moment earlier does not.
  const award = (at) => db.query(`insert into zipmori_private.heart_awards (household_id, source_type, source_id, hearts, earned_on, created_at)
    select $1, 'TASK', gen_random_uuid(), 1, date '2026-12-01', w.created_at + $3::interval from zipmori_private.family_wishes w where w.id = $2
    returning source_id`, [home, made.id, at]);
  const [{ source_id: before }] = (await award('-1 microsecond')).rows;
  assert.equal((await board(db, owner, home)).wish.hearts, 0);
  const [{ source_id: atOnce }] = (await award('0')).rows;
  assert.equal((await board(db, owner, home)).wish.hearts, 1);
  await db.query('delete from zipmori_private.heart_awards where source_id = any($1)', [[before, atOnce]]);
  assert.equal((await board(db, owner, home)).wish.hearts, 0);

  // Seven more today (the day's ten are used up), then the next day.
  const today = await earn(db, home, 8, guest);
  assert.equal((await board(db, owner, home)).wish.hearts, 7, 'the eighth task of the day earned no heart');
  await assert.rejects(grant(db, owner, home, made.id, 1), code('PT409', 'NOT_REACHED'));
  await setToday(db, '2027-01-05');
  await earn(db, home, 2);
  assert.equal((await board(db, member, home)).wish.hearts, 9);
  await assert.rejects(grant(db, owner, home, made.id, 1), code('PT409', 'NOT_REACHED'));

  // A heart given back: one earned before the wish changes nothing for it, one earned since is taken off.
  await status(db, owner, home, early, 'REOPEN');
  assert.equal((await board(db, member, home)).wish.hearts, 9);
  await status(db, guest, home, today[0], 'REOPEN');
  assert.equal((await board(db, member, home)).wish.hearts, 8);
  await status(db, guest, home, today[0], 'COMPLETE');
  await status(db, owner, home, early, 'COMPLETE');
  assert.equal((await board(db, member, home)).wish.hearts, 10, 'a task finished again now counts, whenever it was first finished');

  const total = (await book(db, owner, home)).hearts;
  const grantRequest = randomUUID();
  const granted = await grant(db, guest, home, made.id, 1, grantRequest);
  assert.deepEqual({ ...granted, granted_at: null }, { household_id: home, id: made.id, title: '치킨 파티', hearts_needed: 10, version: 2, granted_at: null });
  assert.ok(granted.granted_at);
  assert.deepEqual(await grant(db, guest, home, made.id, 1, grantRequest), granted);
  // It came true: it is no longer open to be said so again, changed or taken away.
  await assert.rejects(grant(db, owner, home, made.id, 2), code('PT404', 'NOT_FOUND'));
  await assert.rejects(change(db, owner, home, made.id, 2, '놀이공원', 10), code('PT404', 'NOT_FOUND'));
  await assert.rejects(remove(db, owner, home, made.id, 2), code('PT404', 'NOT_FOUND'));
  assert.deepEqual((await stored(db)).map((wish) => [wish.title, wish.version, wish.granted]), [['치킨 파티', 2, true]]);
  assert.equal((await book(db, owner, home)).hearts, total, 'a wish that came true spends no hearts');

  now = await board(db, owner, home);
  assert.equal(now.wish, null);
  assert.deepEqual(now.granted.map((wish) => Object.keys(wish).sort()), [['created_at', 'granted_at', 'hearts_needed', 'id', 'title']]);
  assert.deepEqual(now.granted.map(({ id, title, hearts_needed }) => ({ id, title, hearts_needed })), [{ id: made.id, title: '치킨 파티', hearts_needed: 10 }]);

  // The next wish starts from nothing.
  const next = await make(db, owner, home, '영화 보러 가기', 30);
  assert.equal((await board(db, owner, home)).wish.hearts, 0);
  await earn(db, home, 1);
  now = await board(db, owner, home);
  assert.deepEqual([now.wish.id, now.wish.hearts, now.granted.length], [next.id, 1, 1]);
});

test('the open wish is changed, taken away and said to have come true only as the person last saw it', async (t) => {
  const { db, home, other } = await family(t);
  const made = await make(db, owner, home, '치킨 파티', 100);
  await earn(db, home, 4);

  const request = randomUUID();
  const changed = await change(db, member, home, made.id, 1, '  피자 파티 ', 50, request);
  assert.deepEqual(changed, { household_id: home, id: made.id, title: '피자 파티', hearts_needed: 50, version: 2, granted_at: null });
  assert.deepEqual(await change(db, member, home, made.id, 1, '  피자 파티 ', 50, request), changed);
  await assert.rejects(change(db, member, home, made.id, 1, '피자 파티', 50, request), code('PT409', 'CONFLICT'));
  let now = await board(db, guest, home);
  assert.deepEqual([now.wish.title, now.wish.hearts_needed, now.wish.hearts, now.wish.version, now.wish.created_by], ['피자 파티', 50, 4, 2, owner],
    'the hearts gathered and the writer stay');

  // Someone who still sees the first version changes nothing.
  await assert.rejects(change(db, guest, home, made.id, 1, '놀이공원', 30), code('PT409', 'WISH_CHANGED'));
  await assert.rejects(remove(db, guest, home, made.id, 1), code('PT409', 'WISH_CHANGED'));
  await assert.rejects(grant(db, guest, home, made.id, 1), code('PT409', 'WISH_CHANGED'));
  // Nor does a version the wish never had.
  await assert.rejects(change(db, guest, home, made.id, 3, '놀이공원', 30), code('PT409', 'WISH_CHANGED'));
  await assert.rejects(remove(db, guest, home, made.id, 3), code('PT409', 'WISH_CHANGED'));
  await assert.rejects(grant(db, guest, home, made.id, 3), code('PT409', 'WISH_CHANGED'));
  // Another household's wish is not found here, nor is one that does not exist.
  const theirs = await make(db, outsider, other, '캠핑', 10);
  await assert.rejects(change(db, owner, home, theirs.id, 1, '캠핑', 10), code('PT404', 'NOT_FOUND'));
  await assert.rejects(remove(db, owner, home, theirs.id, 1), code('PT404', 'NOT_FOUND'));
  await assert.rejects(grant(db, owner, home, theirs.id, 1), code('PT404', 'NOT_FOUND'));
  await assert.rejects(grant(db, owner, home, randomUUID(), 1), code('PT404', 'NOT_FOUND'));
  assert.deepEqual((await stored(db)).map((wish) => [wish.title, wish.version]), [['피자 파티', 2], ['캠핑', 1]]);
  // Each household's wish counts its own hearts.
  await earn(db, other, 2, outsider);
  assert.equal((await board(db, outsider, other)).wish.hearts, 2);
  assert.equal((await board(db, owner, home)).wish.hearts, 4);

  // Asking for fewer hearts than are gathered makes it ready.
  await assert.rejects(grant(db, owner, home, made.id, 2), code('PT409', 'NOT_REACHED'));
  await earn(db, home, 6);
  const fewer = await change(db, owner, home, made.id, 2, '피자 파티', 10);
  assert.equal(fewer.version, 3);
  const removal = randomUUID();
  // Taken away instead: nothing is left of it, and the same request answers the same.
  assert.deepEqual(await remove(db, guest, home, made.id, 3, removal), { household_id: home, id: made.id, removed: true });
  assert.deepEqual(await remove(db, guest, home, made.id, 3, removal), { household_id: home, id: made.id, removed: true });
  await assert.rejects(remove(db, guest, home, made.id, 3), code('PT404', 'NOT_FOUND'));
  assert.deepEqual(await board(db, owner, home), { daily_limit: 10, wish: null, granted: [] });
  assert.deepEqual((await stored(db)).map((wish) => wish.title), ['캠핑']);

  // A wish made again counts from when it is made again.
  const again = await make(db, guest, home, '피자 파티', 10);
  now = await board(db, owner, home);
  assert.deepEqual([now.wish.id, now.wish.hearts, now.wish.version, now.wish.created_by], [again.id, 0, 1, guest]);
});

test('a wish says one line of 1 to 40 letters and takes 10 to 1000 hearts', async (t) => {
  const { db, home } = await family(t);
  const invalid = code('22023', 'VALIDATION_ERROR');
  for (const [title, hearts] of [[null, 10], ['', 10], ['  \n ', 10], ['가'.repeat(41), 10], ['치킨\n파티', 10], ['치킨\u0007', 10],
    ['치킨 파티', 9], ['치킨 파티', 1001], ['치킨 파티', null], ['치킨 파티', 0], ['치킨 파티', -10]]) {
    await assert.rejects(make(db, owner, home, title, hearts), invalid, JSON.stringify([title, hearts]));
  }
  await assert.rejects(make(db, owner, null, '치킨 파티', 10), invalid);
  await assert.rejects(make(db, owner, home, '치킨 파티', 10, null), invalid);
  assert.deepEqual(await stored(db), []);

  const made = await make(db, owner, home, `  ${'가'.repeat(40)}  `, 1000);
  assert.deepEqual([made.title, made.hearts_needed], ['가'.repeat(40), 1000]);
  for (const [title, hearts] of [[null, 10], [' ', 10], ['가'.repeat(41), 10], ['치킨\r파티', 10], ['치킨 파티', 9], ['치킨 파티', 1001], ['치킨 파티', null]]) {
    await assert.rejects(change(db, owner, home, made.id, 1, title, hearts), invalid, JSON.stringify([title, hearts]));
  }
  await assert.rejects(change(db, owner, null, made.id, 1, '치킨 파티', 10), invalid);
  await assert.rejects(change(db, owner, home, null, 1, '치킨 파티', 10), invalid);
  await assert.rejects(change(db, owner, home, made.id, null, '치킨 파티', 10), invalid);
  await assert.rejects(change(db, owner, home, made.id, 1, '치킨 파티', 10, null), invalid);
  for (const run of [remove, grant]) {
    await assert.rejects(run(db, owner, null, made.id, 1), invalid);
    await assert.rejects(run(db, owner, home, null, 1), invalid);
    await assert.rejects(run(db, owner, home, made.id, null), invalid);
    await assert.rejects(run(db, owner, home, made.id, 1, null), invalid);
  }
  assert.deepEqual((await stored(db)).map((wish) => [wish.title, wish.hearts_needed, wish.version]), [['가'.repeat(40), 1000, 1]]);
  const smallest = await change(db, owner, home, made.id, 1, '가', 10);
  assert.deepEqual([smallest.title, smallest.hearts_needed, smallest.version], ['가', 10, 2]);
  const largest = await change(db, owner, home, made.id, 2, '가'.repeat(40), 1000);
  assert.deepEqual([largest.title, largest.hearts_needed, largest.version], ['가'.repeat(40), 1000, 3]);

  // The table refuses what the commands refuse. Each row here is wrong in one way only.
  const row = (title, hearts, { version = 1, granted = 'now()' } = {}) => db.query(
    `insert into zipmori_private.family_wishes (household_id, title, hearts_needed, version, granted_at)
      values ($1, $2, $3, $4, ${granted})`, [home, title, hearts, version]);
  await assert.rejects(row(' 치킨', 10), code('23514'));
  await assert.rejects(row('치킨 ', 10), code('23514'));
  await assert.rejects(row('', 10), code('23514'));
  await assert.rejects(row('가'.repeat(41), 10), code('23514'));
  await assert.rejects(row('치킨\n파티', 10), code('23514'));
  await assert.rejects(row('치킨', 9), code('23514'));
  await assert.rejects(row('치킨', 1001), code('23514'));
  await assert.rejects(row('치킨', 10, { version: 0 }), code('23514'));
  await assert.rejects(row('치킨', 10, { granted: "now() - interval '1 microsecond'" }), code('23514'), 'it cannot come true before it was made');
  await assert.rejects(row('치킨', 10, { granted: 'null' }), code('23505'), 'one open wish per household');
  // And it takes what they take: the longest and the shortest title, the most and the fewest hearts.
  await row('가'.repeat(40), 1000);
  await row('가', 10);
  assert.equal((await stored(db)).length, 3);
});

test('only the active members of the household read and change its wish', async (t) => {
  const { db, home, other } = await family(t);
  const made = await make(db, guest, home, '치킨 파티', 10);
  const forbidden = code('42501');
  for (const user of [outsider, null]) {
    await assert.rejects(board(db, user, home), forbidden);
    await assert.rejects(make(db, user, home, '놀이공원', 10), user ? code('42501', 'FORBIDDEN') : forbidden);
    await assert.rejects(change(db, user, home, made.id, 1, '놀이공원', 10), user ? code('42501', 'FORBIDDEN') : forbidden);
    await assert.rejects(remove(db, user, home, made.id, 1), user ? code('42501', 'FORBIDDEN') : forbidden);
    await assert.rejects(grant(db, user, home, made.id, 1), user ? code('42501', 'FORBIDDEN') : forbidden);
  }
  await assert.rejects(board(db, outsider, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(board(db, owner, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(board(db, owner, randomUUID()), code('42501', 'NOT_MEMBER'));
  assert.deepEqual(await board(db, outsider, other), { daily_limit: 10, wish: null, granted: [] }, 'their own household has its own board');

  // Someone who left reads and changes nothing more, and the wish they wrote no longer names them.
  assert.equal((await board(db, owner, home)).wish.created_by, guest);
  const request = randomUUID();
  const mine = await change(db, guest, home, made.id, 1, '치킨 파티', 20, request);
  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, guest]));
  await assert.rejects(board(db, guest, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(change(db, guest, home, made.id, mine.version, '놀이공원', 10), code('42501', 'FORBIDDEN'));
  await assert.rejects(remove(db, guest, home, made.id, mine.version), code('42501', 'FORBIDDEN'));
  await assert.rejects(grant(db, guest, home, made.id, mine.version), code('42501', 'FORBIDDEN'));
  await assert.rejects(change(db, guest, home, made.id, 1, '치킨 파티', 20, request), code('42501', 'FORBIDDEN'), 'nor is an old answer read again');
  await assert.rejects(make(db, guest, home, '놀이공원', 10), code('42501', 'FORBIDDEN'));
  await addMember(db, other, guest, outsider);
  const now = await board(db, owner, home);
  assert.deepEqual([now.wish.id, now.wish.title, now.wish.hearts_needed, now.wish.created_by, now.wish.version], [made.id, '치킨 파티', 20, null, 2]);
  assert.equal((await board(db, guest, other)).wish, null, 'belonging to another household shows them nothing of this one');
  assert.equal((await stored(db))[0].created_by, guest, 'kept in the row: they are named again if they come back');
  await addMember(db, home, guest);
  assert.equal((await board(db, owner, home)).wish.created_by, guest);

  // The app's roles reach the wishes only through the commands.
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const [{ any }] = (await db.query("select has_table_privilege($1, 'zipmori_private.family_wishes', 'SELECT,INSERT,UPDATE,DELETE') as any", [role])).rows;
    assert.equal(any, false, role);
  }
  await asUser(db, owner, () => assert.rejects(db.query('select * from zipmori_private.family_wishes'), forbidden));
  await asUser(db, owner, () => assert.rejects(db.query('select zipmori_private.hearts_since($1, now())', [home]), forbidden));
});

test('the wishes that came true are listed latest first, twenty at most, each household its own', async (t) => {
  const { db, home, other } = await family(t);
  for (let index = 1; index <= 21; index += 1) {
    await db.query(`insert into zipmori_private.family_wishes (household_id, title, hearts_needed, created_at, granted_at)
      values ($1, $2, 10, now() - make_interval(days => $3 + 1), now() - make_interval(days => $3))`, [home, `소원 ${index}`, index]);
  }
  await db.query(`insert into zipmori_private.family_wishes (household_id, title, hearts_needed, created_at, granted_at)
    values ($1, '남의 소원', 10, now() - interval '2 hours', now() - interval '1 hour')`, [other]);
  const { wish, granted } = await board(db, member, home);
  assert.equal(wish, null);
  assert.deepEqual(granted.map((entry) => entry.title), Array.from({ length: 20 }, (_, index) => `소원 ${index + 1}`));
  assert.ok(granted.every((entry, index) => index === 0 || granted[index - 1].granted_at > entry.granted_at));
  assert.deepEqual((await board(db, outsider, other)).granted.map((entry) => entry.title), ['남의 소원']);
  // An open wish sits beside them.
  const made = await make(db, owner, home, '새 소원', 10);
  const now = await board(db, owner, home);
  assert.deepEqual([now.wish.id, now.granted.length], [made.id, 20]);
});

test('a request sent again with anything changed is refused; sent again as it was, it answers the same', async (t) => {
  const { db, home, other } = await family(t);
  await addMember(db, other, owner, outsider);
  const conflict = code('PT409', 'CONFLICT');

  const making = randomUUID();
  const made = await make(db, owner, home, '치킨 파티', 100, making);
  for (const [household, title, hearts] of [[other, '치킨 파티', 100], [home, '피자 파티', 100], [home, '치킨 파티', 50]]) {
    await assert.rejects(make(db, owner, household, title, hearts, making), conflict, JSON.stringify([household === other, title, hearts]));
  }
  assert.deepEqual(await make(db, owner, home, '치킨 파티', 100, making), made);
  await assert.rejects(make(db, member, home, '치킨 파티', 100, making), code('PT409', 'WISH_EXISTS'), 'another person\'s request is another request');

  const stranger = randomUUID();
  const changing = randomUUID();
  const changed = await change(db, owner, home, made.id, 1, '피자 파티', 10, changing);
  for (const [household, id, version, title, hearts] of [[other, made.id, 1, '피자 파티', 10], [home, stranger, 1, '피자 파티', 10],
    [home, made.id, 2, '피자 파티', 10], [home, made.id, 1, '치킨 파티', 10], [home, made.id, 1, '피자 파티', 100]]) {
    await assert.rejects(change(db, owner, household, id, version, title, hearts, changing), conflict,
      JSON.stringify([household === other, id === stranger, version, title, hearts]));
  }
  assert.deepEqual(await change(db, owner, home, made.id, 1, '피자 파티', 10, changing), changed);

  await earn(db, home, 10);
  const granting = randomUUID();
  const granted = await grant(db, owner, home, made.id, 2, granting);
  for (const [household, id, version] of [[other, made.id, 2], [home, stranger, 2], [home, made.id, 1]]) {
    await assert.rejects(grant(db, owner, household, id, version, granting), conflict, JSON.stringify([household === other, id === stranger, version]));
  }
  assert.deepEqual(await grant(db, owner, home, made.id, 2, granting), granted);

  const next = await make(db, owner, home, '놀이공원', 30);
  const removing = randomUUID();
  const removed = await remove(db, owner, home, next.id, 1, removing);
  for (const [household, id, version] of [[other, next.id, 1], [home, stranger, 1], [home, next.id, 2]]) {
    await assert.rejects(remove(db, owner, household, id, version, removing), conflict, JSON.stringify([household === other, id === stranger, version]));
  }
  assert.deepEqual(await remove(db, owner, home, next.id, 1, removing), removed);
  // One request id is kept apart for each command.
  await assert.rejects(grant(db, owner, home, next.id, 1, removing), code('PT404', 'NOT_FOUND'));
  assert.deepEqual((await stored(db)).map((wish) => [wish.title, wish.version, wish.granted]), [['피자 파티', 3, true]]);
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

test('a wish stays when its writer leaves or deletes the account; a closed household keeps its wishes to itself', async (t) => {
  const { db, home, other } = await family(t);
  const made = await make(db, member, home, '치킨 파티', 10);
  await earn(db, home, 2, member);
  assert.equal((await board(db, owner, home)).wish.created_by, member);

  await withdraw(db, member);
  let now = await board(db, owner, home);
  assert.deepEqual([now.wish.id, now.wish.created_by, now.wish.hearts], [made.id, null, 2], 'the wish and its hearts stay; the writer is no longer named');
  assert.equal((await stored(db))[0].created_by, member, 'kept until the account is deleted');
  await purge(db, member);
  assert.deepEqual((await stored(db)).map((wish) => [wish.title, wish.created_by]), [['치킨 파티', null]]);
  now = await board(db, owner, home);
  assert.deepEqual([now.wish.id, now.wish.created_by, now.wish.hearts, now.wish.version], [made.id, null, 2, 1]);
  // The others go on with it.
  await earn(db, home, 8);
  const granted = await grant(db, guest, home, made.id, 1);
  assert.ok(granted.granted_at);

  // The other household closes: nobody reads its board any more.
  await make(db, outsider, other, '캠핑', 10);
  await withdraw(db, outsider);
  await assert.rejects(board(db, outsider, other), code('42501', 'NOT_MEMBER'));
  assert.deepEqual((await stored(db)).map((wish) => [wish.title, wish.granted]), [['치킨 파티', true], ['캠핑', false]]);
  // When that account is deleted its closed household goes, with its wish.
  await purge(db, outsider);
  assert.deepEqual((await stored(db)).map((wish) => [wish.title, wish.granted]), [['치킨 파티', true]]);
  assert.equal((await board(db, owner, home)).granted.length, 1);
});

test('the commands are for signed-in members only, and the hearts already earned are left as they were', async (t) => {
  // Supabase grants new functions in public to anon, authenticated and service_role by default; the test platform
  // does not, so set that up first to see the migration take it back.
  const { db, applyRest } = await setupBefore(t, migration);
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await db.exec('alter default privileges in schema zipmori_private grant all on tables to anon, authenticated, service_role');
  await db.exec('alter default privileges in schema zipmori_private grant execute on functions to anon, authenticated, service_role');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '소원 가족'));
  await setToday(db, '2027-01-04');
  await earn(db, home, 3);
  const before = await book(db, owner, home);
  await applyRest();
  assert.deepEqual(await book(db, owner, home), before);
  assert.deepEqual(await board(db, owner, home), { daily_limit: 10, wish: null, granted: [] });

  const flags = async (names) => (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      p.provolatile as volatility, pg_get_function_result(p.oid) as result,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'zipmori_private') and p.proname = any($1) order by 1`, [names])).rows;
  const command = { definer: true, config: ['search_path=""'], anon: false, signed_in: true, service: false, result: 'jsonb' };
  const helper = { config: ['search_path=""'], anon: false, signed_in: false, service: false };
  assert.deepEqual(await flags(['make_family_wish', 'change_family_wish', 'remove_family_wish', 'grant_family_wish', 'get_family_wish',
    'hearts_since', 'family_wish_receipt', 'family_wish_title', 'open_family_wish']), [
    { fn: 'change_family_wish(uuid,uuid,uuid,integer,text,integer)', ...command, volatility: 'v' },
    { fn: 'get_family_wish(uuid)', ...command, volatility: 's' },
    { fn: 'grant_family_wish(uuid,uuid,uuid,integer)', ...command, volatility: 'v' },
    { fn: 'make_family_wish(uuid,uuid,text,integer)', ...command, volatility: 'v' },
    { fn: 'remove_family_wish(uuid,uuid,uuid,integer)', ...command, volatility: 'v' },
    { fn: 'zipmori_private.family_wish_receipt(zipmori_private.family_wishes)', ...helper, definer: false, volatility: 'i', result: 'jsonb' },
    { fn: 'zipmori_private.family_wish_title(text)', ...helper, definer: false, volatility: 'i', result: 'text' },
    { fn: 'zipmori_private.hearts_since(uuid,timestamp with time zone)', ...helper, definer: false, volatility: 's', result: 'integer' },
    { fn: 'zipmori_private.open_family_wish(uuid,uuid,integer)', ...helper, definer: false, volatility: 'v', result: 'zipmori_private.family_wishes' },
  ]);
  const [{ secured, policies }] = (await db.query(`select c.relrowsecurity as secured,
    (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c where c.oid = 'zipmori_private.family_wishes'::regclass`)).rows;
  assert.deepEqual({ secured, policies }, { secured: true, policies: 0 });
  // A household that is deleted takes its wishes with it; a writer who is deleted leaves the wish, unnamed.
  assert.deepEqual((await db.query(`select a.attname as key, c.confdeltype as rule from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.conrelid = 'zipmori_private.family_wishes'::regclass and c.contype = 'f' order by 1`)).rows,
    [{ key: 'created_by', rule: 'n' }, { key: 'household_id', rule: 'c' }]);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const [{ any }] = (await db.query("select has_table_privilege($1, 'zipmori_private.family_wishes', 'SELECT,INSERT,UPDATE,DELETE') as any", [role])).rows;
    assert.equal(any, false, role);
  }
});
