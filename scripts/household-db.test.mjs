import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const fixtures = new URL('../supabase/fixtures/', import.meta.url);
const migrations = new URL('../supabase/migrations/', import.meta.url);
const [owner, outsider, member, guest] = [1, 2, 3, 4].map(
  (i) => `00000000-0000-4000-8000-00000000000${i}`
);

async function setup(t) {
  const db = new PGlite({ extensions: { pgcrypto } });
  t.after(() => db.close());
  await db.exec(await readFile(new URL('platform.sql', fixtures), 'utf8'));
  for (const file of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  await db.exec(await readFile(new URL('households.sql', fixtures), 'utf8'));
  return db;
}

async function asUser(db, user, run) {
  await db.exec(user ? 'set role authenticated' : 'set role anon');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user ?? '']);
  try {
    return await run();
  } finally {
    await db.exec('reset role');
  }
}

const code = (expected) => ({ code: expected });
const newToken = () => randomBytes(32).toString('hex');
const create = (db, request, name) => rpc(db, 'select public.create_household($1, $2) as result', [request, name]);
const issue = (db, request, id, token) => rpc(db, 'select public.issue_household_invite($1, $2, $3) as result', [request, id, token]);
const join = (db, request, token) => rpc(db, 'select public.join_household($1, $2) as result', [request, token]);
const issueCode = (db, request, id, token, value) => rpc(db, 'select public.issue_household_invite_with_code($1, $2, $3, $4) as result', [request, id, token, value]);
const joinCode = (db, request, value) => rpc(db, 'select public.join_household_code($1, $2) as result', [request, value]);
const rename = (db, request, id, name) => rpc(db, 'select public.rename_household($1, $2, $3) as result', [request, id, name]);
const revoke = (db, request, id, invite) => rpc(db, 'select public.revoke_household_invite($1, $2, $3) as result', [request, id, invite]);
const remove = (db, request, id, user) => rpc(db, 'select public.remove_household_member($1, $2, $3) as result', [request, id, user]);
const transfer = (db, request, id, user, version = 1) => rpc(db, 'select public.transfer_household_admin($1, $2, $3, $4) as result', [request, id, user, version]);

async function rpc(db, sql, params) {
  const { rows } = await db.query(sql, params);
  return rows[0].result;
}

test('profiles, two-household isolation, membership revocation and private cover policies', async (t) => {
  const db = await setup(t);
  const request = randomUUID();
  const home = await asUser(db, owner, async () => {
    const household = await create(db, request, '  우리 가족  ');
    assert.deepEqual(await create(db, request, '우리 가족'), household);
    await assert.rejects(create(db, request, '다른 이름'), code('PT409'));
    assert.deepEqual((await db.query('select user_id from public.profiles')).rows, [{ user_id: owner }]);
    await db.query('update public.profiles set display_name = $1 where user_id = $2', ['테스트', owner]);
    assert.equal((await db.query('update public.profiles set display_name = $1 where user_id = $2', ['무효', outsider])).affectedRows, 0);
    await assert.rejects(db.query('update public.profiles set user_id = $1', [outsider]), code('42501'));
    await db.query("insert into storage.objects values ('household-photos', $1)", [`${household.household_id}/cover.png`]);
    await assert.rejects(db.query("insert into storage.objects values ('household-photos', 'invalid/cover.png')"), code('42501'));
    return household.household_id;
  });
  await asUser(db, null, async () => {
    await assert.rejects(create(db, randomUUID(), '익명'), code('42501'));
    await assert.rejects(db.query('select * from public.households'), code('42501'));
    assert.deepEqual((await db.query('select name from storage.objects')).rows, []);
  });
  const other = await asUser(db, outsider, async () => {
    const own = await create(db, randomUUID(), '별도 가구');
    assert.deepEqual((await db.query('select id from public.households')).rows, [{ id: own.household_id }]);
    assert.deepEqual((await db.query('select household_id from public.household_activity')).rows, [{ household_id: own.household_id }]);
    assert.deepEqual((await db.query('select household_id from public.household_memberships')).rows, [{ household_id: own.household_id }]);
    assert.deepEqual((await db.query('select name from storage.objects')).rows, []);
    await assert.rejects(db.query("insert into storage.objects values ('household-photos', $1)", [`${home}/cover2.png`]), code('42501'));
    await assert.rejects(db.query("insert into public.household_memberships values ($1, $2, 'ADMIN')", [home, outsider]), code('42501'));
    await assert.rejects(issue(db, randomUUID(), home, newToken()), code('42501'));
    return own.household_id;
  });
  const token = newToken();
  await asUser(db, owner, () => issue(db, randomUUID(), home, token));
  const joinRequest = randomUUID();
  await asUser(db, member, async () => {
    await join(db, joinRequest, token);
    assert.deepEqual((await db.query('select name from storage.objects')).rows, [{ name: `${home}/cover.png` }]);
    await assert.rejects(db.query("insert into storage.objects values ('household-photos', $1)", [`${home}/member.png`]), code('42501'));
    await assert.rejects(db.query("update public.household_memberships set role = 'ADMIN'"), code('42501'));
    await assert.rejects(issue(db, randomUUID(), home, newToken()), code('42501'));
    assert.deepEqual((await db.query('select id from public.households where id = $1', [other])).rows, []);
  });
  await db.query('update public.household_memberships set removed_at = now() where household_id = $1 and user_id = $2', [home, member]);
  await asUser(db, member, async () => {
    assert.deepEqual((await db.query('select id from public.households')).rows, []);
    assert.deepEqual((await db.query('select name from storage.objects')).rows, []);
    await assert.rejects(join(db, joinRequest, token), code('PT404'));
    await assert.rejects(join(db, randomUUID(), token), code('PT404'));
  });
});

