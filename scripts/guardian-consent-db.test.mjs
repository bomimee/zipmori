// S18-L: 만 14세 미만 가입. The age answer, the 아이 초대 that carries a guardian's consent, and who may create or join a
// household (migration 31). `guest` plays the child; `owner` the guardian. Synthetic users only.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const version = '2026-12-21';
const newToken = () => randomBytes(32).toString('hex');
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => {
  const letters = [...randomBytes(8)].map((byte) => alphabet[byte % alphabet.length]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
};
const setAge = (db, user, age) => asUser(db, user, () => rpc(db, 'select public.set_my_age_group($1) as result', [age]));
const getAge = (db, user) => asUser(db, user, () => rpc(db, 'select public.get_my_age_group() as result'));
const answerOnly = ({ age_group, guardian_consented_at }) => ({ age_group, guardian_consented_at });
const childInvite = (db, admin, home, { request = randomUUID(), token = newToken(), value = newCode(), consent = version } = {}) =>
  asUser(db, admin, async () => ({
    ...(await rpc(db, 'select public.issue_household_child_invite($1, $2, $3, $4, $5) as result', [request, home, token, value, consent])),
    token, value,
  }));
const invite = (db, admin, home, token = newToken(), value = newCode()) => asUser(db, admin, async () => ({
  ...(await rpc(db, 'select public.issue_household_invite_with_code($1, $2, $3, $4) as result', [randomUUID(), home, token, value])),
  token, value,
}));
const join = (db, user, token, request = randomUUID()) =>
  asUser(db, user, () => rpc(db, 'select public.join_household($1, $2) as result', [request, token]));
const joinCode = (db, user, value, request = randomUUID()) =>
  asUser(db, user, () => rpc(db, 'select public.join_household_code($1, $2) as result', [request, value]));
const inviteRow = async (db, id) => (await db.query(
  'select guardian_consent_version, guardian_consented_at, consumed_by, revoked_at from zipmori_private.household_invites where id = $1', [id])).rows[0];
const consents = async (db) => (await db.query(
  'select child_id, guardian_id, invite_id, consent_version, consented_at from zipmori_private.guardian_consents order by recorded_at, id')).rows;
const roleOf = async (db, home, user) => (await db.query(
  'select role from public.household_memberships where household_id = $1 and user_id = $2 and removed_at is null', [home, user])).rows[0]?.role ?? null;
const joins = async (db, home, user) => Number((await db.query(
  "select count(*) from public.household_activity where household_id = $1 and actor_id = $2 and kind = 'MEMBER_JOINED'", [home, user])).rows[0].count);

test('accounts and invites from before have no answer and no consent; the tables keep the rules whoever writes', async (t) => {
  const { db, applyRest } = await setupBefore(t, '20261221000100_guardian_consent.sql');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '예전 가족'));
  await addMember(db, home, member);
  await applyRest();
  const answers = (await db.query('select age_group, age_group_set_at, guardian_consented_at from public.profiles order by user_id')).rows;
  assert.equal(answers.length, 4);
  assert.ok(answers.every((row) => row.age_group === null && row.age_group_set_at === null && row.guardian_consented_at === null));
  assert.deepEqual((await db.query('select count(*)::int as n from zipmori_private.household_invites where guardian_consent_version is not null')).rows[0].n, 0);
  assert.equal(await roleOf(db, home, member), 'MEMBER', 'memberships stay');

  await assert.rejects(db.query("update public.profiles set age_group = 'CHILD', age_group_set_at = now() where user_id = $1", [guest]), code('23514'));
  await assert.rejects(db.query("update public.profiles set age_group = 'UNDER_14' where user_id = $1", [guest]), code('23514'), 'an answer has its time');
  await assert.rejects(db.query("update public.profiles set age_group = 'AT_LEAST_14', age_group_set_at = now(), guardian_consented_at = now() where user_id = $1", [guest]),
    code('23514'), 'consent only for an account under 14');
  await assert.rejects(db.query('update zipmori_private.household_invites set guardian_consent_version = $1', [version]), code('23514'),
    'a version needs its time');
});

