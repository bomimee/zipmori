// S18-D: SET003_BTN_Withdraw (D-08, user decision 2026-12-14). Withdrawing leaves every household at once and waits
// 30 days; a restore within them rejoins. After them the purge deletes what was only this account's and keeps the
// shared records without its name, so the Auth user can be deleted.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { addMember, asUser, code, createHousehold, guest, member, outsider, owner, rpc, setup, setupBefore } from './db-harness.mjs';

const seedSql = await readFile(new URL('../supabase/seed/qa_seed.sql', import.meta.url), 'utf8');

// The JWT's sign-in times (`amr`), as Supabase Auth issues them; null: a token without any.
async function signedIn(db, secondsAgo = 0) {
  const claims = secondsAgo === null ? '' : JSON.stringify({ amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - secondsAgo }] });
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
}
const withdraw = (db, user) => asUser(db, user, () => rpc(db, 'select public.request_account_deletion($1) as result', [randomUUID()]));
const restore = (db, user) => asUser(db, user, () => rpc(db, 'select public.cancel_account_deletion($1) as result', [randomUUID()]));
const pending = (db, user) => asUser(db, user, async () =>
  (await db.query("select purge_after - requested_at = interval '30 days' as thirty_days, restorable from public.get_account_deletion()")).rows);
async function service(db, sql, params) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
// The 30 days pass.
const elapse = (db) => db.query(
  "update zipmori_private.account_deletions set requested_at = requested_at - interval '31 days', purge_after = purge_after - interval '31 days'");
const memberships = async (db, user) => (await db.query(
  `select h.name, m.role, m.removed_at is null as active, h.deleted_at is null as open
   from public.household_memberships m join public.households h on h.id = m.household_id
   where m.user_id = $1 order by h.name`, [user])).rows;
const activity = async (db, household) => (await db.query(
  'select kind, actor_id from public.household_activity where household_id = $1 order by created_at, kind', [household])).rows.map((row) => row.kind);
const today = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const createTask = (db, household, title, assignees) => rpc(db,
  "select public.create_task($1, $2, $3, null, 'NORMAL', $4::date, null, $5::uuid[], null, true) as result",
  [randomUUID(), household, title, today(), assignees]);

async function families(t) {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '함께 가족'));
  await addMember(db, home, member);
  const { household_id: solo } = await asUser(db, member, () => createHousehold(db, '혼자 공간'));
  return { db, home, solo };
}

