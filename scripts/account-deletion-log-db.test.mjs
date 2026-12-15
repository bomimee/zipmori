// S18-E: the withdrawal log (D-08 backups, user decision 2026-12-15). Every request, restore and purge is logged
// with the account id and its time only; after a backup is restored the exported log brings each account back to
// its last step. The restore is a real one: a PGlite snapshot taken mid-way, reopened.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const [fifth, sixth, seventh] = [5, 6, 7].map((i) => `00000000-0000-4000-8000-00000000000${i}`);

async function signedIn(db) {
  const claims = JSON.stringify({ amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }] });
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
}
const withdraw = async (db, user) => {
  await signedIn(db);
  return asUser(db, user, () => rpc(db, 'select public.request_account_deletion($1) as result', [randomUUID()]));
};
const restore = (db, user) => asUser(db, user, () => rpc(db, 'select public.cancel_account_deletion($1) as result', [randomUUID()]));
async function service(db, sql, params) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
// This account's 30 days pass (the log keeps the dates it was given).
const elapse = (db, user) => db.query(
  "update zipmori_private.account_deletions set requested_at = requested_at - interval '31 days', purge_after = purge_after - interval '31 days' where user_id = $1",
  [user]);
// account-purge for one account, as its steps run against the database (files and Auth stand in).
async function purge(db, user) {
  await service(db, 'select public.purge_account_data($1)', [user]);
  await db.query('delete from auth.users where id = $1', [user]);
  assert.deepEqual(await service(db, 'select public.finish_account_deletion($1) as done', [user]), [{ done: true }]);
}
const log = async (db) => (await db.query(
  'select user_id, event, purge_after is not null as deadline from zipmori_private.account_deletion_log order by happened_at, event')).rows;
const waiting = async (db, user) => (await db.query(
  'select requested_at, purge_after, purged_at is null as unpurged, purge_after <= now() as due from zipmori_private.account_deletions where user_id = $1',
  [user])).rows[0] ?? null;
const roles = async (db, household) => Object.fromEntries((await db.query(
  'select user_id, role from public.household_memberships where household_id = $1 and removed_at is null', [household])).rows
  .map((row) => [row.user_id, row.role]));
const isOpen = async (db, household) => (await db.query(
  'select count(*)::integer as n from public.households where id = $1 and deleted_at is null', [household])).rows[0].n === 1;
// What an account did in a household, as its activity shows (sorted: one run shares one time).
const moves = async (db, household, user) => (await db.query(
  `select kind from public.household_activity where household_id = $1 and actor_id = $2
     and kind in ('MEMBER_JOINED', 'MEMBER_LEFT', 'ADMIN_TRANSFERRED') order by kind`, [household, user])).rows.map((row) => row.kind);
const exported = async (db) => (await db.query(
  "select coalesce(jsonb_agg(to_jsonb(l)), '[]'::jsonb) as entries from zipmori_private.account_deletion_log l")).rows[0].entries;
const reapply = async (db, entries) => (await db.query(
  'select zipmori_private.reapply_account_deletion_log($1::jsonb) as result', [JSON.stringify(entries)])).rows[0].result;