test('invite reissue, credential isolation, expiry and retries keep membership and history consistent', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => create(db, randomUUID(), '가족 공간'));
  const [oldToken, token, expiredToken] = [newToken(), newToken(), newToken()];
  await asUser(db, owner, async () => {
    await issue(db, randomUUID(), home, oldToken);
    const request = randomUUID();
    const invite = await issue(db, request, home, token);
    assert.deepEqual(await issue(db, request, home, token), invite);
    assert.equal(invite.token, undefined);
    await assert.rejects(db.query('select token_hash from zipmori_private.household_invites'), code('42501'));
    await assert.rejects(db.query('select * from zipmori_private.outbox'), code('42501'));
    assert.equal((await join(db, randomUUID(), token)).role, 'ADMIN');
  });
  await asUser(db, member, async () => {
    await assert.rejects(join(db, randomUUID(), oldToken), code('PT404'));
    await assert.rejects(join(db, randomUUID(), '123456'), code('22023'));
    const request = randomUUID();
    const result = await join(db, request, token);
    assert.deepEqual(result, { household_id: home, role: 'MEMBER' });
    assert.deepEqual(await join(db, request, token), result);
    assert.deepEqual(await join(db, randomUUID(), token), result);
    await assert.rejects(join(db, request, newToken()), code('PT409'));
  });
  await asUser(db, guest, () => assert.rejects(join(db, randomUUID(), token), code('PT404')));
  const expired = await asUser(db, owner, () => issue(db, randomUUID(), home, expiredToken));
  await db.query("update zipmori_private.household_invites set expires_at = now() - interval '1 second' where id = $1", [expired.invite_id]);
  await asUser(db, guest, () => assert.rejects(join(db, randomUUID(), expiredToken), code('PT404')));
  assert.equal((await db.query('select * from public.household_memberships')).rows.length, 2);
  assert.equal((await db.query('select * from public.household_activity')).rows.length, 2);
  assert.equal((await db.query('select * from zipmori_private.outbox')).rows.length, 2);
});

