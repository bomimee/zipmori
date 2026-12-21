// S18-L-C: an account that said it is under 14 and has no guardian's consent 7 days after that answer is handed to
// the withdrawal purge (migration 32). `guest` plays the child, `owner` the guardian. Synthetic users only.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const week = 7 * 24 * 3600 * 1000;
const newToken = () => randomBytes(32).toString('hex');
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => {
  const letters = [...randomBytes(8)].map((byte) => alphabet[byte % alphabet.length]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
};
const setAge = (db, user, age) => asUser(db, user, () => rpc(db, 'select public.set_my_age_group($1) as result', [age]));
const getAge = (db, user) => asUser(db, user, () => rpc(db, 'select public.get_my_age_group() as result'));
const childInvite = (db, admin, home) => asUser(db, admin, async () => {
  const token = newToken();
  await rpc(db, 'select public.issue_household_child_invite($1, $2, $3, $4, $5) as result',
    [randomUUID(), home, token, newCode(), '2026-12-21']);
  return token;
});
const join = (db, user, token) => asUser(db, user, () => rpc(db, 'select public.join_household($1, $2) as result', [randomUUID(), token]));
async function service(db, sql, params) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const due = async (db) => (await service(db, 'select user_id from public.due_account_deletions(10)')).map((row) => row.user_id);
// Time passes for the answers: they were given `ms` earlier.
const answeredAgo = (db, users, ms) => db.query(
  "update public.profiles set age_group_set_at = now() - make_interval(secs => $2::double precision / 1000) where user_id = any($1::uuid[])",
  [users, ms]);
const deletion = async (db, user) => (await db.query(
  'select requested_at, purge_after, purged_at from zipmori_private.account_deletions where user_id = $1', [user])).rows[0] ?? null;
const answeredAt = async (db, user) => (await db.query('select age_group_set_at from public.profiles where user_id = $1', [user])).rows[0].age_group_set_at;
const log = async (db, user) => (await db.query(
  'select event from zipmori_private.account_deletion_log where user_id = $1 order by happened_at, event', [user])).rows.map((row) => row.event);
const memberships = async (db, user) => (await db.query(
  `select h.name, m.role, m.removed_at is null as active, h.deleted_at is null as open
   from public.household_memberships m join public.households h on h.id = m.household_id
   where m.user_id = $1 order by h.name`, [user])).rows;
// The rest of account-purge's steps for one account: its data, its files (none here), the Auth user, the last step.
async function purge(db, user) {
  const [{ files }] = await service(db, 'select public.purge_account_data($1) as files', [user]);
  assert.deepEqual(files, []);
  await db.query('delete from auth.users where id = $1', [user]);
  assert.deepEqual(await service(db, 'select public.finish_account_deletion($1) as done', [user]), [{ done: true }]);
}

test('an answer of under 14 shows when its 7 days end; other answers, a consent and no answer show none', async (t) => {
  const db = await setup(t);
  assert.equal((await getAge(db, guest)).delete_after, null);
  const answer = await setAge(db, guest, 'UNDER_14');
  assert.equal(new Date(answer.delete_after) - new Date(await answeredAt(db, guest)), week);
  assert.deepEqual(await getAge(db, guest), answer, 'read back the same');
  assert.equal((await setAge(db, member, 'AT_LEAST_14')).delete_after, null);

  // With the guardian's consent, the deadline is gone.
  await setAge(db, owner, 'AT_LEAST_14');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '아이 있는 가족'));
  await join(db, guest, await childInvite(db, owner, home));
  const consented = await getAge(db, guest);
  assert.ok(consented.guardian_consented_at);
  assert.equal(consented.delete_after, null);
});

test('7 days after the answer without consent the purge takes the child; not before, not with consent, not at 14 or over', async (t) => {
  const db = await setup(t);
  await setAge(db, owner, 'AT_LEAST_14');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '아이 있는 가족'));
  await setAge(db, guest, 'UNDER_14');
  await setAge(db, outsider, 'UNDER_14');
  await setAge(db, member, 'AT_LEAST_14');
  await join(db, outsider, await childInvite(db, owner, home));

  // A minute short of 7 days: nobody yet.
  await answeredAgo(db, [guest, outsider, member, owner], week - 60_000);
  assert.deepEqual(await due(db), []);
  assert.equal(await deletion(db, guest), null);

  // A minute past them: only the child without consent, handed over with its deadline as the request.
  await answeredAgo(db, [guest, outsider, member, owner], week + 60_000);
  assert.deepEqual(await due(db), [guest]);
  const handed = await deletion(db, guest);
  assert.equal(handed.requested_at.getTime(), (await answeredAt(db, guest)).getTime() + week);
  assert.ok(handed.purge_after <= new Date() && handed.purge_after > handed.requested_at);
  assert.equal(handed.purged_at, null);
  assert.deepEqual(await log(db, guest), ['REQUESTED'], 'logged like a withdrawal (S18-E)');
  // A second run hands nothing twice.
  assert.deepEqual(await due(db), [guest]);
  assert.deepEqual(await deletion(db, guest), handed);
  assert.deepEqual(await log(db, guest), ['REQUESTED']);
  // There is no restore: the deletion is under way.
  assert.deepEqual(await asUser(db, guest, async () => (await db.query('select restorable from public.get_account_deletion()')).rows),
    [{ restorable: false }]);
  await assert.rejects(asUser(db, guest, () => rpc(db, 'select public.cancel_account_deletion($1) as result', [randomUUID()])),
    code('PT409', 'DELETION_IN_PROGRESS'));

  await purge(db, guest);
  assert.deepEqual(await due(db), []);
  assert.deepEqual(await log(db, guest), ['REQUESTED', 'PURGED']);
  assert.equal((await db.query('select count(*)::int as n from public.profiles where user_id = $1', [guest])).rows[0].n, 0);
  // The others are untouched, the consented child included.
  for (const user of [outsider, member, owner]) assert.equal(await deletion(db, user), null);
  assert.equal((await memberships(db, outsider))[0]?.active, true);
});