test('every request, restore and purge is logged with the account id and its time only, for 35 days', async (t) => {
  // Supabase grants new functions in public to anon, authenticated and service_role by default: taken back here.
  const { db, applyRest } = await setupBefore(t, '20261215000100_account_deletion_log.sql');
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await applyRest();
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '함께 가족'));
  await addMember(db, home, member);

  await withdraw(db, member);
  await restore(db, member);
  await withdraw(db, member);
  await elapse(db, member);
  await purge(db, member);
  assert.deepEqual(await log(db), [
    { user_id: member, event: 'REQUESTED', deadline: true },
    { user_id: member, event: 'CANCELLED', deadline: false },
    { user_id: member, event: 'REQUESTED', deadline: true },
    { user_id: member, event: 'PURGED', deadline: false },
  ]);
  const { rows: columns } = await db.query(`select array_agg(column_name::text order by ordinal_position) as names
    from information_schema.columns where table_schema = 'zipmori_private' and table_name = 'account_deletion_log'`);
  assert.deepEqual(columns[0].names, ['user_id', 'event', 'happened_at', 'purge_after']);
  // A request's deadline is the one it was given; asking again while waiting logs nothing new.
  await withdraw(db, outsider);
  await withdraw(db, outsider);
  const { rows: [request] } = await db.query(`select l.happened_at = d.requested_at and l.purge_after = d.purge_after as same
    from zipmori_private.account_deletion_log l join zipmori_private.account_deletions d using (user_id) where l.user_id = $1`, [outsider]);
  assert.deepEqual(request, { same: true });

  // Nobody reads it; account-purge prunes it, keeping 35 days.
  await db.query(`insert into zipmori_private.account_deletion_log (user_id, event, happened_at) values
    ($1, 'PURGED', now() - interval '36 days'), ($2, 'PURGED', now() - interval '34 days')`, [fifth, sixth]);
  assert.deepEqual(await service(db, 'select public.prune_account_deletion_log() as removed'), [{ removed: 1 }]);
  assert.deepEqual((await log(db)).filter((row) => [fifth, sixth].includes(row.user_id)), [{ user_id: sixth, event: 'PURGED', deadline: false }]);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const { rows: [grant] } = await db.query("select has_table_privilege($1, 'zipmori_private.account_deletion_log', 'SELECT') as can", [role]);
    assert.equal(grant.can, false, role);
  }
  await assert.rejects(asUser(db, owner, () => db.query('select public.prune_account_deletion_log()')), code('42501'));
  const { rows } = await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p where p.proname in ('prune_account_deletion_log', 'log_account_deletion', 'leave_for_deletion',
      'rejoin_after_deletion', 'reapply_account_deletion_log') order by 1`);
  const inner = { definer: false, config: ['search_path=""'], anon: false, signed_in: false, service: false };
  assert.deepEqual(rows, [
    { fn: 'prune_account_deletion_log()', definer: true, config: ['search_path=""'], anon: false, signed_in: false, service: true },
    { fn: 'zipmori_private.leave_for_deletion(uuid)', ...inner },
    { fn: 'zipmori_private.log_account_deletion()', ...inner },
    { fn: 'zipmori_private.reapply_account_deletion_log(jsonb)', ...inner },
    { fn: 'zipmori_private.rejoin_after_deletion(uuid)', ...inner },
  ]);
  await assert.rejects(service(db, "select zipmori_private.reapply_account_deletion_log('[]'::jsonb)"), code('42501'));
});

test('a restored backup: the exported log brings each account back to its last step, and once is enough', async (t) => {
  const db = await setup(t);
  await db.query('insert into auth.users (id) values ($1), ($2), ($3)', [fifth, sixth, seventh]);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '함께 가족'));
  for (const user of [member, guest, fifth, sixth, seventh]) await addMember(db, home, user);
  const { household_id: alone } = await asUser(db, outsider, () => createHousehold(db, '혼자 공간'));
  const { household_id: guestAlone } = await asUser(db, guest, () => createHousehold(db, '손님 공간'));
  const { household_id: memberAlone } = await asUser(db, member, () => createHousehold(db, '멤버 공간'));
  await db.query("insert into zipmori_private.push_tokens (token, user_id, platform) values ('member-phone', $1, 'ios')", [member]);

  // Before the backup: three accounts wait.
  await withdraw(db, guest); // restores after the backup
  await withdraw(db, outsider); // is purged after it
  await withdraw(db, seventh); // restores and asks again after it
  await withdraw(db, sixth); // nothing more happens to it
  const sixthBefore = await waiting(db, sixth);
  const backup = await db.dumpDataDir('none');

  // After the backup.
  await restore(db, guest);
  await withdraw(db, member);
  await restore(db, seventh);
  await withdraw(db, seventh);
  await asUser(db, owner, async () => {
    const { rows: [house] } = await db.query('select version from public.households where id = $1', [home]);
    await rpc(db, 'select public.transfer_household_admin($1, $2, $3, $4) as result', [randomUUID(), home, fifth, house.version]);
  });
  await withdraw(db, owner);
  await elapse(db, outsider);
  await elapse(db, owner);
  await purge(db, outsider);
  await purge(db, owner);
  const live = { member: await waiting(db, member), seventh: await waiting(db, seventh) };
  const entries = await exported(db);

  // The restore: everything as it was at the backup, Auth included.
  const restored = new PGlite({ loadDataDir: backup, extensions: { pgcrypto } });
  t.after(() => restored.close());
  assert.equal((await restored.query('select count(*)::integer as n from auth.users where id in ($1, $2)', [owner, outsider])).rows[0].n, 2);
  assert.deepEqual(await roles(restored, home), { [owner]: 'ADMIN', [fifth]: 'MEMBER', [member]: 'MEMBER' });

  // Refused while account-purge is scheduled: it could delete someone the log restores first.
  await restored.exec("create schema cron; create table cron.job (jobname text, active boolean); insert into cron.job values ('account-purge', true)");
  await assert.rejects(reapply(restored, entries), code('55000', 'ACCOUNT_PURGE_SCHEDULED'));
  await restored.exec("delete from cron.job where jobname = 'account-purge'");
  await assert.rejects(reapply(restored, { not: 'a list' }), code('22023', 'VALIDATION_ERROR'));

  assert.deepEqual(await reapply(restored, entries),
    { imported: 7, purge_now: 2, withdrawn: 1, rescheduled: 1, rejoined: 1 });
  // Restored after the backup: back in its households (the one its request closed reopens) and no longer waiting,
  // so the old date cannot delete it.
  assert.equal(await waiting(restored, guest), null);
  assert.equal(await isOpen(restored, guestAlone), true);
  assert.deepEqual(await roles(restored, guestAlone), { [guest]: 'ADMIN' });
  assert.deepEqual(await moves(restored, home, guest), ['MEMBER_JOINED', 'MEMBER_JOINED', 'MEMBER_LEFT']);
  // Asked after the backup: out of every household again (the one it was alone in closes) with the same dates,
  // devices forgotten.
  assert.deepEqual(await waiting(restored, member), { ...live.member, unpurged: true, due: false });
  assert.equal((await restored.query('select count(*)::integer as n from zipmori_private.push_tokens where user_id = $1', [member])).rows[0].n, 0);
  assert.equal(await isOpen(restored, memberAlone), false);
  assert.deepEqual(await moves(restored, home, member), ['MEMBER_JOINED', 'MEMBER_LEFT']);
  // Restored and asked again after the backup: the later dates.
  assert.deepEqual(await waiting(restored, seventh), { ...live.seventh, unpurged: true, due: false });
  // Untouched since the backup: as it was.
  assert.deepEqual(await waiting(restored, sixth), sixthBefore);
  // Purged after the backup: due now and out of every household. Its hand-over to `fifth` was lost with the backup,
  // so the role goes to the member who joined first, replaying in order (guest is back by then, member gone).
  assert.equal((await waiting(restored, outsider)).due, true);
  assert.equal((await waiting(restored, owner)).due, true);
  assert.deepEqual(await roles(restored, home), { [guest]: 'ADMIN', [fifth]: 'MEMBER' });
  assert.deepEqual(await moves(restored, home, owner), ['ADMIN_TRANSFERRED', 'MEMBER_LEFT']);

  // The re-applied request can still be restored by its owner, like the first one: both households come back.
  assert.equal((await restore(restored, member)).cancelled, true);
  assert.equal(await isOpen(restored, memberAlone), true);
  assert.deepEqual(await roles(restored, home), { [guest]: 'ADMIN', [fifth]: 'MEMBER', [member]: 'MEMBER' });

  // A second run changes nothing; account-purge then deletes the two again.
  assert.deepEqual(await reapply(restored, entries), { imported: 0, purge_now: 0, withdrawn: 0, rescheduled: 0, rejoined: 0 });
  assert.deepEqual((await service(restored, 'select user_id from public.due_account_deletions(10)')).map((row) => row.user_id).sort(),
    [outsider, owner].sort());
  await purge(restored, outsider);
  await purge(restored, owner);
  assert.equal((await restored.query('select count(*)::integer as n from auth.users where id in ($1, $2)', [owner, outsider])).rows[0].n, 0);
  assert.equal((await restored.query('select count(*)::integer as n from public.households where id = $1', [alone])).rows[0].n, 0);
  assert.deepEqual(await reapply(restored, entries), { imported: 0, purge_now: 0, withdrawn: 0, rescheduled: 0, rejoined: 0 });
});