test('a failed outbox write rolls back household creation and invite consumption', async (t) => {
  const db = await setup(t);
  await db.exec(`create function public.test_fail_outbox() returns trigger language plpgsql as $$
    begin raise exception 'fixture failure'; end;
  $$;`);
  const failOutbox = 'create trigger test_fail_outbox before insert on zipmori_private.outbox for each row execute function public.test_fail_outbox()';
  const fixOutbox = 'drop trigger test_fail_outbox on zipmori_private.outbox';
  const request = randomUUID();
  await db.exec(failOutbox);
  await asUser(db, owner, () => assert.rejects(create(db, request, '롤백 가구'), code('P0001')));
  for (const table of ['public.households', 'public.household_memberships', 'public.household_activity', 'zipmori_private.commands', 'zipmori_private.outbox']) {
    assert.deepEqual((await db.query(`select * from ${table}`)).rows, [], table);
  }
  await db.exec(fixOutbox);
  const { household_id: home } = await asUser(db, owner, () => create(db, request, '롤백 가구'));
  const token = newToken();
  const { invite_id: invite } = await asUser(db, owner, () => issue(db, randomUUID(), home, token));
  await db.exec(failOutbox);
  const joinRequest = randomUUID();
  await asUser(db, member, () => assert.rejects(join(db, joinRequest, token), code('P0001')));
  assert.deepEqual((await db.query('select consumed_at from zipmori_private.household_invites where id = $1', [invite])).rows, [{ consumed_at: null }]);
  assert.deepEqual((await db.query('select user_id from public.household_memberships')).rows, [{ user_id: owner }]);
  await db.exec(fixOutbox);
  assert.equal((await asUser(db, member, () => join(db, joinRequest, token))).role, 'MEMBER');
});

test('administrator management commands protect membership and invite boundaries', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => create(db, randomUUID(), '관리 가족'));
  const token = newToken();
  const invite = await asUser(db, owner, () => issue(db, randomUUID(), home, token));
  await asUser(db, member, () => join(db, randomUUID(), token));

  await asUser(db, member, async () => {
    await assert.rejects(rename(db, randomUUID(), home, '변경 시도'), code('42501'));
    await assert.rejects(revoke(db, randomUUID(), home, invite.invite_id), code('42501'));
    await assert.rejects(remove(db, randomUUID(), home, owner), code('42501'));
  });

  await asUser(db, owner, async () => {
    const renamed = await rename(db, randomUUID(), home, '  새 가족 이름  ');
    assert.deepEqual(renamed, { household_id: home, name: '새 가족 이름', version: 2 });
    await assert.rejects(remove(db, randomUUID(), home, owner), code('22023'));
    await assert.rejects(revoke(db, randomUUID(), home, randomUUID()), code('PT404'));
    const openInvite = await issue(db, randomUUID(), home, newToken());
    assert.deepEqual(await revoke(db, randomUUID(), home, openInvite.invite_id), {
      household_id: home, invite_id: openInvite.invite_id, revoked: true,
    });
  });

  await asUser(db, member, async () => {
    assert.deepEqual((await db.query('select id as household_id from public.households')).rows, [{ household_id: home }]);
    assert.deepEqual((await db.query('select removed_at is not null as removed from public.household_memberships where household_id = $1 and user_id = $2', [home, member])).rows, [{ removed: false }]);
  });
  await asUser(db, owner, async () => {
    const request = randomUUID();
    const result = await remove(db, request, home, member);
    assert.deepEqual(await remove(db, request, home, member), result);
  });
});