test('SET003_BTN_Withdraw: a recent sign-in and no household left without its admin, then every household is left at once', async (t) => {
  const { db, home, solo } = await families(t);
  const task = await asUser(db, owner, () => createTask(db, home, '설거지', [member]));
  await db.query("insert into zipmori_private.push_tokens (token, user_id, platform) values ('member-phone', $1, 'ios'), ('owner-phone', $2, 'android')", [member, owner]);

  // Signing in again proves it is you: a token without sign-in times, or one older than 10 minutes, is refused.
  await signedIn(db, null);
  await assert.rejects(withdraw(db, member), code('42501', 'REAUTH_REQUIRED'));
  await signedIn(db, 11 * 60);
  await assert.rejects(withdraw(db, member), code('42501', 'REAUTH_REQUIRED'));
  await assert.rejects(asUser(db, null, () => rpc(db, 'select public.request_account_deletion($1) as result', [randomUUID()])), code('42501'));
  assert.deepEqual(await pending(db, member), []);

  // The admin of a household with others hands the role over first; the detail names those households.
  await signedIn(db, 30);
  const refused = await withdraw(db, owner).then(() => null, (error) => error);
  assert.equal(refused?.code, '22023');
  assert.equal(refused?.message, 'TRANSFER_ADMIN_FIRST');
  assert.equal(refused?.detail, '함께 가족');
  assert.deepEqual(await memberships(db, owner), [{ name: '함께 가족', role: 'ADMIN', active: true, open: true }]);

  const result = await withdraw(db, member);
  assert.equal(new Date(result.purge_after) - new Date(result.requested_at), 30 * 24 * 3600 * 1000);
  // It left both: the shared one stays open, the one it was alone in closed (S18 leave).
  assert.deepEqual(await memberships(db, member), [
    { name: '함께 가족', role: 'MEMBER', active: false, open: true },
    { name: '혼자 공간', role: 'ADMIN', active: false, open: false },
  ]);
  assert.deepEqual(await activity(db, home), ['HOUSEHOLD_CREATED', 'MEMBER_JOINED', 'MEMBER_LEFT']);
  assert.deepEqual(await activity(db, solo), ['HOUSEHOLD_CREATED', 'MEMBER_LEFT']);
  // The leave clean-up ran: open assignments end, this account's devices get no pushes.
  assert.deepEqual((await db.query('select user_id from public.task_assignees where occurrence_id = $1', [task.occurrence_id])).rows, []);
  assert.deepEqual((await db.query('select token from zipmori_private.push_tokens order by token')).rows, [{ token: 'owner-phone' }]);
  assert.deepEqual(await asUser(db, member, async () => (await db.query('select id from public.households')).rows), []);
  assert.deepEqual(await pending(db, member), [{ thirty_days: true, restorable: true }]);

  // Asking again (a double tap, an old token) returns the same dates and leaves nothing twice.
  await signedIn(db, null);
  assert.deepEqual(await withdraw(db, member), result);
  assert.deepEqual(await activity(db, home), ['HOUSEHOLD_CREATED', 'MEMBER_JOINED', 'MEMBER_LEFT']);
});

test('a restore within 30 days rejoins and reopens; a closed or full household is skipped; after them it is too late', async (t) => {
  let { db, home, solo } = await families(t);
  await signedIn(db, 0);
  await withdraw(db, member);

  const back = await restore(db, member);
  assert.deepEqual(back, { cancelled: true, restored: [home, solo].sort(), skipped: [] });
  assert.deepEqual(await memberships(db, member), [
    { name: '함께 가족', role: 'MEMBER', active: true, open: true },
    { name: '혼자 공간', role: 'ADMIN', active: true, open: true },
  ]);
  assert.deepEqual(await activity(db, home), ['HOUSEHOLD_CREATED', 'MEMBER_JOINED', 'MEMBER_LEFT', 'MEMBER_JOINED']);
  assert.deepEqual(await pending(db, member), []);
  assert.deepEqual(await restore(db, member), { cancelled: false, restored: [], skipped: [] });

  // Withdrawn again: while it waits the shared household fills up (S05-F: here two places, both taken).
  await addMember(db, home, guest);
  await withdraw(db, member);
  await db.query('update zipmori_private.invite_policy set max_members = 2');
  const partly = await restore(db, member);
  assert.deepEqual(partly, { cancelled: true, restored: [solo], skipped: [home] });
  assert.deepEqual((await memberships(db, member)).map((row) => row.active), [false, true]);

  // Another family: a household it left that closed since (its last member left) stays closed.
  ({ db, home, solo } = await families(t));
  await signedIn(db, 0);
  await withdraw(db, member);
  await addMember(db, home, guest);
  const { version } = (await db.query('select version from public.households where id = $1', [home])).rows[0];
  await asUser(db, owner, () => rpc(db, 'select public.transfer_household_admin($1, $2, $3, $4) as result', [randomUUID(), home, guest, version]));
  await asUser(db, owner, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), home]));
  await asUser(db, guest, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), home]));
  assert.deepEqual(await restore(db, member), { cancelled: true, restored: [solo], skipped: [home] });

  // After 30 days the purge owns it: no restore, and the app is told so.
  await withdraw(db, member);
  await elapse(db);
  assert.deepEqual(await pending(db, member), [{ thirty_days: true, restorable: false }]);
  await assert.rejects(restore(db, member), code('PT409', 'DELETION_IN_PROGRESS'));
});