test('the answer is given once by its owner, read by its owner only, and written through the command only', async (t) => {
  const db = await setup(t);
  assert.deepEqual(await getAge(db, guest), { age_group: null, guardian_consented_at: null, delete_after: null });
  for (const bad of [null, '', 'under_14', 'CHILD', 'ADULT']) {
    await assert.rejects(setAge(db, guest, bad), code('22023', 'VALIDATION_ERROR'), String(bad));
  }
  await assert.rejects(setAge(db, null, 'UNDER_14'), code('42501'));
  await assert.rejects(getAge(db, null), code('42501'));
  // The deadline an answer of under 14 gets (S18-L-C, migration 32) is checked in unconsented-cleanup-db.test.mjs.
  assert.deepEqual(answerOnly(await setAge(db, guest, 'UNDER_14')), { age_group: 'UNDER_14', guardian_consented_at: null });
  const { age_group_set_at: first } = (await db.query('select age_group_set_at from public.profiles where user_id = $1', [guest])).rows[0];
  assert.deepEqual(answerOnly(await setAge(db, guest, 'UNDER_14')), { age_group: 'UNDER_14', guardian_consented_at: null }, 'a retry is accepted');
  assert.deepEqual((await db.query('select age_group_set_at from public.profiles where user_id = $1', [guest])).rows[0].age_group_set_at, first,
    'and keeps the first time');
  await assert.rejects(setAge(db, guest, 'AT_LEAST_14'), code('PT409', 'AGE_GROUP_FIXED'), 'the answer cannot be changed');
  assert.deepEqual(await setAge(db, owner, 'AT_LEAST_14'), { age_group: 'AT_LEAST_14', guardian_consented_at: null, delete_after: null });

  await assert.rejects(asUser(db, guest, () => db.query("update public.profiles set age_group = 'AT_LEAST_14' where user_id = $1", [guest])), code('42501'));
  await assert.rejects(asUser(db, guest, () => db.query('update public.profiles set guardian_consented_at = now() where user_id = $1', [guest])), code('42501'));
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '읽기 가족'));
  await addMember(db, home, member);
  assert.deepEqual(await asUser(db, member, async () => (await db.query('select user_id, age_group from public.profiles')).rows),
    [{ user_id: member, age_group: null }], "a member reads no one else's answer");
  assert.deepEqual(Object.keys((await asUser(db, member, () => db.query('select * from public.list_member_profiles($1)', [home]))).rows[0]).sort(),
    ['avatar_path', 'display_name', 'user_id'], 'the member list does not carry it');
  await assert.rejects(asUser(db, guest, () => db.query('select * from zipmori_private.guardian_consents')), code('42501'));
});

test('an account under 14 without consent cannot create a household or use an ordinary invite; one without an answer still can', async (t) => {
  const db = await setup(t);
  await setAge(db, guest, 'UNDER_14');
  await assert.rejects(asUser(db, guest, () => createHousehold(db, '아이 가족')), code('PT403', 'GUARDIAN_CONSENT_REQUIRED'));
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '보통 가족'));
  const open = await invite(db, owner, home);
  await assert.rejects(join(db, guest, open.token), code('PT403', 'GUARDIAN_CONSENT_REQUIRED'));
  assert.deepEqual(await joinCode(db, guest, open.value), { error_code: 'PT403', reason: 'GUARDIAN_CONSENT_REQUIRED' }, 'the code path answers with a value');
  assert.equal((await db.query('select attempts from zipmori_private.invite_code_attempts where actor_id = $1', [guest])).rows[0].attempts, 1,
    'and the attempt counts');
  assert.equal(await roleOf(db, home, guest), null);
  assert.equal(await inviteRow(db, open.invite_id).then((row) => row.consumed_by), null, 'the invite is not used up');

  assert.equal((await join(db, member, open.token)).role, 'MEMBER', 'an account without an answer joins as before');
  assert.ok((await asUser(db, outsider, () => createHousehold(db, '답 없는 가족'))).household_id, 'and creates as before');
  await setAge(db, outsider, 'AT_LEAST_14');
  assert.ok((await asUser(db, outsider, () => createHousehold(db, '어른 가족'))).household_id);
});

