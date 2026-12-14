import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const profile = (db, user) => asUser(db, user, async () =>
  (await db.query('select display_name as name, avatar_path as photo from public.get_my_profile()')).rows[0]);
const rename = (db, user, name) => asUser(db, user, async () =>
  (await db.query('select display_name as name from public.update_my_profile($1)', [name])).rows[0].name);
const members = (db, user, home) => asUser(db, user, async () => (await db.query(
  'select user_id as user, display_name as name, avatar_path as photo from public.list_member_profiles($1)', [home])).rows);
const upload = (db, user, name) => asUser(db, user, () => db.query("insert into storage.objects (bucket_id, name) values ('profile-photos', $1)", [name]));
const visible = (db, user) => asUser(db, user, async () =>
  (await db.query("select name from storage.objects where bucket_id = 'profile-photos' order by name")).rows.map((row) => row.name));
const setPhoto = (db, user, name) => asUser(db, user, async () => (await db.query('select public.set_profile_photo($1) as previous', [name])).rows[0].previous);
const leave = (db, user, home, request = randomUUID()) => asUser(db, user, () => rpc(db, 'select public.leave_household($1, $2) as result', [request, home]));
const signUp = (db, id, name) => db.query('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [id, name === undefined ? null : { display_name: name }]);
const nameOf = async (db, user) => (await db.query('select display_name from public.profiles where user_id = $1', [user])).rows[0].display_name;
// A saved change stamps updated_at: start from an old stamp and see it move.
async function stamped(db, user, change) {
  await db.query("update public.profiles set updated_at = '2026-01-01T00:00:00Z' where user_id = $1", [user]);
  await change();
  const { rows: [row] } = await db.query("select updated_at > '2026-01-02T00:00:00Z' as moved from public.profiles where user_id = $1", [user]);
  return row.moved;
}
async function service(db, sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}

async function family(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '프로필 가족'));
  const { household_id: other } = await asUser(db, outsider, () => createHousehold(db, '다른 가족'));
  await addMember(db, home, member);
  return { db, home, other };
}

test('SET-001 nickname: the sign-up name first, then 1~30 trimmed characters, only through the command', async (t) => {
  // Accounts from before this migration: the sign-up name is copied, an existing name is trimmed and shortened.
  const { db, applyRest } = await setupBefore(t, '20261211001500_profiles.sql');
  const [mom, long, plain, named] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await signUp(db, mom, ' 엄마 ');
  await signUp(db, long, '가'.repeat(40));
  await signUp(db, plain);
  await signUp(db, named, '가입 때 이름');
  await db.query("update public.profiles set display_name = '  아빠  ' where user_id = $1", [owner]);
  await db.query('update public.profiles set display_name = $2 where user_id = $1', [guest, ` ${'나'.repeat(45)} `]);
  await db.query("update public.profiles set display_name = '이미 정한 이름' where user_id = $1", [named]);
  assert.equal(await nameOf(db, mom), null, 'the old trigger never copied it');
  await applyRest();
  assert.deepEqual([await nameOf(db, mom), await nameOf(db, long), await nameOf(db, plain), await nameOf(db, owner)], ['엄마', '가'.repeat(30), null, '아빠']);
  assert.equal(await nameOf(db, guest), '나'.repeat(30), 'names allowed before (up to 50) are cut to 30');
  assert.equal(await nameOf(db, named), '이미 정한 이름', 'a name already chosen is kept over the sign-up name');

  // New accounts get it at sign-up.
  const fresh = randomUUID();
  await signUp(db, fresh, '  새 가족  ');
  assert.equal(await nameOf(db, fresh), '새 가족');
  await signUp(db, randomUUID(), '   ');
  assert.deepEqual(await profile(db, owner), { name: '아빠', photo: null });
  assert.deepEqual(await profile(db, member), { name: null, photo: null }, 'no sign-up name: the app asks for one');

  assert.equal(await rename(db, owner, '  민수 아빠 '), '민수 아빠');
  assert.equal(await stamped(db, owner, () => rename(db, owner, '민수 아빠')), true);
  assert.equal(await rename(db, owner, '나'.repeat(30)), '나'.repeat(30));
  for (const bad of ['', '   ', '나'.repeat(31), null, '줄\n바꿈', '탭\t']) {
    await assert.rejects(rename(db, owner, bad), code('22023', 'VALIDATION_ERROR'));
  }
  assert.equal((await profile(db, owner)).name, '나'.repeat(30));
  await asUser(db, owner, async () => {
    await assert.rejects(db.query("update public.profiles set display_name = '직접' where user_id = $1", [owner]), code('42501'));
    await assert.rejects(db.query("update public.profiles set avatar_path = null where user_id = $1", [owner]), code('42501'));
    assert.deepEqual((await db.query('select user_id from public.profiles')).rows, [{ user_id: owner }], 'still only your own row');
  });
  await assert.rejects(profile(db, null), code('42501'));
  await assert.rejects(rename(db, null, '익명'), code('42501'));
  await assert.rejects(db.query("update public.profiles set display_name = ' 공백 ' where user_id = $1", [owner]), code('23514'));
  await assert.rejects(db.query('update public.profiles set display_name = $2 where user_id = $1', [owner, '가'.repeat(31)]), code('23514'));
  // The table itself keeps a photo in its owner's folder, whoever writes it.
  for (const bad of [`${member}/a.jpg`, `${owner}/a.gif`, `${owner}/../a.jpg`, 'a.jpg']) {
    await assert.rejects(db.query('update public.profiles set avatar_path = $2 where user_id = $1', [owner, bad]), code('23514'));
  }
  await db.query('update public.profiles set avatar_path = $2 where user_id = $1', [owner, `${owner}/a.jpg`]);
});