test('a consent before the run keeps the account even after the 7 days; an account with no answer is never taken', async (t) => {
  const db = await setup(t);
  await setAge(db, owner, 'AT_LEAST_14');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '늦게 동의한 가족'));
  await setAge(db, guest, 'UNDER_14');
  await answeredAgo(db, [guest], 30 * 24 * 3600 * 1000);
  // The run has not come yet: the guardian's 아이 초대 still works and keeps the child.
  await join(db, guest, await childInvite(db, owner, home));
  assert.deepEqual(await due(db), []);
  assert.equal(await deletion(db, guest), null);
  // `member` never answered (an account from before migration 31): the app asks, the purge leaves it alone.
  assert.equal((await getAge(db, member)).age_group, null);
  assert.equal(await deletion(db, member), null);
});

test('a member under 14 from before leaves like a withdrawal: the admin role passes on and a household of their own goes', async (t) => {
  // Households made before the answer (migration 31 lets an account with no answer make and join them).
  const db = await setup(t);
  const { household_id: shared } = await asUser(db, guest, () => createHousehold(db, '아이가 만든 가족'));
  await addMember(db, shared, member, guest);
  const { household_id: alone } = await asUser(db, guest, () => createHousehold(db, '아이 혼자'));
  await setAge(db, guest, 'UNDER_14');
  await answeredAgo(db, [guest], week + 60_000);

  assert.deepEqual(await due(db), [guest]);
  await purge(db, guest);
  assert.deepEqual(await memberships(db, member), [{ name: '아이가 만든 가족', role: 'ADMIN', active: true, open: true }]);
  const kinds = (await db.query('select kind from public.household_activity where household_id = $1 order by created_at, kind', [shared])).rows
    .map((row) => row.kind);
  assert.deepEqual(kinds.slice(-2), ['ADMIN_TRANSFERRED', 'MEMBER_LEFT']);
  assert.equal((await db.query('select count(*)::int as n from public.households where id = $1', [alone])).rows[0].n, 0,
    'the household only the child was in is purged with it');
});

test('a withdrawal already waiting is cut short when the 7 days end', async (t) => {
  const db = await setup(t);
  await setAge(db, guest, 'UNDER_14');
  await db.query("select set_config('request.jwt.claims', $1, false)",
    [JSON.stringify({ amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }] })]);
  const asked = await asUser(db, guest, () => rpc(db, 'select public.request_account_deletion($1) as result', [randomUUID()]));
  assert.equal(new Date(asked.purge_after) - new Date(asked.requested_at), 30 * 24 * 3600 * 1000);
  assert.deepEqual(await due(db), [], 'within the 7 days the withdrawal keeps its 30 days');

  await answeredAgo(db, [guest], week + 60_000);
  assert.deepEqual(await due(db), [guest]);
  const cut = await deletion(db, guest);
  assert.equal(cut.requested_at.getTime(), new Date(asked.requested_at).getTime(), 'the request keeps its time');
  assert.ok(cut.purge_after <= new Date());
  await purge(db, guest);
  assert.deepEqual(await log(db, guest), ['REQUESTED', 'PURGED']);
});

test('the new helpers are for the purge only; the commands keep their roles', async (t) => {
  // Supabase grants new functions in public to anon, authenticated and service_role by default; the test platform
  // does not, so set that up first to see the migration take it back.
  const { db, applyRest } = await setupBefore(t, '20261221000200_unconsented_child_cleanup.sql');
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await db.exec('alter default privileges in schema zipmori_private grant execute on functions to anon, authenticated, service_role');
  await applyRest();
  const { rows } = await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p where p.proname in ('guardian_consent_wait', 'schedule_unconsented_deletions', 'due_account_deletions',
      'get_my_age_group', 'age_answer')
    order by 1`);
  const pinned = ['search_path=""'];
  assert.deepEqual(rows, [
    { fn: 'due_account_deletions(integer)', definer: true, config: pinned, anon: false, signed_in: false, service: true },
    { fn: 'get_my_age_group()', definer: true, config: pinned, anon: false, signed_in: true, service: false },
    { fn: 'zipmori_private.age_answer(uuid)', definer: false, config: pinned, anon: false, signed_in: false, service: false },
    { fn: 'zipmori_private.guardian_consent_wait()', definer: false, config: pinned, anon: false, signed_in: false, service: false },
    { fn: 'zipmori_private.schedule_unconsented_deletions()', definer: false, config: pinned, anon: false, signed_in: false, service: false },
  ]);
  await assert.rejects(asUser(db, guest, () => db.query('select public.due_account_deletions(10)')), code('42501'));
  await assert.rejects(asUser(db, guest, () => db.query('select zipmori_private.schedule_unconsented_deletions()')), code('42501'));
});
