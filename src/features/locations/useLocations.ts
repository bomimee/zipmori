import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AppState } from 'react-native';
import {
  createLocationRequestId, getLocation, listLocations, locationErrorMessage,
  type Location, type LocationCursor,
} from './locations';

type ListPage = {
  key: string; status: 'ready' | 'error'; rows: Location[]; next: LocationCursor | null;
  error: string; loadingMore: boolean; moreError: string;
};

// Re-reads when the app returns to the foreground, like the household list.
function useForegroundReload() {
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setReload((value) => value + 1);
    });
    return () => subscription.remove();
  }, []);
  return [reload, () => setReload((value) => value + 1)] as const;
}

/**
 * One level (or one search) of locations. Every input change starts a new generation;
 * responses of an older generation, household or account are never shown.
 */
export function useLocationList({ householdId, parentId, query = '', signal = 0 }: {
  householdId: string; parentId: string | null; query?: string; signal?: number;
}) {
  const [reload, retry] = useForegroundReload();
  const key = JSON.stringify([householdId, parentId, query, signal, reload]);
  const [page, setPage] = useState<ListPage | null>(null);

  useEffect(() => {
    let active = true;
    listLocations({ householdId, parentId, query }).then((result) => {
      if (active) setPage({ key, status: 'ready', rows: result.rows, next: result.next, error: '', loadingMore: false, moreError: '' });
    }).catch((error: unknown) => {
      if (active) setPage({ key, status: 'error', rows: [], next: null, error: locationErrorMessage(error), loadingMore: false, moreError: '' });
    });
    return () => { active = false; };
  }, [householdId, key, parentId, query]);

  const visible = page?.key === key ? page : null;
  const loadMore = () => {
    if (!visible || visible.status !== 'ready' || !visible.next || visible.loadingMore) return;
    const generation = visible.key;
    const after = visible.next;
    setPage({ ...visible, loadingMore: true, moreError: '' });
    const settle = (update: (current: ListPage) => ListPage) => setPage((current) =>
      current?.key === generation && current.loadingMore ? update(current) : current);
    listLocations({ householdId, parentId, query, after }).then((result) => settle((current) => ({
      ...current, rows: [...current.rows, ...result.rows], next: result.next, loadingMore: false,
    }))).catch((error: unknown) => settle((current) => ({
      ...current, loadingMore: false, moreError: locationErrorMessage(error),
    })));
  };
  return {
    status: visible?.status ?? 'loading', rows: visible?.rows ?? [], hasMore: !!visible?.next,
    error: visible?.error ?? '', loadingMore: visible?.loadingMore ?? false, moreError: visible?.moreError ?? '',
    loadMore, retry,
  } as const;
}

type DetailState = { key: string; status: 'ready' | 'error'; location: Location | null; error: string; missing: boolean };

/** The latest copy of one location; `missing` when it was deleted or is no longer visible. */
export function useLocationDetail(householdId: string, locationId: string, signal = 0) {
  const [reload, retry] = useForegroundReload();
  const key = JSON.stringify([householdId, locationId, signal, reload]);
  const [state, setState] = useState<DetailState | null>(null);
  useEffect(() => {
    let active = true;
    getLocation(householdId, locationId).then((location) => {
      if (active) setState({ key, status: 'ready', location, error: '', missing: false });
    }).catch((error: unknown) => {
      const missing = typeof error === 'object' && error !== null && 'code' in error && error.code === 'PT404';
      if (active) setState({ key, status: 'error', location: null, error: locationErrorMessage(error), missing });
    });
    return () => { active = false; };
  }, [householdId, key, locationId]);
  const visible = state?.key === key ? state : null;
  return {
    status: visible?.status ?? 'loading', location: visible?.location ?? null,
    error: visible?.error ?? '', missing: visible?.missing ?? false, retry,
  } as const;
}

export type PendingRequest = { key: string; id: string } | null;

/** The same command input keeps its request UUID across retries; changed input gets a new one. */
export function requestFor(pending: RefObject<PendingRequest>, input: unknown) {
  const key = JSON.stringify(input);
  if (pending.current?.key !== key) pending.current = { key, id: createLocationRequestId() };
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
