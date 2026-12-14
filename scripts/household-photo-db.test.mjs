// S19-E: COM002_GroupImage. The admin makes an uploaded file in the household's folder its cover photo; the active
// members read it with the household; nobody else does.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const upload = (db, user, name) => asUser(db, user, () => db.query("insert into storage.objects (bucket_id, name) values ('household-photos', $1)", [name]));
const setPhoto = (db, user, home, name) => asUser(db, user, async () =>
  (await db.query('select public.set_household_photo($1, $2) as previous', [home, name])).rows[0].previous);
const households = (db, user) => asUser(db, user, async () =>
  (await db.query('select id, photo_path as photo, version from public.households order by created_at')).rows);
const readable = (db, user, name) => asUser(db, user, async () =>
  (await db.query("select 1 from storage.objects where bucket_id = 'household-photos' and name = $1", [name])).rows.length === 1);
const transfer = (db, user, home, to, version) => asUser(db, user, () =>
  rpc(db, 'select public.transfer_household_admin($1, $2, $3, $4) as result', [randomUUID(), home, to, version]));

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '사진 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  return { db, home, other };
}

test('COM002_GroupImage: 10MB images, and only a file in the household folder can be its photo', async (t) => {
  const { db, home, other } = await family(t);
  const { rows: [bucket] } = await db.query("select public, file_size_limit as size, allowed_mime_types as types from storage.buckets where id = 'household-photos'");
  assert.deepEqual(bucket, { public: false, size: 10485760, types: ['image/jpeg', 'image/png', 'image/webp'] });

  // The table keeps the photo in its own household's folder, whoever writes it.
  await assert.rejects(db.query('update public.households set photo_path = $2 where id = $1', [home, `${other}/cover.jpg`]), code('23514'));
  await assert.rejects(db.query('update public.households set photo_path = $2 where id = $1', [home, `${home}/${'a'.repeat(65)}.jpg`]), code('23514'));
  // There is no direct write for people, only the command.
  await assert.rejects(asUser(db, owner, () => db.query('update public.households set photo_path = null where id = $1', [home])), code('42501'));

  await assert.rejects(setPhoto(db, owner, home, `${home}/missing.jpg`), code('PT404', 'PHOTO_NOT_UPLOADED'));
  await upload(db, outsider, `${other}/theirs.jpg`);
  for (const name of [`${other}/theirs.jpg`, 'cover.jpg', `${home}/cover.gif`, `${home}/${'a'.repeat(65)}.png`, `${home}/../x.png`,
    `${home.toUpperCase()}/cover.jpg`, `${home}/cover.jpg/extra.jpg`]) {
    await assert.rejects(setPhoto(db, owner, home, name), code('22023', 'VALIDATION_ERROR'), name);
  }
  await assert.rejects(setPhoto(db, owner, null, `${home}/a.jpg`), code('22023', 'VALIDATION_ERROR'));
  // A file of the same name in another bucket is not this household's photo.
  await db.query("insert into storage.objects (bucket_id, name) values ('item-photos', $1)", [`${home}/stray.jpg`]);
  await assert.rejects(setPhoto(db, owner, home, `${home}/stray.jpg`), code('PT404', 'PHOTO_NOT_UPLOADED'));
  assert.deepEqual((await households(db, owner)).map((row) => row.photo), [null]);
});

