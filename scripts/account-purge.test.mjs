// S18-D/E: the account-purge Edge Function's steps against a fake Supabase client (no network, no real accounts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { runAccountPurge } from '../supabase/functions/account-purge/purge.mts';

const [first, second] = ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2'];

// Records every call in order; `fail` maps a step (e.g. 'deleteUser:<id>') to the error it answers with.
function fakeClient({ due = [first, second], files = {}, fail = {} } = {}) {
  const calls = [];
  const answer = (step, data) => (fail[step] ? { data: null, error: fail[step] } : { data, error: null });
  return {
    calls,
    rpc: async (name, args) => {
      const arg = args.p_user_id ?? args.max_rows;
      calls.push(arg === undefined ? name : `${name}:${arg}`);
      if (name === 'due_account_deletions') return answer(name, due.map((user_id) => ({ user_id })));
      if (name === 'purge_account_data') return answer(`${name}:${args.p_user_id}`, args.p_user_id in files ? files[args.p_user_id] : []);
      if (name === 'finish_account_deletion') return answer(`${name}:${args.p_user_id}`, true);
      if (name === 'prune_account_deletion_log') return answer(name, 3);
      throw new Error(`unexpected rpc ${name}`);
    },
    storage: {
      from: (bucket) => ({
        remove: async (names) => {
          calls.push(`remove:${bucket}:${names.length}`);
          return answer(`remove:${bucket}`, names);
        },
      }),
    },
    auth: {
      admin: {
        deleteUser: async (id) => {
          calls.push(`deleteUser:${id}`);
          return answer(`deleteUser:${id}`, {});
        },
      },
    },
  };
}

test('each due account: its data, then its files by bucket, then the Auth user, then the last step', async () => {
  const client = fakeClient({
    files: {
      [first]: [
        { bucket: 'profile-photos', name: `${first}/me.jpg` },
        { bucket: 'item-photos', name: 'h1/a.jpg' },
        { bucket: 'household-photos', name: 'h1/cover.jpg' },
        { bucket: 'item-photos', name: 'h1/b.png' },
      ],
    },
  });
  const summary = await runAccountPurge(client, { maxAccounts: 5 });
  assert.deepEqual(summary, { accounts: 2, purged: 2, files: 4, failures: [], complete: true });
  assert.deepEqual(client.calls, [
    'due_account_deletions:5',
    `purge_account_data:${first}`, 'remove:household-photos:1', 'remove:item-photos:2', 'remove:profile-photos:1',
    `deleteUser:${first}`, `finish_account_deletion:${first}`,
    `purge_account_data:${second}`, `deleteUser:${second}`, `finish_account_deletion:${second}`,
    'prune_account_deletion_log',
  ]);
});

test('a retried run: an Auth user already deleted is not an error; files go in batches of 100', async () => {
  const many = Array.from({ length: 201 }, (_, i) => ({ bucket: 'item-photos', name: `h/${i}.jpg` }));
  const client = fakeClient({
    due: [first], files: { [first]: many },
    fail: { [`deleteUser:${first}`]: { message: 'User not found', status: 404, code: 'user_not_found' } },
  });
  assert.deepEqual(await runAccountPurge(client), { accounts: 1, purged: 1, files: 201, failures: [], complete: true });
  assert.deepEqual(client.calls.filter((call) => call.startsWith('remove')), ['remove:item-photos:100', 'remove:item-photos:100', 'remove:item-photos:1']);
  assert.ok(client.calls.includes(`finish_account_deletion:${first}`));
});

test('a failed step stops that account before the Auth user is deleted, and the others still run', async () => {
  for (const [step, expected, stopsBefore] of [
    [`purge_account_data:${first}`, 'purge_account_data: boom', 'remove:'],
    ['remove:profile-photos', 'storage remove: boom', `deleteUser:${first}`],
    [`deleteUser:${first}`, 'deleteUser: boom', `finish_account_deletion:${first}`],
    [`finish_account_deletion:${first}`, 'finish_account_deletion: boom', null],
  ]) {
    const client = fakeClient({ files: { [first]: [{ bucket: 'profile-photos', name: `${first}/me.jpg` }] }, fail: { [step]: { message: 'boom', status: 500 } } });
    const summary = await runAccountPurge(client);
    assert.deepEqual(summary, { accounts: 2, purged: 1, files: 0, failures: [expected], complete: false }, step);
    if (stopsBefore) assert.ok(!client.calls.some((call) => call.startsWith(stopsBefore)), `${step} stops before ${stopsBefore}`);
    assert.ok(client.calls.includes(`finish_account_deletion:${second}`), `${step}: the next account still runs`);
  }
});

test('a file list it does not expect is refused before anything is removed or deleted', async () => {
  for (const files of [
    null,
    [{ bucket: 'other-bucket', name: 'x.jpg' }],
    [{ bucket: 'item-photos', name: '../h/x.jpg' }],
    [{ bucket: 'item-photos', name: '/h/x.jpg' }],
    [{ bucket: 'item-photos', name: '' }],
    [{ bucket: 'item-photos' }],
  ]) {
    const client = fakeClient({ due: [first], files: { [first]: files } });
    const summary = await runAccountPurge(client);
    assert.equal(summary.purged, 0, JSON.stringify(files));
    assert.match(summary.failures[0], /^purge_account_data: /);
    assert.deepEqual(client.calls, ['due_account_deletions:20', `purge_account_data:${first}`, 'prune_account_deletion_log']);
  }
});

test('nothing due is a complete run; a full page is not; the due list failing fails the run', async () => {
  assert.deepEqual(await runAccountPurge(fakeClient({ due: [] })), { accounts: 0, purged: 0, files: 0, failures: [], complete: true });
  assert.equal((await runAccountPurge(fakeClient(), { maxAccounts: 2 })).complete, false);
  await assert.rejects(runAccountPurge(fakeClient({ fail: { due_account_deletions: { message: 'down' } } })),
    { message: 'due_account_deletions: down' });
});

test('S18-E: every run then prunes the withdrawal log; a failed prune is reported and deletes nothing less', async () => {
  const quiet = fakeClient({ due: [] });
  assert.deepEqual(await runAccountPurge(quiet), { accounts: 0, purged: 0, files: 0, failures: [], complete: true });
  assert.deepEqual(quiet.calls, ['due_account_deletions:20', 'prune_account_deletion_log']);
  const client = fakeClient({ fail: { prune_account_deletion_log: { message: 'down', status: 500 } } });
  assert.deepEqual(await runAccountPurge(client),
    { accounts: 2, purged: 2, files: 0, failures: ['prune_account_deletion_log: down'], complete: false });
  assert.equal(client.calls.at(-1), 'prune_account_deletion_log');
  assert.ok(client.calls.indexOf(`finish_account_deletion:${second}`) < client.calls.indexOf('prune_account_deletion_log'));
});