test('only an admin who said they are 14 or over makes a 아이 초대, with the current consent text; it replaces the open invite', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '보호자 가족'));
  await addMember(db, home, member);
  await assert.rejects(childInvite(db, owner, home), code('PT403', 'GUARDIAN_AGE_REQUIRED'), 'not before the admin answers');
  await setAge(db, member, 'AT_LEAST_14');
  await assert.rejects(childInvite(db, member, home), code('42501', 'FORBIDDEN'), 'a member is not an admin');
  await setAge(db, owner, 'AT_LEAST_14');
  for (const consent of [null, '', '2026-01-01', '2026-12-21 ']) {
    await assert.rejects(childInvite(db, owner, home, { consent }), code('22023', 'CONSENT_OUTDATED'), String(consent));
  }
  await assert.rejects(childInvite(db, owner, home, { token: 'short' }), code('22023', 'VALIDATION_ERROR'));
  await assert.rejects(childInvite(db, owner, home, { value: 'bad' }), code('22023', 'VALIDATION_ERROR'));

  const open = await invite(db, owner, home);
  const request = randomUUID();
  const made = await childInvite(db, owner, home, { request });
  assert.equal(made.household_id, home);
  const row = await inviteRow(db, made.invite_id);
  assert.equal(row.guardian_consent_version, version);
  assert.ok(row.guardian_consented_at instanceof Date);
  assert.ok((await inviteRow(db, open.invite_id)).revoked_at, 'one open invite per household, as before');
  await assert.rejects(join(db, outsider, open.token), code('PT404', 'INVITE_UNAVAILABLE'));

  const again = await childInvite(db, owner, home, { request, token: made.token, value: made.value });
  assert.equal(again.invite_id, made.invite_id, 'a retried request answers the same invite');
  assert.deepEqual(await inviteRow(db, made.invite_id), row, 'and changes nothing');
  await assert.rejects(childInvite(db, owner, home, { request }), code('PT409', 'CONFLICT'), 'the same request with other values');

  const outsiderHome = (await asUser(db, outsider, () => createHousehold(db, '남의 가족'))).household_id;
  await assert.rejects(childInvite(db, owner, outsiderHome), code('42501', 'FORBIDDEN'));
});

test('a 아이 초대 lets a child join and records the consent; it is for children only, and once', async (t) => {
  const db = await setup(t);
  await setAge(db, owner, 'AT_LEAST_14');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '아이 초대 가족'));
  const made = await childInvite(db, owner, home);
  const { guardian_consented_at: consentedAt } = await inviteRow(db, made.invite_id);

  await assert.rejects(join(db, guest, made.token), code('PT403', 'AGE_GROUP_REQUIRED'), 'the child answers first');
  await setAge(db, member, 'AT_LEAST_14');
  await assert.rejects(join(db, member, made.token), code('PT403', 'CHILD_INVITE'));
  assert.deepEqual(await joinCode(db, member, made.value), { error_code: 'PT403', reason: 'CHILD_INVITE' });
  assert.equal((await inviteRow(db, made.invite_id)).consumed_by, null, 'refusals do not use it up');

  await setAge(db, guest, 'UNDER_14');
  const request = randomUUID();
  assert.deepEqual(await joinCode(db, guest, made.value, request), { household_id: home, role: 'MEMBER' });
  assert.equal(await roleOf(db, home, guest), 'MEMBER');
  assert.equal(await joins(db, home, guest), 1);
  assert.equal((await getAge(db, guest)).age_group, 'UNDER_14');
  assert.equal((await db.query(`select p.guardian_consented_at = i.guardian_consented_at as same from public.profiles p, zipmori_private.household_invites i
    where p.user_id = $1 and i.id = $2`, [guest, made.invite_id])).rows[0].same, true, "the child's consent is the guardian's, from its time");
  assert.deepEqual(await consents(db), [{ child_id: guest, guardian_id: owner, invite_id: made.invite_id, consent_version: version, consented_at: consentedAt }]);
  assert.deepEqual(await joinCode(db, guest, made.value, request), { household_id: home, role: 'MEMBER' }, 'a retry answers the same');
  assert.equal((await consents(db)).length, 1, 'and records nothing twice');

  await setAge(db, outsider, 'UNDER_14');
  await assert.rejects(join(db, outsider, made.token), code('PT404', 'INVITE_UNAVAILABLE'), 'another child cannot reuse it');

  // With consent the child uses the app like anyone: another household by an ordinary invite, or their own.
  const other = (await asUser(db, member, () => createHousehold(db, '다른 가족'))).household_id;
  assert.equal((await join(db, guest, (await invite(db, member, other)).token)).role, 'MEMBER');
  assert.ok((await asUser(db, guest, () => createHousehold(db, '아이가 만든 가족'))).household_id);
  await assert.rejects(childInvite(db, guest, other), code('PT403', 'GUARDIAN_AGE_REQUIRED'), 'but cannot be a guardian');
});