test('admin transfer enforces authority, active targets and immediate role changes', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => create(db, randomUUID(), '이전 가족'));
  const { household_id: other } = await asUser(db, outsider, () => create(db, randomUUID(), '다른 가족'));
  const token = newToken();
  await asUser(db, owner, () => issue(db, randomUUID(), home, token));
  await asUser(db, member, () => join(db, randomUUID(), token));
  const guestToken = newToken();
  await asUser(db, owner, () => issue(db, randomUUID(), home, guestToken));
  await asUser(db, guest, () => join(db, randomUUID(), guestToken));
  await asUser(db, owner, () => remove(db, randomUUID(), home, guest));
  const openToken = newToken();
  const openInvite = await asUser(db, owner, () => issue(db, randomUUID(), home, openToken));

  await asUser(db, null, () => assert.rejects(transfer(db, randomUUID(), home, member), code('42501')));
  await asUser(db, member, () => assert.rejects(transfer(db, randomUUID(), home, owner), code('42501')));
  await asUser(db, outsider, () => assert.rejects(transfer(db, randomUUID(), home, member), code('42501')));
  await asUser(db, owner, async () => {
    await assert.rejects(transfer(db, randomUUID(), other, outsider), code('42501'));
    await assert.rejects(transfer(db, randomUUID(), home, owner), code('22023'));
    await assert.rejects(transfer(db, randomUUID(), home, outsider), code('PT404'));
    await assert.rejects(transfer(db, randomUUID(), home, guest), code('PT404'));
    await assert.rejects(transfer(db, randomUUID(), home, member, null), code('22023'));
    await assert.rejects(transfer(db, randomUUID(), home, member, 2), code('PT409'));
  });

  const request = randomUUID();
  const receipt = await asUser(db, owner, () => transfer(db, request, home, member));
  assert.deepEqual(receipt, { household_id: home, previous_admin_id: owner, admin_id: member, version: 2 });
  assert.deepEqual((await db.query('select user_id, role from public.household_memberships where household_id = $1 and removed_at is null order by user_id', [home])).rows,
    [{ user_id: owner, role: 'MEMBER' }, { user_id: member, role: 'ADMIN' }]);
  assert.equal((await db.query('select revoked_at is not null as revoked from zipmori_private.household_invites where id = $1', [openInvite.invite_id])).rows[0].revoked, true);
  await asUser(db, guest, () => assert.rejects(join(db, randomUUID(), openToken), code('PT404')));
  await asUser(db, owner, async () => {
    assert.deepEqual(await transfer(db, request, home, member), receipt);
    await assert.rejects(transfer(db, request, home, outsider), code('PT409'));
    await assert.rejects(transfer(db, randomUUID(), home, member, 2), code('42501'));
    await assert.rejects(rename(db, randomUUID(), home, '금지'), code('42501'));
    await assert.rejects(issue(db, randomUUID(), home, newToken()), code('42501'));
    await assert.rejects(revoke(db, randomUUID(), home, openInvite.invite_id), code('42501'));
    await assert.rejects(remove(db, randomUUID(), home, member), code('42501'));
    await assert.rejects(db.query("insert into storage.objects values ('household-photos', $1)", [`${home}/old-admin.png`]), code('42501'));
    assert.equal((await db.query('select id from public.households where id = $1', [home])).rows.length, 1);
  });
  const returnRequest = randomUUID();
  await asUser(db, member, async () => {
    await db.query("insert into storage.objects values ('household-photos', $1)", [`${home}/new-admin.png`]);
    await assert.rejects(remove(db, randomUUID(), home, member), code('22023'));
    await issue(db, randomUUID(), home, newToken());
    await transfer(db, returnRequest, home, owner, 2);
  });
  await asUser(db, owner, async () => {
    // A delayed retry is a historical receipt, not a new transfer to the former target.
    assert.deepEqual(await transfer(db, request, home, member), receipt);
    await assert.rejects(transfer(db, randomUUID(), home, member, 1), code('PT409'));
    assert.equal((await db.query("select role from public.household_memberships where household_id = $1 and user_id = $2", [home, owner])).rows[0].role, 'ADMIN');
  });
  assert.equal((await db.query("select count(*)::integer as n from public.household_activity where kind = 'ADMIN_TRANSFERRED'")).rows[0].n, 2);
  assert.equal((await db.query("select count(*)::integer as n from zipmori_private.outbox o join public.household_activity a on a.id = o.activity_id where a.kind = 'ADMIN_TRANSFERRED'")).rows[0].n, 2);
  await asUser(db, owner, () => remove(db, randomUUID(), home, member));
  await asUser(db, member, () => assert.rejects(transfer(db, randomUUID(), home, owner, 3), code('42501')));
  // Removed actors cannot replay their previous transfer receipt.
  await asUser(db, member, () => assert.rejects(transfer(db, returnRequest, home, owner, 2), code('PT404')));
});

