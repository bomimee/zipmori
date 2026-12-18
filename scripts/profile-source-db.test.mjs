// S18-K: where the profile photo came from, so the owner can pick '카카오 프로필 사진' or '내가 올린 사진' (migration 30).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, member, outsider, owner, setup, setupBefore } from './db-harness.mjs';

const upload = (db, user, name) => asUser(db, user, () => db.query("insert into storage.objects (bucket_id, name) values ('profile-photos', $1)", [name]));
const setPhoto = (db, user, name) => asUser(db, user, async () => (await db.query('select public.set_profile_photo($1) as previous', [name])).rows[0].previous);
const setSocial = (db, user, name, provider) => asUser(db, user, async () =>
  (await db.query('select public.set_social_profile_photo($1, $2) as previous', [name, provider])).rows[0].previous);
const setFace = (db, user, face) => asUser(db, user, () => db.query('select public.set_my_face($1)', [face]));
const look = async (db, user) => (await db.query('select avatar_path, face, photo_source from public.profiles where user_id = $1', [user])).rows[0];
const photos = (db, user, home) => asUser(db, user, async () => Object.fromEntries((await db.query(
  'select user_id, avatar_path from public.list_member_profiles($1)', [home])).rows.map((row) => [row.user_id, row.avatar_path])));

test('photos from before keep an unknown source; a source only with a photo, and only the known ones', async (t) => {
  const { db, applyRest } = await setupBefore(t, '20261218000200_profile_photo_source.sql');
  await db.query('update public.profiles set avatar_path = $2, face = $3 where user_id = $1', [owner, `${owner}/old.jpg`, 'avatar']);
  await applyRest();
  assert.deepEqual(await look(db, owner), { avatar_path: `${owner}/old.jpg`, face: 'avatar', photo_source: null }, 'the photo and choice stay');
  assert.deepEqual(await look(db, member), { avatar_path: null, face: 'avatar', photo_source: null });
  // The table keeps the rule whoever writes.
  await assert.rejects(db.query("update public.profiles set photo_source = 'kakao' where user_id = $1", [member]), code('23514'));
  await assert.rejects(db.query("update public.profiles set photo_source = 'apple' where user_id = $1", [owner]), code('23514'));
  await db.query("update public.profiles set photo_source = 'upload' where user_id = $1", [owner]);
  await assert.rejects(db.query("update public.profiles set avatar_path = null, face = 'avatar' where user_id = $1", [owner]), code('23514'),
    'a source cannot outlive its photo');
});

test('a social picture keeps its login, an album photo is upload, and switching back and forth keeps the photo', async (t) => {
  const db = await setup(t);
  const kakao = `${member}/k1.jpg`;
  await upload(db, member, kakao);
  assert.equal(await setSocial(db, member, kakao, 'kakao'), null, 'nothing to remove the first time');
  assert.deepEqual(await look(db, member), { avatar_path: kakao, face: 'photo', photo_source: 'kakao' }, 'shown at once, as Kakao');
  assert.deepEqual(await asUser(db, member, async () => (await db.query('select user_id, photo_source from public.profiles')).rows),
    [{ user_id: member, photo_source: 'kakao' }], 'its owner reads the source of their own row only');

  await setFace(db, member, 'avatar');
  assert.deepEqual(await look(db, member), { avatar_path: kakao, face: 'avatar', photo_source: 'kakao' }, 'the avatar keeps the photo');
  await setFace(db, member, 'photo');
  assert.equal((await look(db, member)).photo_source, 'kakao', 'and the photo comes back as it was');

  const album = `${member}/a1.png`;
  await upload(db, member, album);
  assert.equal(await setPhoto(db, member, album), kakao, 'the Kakao copy is returned to be removed: one photo slot');
  assert.deepEqual(await look(db, member), { avatar_path: album, face: 'photo', photo_source: 'upload' });

  const google = `${member}/g1.webp`;
  await upload(db, member, google);
  await setFace(db, member, 'avatar');
  assert.equal(await setSocial(db, member, google, 'google'), album);
  assert.deepEqual(await look(db, member), { avatar_path: google, face: 'photo', photo_source: 'google' }, 'a new picture shows it, even after the avatar');
  assert.equal(await setSocial(db, member, google, 'naver'), null, 'the same file again: nothing to remove');
  assert.equal((await look(db, member)).photo_source, 'naver');

  await setPhoto(db, member, null);
  assert.deepEqual(await look(db, member), { avatar_path: null, face: 'avatar', photo_source: null }, 'no photo: avatar, no source');
});

test('the social command checks the login name, the file and the caller like the upload command', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '출처 가족'));
  await addMember(db, home, member);
  const mine = `${member}/k.jpg`;
  await upload(db, member, mine);
  for (const bad of [null, '', 'upload', 'KAKAO', 'apple', 'custom:naver']) {
    await assert.rejects(setSocial(db, member, mine, bad), code('22023', 'VALIDATION_ERROR'), String(bad));
  }
  await assert.rejects(setSocial(db, member, null, 'kakao'), code('22023', 'VALIDATION_ERROR'), 'removing goes through set_profile_photo');
  await assert.rejects(setSocial(db, outsider, mine, 'kakao'), code('22023', 'VALIDATION_ERROR'), "someone else's file");
  await assert.rejects(setSocial(db, member, `${member}/missing.jpg`, 'kakao'), code('PT404', 'PHOTO_NOT_UPLOADED'));
  await assert.rejects(setSocial(db, null, mine, 'kakao'), code('42501'));
  assert.deepEqual(await look(db, member), { avatar_path: null, face: 'avatar', photo_source: null }, 'nothing changed');
  await assert.rejects(asUser(db, member, () => db.query("update public.profiles set photo_source = 'kakao' where user_id = $1", [member])), code('42501'));

  await setSocial(db, member, mine, 'kakao');
  assert.deepEqual(await photos(db, owner, home), { [owner]: null, [member]: mine }, 'the household sees it like any photo');
  await setFace(db, member, 'avatar');
  assert.deepEqual(await photos(db, owner, home), { [owner]: null, [member]: null }, 'and not while the avatar is chosen');
});
