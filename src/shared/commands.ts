import { useCallback, useRef, useState, type RefObject } from 'react';

export type PendingRequest = { key: string; id: string } | null;

/**
 * The same command input keeps its request UUID across retries, so the server returns the first
 * receipt instead of applying it twice; changed input gets a new UUID from `newId`.
 */
export function requestFor(pending: RefObject<PendingRequest>, input: unknown, newId: () => string) {
  const key = JSON.stringify(input);
  if (pending.current?.key !== key) pending.current = { key, id: newId() };
  return pending.current.id;
}

/** Runs one command at a time: a second tap while it runs is ignored. */
export function useCommand() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (command: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try { await command(); } finally { inFlight.current = false; setBusy(false); }
  }, []);
  return [busy, run] as const;
}