test('admin transfer rolls back both roles, invites, version and receipt if activity delivery cannot be saved', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => create(db, randomUUID(), '원자적 이전'));
  const token = newToken();
  await asUser(db, owner, () => issue(db, randomUUID(), home, token));
  await asUser(db, member, () => join(db, randomUUID(), token));
  const openInvite = await asUser(db, owner, () => issue(db, randomUUID(), home, newToken()));
  await db.exec(`create function public.test_fail_transfer() returns trigger language plpgsql as $$
    begin raise exception 'fixture failure'; end;
  $$;
  create trigger test_fail_transfer before insert on zipmori_private.outbox
    for each row execute function public.test_fail_transfer();`);
  const request = randomUUID();
  await asUser(db, owner, () => assert.rejects(transfer(db, request, home, member), code('P0001')));
  assert.deepEqual((await db.query('select user_id, role from public.household_memberships where household_id = $1 order by user_id', [home])).rows,
    [{ user_id: owner, role: 'ADMIN' }, { user_id: member, role: 'MEMBER' }]);
  assert.equal((await db.query('select version from public.households where id = $1', [home])).rows[0].version, 1);
  assert.equal((await db.query('select revoked_at from zipmori_private.household_invites where id = $1', [openInvite.invite_id])).rows[0].revoked_at, null);
  assert.deepEqual((await db.query('select * from zipmori_private.commands where request_id = $1', [request])).rows, []);
  assert.deepEqual((await db.query("select * from public.household_activity where kind = 'ADMIN_TRANSFERRED'")).rows, []);
  await db.exec('drop trigger test_fail_transfer on zipmori_private.outbox');
  assert.equal((await asUser(db, owner, () => transfer(db, request, home, member))).version, 2);
});

test('manual codes share token consumption, lifecycle and private credential boundaries', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => create(db, randomUUID(), '코드 가족'));
  const token = newToken();
  const request = randomUUID();
  const invitation = await asUser(db, owner, async () => {
    const result = await issueCode(db, request, home, token, 'ABCD-2345');
    assert.deepEqual(await issueCode(db, request, home, token, 'abcd2345'), result);
    await assert.rejects(issueCode(db, request, home, token, 'EFGH6789'), code('PT409'));
    assert.equal(result.code, undefined);
    assert.equal(result.token, undefined);
    for (const table of ['household_invites', 'invite_policy', 'invite_code_attempts']) {
      await assert.rejects(db.query(`select * from zipmori_private.${table}`), code('42501'));
    }
    await assert.rejects(db.query("select zipmori_private.invite_code_digest('ABCD2345')"), code('42501'));
    return result;
  });
  await asUser(db, null, async () => {
    await assert.rejects(joinCode(db, randomUUID(), 'ABCD2345'), code('42501'));
    await assert.rejects(issueCode(db, randomUUID(), home, newToken(), 'ABCD6789'), code('42501'));
  });
  await asUser(db, outsider, () => assert.rejects(issueCode(db, randomUUID(), home, newToken(), 'ABCD6789'), code('42501')));
  await asUser(db, member, async () => {
    const joinRequest = randomUUID();
    const result = await joinCode(db, joinRequest, ' abcd-2345 ');
    assert.deepEqual(result, { household_id: home, role: 'MEMBER' });
    assert.deepEqual(await joinCode(db, joinRequest, 'ABCD2345'), result);
    assert.deepEqual(await join(db, randomUUID(), token), result);
    assert.deepEqual(await joinCode(db, joinRequest, 'EFGH6789'), { error_code: 'PT409' });
  });
  await asUser(db, guest, async () => {
    assert.deepEqual(await joinCode(db, randomUUID(), 'ABCD2345'), { error_code: 'PT404' });
    await assert.rejects(join(db, randomUUID(), token), code('PT404'));
  });
  assert.equal((await db.query("select count(*)::int as n from public.household_activity where kind = 'MEMBER_JOINED'")).rows[0].n, 1);
  assert.equal((await db.query('select octet_length(code_hash) as n from zipmori_private.household_invites where id = $1', [invitation.invite_id])).rows[0].n, 32);

  const oldToken = newToken();
  await asUser(db, owner, () => issueCode(db, randomUUID(), home, oldToken, 'JKLM2345'));
  const fresh = await asUser(db, owner, () => issueCode(db, randomUUID(), home, newToken(), 'NPQR6789'));
  await asUser(db, outsider, async () => {
    assert.deepEqual(await joinCode(db, randomUUID(), 'JKLM2345'), { error_code: 'PT404' });
    await assert.rejects(join(db, randomUUID(), oldToken), code('PT404'));
  });
  await asUser(db, owner, () => revoke(db, randomUUID(), home, fresh.invite_id));
  await asUser(db, outsider, () => joinCode(db, randomUUID(), 'NPQR6789').then((value) => assert.deepEqual(value, { error_code: 'PT404' })));
  const expired = await asUser(db, owner, () => issueCode(db, randomUUID(), home, newToken(), 'STUV2345'));
  await db.query('update zipmori_private.household_invites set expires_at = clock_timestamp() where id = $1', [expired.invite_id]);
  await asUser(db, outsider, () => joinCode(db, randomUUID(), 'STUV2345').then((value) => assert.deepEqual(value, { error_code: 'PT404' })));
  await asUser(db, owner, () => issueCode(db, randomUUID(), home, newToken(), 'WXYZ6789'));
  await asUser(db, owner, () => transfer(db, randomUUID(), home, member));
  await asUser(db, outsider, () => joinCode(db, randomUUID(), 'WXYZ6789').then((value) => assert.deepEqual(value, { error_code: 'PT404' })));
});

