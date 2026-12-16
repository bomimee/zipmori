// S21-B: character avatars. Your own only, read by the people of a household you are in, exactly the app's choices.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { avatarParts } from '../src/features/avatar/avatarOptions.ts';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup } from './db-harness.mjs';

const choice = { hair: 'bun', hair_color: 'chestnut', skin: 'fair', outfit: 'sage', accessory: 'ribbon' };
const save = (db, user, style) => asUser(db, user, async () =>
  (await db.query('select public.set_my_avatar($1) as style', [style === undefined ? null : JSON.stringify(style)])).rows[0].style);
const list = (db, user, home) => asUser(db, user, async () => (await db.query(
  'select user_id as user, avatar_style as style from public.list_member_avatars($1)', [home])).rows);
const stored = async (db, user) => (await db.query('select avatar_style from public.profiles where user_id = $1', [user])).rows[0].avatar_style;
const valid = async (db, style) => (await db.query('select zipmori_private.valid_avatar_style($1) as ok', [JSON.stringify(style)])).rows[0].ok;

test('an avatar is exactly the five parts the app offers, saved by its owner through the command', async (t) => {
  const db = await setup(t);
  // The app's lists and the database's agree: every app choice passes, and only those.
  for (const [part, options] of Object.entries(avatarParts)) {
    for (const { value } of options) assert.equal(await valid(db, { ...choice, [part]: value }), true, `${part}: ${value}`);
    assert.equal(await valid(db, { ...choice, [part]: 'other' }), false, `${part}: a value the app does not offer`);
  }
  assert.deepEqual(Object.keys(avatarParts).sort(), Object.keys(choice).sort());

  assert.equal(await stored(db, owner), null, 'nobody has one until they choose');
  assert.deepEqual(await save(db, owner, choice), choice);
  assert.deepEqual(await stored(db, owner), choice);
  const { hair, ...missing } = choice;
  for (const bad of [missing, { ...choice, hat: 'cap' }, { ...choice, hair: 'mohawk' }, { ...choice, hair: ['bun'] },
    { ...choice, skin: 1 }, { ...choice, accessory: null }, 'bun', [choice], { ...choice, hair: hair.toUpperCase() }]) {
    await assert.rejects(save(db, owner, bad), code('22023', 'VALIDATION_ERROR'), JSON.stringify(bad));
  }
  assert.deepEqual(await stored(db, owner), choice, 'a refused save changes nothing');

  // Null, in SQL or as JSON, puts the default back.
  assert.equal(await save(db, owner, undefined), null);
  assert.equal(await stored(db, owner), null);
  await save(db, owner, choice);
  assert.equal(await asUser(db, owner, async () => (await db.query("select public.set_my_avatar('null'::jsonb) as style")).rows[0].style), null);
  assert.equal(await stored(db, owner), null);

  // The command touches the caller's row only; nobody writes the column directly, and anon cannot call it.
  await save(db, member, { ...choice, outfit: 'plum' });
  assert.equal(await stored(db, owner), null);
  await asUser(db, member, async () => {
    await assert.rejects(db.query('update public.profiles set avatar_style = $2 where user_id = $1', [member, JSON.stringify(choice)]), code('42501'));
    assert.deepEqual((await db.query('select user_id, avatar_style from public.profiles')).rows,
      [{ user_id: member, avatar_style: { ...choice, outfit: 'plum' } }], 'you read your own row, avatar included');
  });
  await assert.rejects(save(db, null, choice), code('42501'));
  // Even the owner role cannot store a broken one around the command.
  await assert.rejects(db.query('update public.profiles set avatar_style = $2 where user_id = $1', [owner, JSON.stringify({ hair: 'bun' })]), code('23514'));
  // A save stamps updated_at, like the nickname.
  await db.query("update public.profiles set updated_at = '2026-01-01T00:00:00Z' where user_id = $1", [owner]);
  await save(db, owner, choice);
  assert.equal((await db.query("select updated_at > '2026-01-02T00:00:00Z' as moved from public.profiles where user_id = $1", [owner])).rows[0].moved, true);
});

test('the people of a household read its active members avatars; others and leavers do not', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '아바타 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  await save(db, owner, choice);
  await save(db, outsider, { ...choice, hair: 'spiky' });
  const expected = [{ user: owner, style: choice }, { user: member, style: null }, { user: guest, style: null }];
  assert.deepEqual(await list(db, owner, home), expected, 'joining order; not chosen yet is null');
  assert.deepEqual(await list(db, member, home), expected);
  assert.deepEqual(await list(db, outsider, other), [{ user: outsider, style: { ...choice, hair: 'spiky' } }]);

  await assert.rejects(list(db, outsider, home), code('42501', 'NOT_MEMBER'), 'another household cannot read them');
  await assert.rejects(list(db, owner, other), code('42501', 'NOT_MEMBER'));
  await assert.rejects(list(db, owner, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(list(db, null, home), code('42501'));

  // Leaving ends it both ways: the leaver is no longer listed and no longer reads the household.
  await asUser(db, guest, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), home]));
  assert.deepEqual(await list(db, owner, home), expected.slice(0, 2));
  await assert.rejects(list(db, guest, home), code('42501', 'NOT_MEMBER'));
  // A closed household is gone for its last member too.
  await asUser(db, outsider, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), other]));
  await assert.rejects(list(db, outsider, other), code('42501', 'NOT_MEMBER'));
});