test('a 아이 초대 stays usable only while its admin is one, and a full household answers as before', async (t) => {
  const db = await setup(t);
  await setAge(db, owner, 'AT_LEAST_14');
  await setAge(db, guest, 'UNDER_14');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '정책 가족'));
  await addMember(db, home, member);
  const made = await childInvite(db, owner, home);
  await db.query('update zipmori_private.invite_policy set max_members = 2');
  assert.deepEqual(await joinCode(db, guest, made.value), { error_code: 'PT422' }, 'full');
  await db.query('update zipmori_private.invite_policy set max_members = 20');
  await db.query("update public.household_memberships set role = 'MEMBER' where household_id = $1 and user_id = $2", [home, owner]);
  assert.deepEqual(await joinCode(db, guest, made.value), { error_code: 'PT404' }, 'its admin is no longer one');
  assert.deepEqual(await consents(db), []);
  assert.equal((await getAge(db, guest)).guardian_consented_at, null);
});

test('a member under 14 from before records the consent with a 아이 초대 of their household and keeps their place', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '예전부터 가족'));
  await addMember(db, home, guest);
  await setAge(db, guest, 'UNDER_14');
  await setAge(db, owner, 'AT_LEAST_14');
  const elsewhere = (await asUser(db, outsider, () => createHousehold(db, '바깥 가족'))).household_id;
  await assert.rejects(join(db, guest, (await invite(db, outsider, elsewhere)).token), code('PT403', 'GUARDIAN_CONSENT_REQUIRED'));
  const notHers = await childInvite(db, owner, (await asUser(db, owner, () => createHousehold(db, '두 번째 가족'))).household_id);

  const made = await childInvite(db, owner, home);
  assert.deepEqual(await join(db, guest, made.token), { household_id: home, role: 'MEMBER' });
  assert.equal((await inviteRow(db, made.invite_id)).consumed_by, guest, 'the invite is used');
  assert.equal(await joins(db, home, guest), 1, 'no second join');
  assert.equal((await consents(db)).length, 1);
  assert.ok((await getAge(db, guest)).guardian_consented_at);

  const sibling = await childInvite(db, owner, home);
  assert.deepEqual(await join(db, guest, sibling.token), { household_id: home, role: 'MEMBER' }, 'with consent, another 아이 초대 of the same household');
  assert.equal((await inviteRow(db, sibling.invite_id)).consumed_by, null, 'is left for the child it was made for');
  assert.equal((await join(db, guest, notHers.token)).role, 'MEMBER', 'and a 아이 초대 of another household is a join');
  assert.equal((await consents(db)).length, 2, 'that records its consent too');
});

test('the consent record goes with the child, keeps the guardian blank after they go, and outlives its invite', async (t) => {
  const db = await setup(t);
  await setAge(db, owner, 'AT_LEAST_14');
  await setAge(db, guest, 'UNDER_14');
  await setAge(db, outsider, 'UNDER_14');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '기록 가족'));
  await join(db, guest, (await childInvite(db, owner, home)).token);
  await join(db, outsider, (await childInvite(db, owner, home)).token);
  assert.equal((await consents(db)).length, 2);

  await db.query('delete from auth.users where id = $1', [outsider]);
  assert.deepEqual((await consents(db)).map((row) => row.child_id), [guest], "a child's records go with the account");

  await db.query('select zipmori_private.purge_household($1)', [home]);
  assert.equal((await consents(db))[0].invite_id, null, 'a purged household takes the invite, not the record');
  await db.query('delete from auth.users where id = $1', [owner]);
  assert.deepEqual((await consents(db)).map(({ child_id, guardian_id, consent_version }) => ({ child_id, guardian_id, consent_version })),
    [{ child_id: guest, guardian_id: null, consent_version: version }], 'a guardian who goes is blanked');
  assert.ok((await getAge(db, guest)).guardian_consented_at, "and the child's consent stays");
});