test('code attempt limits persist on failures across UUIDs and codes, and reset at the window boundary', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => create(db, randomUUID(), '제한 가족'));
  await asUser(db, owner, () => issueCode(db, randomUUID(), home, newToken(), 'ABCD2345'));
  const failedRequest = randomUUID();
  await asUser(db, member, async () => {
    for (const value of ['ZZZZ9999', 'ZZZZ9999', 'invalid', 'EFGH6789', 'JKLM2345']) {
      const result = await joinCode(db, failedRequest, value);
      assert.deepEqual(result, { error_code: value === 'invalid' ? '22023' : 'PT404' });
    }
    const blocked = await joinCode(db, randomUUID(), 'ABCD2345');
    assert.equal(blocked.error_code, 'PT429');
    assert.ok(blocked.retry_after_seconds > 0 && blocked.retry_after_seconds <= 900);
  });
  assert.equal((await db.query('select attempts from zipmori_private.invite_code_attempts where actor_id = $1', [member])).rows[0].attempts, 5);
  assert.equal((await db.query('select consumed_at from zipmori_private.household_invites')).rows[0].consumed_at, null);
  // A different authenticated account has its own window. No household lookup is exposed.
  await asUser(db, guest, () => joinCode(db, randomUUID(), 'ZZZZ9999').then((value) => assert.deepEqual(value, { error_code: 'PT404' })));
  await db.query("update zipmori_private.invite_code_attempts set window_started_at = clock_timestamp() - interval '900 seconds' where actor_id = $1", [member]);
  const successRequest = randomUUID();
  const result = await asUser(db, member, () => joinCode(db, successRequest, 'ABCD2345'));
  assert.equal(result.household_id, home);
  assert.equal((await db.query('select attempts from zipmori_private.invite_code_attempts where actor_id = $1', [member])).rows[0].attempts, 1);
  await asUser(db, member, async () => {
    for (let i = 0; i < 4; i++) await joinCode(db, randomUUID(), 'ZZZZ9999');
    assert.deepEqual(await joinCode(db, successRequest, 'ABCD2345'), result);
    assert.equal((await joinCode(db, randomUUID(), 'ABCD2345')).error_code, 'PT429');
  });
  await asUser(db, owner, () => remove(db, randomUUID(), home, member));
  await asUser(db, member, () => joinCode(db, successRequest, 'ABCD2345').then((value) => assert.deepEqual(value, { error_code: 'PT404' })));
});