test('member profiles: names and current photos of the active members of your own households only', async (t) => {
  const { db, home, other } = await family(t);
  await rename(db, owner, '아빠');
  await rename(db, member, '엄마');
  await rename(db, outsider, '이웃');
  assert.deepEqual(await members(db, owner, home), [{ user: owner, name: '아빠', photo: null }, { user: member, name: '엄마', photo: null }]);
  assert.deepEqual(await members(db, member, home), await members(db, owner, home));
  assert.deepEqual(await members(db, outsider, other), [{ user: outsider, name: '이웃', photo: null }]);
  await assert.rejects(members(db, outsider, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(members(db, owner, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(members(db, null, home), code('42501'));

  await asUser(db, owner, () => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [randomUUID(), home, member]));
  assert.deepEqual((await members(db, owner, home)).map((row) => row.user), [owner], 'a removed member leaves the list');
  await assert.rejects(members(db, member, home), code('42501', 'NOT_MEMBER'));
});

test('profile photos: written in your own folder only; read by your households, and only the current one', async (t) => {
  const { db, home } = await family(t);
  const { rows: [bucket] } = await db.query(`select public, file_size_limit::int as size, allowed_mime_types as types
    from storage.buckets where id = 'profile-photos'`);
  assert.deepEqual(bucket, { public: false, size: 10485760, types: ['image/jpeg', 'image/png', 'image/webp'] }, 'private, 10MB, JPG·PNG·WEBP');
  const [first, second] = [`${member}/a1.jpg`, `${member}/a2.png`];
  await upload(db, member, first);
  for (const name of [`${owner}/x.jpg`, `${member}/../x.jpg`, `${member}/a.gif`, 'x.jpg', `${member}/${'a'.repeat(65)}.jpg`]) {
    await assert.rejects(upload(db, member, name), code('42501'));
  }
  await assert.rejects(setPhoto(db, member, `${member}/missing.jpg`), code('PT404', 'PHOTO_NOT_UPLOADED'));
  await assert.rejects(setPhoto(db, member, `${owner}/a1.jpg`), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(setPhoto(db, member, 'a1.jpg'), code('22023', 'VALIDATION_ERROR'));
  assert.deepEqual(await visible(db, owner), [], 'nothing shared before it is the profile photo');
  // A file of the same name in another bucket is not a profile photo, nor readable through these policies.
  const stray = `${member}/stray.jpg`;
  await db.query("insert into storage.objects (bucket_id, name) values ('item-photos', $1)", [stray]);
  await assert.rejects(setPhoto(db, member, stray), code('PT404', 'PHOTO_NOT_UPLOADED'));
  assert.deepEqual(await asUser(db, member, async () => (await db.query('select bucket_id from storage.objects where name = $1', [stray])).rows), []);

  assert.equal(await stamped(db, member, async () => assert.equal(await setPhoto(db, member, first), null)), true);
  assert.equal((await profile(db, member)).photo, first);
  assert.deepEqual((await members(db, owner, home)).find((row) => row.user === member).photo, first);
  assert.deepEqual(await visible(db, owner), [first]);
  assert.deepEqual(await visible(db, outsider), [], 'not to people outside the household');
  assert.deepEqual(await visible(db, null), []);

  await upload(db, member, second);
  assert.equal(await setPhoto(db, member, second), first, 'the previous file is returned for removal');
  assert.equal(await setPhoto(db, member, second), null, 'the same photo again: nothing to remove');
  assert.deepEqual(await visible(db, owner), [second], 'an older file is no longer shared');
  assert.deepEqual(await visible(db, member), [first, second], 'the owner sees every file in their folder');
  assert.equal((await asUser(db, owner, () => db.query("delete from storage.objects where bucket_id = 'profile-photos' and name = $1", [second]))).affectedRows, 0);
  assert.equal((await asUser(db, member, () => db.query("delete from storage.objects where bucket_id = 'profile-photos' and name = $1", [first]))).affectedRows, 1);

  // Removing the photo, a closed household or leaving it ends the sharing, both ways.
  assert.equal(await setPhoto(db, member, null), second);
  assert.deepEqual(await visible(db, owner), []);
  await setPhoto(db, member, second);
  const mine = `${owner}/o1.webp`;
  await upload(db, owner, mine);
  await setPhoto(db, owner, mine);
  assert.deepEqual(await visible(db, member), [mine, second]);
  await db.query('update public.households set deleted_at = now() where id = $1', [home]);
  assert.deepEqual([await visible(db, owner), await visible(db, member)], [[mine], [second]]);
  await db.query('update public.households set deleted_at = null where id = $1', [home]);
  await leave(db, member, home);
  assert.deepEqual(await visible(db, owner), [mine]);
  assert.deepEqual(await visible(db, member), [second]);
  await assert.rejects(setPhoto(db, null, second), code('42501'));
});

test('leaving (D-08): access ends at once, open work is released, history stays; the admin hands over first; the last one closes', async (t) => {
  const { db, home } = await family(t);
  await addMember(db, home, guest);
  const { rows: [{ today }] } = await db.query("select (zipmori_private.household_today($1) + 1)::text as today", [home]);
  const chore = await asUser(db, owner, () => rpc(db, 'select public.create_task($1, $2, $3, null, $4, $5, null, $6, null, true) as result',
    [randomUUID(), home, '분리수거', 'NORMAL', today, [member, guest]]));
  await service(db, 'select count(*) from public.claim_due_reminders($1, 100)', [`${today}T09:30:00+09:00`]);
  await db.query("insert into public.search_history (household_id, user_id, keyword) values ($1, $2, '분리수거'), ($1, $3, '분리수거')", [home, member, guest]);
  const request = randomUUID();
  // The same request ID used for another command is not a receipt for leaving.
  await asUser(db, member, () => rpc(db, 'select public.create_task($1, $2, $3, null, $4, null, null, $5, null, false) as result',
    [request, home, '내 할 일', 'NORMAL', [member]]));
  // A closed household cannot be left (or closed) again.
  await db.query('update public.households set deleted_at = now() where id = $1', [home]);
  await assert.rejects(leave(db, member, home, request), code('42501', 'NOT_MEMBER'));
  await db.query('update public.households set deleted_at = null where id = $1', [home]);
  const left = await leave(db, member, home, request);
  assert.deepEqual(left, { household_id: home, left: true, closed: false });
  assert.deepEqual(await leave(db, member, home, request), left, 'a retry returns the first receipt');
  await assert.rejects(leave(db, member, randomUUID(), request), code('PT409', 'CONFLICT'), 'the same request for another household');
  await assert.rejects(leave(db, member, home), code('42501', 'NOT_MEMBER'));
  assert.deepEqual(await asUser(db, member, async () => (await db.query('select id from public.households')).rows), []);
  await assert.rejects(members(db, member, home), code('42501', 'NOT_MEMBER'));
  const { rows: assignees } = await db.query('select user_id from public.task_assignees where occurrence_id = $1 order by user_id', [chore.occurrence_id]);
  assert.deepEqual(assignees.map((row) => row.user_id), [guest], 'their open assignment is released by the removal triggers');
  const { rows: activity } = await db.query("select actor_id from public.household_activity where household_id = $1 and kind = 'MEMBER_LEFT'", [home]);
  assert.deepEqual(activity, [{ actor_id: member }]);
  const { rows: pushes } = await db.query(`select n.recipient_id as user, j.status, j.reason from zipmori_private.push_jobs j
    join public.notifications n on n.id = j.notification_id where n.subject_id = $1 order by n.recipient_id`, [chore.occurrence_id]);
  assert.deepEqual(pushes.map((row) => [row.user, row.status === 'CANCELLED' ? row.reason : 'WAITING']), [[member, 'NO_ACCESS'], [guest, 'WAITING']],
    'their pending push stops at once (D-08)');
  const { rows: searches } = await db.query('select user_id from public.search_history where household_id = $1', [home]);
  assert.deepEqual(searches, [{ user_id: guest }], 'their recent searches of that household are gone');

  await assert.rejects(leave(db, owner, home), code('22023', 'TRANSFER_ADMIN_FIRST'));
  await assert.rejects(leave(db, outsider, home), code('42501', 'NOT_MEMBER'));
  await assert.rejects(leave(db, null, home), code('42501'));
  await assert.rejects(leave(db, guest, home, null), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(leave(db, guest, null), code('22023', 'VALIDATION_ERROR'));
  assert.equal((await leave(db, guest, home)).closed, false);

  // The admin is now alone: leaving closes the empty household (a new version, so stale screens reload).
  const version = async () => (await db.query('select version from public.households where id = $1', [home])).rows[0].version;
  const before = await version();
  assert.deepEqual(await leave(db, owner, home), { household_id: home, left: true, closed: true });
  const { rows: [closed] } = await db.query('select deleted_at is not null as closed from public.households where id = $1', [home]);
  assert.equal(closed.closed, true);
  assert.equal(await version(), before + 1);
  assert.deepEqual(await asUser(db, owner, async () => (await db.query('select id from public.households')).rows), []);
  await assert.rejects(leave(db, owner, home), code('42501', 'NOT_MEMBER'));
});

test('privileges: signed-in callers only; profiles and memberships are not written directly', async (t) => {
  const { db } = await family(t);
  const functions = ['public.get_my_profile()', 'public.update_my_profile(text)', 'public.set_profile_photo(text)',
    'public.list_member_profiles(uuid)', 'public.leave_household(uuid, uuid)'];
  const { rows } = await db.query(`select has_function_privilege('authenticated', f, 'EXECUTE') as signed_in,
      has_function_privilege('anon', f, 'EXECUTE') as anon, has_function_privilege('service_role', f, 'EXECUTE') as service
    from unnest($1::text[]) f`, [functions]);
  assert.deepEqual(rows.map((row) => [row.signed_in, row.anon, row.service]), functions.map(() => [true, false, false]));
  const { rows: internal } = await db.query(`select has_function_privilege('anon', f, 'EXECUTE') as anon, has_function_privilege('authenticated', f, 'EXECUTE') as signed_in
    from unnest(array['zipmori_private.shares_household(uuid)', 'zipmori_private.sign_up_name(jsonb)']) f`);
  assert.deepEqual(internal, [{ anon: false, signed_in: false }, { anon: false, signed_in: false }]);
  await asUser(db, member, async () => {
    await assert.rejects(db.query('update public.household_memberships set removed_at = now()'), code('42501'));
    await assert.rejects(db.query('insert into public.profiles (user_id) values ($1)', [guest]), code('42501'));
  });
});
