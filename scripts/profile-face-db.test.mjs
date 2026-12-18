// S18-J: what the household sees next to a name, the avatar or the profile photo (migration 29).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, member, outsider, owner, setup, setupBefore } from './db-harness.mjs';

const upload = (db, user, name) => asUser(db, user, () => db.query("insert into storage.objects (bucket_id, name) values ('profile-photos', $1)", [name]));
const setPhoto = (db, user, name) => asUser(db, user, async () => (await db.query('select public.set_profile_photo($1) as previous', [name])).rows[0].previous);
const setFace = (db, user, face) => asUser(db, user, async () => (await db.query('select public.set_my_face($1) as face', [face])).rows[0].face);
const faceOf = async (db, user) => (await db.query('select face from public.profiles where user_id = $1', [user])).rows[0].face;
const ownFace = (db, user) => asUser(db, user, async () => (await db.query('select user_id, face from public.profiles')).rows);
const photos = (db, user, home) => asUser(db, user, async () => Object.fromEntries((await db.query(
  'select user_id, avatar_path from public.list_member_profiles($1)', [home])).rows.map((row) => [row.user_id, row.avatar_path])));
const visible = (db, user) => asUser(db, user, async () =>
  (await db.query("select name from storage.objects where bucket_id = 'profile-photos' order by name")).rows.map((row) => row.name));

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '모습 가족'));
  await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  return { db, home };
}

test('people who already had a photo keep showing it; everyone else starts with the avatar', async (t) => {
  const { db, applyRest } = await setupBefore(t, '20261218000100_profile_face.sql');
  await db.query('update public.profiles set avatar_path = $2 where user_id = $1', [owner, `${owner}/old.jpg`]);
  await applyRest();
  assert.deepEqual([await faceOf(db, owner), await faceOf(db, member)], ['photo', 'avatar']);
  // The table keeps the rule whoever writes: a photo face needs a photo, and only the two known values.
  await assert.rejects(db.query("update public.profiles set face = 'photo' where user_id = $1", [member]), code('23514'));
  await assert.rejects(db.query("update public.profiles set face = 'sticker' where user_id = $1", [owner]), code('23514'));
  await assert.rejects(db.query('update public.profiles set avatar_path = null where user_id = $1', [owner]), code('23514'));
});

test('the choice: only through the command, the photo only when there is one, and a new photo or none switches it', async (t) => {
  const { db } = await family(t);
  assert.deepEqual(await ownFace(db, member), [{ user_id: member, face: 'avatar' }], 'you read your own choice, and only yours');
  await assert.rejects(setFace(db, member, 'photo'), code('22023', 'PHOTO_REQUIRED'));
  for (const bad of [null, '', 'PHOTO', 'sticker']) await assert.rejects(setFace(db, member, bad), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(setFace(db, null, 'avatar'), code('42501'));
  await assert.rejects(asUser(db, member, () => db.query("update public.profiles set face = 'avatar' where user_id = $1", [member])), code('42501'));

  const first = `${member}/a1.jpg`;
  await upload(db, member, first);
  await setPhoto(db, member, first);
  assert.equal(await faceOf(db, member), 'photo', 'a new photo is what the household sees');
  await db.query("update public.profiles set updated_at = '2026-01-01T00:00:00Z' where user_id = $1", [member]);
  assert.equal(await setFace(db, member, 'avatar'), 'avatar');
  const { rows: [{ moved }] } = await db.query("select updated_at > '2026-01-02T00:00:00Z' as moved from public.profiles where user_id = $1", [member]);
  assert.equal(moved, true);
  assert.equal(await setFace(db, member, 'photo'), 'photo');
  assert.equal(await setFace(db, member, 'photo'), 'photo', 'the same choice again is fine');
  await setPhoto(db, member, null);
  assert.equal(await faceOf(db, member), 'avatar', 'no photo: back to the avatar');
  await upload(db, member, `${member}/a2.png`);
  await setFace(db, member, 'avatar');
  await setPhoto(db, member, `${member}/a2.png`);
  assert.equal(await faceOf(db, member), 'photo', 'choosing a photo again shows it, even after picking the avatar');
});

test('while the avatar is chosen, the photo is its owner\'s only: not listed, not readable by the household', async (t) => {
  const { db, home } = await family(t);
  const photo = `${member}/me.webp`;
  await upload(db, member, photo);
  await setPhoto(db, member, photo);
  assert.deepEqual(await photos(db, owner, home), { [owner]: null, [member]: photo });
  assert.deepEqual(await visible(db, owner), [photo]);

  await setFace(db, member, 'avatar');
  assert.deepEqual(await photos(db, owner, home), { [owner]: null, [member]: null }, 'the household gets no photo to show');
  assert.deepEqual(await photos(db, member, home), { [owner]: null, [member]: null }, 'the list is the same for its owner');
  assert.deepEqual(await visible(db, owner), [], 'and cannot read the file');
  assert.deepEqual(await visible(db, member), [photo], 'its owner still can, to show it on their profile');
  assert.equal((await asUser(db, member, async () => (await db.query('select avatar_path from public.get_my_profile()')).rows[0])).avatar_path, photo);

  await setFace(db, member, 'photo');
  assert.deepEqual(await visible(db, owner), [photo]);
  assert.deepEqual(await visible(db, outsider), [], 'never people outside the household');
});
