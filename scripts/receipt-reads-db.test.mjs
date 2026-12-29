// S24-J-B: a photo of a receipt costs money to read, so the database counts them before one is sent: a person's a day,
// everyone's a day, only for a member who is 14 or over. What could not be read is given back by the function alone.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const begin = (db, user, home) => asUser(db, user, () => rpc(db, 'select public.begin_receipt_read($1) as result', [home]));
/** As the function does it, with the service key. */
const release = async (db, id, role = 'service_role') => {
  await db.exec(`set role ${role}`);
  try {
    return await rpc(db, 'select public.release_receipt_read($1) as result', [id]);
  } finally {
    await db.exec('reset role');
  }
};
const setAge = (db, user, age) => asUser(db, user, () => rpc(db, 'select public.set_my_age_group($1) as result', [age]));
const korea = "(now() at time zone 'Asia/Seoul')::date";
// The rows as they are kept, read past RLS as the database owner.
const kept = async (db) => (await db.query(`select id, user_id, read_on = ${korea} as today from zipmori_private.receipt_reads order by user_id, id`)).rows;
const count = async (db, user) => (await kept(db)).filter((row) => row.user_id === user).length;
/** As if so many photos had been read on the day so many days from now. */
const earlier = (db, user, photos, days = 0) =>
  db.query(`insert into zipmori_private.receipt_reads (user_id, read_on) select $1, ${korea} + $3::integer from generate_series(1, $2)`, [user, photos, days]);

const limit = code('PT429', 'RECEIPT_LIMIT');
const busy = code('PT429', 'RECEIPT_BUSY');

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '영수증 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  for (const user of [owner, member, outsider]) await setAge(db, user, 'AT_LEAST_14');
  return { db, home, other };
}

test('a photo is counted for the person who sent it, ten a day', async (t) => {
  const { db, home, other } = await family(t);
  const answers = [];
  for (let photo = 0; photo < 10; photo += 1) answers.push(await begin(db, owner, home));
  assert.ok(answers.every((answer) => Object.keys(answer).join() === 'read_id'));
  assert.deepEqual((await kept(db)).map((row) => row.id).sort(), answers.map((answer) => answer.read_id).sort());
  assert.ok((await kept(db)).every((row) => row.user_id === owner && row.today));
  await assert.rejects(begin(db, owner, home), limit);
  assert.equal(await count(db, owner), 10, 'a refusal counts nothing');
  // It is the person's: the others in the family and elsewhere have their own.
  await begin(db, member, home);
  await begin(db, outsider, other);
  assert.deepEqual([await count(db, member), await count(db, outsider)], [1, 1]);
  // Another family of the same person does not add to it.
  await addMember(db, other, owner, outsider);
  await assert.rejects(begin(db, owner, other), limit);
});

test('a photo that was not read is given back, once, and only by the function', async (t) => {
  const { db, home } = await family(t);
  await earlier(db, owner, 9);
  const { read_id: id } = await begin(db, owner, home);
  await assert.rejects(begin(db, owner, home), limit);
  await assert.rejects(asUser(db, owner, () => rpc(db, 'select public.release_receipt_read($1) as result', [id])), code('42501'));
  await assert.rejects(release(db, id, 'anon'), code('42501'));
  assert.equal(await count(db, owner), 10);
  assert.equal(await release(db, id), true);
  assert.equal(await count(db, owner), 9);
  assert.deepEqual([await release(db, id), await release(db, randomUUID()), await release(db, null)], [false, false, false]);
  await begin(db, owner, home);
  await assert.rejects(begin(db, owner, home), limit);
});

test('all the photos of a day together have a limit, which the person\'s own comes before', async (t) => {
  const { db, home, other } = await family(t);
  await earlier(db, outsider, 89);
  await earlier(db, owner, 9);
  await begin(db, owner, home);
  await begin(db, member, home);
  assert.equal((await kept(db)).length, 100);
  await assert.rejects(begin(db, member, home), busy);
  await assert.rejects(begin(db, owner, home), limit, 'their own limit is the one that is theirs to know');
  await assert.rejects(begin(db, outsider, other), limit);
  assert.equal((await kept(db)).length, 100);
});

test('a new day in Korea starts over, and nothing of the day before stays', async (t) => {
  const { db, home } = await family(t);
  await earlier(db, owner, 10, -1);
  await earlier(db, outsider, 95, -1);
  await earlier(db, member, 3, -8);
  await earlier(db, member, 1);
  await begin(db, owner, home);
  assert.deepEqual([await count(db, owner), await count(db, member), await count(db, outsider)], [1, 1, 0]);
  assert.ok((await kept(db)).every((row) => row.today));
  // The day is Korea's wherever the server's clock is set.
  for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    await db.exec(`set timezone = '${zone}'`);
    await begin(db, owner, home);
  }
  assert.equal(await count(db, owner), 3);
  assert.ok((await kept(db)).every((row) => row.today));
});

test('only a member who said they are 14 or over sends a photo to be read', async (t) => {
  const { db, home, other } = await family(t);
  await assert.rejects(begin(db, null, home), code('42501'));
  await assert.rejects(asUser(db, owner, async () => {
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
    return rpc(db, 'select public.begin_receipt_read($1) as result', [home]);
  }), code('28000', 'UNAUTHENTICATED'));
  await assert.rejects(begin(db, owner, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(begin(db, owner, other), code('42501', 'NOT_MEMBER'));
  await assert.rejects(begin(db, owner, randomUUID()), code('42501', 'NOT_MEMBER'));
  // Not asked yet, and a child whose guardian agreed to the app: neither.
  await addMember(db, home, guest);
  await assert.rejects(begin(db, guest, home), code('PT403', 'RECEIPT_AGE'));
  await db.query("update public.profiles set age_group = 'UNDER_14', age_group_set_at = now(), guardian_consented_at = now() where user_id = $1", [guest]);
  await assert.rejects(begin(db, guest, home), code('PT403', 'RECEIPT_AGE'));
  // Someone who left the family is not one of it.
  await begin(db, member, home);
  await asUser(db, member, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), home]));
  await assert.rejects(begin(db, member, home), code('42501', 'NOT_MEMBER'));
  assert.deepEqual((await kept(db)).map((row) => row.user_id), [member]);
});

test('what is kept is who and on which day, nobody reads it, and it goes with the account', async (t) => {
  const { db, home } = await family(t);
  await begin(db, owner, home);
  await begin(db, member, home);
  const { rows } = await db.query(`select column_name from information_schema.columns
    where table_schema = 'zipmori_private' and table_name = 'receipt_reads' order by ordinal_position`);
  assert.deepEqual(rows.map((row) => row.column_name), ['id', 'user_id', 'read_on']);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const sql of ['select 1 from zipmori_private.receipt_reads', 'delete from zipmori_private.receipt_reads', `insert into zipmori_private.receipt_reads (user_id, read_on) values ('${owner}', now())`]) {
      await db.exec(`set role ${role}`);
      try {
        await assert.rejects(db.query(sql), code('42501'), `${role}: ${sql}`);
      } finally {
        await db.exec('reset role');
      }
    }
  }
  await db.query('delete from auth.users where id = $1', [member]);
  assert.deepEqual((await kept(db)).map((row) => row.user_id), [owner]);
});
