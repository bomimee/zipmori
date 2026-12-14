// Removes files that no live photo uses: deleted photos, reservations abandoned for a day and
// files without a photo row. Kept free of imports so Node tests can run it with a fake client.

export const PHOTO_BUCKET = 'item-photos';

type Result<T> = { data: T | null; error: { message: string } | null };

export type CleanupClient = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<Result<unknown>>;
  storage: { from(bucket: string): { remove(paths: string[]): PromiseLike<Result<unknown>> } };
};

export type CleanupSummary = { removed: number; purged: number; batches: number; complete: boolean };

export async function runPhotoCleanup(
  client: CleanupClient, { batchSize = 100, maxBatches = 10 }: { batchSize?: number; maxBatches?: number } = {},
): Promise<CleanupSummary> {
  const summary: CleanupSummary = { removed: 0, purged: 0, batches: 0, complete: false };
  while (summary.batches < maxBatches) {
    const candidates = await client.rpc('photo_cleanup_candidates', { max_rows: batchSize });
    if (candidates.error) throw new Error(`photo_cleanup_candidates: ${candidates.error.message}`);
    const names = ((candidates.data ?? []) as { object_name: string }[]).map((row) => row.object_name);
    if (!names.length) {
      summary.complete = true;
      break;
    }
    summary.batches += 1;
    // Removing a file that is already gone is not an error, so a retried batch is safe.
    const removal = await client.storage.from(PHOTO_BUCKET).remove(names);
    if (removal.error) throw new Error(`storage remove: ${removal.error.message}`);
    summary.removed += names.length;
    const marked = await client.rpc('mark_photo_objects_purged', { names });
    if (marked.error) throw new Error(`mark_photo_objects_purged: ${marked.error.message}`);
    summary.purged += Number(marked.data ?? 0);
    if (names.length < batchSize) {
      summary.complete = true;
      break;
    }
  }
  return summary;
}