test('only the signed-in account reaches its own request; the purge steps are for the service role only', async (t) => {
  // Supabase grants new functions in public to anon, authenticated and service_role by default; the test platform
  // does not, so set that up first to see the migration take it back.
  const { db, applyRest } = await setupBefore(t, '20261214000200_account_deletion.sql');
  await db.exec('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  await applyRest();
  const { rows } = await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as signed_in,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service
    from pg_proc p where p.proname in ('request_account_deletion', 'get_account_deletion', 'cancel_account_deletion',
      'due_account_deletions', 'purge_account_data', 'finish_account_deletion', 'signed_in_within', 'lock_account_deletion',
      'purge_rows', 'purge_household', 'forget_account_ids', 'release_member_references')
    order by 1`);
  const user = { definer: true, config: ['search_path=""'], anon: false, signed_in: true, service: false };
  const purge = { definer: true, config: ['search_path=""'], anon: false, signed_in: false, service: true };
  const inner = { definer: false, config: ['search_path=""'], anon: false, signed_in: false, service: false };
  assert.deepEqual(rows, [
    { fn: 'cancel_account_deletion(uuid)', ...user },
    { fn: 'due_account_deletions(integer)', ...purge },
    { fn: 'finish_account_deletion(uuid)', ...purge },
    { fn: 'get_account_deletion()', ...user },
    { fn: 'purge_account_data(uuid)', ...purge },
    { fn: 'request_account_deletion(uuid)', ...user },
    { fn: 'zipmori_private.forget_account_ids(uuid)', ...inner },
    { fn: 'zipmori_private.lock_account_deletion(uuid)', ...inner },
    { fn: 'zipmori_private.purge_household(uuid)', ...inner },
    { fn: 'zipmori_private.purge_rows(regclass,text,integer)', ...inner },
    { fn: 'zipmori_private.release_member_references(uuid)', ...inner },
    { fn: 'zipmori_private.signed_in_within(integer)', ...inner },
  ]);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const table of ['zipmori_private.account_deletions', 'zipmori_private.account_deletion_households']) {
      const { rows: [grant] } = await db.query('select has_table_privilege($1, $2, $3) as can', [role, table, 'SELECT']);
      assert.equal(grant.can, false, `${role} ${table}`);
    }
  }
  // Nobody signs in as someone else's withdrawal: the purge refuses accounts that never asked and ones not yet due.
  await assert.rejects(service(db, 'select public.purge_account_data($1)', [member]), code('PT404', 'NOT_PENDING'));
  await signedIn(db, 0);
  await withdraw(db, member);
  await assert.rejects(service(db, 'select public.purge_account_data($1)', [member]), code('22023', 'NOT_DUE'));
  assert.deepEqual(await service(db, 'select user_id from public.due_account_deletions(10)'), []);
  await assert.rejects(asUser(db, member, () => db.query('select public.purge_account_data($1)', [member])), code('42501'));
  await assert.rejects(asUser(db, outsider, () => db.query('select public.due_account_deletions(10)')), code('42501'));
});

// Every row of every table, as text: where the account's id would still show.
async function traces(db, id) {
  const { rows: tables } = await db.query(`select format('%I.%I', n.nspname, c.relname) as rel from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname in ('public', 'zipmori_private', 'storage', 'auth') order by 1`);
  const found = [];
  for (const { rel } of tables) {
    const { rows: [hit] } = await db.query(`select count(*)::integer as n from ${rel} t where t::text like '%' || $1 || '%'`, [id]);
    if (hit.n) found.push(`${rel} ${hit.n}`);
  }
  return found;
}
async function householdRows(db, household) {
  const { rows: tables } = await db.query(`select format('%I.%I', n.nspname, c.relname) as rel from pg_class c
    join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attname = 'household_id'
    where c.relkind = 'r' and n.nspname in ('public', 'zipmori_private') order by 1`);
  const found = [];
  for (const { rel } of tables) {
    const { rows: [hit] } = await db.query(`select count(*)::integer as n from ${rel} where household_id = $1`, [household]);
    if (hit.n) found.push(`${rel} ${hit.n}`);
  }
  const { rows: [own] } = await db.query('select count(*)::integer as n from public.households where id = $1', [household]);
  if (own.n) found.push(`public.households ${own.n}`);
  return found;
}
const one = async (db, sql, params) => (await db.query(sql, params)).rows[0];
// The owner's three commands whose answers name the member, and one that names the guest.
async function namingReceipts(db, home, finishedTask) {
  const remove = (request, household, user) => asUser(db, owner, () =>
    rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [request, household, user]));
  const { household_id: club } = await asUser(db, owner, () => createHousehold(db, '모임'));
  await addMember(db, club, member);
  await addMember(db, club, guest);
  const [removal, guestRemoval, handover, thanks] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  assert.equal((await remove(removal, club, member)).user_id, member);
  await remove(guestRemoval, club, guest);
  const { household_id: handed } = await asUser(db, owner, () => createHousehold(db, '넘겨받은 공간'));
  await addMember(db, handed, member);
  await addMember(db, handed, guest);
  await asUser(db, owner, () => rpc(db, 'select public.transfer_household_admin($1, $2, $3, 1) as result', [handover, handed, member]));
  // The member gives the role back before it withdraws; that receipt is its own and goes with it.
  await asUser(db, member, () => rpc(db, 'select public.transfer_household_admin($1, $2, $3, 2) as result', [randomUUID(), handed, guest]));
  const thanked = await asUser(db, owner, () => rpc(db, 'select public.send_task_thanks($1, $2, $3) as result', [thanks, home, finishedTask]));
  assert.equal(thanked.recipient_id, member);
  const receipts = async (requests) => (await db.query(
    'select command, result from zipmori_private.commands where request_id = any($1::uuid[]) order by command', [requests])).rows;
  return {
    club, handed,
    stored: async () => (await receipts([removal, handover, thanks])).map((row) => [row.command, row.result]),
    retryRemoval: () => remove(removal, club, member),
    aboutGuest: async () => (await receipts([guestRemoval]))[0].result,
  };
}

test('after 30 days the purge deletes what was only theirs, keeps shared records without their name, and the Auth user can go', async (t) => {
  const db = await setup(t);
  await db.query("select set_config('zipmori_seed.owner', $1, false), set_config('zipmori_seed.member', $2, false), set_config('zipmori_seed.guest', $3, false)",
    [owner, member, guest]);
  await db.exec(seedSql);
  const { id: home } = await one(db, "select id from public.households where name = 'QA 테스트 가족'");
  const id = (sql, params) => one(db, sql, params).then((row) => row.id);
  const kettle = await id("select id from public.items where household_id = $1 and name = '전기포트'", [home]);
  const passport = await id("select id from public.deadlines where household_id = $1 and title = '여권'", [home]);
  const filterTask = await id(`select o.id from public.task_occurrences o join public.tasks t on t.id = o.task_id
    where t.household_id = $1 and t.title = '공기청정기 필터 청소'`, [home]);

  // What the member adds: a household of its own with files, a photo in the shared one, a profile photo, its own
  // 선택한 가족만 deadline (read by the admin), prep work for its 나만 보기 one, and a task it finished.
  const upload = (bucket, name) => asUser(db, member, () =>
    db.query('insert into storage.objects (bucket_id, name, owner, owner_id) values ($1, $2, $3, $4)', [bucket, name, member, member]));
  const solo = await asUser(db, member, async () => {
    const { household_id: own } = await createHousehold(db, '구성원 혼자');
    const shelf = await rpc(db, "select public.create_location($1, $2, null, '내 방', 'ROOM', null) as result", [randomUUID(), own]);
    const lamp = await rpc(db, "select public.create_item($1, $2, $3, '스탠드', 'APPLIANCE', 1, null, null, null, null, null) as result",
      [randomUUID(), own, shelf.location_id]);
    const photo = await rpc(db, "select public.begin_photo_upload($1, $2, 'ITEM', $3, 'image/jpeg') as result", [randomUUID(), own, lamp.item_id]);
    await upload('item-photos', photo.object_name);
    await rpc(db, 'select public.complete_photo_upload($1, $2, $3) as result', [randomUUID(), own, photo.photo_id]);
    await upload('household-photos', `${own}/cover.jpg`);
    await db.query('select public.set_household_photo($1, $2)', [own, `${own}/cover.jpg`]);
    await createTask(db, own, '혼자 할 일', [member]);
    await rpc(db, "select public.create_deadline($1, $2, 'DOCUMENT', '혼자 서류', $3::date, null, null, null, null, '{7}', null, 'HOUSEHOLD', null) as result",
      [randomUUID(), own, today()]);
    const shared = await rpc(db, "select public.begin_photo_upload($1, $2, 'ITEM', $3, 'image/png') as result", [randomUUID(), home, kettle]);
    await upload('item-photos', shared.object_name);
    await rpc(db, 'select public.complete_photo_upload($1, $2, $3) as result', [randomUUID(), home, shared.photo_id]);
    await upload('profile-photos', `${member}/me.jpg`);
    await db.query('select public.set_profile_photo($1)', [`${member}/me.jpg`]);
    await rpc(db, "select public.create_deadline($1, $2, 'DOCUMENT', '건강검진', $3::date, $4, null, null, null, '{7}', null, 'SELECTED', $5::uuid[]) as result",
      [randomUUID(), home, today(), member, [owner]]);
    await rpc(db, "select public.create_deadline_task($1, $2, $3, '여권 사진 찍기', null, 'NORMAL', $4::date, null, $5::uuid[], true) as result",
      [randomUUID(), home, passport, today(), [member]]);
    await rpc(db, "select public.change_task_status($1, $2, $3, 'COMPLETE') as result", [randomUUID(), home, filterTask]);
    return own;
  });
  // A step template naming it on the repeat rule, and the family's inbox (the member gets the guest's arrival).
  await db.query(`update public.task_rules set steps = jsonb_build_array(jsonb_build_object('title', '봉투 묶기', 'description', null, 'assignee_id', $1::text))
    where household_id = $2`, [member, home]);
  await db.query('insert into public.notification_settings (user_id, family_activity_enabled) values ($1, true)', [member]);
  await service(db, 'select * from public.process_activity_outbox(now(), 100)');
  assert.ok((await one(db, 'select count(*)::integer as n from public.notifications where recipient_id = $1', [member])).n > 0);
  const sharedPhoto = (await one(db, "select object_name from public.photos where household_id = $1 and item_id = $2", [home, kettle])).object_name;
  // A household it left earlier that the guest closed last: not only theirs, so it is not deleted.
  const { household_id: handedOn } = await asUser(db, member, () => createHousehold(db, '넘긴 공간'));
  await addMember(db, handedOn, guest, member);
  const { version } = await one(db, 'select version from public.households where id = $1', [handedOn]);
  await asUser(db, member, () => rpc(db, 'select public.transfer_household_admin($1, $2, $3, $4) as result', [randomUUID(), handedOn, guest, version]));
  await asUser(db, member, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), handedOn]));
  await asUser(db, guest, () => rpc(db, 'select public.leave_household($1, $2) as result', [randomUUID(), handedOn]));
  const checkupVersion = (await one(db, "select version from public.deadlines where title = '건강검진'")).version;
  // Answers other people keep that name the member (S18-O): the admin removed it, handed it the role and thanked it.
  const named = await namingReceipts(db, home, filterTask);

  await signedIn(db, 0);
  await withdraw(db, member);
  // While waiting it made a household and let the guest in (the app's restore screen stands in the way; the server
  // does not): the purge hands the admin role to the guest instead of leaving the household without one.
  const { household_id: meanwhile } = await asUser(db, member, () => createHousehold(db, '기다리는 동안'));
  await addMember(db, meanwhile, guest, member);
  await elapse(db);
  assert.deepEqual(await service(db, 'select user_id from public.due_account_deletions(10)'), [{ user_id: member }]);
  const [{ purge_account_data: files }] = await service(db, 'select public.purge_account_data($1)', [member]);
  const soloPhoto = (await one(db, 'select name from storage.objects where bucket_id = $1 and name like $2', ['item-photos', `${solo}/%`])).name;
  assert.deepEqual(files, [
    { bucket: 'household-photos', name: `${solo}/cover.jpg` },
    { bucket: 'item-photos', name: soloPhoto },
    { bucket: 'profile-photos', name: `${member}/me.jpg` },
  ]);
  // A retried run returns the same files and deletes nothing more; the Auth user must go before the last step.
  assert.deepEqual((await service(db, 'select public.purge_account_data($1)', [member]))[0].purge_account_data, files);
  await assert.rejects(service(db, 'select public.finish_account_deletion($1)', [member]), code('PT409', 'USER_NOT_DELETED'));

  // The household it was alone in is gone, every table included; one someone else closed last stays.
  assert.deepEqual(await householdRows(db, solo), []);
  assert.ok((await householdRows(db, handedOn)).includes('public.households 1'));
  assert.deepEqual((await memberships(db, guest)).filter((row) => row.name === '기다리는 동안'),
    [{ name: '기다리는 동안', role: 'ADMIN', active: true, open: true }]);
  assert.deepEqual((await activity(db, meanwhile)).slice(-2), ['ADMIN_TRANSFERRED', 'MEMBER_LEFT']);
  // A blanked person moves the row's version, so an edit from an older screen cannot write the name back.
  assert.equal((await one(db, "select version from public.deadlines where title = '건강검진'")).version, checkupVersion + 1);
  // Its 나만 보기 deadline went with its prep task; the 선택한 가족만 one stays for the admin, with no owner.
  assert.equal((await one(db, 'select count(*)::integer as n from public.deadlines where id = $1', [passport])).n, 0);
  assert.equal((await one(db, "select count(*)::integer as n from public.tasks where title = '여권 사진 찍기'")).n, 0);
  const checkup = await asUser(db, owner, () => one(db, "select title, owner_id from public.deadlines where title = '건강검진'"));
  assert.deepEqual(checkup, { title: '건강검진', owner_id: member }, 'blanked with the Auth user, below');
  // Shared records stay: the finished task, the photo in the shared household (no longer owned), the box items.
  assert.equal((await one(db, 'select status from public.task_occurrences where id = $1', [filterTask])).status, 'DONE');
  assert.deepEqual(await one(db, "select owner, owner_id from storage.objects where bucket_id = 'item-photos' and name = $1", [sharedPhoto]),
    { owner: null, owner_id: null });
  assert.equal((await one(db, 'select count(*)::integer as n from public.items where household_id = $1 and created_by = $2', [home, member])).n, 10);
  // The step template no longer names it; history keeps the event without the id.
  assert.deepEqual((await one(db, 'select steps from public.task_rules where household_id = $1', [home])).steps,
    [{ title: '봉투 묶기', description: null, assignee_id: null }]);

  // account-purge then removes the files and deletes the Auth user (its foreign keys do the rest).
  await db.query('delete from storage.objects where (bucket_id, name) in (select f->>\'bucket\', f->>\'name\' from jsonb_array_elements($1::jsonb) f)',
    [JSON.stringify(files)]);
  await db.query('delete from auth.users where id = $1', [member]);
  assert.deepEqual(await service(db, 'select public.finish_account_deletion($1) as done', [member]), [{ done: true }]);
  assert.deepEqual(await service(db, 'select user_id from public.due_account_deletions(10)'), []);
  await assert.rejects(service(db, 'select public.purge_account_data($1)', [member]), code('PT404', 'NOT_PENDING'));

  // The three receipts keep all but the id, and a retry of the same request still gets its answer, not a second go.
  assert.deepEqual(await named.stored(), [
    ['remove_household_member', { household_id: named.club, user_id: null, removed: true }],
    ['send_task_thanks', { household_id: home, occurrence_id: filterTask, recipient_id: null, sent: true }],
    ['transfer_household_admin', { household_id: named.handed, previous_admin_id: owner, admin_id: null, version: 2 }],
  ]);
  assert.deepEqual(await named.retryRemoval(), { household_id: named.club, user_id: null, removed: true });
  assert.deepEqual(await named.aboutGuest(), { household_id: named.club, user_id: guest, removed: true }, 'someone else is still named');

  // Nothing anywhere names the account any more, and the family's household works as before. The one exception is
  // the withdrawal log (S18-E, D-08 backups): the id, each step and its time, kept 35 days so a restored backup can
  // delete it again.
  assert.deepEqual(await traces(db, member), ['zipmori_private.account_deletion_log 2']);
  assert.deepEqual((await db.query(`select event, purge_after is not null as deadline from zipmori_private.account_deletion_log
    where user_id = $1 order by happened_at`, [member])).rows, [{ event: 'REQUESTED', deadline: true }, { event: 'PURGED', deadline: false }]);
  assert.deepEqual(await asUser(db, owner, () => one(db, "select title, owner_id from public.deadlines where title = '건강검진'")),
    { title: '건강검진', owner_id: null });
  const left = await asUser(db, owner, async () => (await db.query('select user_id from public.list_member_profiles($1)', [home])).rows);
  assert.deepEqual(left.map((row) => row.user_id).sort(), [owner, guest].sort());
  await asUser(db, owner, () => createTask(db, home, '탈퇴 뒤 할 일', [guest]));
});

test('S18-O: receipts that already name a deleted account are blanked once, and no other receipt changes', async (t) => {
  const { db, applyRest } = await setupBefore(t, '20261228000100_receipt_account_ids.sql');
  const { household_id: home } = await asUser(db, owner, () => createHousehold(db, '먼저 쓰던 가족'));
  await addMember(db, home, member);
  await addMember(db, home, guest);
  const chore = await asUser(db, owner, () => createTask(db, home, '설거지', [member]));
  await asUser(db, member, () => rpc(db, "select public.change_task_status($1, $2, $3, 'COMPLETE') as result", [randomUUID(), home, chore.occurrence_id]));
  const named = await namingReceipts(db, home, chore.occurrence_id);
  // The account goes the old way: purged before this migration, its receipts of others left as they were.
  await signedIn(db, 0);
  await withdraw(db, member);
  await elapse(db);
  await service(db, 'select public.purge_account_data($1)', [member]);
  await db.query('delete from auth.users where id = $1', [member]);
  await service(db, 'select public.finish_account_deletion($1)', [member]);
  assert.deepEqual(await traces(db, member), ['zipmori_private.account_deletion_log 2', 'zipmori_private.commands 3'], 'the fault this repairs');
  const others = async () => (await db.query(`select actor_id, command, request_id, payload_hash::text, result from zipmori_private.commands
    where result::text not like '%' || $1 || '%' and (result -> 'user_id' is distinct from 'null'::jsonb)
      and (result -> 'admin_id' is distinct from 'null'::jsonb) and (result -> 'recipient_id' is distinct from 'null'::jsonb)
    order by request_id`, [member])).rows;
  const before = await others();
  assert.ok(before.length > 5);

  await applyRest();
  assert.deepEqual(await traces(db, member), ['zipmori_private.account_deletion_log 2']);
  assert.deepEqual((await named.stored()).map(([command, result]) => [command, result.user_id ?? result.admin_id ?? result.recipient_id ?? null,
    Object.keys(result).length]), [['remove_household_member', null, 3], ['send_task_thanks', null, 4], ['transfer_household_admin', null, 4]]);
  assert.equal((await named.stored())[2][1].previous_admin_id, owner, 'an account that is still here stays named');
  assert.equal((await named.aboutGuest()).user_id, guest);
  assert.deepEqual(await others(), before);
});