test('capacity includes administrators, excludes removed members and protects both join RPCs and legacy issuance', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => create(db, randomUUID(), '정원 가족'));
  // 19 active members including the creator; retain one removed membership too.
  const fillers = Array.from({ length: 19 }, () => randomUUID());
  for (let i = 0; i < fillers.length; i++) {
    await db.query('insert into auth.users values ($1)', [fillers[i]]);
    await db.query("insert into public.household_memberships (household_id, user_id, role, removed_at) values ($1, $2, 'MEMBER', $3)", [home, fillers[i], i === 18 ? new Date().toISOString() : null]);
  }
  const token = newToken();
  const invite = await asUser(db, owner, () => issueCode(db, randomUUID(), home, token, 'ABCD2345'));
  // Existing members do not consume the invitation, including at the limit.
  await asUser(db, owner, () => joinCode(db, randomUUID(), 'ABCD2345').then((value) => assert.equal(value.role, 'ADMIN')));
  // The last place fills after issuance, before the invited user confirms.
  await db.query("insert into public.household_memberships (household_id, user_id, role) values ($1, $2, 'MEMBER')", [home, member]);
  await asUser(db, owner, async () => {
    await assert.rejects(issue(db, randomUUID(), home, newToken()), code('PT422'));
    await assert.rejects(issueCode(db, randomUUID(), home, newToken(), 'EFGH6789'), code('PT422'));
    assert.equal((await joinCode(db, randomUUID(), 'ABCD2345')).role, 'ADMIN');
  });
  const request = randomUUID();
  await asUser(db, guest, async () => {
    assert.deepEqual(await joinCode(db, request, 'ABCD2345'), { error_code: 'PT422' });
    await assert.rejects(join(db, randomUUID(), token), code('PT422'));
  });
  assert.deepEqual((await db.query('select consumed_at, revoked_at from zipmori_private.household_invites where id = $1', [invite.invite_id])).rows, [{ consumed_at: null, revoked_at: null }]);
  assert.deepEqual((await db.query('select * from zipmori_private.commands where actor_id = $1 and request_id = $2', [guest, request])).rows, []);
  await asUser(db, owner, () => remove(db, randomUUID(), home, member));
  await asUser(db, guest, async () => {
    assert.equal((await joinCode(db, request, 'ABCD2345')).role, 'MEMBER');
    assert.equal((await joinCode(db, request, 'ABCD2345')).role, 'MEMBER');
  });
  assert.equal((await db.query('select count(*)::int as n from public.household_memberships where household_id = $1 and removed_at is null', [home])).rows[0].n, 20);
});

test('code collisions and delivery failures roll back issuance and consumption atomically', async (t) => {
  const db = await setup(t);
  const { household_id: home } = await asUser(db, owner, () => create(db, randomUUID(), '원자적 코드'));
  const original = await asUser(db, owner, () => issueCode(db, randomUUID(), home, newToken(), 'ABCD2345'));
  await asUser(db, owner, () => assert.rejects(issueCode(db, randomUUID(), home, newToken(), 'ABCD2345'), code('PT409')));
  assert.equal((await db.query('select revoked_at from zipmori_private.household_invites where id = $1', [original.invite_id])).rows[0].revoked_at, null);
  await db.exec(`create function public.test_fail_code_outbox() returns trigger language plpgsql as $$
    begin raise exception 'fixture failure'; end;
  $$;
  create trigger test_fail_code_outbox before insert on zipmori_private.outbox
    for each row execute function public.test_fail_code_outbox();`);
  const request = randomUUID();
  await asUser(db, member, () => assert.rejects(joinCode(db, request, 'ABCD2345'), code('P0001')));
  assert.equal((await db.query('select consumed_at from zipmori_private.household_invites where id = $1', [original.invite_id])).rows[0].consumed_at, null);
  assert.deepEqual((await db.query('select * from zipmori_private.commands where request_id = $1', [request])).rows, []);
  assert.equal((await db.query('select count(*)::int as n from public.household_memberships')).rows[0].n, 1);
  await db.exec('drop trigger test_fail_code_outbox on zipmori_private.outbox');
  await asUser(db, member, () => joinCode(db, request, 'ABCD2345').then((value) => assert.equal(value.role, 'MEMBER')));
});
