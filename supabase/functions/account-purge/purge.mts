// S18-D (D-08): deletes the accounts whose 30-day wait is over. For each one: the database part first
// (purge_account_data deletes its own rows and returns its files), then those files, then the Auth user, then the
// last step. Every step can run again after a failure, so a failed account is simply retried on the next run.
// Then the withdrawal log drops what no backup can need (S18-E).
// Kept free of imports so Node tests can run it with a fake client.

type Failure = { message: string; status?: number; code?: string };
type Result<T> = { data: T | null; error: Failure | null };

export type PurgeClient = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<Result<unknown>>;
  storage: { from(bucket: string): { remove(paths: string[]): PromiseLike<Result<unknown>> } };
  auth: { admin: { deleteUser(id: string): PromiseLike<Result<unknown>> } };
};

export type PurgeSummary = {
  accounts: number;
  purged: number;
  files: number;
  /** The step that failed for each account not finished (no ids or file names). */
  failures: string[];
  complete: boolean;
};

/** The buckets a purge may empty: the profile folder, and the folders of households nobody can open again. */
export const PURGE_BUCKETS = ['household-photos', 'item-photos', 'profile-photos'] as const;
const FILE_BATCH = 100;

class StepError extends Error {}

const parseFiles = (value: unknown) => {
  if (!Array.isArray(value)) throw new StepError('purge_account_data: no file list');
  return value.map((file) => {
    const { bucket, name } = (file ?? {}) as { bucket?: unknown; name?: unknown };
    if (typeof bucket !== 'string' || !(PURGE_BUCKETS as readonly string[]).includes(bucket)) {
      throw new StepError('purge_account_data: unexpected bucket');
    }
    if (typeof name !== 'string' || !name || name.startsWith('/') || name.split('/').includes('..')) {
      throw new StepError('purge_account_data: unexpected file name');
    }
    return { bucket, name };
  });
};

// Auth answers 404 (user_not_found) when a retried run already deleted the user.
const userGone = (error: Failure) => error.status === 404 || error.code === 'user_not_found';

async function purgeAccount(client: PurgeClient, userId: string) {
  const data = await client.rpc('purge_account_data', { p_user_id: userId });
  if (data.error) throw new StepError(`purge_account_data: ${data.error.message}`);
  const files = parseFiles(data.data);
  for (const bucket of PURGE_BUCKETS) {
    const names = files.filter((file) => file.bucket === bucket).map((file) => file.name);
    for (let start = 0; start < names.length; start += FILE_BATCH) {
      // Removing a file that is already gone is not an error, so a retried run is safe.
      const removal = await client.storage.from(bucket).remove(names.slice(start, start + FILE_BATCH));
      if (removal.error) throw new StepError(`storage remove: ${removal.error.message}`);
    }
  }
  const deleted = await client.auth.admin.deleteUser(userId);
  if (deleted.error && !userGone(deleted.error)) throw new StepError(`deleteUser: ${deleted.error.message}`);
  const finished = await client.rpc('finish_account_deletion', { p_user_id: userId });
  if (finished.error) throw new StepError(`finish_account_deletion: ${finished.error.message}`);
  return files.length;
}

export async function runAccountPurge(
  client: PurgeClient, { maxAccounts = 20 }: { maxAccounts?: number } = {},
): Promise<PurgeSummary> {
  const due = await client.rpc('due_account_deletions', { max_rows: maxAccounts });
  if (due.error) throw new Error(`due_account_deletions: ${due.error.message}`);
  const ids = ((due.data ?? []) as { user_id: string }[]).map((row) => row.user_id);
  const summary: PurgeSummary = { accounts: ids.length, purged: 0, files: 0, failures: [], complete: ids.length < maxAccounts };
  for (const id of ids) {
    try {
      summary.files += await purgeAccount(client, id);
      summary.purged += 1;
    } catch (error) {
      // One account failing does not stop the others; it stays due and is retried on the next run.
      summary.failures.push(error instanceof StepError ? error.message : 'unexpected error');
      summary.complete = false;
    }
  }
  // S18-E: the withdrawal log keeps 35 days. Failing here deletes nothing less; the next run prunes again.
  const pruned = await client.rpc('prune_account_deletion_log', {});
  if (pruned.error) {
    summary.failures.push(`prune_account_deletion_log: ${pruned.error.message}`);
    summary.complete = false;
  }
  return summary;
}