test('COM002_GroupImage: the admin sets, replaces and removes it; members see it; the previous file is returned', async (t) => {
  const { db, home, other } = await family(t);
  const [first, second] = [`${home}/first-1.jpg`, `${home}/second_2.webp`];
  await upload(db, owner, first);
  await upload(db, owner, second);
  const before = (await households(db, owner))[0].version;

  assert.equal(await setPhoto(db, owner, home, first), null, 'no photo before');
  assert.deepEqual((await households(db, member)).map((row) => row.photo), [first], 'members read it with the household');
  assert.equal(await readable(db, member, first), true);
  assert.deepEqual(await households(db, outsider), [{ id: other, photo: null, version: 1 }], 'other households see nothing');
  assert.equal(await readable(db, outsider, first), false);
  assert.equal(await readable(db, guest, first), false);

  assert.equal(await setPhoto(db, owner, home, second), first, 'the previous file is returned for removal');
  assert.equal(await setPhoto(db, owner, home, second), null, 'the same photo again: nothing to remove');
  assert.equal(await setPhoto(db, owner, home, null), second, 'removing returns the file to delete');
  assert.equal(await setPhoto(db, owner, home, null), null);
  assert.equal((await households(db, owner))[0].version, before, 'photo changes leave the version to rename and transfer');

  // The file removal the app does next is the admin's (S03 policy).
  assert.equal((await asUser(db, member, () => db.query("delete from storage.objects where bucket_id = 'household-photos' and name = $1", [first]))).affectedRows, 0);
  assert.equal((await asUser(db, owner, () => db.query("delete from storage.objects where bucket_id = 'household-photos' and name = $1", [first]))).affectedRows, 1);
});

test('COM002_GroupImage: members, outsiders, signed-out callers and a former admin cannot change it', async (t) => {
  const { db, home, other } = await family(t);
  const cover = `${home}/cover.png`;
  await upload(db, owner, cover);
  await assert.rejects(upload(db, member, `${home}/member.png`), code('42501'), 'only the admin uploads (S03)');
  await assert.rejects(setPhoto(db, member, home, cover), code('42501', 'FORBIDDEN'));
  await assert.rejects(setPhoto(db, outsider, home, cover), code('42501', 'FORBIDDEN'));
  await assert.rejects(setPhoto(db, guest, home, cover), code('42501', 'FORBIDDEN'));
  await assert.rejects(setPhoto(db, null, home, cover), code('42501'));
  await assert.rejects(setPhoto(db, owner, randomUUID(), null), code('42501', 'FORBIDDEN'), 'no such household');
  await assert.rejects(setPhoto(db, owner, other, null), code('42501', 'FORBIDDEN'));

  // After an admin transfer the roles swap for the photo too.
  await setPhoto(db, owner, home, cover);
  const version = (await households(db, owner))[0].version;
  await transfer(db, owner, home, member, version);
  await assert.rejects(setPhoto(db, owner, home, null), code('42501', 'FORBIDDEN'));
  assert.equal(await setPhoto(db, member, home, null), cover);
  assert.equal(await readable(db, owner, cover), true, 'the former admin still reads the household');

  // A removed member loses the photo with the household.
  await setPhoto(db, member, home, cover);
  await asUser(db, member, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, owner]));
  assert.equal(await readable(db, owner, cover), false);
  assert.deepEqual(await households(db, owner), []);

  // A closed household takes no photo change, not even from its last admin.
  await asUser(db, member, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), home]));
  await assert.rejects(setPhoto(db, member, home, null), code('42501', 'FORBIDDEN'));
});

test('set_household_photo runs for signed-in people only, as a definer with an empty search path', async (t) => {
  // Supabase grants new functions in public to anon, authenticated and service_role by default; the test platform
  // does not, so set that up first to see the migration take it back.
  const { db, applyRest } = await setupBefore(t, '20261214000100_household_photo.sql');
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await applyRest();
  const { rows: [fn] } = await db.query(`select p.prosecdef as definer, p.proconfig as config,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p where p.oid = 'public.set_household_photo(uuid, text)'::regprocedure`);
  assert.deepEqual(fn, { definer: true, config: ['search_path=""'], signed_in: true, anon: false, service: false });

  // A signed-in role without a user (no JWT subject) is refused before anything is read.
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '사진 가족'));
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  try {
    await assert.rejects(db.query('select public.set_household_photo($1, null)', [home]), code('42501', 'NOT_SIGNED_IN'));
  } finally {
    await db.exec('reset role');
  }
});
